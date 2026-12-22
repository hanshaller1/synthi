import { lfoValue, lfoNoise, lfoFadeGain } from "./lfo";
import { ampEnvelope, modulationCurve, modulationEnvelope } from "./modulation-math";
import { routeCurve, modulationValue, PARAMETER_REGISTRY, getParameter } from "./parameters";
import { pluginParameterRevision } from "./plugin-parameters";
import { generatorOrder, routedGenerators, DYNAMIC_META, modulationRouteKey } from "./parameter-spec";
import { LFO_FIELDS, LFO_MODES, LFO_SHAPES, MOD_SOURCES } from "./modulation-spec";
import type { ModSourceMeta } from "./modulation-spec";
import { FX_SLOT_MODES } from "./fx-spec";
import { createModulationKernel } from "./modulation-kernel";
import { ControlTimeline, removeScheduledModulationRoutes } from "./control-timeline";
import type { ControlEvent } from "./control-timeline";
import { LfoPhase, controlFrame } from "./lfo-phase";
import type { Patch } from "./model";
import { parkWorklet } from "./worklet-module";
type Context=AudioContext|OfflineAudioContext;
export type ModulationReading={values:Record<string,number>;sources:Record<string,number>;time:number;deltas?:Record<string,number>;phases?:number[];bases?:Record<string,number>;variants?:Record<string,string>;confirmed?:string[]};
type ControlRange={min:number;max:number;scale:"linear"|"log";event?:boolean;options?:readonly {value:number;label:string}[];amountScale?:number};
// Read from the live registry: effect plugin parameters join it at run time.
const controlMetadata=(id:string):ControlRange|undefined=>{const m=PARAMETER_REGISTRY[id as keyof typeof PARAMETER_REGISTRY];return m&&{min:m.min,max:m.max,scale:m.scale,event:m.trigger,options:m.options};};
const generatorIds=Object.keys(PARAMETER_REGISTRY).filter(id=>PARAMETER_REGISTRY[id as keyof typeof PARAMETER_REGISTRY].scope==="generator");
const rangeIds=[...new Set(Object.values(MOD_SOURCES).flatMap(raw=>{const m:ModSourceMeta=raw;return [m.depth,m.polarity,m.parameter].filter((id):id is string=>!!id);}))];
const envelopeIds=["attack","decay","sustain","release","ampHold","ampAttackCurve","ampDecayCurve","ampReleaseCurve","filterAttack","filterDecay","filterSustain","filterRelease","filterAttackCurve","filterDecayCurve","filterReleaseCurve"];
export function modulationConfig(p:Patch,ids:readonly string[]){
  const allRoutes=p.mods.filter(r=>r.amount!==0).map(r=>{const m=DYNAMIC_META[r.target as keyof typeof DYNAMIC_META];return {...r,key:modulationRouteKey(r),target:m?.canonical??r.target,condition:m?.canonical?{slot:m.slot,variant:m.variant}:undefined};});
  // Only expose destinations belonging to this processor. Keep the generator
  // graph running so changing routes never freezes/restarts a free-running LFO.
  const needed=new Set<string>(ids);
  const routes=allRoutes.filter(r=>needed.has(r.target)||PARAMETER_REGISTRY[r.target as keyof typeof PARAMETER_REGISTRY]?.scope==="generator"||/^fx\.[^.]+\.mode$/.test(r.target));
  // Share metadata and retain only values actually read by this control graph.
  const keys=new Set([...generatorIds,...envelopeIds,...ids,...routes.map(r=>r.target),...Object.keys(FX_SLOT_MODES).map(slot=>`fx.${slot}.mode`)]);
  const values:Record<string,number>=Object.fromEntries([...keys].map(id=>[id,getParameter(p,id)]));
  const ranges:Record<string,ControlRange>=Object.fromEntries([...keys].flatMap(id=>{const m=controlMetadata(id);return m?[[id,p.modVersion===1?{...m,scale:"linear" as const}:m]]:[];}));
  Object.assign(values,{pitch:0,amplitude:1,pan:p.pan});
  const special:typeof ranges={pitch:{min:-1200,max:1200,scale:"linear",event:false},amplitude:{min:0,max:2,scale:"linear",event:false},pan:{min:-1,max:1,scale:"linear",event:false}};
  if(p.modVersion===1)Object.assign(special,{cutoff:{min:20,max:20000,scale:"linear",amountScale:Math.min(6000,p.cutoff*2)},amplitude:{min:0,max:2,scale:"linear",amountScale:.66}});
  const sourceFlags=Object.fromEntries(routes.map(r=>[r.source,true]));
  // Only routed generators and, if FX variants are modulated, the FX modes are
  // evaluated per step. The track clock still integrates all free phases.
  const generators=Object.fromEntries([...routedGenerators(p.mods)].map(id=>[id,true]));
  const fxModesRouted=allRoutes.some(r=>/^fx\.[^.]+\.mode$/.test(r.target));
  return {values,ranges:{...ranges,...special},routes,ids,sourceFlags,generators,fxModesRouted,order:generatorOrder(p.mods),lfos:p.lfos,modes:{saturationMode:p.saturationMode,modulationMode:p.modulationMode,delayMode:p.delayMode,reverbMode:p.reverbMode},fields:Object.keys(LFO_FIELDS).filter(key=>!(LFO_FIELDS[key as keyof typeof LFO_FIELDS] as {event?:boolean}).event)};
}

