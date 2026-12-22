import { PARAMS } from "./model";
import { FX_CONTROLS, FX_SLOT_MODES, fxValues } from "./fx-spec";
import { fxDsp } from "./fx-dsp";
import type { FxSlot, Patch } from "./model";
import { parkWorklet } from "./worklet-module";
const controls=Object.entries(FX_SLOT_MODES).flatMap(([slot,modes])=>modes.flatMap(mode=>FX_CONTROLS[mode].map(c=>({name:`fx.${slot}.${mode}.${c.key}`,defaultValue:c.param?PARAMS[c.param][2]:c.default,minValue:c.min,maxValue:c.max,automationRate:c.event&&!c.sampleAccurate?"k-rate":"a-rate"}))));
export const fxProcessor=fxDsp+`
const phaseFxModes=${JSON.stringify(FX_SLOT_MODES)};
const phaseFxControls=${JSON.stringify(Object.fromEntries(Object.entries(FX_CONTROLS).map(([id,c])=>[id,c.map(v=>v.key)])))};
const phaseFxDescriptors=${JSON.stringify(controls)};
const phaseFxEvents=${JSON.stringify(Object.fromEntries(Object.entries(FX_CONTROLS).map(([id,c])=>[id,Object.fromEntries(c.map(v=>[v.key,!!v.event]))])))};
const phaseFxGlide=Math.min(1,1/(sampleRate*.004));
class PhaseTrackEffect extends AudioWorkletProcessor {
  static get parameterDescriptors(){return [{name:'algorithm',defaultValue:0,minValue:0,maxValue:${Math.max(...Object.values(FX_SLOT_MODES).map(modes=>modes.length))-1},automationRate:'k-rate'},{name:'bypass',defaultValue:1,minValue:0,maxValue:1,automationRate:'k-rate'},{name:'tempo',defaultValue:118,minValue:20,maxValue:400,automationRate:'a-rate'},...phaseFxDescriptors.filter(d=>d.name.startsWith('fx.'+this.slot+'.'))];}
  constructor(options){
    super();this.slot=options.processorOptions.slot;this.structure='';this.valueSets={};this.arrays={};this.parameterNames={};this.movingControls=[];
    for(const mode of phaseFxModes[this.slot]){this.valueSets[mode]={};this.arrays[mode]=[];this.parameterNames[mode]=phaseFxControls[mode].map(key=>'fx.'+this.slot+'.'+mode+'.'+key);}
    this.model=new PhaseFxModel(this.slot,phaseFxModes[this.slot][0]);this.idle=new PhaseFxModel(this.slot,phaseFxModes[this.slot][0]);this.previous=null;this.fade=0;this.mix=options.processorOptions.wet?1:0;this.disposed=false;this.oldValues={};this.telemetry=0;this.reporting=options.processorOptions.telemetry;this.beat=options.processorOptions.beat;this.wasBypassed=true;this.idling=false;this.quiet=0;
    this.port.onmessage=({data})=>{if(data==='dispose'){this.disposed=true;this.port.close();}else if(data.type==='telemetry'){this.reporting=data.enabled;this.telemetry=0;}else if(data.type==='align'){this.alignAt=data.at;}};
  }
  // moving: a value still glides or its control changes within the block.
  // Otherwise every further read of the block would return the same values.
  bind(mode,p){const names=this.parameterNames[mode],arrays=this.arrays[mode];for(let k=0;k<names.length;k++)arrays[k]=p[names[k]];}
  read(mode,i,active){
    const v=this.valueSets[mode],keys=phaseFxControls[mode],arrays=this.arrays[mode],events=phaseFxEvents[mode];let moving=false;
    for(let k=0;k<keys.length;k++){
      const key=keys[k],a=arrays[k],old=v[key],target=a[a.length===1?0:i],next=events[key]||old===undefined?target:old+(target-old)*phaseFxGlide;
      if(a.length!==1||next!==old)moving=true;
      // Only a constant control at an exact fixed point can skip later reads.
      if(active&&(a.length!==1||!Object.is(next,old)||next!==old))active.push(k);
      v[key]=next;
    }
    this.moving=moving;return v;
  }
  readMoving(v,keys,arrays,events,i){
    const active=this.movingControls;let moving=false;
    for(let j=0;j<active.length;j++){
      const k=active[j];
      const key=keys[k],a=arrays[k],old=v[key],target=a[a.length===1?0:i],next=events[key]||old===undefined?target:old+(target-old)*phaseFxGlide;
      if(a.length!==1||next!==old)moving=true;
      v[key]=next;
    }
    this.moving=moving;
  }
  reset(model,mode,v){model.reset(mode,Math.round(v.stages??4));model.voices=Math.round(v.voices??2);model.springCount=Math.round(v.springCount??2);model.oversampling=v.oversampling??0;}
  // Block-rate equivalent of read(): exact for targets constant within the block.
  readBlock(mode,count){const v=this.valueSets[mode],keys=phaseFxControls[mode],arrays=this.arrays[mode],a=1-Math.pow(1-phaseFxGlide,count);for(let k=0;k<keys.length;k++){const key=keys[k],values=arrays[k],target=values[values.length-1];v[key]=phaseFxEvents[mode][key]||v[key]===undefined?target:v[key]+(target-v[key])*a;}return v;}
  report(count,p){
    this.telemetry+=count;
    if(this.reporting&&this.telemetry>=sampleRate/15){this.telemetry%=sampleRate/15;this.port.postMessage({mode:this.model.mode,previousMode:this.previous?.mode,transition:this.previous?Math.min(1,this.fade/(sampleRate*.032)):1,values:{...this.valueSets[this.model.mode],stages:this.model.stages,voices:this.model.voices,springCount:this.model.springCount,oversampling:this.model.oversampling},phase:this.model.phase,age:this.model.age,gate:this.model.gate,time:(currentFrame+count-1)/sampleRate,bypass:p.bypass[0],tempo:p.tempo[p.tempo.length-1],sampleRate});}
  }
  process(inputs,outputs,p){
    if(this.disposed)return false;
    const output=outputs[0],input=inputs[0]??[],count=output[0].length,requested=phaseFxModes[this.slot][Math.round(p.algorithm[0])];
    this.bind(requested,p);
    // Transport start: a BPM-synced modulation effect restarts its wave on the
    // first beat (block accurate), so it sits on the beat like the LFOs.
    if(this.alignAt!==undefined&&currentTime+count/sampleRate>this.alignAt){this.alignAt=undefined;if(this.slot==='modulationMode'&&(this.valueSets[this.model.mode].sync??0)>=.5)for(const m of [this.model,this.idle,this.previous])if(m)m.phase=0;}
    const desired=this.read(requested,0),structure=requested+':'+(desired.stages??0)+':'+(desired.springCount??0)+':'+(desired.voices??0)+':'+(desired.oversampling??0);
    if(!this.structure){
      this.structure=structure;this.reset(this.model,requested,desired);this.idling=true;
      // Built while the transport runs: a synced wave starts where one that
      // has run since beat 1 would be.
      const b=this.beat;if(b&&desired.sync>=.5)this.model.phase=(((b.beats+(currentTime-b.at)*b.tempo/60)/Math.max(1/24,desired.division))%1+1)%1;
    }
    if(structure!==this.structure&&!this.previous){
      this.oldValues={...this.valueSets[this.model.mode]};this.previous=this.model;this.model=this.idle;this.reset(this.model,requested,desired);this.fade=0;this.structure=structure;
    }
    let silent=true;
    for(let ch=0;ch<input.length&&silent;ch++){const data=input[ch];for(let i=0;i<count;i++)if(data[i]!==0){silent=false;break;}}
    const mode=this.model.mode;if(mode!==requested)this.bind(mode,p);
    const bypass=p.bypass[0]>=.5,tempos=p.tempo,tempo=tempos[tempos.length-1],smoothing=Math.pow(1-phaseFxGlide,count);
    if(!this.previous&&bypass&&this.mix<.000001){
      // Fully bypassed: pass the block through. Same state updates as the
      // per-sample bypass branch, at block rate.
      const v=this.readBlock(mode,count);this.mix*=smoothing;
      if(!this.idling){this.reset(this.model,mode,v);this.idling=true;}
      this.model.age+=count/sampleRate;if(this.slot==='modulationMode')this.model.phase=(this.model.phase+(v.sync>=.5?tempo/60/v.division:v.rate)*count/sampleRate)%1;
      for(let ch=0;ch<2;ch++){const source=input[ch]??input[0];if(source)output[ch].set(source);else output[ch].fill(0);}
      this.wasBypassed=true;this.quiet=0;this.report(count,p);return true;
    }
    if(!this.previous&&!bypass&&silent&&this.quiet>=this.model.reach(this.valueSets[mode],tempo)+256){
      // Silent input and a decayed model: output and state stay silent, so
      // only the clocks advance. The next non-silent block resumes exactly.
      const v=this.readBlock(mode,count),target=fxClamp(v.mix,0,1);this.mix=target+(this.mix-target)*smoothing;
      if(this.wasBypassed&&mode==='vibrato'){this.model.age=0;this.model.phase=0;}
      this.wasBypassed=false;this.idling=false;this.model.idle(count,v,tempo);this.quiet+=count;
      output[0].fill(0);output[1].fill(0);this.report(count,p);return true;
    }
    this.model.probe=0;let peak=0;const v=this.valueSets[mode],inL=input[0],inR=input[1],constantTempo=tempos.length===1;
    const keys=phaseFxControls[mode],arrays=this.arrays[mode],events=phaseFxEvents[mode];
    this.movingControls.length=0;
    if(count)this.read(mode,0,this.movingControls);
    for(let i=0;i<count;i++){
      if(i&&this.moving)this.readMoving(v,keys,arrays,events,i);
      const left=inL?.[i]??0,right=inR?.[i]??left,sampleTempo=constantTempo?tempo:tempos[i];
      const target=bypass?0:fxClamp(v.mix,0,1);this.mix+=(target-this.mix)*phaseFxGlide;
      if(bypass&&this.mix<.000001){
        if(!this.idling){this.reset(this.model,mode,v);this.idling=true;}
        if(this.previous){this.idle=this.previous;this.previous=null;}this.model.age+=1/sampleRate;if(this.slot==='modulationMode')this.model.phase=(this.model.phase+(v.sync>=.5?sampleTempo/60/v.division:v.rate)/sampleRate)%1;
        output[0][i]=left;output[1][i]=right;this.wasBypassed=true;continue;
      }
      this.idling=false;
      if(this.wasBypassed&&!bypass&&mode==='vibrato'){this.model.age=0;this.model.phase=0;}this.wasBypassed=bypass;
      const a=this.model.process(left,right,v,sampleTempo);let wetL=a[0],wetR=a[1],dryL=this.model.dry[0],dryR=this.model.dry[1];
      const m=Math.max(Math.abs(wetL),Math.abs(wetR));if(m>peak)peak=m;
      if(this.previous){const old=this.previous.process(left,right,this.oldValues,sampleTempo),t=Math.min(1,this.fade/(sampleRate*.032));wetL=old[0]*(1-t)+wetL*t;wetR=old[1]*(1-t)+wetR*t;dryL=this.previous.dry[0]*(1-t)+dryL*t;dryR=this.previous.dry[1]*(1-t)+dryR*t;this.fade++;if(t>=1){this.idle=this.previous;this.previous=null;}peak=Infinity;}
      const align=Math.min(1,this.mix/Math.max(.00001,v.mix));dryL=left+(dryL-left)*align;dryR=right+(dryR-right)*align;
      output[0][i]=dryL*(1-this.mix)+(Number.isFinite(wetL)?fxClamp(wetL,-8,8):0)*this.mix;
      output[1][i]=dryR*(1-this.mix)+(Number.isFinite(wetR)?fxClamp(wetR,-8,8):0)*this.mix;
    }
    // Quiet time of input and model (-120 dB), for the idle path above.
    if(silent&&Math.max(peak,this.model.probe)<.000001)this.quiet+=count;else this.quiet=0;
    this.report(count,p);
    return true;
  }
}
for(const slot of Object.keys(phaseFxModes)){class Stage extends PhaseTrackEffect{};Stage.slot=slot;registerProcessor('phase-track-effect-'+slot,Stage);}
`;
/** The transport's position: `beats` since its start at time `at`. */
export type TransportBeat={at:number;beats:number;tempo:number};
export class WorkletFxStage {
  readonly input:AudioWorkletNode;readonly output:AudioWorkletNode;
  reading?:{mode:string;previousMode?:string;transition:number;values:Record<string,number>;phase:number;age:number;gate:number;time:number;bypass:number;tempo:number;sampleRate:number};
  private reporting=false;
  /** `wet`: the stage only ever plays its effect (Mix 100 %, never bypassed),
   * as a send instance does. Its mix then starts at 100 % instead of fading
   * in from the input, which would pass the dry send signal for a moment.
   * `beat`: for a stage built after the transport start, see StageSlot. */
  constructor(private context:AudioContext|OfflineAudioContext,readonly slot:FxSlot,wet=false,beat?:TransportBeat){this.input=this.output=new AudioWorkletNode(context,`phase-track-effect-${slot}`,{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{slot,telemetry:false,wet,beat}});this.input.port.onmessage=({data})=>{if(this.reporting)this.reading=data;};}
  setReporting(enabled:boolean){if(this.reporting===enabled)return;this.reporting=enabled;this.reading=undefined;this.input.port.postMessage({type:"telemetry",enabled});}
  private live=new Map<string,number>();
  /** Sequencer steps (`live` false) queue their values. A live edit replaces
   * values queued for later by steps planned before it, so e.g. switching an
   * effect off is not undone by the look-ahead; unchanged values keep them. */
  update(p:Patch,at:number,tempo:number,live=false){
    const set=(id:string,value:number)=>{
      const param=this.input.parameters.get(id)!;
      if(live){if(this.live.get(id)===value)return;this.live.set(id,value);param.cancelScheduledValues(at);}
      param.setValueAtTime(value,at);
    };
    set("algorithm",(FX_SLOT_MODES[this.slot] as readonly string[]).indexOf(p[this.slot]));set("bypass",Number(!p.fxEnabled[this.slot]));set("tempo",tempo);
    for(const mode of FX_SLOT_MODES[this.slot]){const values=fxValues(p,mode);for(const c of FX_CONTROLS[mode])set(`fx.${this.slot}.${mode}.${c.key}`,values[c.key]??c.default);}
  }
  /** Restart a BPM-synced modulation wave at `at` (transport start). */
  align(at:number){this.input.port.postMessage({type:"align",at});}
  /** The next live update sets every value again (after suspend). */
  forget(){this.live.clear();}
  cancel(at:number){for(const param of this.input.parameters.values())param.cancelScheduledValues(at);this.live.clear();}
  parameters(id:string){
    if(id===`fx.${this.slot}.mode`)return [this.input.parameters.get("algorithm")!];
    if(id===`fx.${this.slot}.bypass`)return [this.input.parameters.get("bypass")!];
    const direct=this.input.parameters.get(id);if(direct)return [direct];
    return FX_SLOT_MODES[this.slot].flatMap(mode=>FX_CONTROLS[mode].filter(c=>c.param===id).map(c=>this.input.parameters.get(`fx.${this.slot}.${mode}.${c.key}`)!));
  }
  dispose(){this.input.port.postMessage("dispose");this.input.port.onmessage=null;this.input.port.close();this.input.disconnect();parkWorklet(this.input);}
  get time(){return this.context.currentTime;}
}
