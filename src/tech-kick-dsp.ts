import {
  TECH_MATERIALS, TECH_MATERIAL_REFERENCE_HZ, TECH_MATERIAL_SCALING, TECH_MAX_MODES, TECH_SAMPLE_MAX_SECONDS, TECH_UNISON,
  techDriveHeadroom, techRumbleLength,
} from "./tech-kick";

/* Tech Kick voice DSP, loaded into the Elektron worklet after the utility
   DSP (it shares the sample cache elTwinCache). All four layers start on the
   same audio frame. Every filter is a trapezoidal state-variable filter, so
   modulated coefficients (size, damping, colors) stay click-free.

   Signal flow: the layers' mid signals split into a clean path and the
   drive chain (pre-filter → drive → focus EQ → second clip → bit crush and
   downsampling → post-filter). The finished mono kick feeds the rumble
   (diffusers → eight-line feedback delay network → low-pass → drive → duck).
   Only the unison voices of material and sample add a side signal; it stays
   clean and is high-passed, so bass and drive remain mono. */
export const techKickDsp = `
const elTkMaterials = ${JSON.stringify(TECH_MATERIALS)};
const elTkScale = ${JSON.stringify(TECH_MATERIAL_SCALING)};
const elTkModes = ${TECH_MAX_MODES};
const elTkReference = ${TECH_MATERIAL_REFERENCE_HZ};
const elTkUnison = ${JSON.stringify(TECH_UNISON)};
const elTkSampleMax = ${TECH_SAMPLE_MAX_SECONDS};
const elTkHeadroom = ${techDriveHeadroom.toString()};
const elTkRumbleLength = ${techRumbleLength.toString()};
const elTkT60 = 6.907755;
const elTkLayers = ["tkKick", "tkMat", "tkSample", "tkNoise"];
// Unison voices are cut below this frequency: the bass stays on the center voice.
const elTkSpreadHz = 150;
// Rumble: two diffusers and eight delay lines (milliseconds).
const elTkDiffuse = [3.1, 7.3];
const elTkLines = [23.1, 27.7, 31.3, 36.9, 41.3, 45.7, 49.9, 55.3];
// One state-variable step on state[i], state[i + 1]; band and low land in elTkOut.
const elTkOut = new Float64Array(2);
const elTkSvf = (state, i, x, g, k) => {
  const ic1 = state[i], ic2 = state[i + 1];
  const v1 = (ic1 + g * (x - ic2)) / (1 + g * (g + k));
  const v2 = ic2 + g * v1;
  state[i] = 2 * v1 - ic1;
  state[i + 1] = 2 * v2 - ic2;
  elTkOut[0] = v1;
  elTkOut[1] = v2;
};
// Second-order high-pass (Butterworth) on state[i], state[i + 1].
const elTkHigh = (state, i, x, g) => {
  elTkSvf(state, i, x, g, 1.4142);
  return x - 1.4142 * elTkOut[0] - elTkOut[1];
};
// First-order antiderivative antialiasing for every waveshaper
// (Parker, Zavalishin, Le Bivic 2016). Each stage adds half a sample of delay.
const elTkAdaa = (f, F, x, previous) => {
  const d = x - previous;
  return Math.abs(d) < 1e-5 ? f(.5 * (x + previous)) : (F(x) - F(previous)) / d;
};
const elTkLogCosh = (x) => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };
// Asymmetric tanh: even harmonics, zero output for zero input.
const elTkBias = .3, elTkBiasTanh = Math.tanh(elTkBias);
const elTkAsymF = (x) => Math.tanh(x + elTkBias) - elTkBiasTanh;
const elTkAsymI = (x) => elTkLogCosh(x + elTkBias) - elTkBiasTanh * x;
const elTkClipF = (x) => elClamp(x, -1, 1);
const elTkClipI = (x) => Math.abs(x) <= 1 ? .5 * x * x : Math.abs(x) - .5;
const elTkFoldF = (x) => Math.sin(x);
const elTkFoldI = (x) => -Math.cos(x);
const elTkTanh = (x, previous) => elTkAdaa(Math.tanh, elTkLogCosh, x, previous);
const elTkAsym = (x, previous) => elTkAdaa(elTkAsymF, elTkAsymI, x, previous);
const elTkClip = (x, previous) => elTkAdaa(elTkClipF, elTkClipI, x, previous);
const elTkFold = (x, previous) => elTkAdaa(elTkFoldF, elTkFoldI, x, previous);
const elTkWave = (type, phase, step) => {
  const s = Math.sin(drumTau * phase);
  if (type === 0) return s;
  if (type === 1) return (s + .2 * s * s * Math.cos(drumTau * phase) + .19 * (2 * s * s - 1)) * .88;
  return phaseEngineWave(1, phase, step);
};
const elTkDb = (db) => 10 ** (db / 20);
const elTkPairs = (value) => elClamp(Math.round(value), 0, 3);
// Detune share, stereo position and time offset of unison voice v (1 …).
const elTkVoice = (v, pairs) => {
  const share = Math.ceil(v / 2) / pairs, voice = elTkUnison[v - 1];
  return [Math.sign(voice[0]) * share, Math.sign(voice[1]) * share, voice[2]];
};

const elTech = {
  prepare() {
    const input = this.o.twin?.[0];
    if (input?.channels) elTwinCache.set(input.key, { channels: input.channels, rate: input.rate });
    const asset = input ? elTwinCache.get(input.key) : undefined;
    const voices = 5 * elTkModes;
    let lines = 0;
    const lineLength = elTkLines.map((ms) => Math.max(8, Math.round(ms * .001 * sampleRate)));
    const diffuseLength = elTkDiffuse.map((ms) => Math.max(4, Math.round(ms * .001 * sampleRate)));
    for (const length of lineLength) lines += length;
    for (const length of diffuseLength) lines += length;
    this.tk = {
      asset: asset && asset.channels[0].length >= 3 ? asset : null,
      // Resonators: up to five voices of six modes, two state values each.
      modes: new Float64Array(2 * voices), modeG: new Float64Array(voices), modeK: new Float64Array(voices),
      modeGain: new Float64Array(voices), modeCount: 0, modeKey: "",
      // 0 noise, 2 sample high-pass, 4 sub crossover, 6 pre-filter, 8 focus, 10 post-filter,
      // 12/14 material spread (mid, side), 16/18 sample spread (mid, side), 20 sample high-pass (side),
      // 22/24 rumble low-pass, 26 rumble high-pass
      filters: new Float64Array(28),
      level: new Float64Array(4), send: new Float64Array(4),
      n: 0, phase: 0, seed: 1, base: 50,
      begun: false, matPairs: 0, matSide: 0, gritL: 0, gritR: 0,
      samplePairs: 0, sampleSide: 0, sampleOn: false, sampleDone: false, sampleAge: 0, samplePos: new Float64Array(7),
      sampleReverse: false,
      drive1: 0, drive2: 0, held: 0, holdPhase: 1, cleanDelay: 0, sideDelay: 0, minEnd: 0, quiet: 0,
      // Rumble: diffusers and delay lines share one buffer.
      rumble: new Float32Array(lines), lineLength, diffuseLength, linePos: new Int32Array(8), diffusePos: new Int32Array(2),
      lineLow: new Float64Array(8), lineGain: new Float64Array(8), rumbleX: new Float64Array(8), rumbleOn: false,
    };
  },

  update() {
    const p = this.p, tk = this.tk;
    const ratio = drumRatio(p.tkTune);
    tk.base = elClamp(p.tkPitchMode >= .5 ? p.tkFreq * ratio : p.tkFreq * this.hz / 130.8128 * ratio, 8, drumMaxHz);
    const solo = Math.round(p.tkSolo);
    for (let i = 0; i < 4; i++) {
      const key = elTkLayers[i];
      const audible = Math.round(p[key + "Mute"]) === 0 && (solo === 0 || solo === i + 1);
      tk.level[i] = audible ? p[key + "Level"] : 0;
      tk.send[i] = p[key + "Send"];
    }
    // Unison and playback direction are read once, before the first sample,
    // and hold for the whole hit.
    if (!tk.begun) {
      tk.matPairs = Math.min(2, elTkPairs(p.tkMatVoices));
      tk.samplePairs = elTkPairs(p.tkSampleVoices);
      tk.sampleReverse = p.tkSampleReverse >= .5;
    }
    // Material: recompute the modes only when they change.
    const pitch = drumRatio(p.tkMatTune) * (p.tkMatTrack >= .5 ? tk.base / elTkReference : 1);
    const modeKey = p.tkMaterial + "," + p.tkSize + "," + p.tkDamping + "," + p.tkHardness + "," + pitch.toFixed(5) + "," + p.tkMatDetune
      + "," + tk.matPairs;
    if (modeKey !== tk.modeKey) {
      tk.modeKey = modeKey;
      const table = elTkMaterials[elClamp(Math.round(p.tkMaterial), 0, elTkMaterials.length - 1)];
      const s = elTkScale;
      tk.modeCount = table.ratios.length;
      for (let v = 0; v <= 2 * tk.matPairs; v++) {
        const detune = v ? 2 ** (elTkVoice(v, tk.matPairs)[0] * p.tkMatDetune / 1200) : 1;
        for (let k = 0; k < tk.modeCount; k++) {
          const j = v * elTkModes + k;
          const ratioK = table.ratios[k];
          const modeHz = table.base * ratioK * 2 ** (s.sizePitch * p.tkSize) * pitch * detune;
          const t60 = table.t60[k] * 2 ** (s.damping * p.tkDamping + s.dampingTilt * Math.max(0, p.tkDamping) * k + s.sizeDecay * p.tkSize);
          const g = elFilterG(modeHz);
          tk.modeG[j] = g;
          // Decay e^(-k·ω·t / 2) reaches −60 dB after T60 seconds.
          tk.modeK[j] = elClamp(2 * elTkT60 / (drumTau * modeHz * t60), 1e-5, 2);
          // An impulse of unit sum rings at about 2g in the band output.
          tk.modeGain[j] = modeHz < drumMaxHz ? .5 * table.gains[k] * ratioK ** (s.hardnessTilt * (p.tkHardness - .5)) / (2 * g) : 0;
        }
      }
      tk.strikeNoise = table.noise;
    }
    tk.strikeWidth = Math.max(2, Math.round((.00008 + .0016 * (1 - p.tkHardness) ** 2) * sampleRate));
    // Grit: up to +30 dB into an asymmetric saturation; an input of 0.5 keeps its peak.
    tk.grit = Math.min(1, 8 * p.tkMatGrit);
    tk.gritGain = elTkDb(30 * p.tkMatGrit);
    tk.gritNorm = .5 / elTkAsymF(.5 * tk.gritGain);
    tk.spreadG = elFilterG(elTkSpreadHz);
    tk.noiseG = elFilterG(p.tkNoiseColor);
    tk.noiseK = 2 - 1.9 * p.tkNoiseReso;
    tk.sampleHpG = p.tkSampleHp > 20.01 ? elFilterG(p.tkSampleHp) : 0;
    tk.crossG = elFilterG(elClamp(tk.base * 2.2, 70, 240));
    const pre = p.tkPreFilter;
    tk.preStrength = Math.min(1, Math.abs(pre) * 5);
    tk.preHigh = pre > 0;
    tk.preG = elFilterG(pre > 0 ? 20 * 2 ** (8.3 * pre) : 20000 * 2 ** (8 * pre));
    tk.focusG = elFilterG(p.tkFocus);
    tk.focusK = 1 / (.7 + 5.3 * p.tkFocusGain);
    tk.focusBoost = elTkDb(18 * p.tkFocusGain) - 1;
    tk.clipGain = elTkDb(24 * p.tkClip);
    // Bit crush from 16 down to 3 bits; downsampling down to 1/32 of the rate.
    tk.crush = p.tkCrush > .001 ? 2 ** (15 - 13 * p.tkCrush) : 0;
    tk.holdStep = 2 ** (-5 * p.tkDownsample);
    tk.postG = elFilterG(p.tkPostFilter);
    tk.output = elTkDb(p.tkOutput);
    // Rumble: feedback per line for the decay, then low-pass and drive.
    tk.rumbleLevel = p.tkRumble;
    if (tk.rumbleLevel > 0) {
      for (let i = 0; i < 8; i++) tk.lineGain[i] = 10 ** (-3 * tk.lineLength[i] / (p.tkRumbleDecay * sampleRate)) * Math.SQRT1_2 * .5;
      tk.rumbleG = elFilterG(p.tkRumbleTone);
      tk.rumbleHighG = elFilterG(28);
      tk.rumbleDamp = 1 - Math.exp(-drumTau * 2400 / sampleRate);
      tk.rumbleGain = elTkDb(30 * p.tkRumbleDrive);
      tk.rumbleNorm = 1 / Math.tanh(.35 * tk.rumbleGain);
    }
  },

  start() {
    const p = this.p, tk = this.tk;
    tk.phase = elFract(p.tkPhase);
    // A fixed seed repeats the designed noise exactly on every trig.
    tk.seed = p.tkNoiseSeed < .5 ? 1597334677 : (this.seed ^ 668265263) || 7;
    tk.strikeSeed = 2891336453 ^ Math.round(p.tkMaterial * 7919);
    tk.begun = true;
    tk.sampleSlow = tk.samplePairs ? 2 ** (-p.tkSampleDetune / 1200) : 1;
    // Same bound as techKickLength, with the values at the trig.
    const stretch = elTkHeadroom(p.tkDrive, p.tkTailDrive, p.tkOutput);
    let length = 0;
    if (tk.level[0] > 0) length = p.tkKickHold + p.tkKickDecay * stretch;
    if (tk.level[1] > 0) {
      const table = elTkMaterials[elClamp(Math.round(p.tkMaterial), 0, elTkMaterials.length - 1)];
      const grit = 1 + 30 * p.tkMatGrit / 60;
      for (let k = 0; k < table.t60.length; k++) length = Math.max(length, .005 + stretch * grit * table.t60[k]
        * 2 ** (elTkScale.damping * p.tkDamping + elTkScale.dampingTilt * Math.max(0, p.tkDamping) * k + elTkScale.sizeDecay * p.tkSize));
    }
    if (tk.level[3] > 0) length = Math.max(length, p.tkNoiseDelay + p.tkNoiseAttack + p.tkNoiseDecay * stretch);
    if (tk.level[2] > 0 && tk.asset) length = Math.max(length, p.tkSampleOffset + .001 + Math.min(elTkSampleMax,
      tk.asset.channels[0].length / tk.asset.rate * Math.max(0, p.tkSampleEnd - p.tkSampleStart) / drumRatio(p.tkSampleTune) / tk.sampleSlow));
    if (p.tkRumble > 0) length += elTkRumbleLength(p.tkRumbleDecay, p.tkRumbleDrive);
    tk.minEnd = length + .03;
  },

  kick(t) {
    const p = this.p, tk = this.tk;
    const sweep = p.tkPunchDepth * Math.exp(-t / p.tkPunchTime) + p.tkDropDepth * Math.exp(-t / p.tkDropTime);
    const hz = Math.min(drumMaxHz, tk.base * drumRatio(sweep));
    const step = hz * drumSeconds;
    const value = elTkWave(Math.round(p.tkWave), tk.phase, step);
    tk.phase = elFract(tk.phase + step);
    return value * elTech.kickEnvelope(p, t);
  },

  kickEnvelope(p, t) {
    return t < p.tkKickHold ? 1 : Math.exp(-elTkT60 * (t - p.tkKickHold) / p.tkKickDecay);
  },

  material(t) {
    const tk = this.tk, p = this.p;
    // Strike: a raised-cosine pulse of unit sum. Its width follows the
    // hardness, so a soft mallet excites the upper modes less.
    const width = tk.strikeWidth;
    let noise = 0;
    if (t < .02 && tk.strikeNoise > 0) {
      tk.strikeSeed = drumRandom(tk.strikeSeed);
      noise = drumWhite(tk.strikeSeed) * tk.strikeNoise * (.2 + .8 * p.tkHardness) * .06 * Math.exp(-t / .0025);
    }
    const strike = (n) => n >= 0 && n < width ? (1 - Math.cos(drumTau * n / width)) / width : 0;
    const bank = (v, x) => {
      let sum = 0;
      for (let k = 0; k < tk.modeCount; k++) {
        const j = v * elTkModes + k;
        elTkSvf(tk.modes, 2 * j, x, tk.modeG[j], tk.modeK[j]);
        sum += elTkOut[0] * tk.modeGain[j];
      }
      return sum;
    };
    let mid = bank(0, strike(tk.n) + noise), side = 0;
    const voices = 2 * tk.matPairs;
    if (voices) {
      // Further voices, detuned, a fraction of a millisecond late and spread
      // in stereo; their bass is cut so the low end stays on the center voice.
      let sumMid = 0, sumSide = 0;
      for (let v = 1; v <= voices; v++) {
        const [, pan, delay] = elTkVoice(v, tk.matPairs);
        const value = bank(v, strike(tk.n - Math.round(delay * sampleRate)) + noise);
        sumMid += value;
        sumSide += pan * value;
      }
      const weight = .75 / Math.sqrt(voices);
      mid += weight * elTkHigh(tk.filters, 12, sumMid, tk.spreadG);
      side = weight * p.tkMatWidth * elTkHigh(tk.filters, 14, sumSide, tk.spreadG);
    }
    // Grit saturates both channels, so the spread voices distort alike.
    if (tk.grit > 0) {
      const left = tk.gritGain * (mid + side), right = tk.gritGain * (mid - side);
      const l = elTkAsym(left, tk.gritL) * tk.gritNorm, r = elTkAsym(right, tk.gritR) * tk.gritNorm;
      tk.gritL = left;
      tk.gritR = right;
      mid += tk.grit * (.5 * (l + r) - mid);
      side += tk.grit * (.5 * (l - r) - side);
    }
    tk.matSide = side;
    return mid;
  },

  sampleLayer(t) {
    const p = this.p, tk = this.tk, asset = tk.asset;
    tk.sampleSide = 0;
    if (!asset || tk.sampleDone || t < p.tkSampleOffset) return 0;
    const last = asset.channels[0].length - 1;
    const start = Math.min(last - 2, Math.floor(p.tkSampleStart * last));
    const end = Math.max(start + 2, Math.min(last, p.tkSampleEnd * last));
    const span = end - start;
    tk.sampleOn = true;
    const base = drumRatio(p.tkSampleTune) * asset.rate * drumSeconds;
    const voices = 2 * tk.samplePairs;
    let center = 0, sumMid = 0, sumSide = 0, alive = false;
    for (let v = 0; v <= voices; v++) {
      const [detune, pan, delay] = v ? elTkVoice(v, tk.samplePairs) : [0, 0, 0];
      const age = tk.sampleAge - delay;
      if (age < 0) { alive = true; continue; }
      const position = tk.samplePos[v];
      if (position >= span) continue;
      alive = true;
      const advance = v ? base * 2 ** (detune * p.tkSampleDetune / 1200) : base;
      // Reverse plays the region from its end back to its start.
      const index = tk.sampleReverse ? end - position : start + position;
      let value = elTwinRead(asset.channels[0], index, advance, start, end);
      if (asset.channels[1]) value = .5 * (value + elTwinRead(asset.channels[1], index, advance, start, end));
      const fadeIn = p.tkSampleFadeIn > drumSeconds ? drumSmooth(Math.min(1, age / p.tkSampleFadeIn)) : 1;
      const remaining = (span - position) / advance * drumSeconds;
      value *= fadeIn * drumSmooth(Math.min(1, remaining / Math.max(.0005, p.tkSampleFadeOut)));
      tk.samplePos[v] = position + advance;
      if (v) { sumMid += value; sumSide += pan * value; } else center = value;
    }
    tk.sampleAge += drumSeconds;
    if (!alive || tk.sampleAge >= elTkSampleMax) tk.sampleDone = true;
    let mid = center, side = 0;
    if (voices) {
      const weight = .75 / Math.sqrt(voices);
      mid += weight * elTkHigh(tk.filters, 16, sumMid, tk.spreadG);
      side = weight * p.tkSampleWidth * elTkHigh(tk.filters, 18, sumSide, tk.spreadG);
    }
    if (tk.sampleHpG > 0) {
      mid = elTkHigh(tk.filters, 2, mid, tk.sampleHpG);
      if (voices) side = elTkHigh(tk.filters, 20, side, tk.sampleHpG);
    }
    const sign = p.tkSamplePolarity >= .5 ? -1 : 1;
    tk.sampleSide = sign * side;
    return sign * mid;
  },

  noise(t) {
    const p = this.p, tk = this.tk;
    tk.seed = drumRandom(tk.seed);
    const white = drumWhite(tk.seed);
    // The filter runs from the trig on, so its resonance has settled when the noise opens.
    elTkSvf(tk.filters, 0, white, tk.noiseG, tk.noiseK);
    const age = t - p.tkNoiseDelay;
    if (age < 0) return 0;
    const env = age < p.tkNoiseAttack ? drumSmooth(age / p.tkNoiseAttack)
      : Math.exp(-elTkT60 * (age - p.tkNoiseAttack) / p.tkNoiseDecay);
    const mode = Math.round(p.tkNoiseFilter);
    const band = elTkOut[0], low = elTkOut[1];
    const colored = mode === 0 ? low : mode === 1 ? 1.5 * tk.noiseK * band : white - tk.noiseK * band - low;
    return colored * env;
  },

  // First drive stage, one antialiased shaper per drive type, with a gain
  // trim that keeps the types at a similar loudness.
  drive(x, amount) {
    const tk = this.tk, type = Math.round(this.p.tkDriveType);
    let driven, y;
    if (type === 2) {
      // Fold: up to about four folds of a full-scale input.
      driven = (1.2 + 10 * amount) * x;
      y = elTkFold(driven, tk.drive1) * .8;
    } else if (type === 3) {
      // Gabber: a hard clip with up to +48 dB, close to a square wave.
      driven = elTkDb(6 + 42 * amount) * x;
      y = elTkClip(driven, tk.drive1) * (.72 - .22 * amount);
    } else {
      driven = elTkDb(42 * amount) * x;
      y = type === 1 ? elTkAsym(driven, tk.drive1) * (.95 - .3 * amount) : elTkTanh(driven, tk.drive1) * (1 - .3 * amount);
    }
    tk.drive1 = driven;
    return y;
  },

  rumble(x, t) {
    const tk = this.tk, p = this.p, buffer = tk.rumble;
    tk.rumbleOn = true;
    // Two series all-pass diffusers smear the hit into a dense cloud.
    let offset = 0;
    for (let i = 0; i < 2; i++) {
      const length = tk.diffuseLength[i], at = offset + tk.diffusePos[i];
      const delayed = buffer[at];
      const input = x + .6 * delayed;
      buffer[at] = input;
      x = delayed - .6 * input;
      tk.diffusePos[i] = (tk.diffusePos[i] + 1) % length;
      offset += length;
    }
    // Eight delay lines, mixed by an orthogonal (Hadamard) matrix and
    // darkened in the loop.
    const v = tk.rumbleX;
    let out = 0;
    for (let i = 0, base = offset; i < 8; i++) {
      const value = buffer[base + tk.linePos[i]];
      out += i & 1 ? -value : value;
      tk.lineLow[i] += tk.rumbleDamp * (value - tk.lineLow[i]);
      v[i] = tk.lineLow[i] * tk.lineGain[i];
      base += tk.lineLength[i];
    }
    for (let size = 1; size < 8; size *= 2)
      for (let i = 0; i < 8; i += 2 * size)
        for (let j = i; j < i + size; j++) {
          const a = v[j], b = v[j + size];
          v[j] = a + b;
          v[j + size] = a - b;
        }
    for (let i = 0, base = offset; i < 8; i++) {
      buffer[base + tk.linePos[i]] = v[i] + (i & 2 ? -x : x);
      tk.linePos[i] = (tk.linePos[i] + 1) % tk.lineLength[i];
      base += tk.lineLength[i];
    }
    // Low-pass (4 poles) and a rumble filter against sub-bass drift, then drive.
    elTkSvf(tk.filters, 22, .35 * out, tk.rumbleG, 1.2);
    elTkSvf(tk.filters, 24, elTkOut[1], tk.rumbleG, 1.4142);
    const dark = elTkHigh(tk.filters, 26, elTkOut[1], tk.rumbleHighG);
    const driven = Math.tanh(tk.rumbleGain * dark) * tk.rumbleNorm * .35;
    // Ducking: the rumble rises as the kick layer decays.
    const duck = 1 - p.tkRumbleDuck * elTech.kickEnvelope(p, t);
    return driven * duck * tk.rumbleLevel;
  },

  sample(t) {
    const p = this.p, tk = this.tk, level = tk.level, send = tk.send;
    // The wrapper calls these with the voice as this, so the layers are
    // reached through elTech rather than as methods of the voice.
    const kick = level[0] > 0 ? elTech.kick.call(this, t) * level[0] : 0;
    const material = level[1] > 0 ? elTech.material.call(this, t) * level[1] : 0;
    const sampled = level[2] > 0 ? elTech.sampleLayer.call(this, t) * level[2] : 0;
    const noise = level[3] > 0 ? elTech.noise.call(this, t) * level[3] : 0;
    const side = (level[1] > 0 ? tk.matSide * level[1] : 0) + (level[2] > 0 ? tk.sampleSide * level[2] : 0);
    tk.n++;
    let clean = kick * (1 - send[0]) + material * (1 - send[1]) + sampled * (1 - send[2]) + noise * (1 - send[3]);
    // Sub protect: the kick's low band bypasses the drive. Crossover by
    // subtraction, so both bands add up exactly to the kick again.
    const kickDrive = kick * send[0];
    elTkSvf(tk.filters, 4, kickDrive, tk.crossG, 1.4142);
    const sub = elTkOut[1] * p.tkSubProtect;
    clean += sub;
    let x = kickDrive - sub + material * send[1] + sampled * send[2] + noise * send[3];
    // Pre-filter: what excites the drive (negative: low-pass, positive: high-pass).
    if (tk.preStrength > 0) {
      elTkSvf(tk.filters, 6, x, tk.preG, 1.4142);
      const filtered = tk.preHigh ? x - 1.4142 * elTkOut[0] - elTkOut[1] : elTkOut[1];
      x += (filtered - x) * tk.preStrength;
    }
    // Drive: the attack drive moves to the tail drive after the onset time.
    const amount = p.tkDrive + (p.tkTailDrive - p.tkDrive) * (1 - Math.exp(-t / p.tkTailTime));
    let y = elTech.drive.call(this, x, amount);
    // Resonant focus EQ between the stages: a peak of up to +18 dB.
    elTkSvf(tk.filters, 8, y, tk.focusG, tk.focusK);
    y += tk.focusBoost * tk.focusK * elTkOut[0];
    // Second clip.
    const clipped = tk.clipGain * y;
    y = elTkClip(clipped, tk.drive2) * (1 - .45 * p.tkClip);
    tk.drive2 = clipped;
    // Dirt: sample-and-hold downsampling, then a mid-tread quantizer (silence stays silent).
    if (tk.holdStep < .999) {
      tk.holdPhase += tk.holdStep;
      if (tk.holdPhase >= 1) { tk.holdPhase -= 1; tk.held = y; }
      y = tk.held;
    }
    if (tk.crush) y = Math.round(y * tk.crush) / tk.crush;
    // The post-filter rounds off the spectrum.
    elTkSvf(tk.filters, 10, y, tk.postG, 1.4142);
    y = elTkOut[1] * tk.output;
    // The antialiased stages delay the drive path by one sample in total;
    // the clean path and the side signal are delayed by as much.
    // The trim matches the output level of the LKTRN kicks.
    let out = (tk.cleanDelay + y) * .8;
    tk.cleanDelay = clean;
    if (tk.rumbleLevel > 0 || tk.rumbleOn) out += elTech.rumble.call(this, out, t);
    this.side = tk.sideDelay * .8;
    tk.sideDelay = side;
    if (!Number.isFinite(out) || !Number.isFinite(this.side)) {
      tk.modes.fill(0); tk.filters.fill(0); tk.rumble.fill(0); tk.lineLow.fill(0);
      tk.drive1 = tk.drive2 = tk.cleanDelay = tk.sideDelay = tk.held = tk.gritL = tk.gritR = 0;
      this.side = 0;
      return 0;
    }
    tk.quiet = Math.abs(out) + Math.abs(this.side) < 1e-5 ? tk.quiet + 1 : 0;
    return out;
  },

  done(t) {
    const tk = this.tk;
    return t >= 12 || t >= tk.minEnd && tk.quiet >= 2048;
  },
};
`;
