import { TECH_MATERIALS, TECH_MATERIAL_SCALING, TECH_SAMPLE_MAX_SECONDS, techDriveHeadroom } from "./tech-kick";

/* Tech Kick voice DSP, loaded into the Elektron worklet after the utility
   DSP (it shares the sample cache elTwinCache). All four layers start on the
   same audio frame. Every filter is a trapezoidal state-variable filter, so
   modulated coefficients (size, damping, colors) stay click-free. */
export const techKickDsp = `
const elTkMaterials = ${JSON.stringify(TECH_MATERIALS)};
const elTkScale = ${JSON.stringify(TECH_MATERIAL_SCALING)};
const elTkSampleMax = ${TECH_SAMPLE_MAX_SECONDS};
const elTkHeadroom = ${techDriveHeadroom.toString()};
const elTkT60 = 6.907755;
const elTkLayers = ["tkKick", "tkMat", "tkSample", "tkNoise"];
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
// First-order antiderivative antialiasing for both clip stages
// (Parker, Zavalishin, Le Bivic 2016). Each adds half a sample of delay.
const elTkLogCosh = (x) => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };
const elTkTanh = (x, previous) => {
  const d = x - previous;
  return Math.abs(d) < 1e-5 ? Math.tanh(.5 * (x + previous)) : (elTkLogCosh(x) - elTkLogCosh(previous)) / d;
};
const elTkClipF = (x) => Math.abs(x) <= 1 ? .5 * x * x : Math.abs(x) - .5;
const elTkClip = (x, previous) => {
  const d = x - previous;
  return Math.abs(d) < 1e-5 ? elClamp(.5 * (x + previous), -1, 1) : (elTkClipF(x) - elTkClipF(previous)) / d;
};
const elTkWave = (type, phase, step) => {
  const s = Math.sin(drumTau * phase);
  if (type === 0) return s;
  if (type === 1) return (s + .2 * s * s * Math.cos(drumTau * phase) + .19 * (2 * s * s - 1)) * .88;
  return phaseEngineWave(1, phase, step);
};
const elTkDb = (db) => 10 ** (db / 20);

const elTech = {
  prepare() {
    const input = this.o.twin?.[0];
    if (input?.channels) elTwinCache.set(input.key, { channels: input.channels, rate: input.rate });
    const asset = input ? elTwinCache.get(input.key) : undefined;
    this.tk = {
      asset: asset && asset.channels[0].length >= 3 ? asset : null,
      // Resonators: six modes, two state values each, with their coefficients.
      modes: new Float64Array(12), modeG: new Float64Array(6), modeK: new Float64Array(6),
      modeGain: new Float64Array(6), modeCount: 0, modeKey: "",
      // 0 noise, 2 sample high-pass, 4 sub crossover, 6 pre-filter, 8 focus, 10 post-filter
      filters: new Float64Array(12),
      level: new Float64Array(4), send: new Float64Array(4),
      n: 0, phase: 0, seed: 1, base: 50,
      sampleOn: false, sampleDone: false, samplePos: 0, sampleAge: 0,
      drive1: 0, drive2: 0, cleanDelay: 0, minEnd: 0, quiet: 0,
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
    // Material: recompute the modes only when they change.
    const modeKey = p.tkMaterial + "," + p.tkSize + "," + p.tkDamping + "," + p.tkHardness;
    if (modeKey !== tk.modeKey) {
      tk.modeKey = modeKey;
      const table = elTkMaterials[elClamp(Math.round(p.tkMaterial), 0, elTkMaterials.length - 1)];
      const s = elTkScale;
      tk.modeCount = table.ratios.length;
      for (let k = 0; k < tk.modeCount; k++) {
        const ratioK = table.ratios[k];
        const modeHz = table.base * ratioK * 2 ** (s.sizePitch * p.tkSize);
        const t60 = table.t60[k] * 2 ** (s.damping * p.tkDamping + s.dampingTilt * Math.max(0, p.tkDamping) * k + s.sizeDecay * p.tkSize);
        const g = elFilterG(modeHz);
        tk.modeG[k] = g;
        // Decay e^(-k·ω·t / 2) reaches −60 dB after T60 seconds.
        tk.modeK[k] = elClamp(2 * elTkT60 / (drumTau * modeHz * t60), 1e-5, 2);
        // An impulse of unit sum rings at about 2g in the band output.
        tk.modeGain[k] = modeHz < drumMaxHz ? .5 * table.gains[k] * ratioK ** (s.hardnessTilt * (p.tkHardness - .5)) / (2 * g) : 0;
      }
      tk.strikeNoise = table.noise;
    }
    tk.strikeWidth = Math.max(2, Math.round((.00008 + .0016 * (1 - p.tkHardness) ** 2) * sampleRate));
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
    tk.postG = elFilterG(p.tkPostFilter);
    tk.output = elTkDb(p.tkOutput);
  },

  start() {
    const p = this.p, tk = this.tk;
    tk.phase = elFract(p.tkPhase);
    // A fixed seed repeats the designed noise exactly on every trig.
    tk.seed = p.tkNoiseSeed < .5 ? 1597334677 : (this.seed ^ 668265263) || 7;
    tk.strikeSeed = 2891336453 ^ Math.round(p.tkMaterial * 7919);
    // Same bound as techKickLength, with the values at the trig.
    const stretch = elTkHeadroom(p.tkDrive, p.tkTailDrive, p.tkOutput);
    let length = 0;
    if (tk.level[0] > 0) length = p.tkKickHold + p.tkKickDecay * stretch;
    if (tk.level[1] > 0) {
      const table = elTkMaterials[elClamp(Math.round(p.tkMaterial), 0, elTkMaterials.length - 1)];
      for (let k = 0; k < table.t60.length; k++) length = Math.max(length, .004 + stretch * table.t60[k]
        * 2 ** (elTkScale.damping * p.tkDamping + elTkScale.dampingTilt * Math.max(0, p.tkDamping) * k + elTkScale.sizeDecay * p.tkSize));
    }
    if (tk.level[3] > 0) length = Math.max(length, p.tkNoiseDelay + p.tkNoiseAttack + p.tkNoiseDecay * stretch);
    if (tk.level[2] > 0 && tk.asset) length = Math.max(length, p.tkSampleOffset + Math.min(elTkSampleMax,
      tk.asset.channels[0].length / tk.asset.rate * Math.max(0, p.tkSampleEnd - p.tkSampleStart) / drumRatio(p.tkSampleTune)));
    tk.minEnd = length + .03;
  },

  kick(t) {
    const p = this.p, tk = this.tk;
    const sweep = p.tkPunchDepth * Math.exp(-t / p.tkPunchTime) + p.tkDropDepth * Math.exp(-t / p.tkDropTime);
    const hz = Math.min(drumMaxHz, tk.base * drumRatio(sweep));
    const step = hz * drumSeconds;
    const value = elTkWave(Math.round(p.tkWave), tk.phase, step);
    tk.phase = elFract(tk.phase + step);
    const env = t < p.tkKickHold ? 1 : Math.exp(-elTkT60 * (t - p.tkKickHold) / p.tkKickDecay);
    return value * env;
  },

  material(t) {
    const tk = this.tk, p = this.p;
    // Strike: a raised-cosine pulse of unit sum. Its width follows the
    // hardness, so a soft mallet excites the upper modes less.
    let strike = 0;
    const width = tk.strikeWidth;
    if (tk.n < width) strike = (1 - Math.cos(drumTau * tk.n / width)) / width;
    if (t < .02 && tk.strikeNoise > 0) {
      tk.strikeSeed = drumRandom(tk.strikeSeed);
      strike += drumWhite(tk.strikeSeed) * tk.strikeNoise * (.2 + .8 * p.tkHardness) * .06 * Math.exp(-t / .0025);
    }
    let out = 0;
    for (let k = 0; k < tk.modeCount; k++) {
      elTkSvf(tk.modes, 2 * k, strike, tk.modeG[k], tk.modeK[k]);
      out += elTkOut[0] * tk.modeGain[k];
    }
    return out;
  },

  sampleLayer(t) {
    const p = this.p, tk = this.tk, asset = tk.asset;
    if (!asset || tk.sampleDone || t < p.tkSampleOffset) return 0;
    const last = asset.channels[0].length - 1;
    const start = Math.min(last - 2, Math.floor(p.tkSampleStart * last));
    const end = Math.max(start + 2, Math.min(last, p.tkSampleEnd * last));
    if (!tk.sampleOn) {
      tk.sampleOn = true;
      tk.samplePos = start;
    }
    const advance = drumRatio(p.tkSampleTune) * asset.rate * drumSeconds;
    const position = tk.samplePos;
    if (position >= end || tk.sampleAge >= elTkSampleMax) {
      tk.sampleDone = true;
      return 0;
    }
    let value = elTwinRead(asset.channels[0], position, advance, start, end);
    if (asset.channels[1]) value = .5 * (value + elTwinRead(asset.channels[1], position, advance, start, end));
    const fadeIn = p.tkSampleFadeIn > drumSeconds ? drumSmooth(Math.min(1, tk.sampleAge / p.tkSampleFadeIn)) : 1;
    const remaining = (end - position) / advance * drumSeconds;
    const fadeOut = drumSmooth(Math.min(1, remaining / Math.max(.0005, p.tkSampleFadeOut)));
    tk.samplePos = position + advance;
    tk.sampleAge += drumSeconds;
    value *= fadeIn * fadeOut;
    if (tk.sampleHpG > 0) {
      elTkSvf(tk.filters, 2, value, tk.sampleHpG, 1.4142);
      value = value - 1.4142 * elTkOut[0] - elTkOut[1];
    }
    return p.tkSamplePolarity >= .5 ? -value : value;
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

  sample(t) {
    const p = this.p, tk = this.tk, level = tk.level, send = tk.send;
    // The wrapper calls these with the voice as this, so the layers are
    // reached through elTech rather than as methods of the voice.
    const kick = level[0] > 0 ? elTech.kick.call(this, t) * level[0] : 0;
    const material = level[1] > 0 ? elTech.material.call(this, t) * level[1] : 0;
    const sampled = level[2] > 0 ? elTech.sampleLayer.call(this, t) * level[2] : 0;
    const noise = level[3] > 0 ? elTech.noise.call(this, t) * level[3] : 0;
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
    const driven = elTkDb(42 * amount) * x;
    let y = elTkTanh(driven, tk.drive1) * (1 - .3 * amount);
    tk.drive1 = driven;
    // Resonant focus EQ between the stages: a peak of up to +18 dB.
    elTkSvf(tk.filters, 8, y, tk.focusG, tk.focusK);
    y += tk.focusBoost * tk.focusK * elTkOut[0];
    // Second clip, then the post-filter rounds off the spectrum.
    const clipped = tk.clipGain * y;
    y = elTkClip(clipped, tk.drive2) * (1 - .45 * p.tkClip);
    tk.drive2 = clipped;
    elTkSvf(tk.filters, 10, y, tk.postG, 1.4142);
    y = elTkOut[1] * tk.output;
    // Both antialiased stages delay the drive path by one sample in total;
    // the clean path is delayed by as much, so the two stay phase-aligned.
    // The trim matches the output level of the LKTRN kicks.
    const out = (tk.cleanDelay + y) * .8;
    tk.cleanDelay = clean;
    if (!Number.isFinite(out)) {
      tk.modes.fill(0); tk.filters.fill(0); tk.drive1 = tk.drive2 = tk.cleanDelay = 0;
      return 0;
    }
    tk.quiet = Math.abs(out) < 1e-5 ? tk.quiet + 1 : 0;
    return out;
  },

  done(t) {
    const tk = this.tk;
    return t >= 12 || t >= tk.minEnd && tk.quiet >= 2048;
  },
};
`;
