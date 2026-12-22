import type { Patch } from "./model";
import { getParameter } from "./parameter-spec";
import { IdleWatch } from "./fx-share";
import { STRIP_MODULES, isStripDynamicsSwitch } from "./strip-spec";
import type { StripDynamicsSwitch, StripParam, StripSettings, StripSwitch } from "./strip-spec";
import { STRIP_DYNAMICS_PROCESSOR, stripDynamicsParameters } from "./strip-worklet";
import { SHELF_SHAPE, STRIP_FILTER_Q } from "./strip-eq";
import { parkWorklet } from "./worklet-module";

type Context = AudioContext | OfflineAudioContext;
type TargetChange = (id: StripParam, param: AudioParam, connected: boolean) => void;
type CompressorLevels = { input: number; output: number };
type CompressorReport = { reduction: number; levels?: CompressorLevels };

const FADE = .008;
const RETIRE = .1;
const STRIP_INPUT_STAGES = ["strip.hp.on", "strip.lp.on", "strip.gate.on", "strip.trans.on"] as const;
const STRIP_ORDER = {
  eqFirst: [...STRIP_INPUT_STAGES, "strip.eq.on", "strip.comp.on"],
  compFirst: [...STRIP_INPUT_STAGES, "strip.comp.on", "strip.eq.on"],
} as const satisfies Record<StripSettings["order"], readonly StripSwitch[]>;
const UNIT_INTERVAL = new Float32Array([0, 0, 1]);

function hold(param: AudioParam, at: number) {
  if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(at);
  else {
    const current = param.value;
    param.cancelScheduledValues(at);
    param.setValueAtTime(current, at);
  }
}

/** Whether the patch needs a module's nodes: switched on, or switched by a route. */
const usesStage = (patch: Patch, on: StripSwitch) =>
  getParameter(patch, on) >= .5 || patch.mods.some((route) => route.target === on && route.amount !== 0);

function automate(param: AudioParam, value: number, at: number, smooth: number) {
  if (smooth) param.setTargetAtTime(value, at, smooth);
  else param.setValueAtTime(value, at);
}

class StripStage {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly targets = new Map<StripParam, AudioParam[]>();
  readonly watch: IdleWatch;
  private nodes: AudioNode[] = [];
  private controls: ConstantSourceNode[] = [];
  /** Values last planned, and those last set by a live edit. */
  private base = new Map<StripParam, number>();
  private live = new Map<StripParam, number>();
  private liveUse?: boolean;
  private dynamics?: AudioWorkletNode;
  private reporting = false;
  reduction = 0;
  compressorLevels?: CompressorLevels;

  constructor(private context: Context, readonly on: StripSwitch, private targetChange: TargetChange, onIdle: () => void) {
    this.input = this.keep(context.createGain());
    this.output = this.keep(context.createGain());
    if (isStripDynamicsSwitch(on)) {
      this.input.connect(this.worklet(on)).connect(this.output);
    } else {
      const wet = on === "strip.eq.on" ? this.eq(this.input) : this.cut(this.input, on === "strip.hp.on" ? "hp" : "lp");
      this.crossfade(this.input, wet, this.output, on);
    }
    this.watch = new IdleWatch(context, () => RETIRE, onIdle);
  }

  get nodeCount() { return this.nodes.length; }

