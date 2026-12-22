import type { Modulator } from "./modulation-worklet";
import { retimeTransport, WorkletRack } from "./worklet-rack";
import type { TransportBeat } from "./fx-worklet";
import { KeyTimeline } from "./plugin-slot";
import type { ScaleKey } from "./plugin-slot";
import { fxValues } from "./fx-spec";
import { PARAMETER_REGISTRY } from "./parameters";
import { clamp } from "./model";
import { IdleWatch, SharedFxPool, silenceOutput } from "./fx-share";
import type { FxSharing, SharedEngine, ShareSender } from "./fx-share";
export { SharedFxPool };
import type { FxSlot, Param, Patch } from "./model";
type Context = AudioContext | OfflineAudioContext;
type Values = Record<string, number>;
export function transfer(x: number, mode: string, v: Values) {
  if (mode === "soft" && (v.drive ?? 0.2) < 0.0001) return x;
  const drive = 1 + (v.drive ?? 0.2) * 35;
  if (mode === "hard")
    return clamp(x * drive, -(v.threshold ?? .7)*(1-Math.max(0,v.symmetry??0)*.95), (v.threshold ?? .7)*(1+Math.min(0,v.symmetry??0)*.95));
  if (mode === "fold")
    return (
      (2 / Math.PI) *
      Math.asin(
        Math.sin(
          (((x + (v.bias ?? 0)) * (v.folds ?? 2) * Math.PI) / 2) *
            (1 + (v.drive ?? 0) * 2),
        ),
      )
    );
  if (mode === "crush") {
    const levels = 2 ** Math.round(v.bits ?? 8);
    return (
      Math.round(clamp(x * (1 + (v.drive ?? 0) * 3), -1, 1) * levels) / levels
    );
  }
  if (mode === "diode") {
    const bias = v.bias ?? 0.1,
      a = v.asymmetry ?? 0.6;
    // Asymmetric below the biased operating point and continuous there
    // (see fx-dsp: a jump at x = 0 made quiet signals as loud as loud ones).
    const shape = (z: number) => Math.tanh(z < 0 ? z * (1 - a * 0.8) : z);
    return (shape((x + bias) * drive) - shape(bias * drive)) * 0.8;
  }
  return Math.tanh(x * drive * (1 + (v.warmth ?? 0) * 0.5)) / Math.tanh(drive);
}
function curve(mode: string, v: Values) {
  const data = new Float32Array(8192);
  for (let i = 0; i < data.length; i++)
    data[i] = transfer((i * 2) / (data.length - 1) - 1, mode, v);
  return data;
}
function impulse(c: Context, mode: string, v: Values) {
  const seconds = v.decay,
    data = c.createBuffer(2, Math.ceil(seconds * c.sampleRate), c.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    let seed = 7361 + channel * 2311,
      low = 0;
    const out = data.getChannelData(channel);
    for (let i = 0; i < out.length; i++) {
      const t = i / c.sampleRate,
        x = i / out.length;
      seed = (seed * 16807) % 2147483647;
      const noise = seed / 1073741823.5 - 1;
      low += 0.13 * (noise - low);
      if (mode === "spring")
        out[i] =
          (Math.sin(
            2 *
              Math.PI *
              ((130 + v.tension * 300) * t +
                (50 + v.tension * 180) * Math.sqrt(t + 0.0001)),
          ) *
            0.35 +
            Math.sin(
              2 *
                Math.PI *
                (493 * t + 48 * Math.sqrt(t + 0.0001) + channel * 0.3),
            ) *
              0.2 +
            low * 0.45) *
          Math.exp(-6 * x);
      else if (mode === "gated")
        out[i] =
          noise * Math.min(1, t * 70) * clamp((v.gate - x) / 0.04, 0, 1) * 0.6;
      else if (mode === "room") {
        const early = [0.011, 0.019, 0.031, 0.047, 0.073].some(
          (r) => Math.abs(t - r * (1 + channel * 0.07)) < 1 / c.sampleRate,
        );
        out[i] =
          low * Math.exp(-8 * x) * 0.5 +
          (early ? (v.early ?? 0.5) * 1.4 * Math.exp(-t * 15) : 0);
      } else if (mode === "plate")
        out[i] =
          (noise - low * 0.6) * Math.exp(-4.5 * x) * Math.min(1, t * 180);
      else
        out[i] =
          (low * 0.7 + noise * 0.3) * Math.exp(-4 * x) * Math.min(1, t * 35);
    }
  }
  return trimImpulse(c, data);
}
/** Convolution cost grows with the impulse length. Samples after the last one
 * above -80 dB of the peak are inaudible (e.g. the silence after a gated
 * reverb's gate), so the buffer ends there. The browser would normalize the
 * response by its RMS power per sample, which depends on the length. The
 * normalization of the full response is therefore applied here (Web Audio's
 * algorithm with the -58 dB calibration of the browser engines) and the
 * convolver runs with `normalize = false`: the output is unchanged. */
