import { NativeFilterFrequencyMeter } from "./filter-meter";
import type { FilterFrequencyReading, NativeFrequencyBounds } from "./filter-meter";
import { getParameter } from "./parameter-spec";
import { PARAMS } from "./model";
import type { Param, Patch } from "./model";
import { FILTER_AUDIO_PARAMS } from "./advanced-filter-worklet";
import { FILTER_KEYS, needsAdvancedFilter } from "./filter-config";
import { createFilterDsp } from "./filter-dsp";
import type { FilterDspSettings } from "./filter-dsp";
import { parkWorklet } from "./worklet-module";

type Context = AudioContext | OfflineAudioContext;
type Branch = { input: AudioNode; gain: GainNode; nodes: AudioNode[]; connections: [AudioNode, AudioNode | AudioParam][]; worklet?: AudioWorkletNode; id:number; bounds?:NativeFrequencyBounds; meter?:NativeFilterFrequencyMeter; reading?:FilterFrequencyReading };
const dsp = createFilterDsp();
export function filterSettings(p: Patch, note = 60): FilterDspSettings {
  return { ...p, native: !needsAdvancedFilter(p), type: p.filterType, mode: p.multimodeType, character: p.filterCharacter, frequency: p.cutoff, detune: 0, note, polarity: p.combPolarity === "negative" ? -1 : 1 };
}
function nativeMode(p: Patch) {
  const m = dsp.mode({ type: p.filterType, mode: p.multimodeType });
  return { type: m.name as BiquadFilterType, stages: m.stages, peak: m.name === "peaking" };
}
const controlDefaults: Record<string, number> = {
  detune: 0, note: 60, polarity: 1, drive: PARAMS.drive[2],
  combFeedback: PARAMS.combFeedback[2], combDamping: PARAMS.combDamping[2], combMix: PARAMS.combMix[2],
  ...Object.fromEntries(FILTER_AUDIO_PARAMS.map((key) => [key, PARAMS[key][2]])),
};
/** Shared control sources retain scheduled envelopes and modulation across
 * topology crossfades. A source only exists once a filter branch or a
 * modulation route uses it; until then its latest value is remembered. A
 * native low-pass therefore runs 3 instead of 13 sources, a bypassed
 * (paraphonic) voice filter none. */