  private keep<T extends AudioNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }

  private bind(id: StripParam, ...params: AudioParam[]) {
    const list = this.targets.get(id) ?? [];
    this.targets.set(id, [...list, ...params]);
    for (const param of params) this.targetChange(id, param, true);
  }

  private control(id: StripParam) {
    const source = this.keep(this.context.createConstantSource());
    source.offset.value = 0;
    source.start();
    this.controls.push(source);
    this.bind(id, source.offset);
    return source;
  }

  private crossfade(a: AudioNode, b: AudioNode, output: AudioNode, id: StripParam) {
    const control = this.control(id);
    const mix = this.keep(this.context.createWaveShaper());
    const inverse = this.keep(this.context.createGain());
    inverse.gain.value = -1;
    const aGain = this.keep(this.context.createGain());
    const bGain = this.keep(this.context.createGain());
    bGain.gain.value = 0;
    mix.curve = UNIT_INTERVAL;
    control.connect(mix).connect(inverse).connect(aGain.gain);
    mix.connect(bGain.gain);
    a.connect(aGain).connect(output);
    b.connect(bGain).connect(output);
  }

  private worklet(stage: StripDynamicsSwitch) {
    const node = this.keep(new AudioWorkletNode(this.context, STRIP_DYNAMICS_PROCESSOR, {
      numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: "clamped-max",
      processorOptions: { stage },
    }));
    this.dynamics = node;
    for (const id of stripDynamicsParameters(stage)) this.bind(id, node.parameters.get(id)!);
    if (stage === "strip.comp.on") node.port.onmessage = ({ data }: MessageEvent<CompressorReport>) => {
      if (!this.reporting) return;
      this.reduction = data.reduction;
      this.compressorLevels = data.levels;
    };
    return node;
  }

  setReporting(enabled: boolean) {
    if (this.on !== "strip.comp.on" || !this.dynamics || this.reporting === enabled) return;
    this.reporting = enabled;
    this.reduction = 0;
    this.compressorLevels = undefined;
    this.dynamics.port.postMessage(enabled ? "report" : "quiet");
  }

  private biquad(type: BiquadFilterType) {
    const node = this.keep(this.context.createBiquadFilter());
    node.type = type;
    return node;
  }

  private cut(input: AudioNode, kind: "hp" | "lp"): AudioNode {
    const type = kind === "hp" ? "highpass" : "lowpass";
    const first = this.biquad(type), second = this.biquad(type);
    // Two cascaded Butterworth sections give the steeper Linkwitz-Riley slope.
    first.Q.value = second.Q.value = STRIP_FILTER_Q;
    input.connect(first).connect(second);
    this.bind(`strip.${kind}.freq`, first.frequency, second.frequency);
    const output = this.keep(this.context.createGain());
    this.crossfade(first, second, output, `strip.${kind}.slope`);
    return output;
  }

  private eq(input: AudioNode): AudioNode {
    const low = this.shelfOrBell(input, "b1", "lowshelf");
    const middle = this.bell(this.bell(low, "b2"), "b3");
    return this.shelfOrBell(middle, "b4", "highshelf");
  }

  private bell(input: AudioNode, band: "b2" | "b3"): BiquadFilterNode {
    const filter = this.biquad("peaking");
    this.bind(`strip.eq.${band}.freq`, filter.frequency);
    this.bind(`strip.eq.${band}.gain`, filter.gain);
    this.bind(`strip.eq.${band}.q`, filter.Q);
    input.connect(filter);
    return filter;
  }

  private shelfOrBell(input: AudioNode, band: "b1" | "b4", shelfType: "lowshelf" | "highshelf") {
    const shelf = this.biquad(shelfType), bell = this.biquad("peaking");
    const shape = this.biquad("peaking");
    this.bind(`strip.eq.${band}.freq`, shelf.frequency, shape.frequency, bell.frequency);

    // Web Audio shelves ignore Q. A bell centred on the shelf turnover adds
    // adjustable curvature without changing the level at either end. Its
    // gain follows both Q and shelf gain, so 0 dB and the default Q stay flat
    // and at the native shelf shape, respectively.
    const gain = this.control(`strip.eq.${band}.gain`);
    gain.connect(shelf.gain);
    gain.connect(bell.gain);
    const q = this.control(`strip.eq.${band}.q`);
    // Q is driven by the summed source on all three branches of this control.
    for (const node of [shape, bell]) {
      node.Q.value = 0;
      q.connect(node.Q);
    }
    const scale = this.keep(this.context.createGain());
    scale.gain.value = .1;
    const curve = this.keep(this.context.createWaveShaper());
    curve.curve = SHELF_SHAPE;
    const colour = this.keep(this.context.createGain());
    colour.gain.value = 0;
    q.connect(scale).connect(curve).connect(colour.gain);
    gain.connect(colour).connect(shape.gain);
    input.connect(shelf).connect(shape);
    input.connect(bell);
    const output = this.keep(this.context.createGain());
    this.crossfade(shape, bell, output, `strip.eq.${band}.type`);
    return output;
  }

  /** Sequencer steps (`scheduled`) queue their values. A live edit replaces
   * what was queued for later, but only for the values it changes: locks
   * planned ahead survive e.g. a fader move (as in WorkletFxStage.update).
   * `live`: the patch of the last live edit, the reference for a stage that
   * a step has created. */
  update(patch: Patch, at: number, scheduled: boolean, immediate: boolean, live: Patch) {
    if (scheduled && !this.live.size) {
      for (const id of this.targets.keys()) this.live.set(id, getParameter(live, id));
      this.liveUse = usesStage(live, this.on);
    }
    for (const [id, params] of this.targets) {
      const value = getParameter(patch, id);
      const previous = this.base.get(id);
      if (value === (scheduled ? previous : this.live.get(id))) continue;
      if (!scheduled) this.live.set(id, value);
      this.base.set(id, value);
      const smooth = immediate || previous === undefined && id !== this.on ? 0 : scheduled ? .003 : FADE;
      for (const param of params) {
        if (!scheduled) hold(param, at);
        automate(param, value, at, smooth);
      }
    }
    const used = usesStage(patch, this.on);
    if (used === (scheduled ? this.watch.activity.last?.active : this.liveUse)) return;
    if (!scheduled) this.liveUse = used;
    this.watch.activity.record(at, used, !scheduled);
    this.watch.plan();
  }

  hold(at: number) {
    this.base.clear();
    this.live.clear();
    this.liveUse = undefined;
    for (const params of this.targets.values()) for (const param of params) hold(param, at);
    this.watch.cancel();
  }

  dispose() {
    this.watch.cancel();
    for (const [id, params] of this.targets) for (const param of params) this.targetChange(id, param, false);
    for (const source of this.controls) source.stop();
    if (this.dynamics) {
      this.dynamics.port.onmessage = null;
      this.dynamics.port.postMessage("dispose");
      this.dynamics.port.close();
    }
    for (const node of this.nodes) node.disconnect();
    if (this.dynamics) parkWorklet(this.dynamics);
  }
}