function trimImpulse(c: Context, data: AudioBuffer) {
  const channels = Array.from({ length: data.numberOfChannels }, (_, i) => data.getChannelData(i));
  let peak = 0, power = 0;
  for (const channel of channels)
    for (let i = 0; i < channel.length; i++) {
      const sample = channel[i];
      peak = Math.max(peak, Math.abs(sample));
      power += sample * sample;
    }
  power = Math.sqrt(power / (channels.length * data.length));
  if (!Number.isFinite(power) || power < 0.000125) power = 0.000125;
  const scale = (10 ** (-58 / 20) / power) * (44100 / data.sampleRate) * (channels.length === 4 ? 0.5 : 1);
  const threshold = peak * 1e-4;
  let end = 0;
  for (const channel of channels)
    for (let i = channel.length - 1; i >= end; i--)
      if (Math.abs(channel[i]) > threshold) { end = i + 1; break; }
  const trimmed = c.createBuffer(data.numberOfChannels, Math.max(1, Math.min(data.length, end)), data.sampleRate);
  channels.forEach((channel, i) => {
    const out = trimmed.getChannelData(i);
    for (let j = 0; j < out.length; j++) out[j] = channel[j] * scale;
  });
  return trimmed;
}

type FxSetter = (p: AudioParam, v: number) => void;
type FxApply = (v: Values, set: FxSetter) => void;
type FxGraph = { feed: GainNode; gate: GainNode; apply: FxApply; dispose: () => void };
/** Builds one legacy effect algorithm from `feed` (input) to `gate` (output,
 * initially silent). `apply` sets its parameters; `dispose` releases it. */
