import {
  TECH_HAMMERS, TECH_HAMMER_MODES, TECH_MATERIALS, TECH_MATERIAL_REFERENCE_HZ, TECH_MATERIAL_SCALING, TECH_MAX_MODES,
  TECH_ROOM_SECONDS, TECH_SAMPLE_MAX_SECONDS, TECH_UNISON, techDriveHeadroom, techRumbleLength,
} from "./tech-kick";
import { techContactTime } from "./tech-kick-materials";

/* Tech Kick voice DSP, loaded into the Elektron worklet after the utility
   DSP (it shares the sample cache elTwinCache). All four layers start on the
   same audio frame. Every filter is a trapezoidal state-variable filter, so
   modulated coefficients (size, damping, colors) stay click-free.

   Signal flow: the layers' mid signals split into a clean path and the
   drive chain (pre-filter → drive → focus EQ → second clip → bit crush and
   downsampling → post-filter). The finished mono kick feeds the rumble
   (diffusers → eight-line feedback delay network → low-pass → drive → duck).
   Only the unison voices of material and sample add a side signal; it stays
   clean and is high-passed, so bass and drive remain mono.

   The audio thread is shared by every voice of the project: the per-sample
   code allocates nothing, and the large delay buffers (rumble, room) come
   from a pool and only when they are used. */