/** One side of the FX rack. The dry connection needs no extra processing
 * nodes. A rack move crossfades two independent paths, so the graph cannot
 * feed the rack's output back into its input while the move is in progress. */
class StripPath {
  private stages = new Map<StripSwitch, StripStage>();
  private branch?: { input: GainNode; dry: GainNode; wet: GainNode };
  /** From when the signal runs through the stages, undefined while it passes by. */
  private wetAt?: number;
  private watch: IdleWatch;
  private orderWatch: IdleWatch;
  private order: StripSettings["order"] = "eqFirst";
  private pendingOrder?: StripSettings["order"];
  private reporting = false;
  private onContextSuspend = () => {
    if (this.context.state !== "running") this.clear();
  };
  dynamicsReady = false;
  private connections: [AudioNode, AudioNode][] = [];

  constructor(private context: Context, private input: AudioNode, private output: AudioNode, private targetChange: TargetChange, private onRewire: () => void) {
    input.connect(output);
    this.watch = new IdleWatch(context, () => RETIRE, () => this.clear());
    this.orderWatch = new IdleWatch(context, () => FADE * 8, () => {
      const order = this.pendingOrder;
      this.cancelOrderSwitch();
      if (!order || !this.branch) return;
      this.order = order;
      this.wire();
      this.fade(this.context.currentTime, true, FADE);
    });
  }

  setReporting(enabled: boolean) {
    this.reporting = enabled;
    this.stages.get("strip.comp.on")?.setReporting(enabled);
  }

  get reduction() {
    return this.stages.get("strip.comp.on")?.reduction ?? 0;
  }

  get compressorLevels() {
    return this.stages.get("strip.comp.on")?.compressorLevels;
  }

  setOrder(order: StripSettings["order"], at: number) {
    if (order === this.pendingOrder || order === this.order && !this.pendingOrder) return;
    this.cancelOrderSwitch();
    const audibleSwap = this.context instanceof AudioContext && this.context.state === "running" &&
      this.wetAt !== undefined && this.stages.has("strip.eq.on") && this.stages.has("strip.comp.on");
    if (order === this.order) {
      this.fade(at, true, FADE);
    } else if (audibleSwap) {
      // Fade to the dry route before reconnecting the two processors. A
      // second edit can cancel or replace the pending swap without a jump.
      this.pendingOrder = order;
      this.fade(at, false, FADE);
      this.orderWatch.activity.record(at, false, true);
      this.orderWatch.plan();
    } else {
      this.order = order;
      if (this.branch) this.wire();
    }
  }

  private cancelOrderSwitch() {
    this.orderWatch.cancel();
    this.orderWatch.activity.clear();
    this.pendingOrder = undefined;
  }

  targets(id: StripParam) {
    return [...this.stages.values()].flatMap((stage) => stage.targets.get(id) ?? []);
  }

  get nodeCount() {
    let count = this.branch ? 3 : 0;
    for (const stage of this.stages.values()) count += stage.nodeCount;
    return count;
  }

  get eqOutput() {
    let source: AudioNode = this.branch?.input ?? this.input;
    for (const id of STRIP_ORDER[this.order]) {
      source = this.stages.get(id)?.output ?? source;
      if (id === "strip.eq.on") break;
    }
    return source;
  }

