import { KEYS_LOWEST_HZ, KEYS_MALLET_COUNT, KEYS_MALLET_MODES, KEYS_RATIOS } from "./keys";

/* Keys voice DSP, loaded into the Elektron worklet after the Acoustic
   Instruments DSP: it reads its delay lines with the same allpass
   interpolation (elAcRead), takes them from the same pool and shapes its
   drive like the Siren & Riser.

   One voice plays one key. What a whole instrument shares (the rotary
   speaker's rotors, the tremolo of the amplifier, the scanner of a tonewheel
   organ, which keys are down for the single-trigger percussion) lives in
   one state per track in the worklet's global scope. It advances once per
   render quantum, gated on currentFrame, whichever voice comes first, and
   catches up the frames that passed while the track was silent. A voice
   finds its place in that quantum from the frame it started on.

   Organ wheels and reeds run free: their phases come from the absolute
   time, so a key struck again continues the wheel where it is, and the
   only click is the key contact's (Key click). Gains that a knob moves
   while keys are held (drawbars, tremolo) are smoothed per sample. The
   per-sample code allocates nothing; lines go back to the pool when the
   voice ends (done, the "dispose" message or the stop of the node). */
export const keysDsp = `
const elKyMallets = ${JSON.stringify(KEYS_MALLET_MODES)};
const elKyMalletCount = ${KEYS_MALLET_COUNT};
const elKyRatios = ${JSON.stringify(KEYS_RATIOS)};
const elKyLowest = ${KEYS_LOWEST_HZ};
// Output gain per model at the same playing level (measured RMS).
const elKyModelGain = [1.1, 1.7, 1, .56, .6, .7, .9, 1, 1.1, 1];
const elKyRotorLine = 1024, elKyScanLine = 512;
const elKyShared = new Map();
const elKyTrack = (track) => {
  let s = elKyShared.get(track);
  if (!s) {
    s = { frame: -1, horn: 0, drum: 0, hornHz: .8, drumHz: .67, trem: 0, tremHz: 5, scan: 0, voices: new Set() };
    elKyShared.set(track, s);
  }
  return s;
};
// Rotor speeds (Hz) for stop, slow (chorale) and fast (tremolo); the horn
// spins up in about a second, the heavier drum in about five.
const elKyRotorTarget = (speed, slow, fast) => speed <= 1 ? slow * Math.max(0, speed) : slow + (fast - slow) * Math.min(1, speed - 1);
const elKyAdvance = (s, p) => {
  if (s.frame === currentFrame) return;
  const elapsed = s.frame < 0 ? 0 : Math.max(0, currentFrame - s.frame);
  s.frame = currentFrame;
  const dt = elapsed / sampleRate;
  s.horn = (s.horn + s.hornHz * dt) % 1;
  s.drum = (s.drum + s.drumHz * dt) % 1;
  s.trem = (s.trem + s.tremHz * dt) % 1;
  s.scan = (s.scan + 6.86 * dt) % 1;
  const horn = elKyRotorTarget(p.kyRotor, .8, 6.7), drum = elKyRotorTarget(p.kyRotor, .67, 5.8);
  s.hornHz += (horn - s.hornHz) * (1 - Math.exp(-dt / (horn > s.hornHz ? .32 : .45)));
  s.drumHz += (drum - s.drumHz) * (1 - Math.exp(-dt / (drum > s.drumHz ? 1.6 : 1.9)));
  s.tremHz = p.kyTremRate;
};
// PolyBLEP step correction and a band-limited saw.
const elKyBlep = (t, dt) => {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
};
const elKySaw = (phase, dt) => 2 * phase - 1 - elKyBlep(phase, dt);
const elKyFract = (x) => x - Math.floor(x);
// Linear tap of a line, d samples back from w.
const elKyTap = (line, mask, w, d) => {
  const i = Math.floor(d), f = d - i;
  return line[(w - i) & mask] * (1 - f) + line[(w - i - 1) & mask] * f;
};
// Raised-cosine force pulse of unit area: width w seconds, started at s.
const elKyPulse = (t, s, w) => {
  if (s < 0) return 0;
  const x = (t - s) / w;
  return x < 0 || x >= 1 ? 0 : (1 - Math.cos(drumTau * x)) / (w * sampleRate);
};
// Spectrum of that pulse at f (1 at DC): what a hammer of that contact time leaves of a mode.
const elKyPulseSpectrum = (f, w) => {
  const x = f * w;
  if (x < 1e-6) return 1;
  if (Math.abs(1 - x * x) < 1e-6) return .5;
  return Math.abs(Math.sin(Math.PI * x) / (Math.PI * x) / (1 - x * x));
};
// Dispersion of a stiff string: the coefficient of a cascade of stages
// first-order allpasses with which partial K (up to 5 kHz) sits at
// n f sqrt(1 + B n²) / sqrt(1 + B), within the room the loop leaves.
const elKyDispersion = (f, B, stages, pole) => {
  if (B <= 0) return 0;
  const K = Math.min(12, Math.floor(5000 / f), Math.floor(.3 * sampleRate / f));
  if (K < 2) return 0;
  const w0 = drumTau * f / sampleRate;
  const fK = K * f * Math.sqrt((1 + B * K * K) / (1 + B)), wK = drumTau * fK / sampleRate;
  if (wK > .85 * Math.PI) return 0;
  const P = sampleRate / f;
  const target = drumTau * K / wK - P - (elAcPoleDelay(pole, wK) - elAcPoleDelay(pole, w0));
  const room = P - elAcPoleDelay(pole, w0) - 3;
  let lo = -.97, hi = 0;
  for (let it = 0; it < 24; it++) {
    const a = .5 * (lo + hi);
    const d0 = stages * elAcApDelay(a, w0);
    if (stages * elAcApDelay(a, wK) - d0 > target && d0 <= room) hi = a;
    else lo = a;
  }
  return hi;
};
// Soundboard of the acoustic piano for commuted synthesis: its response to
// a knock, noise whose highs fade first, with the board's low modes.
const elKyBoard = (() => {
  const n = Math.round(.22 * sampleRate), out = new Float32Array(n);
  const modes = [[96, .09, .5], [148, .07, .45], [212, .06, .4], [286, .05, .35], [395, .04, .3], [560, .03, .25]];
  let seed = 912367, a = 0, b = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    seed = drumRandom(seed);
    const k = 1 - Math.exp(-drumTau * (500 + 6500 * Math.exp(-t / .015)) / sampleRate);
    a += k * (drumWhite(seed) - a);
    b += k * (a - b);
    let v = 2.2 * b * Math.exp(-t / .035);
    for (const [hz, tau, gain] of modes) v += gain * Math.sin(drumTau * hz * t) * Math.exp(-t / tau) * Math.min(1, t / .0015);
    out[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < n; i++) out[i] /= peak;
  return out;
})();
const elKyStrings = 5;
// Loss filter of a string loop: the one-pole whose gain at fh, relative to
// the fundamental f0, gives the partials there the decay time t60h instead
// of the fundamental's t60. Each round trip passes the filter once, so the
// ratio per pass is small; a fixed corner would strip the highs in moments.
const elKyLossPole = (f0, fh, t60, t60h) => {
  const ratio = 10 ** (-3 / f0 * (1 / t60h - 1 / t60));
  if (ratio >= 1) return 0;
  const w0 = drumTau * f0 / sampleRate, wh = drumTau * fh / sampleRate;
  let lo = 0, hi = .995;
  for (let it = 0; it < 26; it++) {
    const p = .5 * (lo + hi);
    if (elAcPoleGain(p, wh) / elAcPoleGain(p, w0) > ratio) lo = p;
    else hi = p;
  }
  return .5 * (lo + hi);
};
// Loop delay d for elAcRead whose actual delay at w is L: the first-order
// allpass that interpolates is exact only at low frequencies, which the
// treble strings would hear as flat notes.
const elKyLength = (L, w) => {
  let d = L;
  for (let it = 0; it < 4; it++) {
    let m = Math.floor(d - .5);
    if (m < 1) m = 1;
    const f = d - m, a = (1 - f) / (1 + f);
    d += L - (m + elAcApDelay(a, w));
  }
  return Math.max(1.5, d);
};

const elKeys = {
  prepare() {
    this.ky = {
      begun: false, model: 0, variant: 0, velocity: 1, veff: 1, shared: null, entry: null, blockFrame: -1, n: 0,
      hz: 0, midi: 60, w: 0, mask: 0, released: false, quiet: 0, disposed: false, seed: 1,
      // Strings (clavinet, harpsichord, piano): up to five loops.
      lines: [null, null, null, null, null], count: 0, len: new Float64Array(elKyStrings), gain: new Float64Array(elKyStrings),
      pole: new Float64Array(elKyStrings), lp: new Float64Array(elKyStrings), ap: new Float64Array(elKyStrings),
      dispA: new Float64Array(elKyStrings), stages: new Int32Array(elKyStrings), disp: new Float64Array(elKyStrings * 16),
      weight: new Float64Array(elKyStrings), detune: new Float64Array(elKyStrings), ratio: new Float64Array(elKyStrings),
      designHz: new Float64Array(elKyStrings), damped: new Float64Array(elKyStrings), comb: new Float64Array(elKyStrings),
      damp: 1, strike: -1, width: .001, amp: 0, strike2: -1, width2: .001, amp2: 0, off: -1, offAmp: 0, board: 0, boardLp: 0, boardK: 0,
      // Oscillators (tines, reeds, wheels, pipes, modes): phases, increments, gains.
      ph: new Float64Array(12), inc: new Float64Array(12), g: new Float64Array(12), gt: new Float64Array(12),
      env: new Float64Array(12), decay: new Float64Array(12), state: new Float64Array(24), prev: new Float64Array(12),
      con: new Float64Array(12), coff: new Float64Array(12), ramp: .001, a: 0, norm: 1, offset: .45,
      perc: false, percPh: 0, percEnv: 0, percDecay: 1, leak: new Float64Array(2), leakPh: new Float64Array(2),
      click: 0, clickDecay: 1, clickBp: new Float64Array(2), thump: 0, thumpDecay: 1, thumpLp: 0, toneLp: 0, toneK: 1,
      chiff: 0, chiffBp: new Float64Array(2), chiffG: 0, wind: new Float64Array(2), windG: 0, bellow: 0,
      bodyBp: new Float64Array(4), resK: 0, boardHist: null, bi: 0, boardHp: 0, sF: 0, sD: 0, sT: -1, sM: -1, resActive: false,
      // Output: drive, tremolo, scanner, rotary.
      shapeL: 0, shapeR: 0, trem: 0, rotary: false, horn: null, drum: null, rw: 0, xo1: 0, xo2: 0, xoK: 0,
      scanner: null, scanDepth: 0, chorus: false, pan: 0, level: 1, driveGain: 1, driveTrim: 1, driveType: 0,
    };
  },

  start(first) {
    const p = this.p, ky = this.ky;
    ky.begun = true;
    ky.model = elClamp(Math.round(p.kyModel), 0, 9);
    ky.variant = ky.model === 8 ? elClamp(Math.round(p.kyMallet), 0, elKyMallets.length - 1)
      : ky.model === 9 ? elClamp(Math.round(p.kyPiano), 0, 3) : ky.model === 7 ? elClamp(Math.round(p.kyRegister), 0, 3)
      : ky.model === 2 ? elClamp(Math.round(p.kyPickups), 0, 3) : ky.model === 4 || ky.model === 5 ? elClamp(Math.round(p.kyStop), 0, 3) : 0;
    ky.velocity = elClamp(this.o.velocity ?? 1, 0, 1);
    ky.veff = 1 - p.kyVelocity * (1 - ky.velocity);
    ky.mask = elAcLineSize - 1;
    ky.seed = (this.seed ^ 2246822519) >>> 0 || 91;
    ky.hz = elClamp(this.hz, elKyLowest, .45 * sampleRate);
    ky.midi = 69 + 12 * Math.log2(ky.hz / 440);
    // The track's shared state: rotors, LFOs, held keys.
    ky.shared = elKyTrack(this.o.track ?? -1);
    ky.blockFrame = currentFrame;
    ky.n = first || 0;
    elKyAdvance(ky.shared, p);
    const now = currentTime + ky.n / sampleRate;
    ky.entry = { start: now, gate: true };
    // Percussion triggers on a key struck while no other key is held (single
    // trigger); the keys of a chord struck together all get it.
    let held = false;
    for (const entry of ky.shared.voices) if (entry.gate && entry.start < now - .02) held = true;
    ky.shared.voices.add(ky.entry);
    ky.perc = ky.model === 3 && Math.round(p.kyPerc) > 0 && !held;
    // Lines and per-model state.
    const v = ky.veff, rand = () => { ky.seed = drumRandom(ky.seed); return .5 + .5 * drumWhite(ky.seed); };
    const absolute = (currentFrame + ky.n) / sampleRate;
    switch (ky.model) {
      case 0: case 1: {
        // Struck at rest: the tine (reed) starts from the middle of its swing.
        ky.ph[0] = ky.ph[1] = 0;
        const hard = p.kyHardness;
        ky.env[0] = .35; ky.env[1] = .65;
        ky.env[2] = p.kyBell * (ky.model === 0 ? .32 : .45) * (.35 + .65 * v) * (.4 + 1.2 * hard);
        ky.a = (.12 + .88 * v ** 1.4) * (.85 + .3 * hard);
        ky.thump = p.kyNoise * .5 * (.3 + .7 * v);
        ky.offset = .45;
        ky.state[0] = 1 / (1 + ky.offset * ky.offset);
        break;
      }
      case 2: case 7: case 9: {
        const strings = ky.model === 2 ? 1 : ky.model === 7 ? (ky.variant === 1 || ky.variant === 2 ? 2 : 1)
          : 2 + (ky.midi < 34 ? 1 : ky.midi < 46 ? 2 : 3);
        ky.count = strings;
        for (let i = 0; i < strings; i++) ky.lines[i] = elAcAcquire(elAcLineSize);
        elKeys.kyStrike.call(this, rand);
        break;
      }
      case 3: case 4: case 5: case 6: {
        // Free-running wheels, ranks and reeds: phases from the absolute time.
        const click = p.kyClick;
        for (let k = 0; k < 12; k++) {
          ky.ph[k] = ky.model === 3 || ky.model === 4 ? elKyFract(ky.hz * (elKyRatios[k] ?? 1) * absolute) : rand();
          // Each contact closes (and opens) a little apart.
          ky.con[k] = rand() * (.0004 + .003 * click);
          ky.coff[k] = rand() * (.0004 + .002 * click);
          ky.detune[k % elKyStrings] = 0;
          ky.prev[k] = 0;
        }
        for (let k = 0; k < 12; k++) ky.decay[k] = (rand() * 2 - 1);
        ky.ramp = ky.model === 3 ? .00004 + .003 * (1 - click) ** 2 : ky.model === 4 ? .0001 + .002 * (1 - click) : .001;
        ky.click = ky.model === 3 ? click * .18 * (.6 + .4 * v) : 0;
        ky.clickDecay = Math.exp(-1 / (.0018 * sampleRate));
        ky.percPh = elKyFract(ky.hz * (Math.round(p.kyPerc) === 1 ? 2 : 3) * absolute);
        ky.percEnv = Math.round(p.kyPercVolume) === 1 ? .5 : 1;
        ky.percDecay = Math.exp(-6.91 / ((Math.round(p.kyPercDecay) === 1 ? 2.2 : .6) * sampleRate));
        // Crosstalk of two neighbouring wheels.
        for (let j = 0; j < 2; j++) {
          ky.leak[j] = 2 ** ((j ? 1 : -1) * (5 + Math.floor(rand() * 5)) / 12);
          ky.leakPh[j] = rand();
        }
        ky.chiff = p.kyChiff;
        break;
      }
      case 8: {
        const modes = elKyMallets[ky.variant];
        const hard = p.kyHardness, width = Math.min(.5 / ky.hz, (.0003 + .0022 * (1 - hard) ** 1.5) * (1.3 - .6 * v));
        for (let k = 0; k < elKyMalletCount; k++) {
          ky.ph[k] = 0;
          ky.env[k] = k < modes.length ? (.2 + .8 * v ** 1.2) * modes[k][2] * elKyPulseSpectrum(ky.hz * modes[k][0], width) * (k ? .5 + p.kyTone : 1) : 0;
        }
        ky.thump = p.kyNoise * (.15 + .35 * hard) * (.4 + .6 * v);
        break;
      }
    }
    // Scanner vibrato and chorus of the organs.
    const scanner = Math.round(p.kyScanner);
    if (ky.model >= 3 && ky.model <= 5 && scanner > 0) {
      ky.scanner = elAcAcquire(elKyScanLine);
      ky.scanDepth = [0, .095, .19, .3, .095, .19, .3][scanner] * .001 * sampleRate;
      ky.chorus = scanner >= 4;
    }
    // Rotary speaker.
    ky.rotary = Math.round(p.kyRotary) >= 1;
    if (ky.rotary) {
      ky.horn = elAcAcquire(elKyRotorLine);
      ky.drum = elAcAcquire(elKyRotorLine);
      ky.xoK = 1 - Math.exp(-drumTau * 800 / sampleRate);
    }
    // Pipes stand on two sides, C and C sharp apart; the other instruments
    // spread from bass (left) to treble (right), as the player hears them.
    ky.pan = ky.model === 5 ? (Math.round(ky.midi) % 2 ? .6 : -.6) : ky.model === 3 || ky.model === 4 || ky.model === 6 ? 0
      : elClamp(Math.log2(ky.hz / 261.6) / 3, -1, 1);
    elKeys.update.call(this, 0);
  },

  /** Strings: pitch, loss, dispersion and the hammer, quill or tangent. */
  kyStrike(rand) {
    const p = this.p, ky = this.ky, v = ky.veff, hard = p.kyHardness;
    const f = ky.hz;
    if (ky.model === 2) {
      ky.ratio[0] = 1; ky.weight[0] = 1;
      ky.width = (.0003 + .0012 * (1 - hard)) * (1.25 - .5 * v);
      ky.comb[0] = .1;
    } else if (ky.model === 7) {
      ky.ratio[0] = 1; ky.weight[0] = 1; ky.comb[0] = .1;
      if (ky.count > 1) {
        // 8′ + 8′: the back register a little apart and plucked further in;
        // 8′ + 4′: the octave string.
        ky.ratio[1] = ky.variant === 2 ? 2 : 2 ** (Math.max(.6, p.kyDetune * .5) / 1200);
        ky.weight[1] = ky.variant === 2 ? .7 : .9;
        ky.comb[1] = ky.variant === 2 ? .12 : .15;
      }
      ky.width = (.00015 + .0007 * (1 - hard)) * (ky.variant === 3 ? 1.6 : 1);
    } else {
      // Piano: one to three strings per key, detuned so they beat; a felt
      // hammer, harder and shorter the faster it hits. The last two loops
      // are the resonance: the strings an octave below and above, whose
      // partials the note's own excite while the dampers are off.
      const strings = ky.count - 2, type = ky.variant;
      const pattern = [0, 1, -.85];
      for (let i = 0; i < strings; i++) {
        const spread = (type === 2 ? 1 : .6 + .4 * rand()) * p.kyDetune;
        ky.ratio[i] = 2 ** ((pattern[i] * spread + (rand() - .5) * .4) / 1200);
        ky.weight[i] = 1;
        ky.comb[i] = .122 + .01 * i;
      }
      // Una corda: the hammer shifts and misses one string.
      if (strings > 1) ky.weight[strings - 1] = 1 - p.kyUnaCorda;
      ky.ratio[strings] = .5; ky.ratio[strings + 1] = 2;
      ky.weight[strings] = ky.weight[strings + 1] = 0;
      ky.comb[strings] = ky.comb[strings + 1] = 0;
      const felt = type === 3 ? 3 : 1;
      ky.width = elClamp(.0024 * (262 / f) ** .35, .0004, .004) * (1.5 - hard) * (1.35 - .7 * v) * felt * (1 + .35 * p.kyUnaCorda);
      // The felt stiffens as it is compressed: a short, hard peak rides on
      // the force pulse, the stronger the faster and harder the hammer.
      ky.width2 = ky.width * .22;
      ky.amp2 = (.2 + 1.1 * v * v) * (.3 + 1.4 * hard) * (type === 3 ? .12 : 1);
      ky.boardK = 1 - Math.exp(-drumTau * (900 + 5000 * hard * v / felt) / sampleRate);
      // The board's response enters at the strike point too: a comb, kept in
      // a short history, makes it free of DC like the hammer's.
      ky.boardHist = new Float32Array(1024);
      ky.thump = p.kyNoise * .12 * (.3 + .7 * v);
    }
    // A strike longer than half a period would cancel the note itself: the
    // treble's hammers, quills and tangents are short.
    ky.width = Math.min(ky.width, .5 / f);
    ky.width2 = Math.min(ky.width2, .25 / f);
    ky.amp = (.25 + .75 * v ** 1.3);
    // What the strike puts into the string, so that the string models sit at
    // the level of the others (measured); the mechanics keep ky.amp. Felt,
    // mute and lute stop take energy that the level makes up.
    ky.exc = ky.amp * (ky.model === 2 ? 5 * (1 + 6 * p.kyMute) * Math.min(4, (f / 262) ** .6) : ky.model === 7 ? 11 * (ky.variant === 3 ? 3 : 1)
      : 50 * [1, 1.3, 1.8, 1.6][ky.variant]);
    ky.strike = 0;
    ky.strike2 = ky.amp2 > 0 ? 0 : -1;
    ky.damp = 1;
  },

  update(t) {
    const p = this.p, ky = this.ky;
    if (!ky.begun) return;
    const f = elClamp(this.hz, elKyLowest, .45 * sampleRate);
    ky.hz = f;
    const w0 = drumTau * f / sampleRate, decay = 2 ** (3 * (p.kyDecay - .5));
    const rel = Math.max(.005, p.kyRelease);
    ky.relK = 1 - Math.exp(-3 / (rel * sampleRate));
    ky.toneK = 1 - Math.exp(-drumTau * Math.min(.45 * sampleRate, 1200 * 2 ** (3.5 * p.kyTone)) / sampleRate);
    // Harpsichord and piano: their long-ringing strings keep most of their
    // highs (the loss filter may not take more than the decay allows), so
    // Tone also closes a low-pass after them, from 2 kHz to the top.
    ky.toneK2 = 1 - Math.exp(-drumTau * Math.min(.45 * sampleRate, 2000 * 2 ** (3.3 * p.kyTone)) / sampleRate);
    ky.driveType = elClamp(Math.round(p.kyDriveType), 0, 2);
    ky.driveGain = elRsDb(24 * p.kyDrive) * (ky.driveType === 2 ? .6 : 1);
    ky.driveTrim = (ky.driveType === 1 ? .78 : .9) / (1 + .6 * p.kyDrive);
    ky.level = elRsDb(p.kyLevel) * elKyModelGain[ky.model];
    switch (ky.model) {
      case 0: case 1: {
        // Tine or reed: a long two-stage decay of the fundamental, a fast
        // bell; the pickup's nonlinearity eases towards the treble.
        const t60 = elClamp((ky.model === 0 ? 7 : 3.5) * (220 / f) ** .55, .6, 18) * decay;
        ky.decay[0] = Math.exp(-6.91 / (t60 / 6 * sampleRate));
        ky.decay[1] = Math.exp(-6.91 / (t60 * sampleRate));
        ky.decay[2] = Math.exp(-6.91 / (elClamp(.25 * (440 / f) ** .3, .05, 1) * (ky.model === 0 ? 1 : .6) * sampleRate));
        ky.inc[0] = f / sampleRate;
        ky.inc[1] = f * (ky.model === 0 ? 7.1 : 6.3) / sampleRate;
        if (ky.inc[1] > .45) ky.inc[1] = 0;
        const pickup = .4 + 1.6 * p.kyPickup, ease = Math.min(1, (ky.model === 0 ? 700 : 900) / f) ** .6;
        ky.reach = pickup * ease;
        ky.norm = ky.model === 0 ? 1 / (.594 * w0 * pickup * ease) : 1 / (pickup * ease);
        ky.thumpDecay = Math.exp(-1 / (.004 * sampleRate));
        ky.dampMul = Math.exp(-6.91 / (.12 * sampleRate));
        break;
      }
      case 2: case 7: case 9: elKeys.kyStrings.call(this, f, decay); break;
      case 3: case 4: case 5: case 6: {
        const percOn = ky.perc && Math.round(p.kyPerc) > 0;
        const volume = percOn && Math.round(p.kyPercVolume) === 0 ? .7 : 1;
        for (let k = 0; k < 9; k++) {
          const bar = p["kyDb" + (k + 1)];
          let gain = bar >= 1 ? 2 ** ((bar - 8) / 2) : Math.max(0, bar) * 2 ** -3.5;
          // Percussion takes the 1′ drawbar's contact.
          if (k === 8 && percOn && ky.model === 3) gain = 0;
          ky.gt[k] = gain * volume;
          let hz = f * elKyRatios[k];
          // Wheels and divider chains fold back at their ends.
          const top = ky.model === 3 ? 5920 : 8000;
          while (hz > top) hz *= .5;
          // (The pipe organ's 32′ ranks go down to 16 Hz.)
          while (hz < (ky.model === 5 ? 16 : 32.7)) hz *= 2;
          if (ky.model === 5) hz *= 2 ** (ky.decay[k] * p.kyDetune * .5 / 1200);
          ky.inc[k] = hz / sampleRate;
        }
        if (ky.model === 6) {
          // Free reeds: 16′, 8′ and 4′ ranks, and the musette's two 8′ reeds
          // tuned apart.
          const detune = p.kyDetune;
          ky.inc[9] = f * 2 ** (detune / 1200) / sampleRate;
          ky.inc[10] = f * 2 ** (-detune / 1200) / sampleRate;
          ky.gt[9] = ky.gt[10] = detune > .3 ? ky.gt[2] : 0;
        }
        if (ky.model === 5) {
          // Each rank its own speech (low pipes slower) and voicing filter.
          const speak = 1.5 - p.kyHardness;
          const cut = [0, 4, 12, 6][ky.variant] || 0;
          for (let k = 0; k < 9; k++) {
            const hz = ky.inc[k] * sampleRate;
            ky.state[k] = 1 - Math.exp(-1 / ((.012 + .07 * Math.sqrt(130 / hz)) * speak * sampleRate));
            ky.state[12 + k] = cut ? 1 - Math.exp(-drumTau * Math.min(.45 * sampleRate, hz * cut) / sampleRate) : 1;
          }
          ky.windG = .025 * p.kyNoise;
          ky.chiffG = .5 * p.kyChiff;
        }
        if (ky.model === 6) ky.attackK = 1 - Math.exp(-1 / ((.015 + .06 * (1 - p.kyHardness) * (200 / f) ** .3) * sampleRate));
        ky.cutG = elFilterG(Math.min(.4 * sampleRate, f * ([0, 6, 16, 8][ky.variant] || 1)));
        ky.chiffF = elFilterG(Math.min(.4 * sampleRate, 3 * f));
        ky.windF = elFilterG(Math.min(.4 * sampleRate, f));
        ky.leakG = .015 * p.kyLeak;
        ky.leakInc0 = f * ky.leak[0] / sampleRate;
        ky.leakInc1 = f * ky.leak[1] / sampleRate;
        break;
      }
      case 8: {
        const modes = elKyMallets[ky.variant];
        for (let k = 0; k < elKyMalletCount; k++) {
          if (k >= modes.length || f * modes[k][0] > .45 * sampleRate) { ky.inc[k] = 0; continue; }
          ky.inc[k] = f * modes[k][0] / sampleRate;
          const t60 = modes[k][1] * (440 / f) ** .45 * decay;
          ky.decay[k] = Math.exp(-6.91 / (Math.max(.02, t60) * sampleRate));
        }
        ky.thumpDecay = Math.exp(-1 / (.0015 * sampleRate));
        ky.dampMul = Math.exp(-6.91 / (.15 * sampleRate));
        break;
      }
    }
  },

  /** Loop lengths, losses and dispersion of the strings at the current pitch. */
  kyStrings(f, decay) {
    const p = this.p, ky = this.ky, model = ky.model, type = ky.variant;
    // Only when the pitch or a control that shapes the strings moved: the
    // filter designs are too costly for every control period.
    if (f === ky.sF && decay === ky.sD && p.kyTone === ky.sT && p.kyMute === ky.sM) return;
    ky.sF = f; ky.sD = decay; ky.sT = p.kyTone; ky.sM = p.kyMute;
    for (let i = 0; i < ky.count; i++) {
      const hz = Math.min(.4 * sampleRate, f * ky.ratio[i]);
      const w = drumTau * hz / sampleRate;
      // t60: the fundamental's decay; highs: how much faster the partials
      // around fh (3 kHz, at least the third partial) die, set by Tone.
      let t60, highs, B = 0;
      if (model === 2) {
        t60 = elClamp(4 * (220 / hz) ** .4, .4, 9) * decay * (1 - .88 * p.kyMute);
        highs = (.1 + .5 * p.kyTone) * (1 - .85 * p.kyMute);
        B = .00004 * (hz / 110);
      } else if (model === 7) {
        t60 = elClamp(6 * (220 / hz) ** .5, .8, 12) * decay * (type === 3 ? .22 : 1);
        highs = (.15 + .5 * p.kyTone) * (type === 3 ? .15 : 1);
        B = .00003 * (hz / 110);
      } else {
        const piano = type === 1 ? .65 : type === 2 ? .7 : type === 3 ? .8 : 1;
        t60 = elClamp(16 * (110 / hz) ** .62, 1.2, 26) * decay * piano;
        highs = (.08 + .35 * p.kyTone) * (type === 3 ? .5 : 1);
        const midi = 69 + 12 * Math.log2(hz / 440);
        B = 1.4e-4 * 2 ** ((midi - 21) / 12 * .75) * (type === 1 || type === 2 ? 2.2 : 1);
      }
      const fh = Math.min(.4 * sampleRate, Math.max(3000, 3 * hz));
      // The loss filter may take no more at the fundamental than its decay
      // allows (else the note dies early): its pole stays below the one whose
      // gain at the fundamental equals the loop gain.
      const target = 10 ** (-3 / (t60 * hz)), G = target * target, c = Math.cos(w);
      const limit = G < 1 ? ((1 - G * c) - Math.sqrt(Math.max(0, (1 - G * c) ** 2 - (1 - G) ** 2))) / (1 - G) : 0;
      const pole = Math.min(elKyLossPole(hz, fh, t60, Math.max(.05, t60 * highs)), .999 * limit);
      ky.pole[i] = pole;
      ky.gain[i] = Math.min(.99995, target / elAcPoleGain(pole, w));
      // Damped: the felt stops the string in a tenth of a second.
      ky.damped[i] = 10 ** (-3 / ((model === 9 ? .12 : .06) * hz)) / (10 ** (-3 / (t60 * hz)));
      if (Math.abs(hz / (ky.designHz[i] || 1) - 1) > .0006) {
        ky.designHz[i] = hz;
        ky.stages[i] = hz < 150 ? 8 : 4;
        ky.dispA[i] = elKyDispersion(hz, B, ky.stages[i], pole);
      }
      // Without dispersion the allpasses are bypassed (kyString), not unit delays.
      const dispersion = ky.dispA[i] !== 0 ? ky.stages[i] * elAcApDelay(ky.dispA[i], w) : 0;
      ky.len[i] = elKyLength(Math.max(2, sampleRate / hz - elAcPoleDelay(pole, w) - dispersion), w);
    }
    ky.dampers = model !== 9 || ky.midi <= 88;
  },

  sample(t) {
    const p = this.p, ky = this.ky;
    if (ky.blockFrame !== currentFrame) {
      ky.blockFrame = currentFrame;
      ky.n = 0;
      elKyAdvance(ky.shared, p);
    }
    const n = ky.n++;
    const gate = this.release < 0;
    if (!gate && !ky.released) {
      ky.released = true;
      ky.entry.gate = false;
      elKeys.kyRelease.call(this);
    }
    ky.seed = drumRandom(ky.seed);
    const white = drumWhite(ky.seed);
    let value;
    switch (ky.model) {
      case 0: case 1: value = elKeys.kyElectric.call(this, gate, white); break;
      case 2: value = elKeys.kyClav.call(this, t, gate, white); break;
      case 3: value = elKeys.kyWheels.call(this, t, gate, white); break;
      case 4: value = elKeys.kyTransistor.call(this, t, gate, white); break;
      case 5: value = elKeys.kyPipes.call(this, gate, white); break;
      case 6: value = elKeys.kyReeds.call(this, gate, white); break;
      case 7: value = elKeys.kyHarpsichord.call(this, t, gate, white); break;
      case 8: value = elKeys.kyMallet.call(this, gate, white); break;
      default: value = elKeys.kyPiano.call(this, t, gate, white);
    }
    if (ky.model >= 3 && ky.model <= 6) value *= ky.veff;
    if (!Number.isFinite(value)) {
      for (const line of ky.lines) line?.fill(0);
      ky.lp.fill(0); ky.ap.fill(0); ky.disp.fill(0); ky.state.fill(0); ky.prev.fill(0);
      value = 0;
    }
    ky.w = (ky.w + 1) & ky.mask;
    // Scanner vibrato / chorus (organs).
    if (ky.scanner) {
      const line = ky.scanner, mask = elKyScanLine - 1, s = ky.shared;
      line[ky.w & mask] = value;
      const lfo = Math.sin(drumTau * (s.scan + 6.86 * n / sampleRate));
      const wet = elKyTap(line, mask, ky.w & mask, 2 + ky.scanDepth * (1 + lfo));
      value = ky.chorus ? .5 * (value + wet) * 1.3 : wet;
    }
    // Drive before the speaker, as in the amplifier of the organ or piano.
    if (p.kyDrive > 0) {
      const g = ky.driveGain * value;
      value = elRsShape(ky.driveType, g, ky.shapeL) * ky.driveTrim;
      ky.shapeL = g;
    }
    // Tremolo or auto-pan: one LFO per track.
    let left = value, right = value;
    ky.trem += .002 * (p.kyTrem - ky.trem);
    if (ky.trem > .0005) {
      const s = ky.shared, lfo = Math.sin(drumTau * (s.trem + s.tremHz * n / sampleRate));
      if (Math.round(p.kyTremMode) === 1) {
        left = value * (1 - ky.trem * lfo);
        right = value * (1 + ky.trem * lfo);
      } else left = right = value * (1 - ky.trem * (.5 + .5 * lfo));
    }
    if (ky.rotary) {
      elKeys.kyRotary.call(this, .5 * (left + right), n);
      left = ky.outL;
      right = ky.outR;
    } else {
      const pan = ky.pan * p.kyWidth;
      left *= 1 - pan;
      right *= 1 + pan;
    }
    const level = ky.level;
    this.side = .5 * (left - right) * level;
    const out = .5 * (left + right) * level;
    if (!gate) {
      if (Math.abs(out) + Math.abs(this.side) < 3e-5) ky.quiet++;
      else ky.quiet = 0;
    }
    return out;
  },

  /** Key up: dampers fall, contacts open, the mechanics knock. */
  kyRelease() {
    const p = this.p, ky = this.ky;
    if (ky.model === 2) {
      // The tangent leaves the string: a little pluck before the yarn stops it.
      ky.off = this.release;
      ky.offAmp = .35 * p.kyNoise * ky.amp;
    }
    if (ky.model === 7) {
      // The jack falls: the quill brushes the string, the damper lands.
      ky.off = this.release;
      ky.offAmp = .12 * ky.amp;
      ky.thump = Math.max(ky.thump, .25 * p.kyNoise);
      ky.thumpDecay = Math.exp(-1 / (.006 * sampleRate));
    }
    if (ky.model === 9 && ky.dampers) {
      ky.thump = Math.max(ky.thump, .06 * p.kyNoise);
      ky.thumpDecay = Math.exp(-1 / (.012 * sampleRate));
    }
    if ((ky.model === 0 || ky.model === 1) && p.kyNoise > 0) {
      ky.thump = Math.max(ky.thump, .08 * p.kyNoise);
      ky.thumpDecay = Math.exp(-1 / (.006 * sampleRate));
    }
  },

  kyElectric(gate, white) {
    const p = this.p, ky = this.ky;
    // Envelopes: two-stage tine or reed, a fast bell; the felt damper.
    if (!gate) {
      const k = ky.relK;
      ky.damp += k * (0 - ky.damp);
    }
    const damp = gate ? 1 : ky.damp;
    ky.env[0] *= ky.decay[0];
    ky.env[1] *= ky.decay[1];
    ky.env[2] *= ky.decay[2];
    let ph = ky.ph[0] + ky.inc[0];
    if (ph >= 1) ph -= 1;
    ky.ph[0] = ph;
    let bell = 0;
    if (ky.inc[1] > 0) {
      let pb = ky.ph[1] + ky.inc[1];
      if (pb >= 1) pb -= 1;
      ky.ph[1] = pb;
      bell = ky.env[2] * Math.sin(drumTau * pb);
    }
    const x = ky.a * ky.reach * damp * ((ky.env[0] + ky.env[1]) * Math.sin(drumTau * ph) + bell);
    let y;
    if (ky.model === 0) {
      // Electromagnetic pickup: the flux falls off around the pole piece;
      // its time derivative is the voltage. Offset tines bark when they
      // swing far (hard strokes, a close pickup).
      const u = x + ky.offset, phi = 1 / (1 + u * u);
      y = (phi - ky.state[0]) * ky.norm;
      ky.state[0] = phi;
    } else {
      // Electrostatic pickup: the reed is one plate of a capacitor; the
      // closer it swings, the more the voltage bends (growl).
      const kx = Math.min(.82, .55 * x);
      y = (x / (1 - kx)) * ky.norm;
      y = Math.tanh(1.4 * y) / 1.4;
      // The amplifier's nasal middle.
      const g = .32, band = (ky.bodyBp[0] + g * (y - ky.bodyBp[1])) / (1 + g * (g + 1));
      const low = ky.bodyBp[1] + g * band;
      ky.bodyBp[0] = 2 * band - ky.bodyBp[0];
      ky.bodyBp[1] = 2 * low - ky.bodyBp[1];
      y += .35 * band;
    }
    ky.toneLp += ky.toneK * (y - ky.toneLp);
    let out = ky.toneLp;
    // Hammer and damper knock.
    if (ky.thump > 1e-5) {
      ky.thumpLp += .08 * (white - ky.thumpLp);
      out += ky.thump * ky.thumpLp;
      ky.thump *= ky.thumpDecay;
    }
    return out * .5;
  },

  kyClav(t, gate, white) {
    const p = this.p, ky = this.ky;
    if (!gate) ky.damp += ky.relK * (ky.damped[0] - ky.damp);
    const P = ky.len[0];
    let input = ky.exc * (elKyPulse(t, ky.strike, ky.width) - elKyPulse(t - ky.comb[0] * P / sampleRate, ky.strike, ky.width));
    if (ky.off >= 0) input -= ky.offAmp * (elKyPulse(t, ky.off, .0006) - elKyPulse(t - .3 * P / sampleRate, ky.off, .0006));
    elKeys.kyString.call(this, 0, input, ky.damp);
    // Pickups: the string's motion at two places (combs of their positions),
    // read as velocity (electromagnetic).
    const line = ky.lines[0], mask = ky.mask, w = ky.w;
    const at = (d) => elKyTap(line, mask, w, d);
    const neck = at(1) - at(1 + .25 * P), bridge = 2.2 * (at(1) - at(1 + .07 * P));
    const pick = ky.variant === 0 ? neck : ky.variant === 1 ? bridge : ky.variant === 2 ? .7 * (neck + bridge) : 1.2 * (neck - bridge);
    const velocity = (pick - ky.prev[0]) * sampleRate / (drumTau * ky.hz) * .6;
    ky.prev[0] = pick;
    ky.toneLp += ky.toneK * (velocity - ky.toneLp);
    return ky.toneLp * .7;
  },

  /** One string loop: allpass read, loss, dispersion, input. */
  kyString(i, input, damp) {
    const ky = this.ky, line = ky.lines[i];
    const y = elAcRead(line, ky.mask, ky.w, ky.len[i], ky.ap, i);
    const pole = ky.pole[i];
    ky.lp[i] = (1 - pole) * y + pole * ky.lp[i];
    let x = ky.lp[i] * ky.gain[i] * damp;
    const a = ky.dispA[i];
    if (a !== 0) {
      const base = 16 * i, stages = ky.stages[i];
      for (let j = 0; j < stages; j++) {
        const s = base + 2 * j, z = a * x + ky.disp[s] - a * ky.disp[s + 1];
        ky.disp[s] = x;
        ky.disp[s + 1] = z;
        x = z;
      }
    }
    line[ky.w] = x + input;
    return y;
  },

  kyHarpsichord(t, gate, white) {
    const p = this.p, ky = this.ky;
    if (!gate) ky.damp += ky.relK * (ky.damped[0] - ky.damp);
    let out = 0;
    for (let i = 0; i < ky.count; i++) {
      const P = ky.len[i], delay = ky.comb[i] * P / sampleRate;
      let input = ky.exc * (elKyPulse(t, ky.strike, ky.width) - elKyPulse(t - delay, ky.strike, ky.width));
      if (ky.off >= 0) input += ky.offAmp * (elKyPulse(t, ky.off, .0004) - elKyPulse(t - delay, ky.off, .0004));
      out += ky.weight[i] * elKeys.kyString.call(this, i, input, ky.damp);
    }
    // Soundboard: a broad wooden resonance under the strings.
    const g = .028, band = (ky.bodyBp[0] + g * (out - ky.bodyBp[1])) / (1 + g * (g + .6));
    const low = ky.bodyBp[1] + g * band;
    ky.bodyBp[0] = 2 * band - ky.bodyBp[0];
    ky.bodyBp[1] = 2 * low - ky.bodyBp[1];
    out += .5 * band;
    ky.toneLp += ky.toneK2 * (out - ky.toneLp);
    out = ky.toneLp;
    if (ky.thump > 1e-5) {
      ky.thumpLp += .15 * (white - ky.thumpLp);
      out += ky.thump * ky.thumpLp;
      ky.thump *= ky.thumpDecay;
    }
    return out * .9;
  },

  kyPiano(t, gate, white) {
    const p = this.p, ky = this.ky;
    const strings = ky.count - 2;
    if (!gate && ky.dampers) ky.damp += ky.relK * (0 - ky.damp);
    // Hammer: the felt's force pulse, and a harder second one at forte; the
    // soundboard's response (commuted) through the hammer's low-pass.
    const hammer = ky.exc * (elKyPulse(t, ky.strike, ky.width) + ky.amp2 * elKyPulse(t, ky.strike2, ky.width2)) / (1 + ky.amp2);
    let board = 0;
    const history = ky.boardHist, live = ky.bi < elKyBoard.length + 1024;
    if (live) {
      ky.boardLp += ky.boardK * ((ky.board < elKyBoard.length ? elKyBoard[ky.board++] : 0) - ky.boardLp);
      board = ky.boardLp * ky.amp;
      history[ky.bi & 1023] = board;
    }
    let out = 0;
    for (let i = 0; i < strings; i++) {
      const P = ky.len[i], delay = ky.comb[i] * P / sampleRate;
      const combed = live ? board - (ky.bi >= Math.round(ky.comb[i] * P) ? history[(ky.bi - Math.min(1023, Math.round(ky.comb[i] * P))) & 1023] : 0) : 0;
      const earlier = ky.exc * (elKyPulse(t - delay, ky.strike, ky.width) + ky.amp2 * elKyPulse(t - delay, ky.strike2, ky.width2)) / (1 + ky.amp2);
      const input = ky.weight[i] * (hammer - earlier) + .2 * combed;
      const damp = 1 - (1 - ky.damped[i]) * (1 - ky.damp);
      out += ky.weight[i] * elKeys.kyString.call(this, i, input, damp);
    }
    if (live) ky.bi++;
    out /= Math.max(1, strings - .5);
    // Resonance: strings an octave below and above take up the note's
    // partials while the dampers are off (held key or pedal).
    const amount = p.kyResonance;
    if (amount > 0) ky.resActive = true;
    if (amount > 0) {
      const damp = 1 - (1 - ky.damped[strings]) * (1 - ky.damp);
      const r1 = elKeys.kyString.call(this, strings, .012 * amount * out, damp);
      const r2 = elKeys.kyString.call(this, strings + 1, .02 * amount * out, damp);
      out += .9 * amount * (r1 + r2);
    } else if (ky.resActive) {
      // Turned down while ringing: the loops fall silent (never used: skipped).
      elKeys.kyString.call(this, strings, 0, 0);
      elKeys.kyString.call(this, strings + 1, 0, 0);
    }
    ky.toneLp += ky.toneK2 * (out - ky.toneLp);
    out = ky.toneLp;
    // Mechanics: the key bed and the hammer's knock, the dampers landing.
    // (High-passed at 50 Hz: a knock, no offset.)
    ky.boardHp += .0065 * (board - ky.boardHp);
    out += .25 * p.kyNoise * (board - ky.boardHp) * Math.max(0, 1 - ky.board / (.06 * sampleRate));
    if (ky.thump > 1e-5) {
      ky.thumpLp += .03 * (white - ky.thumpLp);
      out += ky.thump * ky.thumpLp;
      ky.thump *= ky.thumpDecay;
    }
    return out * .5;
  },

  kyWheels(t, gate, white) {
    const ky = this.ky;
    const since = t, after = gate ? -1 : t - this.release;
    let sum = 0;
    for (let k = 0; k < 9; k++) {
      ky.g[k] += .004 * (ky.gt[k] - ky.g[k]);
      let ph = ky.ph[k] + ky.inc[k];
      if (ph >= 1) ph -= 1;
      ky.ph[k] = ph;
      // Key contact: closes a little after the key, opens after release.
      let contact = elClamp((since - ky.con[k]) / ky.ramp, 0, 1);
      if (after >= 0) contact *= elClamp(1 - (after - ky.coff[k]) / ky.ramp, 0, 1);
      if (contact > 0 && ky.g[k] > 1e-6) sum += ky.g[k] * contact * Math.sin(drumTau * ph);
    }
    let contact = elClamp((since - ky.con[0]) / ky.ramp, 0, 1);
    if (after >= 0) contact *= elClamp(1 - (after - ky.coff[0]) / ky.ramp, 0, 1);
    // Percussion: the second or third harmonic, decaying, single trigger.
    if (ky.perc) {
      ky.percPh += ky.hz * (Math.round(this.p.kyPerc) === 1 ? 2 : 3) / sampleRate;
      if (ky.percPh >= 1) ky.percPh -= 1;
      sum += 1.1 * ky.percEnv * contact * Math.sin(drumTau * ky.percPh);
      ky.percEnv *= ky.percDecay;
    }
    // Crosstalk of neighbouring wheels.
    if (ky.leakG > 0) {
      ky.leakPh[0] += ky.leakInc0; if (ky.leakPh[0] >= 1) ky.leakPh[0] -= 1;
      ky.leakPh[1] += ky.leakInc1; if (ky.leakPh[1] >= 1) ky.leakPh[1] -= 1;
      sum += ky.leakG * contact * (Math.sin(drumTau * ky.leakPh[0]) + Math.sin(drumTau * ky.leakPh[1]));
    }
    // Key click: the contacts' spark, a short band of noise.
    if (ky.click > 1e-5) {
      const g = .9, band = (ky.clickBp[0] + g * (white - ky.clickBp[1])) / (1 + g * (g + 1.2));
      const low = ky.clickBp[1] + g * band;
      ky.clickBp[0] = 2 * band - ky.clickBp[0];
      ky.clickBp[1] = 2 * low - ky.clickBp[1];
      sum += ky.click * band;
      ky.click *= ky.clickDecay;
    }
    ky.toneLp += ky.toneK * (sum - ky.toneLp);
    return .25 * (.5 * sum + .5 * ky.toneLp);
  },

  kyTransistor(t, gate, white) {
    const ky = this.ky, stop = ky.variant;
    const after = gate ? -1 : t - this.release;
    let sum = 0;
    for (let k = 0; k < 9; k++) {
      ky.g[k] += .004 * (ky.gt[k] - ky.g[k]);
      const dt = ky.inc[k];
      let ph = ky.ph[k] + dt;
      if (ph >= 1) ph -= 1;
      ky.ph[k] = ph;
      if (ky.g[k] < 1e-6) continue;
      let wave;
      if (stop === 0) wave = Math.sin(drumTau * ph) + .08 * Math.sin(3 * drumTau * ph);
      else if (stop === 1) wave = .7 * (elKySaw(ph, dt) - elKySaw(elKyFract(ph + .5), dt));
      else if (stop === 2) wave = elKySaw(ph, dt);
      else wave = .8 * (elKySaw(ph, dt) - elKySaw(elKyFract(ph + .25), dt));
      sum += ky.g[k] * wave;
    }
    let contact = elClamp((t - ky.con[0]) / ky.ramp, 0, 1);
    if (after >= 0) contact *= elClamp(1 - (after - ky.coff[0]) / ky.ramp, 0, 1);
    sum *= contact;
    // Voicing: a low-pass per stop that follows the note, and the reed's formant.
    const cut = [0, 6, 16, 8][stop];
    if (cut) {
      const g = ky.cutG, band = (ky.state[0] + g * (sum - ky.state[1])) / (1 + g * (g + 1.2));
      const low = ky.state[1] + g * band;
      ky.state[0] = 2 * band - ky.state[0];
      ky.state[1] = 2 * low - ky.state[1];
      sum = low;
      if (stop === 3) {
        const gf = .085, bf = (ky.bodyBp[0] + gf * (sum - ky.bodyBp[1])) / (1 + gf * (gf + .5));
        const lf = ky.bodyBp[1] + gf * bf;
        ky.bodyBp[0] = 2 * bf - ky.bodyBp[0];
        ky.bodyBp[1] = 2 * lf - ky.bodyBp[1];
        sum += .8 * bf;
      }
    }
    ky.toneLp += ky.toneK * (sum - ky.toneLp);
    return .2 * (.4 * sum + .6 * ky.toneLp);
  },

  kyPipes(gate, white) {
    const ky = this.ky, stop = ky.variant, relK = ky.relK;
    let sum = 0, speaking = 0;
    for (let k = 0; k < 9; k++) {
      ky.g[k] += .004 * (ky.gt[k] - ky.g[k]);
      const target = gate ? ky.g[k] : 0;
      ky.env[k] += (target > ky.env[k] ? ky.state[k] : relK) * (target - ky.env[k]);
      const dt = ky.inc[k];
      let ph = ky.ph[k] + dt;
      if (ph >= 1) ph -= 1;
      ky.ph[k] = ph;
      if (ky.env[k] < 1e-6) continue;
      speaking += ky.env[k];
      let wave;
      if (stop === 0) wave = Math.sin(drumTau * ph) + .14 * Math.sin(3 * drumTau * ph);
      else if (stop === 3) wave = .8 * (elKySaw(ph, dt) - elKySaw(elKyFract(ph + .22), dt));
      else wave = elKySaw(ph, dt);
      // The rank's voicing filter.
      const kf = ky.state[12 + k];
      ky.prev[k] += kf * (wave - ky.prev[k]);
      sum += ky.env[k] * (stop === 0 ? wave : ky.prev[k]);
    }
    // Chiff: the pipe's speech, noise at its upper partials as it starts.
    if (ky.chiffG > 0 && ky.chiff > 1e-4) {
      const g = ky.chiffF, band = (ky.chiffBp[0] + g * (white - ky.chiffBp[1])) / (1 + g * (g + .25));
      const low = ky.chiffBp[1] + g * band;
      ky.chiffBp[0] = 2 * band - ky.chiffBp[0];
      ky.chiffBp[1] = 2 * low - ky.chiffBp[1];
      sum += ky.chiffG * ky.chiff * band * Math.min(1, speaking);
      ky.chiff *= Math.exp(-1 / (.035 * sampleRate));
    }
    // Wind: breath through the pipes while they speak.
    if (ky.windG > 0) {
      const g = ky.windF, band = (ky.wind[0] + g * (white - ky.wind[1])) / (1 + g * (g + .35));
      const low = ky.wind[1] + g * band;
      ky.wind[0] = 2 * band - ky.wind[0];
      ky.wind[1] = 2 * low - ky.wind[1];
      sum += ky.windG * band * Math.min(1, speaking);
    }
    ky.toneLp += ky.toneK * (sum - ky.toneLp);
    return .22 * (.4 * sum + .6 * ky.toneLp);
  },

  kyReeds(gate, white) {
    const p = this.p, ky = this.ky;
    // Bellows: the wind wanders a little; tremolo shakes it.
    ky.bellow += .00004 * (white - ky.bellow);
    const press = elClamp(p.kyPressure * (1 + 2 * ky.bellow), 0, 1);
    const slot = .42 - .22 * press, rest = .3;
    const target = gate ? 1 : 0;
    ky.env[11] += (target > ky.env[11] ? ky.attackK : ky.relK) * (target - ky.env[11]);
    const amp = ky.env[11] * (.3 + .7 * press);
    let sum = 0;
    const ranks = [0, 2, 3, 9, 10];
    for (let r = 0; r < 5; r++) {
      const k = ranks[r];
      ky.g[k] += .004 * (ky.gt[k] - ky.g[k]);
      const dt = ky.inc[k];
      let ph = ky.ph[k] + dt;
      if (ph >= 1) ph -= 1;
      ky.ph[k] = ph;
      if (ky.g[k] < 1e-6) { ky.prev[k] = 0; continue; }
      // A free reed swings through its slot, set a little to one side: the
      // air passes on both sides of it, more on the open one; the sound is
      // the change of that flow.
      const x = rest + Math.sin(drumTau * ph);
      const a = x - slot, b = -x - slot;
      const flow = (a > 0 ? a * Math.sqrt(a) : 0) + .35 * (b > 0 ? b * Math.sqrt(b) : 0);
      const y = (flow - ky.prev[k]) / (drumTau * dt);
      ky.prev[k] = flow;
      sum += ky.g[k] * y;
    }
    // Air rushing past the reeds.
    sum = amp * (sum + .25 * p.kyNoise * white);
    ky.toneLp += ky.toneK * (sum - ky.toneLp);
    return .3 * (.3 * sum + .7 * ky.toneLp);
  },

  kyMallet(gate, white) {
    const p = this.p, ky = this.ky;
    // The celesta has dampers; the others ring.
    const damped = !gate && ky.variant === 0;
    let out = 0;
    for (let k = 0; k < elKyMalletCount; k++) {
      if (!ky.inc[k] || ky.env[k] < 1e-7) continue;
      ky.env[k] *= damped ? ky.decay[k] * ky.dampMul : ky.decay[k];
      let ph = ky.ph[k] + ky.inc[k];
      if (ph >= 1) ph -= 1;
      ky.ph[k] = ph;
      out += ky.env[k] * Math.sin(drumTau * ph);
    }
    // The mallet's knock (and the toy piano's rattling rods).
    if (ky.thump > 1e-5) {
      ky.thumpLp += .5 * (white - ky.thumpLp);
      out += ky.thump * (white - ky.thumpLp) * (ky.variant === 1 ? 2 : 1);
      ky.thump *= ky.variant === 1 ? Math.exp(-1 / (.012 * sampleRate)) : ky.thumpDecay;
    }
    ky.toneLp += ky.toneK * (out - ky.toneLp);
    return .5 * (.4 * out + .6 * ky.toneLp);
  },

  kyRotary(x, n) {
    const p = this.p, ky = this.ky, s = ky.shared, mask = elKyRotorLine - 1, rw = ky.rw;
    // Crossover at 800 Hz: the horn takes the highs, the drum the lows.
    ky.xo1 += ky.xoK * (x - ky.xo1);
    ky.xo2 += ky.xoK * (ky.xo1 - ky.xo2);
    const low = ky.xo2, high = x - low;
    ky.horn[rw] = high;
    ky.drum[rw] = low;
    ky.rw = (rw + 1) & mask;
    const ms = .001 * sampleRate;
    // Two microphones: their angle apart sets the width.
    const apart = drumTau * (.1 + .4 * p.kyWidth);
    const h = drumTau * (s.horn + s.hornHz * n / sampleRate), d = drumTau * (s.drum + s.drumHz * n / sampleRate);
    const hornL = (.6 + .4 * Math.cos(h)) * elKyTap(ky.horn, mask, rw, ms * (1 + .34 * Math.sin(h)));
    const hornR = (.6 + .4 * Math.cos(h + apart)) * elKyTap(ky.horn, mask, rw, ms * (1 + .34 * Math.sin(h + apart)));
    const drumL = (.7 + .3 * Math.cos(d)) * elKyTap(ky.drum, mask, rw, ms * (1 + .12 * Math.sin(d)));
    const drumR = (.7 + .3 * Math.cos(d + apart)) * elKyTap(ky.drum, mask, rw, ms * (1 + .12 * Math.sin(d + apart)));
    const horn = 2 * p.kyRotorMix, drum = 2 * (1 - p.kyRotorMix);
    ky.outL = 1.15 * (horn * hornL + drum * drumL);
    ky.outR = 1.15 * (horn * hornR + drum * drumR);
  },

  done(t) {
    const ky = this.ky;
    if (this.release < 0) return false;
    const finished = ky.quiet > .05 * sampleRate || t - this.release > 40;
    if (finished) elKeys.dispose.call(this);
    return finished;
  },

  dispose() {
    const ky = this.ky;
    if (!ky || ky.disposed) return;
    ky.disposed = true;
    if (ky.entry) ky.shared?.voices.delete(ky.entry);
    for (let i = 0; i < ky.lines.length; i++) { elAcRelease(ky.lines[i]); ky.lines[i] = null; }
    elAcRelease(ky.horn); elAcRelease(ky.drum); elAcRelease(ky.scanner);
    ky.horn = ky.drum = ky.scanner = null;
    ky.rotary = false;
  },
};
`;
