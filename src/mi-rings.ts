import type { MiCore } from "./mi-core";

/* Rings by Emilie Gillet, MIT license: the modal resonator, the inharmonic
   (dispersive) string, the sympathetic strings with the Western-chords table
   and the string-and-reverb model ("Karplusverb") of rings/dsp, played by
   the module's internal exciter (no audio input). 48 kHz, blocks of 24.

   One PHASE voice is one Rings voice: the polyphony setting (1, 2 or 4)
   gives it the modes, strings and chord table the module would give each
   of its voices, and alternate voices go to the odd and even outputs as on
   the module. Character controls scale or offset coefficients the original
   code computes; at their defaults the original runs. Self-contained: see
   mi-core.ts. */

export type RingsCharacter = Record<string, number>;

export function createMiRings(core: MiCore) {
  const { clamp, semitones, interpolate, softLimit, Svf, DelayLine, DCBlocker, CosineOscillator, FxEngine, ACCURATE, DIRTY, LP } = core;
  type Rng = InstanceType<MiCore["Rng"]>;
  const res = core.resources.rings;
  const SAMPLE_RATE = 48000, BLOCK = 24;
  const A3 = 440 / SAMPLE_RATE;
  const lutStiffness = Float32Array.from(res.lutStiffness);
  const lut4Decades = Float32Array.from(res.lut4Decades);
  const lutSvfShift = Float32Array.from(res.lutSvfShift);
  const MAX_MODES = 64, NUM_CHORDS = 11;
  // A fixed spread of ±1 per mode for the "Mode detune" character control.
  const DETUNE_PATTERN = Float64Array.from({ length: MAX_MODES }, (_, i) => ((i * 0.6180339887) % 1) * 2 - 1);
  const CHORDS: number[][][] = [
    [[-12, 0, 0.01, 0.02, 0.03, 11.98, 11.99, 12], [-12, 0, 3, 3.01, 7, 9.99, 10, 19], [-12, 0, 3, 3.01, 7, 11.99, 12, 19],
      [-12, 0, 3, 3.01, 7, 13.99, 14, 19], [-12, 0, 3, 3.01, 7, 16.99, 17, 19], [-12, 0, 6.98, 6.99, 7, 12, 18.99, 19],
      [-12, 0, 3.99, 4, 7, 16.99, 17, 19], [-12, 0, 3.99, 4, 7, 13.99, 14, 19], [-12, 0, 3.99, 4, 7, 11.99, 12, 19],
      [-12, 0, 3.99, 4, 7, 10.99, 11, 19], [-12, 0, 4.99, 5, 7, 11.99, 12, 17]],
    [[-12, 0, 0.01, 12], [-12, 3, 7, 10], [-12, 3, 7, 12], [-12, 3, 7, 14], [-12, 3, 7, 17], [-12, 7, 12, 19],
      [-12, 4, 7, 17], [-12, 4, 7, 14], [-12, 4, 7, 12], [-12, 4, 7, 11], [-12, 5, 7, 12]],
    [[0, -12], [0, 0.01], [0, 2], [0, 3], [0, 4], [0, 5], [0, 7], [0, 10], [0, 11], [0, 12], [-12, 12]],
    [[0, -12], [0, 0.01], [0, 2], [0, 3], [0, 4], [0, 5], [0, 7], [0, 10], [0, 11], [0, 12], [-12, 12]],
  ];
  const MODEL_GAINS = [1.4, 1.4, 1.0, 1.4]; // modal, string, sympathetic, string and reverb
  const LFO_FREQUENCIES = [0.5, 0.4, 0.35, 0.23, 0.211, 0.2, 0.171, 0];

  /* ------------------------------------------------------- modal resonator */
  class Resonator {
    frequency = 220 / SAMPLE_RATE; structure = 0.25; brightness = 0.5; damping = 0.3; position = 0.999;
    previousPosition = 0; resolution = MAX_MODES; hfDamping = 0; detune = 0;
    g = new Float64Array(MAX_MODES); r = new Float64Array(MAX_MODES); h = new Float64Array(MAX_MODES);
    s1 = new Float64Array(MAX_MODES); s2 = new Float64Array(MAX_MODES);
    amplitudes = new CosineOscillator();
    setResolution(resolution: number) { resolution -= resolution & 1; this.resolution = Math.min(resolution, MAX_MODES); }
    computeFilters() {
      let stiffness = interpolate(lutStiffness, this.structure, 256);
      let harmonic = this.frequency, stretch = 1;
      let q = 500 * interpolate(lut4Decades, this.damping, 256);
      let attenuation = 1 - this.structure;
      attenuation *= attenuation; attenuation *= attenuation; attenuation *= attenuation;
      const brightness = this.brightness * (1 - 0.2 * attenuation);
      // Character "High-frequency damping" only moves the Q loss per mode.
      const qBrightness = clamp(brightness - this.hfDamping, 0, 1);
      let qLoss = qBrightness * (2 - qBrightness) * 0.85 + 0.15;
      const qLossDampingRate = this.structure * (2 - this.structure) * 0.1;
      let modes = 0;
      for (let i = 0; i < Math.min(MAX_MODES, this.resolution); i++) {
        let f = harmonic * stretch;
        if (this.detune) f *= semitones(this.detune * DETUNE_PATTERN[i] * 0.5);
        if (f >= 0.49) f = 0.49; else modes = i + 1;
        const g = core.tan(f, core.FAST), r = 1 / (1 + f * q);
        this.g[i] = g; this.r[i] = r; this.h[i] = 1 / (1 + r * g + g * g);
        stretch += stiffness;
        stiffness *= stiffness < 0 ? 0.93 : 0.98;
        qLoss += qLossDampingRate * (1 - qLoss);
        harmonic += this.frequency;
        q *= qLoss;
      }
      return modes;
    }
    process(input: Float32Array, out: Float32Array, aux: Float32Array, size: number) {
      const modes = this.computeFilters();
      let position = this.previousPosition;
      const dPosition = (this.position - position) / size;
      const { g, r, h, s1, s2 } = this, a = this.amplitudes;
      for (let n = 0; n < size; n++) {
        position += dPosition;
        a.init(position);
        const x = input[n] * 0.125;
        let odd = 0, even = 0;
        for (let i = 0; i < modes;) {
          let gi = g[i], hp = (x - r[i] * s1[i] - gi * s1[i] - s2[i]) * h[i], bp = gi * hp + s1[i];
          s1[i] = gi * hp + bp; s2[i] = gi * bp + gi * bp + s2[i];
          odd += a.next() * bp;
          i++;
          gi = g[i]; hp = (x - r[i] * s1[i] - gi * s1[i] - s2[i]) * h[i]; bp = gi * hp + s1[i];
          s1[i] = gi * hp + bp; s2[i] = gi * bp + gi * bp + s2[i];
          even += a.next() * bp;
          i++;
        }
        out[n] = odd; aux[n] = even;
      }
      this.previousPosition = position;
    }
  }

  /* ---------------------------------------------------------------- string */
  class DampingFilter {
    x = 0; xx = 0; brightness = 0; brightnessIncrement = 0; damping = 0; dampingIncrement = 0;
    configure(damping: number, brightness: number, size: number) {
      const step = 1 / size;
      this.dampingIncrement = (damping - this.damping) * step;
      this.brightnessIncrement = (brightness - this.brightness) * step;
    }
    process(x: number) {
      const h0 = (1 + this.brightness) * 0.5, h1 = (1 - this.brightness) * 0.25;
      const y = this.damping * (h0 * this.x + h1 * (x + this.xx));
      this.xx = this.x; this.x = x;
      this.brightness += this.brightnessIncrement;
      this.damping += this.dampingIncrement;
      return y;
    }
  }
  class RingsString {
    frequency = 220 / SAMPLE_RATE; dispersion = 0.25; brightness = 0.5; damping = 0.3; position = 0.8;
    delay: number; clampedPosition = 0; previousDispersion = 0; previousCompensation = 0;
    dispersionNoise = 0; srcPhase = 0; outSample = [0, 0]; auxSample = [0, 0]; curvedBridge = 0;
    string = new DelayLine(2048); stretch = new DelayLine(1024);
    fir = new DampingFilter(); iir = new Svf(); dc = new DCBlocker(1 - 20 / SAMPLE_RATE);
    started = false;
    // Character offsets on the coefficients derived from the dispersion.
    stiffness = 0; allpass = 0; bridge = 0; modulation = 0;
    acScratch = new Float32Array(1);
    constructor(private rng: Rng, private enableDispersion: boolean) { this.delay = 1 / this.frequency; }
    setFrequency(frequency: number, coefficient = 1) {
      // A fresh voice starts at its pitch instead of the module's 220 Hz.
      if (!this.started) { this.started = true; this.frequency = frequency; this.delay = 1 / frequency; return; }
      this.frequency += coefficient * (frequency - this.frequency);
    }
    process(input: Float32Array, out: Float32Array, aux: Float32Array, size: number) {
      const delayTarget = clamp(1 / this.frequency, 4, 2048 - 4);
      let srcRatio = delayTarget * this.frequency;
      if (srcRatio >= 0.9999) { this.srcPhase = 1; srcRatio = 1; }
      const clampedTarget = 0.5 - 0.98 * Math.abs(this.position - 0.5);
      let delay = this.delay, clamped = this.clampedPosition, dispersion = this.previousDispersion;
      const dDelay = (delayTarget - delay) / size, dClamped = (clampedTarget - clamped) / size;
      const dDispersion = (this.dispersion - dispersion) / size;
      const lfDamping = this.damping * (2 - this.damping);
      const rt60 = 0.07 * semitones(lfDamping * 96) * SAMPLE_RATE;
      const rt60Base = Math.max(-120 * delayTarget / srcRatio / rt60, -127);
      let dampingCoefficient = semitones(rt60Base);
      let brightness = this.brightness * this.brightness;
      const noiseFilter = semitones((this.brightness - 1) * 48);
      let dampingCutoff = Math.min(24 + this.damping * this.damping * 48 + this.brightness * this.brightness * 24, 84);
      let dampingF = Math.min(this.frequency * semitones(dampingCutoff), 0.499);
      if (this.damping >= 0.95) {
        const toInfinite = 20 * (this.damping - 0.95);
        dampingCoefficient += toInfinite * (1 - dampingCoefficient);
        brightness += toInfinite * (1 - brightness);
        dampingF += toInfinite * (0.4999 - dampingF);
        dampingCutoff += toInfinite * (128 - dampingCutoff);
      }
      this.fir.configure(dampingCoefficient, brightness, size);
      this.iir.setFQ(dampingF, 0.5, ACCURATE);
      let compensation = this.previousCompensation;
      const dCompensation = (1 - interpolate(lutSvfShift, dampingCutoff, 1) - compensation) / size;
      for (let n = 0; n < size; n++) {
        this.srcPhase += srcRatio;
        if (this.srcPhase > 1) {
          this.srcPhase -= 1;
          // The interpolators advance with each string sample, as in the original.
          delay += dDelay; clamped += dClamped; compensation += dCompensation;
          if (this.enableDispersion) dispersion += dDispersion;
          let d = delay;
          const combDelay = d * clamped;
          d *= compensation;
          d -= 1;
          let s: number;
          if (this.enableDispersion) {
            let noise = 2 * this.rng.float() - 1;
            noise *= 1 / (0.2 + noiseFilter);
            this.dispersionNoise += noiseFilter * (noise - this.dispersionNoise);
            let stretchPoint = dispersion <= 0 ? 0 : dispersion * (2 - dispersion) * 0.475;
            let noiseAmount = dispersion > 0.75 ? 4 * (dispersion - 0.75) : 0;
            let bridgeCurving = dispersion < 0 ? -dispersion : 0;
            if (this.stiffness) stretchPoint = clamp(stretchPoint + 0.475 * this.stiffness, 0, 0.475);
            // "Dispersion" needs an allpass section to act on: it opens one
            // where STRUCTURE (or the stiffness) leaves none.
            if (this.allpass) stretchPoint = Math.max(stretchPoint, 0.15 * Math.abs(this.allpass));
            if (this.modulation) noiseAmount = clamp(noiseAmount + this.modulation, 0, 1);
            if (this.bridge) bridgeCurving = clamp(bridgeCurving + this.bridge, 0, 1);
            noiseAmount = noiseAmount * noiseAmount * 0.025;
            const acBlocking = bridgeCurving;
            bridgeCurving = bridgeCurving * bridgeCurving * 0.01;
            let apGain = -0.618 * dispersion / (0.15 + Math.abs(dispersion));
            if (this.allpass) apGain = clamp(apGain - 0.618 * this.allpass, -0.8, 0.8);
            let fm = 1;
            fm += this.dispersionNoise * noiseAmount;
            fm -= this.curvedBridge * bridgeCurving;
            d *= fm;
            const apDelay = d * stretchPoint, mainDelay = d - apDelay;
            if (apDelay >= 4 && mainDelay >= 4) {
              s = this.string.readHermite(mainDelay);
              s = this.stretch.allpass(s, apDelay, apGain);
            } else s = this.string.readHermite(d);
            const ac = this.acScratch;
            ac[0] = s;
            this.dc.process(ac, 1);
            s += acBlocking * (ac[0] - s);
            const value = Math.abs(s) - 0.025, sign = s > 0 ? 1 : -1.5;
            this.curvedBridge = (Math.abs(value) + value) * sign;
          } else s = this.string.readHermite(d);
          s += input[n];
          s = this.fir.process(s);
          s = this.iir.process(s, LP);
          this.string.push(s);
          this.outSample[1] = this.outSample[0]; this.auxSample[1] = this.auxSample[0];
          this.outSample[0] = s;
          this.auxSample[0] = this.string.read(combDelay);
        }
        out[n] += this.outSample[1] + (this.outSample[0] - this.outSample[1]) * this.srcPhase;
        aux[n] += this.auxSample[1] + (this.auxSample[0] - this.auxSample[1]) * this.srcPhase;
      }
      this.delay = delay; this.clampedPosition = clamped; this.previousDispersion = dispersion; this.previousCompensation = compensation;
    }
  }

  class Plucker {
    svf = new Svf(); comb = new DelayLine(256); remaining = 0; period = 0; gain = 0;
    trigger(frequency: number, cutoff: number, position: number) {
      const ratio = position * 0.9 + 0.05;
      let period = 1 / frequency * ratio;
      this.remaining = Math.trunc(period);
      while (period >= 255) period *= 0.5;
      this.period = period;
      this.gain = (1 - position) * 0.8;
      this.svf.setFQ(Math.min(cutoff, 0.499), 1, DIRTY);
    }
    process(rng: Rng, out: Float32Array, size: number) {
      for (let i = 0; i < size; i++) {
        let x = 0;
        if (this.remaining) { x = 2 * rng.float() - 1; --this.remaining; }
        out[i] = x + this.gain * this.comb.read(this.period);
        this.comb.push(out[i]);
      }
      this.svf.block(out, out, size, LP);
    }
  }

  /* ---------------------------------------------------------------- reverb */
  class Reverb {
    engine = new FxEngine(32768, false, [150, 214, 319, 527, 2182, 2690, 4501, 2525, 2197, 6312]);
    lp1 = 0; lp2 = 0;
    constructor() { this.engine.setLfo(0, 0.5 / 48000); this.engine.setLfo(1, 0.3 / 48000); this.engine.clear(); }
    process(left: Float32Array, right: Float32Array, size: number, amount: number, time: number, lp: number, modulation: number) {
      const e = this.engine, kap = 0.625, gain = 0.2;
      let lp1 = this.lp1, lp2 = this.lp2;
      for (let i = 0; i < size; i++) {
        e.start();
        e.readValue(left[i] + right[i], gain);
        e.read(0, -1, kap); e.writeAllPass(0, 0, -kap);
        e.read(1, -1, kap); e.writeAllPass(1, 0, -kap);
        e.read(2, -1, kap); e.writeAllPass(2, 0, -kap);
        e.read(3, -1, kap); e.writeAllPass(3, 0, -kap);
        const apout = e.take(1);
        e.load(apout);
        e.interpolate(9, 6261, 1, 50 * modulation, time);
        lp1 = e.lp(lp1, lp);
        e.read(4, -1, -kap); e.writeAllPass(4, 0, kap);
        e.read(5, -1, kap); e.writeAllPass(5, 0, -kap);
        e.write(6, 0, 2);
        let wet = e.take(0);
        left[i] += (wet - left[i]) * amount;
        e.load(apout);
        e.interpolate(6, 4460, 0, 40 * modulation, time);
        lp2 = e.lp(lp2, lp);
        e.read(7, -1, kap); e.writeAllPass(7, 0, -kap);
        e.read(8, -1, -kap); e.writeAllPass(8, 0, kap);
        e.write(9, 0, 2);
        wet = e.take(0);
        right[i] += (wet - right[i]) * amount;
      }
      this.lp1 = lp1; this.lp2 = lp2;
    }
  }

  /** rings/dsp/limiter.h: one gain for both outputs. */
  class StereoLimiter {
    peak = 0.5;
    process(l: Float32Array, r: Float32Array, size: number, preGain: number) {
      for (let i = 0; i < size; i++) {
        const lp = l[i] * preGain, rp = r[i] * preGain;
        const peak = Math.max(Math.abs(lp), Math.abs(rp), Math.abs(rp - lp));
        const error = peak - this.peak;
        this.peak += (error > 0 ? 0.05 : 0.00002) * error;
        const gain = this.peak <= 1 ? 1 : 1 / this.peak;
        l[i] = softLimit(lp * gain * 0.8);
        r[i] = softLimit(rp * gain * 0.8);
      }
    }
  }

  const squash = (x: number) => {
    if (x < 0.5) { x *= 2; x *= x; x *= x; x *= x; x *= x; return x * 0.5; }
    x = 2 - 2 * x; x *= x; x *= x; x *= x; x *= x;
    return 1 - 0.5 * x;
  };
  /** Part::ComputeSympatheticStringsNotes with the "String detune" scale. */
  function sympatheticNotes(tonic: number, note: number, parameter: number, polyphony: number, detune: number, out: Float64Array, count: number) {
    const notes = [tonic, note - 12, note - 7.01955, note, note + 7.01955, note + 12, note + 19.01955, note + 24, note + 24];
    const detunings = [0.013, 0.011, 0.007, 0.017];
    if (parameter >= 2) {
      const chord = CHORDS[polyphony - 1][Math.trunc(parameter - 2)];
      for (let i = 0; i < count; i++) {
        const interval = chord[i], whole = Math.round(interval);
        out[i] = (detune === 1 ? interval : whole + (interval - whole) * detune) + note;
      }
      return;
    }
    const detuned = (count - 1) >> 1, first = count - detuned;
    for (let i = 0; i < first; i++) {
      let n = 3;
      if (i !== 0) { n = parameter * 7; parameter += (1 - parameter) * 0.2; }
      const ni = Math.trunc(n), nf = squash(n - ni);
      const a = notes[ni], b = notes[ni + 1];
      out[i] = a + (b - a) * nf;
      if (i + first < count) out[i + first] = out[i] + detunings[i & 3] * detune;
    }
  }
  const dust = (rng: Rng, frequency: number) => { const u = rng.float(); return u < frequency ? u / frequency : 0; };

  class RingsVoice {
    readonly blockSize = BLOCK; readonly sampleRate = SAMPLE_RATE; readonly mono = false;
    polyphony: number; resonator?: Resonator; strings: RingsString[] = []; lfos: InstanceType<typeof CosineOscillator>[] = [];
    plucker = new Plucker(); excitationFilter = new Svf(); dcBlocker = new DCBlocker(1 - 10 / SAMPLE_RATE);
    reverb?: Reverb; limiter = new StereoLimiter();
    input = new Float32Array(BLOCK); sympatheticInput = new Float32Array(BLOCK); burst = new Float32Array(BLOCK);
    outBuffer = new Float32Array(BLOCK); auxBuffer = new Float32Array(BLOCK); out = new Float32Array(BLOCK); aux = new Float32Array(BLOCK);
    frequencies = new Float64Array(8); chord = 0; strummed = false;
    constructor(public machine: number, polyphony: number, private slot: number, private rng: Rng, private extra: Rng) {
      this.polyphony = polyphony;
      if (machine === 0) {
        this.resonator = new Resonator();
        this.resonator.setResolution(64 / polyphony - 4);
      } else {
        const dispersion = machine === 1 || machine === 3;
        // Only the strings renderStrings() plays; the LFOs are read by slot.
        const strings = machine === 2 ? 2 * 4 / polyphony : 1;
        for (let i = 0; i < 8; i++) {
          if (i < strings) this.strings.push(new RingsString(rng, dispersion));
          const lfo = new CosineOscillator();
          lfo.init(BLOCK / SAMPLE_RATE * LFO_FREQUENCIES[i]);
          this.lfos.push(lfo);
        }
        if (machine === 3) this.reverb = new Reverb();
      }
    }
    /** Whether the voice may end once silent: not while dust excites it. */
    decays(c: RingsCharacter, gate: boolean) { return !(this.machine === 0 && (c.rmdMode ?? 0) >= 0.5 && gate); }

    render(hz: number, gate: boolean, structure: number, brightness: number, damping: number, position: number,
      c: RingsCharacter, left: Float32Array, right: Float32Array) {
      const size = BLOCK, P = this.polyphony;
      structure = clamp(structure, 0, 0.9995); brightness = clamp(brightness, 0, 1);
      damping = clamp(damping, 0, 1); position = clamp(position, 0, 1);
      // Note-on strums the voice once (the module's trigger input).
      const strum = gate && !this.strummed;
      if (gate) this.strummed = true;
      // Tonic and note: without a V/OCT cable the module plays its tonic, so
      // the played pitch is the tonic and the note offset is 0.
      const pitch = 69 + 12 * Math.log2(Math.max(hz, 1) / 440);
      const frequency = semitones(pitch - 69) * A3;
      const level = c.rgLevel ?? 1;
      const exciteBrightness = clamp(brightness + (c.rmdBright ?? 0), 0, 1);
      const cutoff = (this.machine === 0 ? exciteBrightness : brightness) * (2 - (this.machine === 0 ? exciteBrightness : brightness));
      const filterCutoff = Math.min(frequency * semitones((cutoff - 0.5) * 96), 0.499);
      this.excitationFilter.setFQ(filterCutoff, 1.5, DIRTY);
      const input = this.input;
      const continuous = this.machine === 0 && (c.rmdMode ?? 0) >= 0.5;
      if (continuous && gate) {
        // Continuous excitation: the dust generator of Plaits' modal voice.
        const density = exciteBrightness * exciteBrightness;
        const dustF = 0.00005 + 0.99995 * density * density;
        for (let i = 0; i < size; i++) input[i] = dust(this.extra, dustF) * (4 - dustF * 3) * level;
      } else input.fill(0);
      const out = this.out, aux = this.aux;
      out.fill(0); aux.fill(0);
      if (this.machine === 0) this.renderModal(strum && !continuous, frequency, structure, brightness, damping, position, filterCutoff, level, c);
      else this.renderStrings(strum, frequency, pitch, structure, brightness, damping, position, filterCutoff, level, c);
      if (P === 1) { out.set(this.outBuffer); aux.set(this.auxBuffer); }
      else {
        const destination = this.slot & 1 ? aux : out;
        for (let i = 0; i < size; i++) destination[i] += this.outBuffer[i] - this.auxBuffer[i];
      }
      if (this.reverb) {
        for (let i = 0; i < size; i++) {
          const l = out[i], r = aux[i];
          out[i] = l * position + (1 - position) * r;
          aux[i] = r * position + (1 - position) * l;
        }
        // Character: offsets of the coupled reverb's amount, decay and damping.
        const amount = clamp(0.1 + damping * 0.5 + 0.5 * (c.rkvAmount ?? 0), 0, 1);
        const time = clamp(0.35 + 0.63 * damping + 0.3 * (c.rkvDecay ?? 0), 0, 0.99);
        const lp = clamp(0.3 + brightness * 0.6 - 0.3 * (c.rkvDamp ?? 0), 0.05, 1);
        this.reverb.process(out, aux, size, amount, time, lp, c.rkvMod ?? 1);
        for (let i = 0; i < size; i++) aux[i] = -aux[i];
      }
      this.limiter.process(out, aux, size, MODEL_GAINS[this.machine]);
      // Output mix (odd ↔ even, 0.5 = both as on a single cable) and stereo
      // spread (odd to the left, even to the right).
      const m = c.rgOutMix ?? 0.5, spread = c.rgStereo ?? 0;
      const gOdd = Math.min(1, 2 * (1 - m)), gEven = Math.min(1, 2 * m);
      for (let i = 0; i < size; i++) {
        const odd = clamp(out[i], -1, 1) * gOdd, even = clamp(aux[i], -1, 1) * gEven;
        left[i] = odd + even * (1 - spread);
        right[i] = even + odd * (1 - spread);
      }
    }

    renderModal(strum: boolean, frequency: number, structure: number, brightness: number, damping: number, position: number,
      filterCutoff: number, level: number, c: RingsCharacter) {
      const input = this.input;
      if (strum) input[0] += 0.25 * semitones(filterCutoff * filterCutoff * 24) / filterCutoff * level;
      this.excitationFilter.block(input, input, BLOCK, LP);
      const r = this.resonator!;
      r.frequency = frequency; r.structure = structure; r.brightness = brightness * brightness;
      r.position = position; r.damping = damping;
      r.hfDamping = c.rmdHf ?? 0; r.detune = c.rmdDetune ?? 0;
      r.process(input, this.outBuffer, this.auxBuffer, BLOCK);
    }

    renderStrings(strum: boolean, frequency: number, pitch: number, structure: number, brightness: number, damping: number,
      position: number, filterCutoff: number, level: number, c: RingsCharacter) {
      const P = this.polyphony, size = BLOCK, input = this.input;
      const sympathetic = this.machine === 2;
      let count = 1;
      const frequencies = this.frequencies;
      if (sympathetic) {
        count = 2 * 4 / P;
        let parameter = structure;
        if ((c.rsyMode ?? 0) >= 0.5) {
          // Western chords: STRUCTURE picks one of the eleven chords.
          const value = structure * (NUM_CHORDS - 1);
          const hysteresis = value - this.chord > 0 ? -0.1 : 0.1;
          this.chord = clamp(Math.trunc(value + hysteresis + 0.5), 0, NUM_CHORDS - 1);
          parameter = 2 + this.chord;
        }
        sympatheticNotes(pitch, pitch, parameter, P, c.rsyDetune ?? 1, frequencies, count);
        for (let i = 0; i < count; i++) frequencies[i] = semitones(frequencies[i] - 69) * A3;
      } else frequencies[0] = frequency;
      const gain = 1 / Math.sqrt(count * 2);
      for (let i = 0; i < size; i++) input[i] *= gain;
      this.excitationFilter.block(input, input, size, LP);
      if (strum) this.plucker.trigger(frequency, filterCutoff * 8, position);
      this.plucker.process(this.rng, this.burst, size);
      for (let i = 0; i < size; i++) input[i] += this.burst[i] * level;
      this.dcBlocker.process(input, size);
      this.outBuffer.fill(0); this.auxBuffer.fill(0);
      const dispersion = structure < 0.24 ? (structure - 0.24) * 4.166 : structure > 0.26 ? (structure - 0.26) * 1.35135 : 0;
      const voice = this.slot % P;
      for (let string = 0; string < count; string++) {
        const index = voice + string * P;
        const s = this.strings[string];
        const lfo = this.lfos[index].next();
        let b = brightness, d = damping, pos = position, glide = 1, source = input;
        if (this.machine === 3) d *= 2 - d;
        if (string > 0) {
          b *= 2 - b; b *= 2 - b;
          d = 0.7 + damping * 0.27;
          const amount = (0.5 - Math.abs(0.5 - position)) * 0.9;
          pos = position + lfo * amount;
          glide = semitones((b - 1) * 36);
          source = this.sympatheticInput;
        }
        s.dispersion = dispersion;
        s.setFrequency(frequencies[string], glide);
        // Character "High-frequency damping" (sympathetic strings) lowers the
        // brightness of the strings' loss filters.
        s.brightness = sympathetic ? clamp(b - (c.rsyHf ?? 0), 0, 1) : b;
        s.position = pos;
        s.damping = d + (string / count) * (0.95 - d);
        if (this.machine === 1) {
          s.stiffness = c.rstStiff ?? 0; s.allpass = c.rstDisp ?? 0; s.bridge = c.rstBridge ?? 0; s.modulation = c.rstMod ?? 0;
        }
        s.process(source, this.outBuffer, this.auxBuffer, size);
        if (string === 0) {
          // Character "Resonance level": the coupling into the other strings.
          const coupling = 0.2 / count * (c.rsyResonance ?? 1);
          for (let i = 0; i < size; i++) this.sympatheticInput[i] = coupling * (this.outBuffer[i] - this.auxBuffer[i]);
        }
      }
    }
  }

  return { RingsVoice, SAMPLE_RATE, BLOCK, NUM_CHORDS };
}
export type MiRings = ReturnType<typeof createMiRings>;
