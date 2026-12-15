import type { FxSlot, Patch } from "./model";
import { FX_CONTROLS, FX_SLOT_MODES, fxValues } from "./fx-spec";
import { IdleWatch, silenceOutput } from "./fx-share";
import type { FxSharing, SharedEngine, ShareSender } from "./fx-share";
import { DYNAMIC_META } from "./parameter-spec";
import { PARAMETER_REGISTRY } from "./parameters";
import { Modulator } from "./modulation-worklet";
import { WorkletFxStage } from "./fx-worklet";
import type { TransportBeat } from "./fx-worklet";
import { StageSlot } from "./stage-slot";
import { KeyTimeline, PluginSlot } from "./plugin-slot";
import type { RunningPlugin, ScaleKey } from "./plugin-slot";
import { subscribePlugins } from "./plugin-host";
import { pluginParameterMeta } from "./plugin-parameters";
type Context=AudioContext|OfflineAudioContext;
type Values=Record<string,number>;
/** Preserve the transport's beat position across a tempo change. */
export function retimeTransport(beat:TransportBeat|undefined,at:number,tempo:number){
  if(!beat||beat.tempo===tempo)return beat;
  const start=Math.max(beat.at,at);
  return {at:start,beats:beat.beats+(start-beat.at)*beat.tempo/60,tempo};
}
const SHAREABLE_SLOTS=["delayMode","reverbMode"] as const;
type ShareableSlot=(typeof SHAREABLE_SLOTS)[number];
/** Worklet reverbs and delays whose output is linear in their input, so one
 * instance can process the sum of several tracks: no gate, spring drive,
 * tape/dub saturation or input-envelope ducking. Keyed by every setting. */