function createFxGraph(c: Context, slot: FxSlot, mode: string, at: number): FxGraph {
  const nodes: AudioNode[] = [],
    oscillators: OscillatorNode[] = [];
  const node = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };
  const gain = (value = 1) => {
    const n = node(c.createGain());
    n.gain.value = value;
    return n;
  };
  const osc = () => {
    const o = node(c.createOscillator());
    oscillators.push(o);
    o.start(at);
    return o;
  };
  const feed = gain(),
    gate = gain(0);
  let apply: FxApply = () => {};
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const o of oscillators) {
      try {
        o.stop();
      } catch {
        /* Ended during disposal. */
      }
    }
    nodes.forEach((n) => n.disconnect());
  };
  if (slot === "saturationMode") {
    const shaper = node(c.createWaveShaper()),
      tone = node(c.createBiquadFilter()),
      dc = node(c.createBiquadFilter());
    shaper.oversample = mode === "crush" ? "none" : "2x";
    tone.type = "lowpass";
    dc.type = "highpass";
    dc.frequency.value = 15;
    feed.connect(shaper).connect(tone).connect(dc).connect(gate);
    let key = "";
    apply = (v, set) => {
      const next = JSON.stringify([
        v.drive,
        v.threshold,
        v.folds,
        v.bias,
        v.bits,
        v.asymmetry,
        v.warmth,
      ]);
      if (key !== next) {
        shaper.curve = curve(mode, v);
        key = next;
      }
      set(tone.frequency, v.tone ?? 20000);
    };
  } else if (slot === "modulationMode") {
    const lfo = osc(),
      depth = gain();
    lfo.connect(depth);
    if (mode === "phaser") {
      const filters = Array.from({ length: 4 }, () => {
        const f = node(c.createBiquadFilter());
        f.type = "allpass";
        return f;
      });
      feed.connect(filters[0]);
      filters.forEach((f, i) => {
        if (i < 3) f.connect(filters[i + 1]);
      });
      const phaseMix = gain(0.5),
        phaseDry = gain(0.5);
      filters[3].connect(phaseMix).connect(gate);
      feed.connect(phaseDry).connect(gate);
      const depths = filters.map((f) => {
        const g = gain();
        lfo.connect(g).connect(f.frequency);
        return g;
      });
      apply = (v, set) => {
        set(lfo.frequency, v.rate);
        filters.forEach((f, i) => {
          set(f.frequency, v.frequency * (i + 1));
          set(f.Q, v.resonance);
          set(depths[i].gain, v.frequency * (i + 1) * 0.6);
        });
      };
    } else if (mode === "tremolo") {
      const amp = gain();
      feed.connect(amp).connect(gate);
      depth.connect(amp.gain);
      apply = (v, set) => {
        set(lfo.frequency, v.rate);
        lfo.type = v.shape > 0.5 ? "square" : "sine";
        set(depth.gain, v.depth * 0.5);
        set(amp.gain, 1 - v.depth * 0.5);
      };
    } else {
      const delays = [node(c.createDelay(0.1)), node(c.createDelay(0.1))];
      const pans = [
        node(c.createStereoPanner()),
        node(c.createStereoPanner()),
      ];
      const regen = gain(0),
        sum = gain(0.5);
      sum.connect(gate);
      delays.forEach((d, i) => feed.connect(d).connect(pans[i]).connect(sum));
      delays[0].connect(regen).connect(delays[0]);
      const negative = gain(-1);
      depth.connect(delays[0].delayTime);
      depth.connect(negative).connect(delays[1].delayTime);
      apply = (v, set) => {
        set(lfo.frequency, v.rate);
        set(regen.gain, mode === "flanger" ? v.regen : 0);
        const base =
          mode === "flanger" ? 0.004 : mode === "vibrato" ? 0.012 : 0.02;
        delays.forEach((d) => set(d.delayTime, base));
        set(
          depth.gain,
          mode === "vibrato"
            ? Math.min(
                0.009,
                (2 ** (v.cents / 1200) - 1) /
                  (2 * Math.PI * Math.max(0.02, v.rate)),
              )
            : (mode === "flanger" ? 0.003 : 0.008) * v.depth,
        );
        pans.forEach((pan, i) =>
          set(pan.pan, mode === "chorus" ? (i ? 1 : -1) * v.width : 0),
        );
        // Vibrato must move both channels in phase; chorus uses opposite phases.
        set(negative.gain, mode === "chorus" ? -1 : 1);
      };
    }
  } else if (slot === "delayMode") {
    const a = node(c.createDelay(2)),
      b = node(c.createDelay(2));
    const feedbackA = gain(0),
      feedbackB = gain(0),
      filterA = node(c.createBiquadFilter()),
      filterB = node(c.createBiquadFilter());
    const shaperA = node(c.createWaveShaper()),
      shaperB = node(c.createWaveShaper());
    const panA = node(c.createStereoPanner()),
      panB = node(c.createStereoPanner());
    feed.connect(a);
    a.connect(panA).connect(gate);
    b.connect(panB).connect(gate);
    a.connect(feedbackA)
      .connect(filterA)
      .connect(shaperA)
      .connect(mode === "pingpong" ? b : a);
    if (mode === "pingpong")
      b.connect(feedbackB).connect(filterB).connect(shaperB).connect(a);
    const taps =
      mode === "multitap"
        ? [node(c.createDelay(2)), node(c.createDelay(2))]
        : [];
    const tapPans = taps.map((tap, i) => {
      const p = node(c.createStereoPanner()),
        amp = gain(0.5);
      p.pan.value = i ? 0.7 : -0.7;
      feed.connect(tap).connect(p).connect(amp).connect(gate);
      return p;
    });
    const wow = osc(),
      wowDepth = gain(0);
    wow.frequency.value = 0.8;
    wow.connect(wowDepth).connect(a.delayTime);
    let tapeAge = -1;
    apply = (v, set) => {
      set(a.delayTime, v.time);
      set(b.delayTime, v.time);
      set(feedbackA.gain, v.feedback);
      set(feedbackB.gain, v.feedback);
      [filterA, filterB].forEach((f) => {
        f.type = mode === "dub" ? "bandpass" : "lowpass";
        set(
          f.frequency,
          mode === "dub"
            ? v.frequency
            : mode === "tape"
              ? 9000 - v.age * 7800
              : (v.tone ?? 20000),
        );
        set(f.Q, mode === "dub" ? v.resonance : 0.5);
      });
      if (mode === "tape" && tapeAge !== v.age) {
        const shape = new Float32Array(4096),
          k = 1 + v.age * 3;
        for (let i = 0; i < shape.length; i++)
          shape[i] = Math.tanh(((i * 2) / (shape.length - 1) - 1) * k) / k;
        shaperA.curve = shape;
        shaperB.curve = shape;
        tapeAge = v.age;
      }
      set(wowDepth.gain, mode === "tape" ? v.wow * 0.002 : 0);
      set(panA.pan, mode === "pingpong" ? -v.width : 0);
      set(panB.pan, mode === "pingpong" ? v.width : 1);
      taps.forEach((tap, i) => {
        set(tap.delayTime, Math.min(1.9, v.time * v.spacing * (i + 1)));
        set(tapPans[i].pan, (i ? 1 : -1) * v.width);
      });
    };
  } else {
    const convolver = node(c.createConvolver()),
      pre = node(c.createDelay(0.2)),
      damp = node(c.createBiquadFilter());
    // impulse() applies the normalization itself, see trimImpulse().
    convolver.normalize = false;
    damp.type = "lowpass";
    feed.connect(pre).connect(convolver).connect(damp).connect(gate);
    let key = "";
    apply = (v, set) => {
      const next = [
        Math.round(v.decay * 20),
        Math.round((v.early ?? 0) * 30),
        Math.round((v.tension ?? 0) * 30),
        Math.round((v.gate ?? 0) * 30),
      ].join(":");
      if (key !== next) {
        convolver.buffer = impulse(c, mode, v);
        key = next;
      }
      set(pre.delayTime, v.predelay ?? 0);
      set(
        damp.frequency,
        mode === "plate" ? 3000 + v.brightness * 15000 : (v.damping ?? 9000),
      );
    };
  }
  return { feed, gate, apply, dispose };
}

/** Time after the last scheduled deactivation until an idle stage is removed.
 * The wet gain fades with a 15 ms time constant; 200 ms is below -100 dB. */
const STAGE_TEARDOWN_SECONDS = 0.2;

/** Legacy parameters read by the shareable algorithms (see createFxGraph).
 * Shared instances are keyed by exactly these values. */
const SHARED_FX_KEYS: Partial<Record<FxSlot, readonly string[]>> = {
  delayMode: ["time", "feedback", "tone", "frequency", "resonance", "width", "spacing"],
  reverbMode: ["decay", "early", "tension", "gate", "predelay", "damping", "brightness"],
};
/** Reverb and delay are linear (tape delay saturates its feedback), so one
 * instance can process the sum of several tracks like a send effect. */
