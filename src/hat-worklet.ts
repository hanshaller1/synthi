import { HAT_MACHINES, HAT_PARAMS, HAT_TARGETS, hatDecayScale, hatDecaySeconds, hatTail } from "./hat-config";
import { PARAMS } from "./model";
import type { Patch } from "./model";

const commonKeys = ["noise", "noiseColor"] as const;
export function hatProcessorOptions(patch: Patch) {
  const { original, advanced, floor, ceiling } = HAT_MACHINES[patch.hatMachine];
  return { machine: patch.hatMachine, keys: [...original, ...advanced, ...commonKeys], floor, ceiling };
}
const noiseDescriptors = commonKeys.map((name) => {
  const [minValue, maxValue, defaultValue] = PARAMS[name];
  return { name, minValue, maxValue, defaultValue, automationRate: "a-rate" };
});
// Each voice exposes only its selected machine's AudioParams, including
// when several machines play together with unison.
const descriptorBanks = HAT_MACHINES.map(({ original, advanced }) => [
  ...[...original, ...advanced].map((name) => {
    const [minValue, maxValue, defaultValue] = HAT_PARAMS[name];
    return { name, minValue, maxValue, defaultValue, automationRate: HAT_TARGETS[name].trigger ? "k-rate" : "a-rate" };
  }),
  ...noiseDescriptors,
]);