function sharedWorkletKey(slot:ShareableSlot,mode:string,v:Values,tempo:number){
  if(slot==="reverbMode"&&!["room","hall","plate"].includes(mode))return undefined;
  if(slot==="delayMode"&&!(mode==="pingpong"||mode==="multitap"||mode==="digital"&&!((v.ducking??0)>0)))return undefined;
  const settings=FX_CONTROLS[mode].filter(c=>c.key!=="mix").map(c=>v[c.key]??c.default);
  return `worklet|${slot}|${mode}|${slot==="delayMode"&&v.sync>=.5?tempo:""}|${settings.join("|")}`;
}
/** Release time of a shared worklet instance after its last input. */
function sharedWorkletTail(slot:ShareableSlot,mode:string,v:Values,tempo:number){
  if(slot==="reverbMode")return (v.decay??2.6)+(v.predelay??0)+.3;
  // Mirrors the delay times of the worklet's delay().
  const time=v.sync>=.5?60/tempo*Math.max(1/24,v.division):v.time;
  const right=mode==="pingpong"?(v.sync>=.5?(v.rightDivision>0?60/tempo*v.rightDivision:time):(v.rightTime>0?v.rightTime:time)):time+(mode==="digital"?Math.abs(v.stereoOffset??0):0);
  const feedback=Math.min(.92,Math.max(0,v.feedback??0)),repeats=feedback>0?Math.ceil(Math.log(.001)/Math.log(feedback)):1;
  return Math.min(120,Math.max(time,right)*Math.max(1,repeats)+(mode==="multitap"?time*Math.max(1,v.spacing??1)*2:0)+.3);
}
/** One shared worklet reverb/delay with fixed settings (wet only). */
class SharedWorkletFx implements SharedEngine {
  readonly senders=new Set<ShareSender>();lastUse=0;tail:number;readonly input:AudioWorkletNode;private stage:WorkletFxStage;private out:GainNode;
  constructor(private context:Context,public key:string,readonly slot:ShareableSlot,readonly mode:string,private v:Values,private tempo:number,private output:AudioNode){
    this.stage=new WorkletFxStage(context,slot,true);this.input=this.stage.input;this.out=context.createGain();this.stage.output.connect(this.out).connect(output);
    // Fixed settings take effect immediately.
    this.set(v,tempo,(param,value)=>{param.value=value;});this.tail=sharedWorkletTail(slot,mode,v,tempo);
  }
  set(v:Values,tempo:number,set:(param:AudioParam,value:number)=>void){
    this.v=v;this.tempo=tempo;
    const param=(id:string)=>this.stage.input.parameters.get(id)!;
    set(param("algorithm"),(FX_SLOT_MODES[this.slot] as readonly string[]).indexOf(this.mode));set(param("bypass"),0);set(param("tempo"),tempo);
    for(const c of FX_CONTROLS[this.mode])set(param(`fx.${this.slot}.${this.mode}.${c.key}`),c.key==="mix"?1:v[c.key]??c.default);
    this.tail=sharedWorkletTail(this.slot,this.mode,v,tempo);
  }
  silent=false;
  silence(at:number,silent:boolean){this.silent=silent;silenceOutput(this.out.gain,at,silent);}
  clone(){return new SharedWorkletFx(this.context,this.key,this.slot,this.mode,this.v,this.tempo,this.output);}
  dispose(){this.stage.dispose();this.out.disconnect();}
}
/** `value`: the send level last set. */
type SendLink=ShareSender&{engine:SharedEngine;send:GainNode;watch:IdleWatch;value:number};
type ShareTarget={key:string;mode:string;create:()=>SharedEngine;retune:(engine:SharedEngine)=>void};
/** The send of one rack slot into shared instances (see SharedFxPool). */
class SlotSend {
  private links=new Map<SharedEngine,SendLink>();private current?:SendLink;private mute?:GainNode;
  /** The track is not muted (the sends follow the bus mute/solo gain). */
  private audible=true;
  /** Mute/solo: a muted track stops its share of shared instances, see SharedFxPool. */
  setAudible(audible:boolean,at:number){
    if(audible===this.audible)return;
    this.audible=audible;
    for(const link of this.links.values())this.sharing.pool.sending(link.engine,link,link.value>0&&audible,at,true);
  }
  constructor(private context:Context,private slot:ShareableSlot,private tap:AudioNode,private sharing:FxSharing){}
  get shared(){return [...this.links.values()].some(link=>link.value>0);}
  /** `off`: the effect is switched off (not moved to the insert), see SharedFxPool. */
  update(target:ShareTarget|undefined,mix:number,at:number,off=false){
    const active=target&&this.link(target);
    for(const link of this.links.values()){
      const value=link===active?mix:0;
      this.sharing.pool.sending(link.engine,link,value>0&&this.audible,at,off);
      // As WorkletRack.level: a reopened send drops the 0 a close planned.
      if(value!==link.value){link.send.gain.cancelScheduledValues(at);link.send.gain.setTargetAtTime(value,at,.004);if(value===0)link.send.gain.setValueAtTime(0,at+.04);link.value=value;link.watch.activity.record(at,value>0,false);}
      link.watch.plan();
    }
  }
  private link(target:ShareTarget){
    for(const link of this.links.values())if(link.engine.key===target.key)return (this.current=link);
    const current=this.current,pool=this.sharing.pool;
    // A privately used instance follows edits, so dragging a knob does not
    // leave a trail of instances with their tails behind.
    if(current&&this.links.has(current.engine)&&current.engine.senders.size===1&&current.engine.mode===target.mode&&!pool.has(target.key)){
      pool.rekey(current.engine,target.key);target.retune(current.engine);return current;
    }
    if(!this.mute){
      // Follows the bus mute/solo gain, like a post-fader send.
      this.mute=this.context.createGain();this.mute.gain.value=0;this.sharing.level.connect(this.mute.gain);this.tap.connect(this.mute);
    }
    const send=this.context.createGain();
    send.gain.value=0;this.mute.connect(send);
    const link={
      send,value:0,sending:false,stoppedAt:-Infinity,signalEnd:()=>this.sharing.signalEnd(this.slot),
      watch:new IdleWatch(this.context,()=>.2,()=>this.unlink(link)),
      rebind:(previous:SharedEngine,fresh:SharedEngine)=>{
        this.links.delete(previous);
        try{send.disconnect(previous.input);}catch{/* Already detached. */}
        send.connect(fresh.input);link.engine=fresh;this.links.set(fresh,link);
      },
    } as SendLink;
    link.engine=pool.acquire(target.key,target.create,link);
    send.connect(link.engine.input);
    this.links.set(link.engine,link);return (this.current=link);
  }
  private unlink(link:SendLink){
    if(!this.links.delete(link.engine))return;
    link.watch.cancel();if(this.current===link)this.current=undefined;link.send.disconnect();
    try{this.mute?.disconnect(link.send);}catch{/* Already detached. */}
    this.sharing.pool.release(link.engine,link.watch.activity.last?.at??this.context.currentTime,link);
  }
  dispose(){for(const link of [...this.links.values()])this.unlink(link);this.mute?.disconnect();}
}
export class WorkletRack {
  /** The built-in effects, each built when first needed (see StageSlot). */
  private stages:Record<FxSlot,StageSlot>;private order:FxSlot[]=[];
  private active=false;
  private reporting=false;
  private mod?:Modulator;private sink:GainNode;private previous?:Patch;private tempo=118;private retry?:number;
  // Reverb and delay have explicit input/output nodes around their stage, so
  // they can run as sends into shared instances (see updateSends).
  // pre -> gate -> stage -> post, and pre -> dry -> post. As a send, the gate
  // closes and the dry path carries (1 - mix); the stage keeps its own mix,
  // so the tail that it already holds rings out.
  private pre:Partial<Record<FxSlot,GainNode>>={};private post:Partial<Record<FxSlot,GainNode>>={};
  private gates:Partial<Record<FxSlot,GainNode>>={};private dries:Partial<Record<FxSlot,GainNode>>={};
  private sends:Partial<Record<FxSlot,SlotSend>>={};private levels=new Map<AudioParam,number>();
  private sendPolicy:Partial<Record<FxSlot,boolean>>={};
  /** Slots that can play effect plugins (see PluginSlot), created on first use. */
  private plugins:Partial<Record<FxSlot,PluginSlot>>={};private unsubscribe?:()=>void;
  setSendPolicy(policy:Partial<Record<FxSlot,boolean>>){this.sendPolicy=policy;}
  /** Slots that locks switch on, see EffectRack.setSwitchedSlots. */
  private switched:readonly FxSlot[]=[];
  setSwitchedSlots(slots:readonly FxSlot[]){this.switched=slots;}
  setAudible(audible:boolean,at:number){for(const send of Object.values(this.sends))send.setAudible(audible,at);}
  alignModulation(at:number){this.beat={at,beats:0,tempo:this.tempo};this.stages.modulationMode.stage?.align(at);for(const slot of Object.values(this.plugins))slot.align(at);}
  /** Root and scale of the playing pattern, passed on to effect plugins. */
  /** A scale change of the track: `keys` (shared with the slots) has it already. */
  setKey(key:ScaleKey,at:number){for(const slot of Object.values(this.plugins))slot.setKey(key,at);}
  /** `targets`: AudioParams outside the stages that FX routes drive, the
   * track's send gains (see EffectRack). */
  /** `keys`: the track's scale over time, for plugin instances made later. */
  constructor(private context:Context,private input:AudioNode,private output:AudioNode,private clock?:Modulator,private sharing?:FxSharing,private targets?:(id:string)=>AudioParam[],private keys=new KeyTimeline(),private beat?:TransportBeat){
    this.stages=Object.fromEntries(Object.keys(FX_SLOT_MODES).map(slot=>[slot,new StageSlot(context,slot as FxSlot,{created:stage=>this.connectStage(stage),released:stage=>this.disconnectStage(stage)})])) as Record<FxSlot,StageSlot>;
    this.sink=context.createGain();this.sink.gain.value=0;this.sink.connect(output);
    if(sharing)for(const slot of SHAREABLE_SLOTS){
      const pre=context.createGain(),gate=context.createGain(),dry=context.createGain(),post=context.createGain();
      dry.gain.value=0;pre.connect(gate).connect(this.stages[slot].entry);this.stages[slot].exit.connect(post);pre.connect(dry).connect(post);
      this.pre[slot]=pre;this.gates[slot]=gate;this.dries[slot]=dry;this.post[slot]=post;this.sends[slot]=new SlotSend(context,slot,pre,sharing);
    }
    // A plugin that becomes available (folder loaded, worklet ready) joins
    // the live rack without waiting for the next edit.
    // The base patch of the last live update, not a step's locked one.
    if(context instanceof AudioContext)this.unsubscribe=subscribePlugins(()=>{const base=this.livePatch;if(base&&Object.keys(base.fxPlugins??{}).length)this.update(base,this.context.currentTime,this.tempo,false,undefined,this.active);});
  }
  /** The plugin slot of a Track FX slot, if it has one (its window reads it). */
  pluginTarget(slot:FxSlot){return this.plugins[slot];}
  /** Number of built-in effects with a processor (diagnostics/benchmarks). */
  get builtStages(){return Object.values(this.stages).filter(slot=>slot.stage).length;}
  private head(slot:FxSlot):AudioNode{return this.plugins[slot]?.entry??this.pre[slot]??this.stages[slot].entry;}
  private tail(slot:FxSlot):AudioNode{return this.plugins[slot]?.exit??this.post[slot]??this.stages[slot].exit;}
  /** Reconnects the chain after `change` (order or a new plugin slot); in one
   * task, so the audio thread sees a single graph change. */
  private rewire(change:()=>void){
    if(this.order.length){this.input.disconnect(this.head(this.order[0]));for(const slot of this.order)this.tail(slot).disconnect();}
    change();
    if(this.order.length){this.input.connect(this.head(this.order[0]));this.order.forEach((slot,i)=>this.tail(slot).connect(i===3?this.output:this.head(this.order[i+1])));}
  }
  private pluginSlot(slot:FxSlot,silent:boolean){
    let path=this.plugins[slot];
    if(!path)this.rewire(()=>{
      const head=this.pre[slot]??this.stages[slot].entry,tail=this.post[slot]??this.stages[slot].exit;
      path=this.plugins[slot]=new PluginSlot(this.context,slot,head,tail,{created:running=>this.connectPlugin(running),released:running=>this.disconnectPlugin(running)},this.keys,silent);
    });
    return path!;
  }
  /** A new built-in stage: routes that already target its parameters. */
  private connectStage(stage:WorkletFxStage){
    if(this.mod)for(const id of this.mod.ids)for(const param of stage.parameters(id))this.mod.connect(id,param);
  }
  private disconnectStage(stage:WorkletFxStage){
    if(this.mod)for(const id of this.mod.ids)for(const param of stage.parameters(id))this.mod.disconnectDestination(id,param);
  }
  /** A new plugin instance: routes that already target its parameters. */
  private connectPlugin(running:RunningPlugin){
    if(!this.mod)return;
    const prefix=`plugin.${running.plugin.manifest.id}.`;
    for(const [key,param] of running.instance.parameters)this.mod.connect(prefix+key,param);
  }
  private disconnectPlugin(running:RunningPlugin){
    if(!this.mod)return;
    const prefix=`plugin.${running.plugin.manifest.id}.`;
    for(const [key,param] of running.instance.parameters)this.mod.disconnectDestination(prefix+key,param);
  }
  /** Reverb/delay as the last switched-on stage of a centred rack without FX
   * modulation runs as a send into a shared instance, if the track's locks
   * allow it (see EffectRack.setSendPolicy). Equivalent to the insert. */
  private updateSends(p:Patch,at:number,tempo:number){
    const sharing=this.sharing;if(!sharing)return;
    // The channel strip is no part of the rack. Placed after it, it rules the
    // sharing out itself (see SynthEngine.sharingPolicy).
    const routed=this.ids(p).some(id=>!id.startsWith("strip.")),centred=p.modVersion===2||p.pan===0;
    const last=[...this.order].reverse().find(slot=>p.fxEnabled[slot]);
    for(const slot of SHAREABLE_SLOTS){
      const mode=p[slot],v=fxValues(p,mode),mix=p.fxEnabled[slot]?v.mix:0;
      // A slot with an effect plugin always plays as an insert.
      const key=!routed&&centred&&slot===last&&this.sendPolicy[slot]&&p.fxEnabled[slot]&&!p.fxPlugins?.[slot]?sharedWorkletKey(slot,mode,v,tempo):undefined;
      this.level(this.gates[slot]!.gain,key===undefined?1:0,at);
      this.level(this.dries[slot]!.gain,key===undefined?0:1-mix,at);
      this.sends[slot]!.update(key===undefined?undefined:{key,mode,
        create:()=>new SharedWorkletFx(this.context,key,slot,mode,v,tempo,sharing.pool.output),
        retune:engine=>(engine as SharedWorkletFx).set(v,tempo,(param,value)=>param.setValueAtTime(value,at))},mix,at,!p.fxEnabled[slot]);
    }
  }
  // The first setting has nothing to crossfade from and applies at once. A
  // closed path lands on exactly 0 (setTargetAtTime only approaches it), so
  // the stage behind it sees silence and can idle.
  private level(param:AudioParam,value:number,at:number){
    const previous=this.levels.get(param);if(previous===value)return;
    if(previous===undefined)param.setValueAtTime(value,at);
    // From `at` on this value replaces what was planned: a close lands on
    // exactly 0 40 ms later, which would else shut a path reopened meanwhile
    // while the cache already counts it as open.
    else{param.cancelScheduledValues(at);param.setTargetAtTime(value,at,.004);if(value===0)param.setValueAtTime(0,at+.04);}
    this.levels.set(param,value);
  }
  /** All effects of the track are off and the native path takes over: the
   * stages go to bypass and the sends close, so nothing of this rack stays
   * audible (its output is faded out by EffectRack, as before). update()
   * restores everything. */
  suspend(at:number){
    this.active=false;
    // Steps planned before switching off must not switch a stage on again.
    for(const stage of Object.values(this.stages))stage.suspend(at,this.switched.includes(stage.slot));
    for(const slot of Object.values(this.plugins))slot.suspend(at,this.switched.includes(slot.slot));
    for(const slot of SHAREABLE_SLOTS){
      if(!this.sends[slot])continue;
      this.sends[slot]!.update(undefined,0,at,true);
      this.level(this.gates[slot]!.gain,1,at);this.level(this.dries[slot]!.gain,0,at);
    }
  }
  setReporting(enabled:boolean){this.reporting=enabled;this.mod?.setReporting(enabled);for(const stage of Object.values(this.stages))stage.setReporting(enabled);}
  /** A node outside the rack was created or released after the modulator. */
  setExternalTarget(id: string, param: AudioParam, connected: boolean) {
    if (connected) this.mod?.connect(id, param);
    else this.mod?.disconnectDestination(id, param);
  }
  private destinations(id:string){return [...Object.values(this.stages).flatMap(stage=>stage.parameters(id)),...Object.values(this.plugins).flatMap(slot=>slot.parameters(id)),...this.targets?.(id)??[]];}
  // Routes to a plugin that is not loaded have no range yet (placeholder):
  // they join once it loads, then with the manifest's range.
  private ids(p:Patch){return [...new Set(p.mods.filter(r=>PARAMETER_REGISTRY[r.target as keyof typeof PARAMETER_REGISTRY]?.scope==="fx"&&!pluginParameterMeta(r.target)?.placeholder).map(r=>DYNAMIC_META[r.target as keyof typeof DYNAMIC_META]?.canonical??r.target))];}
  private livePatch?:Patch;
  /** The patch as the built-in stages get it. A slot with an effect plugin
   * keeps its built-in stage off: it passes the dry signal while the plugin
   * is off, missing or loading. */
  private staged(p:Patch):Patch{
    const plugged=Object.entries(p.fxPlugins??{}).filter(([,choice])=>choice);
    return plugged.length?{...p,fxEnabled:{...p.fxEnabled,...Object.fromEntries(plugged.map(([slot])=>[slot,false]))}}:p;
  }
  private updatePlugins(p:Patch,at:number,tempo:number,step:boolean,active:boolean,silent:boolean){
    for(const [slot,choice] of Object.entries(p.fxPlugins??{}))if(choice)this.pluginSlot(slot as FxSlot,silent);
    for(const slot of Object.values(this.plugins)){
      // The slot's bypass value opens the plugin's gains, including in steps
      // with locks. Matrix bypass routes target the built-in stage.
      const keep=this.context instanceof AudioContext&&p.fxVersion===2&&this.switched.includes(slot.slot);
      slot.update(p,at,tempo,{live:!step,enabled:active&&p.fxEnabled[slot.slot],keep,beat:this.beat,livePatch:this.livePatch,previous:this.previous});
    }
  }
  update(p:Patch,at:number,tempo=this.tempo,step=false,removedRoutes?:readonly string[],active=true,triggerModulation=step){
    this.active=active;
    this.beat=retimeTransport(this.beat,at,tempo);
    this.tempo=tempo;if(!step)this.livePatch=p;
    const silent=!this.order.length;
    if(this.order.join()!==p.fxOrder.join()){
      if(this.order.length)this.input.disconnect(this.head(this.order[0]));
      for(const slot of Object.keys(this.stages) as FxSlot[])this.tail(slot).disconnect();this.order=[...p.fxOrder];
      this.input.connect(this.head(this.order[0]));this.order.forEach((slot,i)=>this.tail(slot).connect(i===3?this.output:this.head(this.order[i+1])));
    }
    if(!active&&!removedRoutes?.length){
      this.updatePlugins(p,at,tempo,step,active,silent);
      if(triggerModulation)this.mod?.update(p,at,true);
      return;
    }
    const ids=this.ids(p);
    const staged=this.staged(p),state=()=>({live:this.livePatch&&this.staged(this.livePatch),previous:this.previous&&this.staged(this.previous),beat:this.beat,silent});
    const needed=(slot:FxSlot)=>staged.fxEnabled[slot]||ids.includes(`fx.${slot}.bypass`)||this.switched.includes(slot)&&!p.fxPlugins?.[slot];
    for(const stage of Object.values(this.stages))stage.update(staged,at,tempo,step,needed(stage.slot),state);
    this.updatePlugins(p,at,tempo,step,active,silent);
    this.updateSends(p,at,tempo);
    if(!this.mod){
      // Without FX routes there is nothing to modulate: no control worklet and
      // no track clock are needed until the first route appears.
      if(ids.length){
        this.mod=new Modulator(this.context,p,ids,at,60,0,true,1,this.clock);this.mod.node.connect(this.sink,0);this.mod.setReporting(this.reporting);
        for(const id of ids)for(const destination of this.destinations(id))this.mod.connect(id,destination);
        this.mod.expression("tempo",tempo,at);for(const [key,value] of Object.entries(this.expressions))this.mod.expression(key as "wheel",value,at);
        // A route added while notes sound: the control kernel still needs them.
        for(const [noteId,n] of this.notes)if(n.release===undefined||n.release>at){this.mod.note(noteId,n.note,n.velocity,n.at,n.seed,n.accent);if(n.release!==undefined)this.mod.release(n.release,noteId);}
      }
    }else if(!ids.length&&this.context instanceof AudioContext){
      // The last FX route was removed live: its control worklet and the hold
      // on the track clock go, until a route appears again (see above).
      if(this.retry!==undefined){window.clearTimeout(this.retry);this.retry=undefined;}
      this.mod.dispose();this.mod=undefined;
    }else{
      const added=this.mod.extend(ids);
      if(added)for(const id of added)for(const destination of this.destinations(id))this.mod.connect(id,destination);
      else if(this.context instanceof AudioContext&&this.retry===undefined)this.retry=window.setTimeout(()=>{this.retry=undefined;if(this.livePatch)this.update(this.livePatch,this.context.currentTime,this.tempo,false,undefined,this.active);},60);
      this.mod.update(p,at,triggerModulation,removedRoutes);
    }
    this.mod?.expression("tempo",tempo,at);this.previous=p;
  }
  /** Recent notes, so that a control worklet created later knows them. */
  private notes=new Map<number,{note:number;velocity:number;at:number;seed?:number;accent:number;release?:number}>();
  note(id:number,note:number,velocity:number,p:Patch,at:number,seed?:number,accent=0){
    for(const [key,n] of this.notes)if(n.release!==undefined&&n.release<at-30)this.notes.delete(key);
    this.notes.set(id,{note,velocity,at,seed,accent});
    this.update(p,at,this.tempo,true);this.mod?.note(id,note,velocity,at,seed,accent);
  }
  release(id:number,at:number){const n=this.notes.get(id);if(n)n.release=Math.min(n.release??Infinity,at);this.mod?.release(at,id);}
  retune(id:number,note:number,at:number){const n=this.notes.get(id);if(n)n.note=note;this.mod?.retune(note,at,id);}
  triggerLfo(at:number,seed?:number){this.mod?.triggerLfo(at,seed);}
  pressure(value:number,at:number,note?:number){this.mod?.pressure(value,at,note);}
  private expressions:Partial<Record<"wheel"|"pressure"|"bend",number>>={};
  expression(key:"tempo"|"wheel"|"pressure"|"bend",value:number,at:number){if(key!=="tempo")this.expressions[key]=value;if(key==="tempo"&&this.livePatch)this.update(this.livePatch,at,value,false,undefined,this.active);this.mod?.expression(key,value,at);}
  panic(at:number,base?:Patch){
    for(const n of this.notes.values())if(n.release===undefined||n.release>at)n.release=at;
    this.mod?.panic(at);
    for(const stage of Object.values(this.stages))stage.cancel(at);
    for(const slot of Object.values(this.plugins))slot.cancel(at);
    // Refresh step-sampled modulation while restoring the effect values as a live edit.
    if(base)this.update(base,at,this.tempo,false,undefined,this.active,true);
    else this.suspend(at);
  }
  get reading(){
    const reading=this.mod?.reading??{values:{},sources:{},time:0};
    const values={...reading.values},variants={...reading.variants},confirmed:string[]=[];let time=reading.time;
    for(const [slot,{stage}] of Object.entries(this.stages)){
      const actual=stage?.reading;if(!actual||this.context.currentTime-actual.time>.3)continue;variants[slot]=actual.mode;time=Math.max(time,actual.time);
      for(const c of FX_CONTROLS[actual.mode]){const value=actual.values[c.key];values[`fx.${slot}.${actual.mode}.${c.key}`]=value;confirmed.push(`fx.${slot}.${actual.mode}.${c.key}`);if(c.param){values[c.param]=value;confirmed.push(c.param);}}
      confirmed.push(`fx.${slot}.mode`,`fx.${slot}.bypass`);
      values[`fx.${slot}.mode`]=(FX_SLOT_MODES[slot as FxSlot] as readonly string[]).indexOf(actual.mode);
      values[`fx.${slot}.previousMode`]=actual.previousMode?(FX_SLOT_MODES[slot as FxSlot] as readonly string[]).indexOf(actual.previousMode):-1;
      values[`fx.${slot}.transition`]=actual.transition;
      for(const key of ["phase","age","gate","bypass","tempo","sampleRate"] as const)values[`fx.${slot}.${key}`]=actual[key];
    }
    // The send gains follow the modulator's values directly.
    for(const id of Object.keys(values))if(this.targets?.(id).length)confirmed.push(id);
    return {...reading,values,variants,time,confirmed};
  }
  dispose(){this.unsubscribe?.();if(this.retry!==undefined)window.clearTimeout(this.retry);for(const slot of Object.values(this.plugins))slot.dispose();this.mod?.dispose();this.sink.disconnect();if(this.order.length)this.input.disconnect(this.head(this.order[0]));for(const stage of Object.values(this.stages))stage.dispose();for(const send of Object.values(this.sends))send.dispose();for(const node of [...Object.values(this.pre),...Object.values(this.gates),...Object.values(this.dries),...Object.values(this.post)])node.disconnect();}
}