function sharedFxKey(slot: FxSlot, mode: string, v: Values) {
  const keys = SHARED_FX_KEYS[slot];
  if (!keys || mode === "tape") return undefined;
  return `${slot}|${mode}|${keys.map((key) => v[key] ?? "").join("|")}`;
}
/** Conservative release time of a shared instance after its last input. */
function sharedFxTail(slot: FxSlot, mode: string, v: Values) {
  if (slot === "reverbMode") return (v.decay ?? 2.6) + (v.predelay ?? 0) + 0.25;
  const feedback = clamp(v.feedback ?? 0, 0, 0.95);
  const repeats = feedback > 0 ? Math.ceil(Math.log(0.001) / Math.log(feedback)) : 1;
  const taps = mode === "multitap" ? Math.min(1.9, (v.time ?? 0) * (v.spacing ?? 1) * 2) : 0;
  return Math.min(120, (v.time ?? 0) * Math.max(1, repeats) + taps + 0.25);
}
/** One shared legacy reverb/delay instance with fixed settings. */
class SharedFx implements SharedEngine {
  readonly input: GainNode;
  readonly senders = new Set<ShareSender>();
  lastUse = 0;
  tail: number;
  private graph: FxGraph;
  constructor(private c: Context, public key: string, readonly slot: FxSlot, readonly mode: string, private v: Values, private output: AudioNode, at: number) {
    this.graph = createFxGraph(c, slot, mode, at);
    // Fixed settings take effect immediately, without a live-edit glide.
    this.graph.apply(v, (param, value) => { param.value = value; });
    this.graph.gate.gain.value = 1;
    this.graph.gate.connect(output);
    this.input = this.graph.feed;
    this.tail = sharedFxTail(slot, mode, v);
  }
  /** Retune a privately used instance (e.g. while a knob is dragged). */
  retune(v: Values, set: FxSetter) {
    this.v = v;
    this.tail = sharedFxTail(this.slot, this.mode, v);
    this.graph.apply(v, set);
  }
  silent = false;
  silence(at: number, silent: boolean) { this.silent = silent; silenceOutput(this.graph.gate.gain, at, silent); }
  clone() { return new SharedFx(this.c, this.key, this.slot, this.mode, this.v, this.output, this.c.currentTime); }
  dispose() { this.graph.dispose(); }
}
/** `value`: the send level last set. */
type SendLink = ShareSender & { engine: SharedFx; send: GainNode; watch: IdleWatch; value: number };

/** One serial legacy FX slot. Its processing graph exists only while the
 * stage is switched on: it is built on activation and removed after it has
 * been switched off. A switched-off stage is a plain dry connection without
 * DSP cost. Like before, a stage with a mix of 0 keeps processing its input,
 * so a mix lock later reveals the echoes or reverb that it accumulated.
 *
 * Reverb and delay run as sends into a shared instance (SharedFxPool) when
 * that is equivalent to the insert: no later stage is switched on, the track
 * bus is centred, the algorithm is linear and no sequencer lock changes this
 * effect, its switching or the bus panning (see EffectRack.setSendPolicy).
 * Changing between insert and send keeps every tail: the input moves to the
 * other path while the previous one rings out. */
