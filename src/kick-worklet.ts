import { KICK_MACHINES, KICK_TARGETS, kickDuration } from "./kick-config";
import { PARAMS } from "./model";
import type { Patch } from "./model";

const commonKeys = ["noise", "noiseColor"] as const;
export function kickSourceKeys(patch: Patch) {
  const { original, advanced } = KICK_MACHINES[patch.kickMachine];
  return [...original, ...advanced, ...commonKeys];
}

const allKeys = [...new Set([...KICK_MACHINES.flatMap((m) => [...m.original, ...m.advanced]), ...commonKeys])];
const descriptors = allKeys.map((name) => {
  const [minValue, maxValue, defaultValue] = PARAMS[name];
  return { name, minValue, maxValue, defaultValue,
    automationRate: name in KICK_TARGETS && KICK_TARGETS[name as keyof typeof KICK_TARGETS].trigger ? "k-rate" : "a-rate" };
});

export function kickProcessorOptions(patch: Patch) {
  return {
    machine: patch.kickMachine,
    keys: kickSourceKeys(patch),
    duration: kickDuration(patch),
  };
}

// This module is loaded after engineProcessor, which supplies the shared
// phase wrapping, oscillator waveforms and PolyBLEP edge correction.
export const kickProcessor = `
const kickTau = 2 * Math.PI;
const kickSeconds = 1 / sampleRate;
const kickMaxHz = .4 * sampleRate;
const kickExp = (t, seconds) => Math.exp(-t / seconds);
const kickRatio = (semitones) => 2 ** (semitones / 12);
const kickTime = (seconds, offset) => seconds * 2 ** (offset * 2);
const kickSmooth = (x) => x * x * (3 - 2 * x);
const kickBodyPitch = (base, depth, time, sweep, curve = 0) => {
  const progress = time / sweep;
  const contour = curve === 0 ? Math.exp(-progress) : Math.exp(-(progress ** (2 ** curve)));
  return Math.min(kickMaxHz, base * kickRatio(depth * contour));
};
const kickSoftClip = (x, amount) => {
  if (amount === 0) return x;
  amount = Math.min(1, amount);
  const gain = 1 + 8 * amount ** 2;
  const driven = Math.tanh(x * gain) / Math.tanh(gain);
  return x + (driven - x) * amount;
};
const kickWave = (type, phase, step) => {
  const sine = Math.sin(kickTau * phase);
  switch (type) {
    case 0: return sine;
    case 1: return (sine + .2 * sine * sine * Math.cos(kickTau * phase) + .19 * (2 * sine * sine - 1)) * .88;
    case 2: return phaseEngineWave(1, phase, step);
    case 3: return .68 * sine - .32 * phaseEngineWave(2, phase, step);
    case 4: return phaseEngineWave(2, phase, step);
    default: return phaseEngineWave(3, phase, step);
  }
};
const kickTick = (time, duration, hz) => {
  if (time >= duration || hz >= kickMaxHz) return 0;
  const decay = 1 - time / duration;
  return Math.sin(kickTau * hz * time) * decay ** 3;
};
const kickRandom = (seed) => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  return seed ^ (seed << 5);
};
const kickWhite = (seed) => (seed >>> 0) / 2147483648 - 1;

// A procedurally authored beater strike. Cache its PCM once per worklet
// context so each acoustic voice can read it independently of body pitch.
const kickImpactRate = 24000;
const kickImpactPcm = new Float32Array(960);
{
  let seed = 305145313;
  let low = 0;
  for (let i = 0; i < kickImpactPcm.length; i++) {
    const time = i / kickImpactRate;
    seed = kickRandom(seed);
    low += .32 * (kickWhite(seed) - low);
    const shell = .54 * Math.sin(kickTau * 196 * time) * kickExp(time, .0045)
      + .27 * Math.sin(kickTau * 441 * time) * kickExp(time, .0032);
    const beater = .32 * low * kickExp(time, .0014)
      + .24 * Math.sin(kickTau * (930 * time + 1.3 * (1 - kickExp(time, .002)))) * kickExp(time, .0021);
    kickImpactPcm[i] = Math.min(1, time * 12000) * (shell + beater);
  }
}
const kickReadImpact = (time, stretch) => {
  const position = time * kickImpactRate / stretch;
  const index = Math.floor(position);
  if (index >= kickImpactPcm.length - 1) return 0;
  const a = kickImpactPcm[index];
  return a + (kickImpactPcm[index + 1] - a) * (position - index);
};

class PhaseKickVoice extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "frequency", defaultValue: 130.81, minValue: 0, maxValue: 48000, automationRate: "a-rate" },
      { name: "pitch", defaultValue: 0, minValue: -19200, maxValue: 19200, automationRate: "a-rate" },
      { name: "transpose", defaultValue: 0, minValue: -24, maxValue: 24, automationRate: "k-rate" },
      { name: "active", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "a-rate" },
      { name: "gate", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "a-rate" },
      ...${JSON.stringify(descriptors)},
    ];
  }

  constructor({ processorOptions }) {
    super();
    const { machine, keys, duration, seed } = processorOptions;
    this.machine = machine;
    this.keys = ["frequency", "pitch", ...keys];
    this.duration = duration;
    // At C3 (PHASE's default step), each body starts in its kick register.
    this.register = [.50, .47, .41, .46, .43, .38, .48, .42][machine];
    this.bodyFalloff = [6, 6.7, 5.8, 6.3, 6.3, 5.5, 6.5, 6.0][machine];
    const colorHz = machine === 5 ? 480 : machine === 2 ? 1100 : 5100;
    this.transientPole = 1 - Math.exp(-kickTau * colorHz / sampleRate);
    this.noisePole = 1 - Math.exp(-kickTau * 1000 / sampleRate);
    this.p = {};
    this.varying = [];
    this.frames = 0;
    this.started = false;
    this.disposed = false;
    this.phase = 0;
    this.modPhase = 0;
    this.resonancePhase = 0;
    this.feedback = 0;
    this.seed = seed || 184194409;
    this.noiseSeed = (this.seed ^ 711145293) || 9317;
    this.lowNoise = 0;
    this.lowTransient = 0;
    this.dc = 0;
    this.dcInput = 0;
    this.dcPole = Math.exp(-kickTau * 8 / sampleRate);
    this.port.onmessage = ({ data }) => {
      if (data === "dispose") {
        this.disposed = true;
        this.port.close();
      }
    };
  }

  initialize(baseHz, frame) {
    const p = this.p;
    let offset = 0;
    let free = false;
    switch (this.machine) {
      case 0: free = p.kickPhaseReset === 0; break;
      case 1: offset = p.kickOscPhase; break;
      case 3: this.modPhase = p.kickFmPhase; break;
      case 6: offset = p.kickPhaseStart; free = p.kickPhaseWave >= 6; break;
      case 7: free = p.kickPhaseWave >= 6; break;
    }
    const clock = (currentFrame + frame) * kickSeconds;
    this.phase = phaseEngineFract(offset + (free ? clock * baseHz : 0));
    if (this.machine === 0 && free) this.modPhase = phaseEngineFract(clock * baseHz * 1.5);
  }

  advance(hz) {
    this.phase = phaseEngineFract(this.phase + hz * kickSeconds);
  }

  modern(base, t) {
    const p = this.p;
    const sweep = kickTime(.004 + .06 * p.kickSweep ** 2, p.kickModernSweepTime);
    const hz = kickBodyPitch(base, 54 * p.kickSweep + p.kickModernSweepDepth, t, sweep);
    const attack = p.kickModAttack > 0 ? Math.min(1, t / p.kickModAttack) : 1;
    const decay = kickTime(.014 + .205 * p.kickModEnv ** 2, p.kickModDecay);
    const depth = phaseEngineClamp(.22 + .78 * p.kickModEnv + p.kickModDepth, 0, 2);
    const env = attack * depth * kickExp(Math.max(0, t - p.kickModAttack), decay);
    const modHz = Math.min(kickMaxHz, 1.5 * hz);
    const phase = phaseEngineFract(this.modPhase + this.feedback * (.15 * p.kickTriangleMod + .4 * p.kickModernFeedback));
    const square = phaseEngineWave(3, phase, modHz * kickSeconds);
    const triangle = phaseEngineWave(1, phase, modHz * kickSeconds);
    this.feedback = triangle;
    this.modPhase = phaseEngineFract(this.modPhase + modHz * kickSeconds);
    const harmonics = env * (.38 * p.kickSquareMod * square + .72 * p.kickTriangleMod * triangle);
    const carrier = Math.sin(kickTau * (this.phase + harmonics));
    this.advance(hz);
    const punch = p.kickPunch * kickExp(t, .027);
    return kickSoftClip(carrier * (1 + .68 * punch), .72 * punch);
  }

  hard(base, t) {
    const p = this.p;
    const hz = kickBodyPitch(base, 46 + p.kickHardSweepDepth, t, p.kickSweepTime);
    const body = kickSoftClip(kickWave(p.kickBasicWave, this.phase, hz * kickSeconds), .33);
    this.advance(hz);
    const transientRatio = kickRatio(p.kickTransientPitch);
    const snapPhase = transientRatio * (265 * t + 2.5 * (1 - kickExp(t, .0022)));
    const snap = Math.sin(kickTau * snapPhase) * kickExp(t, kickTime(.0057, p.kickSnapDecay));
    return body + .72 * p.kickSnap * snap + .42 * p.kickTick * kickTick(t, .005, 2040 * transientRatio);
  }

  classic(base, t, noise) {
    const p = this.p;
    const hz = kickBodyPitch(base, p.kickSweepDepth, t, p.kickSweepTime, p.kickSweepCurve);
    const body = kickWave(p.kickBasicWave, this.phase, hz * kickSeconds);
    const overtone = .09 * Math.sin(kickTau * this.phase * 2) * kickExp(t, .033);
    this.advance(hz);
    const length = kickTime(.011, p.kickTransientDecay);
    const tick = kickTick(t, length, 1380 * 2 ** p.kickTransientTone);
    const colored = (noise - this.lowTransient) * (.7 + .25 * p.kickTransientTone)
      + this.lowTransient * (.52 - .38 * p.kickTransientTone);
    const transient = p.kickTransient >= 0 ? p.kickTransient * tick
      : -p.kickTransient * colored * kickExp(t, length * .31);
    return kickSoftClip(body + overtone, p.kickOscSaturation) + .55 * transient;
  }

  fm(base, t) {
    const p = this.p;
    const carrier = kickBodyPitch(base, 34, t, p.kickSweepTime);
    const reference = Math.max(12, p.frequency * kickRatio(p.pitch / 100) * .5);
    const modHz = kickBodyPitch(reference * kickRatio(p.kickFmTune),
      24 + p.kickFmSweepDepth, t, p.kickFmSweepTime);
    const phase = phaseEngineFract(this.modPhase + this.feedback * p.kickFmFeedback * .42);
    const mod = phaseEngineWave(p.kickFmWave, phase, modHz * kickSeconds);
    this.feedback = mod;
    this.modPhase = phaseEngineFract(this.modPhase + modHz * kickSeconds);
    const body = Math.sin(kickTau * this.phase);
    const deviation = Math.min(kickMaxHz, modHz * p.kickFmAmount * 3.1) * kickExp(t, p.kickFmDecay);
    this.advance(phaseEngineClamp(carrier + deviation * mod, -kickMaxHz, kickMaxHz));
    return body;
  }

  plastic(base, t) {
    const p = this.p;
    const hz = kickBodyPitch(base, p.kickSweepDepth, t, p.kickSweepTime, p.kickSweepCurve);
    const modHz = Math.min(kickMaxHz, hz * p.kickModRatio);
    const mod = Math.sin(kickTau * this.modPhase);
    this.modPhase = phaseEngineFract(this.modPhase + modHz * kickSeconds);
    const body = Math.sin(kickTau * this.phase);
    this.advance(phaseEngineClamp(hz + mod * modHz * p.kickPlasticMod * 1.7, -kickMaxHz, kickMaxHz));
    const baseline = p.kickPlasticType === 0 ? 0 : .68;
    const offset = p.kickPlasticRingMix;
    const ring = offset < 0 ? baseline * (1 + offset) : baseline + (1 - baseline) * offset;
    return body * (1 + ring * p.kickPlasticMod * (mod - 1))
      + .53 * p.kickTick * kickTick(t, kickTime(.0065, p.kickTickDuration), 2730);
  }

  silky(base, t, noise) {
    const p = this.p;
    const hz = kickBodyPitch(base, p.kickSweepDepth, t, p.kickSweepTime);
    const body = Math.sin(kickTau * this.phase);
    this.advance(hz);
    const dust = this.lowTransient * (.74 - p.kickDustColor * .37)
      + (noise - this.lowTransient) * (.15 + p.kickDustColor * .13);
    const tick = kickTick(t, kickTime(.0075, p.kickClickDuration), Math.min(1200, base * 11.6));
    return body + .42 * p.kickDust * dust * kickExp(t, kickTime(.058, p.kickDustDecay))
      + .40 * p.kickClick * tick;
  }

  sharp(base, t) {
    const p = this.p;
    const hz = kickBodyPitch(base, p.kickSweepDepth, t, p.kickSweepTime, p.kickSweepCurve);
    const phase = this.phase + p.kickWaveSkew * Math.sin(kickTau * this.phase) / kickTau;
    const step = hz * kickSeconds * (1 + p.kickWaveSkew * Math.cos(kickTau * this.phase));
    const body = kickWave(p.kickPhaseWave % 6, phase, Math.min(.49, step));
    this.advance(hz);
    return body + .62 * p.kickTick * kickTick(t, kickTime(.006, p.kickTickDecay), 3160);
  }

  acoustic(base, t, noise) {
    const p = this.p;
    const hz = kickBodyPitch(base, p.kickSweepDepth, t, p.kickSweepTime, p.kickSweepCurve);
    const body = kickWave(p.kickPhaseWave % 6, this.phase, hz * kickSeconds);
    const resonance = p.kickBodyResonance;
    const mode = Math.sin(kickTau * this.resonancePhase) * kickExp(t, .035 + .024 * resonance);
    this.resonancePhase = phaseEngineFract(this.resonancePhase + Math.min(kickMaxHz, base * 2.31) * kickSeconds);
    this.advance(hz);
    const stretch = kickTime(1, p.kickImpactDuration);
    const pcm = kickReadImpact(t, stretch);
    const impactNoise = (noise - this.lowTransient * .75) * kickExp(t, .0041 * stretch);
    const mix = p.kickImpactMix;
    return body + (.13 + .12 * resonance) * mode + .9 * p.kickImpact * (pcm * (1 - mix) + impactNoise * mix);
  }

  render(t, frame) {
    const p = this.p;
    const reference = p.frequency * kickRatio(p.pitch / 100);
    const base = phaseEngineClamp(reference * this.register * kickRatio(p.kickTune), 12, kickMaxHz);
    if (!this.started) {
      this.initialize(base, frame);
      this.started = true;
    }
    let noise = 0;
    if (this.machine === 2 || this.machine === 5 || this.machine === 7) {
      this.seed = kickRandom(this.seed);
      noise = kickWhite(this.seed);
      this.lowTransient += this.transientPole * (noise - this.lowTransient);
    }
    let value;
    switch (this.machine) {
      case 0: value = this.modern(base, t); break;
      case 1: value = this.hard(base, t); break;
      case 2: value = this.classic(base, t, noise); break;
      case 3: value = this.fm(base, t); break;
      case 4: value = this.plastic(base, t); break;
      case 5: value = this.silky(base, t, noise); break;
      case 6: value = this.sharp(base, t); break;
      default: value = this.acoustic(base, t, noise);
    }
    if (this.machine === 0) {
      value = kickSoftClip(value, p.kickOverdrive);
    } else {
      const character = this.machine === 5 ? p.kickSaturationCharacter : 0;
      const asymmetry = .14 + character * .13;
      const shaped = value + asymmetry * p.kickOverdrive * value * value / (1 + value * value);
      value = kickSoftClip(shaped, p.kickOverdrive * (1 - .22 * character));
      if (character !== 0) value += character * .17 * (Math.tanh(value * 1.7) - value);
    }
    if (p.noise > 0) {
      this.noiseSeed = kickRandom(this.noiseSeed);
      const white = kickWhite(this.noiseSeed);
      this.lowNoise += this.noisePole * (white - this.lowNoise);
      const color = p.noiseColor;
      const colored = color >= 0 ? white - color * this.lowNoise : white + color * (white - 2 * this.lowNoise);
      value += colored * p.noise * .1;
    }
    const progress = Math.max(0, t - (p.kickHold ?? 0)) / p.kickDecay;
    const edge = Math.min(1, (this.duration - t) / .004);
    const onset = Math.min(1, t / .00065);
    const input = value * Math.exp(-this.bodyFalloff * progress) * kickSmooth(edge) * kickSmooth(onset);
    const dc = input - this.dcInput + this.dcPole * this.dc;
    this.dcInput = input;
    this.dc = dc;
    return .92 * dc;
  }

  process(_inputs, outputs, parameters) {
    if (this.disposed) return false;
    const out = outputs[0][0];
    if (!out) return true;
    const active = parameters.active;
    if (active.length === 1 && active[0] === 0) return !this.started;
    const varying = this.varying;
    varying.length = 0;
    for (const key of this.keys) {
      const values = parameters[key];
      this.p[key] = values[0];
      if (values.length > 1) varying.push(key);
    }
    for (let i = 0; i < out.length; i++) {
      if (active[active.length === 1 ? 0 : i] === 0) continue;
      const t = this.frames++ * kickSeconds;
      if (t >= this.duration) {
        // Let the DC blocker settle without retaining the voice or truncating
        // a low-frequency discontinuity at its end.
        this.dc = this.dc * this.dcPole - this.dcInput;
        this.dcInput = 0;
        out[i] = .92 * this.dc;
        continue;
      }
      for (const key of varying) this.p[key] = parameters[key][i];
      out[i] = this.render(t, i);
    }
    return true;
  }
}
registerProcessor("phase-kick-voice", PhaseKickVoice);
`;