  private wire() {
    const branch = this.branch!;
    for (const [from, to] of this.connections) from.disconnect(to);
    this.connections = [];
    let from: AudioNode = branch.input;
    for (const on of STRIP_ORDER[this.order]) {
      const stage = this.stages.get(on);
      if (!stage) continue;
      this.connections.push([from, stage.input]);
      from = stage.output;
    }
    this.connections.push([from, branch.wet]);
    for (const [head, tail] of this.connections) head.connect(tail);
    this.onRewire();
  }

  private remove(on: StripSwitch) {
    const stage = this.stages.get(on);
    if (!stage) return;
    this.stages.delete(on);
    this.wire();
    stage.dispose();
    if (!this.stages.size) this.clear();
  }

  private open() {
    const input = this.context.createGain(), dry = this.context.createGain(), wet = this.context.createGain();
    this.branch = { input, dry, wet };
    dry.gain.value = 1;
    wet.gain.value = 0;
    this.input.disconnect(this.output);
    this.input.connect(dry).connect(this.output);
    this.input.connect(input);
    wet.connect(this.output);
  }

  /** Changes between the stages and the way past them, from `at`. */
  private fade(at: number, wet: boolean, smooth: number) {
    const branch = this.branch;
    if (!branch) return;
    for (const [param, value] of [[branch.dry.gain, Number(!wet)], [branch.wet.gain, Number(wet)]] as const) {
      hold(param, at);
      automate(param, value, at, smooth);
    }
  }

  /** The first step after Stop: the fade ends where that step begins, so its
   * attack is processed in full. */
  private fadeUntil(at: number) {
    const branch = this.branch!, now = this.context.currentTime;
    if (at - now < .001) { this.fade(at, true, 0); return; }
    for (const [param, value] of [[branch.dry.gain, 0], [branch.wet.gain, 1]] as const) {
      const current = param.value;
      param.cancelScheduledValues(0);
      param.setValueAtTime(current, now);
      param.linearRampToValueAtTime(value, at);
    }
  }

  /** `live`: the patch of the last live edit. `resumed`: the first step after
   * Stop. Nothing sounds before it, so the stages settle ahead of it. */
  update(patch: Patch, at: number, scheduled: boolean, immediate: boolean, live: Patch, resumed = false) {
    this.context.removeEventListener("statechange", this.onContextSuspend);
    const opened = !this.branch;
    for (const { on } of STRIP_MODULES) {
      if (this.stages.has(on) || !usesStage(patch, on) || isStripDynamicsSwitch(on) && !this.dynamicsReady) continue;
      if (!this.branch) this.open();
      const stage = new StripStage(this.context, on, this.targetChange, () => this.remove(on));
      stage.setReporting(this.reporting);
      this.stages.set(on, stage);
      this.wire();
    }
    const from = resumed ? this.context.currentTime : at;
    for (const stage of this.stages.values()) stage.update(patch, from, scheduled, immediate || resumed, live);
    if (!this.branch || this.wetAt !== undefined && this.wetAt <= at) return;
    if (![...this.stages.keys()].some((on) => usesStage(patch, on))) return;
    this.wetAt = at;
    if (!this.pendingOrder) {
      if (resumed) this.fadeUntil(at);
      // The stages of a path opened by a step start switched off and pass
      // the signal unchanged: only their own fade is heard, not a second one.
      else this.fade(at, true, immediate || scheduled && opened ? 0 : FADE);
    }
    this.watch.activity.record(at, true, !scheduled);
    this.watch.plan();
  }

  suspend(at: number) {
    if (!this.branch) return;
    if (this.context instanceof AudioContext) {
      // The audio clock used by the fade cannot advance while suspended.
      if (this.context.state !== "running") { this.clear(); return; }
      this.context.addEventListener("statechange", this.onContextSuspend);
    }
    this.cancelOrderSwitch();
    for (const stage of this.stages.values()) stage.hold(at);
    this.wetAt = undefined;
    this.fade(at, false, FADE);
    this.watch.activity.record(at, false, true);
    this.watch.plan();
  }

  private clear() {
    this.context.removeEventListener("statechange", this.onContextSuspend);
    this.cancelOrderSwitch();
    this.watch.cancel();
    this.watch.activity.clear();
    const branch = this.branch;
    if (!branch) return;
    const stages = [...this.stages.values()];
    this.branch = undefined;
    this.wetAt = undefined;
    this.stages.clear();
    this.onRewire();
    this.input.disconnect(branch.input);
    this.input.disconnect(branch.dry);
    branch.input.disconnect();
    branch.dry.disconnect();
    branch.wet.disconnect();
    for (const stage of stages) stage.dispose();
    this.connections = [];
    this.input.connect(this.output);
  }