export const ControlKernel=createModulationKernel({lfoValue,lfoNoise,lfoFadeGain,ampEnvelope,modulationCurve,modulationEnvelope,routeCurve,modulationValue,modulationModes:LFO_MODES,modulationShapes:LFO_SHAPES,modulationFxModes:FX_SLOT_MODES,Phase:LfoPhase});
export class ControlPlanner {
  readonly timeline:ControlTimeline;
  private options:any;
  constructor(context:Pick<Context,"sampleRate"|"currentTime">,p:Patch,start:number,note:number,velocity:number,seed:number,clock?:ControlPlanner,trackSeed=1,track=false,clockOnly=false,accent=0){
    this.options={config:modulationConfig(p,[]),start,note,velocity,accent,seed,trackSeed,track,clockOnly,sampleRate:context.sampleRate,allSources:!clockOnly};
    this.timeline=new ControlTimeline(()=>new ControlKernel(this.options),context.sampleRate,controlFrame(clockOnly?context.currentTime:start,context.sampleRate),clock?.timeline,typeof AudioContext!=="undefined"&&context instanceof AudioContext?()=>context.currentTime:undefined);
  }
  initial(p:Patch){this.options={...this.options,config:modulationConfig(p,[])};this.timeline.replaceInitial(()=>new ControlKernel(this.options));}
  event(event:ControlEvent){this.timeline.event(event);}
  update(p:Patch,at:number,trigger=false,removedRoutes?:readonly string[]){this.config(modulationConfig(p,[]),at,trigger,removedRoutes);}
  /** A config event, `modulationConfig(p, [])` of the patch, built by the caller. */
  config(config:ReturnType<typeof modulationConfig>,at:number,trigger=false,removedRoutes?:readonly string[]){
    this.event({type:'config',config,at,trigger,removedRoutes});
  }
  expression(key:string,value:number,at:number){this.event({type:'expression',key,value,at});}
  snapshot(time:number){return this.timeline.at(time);}
  dispose(){this.timeline.dispose();}
}
export const modulationProcessor=`
const lfoNoise=${lfoNoise.toString()};
const lfoValue=${lfoValue.toString()};
const lfoFadeGain=${lfoFadeGain.toString()};
const modulationCurve=${modulationCurve.toString()};
const modulationEnvelope=${modulationEnvelope.toString()};
const ampEnvelope=${ampEnvelope.toString()};
const routeCurve=${routeCurve.toString()};
const modulationValue=${modulationValue.toString()};
const Phase=${LfoPhase.toString()};
const createKernel=${createModulationKernel.toString()};
const removeScheduledRoutes=${removeScheduledModulationRoutes.toString()};
const modulationRangeIds=${JSON.stringify(rangeIds)};
const Kernel=createKernel({lfoNoise,lfoValue,lfoFadeGain,modulationCurve,modulationEnvelope,ampEnvelope,routeCurve,modulationValue,Phase,modulationModes:${JSON.stringify(LFO_MODES)},modulationShapes:${JSON.stringify(LFO_SHAPES)},modulationFxModes:${JSON.stringify(FX_SLOT_MODES)}});
const PHASE_MODULATION_HOP=16;
class PhaseModulation extends AudioWorkletProcessor {
  value(c,frame){const a=this.from[c]??0,b=this.to[c]??0;return a+(b-a)*Math.min(1,(frame-this.rampStart+1)/this.rampLength);}
  constructor(options){
    super();this.k=new Kernel({...options.processorOptions,sampleRate});if(options.processorOptions.state)this.k.restore(options.processorOptions.state);this.events=[];this.disposed=false;this.reporting=options.processorOptions.telemetry;this.internalReporting=options.processorOptions.internalTelemetry;this.samples=0;this.clock=new Float32Array(7);this.lastStep=-1;this.from=[];this.to=[];this.rampStart=0;this.rampLength=1;
    this.port.onmessage=({data})=>{
      if(data.type==='dispose'){this.disposed=true;this.port.close();return;}
      if(data.type==='telemetry'){this.reporting=data.enabled;this.k.reporting=data.enabled;this.samples=0;return;}
      if(data.type==='panic')this.events=this.events.filter(e=>e.at<data.at||!(['note','release','lfoTrigger','clockReset','retune'].includes(e.type)||e.trigger));
      if(data.removedRoutes)removeScheduledRoutes(this.events,data.at,data.removedRoutes);
      // In time order without re-sorting: an export posts every event ahead.
      let low=0,high=this.events.length;
      if(typeof data.at==='number'&&data.at===data.at)while(low<high){const mid=(low+high)>>>1;if(this.events[mid].at<=data.at)low=mid+1;else high=mid;}
      else low=high;
      this.events.splice(low,0,data);
    };
  }
  // Writes the current ramps of all outputs for block samples [from, to).
  flush(outputs,from,to){
    if(to<=from)return;
    for(let c=0;c<outputs.length;c++){
      const out=outputs[c][0],a=this.from[c]??0,b=this.to[c]??0;
      if(a===b||this.block+from-this.rampStart+1>=this.rampLength){out.fill(a===b?a:b,from,to);continue;}
      for(let i=from;i<to;i++)out[i]=this.value(c,this.block+i);
    }
  }
  // The next block sample at which a voice kernel can change: an event, the
  // control-rate grid or the telemetry timestamp. Other samples only repeat
  // the current ramp, which flush() writes. The clock stays sample-accurate.
  nextSample(i,count){
    const k=this.k;if(k.clockOnly)return i+1;
    let next=count;
    if(this.events.length){const event=this.events[0].frame-this.block;if(event<next)next=event;}
    if(!k.canSkip()){const grid=(Math.floor((this.block+i)/PHASE_MODULATION_HOP)+1)*PHASE_MODULATION_HOP-this.block;if(grid<next)next=grid;}
    if(this.reporting&&i<count-1&&count-1<next)next=count-1;
    return Math.max(i+1,next);
  }
  process(inputs,outputs){
    if(this.disposed)return false;
    // Read once per block: an accessor of the scope, as sampleRate (see
    // filter-worklet.ts), and the clock asks for it on every sample.
    const block=this.block=currentFrame,count=outputs[0][0].length,k=this.k,shared=inputs[0];
    let written=0;
    for(let i=0;i<count;i=this.nextSample(i,count)){
      const frame=block+i;
      let refresh=i===0||(this.reporting&&i===count-1);
      while(this.events.length&&this.events[0].frame<=frame){
        k.apply(this.events.shift(),frame/sampleRate);
        refresh=true;
      }
      // Refresh on events and at the telemetry timestamp. Between them an
      // unrouted clock only has to publish its sample-accurate shared phases.
      if(!refresh&&k.canSkip()){
        if(k.clockOnly&&k.started&&k.params.active>=.5)k.advanceFreeClocks(frame);
      }else if(k.clockOnly||refresh||frame%PHASE_MODULATION_HOP===0){
        // Voice controls run at a 16-sample control rate and are interpolated
        // below. The shared track clock itself stays sample-accurate.
        if(shared?.length===7)for(let c=0;c<7;c++)this.clock[c]=shared[c][i];
        k.stepFrames=this.lastStep<0?1:Math.max(1,frame-this.lastStep);this.lastStep=frame;
        k.step(frame,shared?.length===7?this.clock:undefined);
        if(!k.clockOnly){
          // Outputs up to here follow the previous ramp; a new one starts now.
          this.flush(outputs,written,i);written=i;
          for(let c=0;c<outputs.length;c++){const id=k.c.ids[c];this.from[c]=this.to[c]===undefined?(k.last[id]??0):this.value(c,frame);this.to[c]=k.last[id]??0;}
          this.rampStart=frame;this.rampLength=PHASE_MODULATION_HOP;
        }
      }
      if(k.clockOnly)for(let c=0;c<7;c++)outputs[0][c][i]=k.clockValues[c];
    }
    if(!k.clockOnly)this.flush(outputs,written,count);
    this.samples+=count;
    // FX output retirement needs these small acknowledgements even with the UI
    // closed. Graph updates must never depend on display telemetry being enabled.
    if((this.reporting||this.internalReporting)&&this.samples>=sampleRate/15){this.samples%=sampleRate/15;
      if(!this.reporting){this.port.postMessage({type:'deltas',deltas:k.last});return true;}
      const ids=[...new Set([...k.c.ids,...k.c.routes.map(r=>r.target)])];
      this.port.postMessage({values:Object.fromEntries(ids.map(id=>[id,k.c.ids.includes(id)?(k.c.values[id]??0)+(k.last[id]??0):k.c.ranges[id]?.event?k.eventValue(id):k.value(id)])),bases:Object.fromEntries([...new Set([...ids,...modulationRangeIds])].map(id=>[id,k.c.values[id]??0])),sources:k.sources,variants:k.modeValues,deltas:k.last,time:(block+count-1)/sampleRate,phases:k.freePhase});
    }
    return true;
  }
}
registerProcessor('phase-modulation',PhaseModulation);
`;
export class Modulator {
  private clockNode?:AudioNode;
  private clock?:Modulator;
  private reporting=false;
  private latestDeltas:Record<string,number>={};
  readonly control?:ControlPlanner;
  readonly trackSeed:number;
  reading:ModulationReading={values:{},sources:{},time:0};
  ids:string[];private destinations=new Map<string,(AudioParam|AudioNode)[]>();
  private nodeRef?:AudioWorkletNode;
  private options:AudioWorkletNodeOptions;
  // Track clocks only run an AudioWorklet while something consumes it.
  private users=0;private idleTimer?:number;private sink?:AudioNode;
  constructor(private context:Context,p:Patch,ids:readonly string[],start:number,note=60,velocity=0,track=false,seed=1,clock?:Modulator,private clockOnly=false,control?:ControlPlanner,accent=0){
    this.ids=[...ids];this.trackSeed=clock?.trackSeed??(clockOnly?seed:1);
    this.control=control??(clockOnly?new ControlPlanner(context,p,start,note,velocity,seed,undefined,this.trackSeed,true,true):undefined);
    // A voice keeps a few spare outputs for targets routed while it is held (extend).
    const outputs=clockOnly?1:track?32:Math.min(32,Math.max(1,ids.length)+4);
    this.options={numberOfInputs:clock?1:0,channelCount:7,channelCountMode:"explicit",channelInterpretation:"discrete",numberOfOutputs:outputs,outputChannelCount:Array(outputs).fill(clockOnly?7:1),processorOptions:{config:modulationConfig(p,ids),start,note,velocity,accent,track,seed,trackSeed:this.trackSeed,clockOnly,telemetry:false,internalTelemetry:context instanceof AudioContext&&track&&!clockOnly}};
    if(!clockOnly)this.createNode();
    if(clock){this.clock=clock;this.clockNode=clock.acquire();this.clockNode.connect(this.node);}
  }
  /** The processor. A track clock creates it on demand, see acquire(). */
  get node(){if(!this.nodeRef)throw new Error("The modulation clock is not running.");return this.nodeRef;}
  private createNode(resume?:{state:unknown;events:ControlEvent[]}){
    const node=new AudioWorkletNode(this.context,"phase-modulation",{...this.options,processorOptions:{...this.options.processorOptions,state:resume?.state}});
    node.port.onmessage=({data})=>{if(data.deltas)this.latestDeltas=data.deltas;if(this.reporting&&!data.type)this.reading=data;};
    for(const event of resume?.events??[])node.port.postMessage(event);
    if(this.reporting)node.port.postMessage({type:"telemetry",enabled:true});
    if(this.sink)node.connect(this.sink);
    this.nodeRef=node;
  }
  /** Keeps a track clock's processor pulled even without consumers. */
  setSink(sink:AudioNode){this.sink=sink;this.nodeRef?.connect(sink);}
  /** Starts (or keeps) the clock processor. It resumes from the CPU timeline,
   * which receives every clock event, so its phases are identical. */
  acquire(){
    if(this.idleTimer!==undefined){window.clearTimeout(this.idleTimer);this.idleTimer=undefined;}
    this.users++;
    if(!this.nodeRef)this.createNode(this.control!.timeline.resume(controlFrame(this.context.currentTime,this.context.sampleRate)));
    return this.nodeRef!;
  }
  /** Offline graphs are built before rendering and keep their clock. */
  releaseNode(){
    this.users=Math.max(0,this.users-1);
    if(this.users>0||!this.nodeRef||!(this.context instanceof AudioContext)||this.idleTimer!==undefined)return;
    this.idleTimer=window.setTimeout(()=>{this.idleTimer=undefined;if(this.users===0)this.dropNode();},1000);
  }
  private dropNode(){
    const node=this.nodeRef;if(!node)return;this.nodeRef=undefined;
    node.port.postMessage({type:"dispose"});node.port.onmessage=null;node.port.close();node.disconnect();parkWorklet(node);this.reading={values:{},sources:{},time:0};
  }
  /** Whether a clock processor is running (diagnostics/benchmarks). */
  get running(){return this.nodeRef!==undefined;}
  setReporting(enabled:boolean){
    if(this.reporting===enabled)return;this.reporting=enabled;this.reading={values:{},sources:{},time:0};
    // The open modulation display is a consumer of the track clock.
    if(this.clockOnly&&enabled)this.acquire();
    this.nodeRef?.port.postMessage({type:"telemetry",enabled});
    if(this.clockOnly&&!enabled)this.releaseNode();
  }
  /** A destination that goes away (a released plugin instance). */
  disconnectDestination(id:string,destination:AudioParam){const index=this.ids.indexOf(id),list=this.destinations.get(id);if(index<0||!list?.includes(destination))return;try{this.node.disconnect(destination,index);}catch{/* Already detached. */}this.destinations.set(id,list.filter(d=>d!==destination));}
  connect(id:string,destination:AudioParam|AudioNode){const index=this.ids.indexOf(id);if(index>=0){this.node.connect(destination as AudioParam,index);const list=this.destinations.get(id)??[];list.push(destination);this.destinations.set(id,list);}}
  extend(wanted:readonly string[]){
    const needed=wanted.filter(id=>!this.ids.includes(id)).length;
    const capacity=this.options.numberOfOutputs??32;
    const available=capacity-this.ids.length+this.ids.filter(old=>!wanted.includes(old)&&Math.abs(this.latestDeltas[old]??Infinity)<.000001).length;
    if(needed>available)return null;
    const added:string[]=[];
    for(const id of wanted){if(this.ids.includes(id))continue;
      let index=this.ids.length<capacity?this.ids.length:this.ids.findIndex(old=>!wanted.includes(old)&&Math.abs(this.latestDeltas[old]??Infinity)<.000001);
      if(index<0)return null;
      const old=this.ids[index];if(old){for(const destination of this.destinations.get(old)??[])this.node.disconnect(destination as AudioParam,index);this.destinations.delete(old);}
      this.ids[index]=id;added.push(id);
    }
    return added;
  }
  private send(event:ControlEvent){const frame=controlFrame(event.at,this.context.sampleRate);this.nodeRef?.port.postMessage({...event,frame});this.control?.event(event);}
  expression(key:"tempo"|"wheel"|"pressure"|"bend",value:number,at=this.context.currentTime){this.send({type:"expression",key,value,at});}
  /** The configs queued in the processor and the CPU timeline, in time
   * order, with the key of the patch they came from (see update()). */
  private queued:{at:number;key:string;trigger:boolean}[]=[];
  /** `config`: the CPU timeline's config (no outputs), `posted`: the one the
   * processor gets, with this modulator's outputs. Its routes and base values
   * are a superset of `config`'s, so the key, built from it, changes with
   * either: an edited route amount or base value is never skipped. */
  private configCache=new WeakMap<Patch,{ids:string;revision:number;key:string;config:ReturnType<typeof modulationConfig>;posted:ReturnType<typeof modulationConfig>}>();
  update(p:Patch,at:number,trigger=false,removedRoutes?:readonly string[]){
    const ids=this.ids.join("|");
    // The ranges of plugin parameters depend on the plugins loaded so far.
    const revision=pluginParameterRevision();
    let cached=this.configCache.get(p);
    if(!cached||cached.ids!==ids||cached.revision!==revision){
      // Without outputs of its own (a track clock) both are the same config:
      // the message is a copy and the CPU timeline never changes it.
      const config=modulationConfig(p,[]),posted=this.ids.length?modulationConfig(p,[...this.ids]):config;
      cached={ids,revision,config,posted,key:`${ids}#${JSON.stringify(posted,(_,v)=>typeof v==="number"&&!Number.isFinite(v)?String(v):v)}`};
      this.configCache.set(p,cached);
    }
    // The sequencer writes every step's patch, mostly the same one. A config
    // equal to the one in effect at its time changes nothing but, as a
    // trigger, the event epoch (values sampled per step): only that is sent.
    // A whole config is some kB that the audio thread deserializes and
    // compares on every step of every track.
    const now=this.context.currentTime;
    let first=0;while(first+1<this.queued.length&&this.queued[first+1].at<=now)first++;
    if(first)this.queued.splice(0,first);
    // An export queues everything ahead: the first entry after `at`, by
    // binary search; the one before it is in effect at `at`.
    let low=0,high=this.queued.length;
    while(low<high){const mid=(low+high)>>>1;if(this.queued[mid].at<=at)low=mid+1;else high=mid;}
    if(low>0&&this.queued[low-1].key===cached.key&&!removedRoutes?.length){
      if(trigger)this.send({type:"epoch",at,trigger:true});
      return;
    }
    this.queued.splice(low,0,{at,key:cached.key,trigger});
    this.nodeRef?.port.postMessage({type:"config",config:cached.posted,at,frame:controlFrame(at,this.context.sampleRate),trigger,removedRoutes});
    this.control?.config(cached.config,at,trigger,removedRoutes);
  }
  note(id:number,note:number,velocity:number,at:number,seed=note+1,accent=0){this.send({type:"note",id,note,velocity,accent,seed,at});}
  release(at:number,id?:number){this.send({type:"release",id,at});}
  retune(note:number,at:number,id?:number){this.send({type:"retune",note,at,id});}
  pressure(value:number,at:number,note?:number){this.send({type:"pressure",value,at,note});}
  triggerLfo(at:number,seed?:number){this.send({type:"lfoTrigger",at,seed});}
  resetClock(at:number){this.send({type:"clockReset",at});}
  panic(at:number){
    this.nodeRef?.port.postMessage({type:"panic",at,frame:controlFrame(at,this.context.sampleRate)});this.control?.timeline.panic(at);
    // Panic drops the trigger configs from `at` on, in both queues.
    this.queued=this.queued.filter(q=>q.at<at||!q.trigger);
  }
  dispose(){
    if(this.idleTimer!==undefined){window.clearTimeout(this.idleTimer);this.idleTimer=undefined;}
    if(this.nodeRef&&this.clockNode)try{this.clockNode.disconnect(this.nodeRef);}catch{/* The clock may already be stopped. */}
    this.clock?.releaseNode();this.clock=undefined;this.clockNode=undefined;
    this.dropNode();this.control?.dispose();
  }
}