class FxStage {
  readonly input: GainNode;
  readonly output: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  /** Input of the own processing graph; closed while the stage is a send. */
  private feed: GainNode;
  /** Mode of the built graph; empty while no graph exists. */
  private mode = "";
  private apply: FxApply = () => {};
  private graph: { gate: GainNode; dispose: () => void } | undefined;
  private retired = new Set<() => void>();
  private timers = new Set<number>();
  private previous = new Map<AudioParam, number>();
  private insert: IdleWatch;
  /** How long the own graph must survive once it is no longer fed. */
  private release = STAGE_TEARDOWN_SECONDS;
  private links = new Map<SharedFx, SendLink>();
  private current?: SendLink;
  private sendMute?: GainNode;
  /** The track is not muted (its sends follow the bus mute/solo gain). */
  private audible = true;
  private sendLevel(link: SendLink, value: number, at: number, off: boolean) {
    link.value = value;
    this.sharing?.pool.sending(link.engine, link, value > 0 && this.audible, at, off);
  }
  /** Mute/solo: a muted track stops its share of shared instances, see SharedFxPool. */
  setAudible(audible: boolean, at: number) {
    if (audible === this.audible) return;
    this.audible = audible;
    for (const link of this.links.values()) this.sharing?.pool.sending(link.engine, link, link.value > 0 && audible, at, true);
  }
  constructor(
    private c: Context,
    readonly slot: FxSlot,
    private sharing?: FxSharing,
  ) {
    this.input = c.createGain();
    this.output = c.createGain();
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.feed = c.createGain();
    this.wet.gain.value = 0;
    this.input.connect(this.dry).connect(this.output);
    this.input.connect(this.feed);
    this.wet.connect(this.output);
    this.insert = new IdleWatch(c, () => this.release, () => this.destroy());
  }
  /** Whether a processing graph currently exists (for diagnostics/benchmarks). */
  get built() { return this.graph !== undefined; }
  /** `shareable`: see EffectRack (no later stage on, centred bus, no locks). */
  update(p: Patch, at: number, scheduled = false, shareable = false) {
    const mode = p[this.slot];
    const v = fxValues(p, mode);
    // Beat repeat exists only in the worklet rack; without it the slot passes
    // the signal through.
    const enabled = p.fxEnabled[this.slot] && mode !== "repeat";
    const mix = enabled ? v.mix : 0;
    const key = enabled && shareable && this.sharing ? sharedFxKey(this.slot, mode, v) : undefined;
    const insert = enabled && key === undefined;
    if (insert && (!this.graph || this.mode !== mode)) {
      this.build(mode, at);
      this.mode = mode;
      this.previous.clear();
    }
    const set = (param: AudioParam, value: number) => {
      if (scheduled) param.setTargetAtTime(value, at, .003);
      else if (this.previous.get(param) !== value) {
        param.cancelScheduledValues(at);
        param.setTargetAtTime(value, at, 0.015);
        this.previous.set(param, value);
      }
    };
    // A live edit that does not change a gain leaves its automation, and
    // therefore queued sequencer activations, untouched. `set` follows the
    // same rule, so the activity timelines mirror the gains exactly.
    const changed = (param: AudioParam, value: number) => scheduled || this.previous.get(param) !== value;
    const feedChanged = changed(this.feed.gain, insert ? 1 : 0);
    set(this.feed.gain, insert ? 1 : 0);
    set(this.dry.gain, 1 - mix);
    // Switching off mutes the effect at once, as before. As a send, the own
    // graph keeps its wet level, so what it already holds rings out.
    if (key === undefined) set(this.wet.gain, mix);
    // An inactive stage may still hold the graph of another mode while it
    // fades out. Its parameters belong to that mode and stay unchanged.
    if (this.graph && this.mode === mode) this.apply(v, set);
    if (feedChanged) {
      this.release = enabled && this.graph ? sharedFxTail(this.slot, this.mode, fxValues(p, this.mode)) : STAGE_TEARDOWN_SECONDS;
      this.insert.activity.record(at, insert, !scheduled);
      // setTargetAtTime only approaches 0. An exactly silent input lets the
      // browser skip the graph (convolver, delays) while it rings out.
      if (!insert) this.feed.gain.setValueAtTime(0, at + (scheduled ? 0.03 : 0.15));
    }
    this.insert.plan();
    const target = key === undefined ? undefined : this.link(key, mode, v, at, set);
    for (const link of this.links.values()) {
      const send = link === target ? mix : 0;
      const sendChanged = changed(link.send.gain, send);
      set(link.send.gain, send);
      this.sendLevel(link, send, at, !enabled);
      if (sendChanged) link.watch.activity.record(at, send > 0, !scheduled);
      link.watch.plan();
    }
  }
  /** The send into the shared instance for `key`, created on first use. */
  private link(key: string, mode: string, v: Values, at: number, set: FxSetter) {
    const sharing = this.sharing!;
    for (const link of this.links.values()) if (link.engine.key === key) return (this.current = link);
    const current = this.current;
    // A privately used instance follows edits in place, so dragging a knob
    // does not leave a trail of instances with their tails behind.
    if (current && this.links.has(current.engine) && current.engine.senders.size === 1 && current.engine.mode === mode && !sharing.pool.has(key)) {
      sharing.pool.rekey(current.engine, key);
      current.engine.retune(v, set);
      return current;
    }
    if (!this.sendMute) {
      // Follows the bus mute/solo gain, like a post-fader send.
      this.sendMute = this.c.createGain();
      this.sendMute.gain.value = 0;
      sharing.level.connect(this.sendMute.gain);
      this.input.connect(this.sendMute);
    }
    const send = this.c.createGain();
    send.gain.value = 0;
    this.sendMute.connect(send);
    const link = {
      send, value: 0, sending: false, stoppedAt: -Infinity, signalEnd: () => sharing.signalEnd(this.slot),
      watch: new IdleWatch(this.c, () => STAGE_TEARDOWN_SECONDS, () => this.unlink(link)),
      rebind: (previous: SharedEngine, fresh: SharedEngine) => {
        this.links.delete(previous as SharedFx);
        try { send.disconnect(previous.input); } catch { /* Already detached. */ }
        send.connect(fresh.input);
        link.engine = fresh as SharedFx;
        this.links.set(link.engine, link);
      },
    } as SendLink;
    link.engine = sharing.pool.acquire(key, () => new SharedFx(this.c, key, this.slot, mode, v, sharing.pool.output, at), link);
    send.connect(link.engine.input);
    this.links.set(link.engine, link);
    return (this.current = link);
  }
  private unlink(link: SendLink) {
    if (!this.links.delete(link.engine)) return;
    link.watch.cancel();
    if (this.current === link) this.current = undefined;
    this.previous.delete(link.send.gain);
    link.send.disconnect();
    try { this.sendMute?.disconnect(link.send); } catch { /* Already detached. */ }
    this.sharing?.pool.release(link.engine, link.watch.activity.last?.at ?? this.c.currentTime, link);
  }
  /** Switch off without touching dry/wet, used when another rack takes over
   * (its input is faded out upstream). */
  suspend(at: number) {
    // Appended like a scheduled event: a later queued activation still wins.
    this.release = STAGE_TEARDOWN_SECONDS;
    this.insert.activity.record(at, false, false);
    this.insert.plan();
    // The next update must record the stage as active again, even if its
    // levels are unchanged.
    this.previous.delete(this.feed.gain);
    for (const link of this.links.values()) {
      // The rack's output fades out, as before; so does a private instance.
      this.sendLevel(link, 0, at, true);
      link.watch.activity.record(at, false, false);
      link.watch.plan();
      this.previous.delete(link.send.gain);
    }
  }
  private destroy() {
    this.graph?.dispose();
    this.graph = undefined;
    this.mode = "";
    this.apply = () => {};
    for (const dispose of this.retired) dispose();
    this.retired.clear();
  }
  private build(mode: string, at: number) {
    const c = this.c, graph = createFxGraph(c, this.slot, mode, at);
    this.feed.connect(graph.feed);
    graph.gate.connect(this.wet);
    const feed = this.feed;
    const dispose = () => {
      try {
        feed.disconnect(graph.feed);
      } catch {
        /* Already disposed. */
      }
      graph.dispose();
    };
    if (this.graph) {
      const old = this.graph;
      old.gate.gain.cancelScheduledValues(at);
      old.gate.gain.setTargetAtTime(0, at, 0.008);
      // Offline graphs are scheduled before rendering: the old algorithm must
      // keep sounding until its crossfade, so it is only removed at dispose.
      this.retired.add(old.dispose);
      if (c instanceof AudioContext) {
        const timer = window.setTimeout(() => {
          old.dispose();
          this.retired.delete(old.dispose);
          this.timers.delete(timer);
        }, Math.max(0, at - c.currentTime) * 1000 + 80);
        this.timers.add(timer);
      }
    }
    this.graph = { gate: graph.gate, dispose };
    graph.gate.gain.setTargetAtTime(1, at, 0.008);
    this.apply = graph.apply;
  }
  invalidate() {
    this.previous.clear();
  }
  dispose() {
    for (const timer of this.timers) window.clearTimeout(timer);
    this.timers.clear();
    this.insert.cancel();
    this.destroy();
    for (const link of [...this.links.values()]) this.unlink(link);
    this.sendMute?.disconnect();
    this.feed.disconnect();
    this.input.disconnect();
    this.output.disconnect();
    this.dry.disconnect();
    this.wet.disconnect();
  }
}
const RACK_FADE_SECONDS = .015;
/** A true serial, reorderable rack. Each stage has its own dry/wet path and
 * bypass. The stages are built with the first patch that has version 1
 * effects. Until then one gain carries the signal: effects of version 2 run in
 * the worklet rack, and the browser would still run the gains of all four
 * bypassed stages in every render quantum. */
