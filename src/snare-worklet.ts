import { SNARE_MACHINES, SNARE_TARGETS, snareClapMaxGap, snareDecayFactor, snareImpactDuration, snareSnapDuration, snareTail } from "./snare-config";
import type { Patch } from "./model";
import { PARAMS } from "./model";

const commonKeys = ["noise", "noiseColor"] as const;
export function snareProcessorOptions(patch: Patch) {
  const { original, advanced } = SNARE_MACHINES[patch.snareMachine];
  return { machine: patch.snareMachine, keys: [...original, ...advanced, ...commonKeys] };
}
const descriptors = [...new Set([...SNARE_MACHINES.flatMap(({ original, advanced }) => [...original, ...advanced]), ...commonKeys])]
  .map((name) => {
    const [minValue, maxValue, defaultValue] = PARAMS[name];
    const trigger = name !== "noise" && name !== "noiseColor" && SNARE_TARGETS[name].trigger;
    return { name, minValue, maxValue, defaultValue, automationRate: trigger ? "k-rate" : "a-rate" };
  });

export const snareProcessor = `
const snareControlHop = 16;
const snareDecayFactor = ${snareDecayFactor.toString()};
const snareImpactDuration = ${snareImpactDuration};
const snareSnapDuration = ${snareSnapDuration};
const snareTail = ${snareTail};
const snareClapMaxGap = ${snareClapMaxGap};
// Clap: a hand-cavity resonance, unity gain at its centre (Q).
const snareClapQ = 1.6;
const snareRegister = [1.46, 1.53, 1.34, 1.46, 1.28, 1.49, 1.49, 2.85, 3.04, 2.13];
const snareModeRatios = [1.48, 2.13, 2.85, 3.73, 4.86];
const snareModeWeights = [.36, .29, .20, .14, .10];
const snareSine = (phase) => Math.sin(drumTau * phase);
const snarePole = drumPole;
const snareStep = (hz) => Math.min(drumMaxHz, hz) * drumSeconds;
const snareMix = (a, b, amount) => a + (b - a) * amount;
const snareOffset = (base, offset) => offset < 0 ? base * (1 + offset) : snareMix(base, 1, offset);
const snareAdvance = (phase, step) => phaseEngineFract(phase + step);
const snareDecayStep = drumDecayStep;
const snareEnv = drumEnvelope;
const snarePunch = (body, punch) => drumDrive(body * (1 + .85 * punch), .72 * punch);

// Original synthesized PCM. The strike's shell and stick bands are separate
// from the pitched membrane and live noise in the Acoustic machine.
const snareImpactRate = 32000;
const snarePcm = new Float32Array(Math.ceil(snareImpactDuration * snareImpactRate));
{
  let seed = 261181;
  let low = 0;
  for (let i = 0; i < snarePcm.length - 1; i++) {
    const t = i / snareImpactRate;
    seed = drumRandom(seed);
    const white = drumWhite(seed);
    low += .24 * (white - low);
    const shell = .35 * snareSine(492 * t) * drumExp(t, .0072)
      + .26 * snareSine(791 * t) * drumExp(t, .0045);
    const stick = .33 * snareSine(2310 * t + 1.9 * (1 - drumExp(t, .0014))) * drumExp(t, .0021)
      + .52 * (white - low) * drumExp(t, .00125);
    snarePcm[i] = Math.min(1, t * 17000) * (shell + stick) * Math.max(0, 1 - t / snareImpactDuration);
  }
}

class PhaseSnareVoice extends AudioWorkletProcessor {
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

  constructor({ processorOptions: { machine, keys, seed } }) {
    super();
    this.machine = machine;
    this.keys = ["frequency", "pitch", ...keys];
    this.p = {};
    this.control = {};
    this.frames = 0;
    this.tailFrames = 0;
    this.started = false;
    this.disposed = false;
    this.phase = 0;
    this.second = 0;
    this.feedback = 0;
    this.modes = new Float64Array(snareModeRatios.length);
    this.modeSteps = new Float64Array(snareModeRatios.length);
    this.modeWeights = new Float64Array(snareModeRatios.length);
    this.bodyAge = 0;
    this.noiseAge = 0;
    this.partialAge = 0;
    this.holdAge = 0;
    this.snapAge = 0;
    this.seed = seed || 184194409;
    this.extraSeed = (this.seed ^ 711145293) || 9317;
    this.noiseLow = 0;
    this.extraLow = 0;
    this.noiseHighpass = 0;
    this.hardNoiseLow = 0;
    this.noiseColorPole = snarePole(1100);
    this.extraColorPole = snarePole(1000);
    this.filterState1 = 0;
    this.filterState2 = 0;
    this.filterG = 0;
    this.filterDamping = Math.SQRT2;
    this.rattle = .2;
    this.dc = 0;
    this.dcIn = 0;
    this.dcPole = 1 - snarePole(9);
    if (machine === 9) {
      this.clapIndex = 0;
      this.clapProgress = 0;
      this.clapAges = new Float64Array(7);
      this.clapJitter = 0;
      this.clapBodyAge = 0;
      this.clapTailAge = 0;
      // Per hand: level and resonance vary a little, as with real claps.
      this.clapLevels = new Float64Array(7).fill(1);
      this.clapTunes = new Float64Array(7).fill(1);
      this.clapBand = new Float64Array(4);
      this.clapG = 0;
      this.clapAir = 0;
      this.clapSeed = (this.seed ^ 1356235951) || 4471;
      this.side = 0;
      this.sideIn = 0;
      this.sideDc = 0;
    }
    this.port.onmessage = ({ data }) => {
      if (data === "dispose") {
        this.disposed = true;
        this.port.close();
      }
    };
  }

  update(t) {
    const p = this.p;
    const c = this.control;
    const machine = this.machine;
    const reference = p.frequency * drumRatio(p.pitch / 100);
    const base = phaseEngineClamp(reference * snareRegister[machine] * drumRatio(p.snareTune ?? 0), 18, drumMaxHz);
    let pitch = base;
    c.body = snareDecayStep(p.snareDecay ?? p.snareBodyDecay);
    c.noise = snareDecayStep(p.snareNoiseDecay ?? p.snareBasicNoiseDecay ?? p.snareRimNoiseDecay ?? p.snareDecay);

    switch (machine) {
      case 0:
      case 1: {
        const amount = p.snareSweep;
        const sweep = machine === 0 ? .003 + .057 * amount * amount : .016;
        pitch = drumSweep(base, (machine === 0 ? 41 : 31) * amount, t, drumTime(sweep, p.snareDigitalSweepTime));
        c.punch = p.snarePunch * drumExp(t, .023);
        c.modEnvelope = (.21 + .79 * p.snareModEnvelope) * drumExp(t, .008 + .20 * p.snareModEnvelope ** 2);
        if (machine === 0) {
          c.second = snareStep(pitch * (1 + 4.3 * p.snareInharmonicity));
          c.fm = snareOffset(p.snareModFeedback, p.snareBasicFmAmount) * 1.18 * c.modEnvelope;
          c.feedback = snareOffset(p.snareModFeedback, p.snareBasicFeedback) * .46;
        } else {
          const modeBase = pitch * drumRatio(p.snareModeFrequency);
          const density = 1 + 4 * p.snareModeDensity;
          const complexity = p.snareComplexity;
          c.partial = snareDecayStep(p.snareDecay * .8 * snareDecayFactor(p.snarePartialDecay));
          for (let i = 0; i < this.modes.length; i++) {
            const ratio = snareMix(i + 2, snareModeRatios[i], p.snareInharmonicity);
            this.modeSteps[i] = snareStep(modeBase * ratio);
            this.modeWeights[i] = phaseEngineClamp(density - i, 0, 1) * snareModeWeights[i]
              * ((1 - complexity) * (i === 0 ? 1.25 : .38) + complexity * (1.25 + .16 * i));
          }
        }
        break;
      }
      case 2:
        c.second = snareStep(reference * snareRegister[2] * drumRatio(p.snareFmTune));
        c.fm = c.second * p.snareFmAmount * 3.8 * drumExp(t, p.snareFmDecay);
        this.setNoiseFilter(p.snareFmNoiseHighpass, p.snareFmNoiseResonance);
        break;
      case 3:
        pitch = drumSweep(base, p.snareBodySweep, t, .019);
        c.second = snareStep(pitch * 1.593);
        c.membrane = .23 + .20 * p.snareMembraneResonance;
        c.highpass = snarePole(p.snareNoiseHighpass);
        this.setNoiseFilter(p.snareNoiseLowpass, p.snareResonance);
        break;
      case 4: {
        const damping = p.snareMembraneDamping;
        c.second = snareStep(base * drumRatio(p.snareDetune));
        c.body = snareDecayStep(p.snareDecay * snareDecayFactor(p.snareOsc1Decay));
        c.partial = snareDecayStep(p.snareDecay * snareDecayFactor(p.snareOsc2Decay));
        c.snap = snareDecayStep(snareSnapDuration * snareDecayFactor(p.snareSnapDecay));
        c.membrane = (.12 - .095 * damping) * drumExp(t, .018 * (1 - .7 * damping));
        break;
      }
      case 5:
        pitch = drumSweep(base, p.snareSweepDepth, t, p.snareSweepTime, p.snareSweepCurve);
        c.second = snareStep(pitch * drumRatio(p.snareOscInterval));
        c.noisePole = snarePole(p.snareNoiseFilter);
        c.snap = snareDecayStep(p.snareTickDuration);
        break;
      case 6:
        pitch = drumSweep(base, p.snareSweepDepth, t, .016);
        c.second = snareStep(base * 1.646);
        c.hold = snareDecayStep(p.snareHold);
        c.rattle = (74 + 314 * p.snareRattleDensity) * drumSeconds;
        c.membrane = .24 + .21 * p.snareBodyResonance;
        break;
      case 7:
        pitch = drumSweep(base, p.snareSweepDepth, t, p.snareSweepTime);
        c.second = snareStep(pitch * 1.618);
        c.snap = snareDecayStep(p.snareTickDuration);
        if (!this.frames) {
          this.phase = p.snareRimPhaseStart;
          this.second = phaseEngineFract(p.snareRimPhaseStart + .17);
        }
        break;
      case 8:
        pitch = base * drumRatio(p.snareRimTune1);
        c.second = snareStep(base * drumRatio(p.snareRimTune2));
        c.body = snareDecayStep(p.snareDecay * snareDecayFactor(p.snareOsc1Decay));
        c.partial = snareDecayStep(p.snareDecay * snareDecayFactor(p.snareOsc2Decay));
        c.snap = snareDecayStep(.011);
        if (!this.frames) this.second = p.snareRimPhaseOffset;
        break;
      default: {
        const character = p.snareClapBody;
        const spacing = p.snareClapSpacing / 127;
        c.clapSpacing = .004 + .020 * spacing;
        // Each hand stays audible across most of the gap (saw-shaped bursts).
        c.clapBurst = .003 + .019 * spacing;
        c.clapCrunch = Math.max(0, (p.snareClapSpacing - 64) / 63);
        c.clapPunch = p.snarePunch * drumExp(t, .044);
        // Resonance of the clapping hands: about 1.2 kHz at C3. It follows Tune
        // and the note; noise color makes it darker or brighter.
        c.clapCenter = phaseEngineClamp(base * 4.3 * 2 ** (.8 * p.snareNoiseColor), 300, 9000);
        c.clapAirPole = snarePole(phaseEngineClamp(c.clapCenter * 2.4, 1500, 14000));
        c.clapBody = snareDecayStep(p.snareClapBodyEnv);
        pitch = base * drumRatio(p.snareClapBodyPitch);
        c.second = snareStep(pitch * (1.34 + 3.2 * character));
        c.clapIndex = .3 + 1.25 * character;
        c.clapFeedback = .34 * character;
        break;
      }
    }
    c.primary = snareStep(pitch);
  }

  // TPT state-variable stage. Smooth the coefficients without resetting
  // state when the cutoff or Q is modulated.
  setNoiseFilter(hz, resonance) {
    this.control.filterG = Math.tan(Math.PI * Math.min(drumMaxHz, hz) * drumSeconds);
    this.control.filterDamping = 1 / (Math.SQRT1_2 + 5.0 * resonance ** 2);
    if (!this.frames) {
      this.filterG = this.control.filterG;
      this.filterDamping = this.control.filterDamping;
    }
  }

  filter(input, highpass) {
    this.filterG += .13 * (this.control.filterG - this.filterG);
    this.filterDamping += .13 * (this.control.filterDamping - this.filterDamping);
    const g = this.filterG;
    const r = this.filterDamping;
    const band = (this.filterState1 + g * (input - this.filterState2)) / (1 + g * (g + r));
    const low = this.filterState2 + g * band;
    this.filterState1 = 2 * band - this.filterState1;
    this.filterState2 = 2 * low - this.filterState2;
    return highpass ? input - r * band - low : low;
  }

  basic(body, noise) {
    const p = this.p;
    const c = this.control;
    const phase = phaseEngineFract(this.second + c.feedback * this.feedback);
    const modulator = phaseEngineWave(p.snareModWave, phase, c.second);
    this.feedback = modulator;
    this.second = snareAdvance(this.second, c.second);
    const carrier = snareSine(this.phase + modulator * c.fm + noise * c.fm * .035);
    return snarePunch(.83 * carrier * body, c.punch)
      + .43 * this.color(noise, p.snareNoiseColor) * this.envelope(this.noiseAge);
  }

  vintage(body, noise) {
    let modes = 0;
    for (let i = 0; i < this.modes.length && this.modeWeights[i] > 0; i++) {
      modes += snareSine(this.modes[i]) * this.modeWeights[i];
      this.modes[i] = snareAdvance(this.modes[i], this.modeSteps[i]);
    }
    const textured = this.color(noise, this.p.snareNoiseTexture);
    return snarePunch(.65 * snareSine(this.phase) * body
      + (modes * (.46 + .8 * this.control.modEnvelope) + textured * .44)
        * this.envelope(this.partialAge), this.control.punch);
  }

  fm(body, noise, t) {
    const p = this.p;
    const c = this.control;
    const modulator = phaseEngineWave(p.snareModWave, this.second, c.second);
    this.second = snareAdvance(this.second, c.second);
    const value = .78 * snareSine(this.phase) * body
      + .92 * p.snareNoiseLevel * this.filter(this.color(noise, p.snareNoiseColor), true) * this.noiseEnvelope(t);
    this.bodyStep = phaseEngineClamp(c.primary + modulator * c.fm, -.4, .4);
    return value;
  }

  natural(body, noise, t) {
    const p = this.p;
    const c = this.control;
    const membrane = snareSine(this.phase) + c.membrane * snareSine(this.second) * snareEnv(this.bodyAge * 1.45);
    this.second = snareAdvance(this.second, c.second);
    const texture = this.color(noise, p.snareNoiseTexture);
    this.noiseHighpass += c.highpass * (texture - this.noiseHighpass);
    const wires = this.filter(texture - this.noiseHighpass, false);
    return .94 * snareMix(membrane * body, 1.9 * wires * this.noiseEnvelope(t), p.snareNoiseBalance);
  }

  classic(body, noise, t) {
    const p = this.p;
    const c = this.control;
    const first = (snareSine(this.phase) + c.membrane * snareSine(2 * this.phase)) * body;
    const second = snareSine(this.second) * this.envelope(this.partialAge);
    this.second = snareAdvance(this.second, c.second);
    const snap = this.color(noise, .6) * snareEnv(this.snapAge) * .75;
    return .90 * snareMix(first, second, p.snareOscBalance) + p.snareSnap * snap
      + .92 * p.snareNoiseLevel * this.color(noise - .36 * this.noiseLow, p.snareNoiseColor) * this.noiseEnvelope(t);
  }

  hard(body, noise, t) {
    const p = this.p;
    const c = this.control;
    const membrane = snareSine(this.phase) + .61 * snareSine(this.second);
    this.second = snareAdvance(this.second, c.second);
    this.hardNoiseLow += c.noisePole * (noise - .61 * this.noiseLow - this.hardNoiseLow);
    const wires = this.hardNoiseLow;
    const tick = (.62 * snareSine(2700 * t) + .50 * (noise - this.noiseLow)) * snareEnv(this.snapAge);
    return .71 * membrane * body + 1.6 * p.snareTick * tick + 1.26 * p.snareNoiseLevel * wires * this.noiseEnvelope(t);
  }

  acoustic(body, noise, t) {
    const p = this.p;
    const c = this.control;
    const membrane = snareSine(this.phase) + c.membrane * snareSine(this.second) * snareEnv(this.bodyAge * 1.26);
    this.second = snareAdvance(this.second, c.second);
    this.rattle = snareAdvance(this.rattle, c.rattle);
    const white = noise - .65 * this.noiseLow;
    const rattle = white * snareMix(1, .52 + .7 * Math.abs(snareSine(this.rattle)), p.snareRattleDensity);
    const impact = t < snareImpactDuration ? snareMix(drumReadPcm(snarePcm, t * snareImpactRate),
      white * drumExp(t, .0046) * snareEnv(t / snareImpactDuration), p.snareImpactMix) : 0;
    return .78 * membrane * body + p.snareNoiseLevel * rattle * this.noiseEnvelope(t) + p.snareImpact * impact;
  }

  rim(body, noise, t) {
    const p = this.p;
    const c = this.control;
    const hard = this.machine === 7;
    const first = phaseEngineWave(hard ? 0 : p.snareRimWave1, this.phase, c.primary) * body;
    const second = phaseEngineWave(hard ? 1 : p.snareRimWave2, this.second, c.second)
      * (hard ? body : this.envelope(this.partialAge));
    this.second = snareAdvance(this.second, c.second);
    const shell = hard ? .71 * first + .39 * second + .24 * first * second
      : snareMix(first, second, p.snareOscBalance);
    const white = noise - .76 * this.noiseLow;
    const tick = (.66 * snareSine((hard ? 2880 : 2070) * t) + white * .3) * snareEnv(this.snapAge);
    const wires = this.color(white, p.snareNoiseColor ?? 0) * this.noiseEnvelope(t);
    return shell + (hard ? 1.4 : .69) * p.snareTick * tick + .69 * p.snareNoiseLevel * wires;
  }

  // TPT state-variable band-pass at unity peak gain; state selects a path.
  clapFilter(state, input, g) {
    const k = 1 / snareClapQ, z = this.clapBand;
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
    const v3 = input - z[state + 1];
    const v1 = a1 * z[state] + a2 * v3;
    const v2 = z[state + 1] + a2 * z[state] + a3 * v3;
    z[state] = 2 * v1 - z[state];
    z[state + 1] = 2 * v2 - z[state + 1];
    return k * v1;
  }

  clap(noise) {
    const p = this.p;
    const c = this.control;
    const hits = p.snareClapHits + 2;
    const last = this.clapIndex === hits - 1;
    const gap = Math.min(snareClapMaxGap, c.clapSpacing * (1 + .68 * p.snareClapHitSpacing)
      * (1 + .34 * this.clapJitter * p.snareClapJitter));
    let burst = 0;
    let spread = 0;
    let tuned = 0;
    const lastAge = this.clapAges[this.clapIndex];
    for (let i = 0; i <= this.clapIndex; i++) {
      const age = this.clapAges[i];
      if (age < c.clapBurst) {
        const hit = (1 - age / c.clapBurst) ** 1.6 * drumSmooth(Math.min(1, age / .0004)) * this.clapLevels[i];
        burst += hit;
        spread += hit * (i % 2 ? .72 : -.72);
        tuned += hit * this.clapTunes[i];
      }
      this.clapAges[i] += drumSeconds;
    }
    const tail = last ? drumSmooth(Math.min(1, lastAge / .003)) * this.envelope(this.clapTailAge) : 0;
    // The noise is shaped before the resonance, so every hand rings briefly.
    const tune = burst > 1e-6 ? tuned / burst : 1;
    const target = Math.tan(Math.PI * Math.min(drumMaxHz, c.clapCenter * tune) * drumSeconds);
    this.clapG = this.frames ? this.clapG + .05 * (target - this.clapG) : target;
    const excite = noise * (.95 * burst + .55 * tail);
    const band = this.clapFilter(0, excite, this.clapG);
    this.clapAir += c.clapAirPole * (excite - this.clapAir);
    const hands = (2.2 * band + .22 * (excite - this.clapAir)) * (1 + .82 * c.clapCrunch);
    const grain = drumDrive(hands, c.clapCrunch * .72);
    // Body: a short palm thump with every hand, faint in the tail.
    const op = snareSine(this.second + this.feedback * c.clapFeedback);
    this.feedback = op;
    const body = snareSine(this.phase + op * c.clapIndex * snareEnv(this.clapBodyAge * 1.9))
      * snareEnv(this.clapBodyAge) * Math.min(1, burst + .12 * tail);
    this.second = snareAdvance(this.second, c.second);
    const airLevel = Math.min(1, (127 - p.snareClapBalance) / 63);
    const bodyLevel = Math.min(1, p.snareClapBalance / 64);
    // Stereo: the hands alternate sides; the tail adds decorrelated room noise.
    this.clapSeed = drumRandom(this.clapSeed);
    const room = this.clapFilter(2, drumWhite(this.clapSeed) * .55 * tail, this.clapG);
    const share = burst > 1e-6 ? spread / (burst + .55 * tail) : 0;
    this.side = p.snareClapStereo * airLevel * (grain * share + 1.1 * room);
    this.clapBodyAge += c.clapBody;
    if (last) this.clapTailAge += c.body;
    this.clapProgress += drumSeconds / gap;
    if (!last && this.clapProgress >= 1) {
      this.clapIndex++;
      this.clapProgress = 0;
      this.clapSeed = drumRandom(this.clapSeed);
      this.clapJitter = drumWhite(this.clapSeed);
      this.clapSeed = drumRandom(this.clapSeed);
      const variance = drumWhite(this.clapSeed);
      this.clapLevels[this.clapIndex] = 1 - .1 * Math.abs(variance) - .12 * p.snareClapJitter * Math.abs(this.clapJitter);
      this.clapTunes[this.clapIndex] = 2 ** ((.05 + .1 * p.snareClapJitter) * variance);
    }
    return snarePunch(grain * airLevel + .5 * body * bodyLevel, c.clapPunch);
  }

  // Envelopes set by the decay controls. Gate holds them at half level until
  // PHASE's amplifier releases the note; snaps, ticks and strikes stay one-shot.
  envelope(age) {
    const level = snareEnv(age);
    return this.p.snareEnvelopeMode < .5 ? .5 + .5 * level : level;
  }

  color(noise, amount) {
    return amount >= 0 ? noise - .9 * amount * this.noiseLow
      : snareMix(noise, 1.75 * this.noiseLow, -amount * .92);
  }

  noiseEnvelope(t) {
    const attack = this.p.snareNoiseAttack || 0;
    return this.envelope(this.noiseAge) * (attack ? drumSmooth(Math.min(1, t / attack)) : 1);
  }

  render(t) {
    const p = this.p;
    const machine = this.machine;
    const c = this.control;
    this.bodyStep = c.primary;
    const body = this.envelope(this.bodyAge);
    this.seed = drumRandom(this.seed);
    const noise = drumWhite(this.seed);
    this.noiseLow += this.noiseColorPole * (noise - this.noiseLow);
    let value;
    switch (machine) {
      case 0: value = this.basic(body, noise); break;
      case 1: value = this.vintage(body, noise); break;
      case 2: value = this.fm(body, noise, t); break;
      case 3: value = this.natural(body, noise, t); break;
      case 4: value = this.classic(body, noise, t); break;
      case 5: value = this.hard(body, noise, t); break;
      case 6: value = this.acoustic(body, noise, t); break;
      case 7:
      case 8: value = this.rim(body, noise, t); break;
      default: value = this.clap(noise);
    }
    this.phase = snareAdvance(this.phase, this.bodyStep);
    const drive = p.snareOverdrive;
    if (drive > 0) {
      if (machine >= 2 && machine !== 9) value += .22 * drive * value * value / (1 + value * value);
      value = drumDrive(value, drive);
    }
    if (p.noise > 0) {
      this.extraSeed = drumRandom(this.extraSeed);
      const white = drumWhite(this.extraSeed);
      this.extraLow += this.extraColorPole * (white - this.extraLow);
      const color = p.noiseColor;
      const colored = color >= 0 ? white - color * this.extraLow : white + color * (white - 2 * this.extraLow);
      value += .1 * colored * p.noise * Math.max(machine === 9 ? this.envelope(this.clapTailAge) : body, this.envelope(this.noiseAge),
        c.partial ? this.envelope(this.partialAge) : 0);
    }
    // Integrate running envelopes so a live decay/hold change never moves
    // a voice back in time or jumps its current amplitude.
    if (c.hold && this.holdAge < 1) this.holdAge += c.hold;
    else this.bodyAge += c.body;
    this.noiseAge += c.noise;
    if (c.partial) this.partialAge += c.partial;
    if (c.snap) this.snapAge += c.snap;
    const onset = drumSmooth(Math.min(1, t / .00036));
    if (machine === 9) this.side *= onset;
    return value * onset;
  }

  process(_inputs, outputs, parameters) {
    if (this.disposed) return false;
    const out = outputs[0][0];
    const right = outputs[0][1];
    if (!out) return true;
    const active = parameters.active;
    if (active.length === 1 && active[0] === 0) return !this.started;
    for (let i = 0; i < out.length; i++) {
      if (active[active.length === 1 ? 0 : i] === 0) continue;
      this.started = true;
      const t = this.frames * drumSeconds;
      let value = 0;
      if (this.tailFrames === 0) {
        if (this.frames % snareControlHop === 0) {
          for (const key of this.keys) {
            const samples = parameters[key];
            this.p[key] = samples[samples.length === 1 ? 0 : i];
          }
          this.update(t);
        }
        const c = this.control;
        const clapActive = this.machine === 9 && (this.clapIndex < this.p.snareClapHits + 1
          || this.clapTailAge < 1 || this.clapBodyAge < 1);
        if (this.p.snareEnvelopeMode < .5 || this.bodyAge < 1 || this.noiseAge < 1 || c.partial && this.partialAge < 1 || c.snap && this.snapAge < 1
          || this.machine === 6 && t < snareImpactDuration || clapActive) {
          value = this.render(t);
        } else this.tailFrames = 1;
      }
      const dc = value - this.dcIn + this.dcPole * this.dc;
      this.dc = dc;
      this.dcIn = value;
      const fade = .86 * (this.tailFrames ? 1 - this.tailFrames * drumSeconds / snareTail : 1);
      if (right) {
        const side = this.tailFrames ? 0 : this.side;
        this.sideDc = side - this.sideIn + this.dcPole * this.sideDc;
        this.sideIn = side;
        out[i] = (dc + this.sideDc) * fade;
        right[i] = (dc - this.sideDc) * fade;
      } else out[i] = dc * fade;
      this.frames++;
      if (this.tailFrames && ++this.tailFrames * drumSeconds >= snareTail) {
        this.port.postMessage("ended");
        return false;
      }
    }
    return true;
  }
}
registerProcessor("phase-snare-voice", PhaseSnareVoice);
`;