export const techKickDsp = `
const elTkMaterials = ${JSON.stringify(TECH_MATERIALS)};
const elTkHammers = ${JSON.stringify(TECH_HAMMERS)};
const elTkScale = ${JSON.stringify(TECH_MATERIAL_SCALING)};
const elTkModes = ${TECH_MAX_MODES};
const elTkHammerModes = ${TECH_HAMMER_MODES};
// Unison voices of the material ring with their lowest modes of the object only.
const elTkSpreadModes = 8;
const elTkExtraBase = elTkModes + elTkHammerModes;
const elTkBankSize = elTkExtraBase + 4 * elTkSpreadModes;
const elTkReference = ${TECH_MATERIAL_REFERENCE_HZ};
const elTkUnison = ${JSON.stringify(TECH_UNISON)};
const elTkSampleMax = ${TECH_SAMPLE_MAX_SECONDS};
const elTkRoomSeconds = ${TECH_ROOM_SECONDS};
const elTkHeadroom = ${techDriveHeadroom.toString()};
const elTkContact = ${techContactTime.toString()};
const elTkRumbleLength = ${techRumbleLength.toString()};
const elTkT60 = 6.907755;
const elTkLayerKeys = ["tkKick", "tkMat", "tkSample", "tkNoise"].map((key) => [key + "Level", key + "Mute", key + "Send"]);
// Controls that lay out the material's modes anew when they change.
const elTkMatKeys = ["tkMaterial", "tkSize", "tkDamping", "tkHardness", "tkMatDetune", "tkMatPosition", "tkMatGrit", "tkMatRoom"];
// Unison voices are cut below this frequency: the bass stays on the center voice.
const elTkSpreadHz = 150;
// Pitch fall of a loud membrane or sheet: time constant in seconds.
const elTkGlideTime = .06;
// Rumble: two diffusers and eight delay lines (milliseconds).
const elTkDiffuse = [3.1, 7.3];
const elTkLines = [23.1, 27.7, 31.3, 36.9, 41.3, 45.7, 49.9, 55.3];
// Material room: early reflections (milliseconds, level).
const elTkRoomTaps = [[3.7, .5], [6.1, .4], [9.8, .33], [14.2, .25], [19.9, .18], [27.3, .12], [34.1, .08]];
// Delay buffers by length, reused between voices.
const elTkPool = new Map();
const elTkAcquire = (length) => {
  const free = elTkPool.get(length);
  const buffer = free && free.length ? free.pop() : new Float32Array(length);
  buffer.fill(0);
  return buffer;
};
const elTkRelease = (buffer) => {
  if (!buffer) return;
  const free = elTkPool.get(buffer.length) ?? [];
  if (free.length < 8) free.push(buffer);
  elTkPool.set(buffer.length, free);
};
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
// F(x) is the F(previous) of the next sample: a stage hands it back as known
// (NaN: not computed) and takes the new one from elTkKnown afterwards.
let elTkKnown = NaN;
const elTkAdaa = (f, F, x, previous, known) => {
  const d = x - previous;
  if (Math.abs(d) < 1e-5) { elTkKnown = NaN; return f(.5 * (x + previous)); }
  const before = known === known ? known : F(previous), now = F(x);
  elTkKnown = now;
  return (now - before) / d;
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
const elTkTanh = (x, previous, known) => elTkAdaa(Math.tanh, elTkLogCosh, x, previous, known);
const elTkAsym = (x, previous, known) => elTkAdaa(elTkAsymF, elTkAsymI, x, previous, known);
const elTkClip = (x, previous, known) => elTkAdaa(elTkClipF, elTkClipI, x, previous, known);
const elTkFold = (x, previous, known) => elTkAdaa(elTkFoldF, elTkFoldI, x, previous, known);
// Runs modes from … end of a bank with the input x and adds their band outputs to sum.
const elTkRing = (modes, k, end, x, G, D, gain, sum) => {
  for (; k < end; k++) {
    const i = 2 * k, g = G[k], ic1 = modes[i], ic2 = modes[i + 1];
    const v1 = (ic1 + g * (x - ic2)) / D[k], v2 = ic2 + g * v1;
    modes[i] = 2 * v1 - ic1;
    modes[i + 1] = 2 * v2 - ic2;
    sum += v1 * gain[k];
  }
  return sum;
};
// A layer whose envelope has fallen below −240 dB is over.
const elTkSilent = 1e-12;
const elTkWave = (type, phase, step) => {
  const s = Math.sin(drumTau * phase);
  if (type === 0) return s;
  if (type === 1) return (s + .2 * s * s * Math.cos(drumTau * phase) + .19 * (2 * s * s - 1)) * .88;
  return phaseEngineWave(1, phase, step);
};
const elTkDb = (db) => 10 ** (db / 20);
const elTkPairs = (value) => elClamp(Math.round(value), 0, 3);
// Detune share, stereo position and time offset of unison voice v (1 …).
const elTkShare = (v, pairs) => Math.sign(elTkUnison[v - 1][0]) * Math.ceil(v / 2) / pairs;
const elTkPan = (v, pairs) => Math.sign(elTkUnison[v - 1][1]) * Math.ceil(v / 2) / pairs;
// Level of a mode struck at position (0–1) by its order: mode shapes as on a string.
const elTkWeight = (order, position) => order === 0 ? 1 : .2 + .8 * Math.abs(Math.sin(Math.PI * order * (.08 + .84 * position)));

const elTech = {
  prepare() {
    const input = this.o.twin?.[0];
    if (input?.channels) elTwinCache.set(input.key, { channels: input.channels, rate: input.rate });
    const asset = input ? elTwinCache.get(input.key) : undefined;
    const lineLength = Int32Array.from(elTkLines, (ms) => Math.max(8, Math.round(ms * .001 * sampleRate)));
    const diffuseLength = Int32Array.from(elTkDiffuse, (ms) => Math.max(4, Math.round(ms * .001 * sampleRate)));
    let rumbleLength = 0;
    for (const length of lineLength) rumbleLength += length;
    for (const length of diffuseLength) rumbleLength += length;
    // Every field exists from the start: the shape of the object stays
    // fixed, so the engine stores the numbers in place instead of
    // allocating a new one on every write.
    this.tk = {
      asset: asset && asset.channels[0].length >= 3 ? asset : null,
      velocity: elClamp(this.o.velocity ?? 1, .05, 1),
      // Resonators: the object's modes, the hammer's ring and up to four
      // unison voices; two state values each.
      modes: new Float64Array(2 * elTkBankSize), modeHz: new Float64Array(elTkBankSize), modeT60: new Float64Array(elTkBankSize),
      modeAmp: new Float64Array(elTkBankSize), modeG: new Float64Array(elTkBankSize), modeD: new Float64Array(elTkBankSize),
      modeGain: new Float64Array(elTkBankSize), modeCount: 0, hammerCount: 0, extraCount: 0, bloomFrom: 0,
      matKey: new Float64Array(9).fill(NaN), bend: 1.5, glide: .5, bloom: .5, hammer: elTkHammers[1],
      contactLength: 2, contactCoef: .5, contactLow: .5, noiseAmp: .5, noiseTau: .5, crack: .5,
      grit: .5, gritGain: .5, gritNorm: .5, gritL: .5, gritR: .5,
      extraDelay: new Int32Array(5), extraPan: new Float64Array(5),
      // 0 noise, 2 sample high-pass, 4 sub crossover, 6 pre-filter, 8 focus, 10 post-filter,
      // 12/14 material spread (mid, side), 16/18 sample spread (mid, side), 20 sample high-pass (side),
      // 22/24 rumble low-pass, 26 rumble high-pass
      filters: new Float64Array(28),
      level: new Float64Array(4), send: new Float64Array(4),
      n: 0, phase: .5, seed: 1, strikeSeed: 1, base: 50.5, begun: false,
      matPairs: 0, matSide: .5,
      room: null, roomPos: 0, roomLow: .5, roomLevel: .5, roomTaps: Int32Array.from(elTkRoomTaps, ([ms]) => Math.round(ms * .001 * sampleRate)),
      roomLength: Math.ceil(elTkRoomSeconds * sampleRate) + 2,
      samplePairs: 0, sampleSide: .5, sampleDone: false, sampleAge: .5, sampleSlow: .5, samplePos: new Float64Array(7),
      sampleRatio: new Float64Array(7), samplePan: new Float64Array(7), sampleDelay: new Float64Array(7), sampleReverse: false,
      spreadG: .5, noiseG: .5, noiseK: .5, sampleHpG: .5, crossG: .5, preStrength: .5, preHigh: false, preG: .5,
      focusG: .5, focusK: .5, focusBoost: .5, clipGain: .5, crush: .5, holdStep: .5, postG: .5, output: .5,
      drive1: .5, drive2: .5, driveF: .5, clipF: .5, gritLF: .5, gritRF: .5, driveType: -1, amount: .5, driveGain: .5, held: .5, holdPhase: 1.5, cleanDelay: .5, sideDelay: .5, minEnd: .5, quiet: 0,
      rumble: null, rumbleLength, lineLength, diffuseLength, linePos: new Int32Array(8), diffusePos: new Int32Array(2),
      lineLow: new Float64Array(8), lineGain: new Float64Array(8), rumbleX: new Float64Array(8), rumbleLevel: .5,
      rumbleG: .5, rumbleHighG: .5, rumbleDamp: .5, rumbleGain: .5, rumbleNorm: .5,
    };
    // The fields above start as fractions so they hold doubles from the
    // start; the running state begins at rest.
    const tk = this.tk;
    tk.phase = tk.contactLow = tk.gritL = tk.gritR = tk.matSide = tk.roomLow = tk.sampleSide = tk.sampleAge = 0;
    tk.drive1 = tk.drive2 = tk.held = tk.cleanDelay = tk.sideDelay = tk.minEnd = tk.rumbleLevel = tk.roomLevel = tk.grit = tk.bloom = tk.glide = 0;
    tk.driveF = tk.clipF = tk.gritLF = tk.gritRF = tk.amount = NaN;
    tk.holdPhase = 1;
    tk.bend = 1;
  },

  update(t) {
    const p = this.p, tk = this.tk;
    if (!this.changed) {
      // The same controls give the same coefficients. Only the pitch fall of
      // the material moves on.
      if (tk.modeCount && tk.bend !== 1) elTech.materialUpdate.call(this, t);
      return;
    }
    const ratio = drumRatio(p.tkTune);
    tk.base = elClamp(p.tkPitchMode >= .5 ? p.tkFreq * ratio : p.tkFreq * this.hz / 130.8128 * ratio, 8, drumMaxHz);
    const solo = Math.round(p.tkSolo);
    for (let i = 0; i < 4; i++) {
      const keys = elTkLayerKeys[i];
      tk.level[i] = Math.round(p[keys[1]]) === 0 && (solo === 0 || solo === i + 1) ? p[keys[0]] : 0;
      tk.send[i] = p[keys[2]];
    }
    // Unison, hammer and playback direction are read once, before the first
    // sample, and hold for the whole hit.
    if (!tk.begun) {
      tk.matPairs = Math.min(2, elTkPairs(p.tkMatVoices));
      tk.samplePairs = elTkPairs(p.tkSampleVoices);
      tk.sampleReverse = p.tkSampleReverse >= .5;
      tk.hammer = elTkHammers[elClamp(Math.round(p.tkMatHammer), 0, elTkHammers.length - 1)];
      for (let v = 1; v <= 2 * tk.matPairs; v++) {
        tk.extraDelay[v] = Math.round(elTkUnison[v - 1][2] * sampleRate);
        tk.extraPan[v] = elTkPan(v, tk.matPairs);
      }
      for (let v = 1; v <= 2 * tk.samplePairs; v++) {
        tk.samplePan[v] = elTkPan(v, tk.samplePairs);
        tk.sampleDelay[v] = elTkUnison[v - 1][2];
      }
    }
    for (let v = 1; v <= 2 * tk.samplePairs; v++) tk.sampleRatio[v] = 2 ** (elTkShare(v, tk.samplePairs) * p.tkSampleDetune / 1200);
    tk.sampleRatio[0] = 1;
    if (tk.level[1] > 0 || tk.modeCount) elTech.materialUpdate.call(this, t);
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
      if (!tk.rumble) tk.rumble = elTkAcquire(tk.rumbleLength);
      for (let i = 0; i < 8; i++) tk.lineGain[i] = 10 ** (-3 * tk.lineLength[i] / (p.tkRumbleDecay * sampleRate)) * Math.SQRT1_2 * .5;
      tk.rumbleG = elFilterG(p.tkRumbleTone);
      tk.rumbleHighG = elFilterG(28);
      tk.rumbleDamp = 1 - Math.exp(-drumTau * 2400 / sampleRate);
      tk.rumbleGain = elTkDb(30 * p.tkRumbleDrive);
      tk.rumbleNorm = 1 / Math.tanh(.35 * tk.rumbleGain);
    }
  },

  // Material: the modes of the object (support included), the hammer's ring
  // and the unison voices. They are laid out again only when a control that
  // moves them changes; the pitch fall of a loud membrane retunes them for
  // the first few hundred milliseconds.
  materialUpdate(t) {
    const p = this.p, tk = this.tk, key = tk.matKey;
    const pitch = drumRatio(p.tkMatTune) * (p.tkMatTrack >= .5 ? tk.base / elTkReference : 1);
    const table = elTkMaterials[elClamp(Math.round(p.tkMaterial), 0, elTkMaterials.length - 1)];
    let changed = key[8] !== pitch;
    key[8] = pitch;
    for (let i = 0; i < 8; i++) {
      const value = p[elTkMatKeys[i]];
      if (key[i] !== value) { key[i] = value; changed = true; }
    }
    const s = elTkScale;
    if (changed) {
      const count = table.ratios.length;
      tk.modeCount = count;
      tk.bloomFrom = table.bloomFrom;
      tk.glide = table.glide;
      const size = 2 ** (s.sizePitch * p.tkSize) * pitch, decay = 2 ** (s.damping * p.tkDamping + s.sizeDecay * p.tkSize);
      for (let k = 0; k < count; k++) {
        const ratioK = table.ratios[k];
        tk.modeHz[k] = table.base * ratioK * size;
        tk.modeT60[k] = table.t60[k] * decay * ratioK ** (s.dampingTilt * Math.max(0, p.tkDamping));
        tk.modeAmp[k] = table.level * table.gains[k] * ratioK ** (s.hardnessTilt * (p.tkHardness - .5)) * elTkWeight(table.orders[k], p.tkMatPosition);
      }
      // The steel hammer's own ring follows neither size nor tune.
      const ring = tk.hammer.ring;
      tk.hammerCount = ring.length;
      for (let k = 0; k < ring.length; k++) {
        tk.modeHz[elTkModes + k] = ring[k][0];
        tk.modeT60[elTkModes + k] = ring[k][1];
        tk.modeAmp[elTkModes + k] = ring[k][2] * (.4 + .6 * p.tkHardness);
      }
      // Unison voices: the strongest object modes above the support, detuned.
      const first = table.orders[0] === 0 ? 1 : 0;
      tk.extraCount = Math.min(elTkSpreadModes, count - first);
      for (let v = 1; v <= 2 * tk.matPairs; v++) {
        const detune = 2 ** (elTkShare(v, tk.matPairs) * p.tkMatDetune / 1200);
        for (let k = 0; k < tk.extraCount; k++) {
          const j = elTkExtraBase + (v - 1) * elTkSpreadModes + k;
          tk.modeHz[j] = tk.modeHz[first + k] * detune;
          tk.modeT60[j] = tk.modeT60[first + k];
          tk.modeAmp[j] = tk.modeAmp[first + k];
        }
      }
      // Contact: the hammer's contact time shortens with hardness and, as
      // in Hertz's law, slightly with the velocity of the hit.
      const contact = elTkContact(p.tkHardness) * tk.hammer.contact * tk.velocity ** -.2;
      tk.contactLength = Math.max(2, Math.round(contact * sampleRate));
      tk.noiseAmp = table.noise * tk.hammer.noise * (.2 + .8 * p.tkHardness) * .12 * table.level;
      // The contact itself is heard too: a short crack of noise.
      tk.crack = table.noise * tk.hammer.noise * (.3 + .7 * p.tkHardness) * .25;
      tk.noiseTau = Math.max(.0015, 2.5 * contact);
      tk.contactCoef = 1 - Math.exp(-drumTau * (1500 + 12000 * p.tkHardness) / sampleRate);
      tk.bloom = table.bloom * .0004;
      tk.grit = Math.min(1, 8 * p.tkMatGrit);
      tk.gritGain = elTkDb(30 * p.tkMatGrit);
      tk.gritNorm = .5 / elTkAsymF(.5 * tk.gritGain);
      tk.roomLevel = p.tkMatRoom;
      if (tk.roomLevel > 0 && !tk.room) tk.room = elTkAcquire(tk.roomLength);
    }
    // Pitch fall while loud: louder hits fall further.
    const bend = tk.glide > 0 && t < 8 * elTkGlideTime ? 1 + tk.glide * tk.velocity * Math.exp(-t / elTkGlideTime) : 1;
    if (!changed && bend === tk.bend) return;
    tk.bend = bend;
    const total = elTkExtraBase + 2 * tk.matPairs * elTkSpreadModes;
    for (let j = 0; j < total; j++) {
      if (j >= tk.modeCount && j < elTkModes || j >= elTkModes + tk.hammerCount && j < elTkExtraBase
        || j >= elTkExtraBase && (j - elTkExtraBase) % elTkSpreadModes >= tk.extraCount) { tk.modeGain[j] = 0; continue; }
      const hz = tk.modeHz[j] * (j < elTkModes || j >= elTkExtraBase ? bend : 1);
      const g = elFilterG(hz);
      tk.modeG[j] = g;
      // Decay e^(-k·ω·t / 2) reaches −60 dB after T60 seconds.
      // Kept as the divisor of the filter's solution.
      tk.modeD[j] = 1 + g * (g + elClamp(2 * elTkT60 / (drumTau * hz * tk.modeT60[j]), 1e-5, 2));
      // An impulse of unit sum rings at about 2g in the band output.
      tk.modeGain[j] = hz < drumMaxHz ? 1.6 * tk.modeAmp[j] / (2 * g) : 0;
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
      const grit = 1 + 30 * p.tkMatGrit / 60, room = p.tkMatRoom > 0 ? elTkRoomSeconds : 0;
      for (let k = 0; k < tk.modeCount; k++) length = Math.max(length, .005 + room + stretch * grit * tk.modeT60[k]);
    }
    if (tk.level[3] > 0) length = Math.max(length, p.tkNoiseDelay + p.tkNoiseAttack + p.tkNoiseDecay * stretch);
    if (tk.level[2] > 0 && tk.asset) length = Math.max(length, p.tkSampleOffset + .001 + Math.min(elTkSampleMax,
      tk.asset.channels[0].length / tk.asset.rate * Math.max(0, p.tkSampleEnd - p.tkSampleStart) / drumRatio(p.tkSampleTune) / tk.sampleSlow));
    if (p.tkRumble > 0) length += elTkRumbleLength(p.tkRumbleDecay, p.tkRumbleDrive);
    tk.minEnd = length + .03;
  },

  kick(t) {
    const p = this.p, tk = this.tk, envelope = elTech.kickEnvelope(p, t);
    if (envelope < elTkSilent) return 0;
    const sweep = p.tkPunchDepth * Math.exp(-t / p.tkPunchTime) + p.tkDropDepth * Math.exp(-t / p.tkDropTime);
    const hz = Math.min(drumMaxHz, tk.base * drumRatio(sweep));
    const step = hz * drumSeconds;
    const value = elTkWave(Math.round(p.tkWave), tk.phase, step);
    tk.phase = elFract(tk.phase + step);
    return value * envelope;
  },

  kickEnvelope(p, t) {
    return t < p.tkKickHold ? 1 : Math.exp(-elTkT60 * (t - p.tkKickHold) / p.tkKickDecay);
  },

  material(t) {
    const tk = this.tk, p = this.p, modes = tk.modes, G = tk.modeG, D = tk.modeD, gain = tk.modeGain;
    // Contact force: a raised-cosine pulse of unit sum over the contact
    // time, plus the noise of the contact, low-passed by the hardness.
    const n = tk.n, length = tk.contactLength;
    let force = n < length ? (1 - Math.cos(drumTau * n / length)) / length : 0;
    if (t < 10 * tk.noiseTau) {
      tk.strikeSeed = drumRandom(tk.strikeSeed);
      tk.contactLow += tk.contactCoef * (drumWhite(tk.strikeSeed) * tk.noiseAmp * Math.exp(-t / tk.noiseTau) - tk.contactLow);
      force += tk.contactLow;
    }
    // Low modes, then the high ones: thin metal passes energy upwards (bloom).
    const count = tk.modeCount, from = Math.min(tk.bloomFrom, count);
    const low = elTkRing(modes, 0, from, force, G, D, gain, 0);
    const high = elTkRing(modes, from, count, force + tk.bloom * low * low, G, D, gain, 0);
    let mid = low + high + (t < 10 * tk.noiseTau ? tk.crack * tk.contactLow / Math.max(1e-9, tk.noiseAmp) : 0), side = 0;
    mid = elTkRing(modes, elTkModes, elTkModes + tk.hammerCount, force, G, D, gain, mid);
    const voices = 2 * tk.matPairs;
    if (voices) {
      // Further voices, detuned, a fraction of a millisecond late and spread
      // in stereo; their bass is cut so the low end stays on the center voice.
      let sumMid = 0, sumSide = 0;
      for (let v = 1; v <= voices; v++) {
        const m = n - tk.extraDelay[v];
        const x = (m >= 0 && m < length ? (1 - Math.cos(drumTau * m / length)) / length : 0) + (t < 10 * tk.noiseTau ? tk.contactLow : 0);
        const j = elTkExtraBase + (v - 1) * elTkSpreadModes;
        const value = elTkRing(modes, j, j + tk.extraCount, x, G, D, gain, 0);
        sumMid += value;
        sumSide += tk.extraPan[v] * value;
      }
      const weight = .75 / Math.sqrt(voices);
      mid += weight * elTkHigh(tk.filters, 12, sumMid, tk.spreadG);
      side = weight * p.tkMatWidth * elTkHigh(tk.filters, 14, sumSide, tk.spreadG);
    }
    // Room: darkened early reflections of the struck object.
    if (tk.room && tk.roomLevel > 0) {
      const room = tk.room, size = room.length, taps = tk.roomTaps;
      tk.roomLow += .35 * (mid - tk.roomLow);
      room[tk.roomPos] = tk.roomLow;
      let reflections = 0;
      for (let i = 0; i < taps.length; i++) {
        const at = tk.roomPos - taps[i];
        reflections += elTkRoomTaps[i][1] * room[at < 0 ? at + size : at];
      }
      tk.roomPos = tk.roomPos + 1 === size ? 0 : tk.roomPos + 1;
      mid += tk.roomLevel * reflections;
    }
    // Grit saturates both channels, so the spread voices distort alike.
    if (tk.grit > 0) {
      const left = tk.gritGain * (mid + side), right = tk.gritGain * (mid - side);
      // Without spread voices both channels are the same.
      const same = left === right && tk.gritL === tk.gritR;
      const l = elTkAsym(left, tk.gritL, tk.gritLF) * tk.gritNorm;
      tk.gritLF = elTkKnown;
      const r = same ? l : elTkAsym(right, tk.gritR, tk.gritRF) * tk.gritNorm;
      tk.gritRF = elTkKnown;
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
    const base = drumRatio(p.tkSampleTune) * asset.rate * drumSeconds;
    const voices = 2 * tk.samplePairs;
    let center = 0, sumMid = 0, sumSide = 0, alive = false;
    for (let v = 0; v <= voices; v++) {
      const age = tk.sampleAge - tk.sampleDelay[v];
      if (age < 0) { alive = true; continue; }
      const position = tk.samplePos[v];
      if (position >= span) continue;
      alive = true;
      const advance = base * tk.sampleRatio[v];
      // Reverse plays the region from its end back to its start.
      const index = tk.sampleReverse ? end - position : start + position;
      let value = elTwinRead(asset.channels[0], index, advance, start, end);
      if (asset.channels[1]) value = .5 * (value + elTwinRead(asset.channels[1], index, advance, start, end));
      const fadeIn = p.tkSampleFadeIn > drumSeconds ? drumSmooth(Math.min(1, age / p.tkSampleFadeIn)) : 1;
      const remaining = (span - position) / advance * drumSeconds;
      value *= fadeIn * drumSmooth(Math.min(1, remaining / Math.max(.0005, p.tkSampleFadeOut)));
      tk.samplePos[v] = position + advance;
      if (v) { sumMid += value; sumSide += tk.samplePan[v] * value; } else center = value;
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
    const white = drumWhite(tk.seed), age = t - p.tkNoiseDelay;
    const env = age < p.tkNoiseAttack ? drumSmooth(Math.max(0, age) / p.tkNoiseAttack)
      : Math.exp(-elTkT60 * (age - p.tkNoiseAttack) / p.tkNoiseDecay);
    if (env < elTkSilent && age >= p.tkNoiseAttack) return 0;
    // The filter runs from the trig on, so its resonance has settled when the noise opens.
    elTkSvf(tk.filters, 0, white, tk.noiseG, tk.noiseK);
    if (age < 0) return 0;
    const mode = Math.round(p.tkNoiseFilter);
    const band = elTkOut[0], low = elTkOut[1];
    const colored = mode === 0 ? low : mode === 1 ? 1.5 * tk.noiseK * band : white - tk.noiseK * band - low;
    return colored * env;
  },

  // First drive stage, one antialiased shaper per drive type, with a gain
  // trim that keeps the types at a similar loudness.
  drive(x, amount) {
    const tk = this.tk, type = Math.round(this.p.tkDriveType);
    if (type !== tk.driveType) { tk.driveType = type; tk.driveF = tk.amount = NaN; }
    if (amount !== tk.amount) {
      tk.amount = amount;
      tk.driveGain = type === 2 ? 1.2 + 10 * amount : elTkDb(type === 3 ? 6 + 42 * amount : 42 * amount);
    }
    const driven = tk.driveGain * x;
    let y;
    if (type === 2) {
      // Fold: up to about four folds of a full-scale input.
      y = elTkFold(driven, tk.drive1, tk.driveF) * .8;
    } else if (type === 3) {
      // Gabber: a hard clip with up to +48 dB, close to a square wave.
      y = elTkClip(driven, tk.drive1, tk.driveF) * (.72 - .22 * amount);
    } else {
      y = type === 1 ? elTkAsym(driven, tk.drive1, tk.driveF) * (.95 - .3 * amount) : elTkTanh(driven, tk.drive1, tk.driveF) * (1 - .3 * amount);
    }
    tk.driveF = elTkKnown;
    tk.drive1 = driven;
    return y;
  },

  rumble(x, t) {
    const tk = this.tk, p = this.p, buffer = tk.rumble;
    // Two series all-pass diffusers smear the hit into a dense cloud.
    let offset = 0;
    for (let i = 0; i < 2; i++) {
      const length = tk.diffuseLength[i], at = offset + tk.diffusePos[i];
      const delayed = buffer[at];
      const input = x + .6 * delayed;
      buffer[at] = input;
      x = delayed - .6 * input;
      tk.diffusePos[i] = tk.diffusePos[i] + 1 === length ? 0 : tk.diffusePos[i] + 1;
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
      tk.linePos[i] = tk.linePos[i] + 1 === tk.lineLength[i] ? 0 : tk.linePos[i] + 1;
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
    const move = p.tkTailDrive - p.tkDrive;
    const amount = move ? p.tkDrive + move * (1 - Math.exp(-t / p.tkTailTime)) : p.tkDrive;
    let y = elTech.drive.call(this, x, amount);
    // Resonant focus EQ between the stages: a peak of up to +18 dB.
    elTkSvf(tk.filters, 8, y, tk.focusG, tk.focusK);
    y += tk.focusBoost * tk.focusK * elTkOut[0];
    // Second clip.
    const clipped = tk.clipGain * y;
    y = elTkClip(clipped, tk.drive2, tk.clipF) * (1 - .45 * p.tkClip);
    tk.clipF = elTkKnown;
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
    if (tk.rumble) out += elTech.rumble.call(this, out, t);
    this.side = tk.sideDelay * .8;
    tk.sideDelay = side;
    if (!Number.isFinite(out) || !Number.isFinite(this.side)) {
      tk.modes.fill(0); tk.filters.fill(0); tk.lineLow.fill(0);
      if (tk.rumble) tk.rumble.fill(0);
      if (tk.room) tk.room.fill(0);
      tk.drive1 = tk.drive2 = tk.cleanDelay = tk.sideDelay = tk.held = tk.gritL = tk.gritR = tk.contactLow = tk.roomLow = 0;
      tk.driveF = tk.clipF = tk.gritLF = tk.gritRF = NaN;
      this.side = 0;
      return 0;
    }
    tk.quiet = Math.abs(out) + Math.abs(this.side) < 1e-5 ? tk.quiet + 1 : 0;
    return out;
  },

  done(t) {
    const tk = this.tk;
    const finished = t >= 12 || t >= tk.minEnd && tk.quiet >= 2048;
    if (finished) {
      elTech.dispose.call(this);
    }
    return finished;
  },

  // The delay buffers go back to the pool for the next hits, also when a
  // choke or the next hit ends this one early.
  dispose() {
    const tk = this.tk;
    if (!tk) return;
    elTkRelease(tk.rumble);
    elTkRelease(tk.room);
    tk.rumble = tk.room = null;
  },
};
`;