export const hatProcessor = `
const hatSecondsFor = ${hatDecaySeconds.toString()};
const hatDecayScale = ${hatDecayScale.toString()};
const hatTailFrames = Math.ceil(${hatTail} * sampleRate);
const hatControlHop = 16;
const hatSine = (phase) => Math.sin(drumTau * phase);
const hatLerp = (a, b, x) => a + (b - a) * x;
const hatOffset = (base, offset) => offset < 0 ? base * (1 + offset) : hatLerp(base, 1, offset);
const hatBands = [
  [311, 399, 522, 673, 889, 1261], // CH Classic
  [302, 457, 665, 847, 1207, 1553], // CH Metallic
  [305, 419, 541, 689, 927, 1297], // OH Classic
  [334, 462, 629, 911, 1201, 1508], // OH Metallic
  [317, 421, 558, 733, 935, 1257], // HH Basic
  [], [],
  [259, 411, 602, 819, 1103, 1531], // CY Classic
  [289, 443, 657, 919, 1293, 1741], // CY Metallic
];
const hatRideBands = [
  [251, 439, 607, 821, 1009, 1381],
  [317, 431, 691, 929, 1187, 1663],
  [229, 397, 521, 877, 1291, 1709],
  [263, 493, 739, 1049, 1289, 1949],
];
// High-pass corner per machine (Hz, before Tone). Hats sit high and steep,
// cymbals lower, the ride keeps its bell; cowbells and Carbon stay low.
const hatHighpass = [4600, 6200, 4300, 5600, 5200, 5600, 2200, 3600, 3600, 2800, 540, 540, 540];
// Two high-pass stages (steeper) for the hats, Alloy and the metallic cymbal.
const hatSteep = [1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 0, 0, 0];
// Output trim per machine: keeps loudness after the brighter metal network.
const hatTrim = [3.16, 6.92, 2.85, 5.82, 5.56, 6.84, 1.66, 1.35, 3.47, 1.07, 1, 1, 1];
const hatOscKeys = ["hatOsc1", "hatOsc2", "hatOsc3", "hatOsc4", "hatOsc5", "hatOsc6"];
const hatLabLevels = ["hatLevel1", "hatLevel2", "hatLevel3", "hatLevel4", "hatLevel5", "hatLevel6"];
const hatDescriptorBanks = ${JSON.stringify(descriptorBanks)};

class PhaseHatVoice extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "frequency", defaultValue: 130.81, minValue: 0, maxValue: 48000, automationRate: "a-rate" },
      { name: "pitch", defaultValue: 0, minValue: -19200, maxValue: 19200, automationRate: "a-rate" },
      { name: "transpose", defaultValue: 0, minValue: -24, maxValue: 24, automationRate: "k-rate" },
      { name: "active", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "a-rate" },
      { name: "gate", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "a-rate" },
      ...hatDescriptorBanks[this.machineIndex],
    ];
  }

  constructor({ processorOptions: { machine, keys, floor, ceiling, seed } }) {
    super();
    this.machine = machine;
    this.keys = ["frequency", "pitch", ...keys];
    this.floor = floor;
    this.ceiling = ceiling;
    this.p = {};
    this.phase = new Float64Array(6);
    this.step = new Float64Array(6);
    this.level = new Float64Array(6);
    this.harmonic3 = new Float64Array(6);
    this.harmonic5 = new Float64Array(6);
    this.osc = new Float64Array(6);
    this.age = new Float64Array(3);
    this.rates = new Float64Array(3);
    this.frames = 0;
    this.tail = 0;
    this.disposed = false;
    this.seed = seed || 7419261;
    this.extraSeed = (this.seed ^ 711145293) || 9317;
    this.extraLow = 0;
    this.extraPole = drumPole(1000);
    this.noiseLow = 0;
    this.noiseDark = 0;
    this.darkPole = drumPole(1900);
    // Tilt filter for the HH BASIC transient: splits the noise at 7 kHz, so
    // Transient brightness stays audible above the steep output high-pass.
    this.transientLow = 0;
    this.transientPole = drumPole(7000);
    this.highpass = 0;
    this.highpass2 = 0;
    this.lowpass = 0;
    this.beatPhase = 0;
    this.feedback = 0;
    this.dcIn = 0;
    this.dc = 0;
    this.dcPole = 1 - drumPole(9);
    this.port.onmessage = ({ data }) => {
      if (data === "dispose") {
        this.disposed = true;
        this.port.close();
      }
    };
  }

  setOscillator(i, hz, level = 1, network = false) {
    const ratio = Math.min(network ? .24 : .39, hz * drumSeconds);
    this.step[i] = ratio;
    this.level[i] = level;
    // Drop each upper square-wave harmonic before the ring network folds it.
    const limit = network ? .178 : .39;
    this.harmonic3[i] = phaseEngineClamp((limit - ratio * 3) * 32, 0, 1) / 3;
    this.harmonic5[i] = phaseEngineClamp((limit - ratio * 5) * 32, 0, 1) / 5;
  }

  update(t) {
    const p = this.p;
    const machine = this.machine;
    const tracking = p.frequency * drumRatio(p.pitch / 100) / 130.81;
    const tune = tracking * drumRatio(p.hatTune ?? 0);
    const length = hatSecondsFor(this.floor, this.ceiling, p.hatDecay);
    this.rates[0] = drumDecayStep(length);
    this.rates[1] = 0;
    this.rates[2] = 0;
    this.punch = p.hatPunch ? p.hatPunch * drumExp(t, .027) : 0;
    if (machine === 6 || machine === 12) {
      const isAlloy = machine === 6;
      const sweep = p.hatSweep ?? 0;
      const base = isAlloy ? 513 * tune : drumSweep(357 * tune, 37 * sweep, t, .003 + .059 * sweep ** 2, p.hatSweepCurve);
      this.setOscillator(0, base * (isAlloy ? drumRatio(p.hatRadio) : 1));
      this.setOscillator(1, isAlloy ? base * drumRatio(p.hatShimmer + p.hatPartialDetune)
        : base * (1.45 + 3.2 * p.hatInharmonicity) * p.hatModulatorRatio);
      const m = p.hatModEnvelope;
      this.modulation = p.hatMod * (.28 + 1.65 * m) * drumExp(t, .013 + .34 * m * m);
      if (isAlloy) {
        this.rates[1] = drumDecayStep(length * hatDecayScale(p.hatOpADecay));
        this.rates[2] = drumDecayStep(length * hatDecayScale(p.hatOpBDecay));
      }
    } else if (machine === 10 || machine === 11) {
      const base = (machine === 10 ? 529 : 549) * tune;
      this.setOscillator(0, base, 1, machine === 11);
      this.setOscillator(1, base * drumRatio(p.hatDetune), 1, machine === 11);
      this.rates[1] = drumDecayStep(length * hatDecayScale(p.hatBellDecay1));
      this.rates[2] = drumDecayStep(length * hatDecayScale(p.hatBellDecay2));
    } else {
      this.updateNetwork(tune, tracking, length);
    }
    const tone = machine === 8 ? 0 : p.hatTone ?? 0;
    const damping = (p.hatTailDamping ?? p.hatHighDamping ?? p.hatPartialDamping ?? 0);
    const tilt = p.hatSpectralTilt ?? p.hatPartialTilt ?? 0;
    const hf = 10800 * 2 ** (.52 * tilt - damping * (.52 + Math.min(t, 1.5)));
    this.lowPole = drumPole(hf);
    this.highPole = drumPole(hatHighpass[machine] * 2 ** (.65 * tone));
    this.noisePole = drumPole(5800 * 2 ** (p.hatNoiseColor ?? 0));
    this.washMotion = (p.hatWashMotion ?? 0) * .28;
    this.beatStep = (machine === 9 ? 4.8 + this.washMotion * 14 : p.hatBeating ?? 0) * drumSeconds;
  }

  updateNetwork(tune, tracking, length) {
    const p = this.p;
    const machine = this.machine;
    const lab = machine === 5;
    const ride = machine === 9;
    const bands = ride ? hatRideBands[p.hatRideType] : hatBands[machine];
    const tuning = ride ? tune * drumRatio(p.hatTypeFineTune) : tune;
    const ratios = (p.hatSpread ?? 0) + (p.hatRatios ?? 0) + (machine === 1 ? p.hatInharmonicity - .36 : 0);
    for (let i = 0; i < 6; i++) {
      const skew = (i - 2.5) * .084;
      const level = lab ? p[hatLabLevels[i]] * (1 + (i % 2 ? 1 : -1) * p.hatPairBalance)
        : 1 + skew * 2.8 * (p.hatDistribution ?? 0);
      const hz = lab ? p[hatOscKeys[i]] * tracking : bands[i] * tuning * 2 ** (skew * ratios);
      this.setOscillator(i, hz, level, true);
    }
    const transient = p.hatTransientDuration ?? p.hatTransientDecay ?? p.hatLabTransient ?? p.hatHitDecay;
    if (transient !== undefined) this.rates[1] = drumDecayStep(transient);
    if (machine === 8) this.rates[2] = drumDecayStep(length * hatDecayScale(p.hatPartialDecay));
  }

  initialize(i) {
    const p = this.p;
    const reset = p.hatReset ?? p.hatLabReset ?? p.hatBellReset ?? 1;
    const random = p.hatPhaseRandom ?? 0;
    for (let j = 0; j < this.phase.length; j++) {
      this.seed = drumRandom(this.seed);
      this.phase[j] = phaseEngineFract((reset ? j * .112 : (currentFrame + i) * this.step[j])
        + random * drumWhite(this.seed) * .5);
    }
  }

  // Envelopes set by the decay controls. Gate holds them at half level until
  // PHASE's amplifier releases the note; transients and strikes stay one-shot.
  envelope(age) {
    const level = drumEnvelope(age);
    return this.p.hatEnvelopeMode < .5 ? .5 + .5 * level : level;
  }

  // Network voices: band-limited squares with their full series of odd
  // harmonics, like the six square oscillators of classic metal circuits.
  // The ring products fill the top octaves that make a hat or cymbal bright.
  squareOscillator(i) {
    const value = phaseEngineWave(3, this.phase[i], this.step[i]);
    this.phase[i] = phaseEngineFract(this.phase[i] + this.step[i]);
    return .76 * value * this.level[i];
  }

  metalOscillator(i) {
    const s = hatSine(this.phase[i]);
    const square = s * s;
    const third = s * (3 - 4 * square);
    const fifth = s * (5 + square * (16 * square - 20));
    this.phase[i] = phaseEngineFract(this.phase[i] + this.step[i]);
    return (s + this.harmonic3[i] * third + this.harmonic5[i] * fifth) * this.level[i];
  }

  waveform(i, wave) {
    const value = phaseEngineWave(wave, this.phase[i], this.step[i]);
    this.phase[i] = phaseEngineFract(this.phase[i] + this.step[i]);
    return value;
  }

  alloyOrCarbon(body, noise) {
    const p = this.p;
    const alloy = this.machine === 6;
    const modEnv = alloy ? this.envelope(this.age[2]) : 1;
    const signal = this.waveform(1, p.hatOpBWave ?? 0);
    const aliasGuard = Math.max(0, Math.min(1, (.43 - this.step[0]) / (3 * this.step[1] + .02)));
    const modulation = signal * this.modulation * modEnv * aliasGuard;
    const phase = phaseEngineFract(this.phase[0] + modulation + (alloy ? 0 : .16 * this.feedback * p.hatMod * aliasGuard));
    const carrier = phaseEngineWave(p.hatOpAWave ?? 0, phase, this.step[0]);
    this.phase[0] = phaseEngineFract(this.phase[0] + this.step[0]);
    this.feedback = carrier;
    if (alloy) return .76 * carrier * this.envelope(this.age[1]) + .29 * signal * modEnv
      + .36 * body * (noise - this.noiseDark);
    const hardness = p.hatExcitationHardness;
    const damping = p.hatPartialDamping;
    const strike = (noise - this.noiseDark) * (1 + hardness)
      * drumEnvelope(this.age[0] * (4 - hardness));
    const mode = hatSine(this.phase[0] * 2) * drumEnvelope(this.age[0] * (1.85 + .75 * damping));
    return body * carrier * .83 + .23 * strike + (.075 + .35 * p.hatResonance) * mode;
  }

  cowbell(body, noise) {
    const p = this.p;
    const metallic = this.machine === 11;
    const a = (metallic ? this.metalOscillator(0) : this.waveform(0, p.hatBellWave1)) * this.envelope(this.age[1]);
    const b = (metallic ? this.metalOscillator(1) : this.waveform(1, p.hatBellWave2)) * this.envelope(this.age[2]);
    if (!metallic) return a * p.hatBellLevel1 + b * p.hatBellLevel2;
    return .49 * a + .31 * b + hatOffset(.68, p.hatRingDepth) * a * b
      + p.hatExcitationTick * noise * drumEnvelope(this.age[0] * 15) * body;
  }

  // Brightness 0 keeps the former transient; ±1 tilts it by about ±12 dB
  // around 7 kHz (bright: more air, dark: more 5–7 kHz).
  transientTilt(noise, brightness) {
    this.transientLow += this.transientPole * (noise - this.transientLow);
    const high = noise - this.transientLow;
    return noise - .825 * this.noiseDark + .6 * brightness * (high - this.transientLow);
  }

  network(body, noise) {
    const p = this.p;
    const m = this.machine;
    const o = this.osc;
    for (let i = 0; i < 6; i++) o[i] = this.squareOscillator(i);
    const sum = (o[0] + o[1] + o[2] + o[3] + o[4] + o[5]) * .21;
    const ring = (o[0] * o[3] - o[1] * o[4] + o[2] * o[5]) * .39;
    const hiss = noise - .65 * this.noiseDark;
    const transient = this.rates[1] ? drumEnvelope(this.age[1]) : 0;
    switch (m) {
      case 0:
      case 2:
        return hatLerp(sum * .67 + ring * .54, hiss, hatOffset(.31, p.hatMix)) * body
          + .36 * transient * (noise - this.noiseDark);
      case 1:
        return hatLerp(hatLerp(sum, ring, hatOffset(.73, p.hatRingDepth)), hiss, hatOffset(.045, p.hatNoiseMix)) * body;
      case 3: {
        const beating = p.hatBeating > 0 ? .8 + .2 * hatSine(this.beatPhase) : 1;
        return hatLerp(sum * .52 + .2 * o[2] * o[3], ring * beating, hatOffset(.74, p.hatRingDepth)) * body;
      }
      case 4:
        return hatLerp(sum + ring * .36, hiss, hatOffset(.15, p.hatOscNoiseMix)) * body
          + transient * .45 * this.transientTilt(noise, p.hatTransientBrightness);
      case 5:
        return (.9 * sum + .65 * ring + hiss * p.hatNoiseLayer) * body + transient * ring * .4;
      case 7:
        return hatLerp(.54 * sum + .55 * ring, hiss, hatOffset(.23, p.hatMetalNoiseBalance)) * body
          + hatLerp(noise, hiss, .5 + .5 * p.hatStrikeHardness)
            * drumEnvelope(this.age[0] * (8 + 4 * p.hatStrikeHardness)) * (.2 + .16 * p.hatStrikeHardness);
      case 8: {
        const coloredStrike = .45 + p.hatTone * .31;
        const shell = hatLerp(sum, ring, hatOffset(.83, p.hatRingDepth));
        return hatLerp(shell, hiss, hatOffset(.10, p.hatNoiseMix)) * this.envelope(this.age[2])
          + transient * (coloredStrike * (hiss - ring) + (.46 - coloredStrike) * sum);
      }
      default: {
        let network = ring;
        switch (p.hatRideType) {
          case 1: network = (o[0] * o[1] + o[2] * o[3] - o[4] * o[5]) * .42; break;
          case 2: network = (o[0] * o[4] - o[2] * o[3] + o[5] * o[1]) * .39; break;
          case 3: network = (o[0] * o[5] + o[1] * o[2] + o[3] * o[4]) * .45; break;
        }
        const bell = .41 * o[2] + .61 * o[4];
        const strike = hatLerp(noise, hiss, .6 + .35 * p.hatStrikeHardness) * (.54 + .23 * p.hatStrikeHardness);
        const wash = (.56 * hiss + .44 * network) * (1 + this.washMotion * hatSine(this.beatPhase));
        return p.hatHit * transient * (strike + bell * .75)
          + p.hatTimbre * body * hatLerp(.36 * sum + .64 * network, bell, .36 + .34 * p.hatBellBody)
          + p.hatWash * body * wash;
      }
    }
  }

  render(t) {
    const p = this.p;
    const m = this.machine;
    const body = this.envelope(this.age[0]);
    this.seed = drumRandom(this.seed);
    const white = drumWhite(this.seed);
    this.noiseLow += this.noisePole * (white - this.noiseLow);
    this.noiseDark += this.darkPole * (white - this.noiseDark);
    const color = p.hatNoiseColor ?? 0;
    const noise = color >= 0 ? white - .62 * color * this.noiseDark
      : hatLerp(white, this.noiseLow * 1.5, -.8 * color);
    let value = m === 6 || m === 12 ? this.alloyOrCarbon(body, noise)
      : m === 10 || m === 11 ? this.cowbell(body, noise) : this.network(body, noise);
    this.beatPhase = phaseEngineFract(this.beatPhase + this.beatStep);
    this.highpass += this.highPole * (value - this.highpass);
    let high = value - (m >= 10 ? .73 : .91) * this.highpass;
    if (hatSteep[m]) {
      // A second stage for a steeper low cut.
      this.highpass2 += this.highPole * (high - this.highpass2);
      high -= this.highpass2;
    }
    this.lowpass += this.lowPole * (high - this.lowpass);
    const tilt = p.hatSpectralTilt ?? p.hatPartialTilt ?? 0;
    value = (this.lowpass + (high - this.lowpass) * (.16 + .14 * tilt)) * hatTrim[m];
    const drive = p.hatOverdrive;
    if (drive > 0 && m !== 6 && m !== 12) value += .13 * drive * value * value / (1 + value * value);
    value = drumDrive(value * (1 + .8 * this.punch), Math.min(1, drive + .68 * this.punch));
    if (p.noise > 0) {
      this.extraSeed = drumRandom(this.extraSeed);
      const extra = drumWhite(this.extraSeed);
      this.extraLow += this.extraPole * (extra - this.extraLow);
      value += .1 * p.noise * body * (p.noiseColor >= 0 ? extra - p.noiseColor * this.extraLow
        : extra + p.noiseColor * (extra - 2 * this.extraLow));
    }
    for (let j = 0; j < 3; j++) this.age[j] += this.rates[j];
    return value * drumSmooth(Math.min(1, t / .00036));
  }

  process(_inputs, outputs, parameters) {
    if (this.disposed) return false;
    const out = outputs[0][0];
    if (!out) return true;
    const active = parameters.active;
    if (active.length === 1 && active[0] === 0) return !this.frames;
    for (let i = 0; i < out.length; i++) {
      if (active[active.length === 1 ? 0 : i] === 0) continue;
      let value = 0;
      if (!this.tail) {
        const t = this.frames * drumSeconds;
        if (this.frames % hatControlHop === 0) {
          for (const key of this.keys) {
            const samples = parameters[key];
            this.p[key] = samples[samples.length === 1 ? 0 : i];
          }
          this.update(t);
          if (!this.frames) this.initialize(i);
        }
        if (this.p.hatEnvelopeMode < .5 || this.age[0] < 1 || this.rates[1] > 0 && this.age[1] < 1 || this.rates[2] > 0 && this.age[2] < 1)
          value = this.render(t);
        else this.tail = 1;
      }
      this.dc = value - this.dcIn + this.dcPole * this.dc;
      this.dcIn = value;
      out[i] = .87 * this.dc * (this.tail ? 1 - this.tail / hatTailFrames : 1);
      this.frames++;
      if (this.tail && ++this.tail >= hatTailFrames) {
        this.port.postMessage("ended");
        return false;
      }
    }
    return true;
  }
}
for (let machine = 0; machine < hatDescriptorBanks.length; machine++) {
  class PhaseHatMachine extends PhaseHatVoice {
    static get machineIndex() { return machine; }
  }
  registerProcessor("phase-hat-voice-" + machine, PhaseHatMachine);
}
`;