class LegacyEffectRack {
  private stages?: Record<FxSlot, FxStage>;
  private order: FxSlot[] = [];
  private out: GainNode;
  /** Signal path without stages; it closes once they take over. */
  private direct: GainNode;
  /** When the rack opened with its first patch. */
  private opened = 0;
  private audible = true;
  constructor(
    private context: Context,
    private rackInput: AudioNode,
    output: AudioNode,
    private sharing?: FxSharing,
  ) {
    this.out = context.createGain();
    this.out.connect(output);
    this.direct = context.createGain();
    this.rackInput.connect(this.direct).connect(output);
  }
  private get all() { return this.stages ? Object.values(this.stages) : []; }
  /** Fades the signal in on `gain` from `at` on. */
  private open(gain: GainNode, at: number) {
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(1, at + RACK_FADE_SECONDS);
  }
  private wire() {
    const stages = this.stages!;
    this.rackInput.connect(stages[this.order[0]].input);
    this.order.forEach((slot, i) => stages[slot].output.connect(i === 3 ? this.out : stages[this.order[i + 1]].input));
  }
  private build(order: readonly FxSlot[]) {
    const c = this.context;
    this.stages = Object.fromEntries(
      ["saturationMode", "modulationMode", "delayMode", "reverbMode"].map(
        (slot) => [slot, new FxStage(c, slot as FxSlot, this.sharing)],
      ),
    ) as Record<FxSlot, FxStage>;
    if (!this.audible) for (const stage of this.all) stage.setAudible(false, c.currentTime);
    if (!this.order.length) this.order = [...order];
    if (c.currentTime <= this.opened + RACK_FADE_SECONDS) {
      // Nothing has sounded yet: the stages carry the signal from the start.
      this.direct.gain.cancelScheduledValues(0);
      this.direct.gain.setValueAtTime(0, c.currentTime);
      this.open(this.out, this.opened);
    } else {
      // Bypassed stages pass the signal as it is, so the two ramps add up to
      // the unchanged signal. They start late enough to be planned.
      const from = c.currentTime + .03;
      this.open(this.out, from);
      this.out.gain.value = 0;
      this.direct.gain.setValueAtTime(1, from);
      this.direct.gain.linearRampToValueAtTime(0, from + RACK_FADE_SECONDS);
    }
    this.wire();
  }
  updateEffects(p: Patch, previous: Patch | undefined, at: number) {
    if (!previous) for (const stage of this.all) stage.invalidate();
    if (this.order.join() !== p.fxOrder.join()) {
      const first = !this.order.length;
      if (this.stages) {
        this.rackInput.disconnect(this.stages[this.order[0]].input);
        for (const stage of this.all) stage.output.disconnect();
      }
      this.order = [...p.fxOrder];
      if (this.stages) {
        this.wire();
        this.open(this.out, at);
      } else if (first) {
        this.opened = at;
        this.open(this.direct, at);
      }
    }
    this.updateStages(p, at, false);
  }
  scheduleEffects(p: Patch, time: number) {
    this.updateStages(p, time, true);
  }
  /** Slots whose effect may run as a send, see EffectRack.setSendPolicy. */
  sendPolicy: Partial<Record<FxSlot, boolean>> = {};
  private updateStages(p: Patch, at: number, scheduled: boolean) {
    if (!this.stages) {
      if (p.fxVersion === 2) return;
      this.build(p.fxOrder);
    }
    const order = this.order;
    // Switched-on later stages process this stage's output, whatever their mix.
    const last = [...order].reverse().find((slot) => p.fxEnabled[slot]);
    // Version 2 voices pan individually; their bus panner stays centred.
    const centred = p.modVersion === 2 || p.pan === 0;
    for (const stage of this.all)
      stage.update(p, at, scheduled, stage.slot === last && centred && !!this.sendPolicy[stage.slot]);
  }
  /** Another rack took over: release all processing graphs once faded out. */
  suspend(at: number) {
    for (const stage of this.all) stage.suspend(at);
  }
  setAudible(audible: boolean, at: number) {
    this.audible = audible;
    for (const stage of this.all) stage.setAudible(audible, at);
  }
  /** Number of stages with a processing graph (diagnostics/benchmarks). */
  get builtStages() {
    return this.all.filter((stage) => stage.built).length;
  }
  disposeEffects() {
    if (this.stages)
      try {
        this.rackInput.disconnect(this.stages[this.order[0]].input);
      } catch {
        /* External input may already be disconnected. */
      }
    for (const stage of this.all) stage.dispose();
    this.direct.disconnect();
    this.out.disconnect();
  }
}

