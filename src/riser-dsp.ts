import { BEATS_PER_BAR, RISER_BARS, RISER_PULSES, RISER_RATES, riserCurve, riserGate, riserPulse } from "./riser";

/* Siren & Riser voice DSP, loaded into the Elektron worklet. Per sample:
   progress and cycle phases advance in beats at the current tempo, the
   shared curve sets pitch, filter, timbre, volume and width; a stack of up
   to nine detuned oscillators spread in stereo, a mono sub and decorrelated
   noise pass a stereo filter and an antialiased drive. A 25 Hz high-pass
   keeps a falling sub out of the inaudible range.

   The per-sample code allocates nothing: the voice state has a fixed shape
   and the oscillator state lives in typed arrays. */
export const riserDsp = `
const elRsBars = ${JSON.stringify(RISER_BARS)};
const elRsRates = ${JSON.stringify(RISER_RATES)};
const elRsPulses = ${JSON.stringify(RISER_PULSES)};
const elRsBeatsPerBar = ${BEATS_PER_BAR};
const elRsCurve = ${riserCurve.toString()};
const elRsGate = ${riserGate.toString()};
const elRsPulse = ${riserPulse.toString()};
const elRsMaxVoices = 9;
// Unison: stereo position and detune share of each voice, the center first.
const elRsPan = [0, -1, 1, -.5, .5, -.75, .75, -.25, .25];
const elRsSpread = [0, -1, 1, -.5, .5, -.75, .75, -.25, .25];
const elRsOut = new Float64Array(2);
const elRsSvf = (state, i, x, g, k) => {
  const ic1 = state[i], ic2 = state[i + 1];
  const v1 = (ic1 + g * (x - ic2)) / (1 + g * (g + k));
  const v2 = ic2 + g * v1;
  state[i] = 2 * v1 - ic1;
  state[i + 1] = 2 * v2 - ic2;
  elRsOut[0] = v1;
  elRsOut[1] = v2;
};
// Band-limited sawtooth (PolyBLEP) at phase p (0 … 1) and step dt.
const elRsBlep = (p, dt) => {
  if (p < dt) { const t = p / dt; return t + t - t * t - 1; }
  if (p > 1 - dt) { const t = (p - 1) / dt; return t * t + t + t + 1; }
  return 0;
};
const elRsSaw = (p, dt) => 2 * p - 1 - elRsBlep(p, dt);
// First-order antiderivative antialiasing of the drive shapers.
const elRsLogCosh = (x) => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };
const elRsClipI = (x) => Math.abs(x) <= 1 ? .5 * x * x : Math.abs(x) - .5;
const elRsShape = (type, x, previous) => {
  const d = x - previous;
  if (Math.abs(d) < 1e-5) {
    const m = .5 * (x + previous);
    return type === 0 ? Math.tanh(m) : type === 1 ? elClamp(m, -1, 1) : Math.sin(m);
  }
  return type === 0 ? (elRsLogCosh(x) - elRsLogCosh(previous)) / d
    : type === 1 ? (elRsClipI(x) - elRsClipI(previous)) / d : (Math.cos(previous) - Math.cos(x)) / d;
};
const elRsDb = (db) => 10 ** (db / 20);

const elRiser = {
  prepare() {
    const seed = (this.seed ^ 1103515245) >>> 0 || 99;
    const phases = new Float64Array(2 * elRsMaxVoices);
    // Seeded start phases: the stack does not start as one comb-filtered spike.
    let s = seed;
    for (let i = 0; i < phases.length; i++) { s = drumRandom(s); phases[i] = (s >>> 0) / 4294967296; }
    // Every field exists from the start, so the shape of the state stays fixed.
    this.rs = {
      phase: phases, ratio: new Float64Array(elRsMaxVoices), voices: 1, mode: 0, wave: 0, pulseShape: 0,
      filters: new Float64Array(16), noiseL: .5, noiseR: .5, seedL: seed, seedR: (seed ^ 2654435761) >>> 0 || 7,
      begun: false, x: 0, cycle: 0, pulse: 0, sub: 0, pwm: 0, gate: 1, pulseLevel: 1, ended: -1, done: false,
      shapeL: .5, shapeR: .5, curve: .5, beats: .5, quiet: 0, attack: .5,
    };
    const rs = this.rs;
    rs.noiseL = rs.noiseR = rs.shapeL = rs.shapeR = rs.curve = rs.beats = rs.attack = 0;
  },

  update() {
    const p = this.p, rs = this.rs;
    if (!rs.begun) {
      // Mode, oscillator and unison hold for the whole sound.
      rs.begun = true;
      rs.mode = elClamp(Math.round(p.rsMode), 0, 7);
      rs.wave = elClamp(Math.round(p.rsWave), 0, 4);
      rs.voices = 1 + 2 * elClamp(Math.round(p.rsVoices), 0, 4);
      rs.pulseShape = elClamp(Math.round(p.rsPulseShape), 0, 2);
    }
    for (let v = 0; v < rs.voices; v++) rs.ratio[v] = 2 ** (elRsSpread[v] * p.rsDetune / 1200);
  },

  sample(t) {
    const p = this.p, rs = this.rs, dt = drumSeconds;
    // Progress and cycles in beats at the current tempo.
    const beatsPerSecond = p.tempo / 60;
    const seconds = p.rsSync >= .5 ? p.rsSeconds : elRsBars[elClamp(Math.round(p.rsLength), 0, elRsBars.length - 1)] * elRsBeatsPerBar / beatsPerSecond;
    if (rs.x < 1) rs.x = Math.min(1, rs.x + dt / seconds);
    else if (rs.ended < 0) rs.ended = t;
    const x = rs.x;
    const accel = 2 ** (2 * p.rsAccel * x);
    rs.cycle += elRsRates[elClamp(Math.round(p.rsRate), 0, elRsRates.length - 1)] * accel * beatsPerSecond * dt;
    const curve = elRsCurve(rs.mode, x, rs.cycle, p.rsShape);
    rs.curve = curve;
    rs.pulse += elRsPulses[elClamp(Math.round(p.rsPulseRate), 0, elRsPulses.length - 1)] * 2 ** (2 * p.rsPulseAccel * curve) * beatsPerSecond * dt;
    // Gates and pulses get 1.5 ms edges against clicks.
    const edge = 1 - Math.exp(-dt / .0015);
    rs.gate += edge * (elRsGate(rs.mode, rs.cycle) - rs.gate);
    rs.pulseLevel += edge * (elRsPulse(rs.pulseShape, rs.pulse, p.rsPulseDepth) - rs.pulseLevel);

    // Oscillators.
    const hz = Math.min(drumMaxHz * .5, this.hz * 2 ** ((p.rsTune + p.rsRange * curve) / 12));
    const timbre = elClamp(p.rsTimbre + p.rsTimbreCurve * curve, 0, 1);
    rs.pwm += .7 * dt;
    const pwm = .5 + .42 * timbre * Math.sin(drumTau * rs.pwm);
    const fmIndex = 7 * timbre * Math.min(1, 1500 / hz);
    let left = 0, right = 0;
    for (let v = 0; v < rs.voices; v++) {
      const step = Math.min(.45, hz * rs.ratio[v] * dt);
      let ph = rs.phase[v] + step;
      ph -= Math.floor(ph);
      rs.phase[v] = ph;
      let value;
      if (rs.wave === 0) value = elRsSaw(ph, step);
      else if (rs.wave === 1) {
        // Pulse: from square (timbre 0) to a narrow pulse.
        let other = ph + .5 + .4 * timbre;
        other -= Math.floor(other);
        value = .5 * (elRsSaw(ph, step) - elRsSaw(other, step));
      } else if (rs.wave === 2) {
        // Hoover: a pulse-width modulated saw with a saw an octave below.
        let other = ph + pwm;
        other -= Math.floor(other);
        let low = rs.phase[elRsMaxVoices + v] + .5 * step;
        low -= Math.floor(low);
        rs.phase[elRsMaxVoices + v] = low;
        value = .55 * (elRsSaw(ph, step) - .8 * elRsSaw(other, step)) + .45 * elRsSaw(low, .5 * step);
      } else if (rs.wave === 3) {
        // Sine, rounded towards a square by the timbre: the classic siren tone.
        const drive = 1 + 6 * timbre;
        value = Math.tanh(drive * Math.sin(drumTau * ph)) / Math.tanh(drive);
      } else value = Math.sin(drumTau * ph + fmIndex * Math.sin(drumTau * ph));
      const pan = elRsPan[v];
      left += value * (1 - pan);
      right += value * (1 + pan);
    }
    const norm = .5 * p.rsOsc / Math.sqrt(rs.voices);
    left *= norm;
    right *= norm;
    // Noise: independent per channel, so it is as wide as it can be.
    rs.seedL = drumRandom(rs.seedL);
    rs.seedR = drumRandom(rs.seedR);
    const color = 1 - Math.exp(-drumTau * (400 * 2 ** (5.6 * p.rsNoiseColor)) * dt);
    rs.noiseL += color * (drumWhite(rs.seedL) - rs.noiseL);
    rs.noiseR += color * (drumWhite(rs.seedR) - rs.noiseR);
    const noise = p.rsNoise * (1.3 - .5 * p.rsNoiseColor);
    left += noise * rs.noiseL;
    right += noise * rs.noiseR;

    // Stereo filter, its cutoff carried by the curve.
    const cutoff = elClamp(p.rsCutoff * 2 ** (p.rsFilterRange * curve), 20, 20000);
    const g = elFilterG(cutoff), k = 2 - 1.85 * p.rsReso;
    const type = Math.round(p.rsFilterType);
    elRsSvf(rs.filters, 0, left, g, k);
    let l = type === 2 ? k * elRsOut[0] : type === 3 ? left - k * elRsOut[0] - elRsOut[1] : elRsOut[1];
    elRsSvf(rs.filters, 2, right, g, k);
    let r = type === 2 ? k * elRsOut[0] : type === 3 ? right - k * elRsOut[0] - elRsOut[1] : elRsOut[1];
    if (type === 1) {
      elRsSvf(rs.filters, 4, l, g, 1.4142);
      l = elRsOut[1];
      elRsSvf(rs.filters, 6, r, g, 1.4142);
      r = elRsOut[1];
    }
    // Mono sub an octave below, under the filter.
    rs.sub += .5 * hz * dt;
    rs.sub -= Math.floor(rs.sub);
    const sub = p.rsSub * Math.sin(drumTau * rs.sub);
    l += sub;
    r += sub;
    // Drive: up to +30 dB into the shaper, trimmed back towards unity.
    const type2 = elClamp(Math.round(p.rsDriveType), 0, 2);
    const gain = elRsDb(30 * p.rsDrive) * (type2 === 2 ? .6 : 1);
    const dl = gain * l, dr = gain * r;
    const trim = (type2 === 1 ? .78 : .9) / (1 + .6 * p.rsDrive);
    l = elRsShape(type2, dl, rs.shapeL) * trim;
    r = elRsShape(type2, dr, rs.shapeR) * trim;
    rs.shapeL = dl;
    rs.shapeR = dr;
    // Against a sub that falls below hearing: 25 Hz high-pass on both channels.
    const low = elFilterG(25);
    elRsSvf(rs.filters, 8, l, low, 1.4142);
    l = l - 1.4142 * elRsOut[0] - elRsOut[1];
    elRsSvf(rs.filters, 10, r, low, 1.4142);
    r = r - 1.4142 * elRsOut[0] - elRsOut[1];

    // Amplitude: attack, volume curve, gate of the mode, pulse, release.
    if (rs.attack < 1) rs.attack = Math.min(1, rs.attack + dt / Math.max(dt, p.rsAttack));
    let amp = drumSmooth(rs.attack) * (1 - p.rsAmpCurve * (1 - curve)) * rs.gate * rs.pulseLevel;
    if (rs.ended >= 0) {
      const fade = 1 - (t - rs.ended) / Math.max(.005, p.rsRelease);
      if (fade <= 0) { rs.done = true; amp = 0; } else amp *= fade * fade;
    }
    // Width: the stack's spread, opened further by the curve.
    const width = p.rsWidth * (1 - p.rsWidthCurve * (1 - curve));
    const mid = .5 * (l + r), side = .5 * (l - r) * width;
    const level = 1.4 * elRsDb(p.rsLevel);
    this.side = side * amp * level;
    const out = mid * amp * level;
    if (!Number.isFinite(out) || !Number.isFinite(this.side)) {
      rs.filters.fill(0); rs.shapeL = rs.shapeR = 0; this.side = 0;
      return 0;
    }
    return out;
  },

  done() {
    return this.rs.done;
  },
};
`;