export class VoiceFilter {
  readonly input: GainNode;
  readonly output: GainNode;
  get frequency() { return this.source("frequency").offset; }
  get Q() { return this.source("resonance").offset; }
  get detune() { return this.source("detune").offset; }
  get combFeedback() { return this.source("combFeedback").offset; }
  get combDamping() { return this.source("combDamping").offset; }
  get combMix() { return this.source("combMix").offset; }
  private sources: Record<string, ConstantSourceNode> = {};
  private values: Record<string, number> = { frequency: 2400, resonance: 2.2, ...controlDefaults };
  private branches = new Set<Branch>();
  private branch?: Branch;
  private shape = "";
  private timers = new Set<number>();
  private disposed = false;
  private reporting=false;
  private reportSink?:AudioNode;
  private branchSerial=0;
  /** The settings last applied; filter values of a patch are never written later. */
  private patch?: Patch;
  private noteMoves: { at: number; end: number; from: number; to: number }[] = [];
  constructor(private context: Context, private bypass = false) {
    this.input = context.createGain(); this.output = context.createGain();
    if (bypass) this.input.connect(this.output);
  }
  private source(key: string) {
    let source = this.sources[key];
    if (!source) {
      if (!(key in this.values)) throw new Error(`Unknown filter control: ${key}`);
      source = this.context.createConstantSource();
      source.offset.value = this.values[key];
      source.start();
      this.sources[key] = source;
    }
    return source;
  }
  setReporting(enabled:boolean,sink?:AudioNode){
    const reporting=enabled&&!this.bypass&&!this.disposed&&this.context instanceof AudioContext;
    if(reporting===this.reporting&&(!sink||sink===this.reportSink))return;
    this.reporting=reporting;if(sink)this.reportSink=sink;
    for(const branch of this.branches)this.reportBranch(branch);
  }
  private reportBranch(branch:Branch){
    branch.worklet?.port.postMessage({type:"telemetry",enabled:this.reporting});
    if(!this.reporting){branch.meter?.dispose();branch.meter=undefined;branch.reading=undefined;}
    else if(!branch.worklet&&!branch.meter&&branch.bounds&&this.reportSink&&this.context instanceof AudioContext)
      branch.meter=new NativeFilterFrequencyMeter(this.context,branch.bounds,this.source("frequency"),this.source("detune"),this.reportSink);
  }
  get readings(){
    return [...this.branches].flatMap(branch=>{
      const reading=branch.meter?.reading??branch.reading,gain=branch.gain.gain.value;
      return reading&&gain>1e-5&&this.context.currentTime-reading.time<=.3?[{branch:branch.id,gain,reading}]:[];
    });
  }
  parameter(key: string) { return key in this.values ? this.source(key).offset : undefined; }
  setNote(note: number, when: number, from?: number, glide = 0) {
    this.values.note = note;
    this.rememberNote({ at: when, end: when + glide, from: from ?? note, to: note });
    const offset = this.sources.note?.offset;
    if (!offset) return;
    if (from === undefined) offset.setValueAtTime(note, when);
    else {
      offset.cancelScheduledValues(when);
      offset.setValueAtTime(from, when);
      offset.linearRampToValueAtTime(note, when + glide);
    }
  }
  private rememberNote(move: typeof this.noteMoves[number]) {
    // Keep the last movement before the live clock, and all future events.
    while (this.noteMoves.length > 1 && this.noteMoves[1].at <= this.context.currentTime) this.noteMoves.shift();
    let i = this.noteMoves.length;
    while (i > 0 && this.noteMoves[i - 1].at >= move.at) i--;
    if (this.noteMoves[i]?.at === move.at) this.noteMoves[i] = move;
    else this.noteMoves.splice(i, 0, move);
  }
  /** Rebuilds the shared key tracking after a paraphonic attack or key
   * handover, preserving the pitch reached by any interrupted ramp. */
  scheduleNoteTargets(targets: readonly { at: number; note: number; glide: number }[]) {
    if (!targets.length) return;
    const start = targets[0].at, offset = this.source("note").offset;
    let index = this.noteMoves.length;
    while (index > 0 && this.noteMoves[index - 1].at >= start) index--;
    let previous = this.noteMoves[index - 1];
    this.noteMoves.length = index;
    const pitchAt = (time: number) => previous
      ? time >= previous.end ? previous.to
        : previous.from + (previous.to - previous.from) * Math.max(0, (time - previous.at) / (previous.end - previous.at))
      : this.values.note;
    if (typeof offset.cancelAndHoldAtTime === "function") offset.cancelAndHoldAtTime(start);
    else {
      offset.cancelScheduledValues(start);
      if (previous && start < previous.end) offset.linearRampToValueAtTime(pitchAt(start), start);
    }
    for (let i = 0; i < targets.length; i++) {
      const { at, note, glide } = targets[i];
      const duration = previous?.to === note && previous.end > at ? previous.end - at : glide;
      const from = duration > 0 ? pitchAt(at) : note;
      const move = { at, end: at + duration, from, to: note };
      offset.setValueAtTime(from, at);
      const edge = Math.min(move.end, targets[i + 1]?.at ?? Infinity);
      previous = move;
      if (edge > at) offset.linearRampToValueAtTime(pitchAt(edge), edge);
      this.rememberNote(move);
    }
    this.values.note = targets[targets.length - 1].note;
  }
  private destroy(branch: Branch) {
    if (!this.branches.delete(branch)) return;
    branch.meter?.dispose();if(branch.worklet)branch.worklet.port.onmessage=null;
    this.input.disconnect(branch.input);
    branch.worklet?.port.postMessage("dispose");
    for (const [source, target] of branch.connections) {
      if (target instanceof AudioParam) source.disconnect(target); else source.disconnect(target);
    }
    for (const node of branch.nodes) node.disconnect();
    if (branch.worklet) { branch.worklet.port.close(); parkWorklet(branch.worklet); }
  }
  private setShape(p: Patch, when: number) {
    if (this.bypass || this.disposed) return false;
    const advanced = needsAdvancedFilter(p), mode = nativeMode(p);
    const shape = `${p.filterType}:${p.multimodeType}:${advanced ? p.filterCharacter : "native"}:${p.drivePosition >= .5 ? "post" : "pre"}:${p.combMode}:${p.combInterpolation}:${p.filterOversampling}`;
    if (this.shape === shape) return false;
    const c = this.context, gain = c.createGain(), nodes: AudioNode[] = [gain], connections: Branch["connections"] = [];
    const wire = (key: string, target: AudioParam | AudioNode, scale = 1) => {
      const source = this.source(key);
      if (target instanceof AudioParam) target.value = 0;
      if (scale === 1) { if (target instanceof AudioParam) source.connect(target); else source.connect(target); connections.push([source, target]); }
      else { const weight = c.createGain(); weight.gain.value = scale; source.connect(weight); connections.push([source, weight]); if (target instanceof AudioParam) weight.connect(target); else weight.connect(target); nodes.push(weight); }
    };
    let input: AudioNode, worklet: AudioWorkletNode | undefined,bounds:NativeFrequencyBounds|undefined;
    if (advanced || p.filterType === "comb") {
      if (!c.audioWorklet || typeof AudioWorkletNode === "undefined") throw new Error("Diese Filter benötigen AudioWorklet über HTTPS oder localhost.");
      worklet = new AudioWorkletNode(c, advanced ? "phase-advanced-filter" : "phase-comb-filter", {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit",
        processorOptions: { type: p.filterType, mode: p.multimodeType, character: p.filterCharacter, filterOversampling: p.filterOversampling, drivePosition: p.drivePosition },
      });
      worklet.parameters.forEach((param, key) => wire(({ feedback: "combFeedback", damping: "combDamping", mix: "combMix" } as Record<string, string>)[key] ?? key, param));
      input = worklet; worklet.connect(gain); nodes.push(worklet);
    } else {
      let first: BiquadFilterNode | undefined, last: BiquadFilterNode | undefined;
      for (let i = 0; i < mode.stages; i++) {
        const filter = c.createBiquadFilter(); filter.type = mode.type;
        bounds??={frequency:[filter.frequency.minValue,filter.frequency.maxValue],detune:[filter.detune.minValue,filter.detune.maxValue]};
        wire("frequency", filter.frequency); wire("detune", filter.detune);
        if (mode.peak) { filter.Q.value = 1.2; wire("filterPeakGain", filter.gain, 1 / mode.stages); }
        else {
          // Web Audio adds the legacy .0001 intrinsic Q to the shared resonance input.
          const weight = c.createGain(); weight.gain.value = 1 / mode.stages;
          wire("resonance", weight); filter.Q.value = .0001; weight.connect(filter.Q); nodes.push(weight);
        }
        first ??= filter; last?.connect(filter); last = filter; nodes.push(filter);
      }
      last!.connect(gain); input = first!;
    }
    const old = this.branch, branch: Branch = { input, gain, nodes, connections, worklet, bounds, id:++this.branchSerial };
    if(worklet)worklet.port.onmessage=({data})=>{if(this.reporting)branch.reading=data;};
    this.input.connect(input); gain.connect(this.output); gain.gain.value = old ? 0 : 1;
    if (old) {
      gain.gain.setValueAtTime(0, when); gain.gain.linearRampToValueAtTime(1, when + .012);
      old.gain.gain.cancelScheduledValues(when); old.gain.gain.setTargetAtTime(0, when, .004);
      if (c instanceof AudioContext) {
        const timer = window.setTimeout(() => { this.timers.delete(timer); this.destroy(old); }, Math.max(0, when - c.currentTime) * 1000 + 80);
        this.timers.add(timer);
      }
    }
    this.branches.add(branch); this.branch = branch; this.shape = shape;this.reportBranch(branch); return true;
  }
  private controls(p: Patch, when: number, previous?: Patch, scheduled = false, force = false) {
    for (const key of Object.keys(controlDefaults)) {
      if (key === "detune" || key === "note") continue;
      const value = key === "polarity" ? p.combPolarity === "negative" ? -1 : 1 : getParameter(p,key);
      const old = key === "polarity" ? previous?.combPolarity === "negative" ? -1 : 1 : previous?.[key as Param];
      const param = this.sources[key]?.offset;
      if (scheduled || force || old !== value) this.values[key] = value;
      if (!param) continue;
      if (scheduled) param.setValueAtTime(value, when);
      else if (force || old !== value) { param.cancelScheduledValues(when); param.setTargetAtTime(value, when, .015); }
    }
  }
  update(p: Patch, previous: Patch | undefined, when: number) {
    // Keep note-local locks and sampled topology when an unrelated project
    // value changes. Explicit edits of a filter control still apply live.
    const keys = [...FILTER_KEYS, "drive", "combFeedback", "combDamping", "combMix", "filterType", "multimodeType", "combPolarity", "cutoff", "resonance"] as const;
    const next = previous && this.patch ? { ...p, ...Object.fromEntries(keys.filter((key) => getParameter(p,key) === previous[key]).map((key) => [key, this.patch![key]])) } : p;
    this.controls(next, when, this.patch, false, this.setShape(next, when));
    this.patch = next;
  }
  schedule(p: Patch, when: number) {
    this.setShape(p, when); this.controls(p, when, undefined, true); this.patch = p;
  }
  connect(destination: AudioNode) { return this.output.connect(destination); }
  reset() {
    this.sources.note?.offset.cancelScheduledValues(this.context.currentTime);
    this.noteMoves.length = 0;
    for (const b of this.branches) b.worklet?.port.postMessage("reset");
  }
  dispose() {
    if (this.disposed) return; this.disposed = true;
    for (const timer of this.timers) window.clearTimeout(timer); this.timers.clear();
    for (const branch of this.branches) this.destroy(branch);
    for (const source of Object.values(this.sources)) { source.stop(); source.disconnect(); }
    this.input.disconnect(); this.output.disconnect();
  }
}
/** Prepare the display settings once per patch, outside the frequency loop.
 * `cutoff` may differ from the patch's (envelope peak and sustain). */
export function filterResponse(p: Patch, sampleRate = 48000, note = 60) {
  const settings = filterSettings(p, note);
  // Small-signal Drive gain. Native pre-drive uses a 2048-point interpolated
  // curve; the worklet variant uses the analytic tanh transfer.
  const amount = 1 + p.drive * 14, preWorklet = p.mods.some((m) => m.target === "drive" && m.amount !== 0);
  const drive = p.drive < .005 && !(preWorklet && p.drivePosition < .5) ? 1 : p.drivePosition >= .5 || preWorklet
    ? amount / Math.tanh(amount) : 2047 * Math.tanh(amount / 2047) / Math.tanh(amount);
  return (hz: number, channel = 0, cutoff = p.cutoff) => {
    settings.frequency = cutoff;
    const [re, im] = dsp.response(settings, hz, sampleRate, channel);
    return Math.hypot(re, im) * drive;
  };
}