/** Keep a fully bypassed rack on the dry native path until FX are needed. */
export function usesAdvancedEffects(patch: Patch) {
  return patch.fxVersion === 2 && (
    Object.values(patch.fxEnabled).some(Boolean) ||
    patch.mods.some((route) => route.amount !== 0 && PARAMETER_REGISTRY[route.target as Param]?.scope === "fx")
  );
}

const NO_EFFECTS: Record<FxSlot, boolean> = { saturationMode: false, modulationMode: false, delayMode: false, reverbMode: false };

export class EffectRack {
  private reporting=false;
  setModulationReporting(enabled:boolean){this.reporting=enabled;this.worklet?.setReporting(enabled);}
  private lfoClock?:Modulator;
  setLfoClock(clock:Modulator){this.lfoClock=clock;}
  private pendingBeat?:TransportBeat;
  /** Transport start: BPM-synced modulation effects restart on the beat. */
  alignModulation(at:number){
    if(this.worklet)this.worklet.alignModulation(at);
    else this.pendingBeat={at,beats:0,tempo:this.tempo};
  }
  /** The scale over time: a rack or plugin made later (an export creates
   * them at the first lock that needs them) starts with the key of its
   * moment, not the last one planned. */
  private keys=new KeyTimeline();
  /** Root and scale of the playing pattern, for effect plugins. */
  effectScale(key:ScaleKey,at:number){this.keys.set(key,at,this.context.currentTime);this.worklet?.setKey(key,at);}
  setExternalTarget(id: string, param: AudioParam, connected: boolean) {
    this.worklet?.setExternalTarget(id, param, connected);
  }
  /** The effect plugin of a Track FX slot, for its window. */
  pluginTarget(slot:FxSlot){return this.worklet?.pluginTarget(slot);}
  private legacy:LegacyEffectRack;private worklet?:WorkletRack;private advanced=false;private ready=false;
  private legacyFeed:GainNode;private legacyOut:GainNode;private advancedOut:GainNode;private patch?:Patch;private tempo=118;
  /** `targets`: AudioParams outside the rack that FX routes drive (the
   * track's send gains, see WorkletRack). */
  constructor(private context:Context,private feedInput:AudioNode,output:AudioNode,private sharing?:FxSharing,private targets?:(id:string)=>AudioParam[]){
    this.legacyFeed=context.createGain();this.legacyOut=context.createGain();this.advancedOut=context.createGain();this.advancedOut.gain.value=0;
    feedInput.connect(this.legacyFeed);this.legacyOut.connect(output);this.advancedOut.connect(output);this.legacy=new LegacyEffectRack(context,this.legacyFeed,this.legacyOut,sharing);
  }
  prepareEffects(p:Patch,tempo:number){this.ready=true;this.tempo=tempo;this.updateEffects(p,undefined,this.context.currentTime);}
  private select(p:Patch,at:number,force=false,scheduled=false){
    // Keep an active rack in place as queued locks bypass or enable stages.
    const advanced=this.ready&&(usesAdvancedEffects(p)||scheduled&&p.fxVersion===2&&this.advanced);
    // Warm up plugins that locks will enable even while the native path
    // carries the track. Offline steps can create them during planning.
    const warm=this.ready&&this.context instanceof AudioContext&&p.fxVersion===2&&this.switchedSlots.some(slot=>p.fxPlugins?.[slot]);
    if((advanced||warm)&&!this.worklet){this.worklet=new WorkletRack(this.context,this.feedInput,this.advancedOut,this.lfoClock,this.sharing,this.targets,this.keys,this.pendingBeat);this.pendingBeat=undefined;this.worklet.setReporting(this.reporting);this.worklet.setSendPolicy(this.sendPolicy);this.worklet.setSwitchedSlots(this.switchedSlots);this.worklet.setAudible(this.audible,at);}
    if(force||advanced!==this.advanced){
      this.advanced=advanced;
      for(const gain of [this.legacyOut.gain,this.legacyFeed.gain,this.advancedOut.gain]){
        // A live switch replaces switches queued by steps planned before it.
        if(!scheduled)gain.cancelScheduledValues(at);
      }
      this.legacyOut.gain.setTargetAtTime(advanced?0:1,at,.008);
      this.legacyFeed.gain.setTargetAtTime(advanced?0:1,at,.008);
      this.advancedOut.gain.setTargetAtTime(advanced?1:0,at,.008);
      // The rack that is no longer used must stop completely, including its
      // sends into shared instances, which bypass these output gains.
      if(advanced)this.legacy.suspend(at);else this.worklet?.suspend(at);
    }
    return advanced;
  }
  updateEffects(p:Patch,previous:Patch|undefined,at:number,removedRoutes?:readonly string[]){
    const base=this.patch;
    this.patch=p;
    // A scheduled lock can already have selected the rack while both live
    // patches keep the slot off. Leave that step's switch in place on edits.
    const lockedRack=this.advanced&&base?.fxVersion===2&&p.fxVersion===2&&
      !usesAdvancedEffects(base)&&!usesAdvancedEffects(p)&&this.switchedSlots.some(slot=>{
        const choice=p.fxPlugins?.[slot];
        return choice&&choice.id===base.fxPlugins?.[slot]?.id;
      });
    const advanced = lockedRack || this.select(p,at);
    this.worklet?.update(p,at,this.tempo,false,removedRoutes,advanced);
    if (!advanced) this.legacy.updateEffects(this.legacyPatch(p),previous,at);
  }
  scheduleEffects(p:Patch,time:number){
    if(this.select(p,time,false,true))this.worklet!.update(p,time,this.tempo,true);
    else this.legacy.scheduleEffects(this.legacyPatch(p),time);
  }
  effectNote(id:number,note:number,velocity:number,p:Patch,at:number,seed?:number,accent=0){if(this.select(p,at,false,true))this.worklet!.note(id,note,velocity,p,at,seed,accent);}
  effectRelease(id:number,at:number){this.worklet?.release(id,at);}
  effectRetune(id:number,note:number,at:number){this.worklet?.retune(id,note,at);}
  effectLfoTrigger(at:number,seed?:number){this.worklet?.triggerLfo(at,seed);}
  effectPressure(value:number,at:number,note?:number){this.worklet?.pressure(value,at,note);}
  effectExpression(key:"tempo"|"wheel"|"pressure"|"bend",value:number,at:number){
    if(key==="tempo"){this.tempo=value;this.pendingBeat=retimeTransport(this.pendingBeat,at,value);}
    this.worklet?.expression(key,value,at);
  }
  effectPanic(at:number){
    this.worklet?.panic(at,this.patch);
    for(const gain of [this.legacyOut.gain,this.legacyFeed.gain,this.advancedOut.gain])gain.cancelScheduledValues(at);
    if(this.patch)this.select(this.patch,at,true);
  }
  /** Number of insert stages with a processing graph. */
  get builtStages(){return this.legacy.builtStages+(this.worklet?.builtStages??0);}
  /** Per slot: may this track's reverb/delay run as a shared send? Only if
   * no sequencer lock changes the effect, the switching of the effects or
   * (matrix v1) the bus panning, see SynthEngine. Otherwise a locked step
   * would turn the insert into a send and back. */
  setSendPolicy(policy:Partial<Record<FxSlot,boolean>>){this.sendPolicy=policy;this.legacy.sendPolicy=policy;this.worklet?.setSendPolicy(policy);}
  private switchedSlots:readonly FxSlot[]=[];
  /** Slots that sequencer locks switch on: the worklet rack keeps their
   * stages, a step can be planned too late to build one (see StageSlot). */
  setSwitchedSlots(slots:readonly FxSlot[]){this.switchedSlots=slots;this.worklet?.setSwitchedSlots(slots);}
  private audible=true;
  /** Mute/solo of the track bus; shared instances stop with it, see SharedFxPool. */
  setAudible(audible:boolean,at:number){this.audible=audible;this.legacy.setAudible(audible,at);this.worklet?.setAudible(audible,at);}
  private sendPolicy:Partial<Record<FxSlot,boolean>>={};
  /** Before the worklets are ready, a track patch for the worklet rack must
   * not build legacy graphs that are replaced once preparation completes.
   * Racks that never switch to worklets (Master FX) use the patch as it is. */
  private legacyPatch(p:Patch):Patch{return this.sharing&&!this.ready&&usesAdvancedEffects(p)?{...p,fxEnabled:NO_EFFECTS}:p;}
  get effectReading(){return this.advanced?this.worklet?.reading:undefined;}
  disposeEffects(){this.worklet?.dispose();this.legacy.disposeEffects();this.feedInput.disconnect(this.legacyFeed);this.legacyFeed.disconnect();this.legacyOut.disconnect();this.advancedOut.disconnect();}
}