  dispose() {
    this.clear();
    this.input.disconnect(this.output);
  }
}

export class ChannelStrip {
  private paths: Record<StripSettings["position"], StripPath>;
  private position: StripSettings["position"] = "pre";
  private order: StripSettings["order"] = "eqFirst";
  private enabled = true;
  private suspended = false;
  /** The patch of the last live edit, without step locks. */
  private live?: Patch;
  private reductionUsers = 0;
  private spectrumUsers = 0;
  private spectrum?: { source: AudioNode; analyser: AnalyserNode };
  private disposed = false;

  constructor(private context: Context, input: AudioNode, rackInput: AudioNode, rackOutput: AudioNode, output: AudioNode, targetChange: TargetChange) {
    const rewire = () => this.updateSpectrum();
    this.paths = {
      pre: new StripPath(context, input, rackInput, targetChange, rewire),
      post: new StripPath(context, rackOutput, output, targetChange, rewire),
    };
  }

  get nodeCount() { return this.paths.pre.nodeCount + this.paths.post.nodeCount; }

  get spectrumAnalyser() {
    return this.spectrum?.analyser;
  }

  acquireSpectrum() {
    if ("startRendering" in this.context || this.disposed) return;
    this.spectrumUsers++;
    this.updateSpectrum();
    return () => {
      this.spectrumUsers--;
      this.updateSpectrum();
    };
  }

  private updateSpectrum() {
    const source = this.spectrumUsers && this.enabled && !this.suspended && !this.disposed ? this.paths[this.position].eqOutput : undefined;
    if (source === this.spectrum?.source) return;
    const previous = this.spectrum;
    if (previous) previous.source.disconnect(previous.analyser);
    if (!source) {
      this.spectrum = undefined;
      return;
    }
    const analyser = previous?.analyser ?? this.context.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = .75;
    source.connect(analyser);
    this.spectrum = { source, analyser };
  }

  targets(id: string) {
    return [...this.paths.pre.targets(id as StripParam), ...this.paths.post.targets(id as StripParam)];
  }

  prepareDynamics(patch: Patch, at: number) {
    this.paths.pre.dynamicsReady = this.paths.post.dynamicsReady = true;
    this.update(patch, at, true);
  }

  get dynamicsReady() {
    return this.paths.pre.dynamicsReady;
  }

  get reduction() {
    return this.suspended ? 0 : this.paths[this.position].reduction;
  }

  get compressorLevels() {
    if (!this.enabled || this.suspended || this.context.state !== "running") return undefined;
    return this.paths[this.position].compressorLevels;
  }

  acquireReduction() {
    this.reductionUsers++;
    this.updateReporting();
    return () => {
      this.reductionUsers--;
      this.updateReporting();
    };
  }

  private updateReporting() {
    const report = this.enabled && !this.suspended && this.reductionUsers > 0;
    this.paths.pre.setReporting(report && this.position === "pre");
    this.paths.post.setReporting(report && this.position === "post");
  }

  update(patch: Patch, at: number, immediate: boolean) {
    const { enabled, position, order } = patch.strip;
    this.live = patch;
    if (position !== this.position || this.enabled && !enabled) this.paths[this.position].suspend(at);
    this.enabled = enabled;
    this.position = position;
    this.order = order;
    this.updateReporting();
    // Restoring the patch after Stop must leave the strip idle until the next note.
    if (enabled && !this.suspended) {
      this.paths[position].setOrder(order, at);
      this.paths[position].update(patch, at, false, immediate, patch);
    }
    this.updateSpectrum();
  }

  schedule(patch: Patch, at: number) {
    if (!this.enabled) return;
    // Look-ahead patches carry the preset they were planned with. Only a
    // live edit may move the strip, never a step queued before that edit.
    const resumed = this.suspended;
    if (resumed) {
      this.suspended = false;
      this.updateReporting();
      this.paths[this.position].setOrder(this.order, at);
      this.updateSpectrum();
    }
    this.paths[this.position].update(patch, at, true, at === 0, this.live ?? patch, resumed);
  }

  resume(patch: Patch, at: number) {
    if (this.suspended) this.schedule(patch, at);
  }

  stop(at: number) {
    this.suspended = true;
    this.updateReporting();
    this.updateSpectrum();
    this.paths.pre.suspend(at);
    this.paths.post.suspend(at);
  }

  dispose() {
    this.disposed = true;
    this.updateSpectrum();
    this.paths.pre.dispose();
    this.paths.post.dispose();
  }
}
