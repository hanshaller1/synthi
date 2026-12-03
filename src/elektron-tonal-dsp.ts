import { chipDivisions, chipRates, chordModes, dualModes } from "./elektron-syntakt";

export const elektronTonalDsp = `
const elDualModes = ${JSON.stringify(dualModes.map(({ a, b, interaction, retrigger }) => [a, b, interaction, retrigger]))};
const elChords = ${JSON.stringify(chordModes.map(([, chord]) => chord))};
const elChipDivisions = ${JSON.stringify(chipDivisions)};
const elChipRates = ${JSON.stringify(chipRates)};
const elPairRates = ["syPair1", "syPair2", "syPair3"];
const elSwarmLevels = ["dnSwarmLevel1", "dnSwarmLevel2", "dnSwarmLevel3", "dnSwarmLevel4", "dnSwarmLevel5", "dnSwarmLevel6"];
const elChordLevels = ["syChordLevel1", "syChordLevel2", "syChordLevel3", "syChordLevel4"];
const elChipOffsets = ["syOf2", "syOf3", "syOf4"];
const elChipOneShot = [4, 8, 16, 32, 64, 128];
const elToyRatios = [[1.48, 2.71, 4.12], [1.73, 3.46, 5.19], [2.13, 3.92, 6.23], [2.76, 5.39, 8.93], [3.19, 6.01, 10.77]];

function elTonalLevel(voice, progress) {
  const decay = elEnv(progress);
  // Keep the machine's attack-to-body contour. PHASE's amplifier owns
  // the sustain and release of gated voices.
  return voice.p.syEnvelopeMode === 1 ? decay : .5 + .5 * decay;
}

function elTonalUpdate(t) {
  const p = this.p;
  const c = this.c;
  const f = this.hz * drumRatio(p.syTune);
  if (p.syDecay !== undefined) this.rates[0] = drumDecayStep(p.syDecay);
  c.punch = p.syPunch ? .85 * p.syPunch * drumExp(t, .025) : 0;
  c.drive = Math.min(1, (p.syDrive ?? 0) + .65 * c.punch);
  c.main = f;
}

function elTonalDrive(value) {
  return drumDrive(value * (1 + this.c.punch), this.c.drive);
}

function elToneUpdate(t) {
  elTonalUpdate.call(this, t);
  const p = this.p;
  this.steps[0] = elStep(this.c.main);
  this.steps[1] = elStep(this.c.main * Math.max(.02, p.syRatio + p.syFineRatio));
  const a = p.syModAttack;
  const decay = elScale(.013 + 2.2 * p.syModEnv ** 2, p.syModDecay);
  const env = (a > 0 ? Math.min(1, t / a) : 1) * drumExp(Math.max(0, t - a), decay);
  this.c.mod = p.syMod * elBias(.24 + .71 * p.syModEnv, p.syModDepth) * env
    * Math.min(1.7, .39 / (this.steps[1] * 5 + .02));
}
function elToneSample() {
  const p = this.p;
  const modPhase = elFract(this.phase[1] + .24 * p.syFeedback * this.last[1]);
  this.last[1] = elWave(p.syModWave, modPhase, this.steps[1]);
  const carrier = elWave(p.syCarrier, elFract(this.phase[0] + this.last[1] * this.c.mod), this.steps[0]);
  this.step(0);
  this.step(1);
  return elTonalDrive.call(this, carrier * elTonalLevel(this, this.age[0]));
}

function elDualUpdate(t) {
  elTonalUpdate.call(this, t);
  const p = this.p;
  const c = this.c;
  const raw = this.dsp.raw;
  const mode = raw ? null : elDualModes[p.syDualMode];
  const bend = raw ? c.main : drumSweep(c.main, p.syBend, t, p.syBendTime);
  c.waveA = raw ? p.syRawWave1 % 6 : mode[0];
  c.waveB = raw ? p.syRawWave2 % 6 : mode[1];
  c.reset = raw ? p.syRawWave1 >= 6 : mode[3];
  c.ringBase = raw ? (p.syRawWave2 === 6 ? 1 : 0) : (mode[2] & 1 ? .9 : 0);
  c.fmBase = raw ? 0 : elBias(mode[2] >= 2 ? .42 : 0, p.syFmDepth);
  c.balance = raw ? p.syOsc2Level * .57 : .5 + .5 * p.syDualBalance;
  c.ring = elBias(c.ringBase, p.syRing);
  c.transient = raw ? 0 : .18 * Math.min(1, Math.abs(p.syBend) / 30) * drumExp(t, .009);
  this.steps[0] = elStep(bend);
  this.steps[1] = elStep(bend * drumRatio(p.syDetune));
  this.rates[0] = drumDecayStep(p.syDecay1);
  this.rates[1] = drumDecayStep(p.syDecay2);
}
function elDualStart(frame) {
  this.phaseReset(0, Number(this.c.reset), frame);
  this.phaseReset(1, Number(this.c.reset), frame, this.p.syPhase);
}
function elDualSample() {
  const p = this.p;
  const c = this.c;
  const phase = this.phase[0];
  const raw = this.dsp.raw;
  const skew = raw ? 0 : .113 * p.sySkew;
  const a = elAnalog(c.waveA, elFract(phase + skew * elSine(phase)), this.steps[0]);
  const ringWave = raw && p.syRawWave2 === 6
    ? elDirectWave(3, this.phase[1], this.steps[1]) : elAnalog(c.waveB, this.phase[1], this.steps[1]);
  const b = raw && p.syRawWave2 === 6 ? elSine(this.phase[1]) : ringWave;
  const wrapped = phase + this.steps[0] >= 1;
  this.step(0, elClamp(this.steps[0] + c.fmBase * this.steps[1] * b, -.41, .41));
  this.step(1);
  if (raw && wrapped && p.sySync > 0) {
    const remaining = this.phase[0] / this.steps[0] * this.steps[1];
    this.phase[1] = elFract(elMix(this.phase[1], remaining, p.sySync));
    this.last[0] = b - elAnalog(c.waveB, this.phase[1], this.steps[1]);
  }
  const envA = elTonalLevel(this, this.age[0]);
  const pureA = a * elMix(1, ringWave, c.ring) * envA;
  const pureB = (b + this.last[0]) * elTonalLevel(this, this.age[1]);
  this.last[0] *= .45;
  const white = raw && p.syNoiseLevel > 0 || c.transient > 1e-5 ? this.white() : 0;
  const color = this.pole(0, white, .15);
  const noise = raw ? elMix(white, color * 1.6, -p.syNoiseColor) * p.syNoiseLevel * envA
    : white * c.transient;
  return elTonalDrive.call(this, elMix(pureA, pureB, c.balance) + noise * .68);
}

function elBitsUpdate(t) {
  elTonalUpdate.call(this, t);
  const p = this.p;
  const c = this.c;
  this.steps[0] = elStep(c.main);
  this.steps[1] = elStep(c.main * drumRatio(p.syDetune));
  const wave = p.syBitsWave;
  c.wave = wave > 64 ? 3 : Math.round(3 * wave / 64);
  c.pulse = wave > 64 ? .5 - .455 * (wave - 64) / 63 : .5;
  c.quantizer = 2 ** (Math.round(p.syBitDepth) - 1);
  c.sampleRate = 1 / (1 + 170 * p.sySampleReduce ** 3);
}
function elBitsStart(i) {
  this.phaseReset(0, this.p.syBitsReset, i);
  this.phaseReset(1, this.p.syBitsReset, i, .125);
  this.c.tick = 1;
}
function elBitsSample() {
  const p = this.p;
  const c = this.c;
  const noise = this.white();
  const dark = this.pole(0, noise, .16);
  const air = elMix(noise, dark * 1.8, -p.syNoiseColor);
  const osc1 = elDirectWave(p.syBitsWave1 ? p.syBitsWave1 - 1 : c.wave, this.phase[0], this.steps[0], elClamp(c.pulse + p.syPulse1 * .45, .025, .975));
  const osc2 = elDirectWave(p.syBitsWave2 ? p.syBitsWave2 - 1 : c.wave, this.phase[1], this.steps[1], elClamp(c.pulse + p.syPulse2 * .45, .025, .975));
  this.step(0); this.step(1);
  const first = Math.min(1, p.syBitsBalance / 64);
  const second = Math.max(0, (p.syBitsBalance - 64) / 63);
  const airMix = .7 * (1 - second);
  c.tick += c.sampleRate;
  if (c.tick >= 1) {
    c.tick %= 1;
    const a = first * .65, b = second * .55, q = c.quantizer;
    this.values[0] = p.syCrusherPosition
      ? a * Math.round(osc1 * q) / q + b * Math.round(osc2 * q) / q
      : Math.round((airMix * air + a * osc1 + b * osc2) * q) / q;
  }
  return elTonalDrive.call(this, (this.values[0] + (p.syCrusherPosition ? airMix * air : 0)) * elTonalLevel(this, this.age[0]));
}

function elChipUpdate(t) {
  elTonalUpdate.call(this, t);
  const p = this.p;
  const c = this.c;
  const index = p.syChipSpeed, divisions = elChipDivisions.length, fixed = elChipRates.length;
  const seconds = p.tempo / 60;
  c.single = index >= divisions + fixed;
  const rate = index < divisions ? seconds * elChipDivisions[index]
    : c.single ? elChipOneShot[index - divisions - fixed] : elChipRates[index - divisions];
  c.arp = drumSeconds * (p.syTempoSync && index >= divisions ? seconds * rate / 2 : rate);
  this.steps[0] = elStep(c.main);
  for (let j = 0; j < 3; j++) this.steps[j + 1] = elStep(c.main * drumRatio(p[elChipOffsets[j]]));
}
function elChipStart(i) {
  this.phaseReset(0, this.p.syChipReset, i);
  this.c.count = 0;
  this.c.progress = 0;
  this.c.randomStep = 0;
}
function elChipSample(t) {
  const p = this.p;
  const c = this.c;
  const serial = c.count;
  const order = p.syArpOrder;
  const step = order === 1 ? 3 - serial % 4 : order === 2 ? 3 - Math.abs(3 - serial % 6)
    : order === 3 ? c.randomStep : serial % 4;
  const wave = p.syChipWave;
  const phase = this.phase[0];
  const advance = this.steps[step];
  const wrapped = phase + advance >= 1;
  if (wrapped || !this.frames) this.values[0] = this.white();
  const air = this.values[0] > 0 ? .8 : -.8;
  let value;
  if (wave < 6) value = wave === 5 && p.syChipPulse ? elDirectWave(3, phase, advance, .5 + .44 * p.syChipPulse) : elAnalog(wave, phase, advance);
  else if (wave === 6) value = air;
  else if (wave < 11) value = elAnalog(wave - 6, phase, advance) * elAnalog(5, elFract(phase * 2 + t * (wave - 5)), Math.min(.42, advance * 2));
  else if (wave === 11) value = elAnalog(1 + serial % 5, phase, advance);
  else if (wave < 14) {
    const pwm = wave === 12 ? .5 + .39 * elSine(t * 3 * c.main * .013) : .24 + .14 * elSine(t * c.main * .042);
    value = elDirectWave(3, phase, advance, elClamp(pwm + .43 * p.syChipPulse, .015, .985));
  } else if (wave < 30) {
    const variant = (wave - 14) % 4;
    const body = [0, 2, 4, 5][Math.floor((wave - 14) / 4)];
    const burst = variant === 0 ? t < .003 : variant === 1 ? t < .012
      : variant === 2 ? t >= .006 && t < .014 : t >= .006 && t < .025;
    value = burst ? air : elAnalog(body, phase, advance);
  } else if (wave < 33) value = t < .004 ? air : elAnalog(Math.min(5, Math.floor(t * 77) + wave - 29), phase, advance);
  else value = elDirectWave(3, phase, advance, elClamp((wave - 32) / 100 + .44 * p.syChipPulse, .01, .99));
  this.step(0, advance);
  const gate = p.syArpGate >= .999 ? 1 : p.syArpGate > 0
    ? drumSmooth(elClamp((p.syArpGate - c.progress) * 20, 0, 1)) * drumSmooth(Math.min(1, c.progress / .025)) : 0;
  c.progress += c.arp;
  if (c.progress >= 1) {
    c.progress %= 1;
    if (!c.single || serial < 3) {
      c.count++;
      c.randomStep = Math.min(3, Math.floor((this.white() + 1) * 2));
    }
  }
  return elTonalDrive.call(this, value * gate * elTonalLevel(this, this.age[0]) * (1 + (step === 0 ? .53 : -.18) * p.syAccent));
}

const elSwarm = {
  update(t) {
    elTonalUpdate.call(this, t);
    const p = this.p;
    const c = this.c;
    const dn = this.dsp.digitone;
    const drift = this.pole(0, this.white(), .12);
    c.mainWave = dn ? p.dnMainWave : 2;
    c.swarmWave = dn ? p.dnSwarmWave : p.sySwarmWave;
    c.stereo = dn ? elBias(p.dnStereo, p.dnVoiceWidth) : p.sySwarmStereo;
    this.steps[0] = elStep(c.main / 2 ** p.sySubOct);
    for (let pair = 0; pair < 3; pair++) {
      const base = (pair + 1) / 3;
      const distribution = base ** (2 ** (-1.6 * p.syDistribution));
      const animated = elSine(t * p[elPairRates[pair]] + pair * .25) * 33 * p.sySwarmAnim;
      const delta = distribution * p.sySwarmDetune + animated + p.sySwarmNoise * 130 * drift;
      this.steps[pair * 2 + 1] = elStep(c.main * 2 ** (-delta / 1200));
      this.steps[pair * 2 + 2] = elStep(c.main * 2 ** (delta / 1200));
    }
  },
  start(frame) {
    const dn = this.dsp.digitone;
    for (let i = 0; i < 7; i++) this.phaseReset(i, dn ? this.p.dnSwarmReset : 1, frame,
      i > 0 && !dn ? this.p.syPhaseSpread * i / 6 : 0);
  },
  sample() {
    const p = this.p;
    const c = this.c;
    const dn = this.dsp.digitone;
    const env = dn ? 1 : elTonalLevel(this, this.age[0]);
    let mid = elDirectWave(c.mainWave, this.phase[0], this.steps[0]) * (1 - p.sySwarmMix);
    this.step(0);
    let side = 0;
    for (let j = 1; j <= 6; j++) {
      const level = dn ? p[elSwarmLevels[j - 1]] : 1;
      const voice = elDirectWave(c.swarmWave, this.phase[j], this.steps[j]) * level * p.sySwarmMix / 4.6;
      this.step(j);
      const position = (j % 2 ? -1 : 1) * Math.ceil(j / 2) / 3 * c.stereo;
      mid += elPan(voice, position);
      side += elWidth(voice, position);
    }
    this.side = side * env;
    return dn ? mid * env : elTonalDrive.call(this, mid * env);
  },
};

function elChordUpdate(t) {
  elTonalUpdate.call(this, t);
  const p = this.p, c = this.c;
  const chord = elChords[p.syChordType];
  c.voices = chord.length;
  const inversion = p.syInversion % chord.length;
  for (let i = 0; i < c.voices; i++) {
    const degree = (i + inversion) % c.voices;
    const offset = chord[degree] + (degree < inversion ? 12 : 0);
    const detune = p.syChordType < 3 ? (i / (c.voices - 1) - .5) * (p.syChordBalance + 1) * .66 : 0;
    this.steps[i] = elStep(c.main * drumRatio(offset + detune));
  }
  c.filter = drumPole(3800 * 2 ** (p.syChordFilter * (1 + 1.5 * drumExp(t, .13))));
}
function elChordStart(frame) {
  for (let i = 0; i < this.c.voices; i++) this.phaseReset(i, 1, frame, this.p.syChordPhase);
}
function elChordSample(t) {
  const p = this.p, c = this.c;
  const position = p.syChordWave * 3;
  const index = Math.min(2, Math.floor(position));
  let value = 0, side = 0;
  for (let i = 0; i < c.voices; i++) {
    const elapsed = t - i * p.syStrum;
    if (elapsed < 0) continue;
    const phase = this.phase[i], advance = this.steps[i];
    const wave = elMix(elWave(index, phase, advance), elWave(index + 1, phase, advance), position - index);
    this.step(i);
    const env = elTonalLevel(this, elapsed / p.syDecay) * Math.min(1, 1500 * elapsed);
    const balance = p.syChordType < 3 ? 1 : i === 0 ? 1 - .5 * p.syChordBalance : 1 + .68 * p.syChordBalance;
    const voice = wave * env * balance * p[elChordLevels[i]] / Math.sqrt(c.voices);
    const pan = (i / (c.voices - 1) * 2 - 1) * p.syChordSpread;
    value += elPan(voice, pan);
    side += elWidth(voice, pan);
  }
  this.side = this.pole(1, side, c.filter);
  return elTonalDrive.call(this, this.pole(0, value, c.filter));
}

function elToyUpdate(t) {
  elTonalUpdate.call(this, t);
  const p = this.p, c = this.c;
  const form = p.syForm * (elToyRatios.length - 1);
  const index = Math.min(elToyRatios.length - 2, Math.floor(form));
  this.steps[0] = elStep(c.main);
  for (let i = 0; i < 3; i++) {
    const multiplier = elMix(elToyRatios[index][i], elToyRatios[index + 1][i], form - index);
    this.steps[i + 1] = elStep(c.main * multiplier * drumRatio(p.syPartialDetune * (i + 1) / 3));
    this.rates[i + 1] = drumDecayStep(p.syDecay * (.29 + .68 * p.syPartial) / (1 + .25 * i + .55 * p.syDamping));
  }
  c.impact = p.syImpact * (1 + .64 * p.syHardness) * drumExp(t, p.syImpactTime);
}
function elToySample() {
  const p = this.p, c = this.c;
  const feedback = elSine(this.phase[1] + this.last[1] * .32 * c.impact);
  this.last[1] = feedback;
  const body = elTonalLevel(this, this.age[0]);
  let value = elSine(this.phase[0] + feedback * .85 * c.impact) * body;
  this.step(0);
  for (let i = 1; i < 4; i++) {
    const env = elEnv(this.age[i]) + .22 * p.syPartial * body;
    const gain = (p.syBrightness / i + (i === 1 ? .45 * p.syResonance : 0)) * env;
    value += elSine(this.phase[i]) * gain * .58;
    this.step(i);
  }
  return elTonalDrive.call(this, value + .18 * c.impact * this.white());
}

const elTonal = [
  { update: elToneUpdate, sample: elToneSample, done() { return this.age[0] >= 1; } },
  { update: elDualUpdate, start: elDualStart, sample: elDualSample, done() { return this.age[0] >= 1 && this.age[1] >= 1; } },
  // SY Raw shares the dual oscillator with its own wave selection.
  { update: elDualUpdate, start: elDualStart, sample: elDualSample, raw: true, done() { return this.age[0] >= 1 && this.age[1] >= 1; } },
  { update: elBitsUpdate, start: elBitsStart, sample: elBitsSample, done() { return this.age[0] >= 1; } },
  { update: elChipUpdate, start: elChipStart, sample: elChipSample, done() { return this.age[0] >= 1; } },
  { ...elSwarm, done() { return this.age[0] >= 1; } },
  { update: elChordUpdate, start: elChordStart, sample: elChordSample, done(t) { return t >= this.p.syDecay + (this.c.voices - 1) * this.p.syStrum; } },
  { update: elToyUpdate, sample: elToySample, done() { return this.age[0] >= 1 && this.age[1] >= 1 && this.age[2] >= 1 && this.age[3] >= 1; } },
].map(({ done, ...dsp }) => ({
  ...dsp,
  done(t) { return this.p.syEnvelopeMode === 1 && done.call(this, t); },
}));
`;
