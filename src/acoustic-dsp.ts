import { ACOUSTIC_BODY_COUNT, ACOUSTIC_BODY_MODES, ACOUSTIC_LOWEST_HZ, ACOUSTIC_METAL, ACOUSTIC_METAL_MODES, ACOUSTIC_TREMOLO } from "./acoustic";

/* Acoustic Instruments voice DSP, loaded into the Elektron worklet after the
   Siren & Riser DSP (it shares that engine's filter and drive shapers).

   Each ensemble player runs its own exciter and resonator with its own
   detune, vibrato, onset and noise; the players are summed into a stereo
   pair (mono for a solo) and pass one modal body per channel, the drive and
   the output level.

   Delay lines are read before they are written, with first-order allpass
   interpolation, so the loop length is exact and does not dull high notes.
   The phase delay of each loop filter at the played pitch is subtracted
   from the loop. Pitch moves per sample through a 2 ms smoother, so glides
   and bends do not step. Lines come from a pool and go back when the voice
   is disposed; the per-sample code allocates nothing.

   The voice ends itself by energy: after the gate closes it reports done
   once its output has stayed below -90 dB for 50 ms. */
export const acousticDsp = `
const elAcBodies = ${JSON.stringify(ACOUSTIC_BODY_MODES)};
const elAcBodyCount = ${ACOUSTIC_BODY_COUNT};
const elAcMetal = ${JSON.stringify(ACOUSTIC_METAL)};
const elAcMetalModes = ${ACOUSTIC_METAL_MODES};
const elAcTremolo = ${JSON.stringify(ACOUSTIC_TREMOLO)};
const elAcLowest = ${ACOUSTIC_LOWEST_HZ};
// Output gain of each model at the same playing level, and of each body.
const elAcModelGain = [.67, .56, .2, 1.33, 2.5, 1];
// Lowest open string per body: a stopped string is shorter, so the bow sits
// relatively further from the bridge the higher the note.
const elAcOpenString = [110, 196, 131, 65.4, 41.2, 82.4, 55, 65.4, 65.4, 65.4];
const elAcBodyGain = [1, 2.5, 3.6, 3.1, 2.8, 2.8, 1.35, 8.6, 9.5, 5.8];
// Line sizes: a loop of two periods of the lowest pitch, and one period per metal mode.
let elAcLineSize = 1;
while (elAcLineSize < Math.ceil(2 * sampleRate / elAcLowest) + 64) elAcLineSize <<= 1;
let elAcModeSize = 1;
while (elAcModeSize < Math.ceil(sampleRate / elAcLowest) + 16) elAcModeSize <<= 1;
const elAcPool = new Map();
const elAcAcquire = (length) => {
  const free = elAcPool.get(length);
  const buffer = free && free.length ? free.pop() : new Float32Array(length);
  buffer.fill(0);
  return buffer;
};
const elAcRelease = (buffer) => {
  if (!buffer) return;
  const free = elAcPool.get(buffer.length) ?? [];
  if (free.length < 48) free.push(buffer);
  elAcPool.set(buffer.length, free);
};
// Allpass-interpolated read of the line at delay d (at least 1.5 samples)
// before position w is written; state[i] holds the allpass output.
const elAcRead = (line, mask, w, d, state, i) => {
  let m = Math.floor(d - .5);
  if (m < 1) m = 1;
  const f = d - m, a = (1 - f) / (1 + f);
  const y = a * line[(w - m) & mask] + line[(w - m - 1) & mask] - a * state[i];
  state[i] = y;
  return y;
};
// Phase delay in samples at w (radians per sample) of a one-pole low-pass
// with pole p, and of a first-order allpass with coefficient a.
const elAcPoleDelay = (p, w) => Math.atan2(p * Math.sin(w), 1 - p * Math.cos(w)) / w;
const elAcApDelay = (a, w) => (Math.atan2(Math.sin(w), a + Math.cos(w)) - Math.atan2(a * Math.sin(w), 1 + a * Math.cos(w))) / w;
// DC blockers inside the string loop (1.5 Hz) and the flute's (20 Hz, which
// also stops a slow relaxation of the jet), and their phase delay: negative,
// they advance the low harmonics.
const elAcDcA = 1 - drumTau * 1.5 / sampleRate, elAcDcFlute = 1 - drumTau * 20 / sampleRate;
// The brass loop's DC blocker (38 Hz, the corner its pitch correction was measured with).
const elAcDcBrass = 1 - drumTau * 38.2 / sampleRate;
const elAcDcDelay = (w, a) => -(Math.atan2(Math.sin(w), 1 - Math.cos(w)) - Math.atan2(a * Math.sin(w), 1 - a * Math.cos(w))) / w;
// Pole of a one-pole low-pass at hz.
// Gain of a one-pole low-pass with pole p at w.
const elAcPoleGain = (p, w) => (1 - p) / Math.sqrt(1 - 2 * p * Math.cos(w) + p * p);
const elAcPole = (hz) => Math.exp(-drumTau * Math.min(.45 * sampleRate, hz) / sampleRate);
// Loss filter of a bowed string: a fixed corner for the high notes, a fixed
// number of harmonics for the low ones, so the bow finds the Helmholtz
// motion over the whole range.
const elAcStringCut = (hz, bright) => Math.min(900 * 2 ** (4 * bright), hz * 8 * 2 ** (3 * bright));
// Bow friction (STK bow table): the falling slope makes the stick-slip.
const elAcBow = (dv, slope) => {
  const a = Math.abs(dv * slope + .001) + .75, a2 = a * a;
  return Math.min(1, Math.max(.01, 1 / (a2 * a2)));
};
// Fixed one-pole coefficients: the brass bell, the growl's noise, the mute.
const elAcBellK = 1 - elAcPole(1500), elAcGrowlK = 1 - elAcPole(45), elAcMuteG = elFilterG(1700);
const elAcHzK = 1 - Math.exp(-drumSeconds / .002);
// Ensemble: detune share, stereo position and pressure variation per player count.
const elAcSpread = [[0], [-.5, .5], [0, -1, 1], [-1, -.33, .33, 1]];
const elAcPan = [[0], [-.7, .7], [0, -.9, .9], [-.9, -.35, .35, .9]];
const elAcPlayer = () => ({
  line1: null, line2: null, modes: null, ap: new Float64Array(4 + 2 * elAcMetalModes),
  hz: 0, target: 1, comp: 0, gain: 1, loop: 1, pole: 0, aux: 0, beta: .1, bite: 1, damped: 1, vibFactor: 1, liftK: 0,
  lipA1: 0, lipA2: 0, lipG: 0, rubber: 1, jet: 1, bore: 1, damp: 1, ratio: 1, pan: 0, scale: 1, wait: 0, t: 0,
  env: 0, vib: 0, vibRate: 1, seed: 1, lp: 0, lp2: 0, dcX: 0, dcY: 0, out: 0,
  strike: -1, caught: 0, strikeWidth: .001, strikeAmp: 0, stroke: 0, strokeIndex: 0, growl: 0, growlNoise: 0,
  lipY1: 0, lipY2: 0, mass: 0, rattle: 0, bell: 0, bell2: 0, muteA: 0, muteB: 0,
  disp: new Float64Array(8), m1: 0, m2: 0,
  // Bowed metal: per mode delay, loop gain, contact weight, bandpass and its state.
  mDelay: new Float64Array(elAcMetalModes), mGain: new Float64Array(elAcMetalModes), mWeight: new Float64Array(elAcMetalModes),
  mB0: new Float64Array(elAcMetalModes), mA1: new Float64Array(elAcMetalModes), mA2: new Float64Array(elAcMetalModes),
  mState: new Float64Array(4 * elAcMetalModes), mOut: new Float64Array(elAcMetalModes), mCount: 0,
});
const elAcWhite = (pl) => { pl.seed = drumRandom(pl.seed); return drumWhite(pl.seed); };
// Raised-cosine force pulse of a strike, pluck or knock.
const elAcStrikeForce = (pl, t) => {
  if (pl.strike < 0) return 0;
  const x = (t - pl.strike) / pl.strikeWidth;
  return x < 0 || x >= 1 ? 0 : pl.strikeAmp * (1 - Math.cos(drumTau * x)) * .5;
};

const elAcoustic = {
  prepare() {
    const p = this.p;
    this.ac = {
      model: 0, artic: 0, body: 0, material: 0, prep: 0, bore: 0, count: 1, stereo: false, begun: false,
      players: [elAcPlayer(), elAcPlayer(), elAcPlayer(), elAcPlayer()],
      bodyB0: new Float64Array(2 * elAcBodyCount), bodyA1: new Float64Array(2 * elAcBodyCount), bodyA2: new Float64Array(2 * elAcBodyCount),
      bodyG: new Float64Array(2 * elAcBodyCount), bodyY: new Float64Array(4 * elAcBodyCount), bodyX: new Float64Array(4),
      bodyModes: 0, bodySize: NaN, mask: 0, mmask: 0, w: 0, velocity: 1, quiet: 0, shapeL: 0, shapeR: 0,
      released: false, disposed: false, level: 1, riseK: 1, fallK: 1, shortK: 1, driveType: 0, driveGain: 1, driveTrim: 1,
    };
    this.ac.shapeL = this.ac.shapeR = 0;
  },

  start() {
    const p = this.p, ac = this.ac;
    ac.begun = true;
    ac.model = elClamp(Math.round(p.acModel), 0, 5);
    ac.artic = elClamp(Math.round(p.acArtic), 0, 4);
    ac.body = elClamp(Math.round(p.acBody), 0, elAcBodies.length - 1);
    ac.material = elClamp(Math.round(p.acMaterial), 0, elAcMetal.length - 1);
    ac.prep = elClamp(Math.round(p.acPrep), 0, 3);
    ac.bore = Math.round(p.acBore) >= 1 ? 1 : 0;
    ac.count = 1 + elClamp(Math.round(p.acEnsemble), 0, 3);
    ac.stereo = ac.count > 1;
    ac.velocity = elClamp(this.o.velocity ?? 1, 0, 1);
    ac.mask = elAcLineSize - 1;
    ac.mmask = elAcModeSize - 1;
    ac.bodyModes = ac.body ? Math.min(elAcBodyCount, elAcBodies[ac.body].length) : 0;
    let seed = (this.seed ^ 1664525) >>> 0 || 77;
    for (let i = 0; i < ac.count; i++) {
      const pl = ac.players[i];
      seed = drumRandom(seed);
      pl.seed = seed || 13;
      const r1 = elAcWhite(pl), r2 = elAcWhite(pl), r3 = elAcWhite(pl);
      pl.pan = elAcPan[ac.count - 1][i];
      pl.ratio = 1;
      pl.scale = i ? 1 + .06 * r1 : 1;
      pl.vib = .5 + .5 * r2;
      pl.vibRate = i ? 1 + .06 * r3 : 1;
      // Section players come in a few milliseconds apart.
      pl.wait = i ? Math.round((.004 + .014 * (.5 + .5 * r1)) * sampleRate) : 0;
      if (ac.model === 4) pl.modes = elAcAcquire(elAcModeSize * elAcMetalModes);
      else {
        pl.line1 = elAcAcquire(elAcLineSize);
        if (ac.model !== 3 && !(ac.model === 1 && ac.bore === 0)) pl.line2 = elAcAcquire(elAcLineSize);
      }
    }
    // Pitch, loop and body data before the first sample.
    elAcoustic.update.call(this, 0);
  },

  update(t) {
    const p = this.p, ac = this.ac;
    if (!ac.begun) return;
    const base = elClamp(this.hz, elAcLowest, .2 * sampleRate);
    // Body: coefficients follow the body size, the two channels a little apart.
    if (ac.bodyModes && p.acBodySize !== ac.bodySize) {
      ac.bodySize = p.acBodySize;
      const modes = elAcBodies[ac.body];
      for (let c = 0; c < 2; c++) for (let k = 0; k < ac.bodyModes; k++) {
        const [hz, q, gain] = modes[k];
        const w = drumTau * Math.min(.45 * sampleRate, hz * 2 ** (p.acBodySize + (c ? -.012 : .012))) / sampleRate;
        const alpha = Math.sin(w) / (2 * q), j = c * elAcBodyCount + k;
        ac.bodyB0[j] = alpha / (1 + alpha);
        ac.bodyA1[j] = -2 * Math.cos(w) / (1 + alpha);
        ac.bodyA2[j] = (1 - alpha) / (1 + alpha);
        ac.bodyG[j] = gain;
      }
    }
    // Envelope rates, drive and level at the control rate.
    const attack = Math.max(.002, p.acAttack), release = Math.max(.005, p.acRelease);
    ac.riseK = 1 - Math.exp(-3 * drumSeconds / attack);
    ac.fallK = 1 - Math.exp(-3 * drumSeconds / release);
    ac.shortK = 1 - Math.exp(-3 * drumSeconds / Math.min(attack, .02));
    ac.driveType = elClamp(Math.round(p.acDriveType), 0, 2);
    ac.driveGain = elRsDb(30 * p.acDrive) * (ac.driveType === 2 ? .6 : 1);
    ac.driveTrim = (ac.driveType === 1 ? .78 : .9) / (1 + .6 * p.acDrive);
    ac.level = elRsDb(p.acLevel);
    const vs = 1 - p.acVelocity * (1 - ac.velocity);
    const spread = elAcSpread[ac.count - 1];
    for (let i = 0; i < ac.count; i++) {
      const pl = ac.players[i];
      pl.ratio = 2 ** (spread[i] * p.acDetune / 1200);
      pl.target = base * pl.ratio;
      if (!pl.hz) pl.hz = pl.target;
      // Vibrato after its delay, with a slightly irregular rate per player
      // (the waterphone wobbles its rods instead).
      if (pl.wait <= 0) {
        const fade = p.acVibDelay > 0 ? Math.min(1, pl.t / p.acVibDelay) : 1;
        pl.vib += 16 * drumSeconds * p.acVibRate * pl.vibRate * (1 + .08 * Math.sin(drumTau * .37 * pl.t + i));
        const cents = ac.material === 8 && ac.model === 4 ? 0 : p.acVibrato * fade * fade * Math.sin(drumTau * pl.vib);
        pl.vibFactor = 2 ** (cents / 1200);
      }
      const now = pl.hz;
      const hz = pl.target, w = drumTau * hz / sampleRate;
      // Loop loss per period from the decay time, and the loop filter's delay.
      const t60 = .4 * 2 ** (6 * p.acDecay);
      pl.gain = 10 ** (-3 / (t60 * hz));
      switch (ac.model) {
        case 0: pl.comp = elAcPoleDelay(elAcPole(elAcStringCut(hz, p.acBright)), w); break;
        case 1: pl.comp = elAcPoleDelay(elAcPole(1000 * 2 ** (3.6 * p.acBright)), w); break;
        case 2: pl.comp = elAcPoleDelay(elAcPole(hz * 4 * 2 ** (2.5 * p.acBright)), w) + elAcDcDelay(w, elAcDcFlute); break;
        case 5: {
          // Loop gain at the fundamental, which the e-bow makes up.
          const amount = p.acPrepAmount;
          pl.loop = pl.gain * elAcPoleGain(elAcPole(1500 * 2 ** (3.5 * p.acBright)), w)
            * (ac.prep === 0 ? elAcPoleGain(elAcPole(hz * (12 - 10 * amount)), w) ** (.2 * amount) : 1)
            * (ac.prep === 1 ? elAcPoleGain(elAcPole(hz * (16 - 12 * amount)), w) * 10 ** (-3 * amount ** 1.5 / (.35 * hz)) : 1);
          let comp = elAcPoleDelay(elAcPole(1500 * 2 ** (3.5 * p.acBright)), w) + elAcDcDelay(w, elAcDcA);
          if (ac.prep === 0) comp += 4 * elAcApDelay(-.7 * p.acPrepAmount, w) + elAcPoleDelay(elAcPole(hz * (12 - 10 * p.acPrepAmount)), w) * .2 * p.acPrepAmount;
          if (ac.prep === 1) comp += elAcPoleDelay(elAcPole(hz * (16 - 12 * p.acPrepAmount)), w);
          pl.comp = comp;
          break;
        }
        default: pl.comp = 0;
      }
      // Coefficients at the current pitch.
      const bright = p.acBright;
      pl.damped = 10 ** (-3 / (.25 * now)) / pl.gain;
      pl.bite = Math.exp(-(pl.t - pl.caught) / .08);
      switch (ac.model) {
        case 0:
          pl.pole = elAcPole(elAcStringCut(now, bright));
          pl.aux = 1 - elAcPole(6 * now);
          pl.beta = Math.min(.25, (.07 + .35 * p.acPosition) * Math.max(1, now / elAcOpenString[ac.body]) ** .6);
          break;
        case 1: pl.pole = elAcPole(1000 * 2 ** (3.6 * bright)); break;
        case 2: {
          pl.pole = elAcPole(now * 4 * 2 ** (2.5 * bright));
          // Jet travel time in periods: the middle half of the control stays on
          // the fundamental (measured window 0.86 … 1.18), the ends overblow or
          // underblow. The jet bends the pitch (-255 cents per period of
          // travel), which the bore makes up.
          const blow = .5 + .5 * p.acPressure * vs, u = 2 * p.acJet - 1;
          pl.jet = .99 * 2 ** (.75 * u * u * u) / Math.max(.05, blow) ** .25;
          pl.bore = 2 ** (-elClamp(255 * (pl.jet - .99), -60, 60) / 1200);
          break;
        }
        case 3: {
          // The lips pull the note sharp, more so at low pitches and when
          // blown softly (measured): bore and lips are tuned down together.
          const blow = .35 + .6 * p.acPressure * vs;
          pl.bore = 2 ** (-(60 + 29 * (130 / now) ** 1.5 + 190 * Math.max(0, .71 - blow) - 30 * Math.max(0, blow - .71)) / 1200);
          // Lips: a resonance tuned near the note (Q 6); the tension picks the
          // partial. Unlike the STK lip filter its gain at DC is fixed, so the
          // lips stay half open at every pitch and buzz from the pedal notes up.
          const lip = Math.min(.45 * sampleRate, now * pl.bore * 2 ** p.acLip);
          const r = Math.exp(-Math.PI * lip / (6 * sampleRate));
          pl.lipA1 = -2 * r * Math.cos(drumTau * lip / sampleRate);
          pl.lipA2 = r * r;
          pl.lipG = 3 * (1 + pl.lipA1 + pl.lipA2);
          break;
        }
        case 5: {
          const amount = p.acPrepAmount;
          pl.pole = elAcPole(1500 * 2 ** (3.5 * bright));
          pl.aux = 1 - elAcPole(now * (ac.prep === 0 ? 12 - 10 * amount : 16 - 12 * amount));
          pl.rubber = 10 ** (-3 * amount ** 1.5 / (.35 * now));
          pl.liftK = 90 * Math.LN10 / (20 * now);
          break;
        }
      }
      if (ac.model === 4) elAcoustic.acMetal.call(this, pl, i, t);
    }
  },

  /** Bowed metal: delays, loop gains and bandpasses of the modes (at the control rate). */
  acMetal(pl, index, t) {
    const p = this.p, ac = this.ac, table = elAcMetal[ac.material];
    const water = ac.material === 8;
    const decay = 2 ** (6 * (p.acDecay - .5));
    let count = 0;
    for (let k = 0; k < table.length && k < elAcMetalModes; k++) {
      const [ratio, t60, level] = table[k];
      // The waterphone's rods wobble on their own.
      const wobble = water ? 2 ** (p.acVibrato * .6 * Math.sin(drumTau * (pl.t * p.acVibRate * (.6 + .17 * k)) + k * 1.7) / 1200) : 1;
      const hz = pl.hz * ratio * wobble;
      const delay = sampleRate / hz;
      if (hz > .4 * sampleRate || delay < 2.5) break;
      pl.mDelay[k] = delay;
      pl.mGain[k] = 10 ** (-3 * delay / (t60 * decay * sampleRate));
      // Band of each mode: 32 Hz, as in the STK.
      const w = drumTau * hz / sampleRate, r = 1 - Math.PI * 32 / sampleRate;
      pl.mA1[k] = -2 * r * Math.cos(w);
      pl.mA2[k] = r * r;
      pl.mB0[k] = .5 - .5 * r * r;
      pl.mWeight[k] = level * (.3 + .7 * Math.abs(Math.cos(Math.PI * p.acPosition * (1 + 1.37 * k) + .3 * k)));
      count++;
    }
    pl.mCount = count;
  },

  sample(t) {
    const p = this.p, ac = this.ac, dt = drumSeconds;
    const gate = this.release < 0;
    const vs = 1 - p.acVelocity * (1 - ac.velocity);
    const attack = Math.max(.002, p.acAttack), release = Math.max(.005, p.acRelease);
    const beatsPerSecond = p.tempo / 60;
    const strokes = elAcTremolo[elClamp(Math.round(p.acTremRate), 0, elAcTremolo.length - 1)];
    const released = !gate && t - this.release > release;
    const mask = ac.mask, w = ac.w;
    let left = 0, right = 0;
    for (let i = 0; i < ac.count; i++) {
      const pl = ac.players[i];
      if (pl.wait > 0) { pl.wait--; continue; }
      const pt = pl.t;
      pl.t += dt;
      if (pt === 0) elAcoustic.acOnset.call(this, pl, pt, vs);
      // Pressure envelope by articulation.
      let target = gate ? 1 : 0;
      if (ac.artic === 2 && pt > .09 + Math.min(attack, .02)) target = 0;
      if (ac.artic >= 3) target = 0;
      const k = target > pl.env ? (ac.artic === 2 ? ac.shortK : ac.riseK) : ac.fallK;
      pl.env += k * (target - pl.env);
      // Tremolo: bow strokes change direction, breath pulses, hammers repeat.
      let direction = 1, pulse = 1;
      if (ac.artic === 1) {
        pl.stroke += strokes * beatsPerSecond * dt;
        const index = Math.floor(pl.stroke), f = pl.stroke - index;
        direction = index & 1 ? -1 : 1;
        pulse = Math.sin(Math.PI * f) ** .35;
        if (index !== pl.strokeIndex) {
          pl.strokeIndex = index;
          pl.caught = pl.t;
          if (ac.model === 5 && gate) elAcoustic.acOnset.call(this, pl, pt, vs * .85);
          // On metal every stroke bites in with a small knock.
          if (ac.model === 4 && gate) {
            pl.strike = pl.t - drumSeconds;
            pl.strikeWidth = .0008;
            pl.strikeAmp = .4 * p.acPressure * vs;
          }
        }
      }
      if (pl.strike >= 0 && pl.t - pl.strike > pl.strikeWidth + .03) pl.strike = -1;
      // Damper: sustained playing stops the string once the release is over;
      // staccato stops it after the short stroke.
      const stopped = ac.artic < 3 && (released || ac.artic === 2 && pt > .12 + Math.min(attack, .02));
      const dampTarget = stopped && ac.model !== 4 ? pl.damped : 1;
      pl.damp += .002 * (dampTarget - pl.damp);
      pl.hz += elAcHzK * (pl.target * pl.vibFactor - pl.hz);
      const white = elAcWhite(pl);
      let value;
      switch (ac.model) {
        case 0: value = elAcoustic.acBowed.call(this, pl, pt, white, direction * pulse, vs, mask, w); break;
        case 1: value = elAcoustic.acReed.call(this, pl, pt, white, pulse, vs, mask, w); break;
        case 2: value = elAcoustic.acFlute.call(this, pl, pt, white, pulse, vs, mask, w); break;
        case 3: value = elAcoustic.acBrass.call(this, pl, pt, white, pulse, vs, mask, w); break;
        case 4: value = elAcoustic.acBowedMetal.call(this, pl, pt, white, direction * pulse, vs, w); break;
        default: value = elAcoustic.acPrepared.call(this, pl, pt, white, vs, mask, w);
      }
      if (!Number.isFinite(value)) {
        // A model that ran away starts over silent.
        pl.line1?.fill(0); pl.line2?.fill(0); pl.modes?.fill(0); pl.ap.fill(0); pl.mState.fill(0); pl.disp.fill(0);
        pl.lp = pl.lp2 = pl.dcX = pl.dcY = pl.out = pl.lipY1 = pl.lipY2 = pl.mass = pl.bell = pl.bell2 = pl.muteA = pl.muteB = pl.m1 = pl.m2 = 0;
        value = 0;
      }
      // Wind instruments: softer breath, softer note.
      value *= ac.model >= 1 && ac.model <= 3 ? pl.scale * (.25 + .75 * p.acPressure * vs) : pl.scale;
      left += value * (1 - pl.pan);
      right += value * (1 + pl.pan);
    }
    ac.w = (w + 1) & mask;
    const players = Math.sqrt(ac.count);
    const gain = elAcModelGain[ac.model] / players;
    left *= gain;
    right *= gain;
    // Body: one modal body per channel (one for a solo).
    if (ac.bodyModes) {
      const mix = p.acBodyMix, bodyGain = elAcBodyGain[ac.body];
      left = (1 - mix) * left + mix * bodyGain * elAcoustic.acBody.call(this, 0, left);
      right = ac.stereo ? (1 - mix) * right + mix * bodyGain * elAcoustic.acBody.call(this, 1, right) : left;
    } else if (!ac.stereo) right = left;
    // Drive (shared with the Siren & Riser).
    if (p.acDrive > 0) {
      const g = ac.driveGain, trim = ac.driveTrim;
      const dl = g * left, dr = g * right;
      left = elRsShape(ac.driveType, dl, ac.shapeL) * trim;
      right = elRsShape(ac.driveType, dr, ac.shapeR) * trim;
      ac.shapeL = dl;
      ac.shapeR = dr;
    }
    const level = ac.level;
    const width = ac.stereo ? p.acWidth : 0;
    this.side = .5 * (left - right) * width * level;
    const out = .5 * (left + right) * level;
    // Energy for the end of the voice.
    if (!gate) {
      if (Math.abs(out) + Math.abs(this.side) < 3e-5) ac.quiet++;
      else ac.quiet = 0;
    }
    return out;
  },

  /** The strike, pluck or knock that starts a note (or a tremolo stroke). */
  acOnset(pl, pt, vs) {
    const p = this.p, ac = this.ac;
    if (ac.artic < 3 && !(ac.model === 5 && ac.artic !== 0)) return;
    const knock = ac.artic === 4;
    pl.strike = pl.t - drumSeconds;
    // Harder and shorter with brightness; a knock is harder still.
    pl.strikeWidth = knock ? .00018 + .0006 * (1 - p.acBright) : .0004 + .0035 * (1 - p.acBright) ** 2;
    pl.strikeAmp = (.35 + .65 * p.acPressure) * vs;
  },

  acBowed(pl, pt, white, stroke, vs, mask, w) {
    const p = this.p, ac = this.ac;
    const period = sampleRate / pl.hz - pl.comp;
    const beta = pl.beta;
    const neck = elAcRead(pl.line1, mask, w, Math.max(1.5, period * (1 - beta)), pl.ap, 0);
    const bridge = elAcRead(pl.line2, mask, w, Math.max(1.5, period * beta), pl.ap, 1);
    // Bridge reflection: low-pass loss of the string.
    const pole = pl.pole;
    pl.lp = (1 - pole) * bridge + pole * pl.lp;
    const bridgeReflection = -pl.lp * pl.gain * pl.damp;
    const nutReflection = -neck;
    // Bow: speed sets the level, force the friction slope; rosin adds grain.
    const speed = (.03 + .22 * p.acSpeed) * pl.env * vs * stroke * (1 + .12 * p.acNoise * white);
    // The bow bites in with more force; the Helmholtz motion it starts then
    // holds over a wide range of force.
    const force = p.acPressure * (.75 + .25 * vs) + (1 - p.acPressure) * .7 * pl.bite;
    const dv = speed - (bridgeReflection + nutReflection);
    let bowing = pl.env > .0005 ? dv * elAcBow(dv, 5 - 4.6 * force) * Math.min(1, pl.env * 20) : 0;
    // The bow's hair has a width: it rounds the corner of the stick-slip.
    pl.lp2 += pl.aux * (bowing - pl.lp2);
    bowing = pl.lp2;
    // Pizzicato and col legno inject a force at the bow point.
    let strike = elAcStrikeForce(pl, pl.t);
    if (ac.artic === 4) strike *= .6;
    pl.line1[w] = Math.tanh(bridgeReflection + bowing + strike);
    pl.line2[w] = Math.tanh(nutReflection + bowing + strike);
    let out = bridge;
    // Col legno: the wood of the bow clicks.
    if (ac.artic === 4 && pl.t < .004) out += .4 * pl.strikeAmp * white * (1 - pl.t / .004);
    return out;
  },

  acReed(pl, pt, white, pulse, vs, mask, w) {
    const p = this.p, ac = this.ac;
    const growl = elAcoustic.acGrowl.call(this, pl, white);
    const blow = .5 + .38 * p.acPressure * vs;
    const breath = pl.env * pulse * blow * (1 + .3 * p.acNoise * white) * growl;
    // The reed speaks while breath times its stiffness stays inside a window
    // (measured for both bores): below it stays silent, above it the reed
    // closes. Reed and pressure move the tone inside that window, from soft
    // to buzzing, so no setting chokes the instrument.
    const window = (.15 + .6 * p.acReed + .2 * p.acPressure * vs) * .07;
    const pole = pl.pole;
    const strike = elAcStrikeForce(pl, pl.t);
    let out;
    if (ac.bore === 0) {
      // Clarinet: one bore, inverting reflection at the bell.
      const bore = elAcRead(pl.line1, mask, w, Math.max(1.5, .5 * sampleRate / pl.hz - pl.comp), pl.ap, 0);
      pl.lp = (1 - pole) * bore + pole * pl.lp;
      const reflection = -.95 * pl.lp * pl.damp;
      const diff = reflection - breath;
      const table = elClamp(.7 - (.205 + window) / blow * diff, -1, 1);
      pl.line1[w] = Math.tanh(breath + diff * table + strike);
      out = bore;
    } else {
      // Saxophone: a conical bore as two lines on either side of the reed.
      const total = Math.max(3, sampleRate / pl.hz - pl.comp);
      const position = .4 + .15 * p.acPosition;
      const a = elAcRead(pl.line1, mask, w, Math.max(1.5, total * (1 - position)), pl.ap, 0);
      const b = elAcRead(pl.line2, mask, w, Math.max(1.5, total * position), pl.ap, 1);
      pl.lp = (1 - pole) * a + pole * pl.lp;
      const temp = -.95 * pl.lp * pl.damp;
      out = temp - b;
      const diff = breath - out;
      const table = elClamp(.7 + (.235 + window) / blow * diff, -1, 1);
      pl.line2[w] = temp;
      pl.line1[w] = Math.tanh(breath - diff * table - temp + strike);
    }
    if (ac.artic === 4 && pl.t < .003) out += .3 * pl.strikeAmp * white;
    return out;
  },

  acFlute(pl, pt, white, pulse, vs, mask, w) {
    const p = this.p, ac = this.ac;
    const growl = elAcoustic.acGrowl.call(this, pl, white);
    const breath = pl.env * pulse * (.5 + .5 * p.acPressure * vs) * growl;
    // Open pipe: one round trip per period, its open ends low-pass the wave.
    const bore = elAcRead(pl.line1, mask, w, Math.max(2, sampleRate / pl.hz * pl.bore - pl.comp), pl.ap, 0);
    const pole = pl.pole;
    pl.lp = (1 - pole) * bore + pole * pl.lp;
    let temp = pl.lp * pl.damp;
    const dc = temp - pl.dcX + elAcDcFlute * pl.dcY;
    pl.dcX = temp;
    pl.dcY = dc;
    temp = dc;
    // Jet (after Verge): the air in the pipe deflects the jet, which reaches
    // the edge after its travel time and splits there (tanh). The travel
    // time falls with the jet speed (here softened, so the pressure stays a
    // dynamic): blown harder or with a shorter jet the flute overblows to its
    // upper registers.
    const turbulence = breath * (.01 + .08 * p.acNoise) * white;
    const jet = elAcRead(pl.line2, mask, w, Math.max(1.5, pl.jet * sampleRate / pl.hz), pl.ap, 1);
    pl.line2[w] = temp + turbulence;
    const excite = breath * Math.tanh(1.5 * jet + .03);
    pl.line1[w] = .85 * temp + .3 * excite + elAcStrikeForce(pl, pl.t);
    let out = bore + (.4 + 2 * p.acNoise) * turbulence;
    if (ac.artic === 4 && pl.t < .003) out += .3 * pl.strikeAmp * white;
    return out;
  },

  acBrass(pl, pt, white, pulse, vs, mask, w) {
    const p = this.p, ac = this.ac;
    const growl = elAcoustic.acGrowl.call(this, pl, white);
    const breath = pl.env * pulse * (.35 + .6 * p.acPressure * vs) * (1 + .1 * p.acNoise * white) * growl;
    const bore = elAcRead(pl.line1, mask, w, Math.max(2, 2 * sampleRate / (pl.hz * pl.bore)), pl.ap, 0);
    const mouth = .3 * breath, borePressure = .85 * bore * pl.damp;
    const y = pl.lipG * (mouth - borePressure) - pl.lipA1 * pl.lipY1 - pl.lipA2 * pl.lipY2;
    pl.lipY2 = pl.lipY1;
    pl.lipY1 = y;
    let open = y * y;
    if (open > 1) open = 1;
    const value = open * mouth + (1 - open) * borePressure + elAcStrikeForce(pl, pl.t);
    const dc = value - pl.dcX + elAcDcBrass * pl.dcY;
    pl.dcX = value;
    pl.dcY = dc;
    pl.line1[w] = Math.tanh(dc);
    // Bell: radiates the highs, more of them the louder it is played.
    pl.bell += elAcBellK * (bore - pl.bell);
    let out = bore + (.4 + 1.6 * p.acBright) * (.3 + breath) * (bore - pl.bell);
    // Mute: a straight mute leaves a narrow band around 1.7 kHz.
    if (p.acMute > 0) {
      const g = elAcMuteG, k = 1 / 1.8;
      const v1 = (pl.muteA + g * (out - pl.muteB)) / (1 + g * (g + k));
      const v2 = pl.muteB + g * v1;
      pl.muteA = 2 * v1 - pl.muteA;
      pl.muteB = 2 * v2 - pl.muteB;
      out += p.acMute * (2.4 * k * v1 - out);
    }
    if (ac.artic === 4 && pl.t < .003) out += .3 * pl.strikeAmp * white;
    return out;
  },

  acBowedMetal(pl, pt, white, stroke, vs, w) {
    const p = this.p, ac = this.ac, mmask = ac.mmask, count = pl.mCount;
    const lines = pl.modes, size = elAcModeSize;
    let velocity = 0;
    for (let k = 0; k < count; k++) {
      const offset = k * size;
      // Allpass read from this mode's segment of the line.
      const d = pl.mDelay[k];
      let m = Math.floor(d - .5);
      if (m < 1) m = 1;
      const f = d - m, a = (1 - f) / (1 + f);
      const y = a * lines[offset + ((w - m) & mmask)] + lines[offset + ((w - m - 1) & mmask)] - a * pl.ap[4 + k];
      pl.ap[4 + k] = y;
      pl.mOut[k] = y;
      velocity += pl.mWeight[k] * y;
    }
    // Velocity barely touches the bow (a slow, light bow would not make the
    // metal sing at all); it sets the level of the note instead.
    const speed = (.02 + .12 * p.acSpeed) * pl.env * (.85 + .15 * vs) * stroke * (1 + .15 * p.acNoise * white);
    const dv = speed - .999 * velocity;
    const force = p.acPressure;
    let input = pl.env > .0005 ? dv * elAcBow(dv, 10 - 8.5 * force) * Math.min(1, pl.env * 20) * 1.5 : 0;
    // The bow catches with a short scrape at its onset and at every stroke.
    const caught = pl.t - pl.caught;
    if (caught < .03 && pl.env > .0005) input += (.003 + .01 * p.acPressure) * white * (1 - caught / .03);
    input += elAcStrikeForce(pl, pl.t) * .25;
    let out = 0;
    for (let k = 0; k < count; k++) {
      const s = 4 * k, x = input * pl.mWeight[k] + pl.mGain[k] * pl.mOut[k];
      const y = pl.mB0[k] * (x - pl.mState[s + 1]) - pl.mA1[k] * pl.mState[s + 2] - pl.mA2[k] * pl.mState[s + 3];
      pl.mState[s + 1] = pl.mState[s];
      pl.mState[s] = x;
      pl.mState[s + 3] = pl.mState[s + 2];
      pl.mState[s + 2] = y;
      lines[k * size + (w & mmask)] = Math.tanh(y);
      out += y * pl.mWeight[k];
    }
    out *= .3 + .7 * vs;
    if (ac.artic === 4 && pl.t < .002) out += .2 * pl.strikeAmp * white;
    return out;
  },

  acPrepared(pl, pt, white, vs, mask, w) {
    const p = this.p, ac = this.ac;
    const period = Math.max(4, sampleRate / pl.hz - pl.comp);
    const at = .06 + .88 * p.acPrepPos;
    const toPrep = elAcRead(pl.line1, mask, w, Math.max(1.5, period * at), pl.ap, 0);
    const amount = p.acPrepAmount;
    let joined = toPrep, buzz = 0;
    switch (ac.prep) {
      case 0: {
        // Bolt: its mass low-passes the wave, four allpasses disperse it.
        pl.mass += pl.aux * (toPrep - pl.mass);
        let x = toPrep + .2 * amount * (pl.mass - toPrep);
        const a = -.7 * amount;
        for (let j = 0; j < 4; j++) {
          const y = a * x + pl.disp[2 * j] - a * pl.disp[2 * j + 1];
          pl.disp[2 * j] = x;
          pl.disp[2 * j + 1] = y;
          x = y;
        }
        joined = x;
        break;
      }
      case 1:
        // Rubber: soaks up the highs and some of the energy.
        pl.mass += pl.aux * (toPrep - pl.mass);
        joined = pl.mass * pl.rubber;
        break;
      case 2: {
        // Rattle: above its gap the nut hits the string and buzzes.
        const gap = .015 + .2 * (1 - amount), excess = Math.abs(toPrep) - gap;
        if (excess > 0) {
          pl.rattle += .3 * (excess - pl.rattle);
          joined = toPrep - Math.sign(toPrep) * excess * .6;
        } else pl.rattle *= .995;
        buzz = pl.rattle * white * 2.5 * amount;
        joined += buzz * .5;
        break;
      }
      default: {
        // Paper: a light, continuous buzz on the louder half of each swing.
        const gap = .005 + .08 * (1 - amount), excess = Math.abs(toPrep) - gap;
        if (excess > 0) {
          joined = toPrep - Math.sign(toPrep) * excess * .35;
          buzz = excess * white * 1.2 * amount;
          joined += buzz;
        }
      }
    }
    const toBridge = elAcRead(pl.line2, mask, w, Math.max(1.5, period * (1 - at)), pl.ap, 1);
    pl.line2[w] = joined;
    const pole = pl.pole;
    pl.lp = (1 - pole) * toBridge + pole * pl.lp;
    let loop = pl.lp * pl.gain * pl.damp;
    // DC blocker in the loop: the e-bow would otherwise lift a constant offset.
    const dc = loop - pl.dcX + elAcDcA * pl.dcY;
    pl.dcX = loop;
    pl.dcY = dc;
    loop = dc;
    // E-bow (legato): the magnet pushes the string while the note is held.
    if (ac.artic === 0) {
      // It makes up the loop's loss at the fundamental and adds up to 90 dB
      // per second; the tanh holds the swing, a little noise starts it.
      const push = pl.env * (.4 + .6 * p.acPressure) * vs;
      const lift = (1 + (1 / pl.loop - 1) * Math.min(1, 3 * push)) * Math.exp(pl.liftK * push);
      loop = Math.tanh(1.6 * loop * lift) / 1.6 + .03 * white * Math.max(0, 1 - pt * 20);
    }
    // Hammer or pluck at the strike position: the comb of the position.
    const position = Math.max(1, period * (.04 + .4 * p.acPosition));
    const excitation = elAcStrikeForce(pl, pl.t) - elAcStrikeForce(pl, pl.t - position / sampleRate);
    pl.line1[w] = loop + excitation;
    return toBridge + buzz * .4;
  },

  /** Growl or flutter tongue: the player hums into the instrument. */
  acGrowl(pl, white) {
    const amount = this.p.acGrowl;
    if (amount <= 0) return 1;
    pl.growl += 27 * drumSeconds;
    pl.growlNoise += elAcGrowlK * (white - pl.growlNoise);
    return 1 + amount * .7 * (.6 * Math.sin(drumTau * pl.growl) + 4 * pl.growlNoise);
  },

  /** One modal body channel. */
  acBody(channel, x) {
    const ac = this.ac, base = channel * elAcBodyCount, xs = 2 * channel;
    const x2 = ac.bodyX[xs + 1], diff = x - x2;
    ac.bodyX[xs + 1] = ac.bodyX[xs];
    ac.bodyX[xs] = x;
    let sum = 0;
    for (let k = 0; k < ac.bodyModes; k++) {
      const j = base + k, s = 2 * j;
      const y = ac.bodyB0[j] * diff - ac.bodyA1[j] * ac.bodyY[s] - ac.bodyA2[j] * ac.bodyY[s + 1];
      ac.bodyY[s + 1] = ac.bodyY[s];
      ac.bodyY[s] = y;
      sum += ac.bodyG[j] * y;
    }
    return sum;
  },

  done(t) {
    const ac = this.ac;
    if (this.release < 0) return false;
    const finished = ac.quiet > .05 * sampleRate || t - this.release > 40;
    if (finished) this.dsp.dispose.call(this);
    return finished;
  },

  dispose() {
    const ac = this.ac;
    if (!ac || ac.disposed) return;
    ac.disposed = true;
    for (const pl of ac.players) {
      elAcRelease(pl.line1);
      elAcRelease(pl.line2);
      elAcRelease(pl.modes);
      pl.line1 = pl.line2 = pl.modes = null;
    }
  },
};
`;
