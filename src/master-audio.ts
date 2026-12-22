import { clamp } from "./model";
import { MasterPluginSlot } from "./master-plugin";
import type { PluginTarget } from "./master-plugin";
import { SendReturn } from "./master-sends";
import { MASTER_RESONATOR_ID } from "./plugin-api";
import { readyPlugin, subscribePlugins } from "./plugin-host";
import type { MasterFx } from "./model";
import type { CompressorMeter } from "./master-taps";
type Context = AudioContext | OfflineAudioContext;
/** What a plugin window in the master belongs to. */
export type MasterPluginTarget = "resonator" | 0 | 1;
export const EQ_FREQUENCIES = {
  2: [150, 4000],
  3: [120, 1000, 8000],
  8: [63, 125, 250, 500, 1000, 2000, 4000, 8000],
};
export function heatTransfer(
  x: number,
  mode: number,
  amount: number,
  bias: number,
) {
  if (amount < 0.0001) return x;
  const k = 1 + amount * [3, 12, 7, 18, 28, 40, 20, 70][mode];
  const raw = (input: number) => {
    if (mode === 0) return clamp(input * (1 + amount * 2), -1, 1);
    if (mode === 2)
      return (
        Math.tanh(input * k) / k + Math.sin(input * Math.PI) * amount * 0.4
      );
    if (mode === 3) return Math.tanh(input * k);
    if (mode === 4) return clamp(input * k, -0.7, 0.9) * 0.8;
    if (mode === 5) return (Math.atan(input * k) * 2) / Math.PI;
    if (mode === 6)
      return Math.sign(input) * (1 - Math.exp(-Math.abs(input * k))) * 0.8;
    if (mode === 7) return Math.tanh(input * k) * 0.75;
    return Math.tanh(input * k) / Math.tanh(k);
  };
  return clamp(raw(x + bias) - raw(bias), -1, 1);
}
export class MasterProcessor {
  private nodes: AudioNode[] = [];
  private dry: GainNode;
  private wet: GainNode;
  private shaper: WaveShaperNode;
  private tone: BiquadFilterNode;
  private lowCut: BiquadFilterNode;
  private dc: BiquadFilterNode;
  private trim: GainNode;
  private eq: BiquadFilterNode[];
  private compressor: DynamicsCompressorNode;
  private makeup: GainNode;
  /** Compressor paths. The native compressor (`nativeWet`) plays while the
   * sidechain controls are at their defaults, exactly as before. Otherwise
   * a detector worklet listens to the filtered sidechain (a track or the mix)
   * and drives a VCA (`vca`, `vcaWet`) without lookahead, which the dry/wet
   * mix (`mixWet`, `mixDry`) can blend with the dry signal. */
  private nativeWet: GainNode;
  private vca: GainNode;
  private vcaWet: GainNode;
  private mixWet: GainNode;
  private mixDry: GainNode;
  private sidechainFilter: BiquadFilterNode;
  private detector?: AudioWorkletNode;
  private detectorReduction = 0;
  /** Peak of the detector's input over its last report, linear. */
  private detectorInput = 0;
  /** The sidechain track's bus, see setSidechain(). */
  private sidechainTrack?: AudioNode;
  /** What feeds the sidechain filter now. */
  private sidechainFeed?: AudioNode;
  private vcaActive = false;
  private settings?: MasterFx;
  /** What the last update() was made from, see follow(). */
  private applied?: readonly unknown[];
  private disposed = false;
  private matrix: GainNode[];
  private spaceOut: GainNode;
  /** After the EQ: the mix and the returns of Send 1 and Send 2 (in
   * parallel) meet here, so compressor and width hear the whole mix. */
  private sum: GainNode;
  private monoDry: GainNode;
  private monoWet: GainNode;
  private bassHigh: BiquadFilterNode[];
  private bassSum: GainNode;
  private bassLow: BiquadFilterNode[];
  /** Send buses of the tracks into Send 1 and Send 2, see SynthEngine.
   * Their returns meet the mix after the EQ, before the compressor. */
  readonly sends: [GainNode, GainNode];
  private returns: [SendReturn, SendReturn];
  /** Send 1 → Send 2: part of Send 1's return into Send 2, made when used. */
  private cross?: GainNode;
  private unsubscribe?: () => void;
  private levels = new Map<AudioParam, number>();
  private immediate = false;
  private tempo = 118;
  private curveKey = "";
  /** Where the Master FX displays listen, in signal order. */
  readonly points: { drive: AudioNode; eq: AudioNode; compressorInput: AudioNode; stereo: AudioNode; compressor: CompressorMeter };
  /** The drive chain (oversampled WaveShaper and filters) only receives the
   * mix while the drive is switched on. */
  private driving = false;
  private driveTimer?: number;
  /** Likewise the mono-bass crossover. */
  private monoBass = false;
  /** The fixed resonator slot after Mono-Bass, before the limiter (PLG-08). */
  readonly resonator: MasterPluginSlot;
  private monoTimer?: number;
  constructor(
    private c: Context,
    private input: AudioNode,
    output: AudioNode,
  ) {
    const node = <T extends AudioNode>(n: T): T => {
      this.nodes.push(n);
      return n;
    };
    const gain = () => node(c.createGain());
    this.dry = gain();
    this.wet = gain();
    this.trim = gain();
    this.wet.gain.value = 0;
    this.shaper = node(c.createWaveShaper());
    this.shaper.oversample = "2x";
    this.tone = node(c.createBiquadFilter());
    this.tone.type = "lowpass";
    this.lowCut = node(c.createBiquadFilter());
    this.lowCut.type = "highpass";
    this.dc = node(c.createBiquadFilter());
    this.dc.type = "highpass";
    this.dc.frequency.value = 15;
    input.connect(this.dry).connect(this.trim);
    this.lowCut
      .connect(this.shaper)
      .connect(this.dc)
      .connect(this.tone)
      .connect(this.wet)
      .connect(this.trim);
    this.eq = Array.from({ length: 8 }, () => node(c.createBiquadFilter()));
    this.trim.connect(this.eq[0]);
    this.eq.forEach((filter, i) => {
      if (i < 7) filter.connect(this.eq[i + 1]);
    });
    this.compressor = node(c.createDynamicsCompressor());
    this.compressor.ratio.value = 1;
    this.compressor.threshold.value = 0;
    this.makeup = gain();
    this.nativeWet = gain();
    this.vca = gain();
    this.vca.gain.value = 0;
    this.vcaWet = gain();
    this.vcaWet.gain.value = 0;
    this.mixWet = gain();
    this.mixDry = gain();
    this.mixDry.gain.value = 0;
    this.sidechainFilter = node(c.createBiquadFilter());
    this.sidechainFilter.type = "highpass";
    this.sidechainFilter.frequency.value = 20;
    this.sidechainFilter.Q.value = Math.SQRT1_2;
    const join = gain();
    this.sum = gain();
    this.eq[7].connect(this.sum);
    this.sum.connect(this.compressor).connect(this.nativeWet).connect(this.makeup);
    this.sum.connect(this.vca).connect(this.vcaWet).connect(this.makeup);
    this.makeup.connect(this.mixWet).connect(join);
    this.sum.connect(this.mixDry).connect(join);
    const split = node(c.createChannelSplitter(2)),
      merge = node(c.createChannelMerger(2));
    join.connect(split);
    this.matrix = Array.from({ length: 4 }, gain);
    // L' = (L+R)/2 + width*(L-R)/2; R' = (L+R)/2 - width*(L-R)/2.
    split.connect(this.matrix[0], 0);
    split.connect(this.matrix[1], 1);
    split.connect(this.matrix[2], 0);
    split.connect(this.matrix[3], 1);
    this.matrix[0].connect(merge, 0, 0);
    this.matrix[1].connect(merge, 0, 0);
    this.matrix[2].connect(merge, 0, 1);
    this.matrix[3].connect(merge, 0, 1);
    const processor = this;
    this.points = { drive: this.trim, eq: this.eq[7], compressorInput: this.sum, stereo: merge, compressor: {
      get reduction() { return processor.vcaActive ? processor.detectorReduction : processor.compressor.reduction; },
      get keyLevel() { return processor.vcaActive ? processor.detectorInput : undefined; },
    } };
    // Mono bass after the send returns, so their low end is centred as well:
    // a Linkwitz-Riley crossover (two Butterworth sections each),
    // L' = HP(L) + LP((L+R)/2), R' = HP(R) + LP((L+R)/2); the bands sum flat.
    const butterworth = (type: BiquadFilterType) => Array.from({ length: 2 }, () => {
      const filter = node(c.createBiquadFilter());
      filter.type = type;
      // Web Audio reads Q of low- and highpass filters in dB: Butterworth's
      // 1/sqrt(2) is -3.01 dB.
      filter.Q.value = 20 * Math.log10(Math.SQRT1_2);
      return filter;
    });
    this.spaceOut = gain();
    this.monoDry = gain();
    this.monoWet = gain();
    this.monoWet.gain.value = 0;
    this.bassHigh = butterworth("highpass");
    this.bassLow = butterworth("lowpass");
    // A one-channel node down-mixes the stereo pair to (L+R)/2; the wet sum
    // up-mixes the mono band back to both channels.
    this.bassSum = gain();
    this.bassSum.channelCount = 1;
    this.bassSum.channelCountMode = "explicit";
    this.bassSum.channelInterpretation = "speakers";
    // After Mono-Bass the resonator slot; switched off it is a unity path.
    this.resonator = new MasterPluginSlot(c, output);
    this.spaceOut.connect(this.monoDry).connect(this.resonator.input);
    this.bassHigh[0].connect(this.bassHigh[1]).connect(this.monoWet);
    this.bassSum.connect(this.bassLow[0]).connect(this.bassLow[1]).connect(this.monoWet);
    this.monoWet.connect(this.resonator.input);
    merge.connect(this.spaceOut);
    this.returns = [new SendReturn(c, this.sum, this.nodes), new SendReturn(c, this.sum, this.nodes)];
    this.sends = [this.returns[0].bus, this.returns[1].bus];
    // A plugin loaded later (folder chosen, access granted) joins at once.
    if (c instanceof AudioContext) this.unsubscribe = subscribePlugins(() => { if (this.settings && !this.disposed) this.update(this.settings, this.tempo); });
  }
  /** Starts the sidechain detector and the send effects once the worklets
   * are loaded (see SynthEngine.prepare); until then the native compressor
   * plays and the send effects stay silent. */
  upgrade() {
    if (this.disposed || !this.c.audioWorklet) return;
    let changed = false;
    if (!this.detector) try {
      this.detector = new AudioWorkletNode(this.c, "phase-sidechain-detector", {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers",
        processorOptions: { report: !("startRendering" in this.c) },
      });
      this.detector.port.onmessage = ({ data }: MessageEvent<{ reduction: number; input: number }>) => {
        this.detectorReduction = data.reduction;
        this.detectorInput = data.input;
      };
      this.sidechainFilter.connect(this.detector).connect(this.vca.gain);
      changed = true;
    } catch { /* The native compressor keeps playing. */ }
    for (const r of this.returns) if (r.upgrade()) changed = true;
    // The new stages start at their levels: an export renders from here.
    this.immediate = true;
    if (changed && this.settings) this.update(this.settings, this.tempo);
    this.immediate = false;
  }
  /** The bus of the sidechain track (after its effects and fader), or none. */
  setSidechain(track: AudioNode | undefined) {
    this.sidechainTrack = track;
  }
  /** Everything update() depends on. A plugin counts once it is ready. */
  private inputs(p: MasterFx, tempo: number): readonly unknown[] {
    return [p, tempo, this.sidechainTrack, p.enabled && p.resonatorEnabled && readyPlugin(this.c, MASTER_RESONATOR_ID),
      ...p.sends.map((send) => send.plugin && readyPlugin(this.c, send.plugin.id))];
  }
  /** update() for a new project state. While playing live, an edit that
   * leaves the master as it is (a track's control) changes nothing here. */
  follow(p: MasterFx, tempo: number) {
    if (this.c instanceof AudioContext && this.applied) {
      const inputs = this.inputs(p, tempo);
      if (inputs.every((input, i) => input === this.applied![i])) return;
    }
    this.update(p, tempo);
  }
  update(p: MasterFx, tempo = this.tempo) {
    this.settings = p;
    this.tempo = tempo;
    const time = this.c.currentTime;
    const set = (param: AudioParam, value: number) =>
      param.setTargetAtTime(value, time, 0.02);
    const active = p.enabled && p.driveEnabled;
    set(this.dry.gain, active ? 1 - p.mix : 1);
    set(this.wet.gain, active ? p.mix : 0);
    this.routeDrive(active);
    set(this.tone.frequency, p.tone);
    set(this.lowCut.frequency, p.lowCut);
    // Output belongs to the stage: its bypass takes it out as well.
    set(this.trim.gain, 10 ** ((active ? p.output : 0) / 20));
    const key = [p.driveMode, p.drive, p.bias].join(":");
    if (this.curveKey !== key) {
      const curve = new Float32Array(8192);
      for (let i = 0; i < curve.length; i++)
        curve[i] = heatTransfer(
          (i * 2) / (curve.length - 1) - 1,
          p.driveMode,
          p.drive,
          p.bias,
        );
      this.shaper.curve = curve;
      this.curveKey = key;
    }
    const frequencies = EQ_FREQUENCIES[p.eqBands],
      values = p.eqBands === 2 ? p.eq2 : p.eqBands === 3 ? p.eq3 : p.eq8;
    this.eq.forEach((filter, i) => {
      filter.type =
        p.eqBands === 8
          ? "peaking"
          : i === 0
            ? "lowshelf"
            : i === p.eqBands - 1
              ? "highshelf"
              : "peaking";
      set(filter.frequency, frequencies[i] ?? 1000);
      set(filter.Q, p.eqBands === 8 ? 1.1 : 0.7);
      set(filter.gain, p.enabled && p.eqEnabled ? (values[i] ?? 0) : 0);
    });
    set(
      this.compressor.threshold,
      p.enabled && p.compressorEnabled ? p.threshold : 0,
    );
    set(this.compressor.ratio, p.enabled && p.compressorEnabled ? p.ratio : 1);
    set(this.compressor.knee, 10);
    set(this.compressor.attack, p.attack);
    set(this.compressor.release, p.release);
    set(
      this.makeup.gain,
      10 ** ((p.enabled && p.compressorEnabled ? p.makeup : 0) / 20),
    );
    this.updateSidechain(p, set);
    // The Dynamics / Stereo switch bypasses the width together with the
    // compressor, so the whole column is out.
    const width = p.enabled && p.compressorEnabled ? p.width : 1;
    [
      0.5 + width * 0.5,
      0.5 - width * 0.5,
      0.5 - width * 0.5,
      0.5 + width * 0.5,
    ].forEach((value, i) => set(this.matrix[i].gain, value));
    const mono = p.enabled && p.monoBassEnabled;
    set(this.monoDry.gain, mono ? 0 : 1);
    set(this.monoWet.gain, mono ? 1 : 0);
    for (const filter of [...this.bassHigh, ...this.bassLow]) set(filter.frequency, p.monoBassFrequency);
    this.routeMonoBass(mono);
    this.updateSpace(p, time);
    this.resonator.update(p, tempo, this.immediate);
    this.applied = this.inputs(p, tempo);
  }
  /** Keep the latest state for a plugin that has yet to load or be enabled. */
  updatePluginStates(p: MasterFx) {
    this.settings = p;
    this.resonator.setState(p.resonator?.state);
    this.returns.forEach((send, i) => send.setPluginState(p.sends[i].plugin?.state));
  }
  /** The send effects: switching one off closes its feed and return at once,
   * as an insert's bypass did; a track turning its send down lets the tail
   * ring out. Without its stage (no AudioWorklet) a return stays silent. */
  private updateSpace(p: MasterFx, time: number) {
    const level = (param: AudioParam, value: number, at: number) => this.level(param, value, at);
    this.returns.forEach((r, i) => r.update(p, i as 0 | 1, this.tempo, time, level, this.immediate));
    // Send 1 → Send 2: connected the first time it is turned up, so a
    // project without it keeps exactly its graph.
    if (p.send1To2 > 0 && !this.cross) {
      this.cross = this.c.createGain();
      this.cross.gain.value = 0;
      this.nodes.push(this.cross);
      this.returns[0].tap.connect(this.cross).connect(this.returns[1].bus);
    }
    if (this.cross) this.level(this.cross.gain, p.send1To2, time);
  }
  /** Export: opens the native compressor in the silence before the first
   * beat. It starts at full reduction and would open with its release time,
   * up to a second and longer. The real times are back at `until`. */
  openCompressor(p: MasterFx, until: number) {
    for (const [param, open, value] of [[this.compressor.attack, 1, p.attack], [this.compressor.release, 0, p.release]] as const) {
      param.cancelScheduledValues(0);
      param.setValueAtTime(open, 0);
      param.setValueAtTime(value, until);
    }
  }
  /** Transport start: synced effects and plugins start on beat 1. */
  align(at: number) {
    this.resonator.align(at);
    for (const r of this.returns) r.align(at);
  }
  /** The playing plugin of the resonator slot or a send, for its window. */
  pluginTarget(target: MasterPluginTarget): PluginTarget {
    return target === "resonator" ? this.resonator : this.returns[target];
  }
  /** The tails of plugins in the sends (the export adds them). */
  sendPluginTail(index: 0 | 1) { return this.returns[index].pluginTail; }
  /** Only a changed level is set, so editing other controls leaves a fade
   * in progress alone. */
  private level(param: AudioParam, value: number, time: number) {
    if (this.levels.get(param) === value) return;
    this.levels.set(param, value);
    param.cancelScheduledValues(time);
    if (this.immediate) param.setValueAtTime(value, time);
    else param.setTargetAtTime(value, time, 0.02);
  }
  private updateSidechain(p: MasterFx, set: (param: AudioParam, value: number) => void) {
    const compressing = p.enabled && p.compressorEnabled;
    const vca = !!this.detector && compressing && (p.sidechainSource >= 0 || p.sidechainFilter !== 0 || p.compressorMix < 1);
    // The detector hears the chosen track; Off hears the mix at the compressor.
    const feed = vca ? (p.sidechainSource >= 0 ? this.sidechainTrack : this.sum) : undefined;
    if (feed !== this.sidechainFeed) {
      if (this.sidechainFeed) try { this.sidechainFeed.disconnect(this.sidechainFilter); } catch { /* Already detached. */ }
      feed?.connect(this.sidechainFilter);
      this.sidechainFeed = feed;
    }
    this.vcaActive = vca;
    if (!vca) { this.detectorReduction = 0; this.detectorInput = 0; }
    set(this.nativeWet.gain, vca ? 0 : 1);
    set(this.vcaWet.gain, vca ? 1 : 0);
    set(this.mixWet.gain, vca ? p.compressorMix : 1);
    set(this.mixDry.gain, vca ? 1 - p.compressorMix : 0);
    const amount = Math.abs(p.sidechainFilter);
    this.sidechainFilter.type = p.sidechainFilter < 0 ? "lowpass" : "highpass";
    set(this.sidechainFilter.frequency, p.sidechainFilter < 0 ? 20000 * (80 / 20000) ** amount : 20 * (2000 / 20) ** amount);
    if (this.detector) {
      const param = (key: string) => this.detector!.parameters.get(key)!;
      set(param("threshold"), p.threshold);
      set(param("ratio"), p.ratio);
      set(param("knee"), 10);
      set(param("attack"), p.attack);
      set(param("release"), p.release);
    }
  }
  private routeDrive(active: boolean) {
    if (this.driveTimer !== undefined) { window.clearTimeout(this.driveTimer); this.driveTimer = undefined; }
    if (active) {
      if (!this.driving) { this.input.connect(this.lowCut); this.driving = true; }
      return;
    }
    if (!this.driving) return;
    const detach = () => {
      this.driveTimer = undefined;
      try { this.input.disconnect(this.lowCut); } catch { /* Already detached. */ }
      this.driving = false;
    };
    // The wet gain fades with a 20 ms time constant first.
    if (this.c instanceof AudioContext) this.driveTimer = window.setTimeout(detach, 250);
    else detach();
  }
  private routeMonoBass(active: boolean) {
    if (this.monoTimer !== undefined) { window.clearTimeout(this.monoTimer); this.monoTimer = undefined; }
    if (active) {
      if (!this.monoBass) {
        this.spaceOut.connect(this.bassHigh[0]);
        this.spaceOut.connect(this.bassSum);
        this.monoBass = true;
      }
      return;
    }
    if (!this.monoBass) return;
    const detach = () => {
      this.monoTimer = undefined;
      for (const target of [this.bassHigh[0], this.bassSum])
        try { this.spaceOut.disconnect(target); } catch { /* Already detached. */ }
      this.monoBass = false;
    };
    // The crossover fades out with the 20 ms time constant first.
    if (this.c instanceof AudioContext) this.monoTimer = window.setTimeout(detach, 250);
    else detach();
  }
  dispose() {
    this.disposed = true;
    if (this.detector) { this.detector.port.onmessage = null; this.detector.port.postMessage("dispose"); this.detector.disconnect(); }
    if (this.sidechainFeed) try { this.sidechainFeed.disconnect(this.sidechainFilter); } catch { /* Already detached. */ }
    if (this.driveTimer !== undefined) window.clearTimeout(this.driveTimer);
    if (this.monoTimer !== undefined) window.clearTimeout(this.monoTimer);
    this.unsubscribe?.();
    for (const r of this.returns) r.dispose();
    this.resonator.dispose();
    this.nodes.forEach((node) => node.disconnect());
  }
}
