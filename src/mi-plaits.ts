import type { MiCore } from "./mi-core";
import type { ModuleTable } from "./mi-table";

/* Plaits (firmware 1.2) by Emilie Gillet, MIT license: wave terrain, speech,
   modal resonator, granular formant, particle noise, granular cloud and
   wavetable, ported from plaits/dsp. The module runs at 48 kHz in blocks of 12 samples;
   MiHost resamples to the context rate.

   Additional character controls only expose coefficients the original code
   already computes; at their default values every engine renders the
   original algorithm. Their randomness comes from a second generator so the
   original random sequence stays the same. Self-contained: see mi-core.ts. */

/** Values of one block: the original Plaits parameters plus the machine's
 * character controls (keys of MI_CONTROLS). */
export type PlaitsParameters = {
  trigger: number; note: number; timbre: number; morph: number; harmonics: number; accent: number;
  c: Record<string, number>;
};

export function createMiPlaits(core: MiCore) {
  const { clamp, semitones, interpolate, thisBlep, nextBlep, Svf, OnePole, Limiter, HysteresisQuantizer, FxEngine, CosineOscillator, DIRTY, FAST, LP, BP, HP } = core;
  type Rng = InstanceType<MiCore["Rng"]>;
  const res = core.resources.plaits;
  const SAMPLE_RATE = 48000, BLOCK = 12;
  // a0 for an emulation that runs at exactly 48 kHz (the module corrects
  // for its real clock of 47872.34 Hz).
  const A0 = (440 / 8) / SAMPLE_RATE;
  const MAX_FREQUENCY = 0.25, MIN_FREQUENCY = 0.000001;
  const TRIGGER_LOW = 0, TRIGGER_RISING_EDGE = 1, TRIGGER_UNPATCHED = 2, TRIGGER_HIGH = 4;
  void TRIGGER_LOW; void TRIGGER_HIGH;
  const lutSine = Float32Array.from(res.lutSine);
  const lutStiffness = Float32Array.from(res.lutStiffness);
  const integratedWaves = core.int16(res.integratedWaves);
  const excitationPulse = core.int8(res.lpcExcitationPulse);

  const noteToFrequency = (note: number) => A0 * 0.25 * semitones(clamp(note - 9, -128, 127));
  /** Sine(): wraps the phase like InterpolateWrap (positive phases). */
  const sine = (phase: number) => {
    phase -= Math.trunc(phase);
    const index = phase * 512, i = Math.trunc(index), f = index - i;
    return lutSine[i] + (lutSine[i + 1] - lutSine[i]) * f;
  };
  const sineRaw = (phase: number) => lutSine[phase >>> 23];

  /** FastSineOscillator: "magic circle" sine with quadrature output. */
  class FastSine {
    x = 1; y = 0; epsilon = 0; amplitude = 0;
    setPhase(phase: number) { this.x = Math.cos(2 * Math.PI * phase); this.y = -Math.sin(2 * Math.PI * phase); }
    static fast2Sin(f: number) { const fp = f * Math.PI; return fp * (2 - (2 * 0.96 / 6) * fp * fp); }
    /** mode 0 = normal, 1 = additive, 2 = quadrature. */
    render(frequency: number, amplitude: number, out: Float32Array, out2: Float32Array | null, size: number, mode: number) {
      if (frequency >= 0.25) { frequency = 0.25; amplitude = 0; } else amplitude *= 1 - frequency * 4;
      let e = this.epsilon, a = this.amplitude;
      const de = (FastSine.fast2Sin(frequency) - e) / size, da = (amplitude - a) / size;
      let x = this.x, y = this.y;
      const norm = x * x + y * y;
      if (norm <= 0.5 || norm >= 2) { const scale = 1 / Math.sqrt(norm); x *= scale; y *= scale; }
      for (let i = 0; i < size; i++) {
        e += de; a += da;
        x += e * y;
        y -= e * x;
        if (mode === 1) out[i] += a * x;
        else if (mode === 0) out[i] = x;
        else { out[i] = x * a; out2![i] = y * a; }
      }
      this.x = x; this.y = y; this.epsilon = e; this.amplitude = a;
    }
  }

  /* =========================================================== wave terrain */
  const squash = (x: number, a: number) => { x *= a; return x / (1 + Math.abs(x)); };
  function terrainWT(x: number, y: number, bank: number) {
    const tableSize = 128, full = 132, waves = 64;
    let sample = (y + 1) * 0.5 * tableSize, wt = (x + 1) * 0.5 * (waves - 1);
    sample = clamp(sample, 0, tableSize); wt = clamp(wt, 0, waves - 1);
    const si = Math.trunc(sample), sf = sample - si;
    const wi = Math.min(Math.trunc(wt), waves - 2), wf = wt - wi;
    const scale = 1 / 1024;
    const integrated = (offset: number) => {
      const a = integratedWaves[offset + si], b = integratedWaves[offset + si + 1], c = integratedWaves[offset + si + 2];
      return (b - a) + (c - b - b + a) * sf;
    };
    const first = (bank * waves + wi) * full;
    const a = integrated(first), b = integrated(first + full);
    return (a + (b - a) * wf) * scale;
  }
  function terrain(x: number, y: number, index: number) {
    const k = 4;
    switch (index) {
      case 0: return (squash(sine(k + x * 1.273), 2) - sine(k + y * (x + 1.571) * 0.637)) * 0.57;
      case 1: { const xy = x * y; return sine(k + sine(k + (x + y) * 0.637) / (0.2 + xy * xy) * 0.159); }
      case 2: { const xy = x * y; return sine(k + sine(k + 2.387 * xy) / (0.350 + xy * xy) * 0.159); }
      case 3: { const xy = x * y, xys = (x - 0.25) * (y + 0.25); return sine(k + xy / (2 + Math.abs(5 * xys)) * 6.366); }
      case 4: return sine(0.159 / (0.170 + Math.abs(y - 0.25)) + 0.477 / (0.350 + Math.abs((x + 0.5) * (y + 1.5))) + k);
      case 5: case 6: case 7: return terrainWT(x, y, 2 - (index - 5));
    }
    return 0;
  }
  class WaveTerrainEngine {
    path = new FastSine(); offset = 0; terrain = 0;
    pathX = new Float32Array(BLOCK * 2); pathY = new Float32Array(BLOCK * 2);
    start(c: Record<string, number>) { this.path.setPhase(c.ptwPhase ?? 0); }
    render(p: PlaitsParameters, out: Float32Array, aux: Float32Array, size: number) {
      const c = p.c, oversampling = 2, kScale = 1 / oversampling;
      const f0 = noteToFrequency(p.note);
      const attenuation = Math.max(1 - 8 * f0, 0);
      const radius = 0.1 + 0.9 * p.timbre * attenuation * (2 - attenuation);
      this.path.render(f0 * kScale, radius, this.pathX, this.pathY, size * oversampling, 2);
      // Character: ellipse, rotation and a vertical offset of the path.
      const ellipse = c.ptwEllipse ?? 0, rotation = c.ptwRotate ?? 0, yOffset = c.ptwY ?? 0, depth = c.ptwDepth ?? 1;
      const rx = 1 - Math.max(0, -ellipse) * 0.95, ry = 1 - Math.max(0, ellipse) * 0.95;
      const cos = Math.cos(2 * Math.PI * rotation), sin = Math.sin(2 * Math.PI * rotation);
      const shaped = ellipse !== 0 || rotation !== 0 || yOffset !== 0;
      let offset = this.offset, z = this.terrain;
      const offsetTarget = clamp(1.9 * p.morph - 1 + (c.ptwX ?? 0), -1, 1);
      const terrainTarget = Math.min(p.harmonics * 1.05, 1) * (8 - 1.0001);
      const dOffset = (offsetTarget - offset) / size, dTerrain = (terrainTarget - z) / size;
      let ij = 0;
      for (let i = 0; i < size; i++) {
        offset += dOffset; z += dTerrain;
        const zi = Math.trunc(z), zf = z - zi;
        let outS = 0, auxS = 0;
        for (let j = 0; j < oversampling; j++) {
          let px = this.pathX[ij], py = this.pathY[ij];
          ++ij;
          if (shaped) {
            px *= rx; py *= ry;
            const rotatedX = px * cos - py * sin, rotatedY = px * sin + py * cos;
            px = rotatedX; py = rotatedY * (1 - Math.abs(yOffset)) + yOffset;
          }
          const x = px * (1 - Math.abs(offset)) + offset, y = py;
          const z0 = terrain(x, y, zi), z1 = terrain(x, y, zi + 1);
          const height = (z0 + (z1 - z0) * zf) * depth;
          outS += height;
          auxS += y + height;
        }
        out[i] = kScale * outS;
        // A deeper terrain than the module's can turn the phase back beyond 0.
        const turn = 1 + 0.5 * kScale * auxS;
        aux[i] = sine(turn < 0 ? turn + 4 : turn);
      }
      this.offset = offset; this.terrain = z;
    }
  }

  /* ================================================================= speech */
  /** Oscillator<OSCILLATOR_SHAPE_IMPULSE_TRAIN> of plaits/dsp/oscillator. */
  class ImpulseTrain {
    phase = 0.5; nextSample = 0; lp = 1; hp = 0; frequency = 0.001;
    render(frequency: number, out: Float32Array, size: number) {
      frequency = clamp(frequency, MIN_FREQUENCY, MAX_FREQUENCY);
      let f = this.frequency;
      const df = (frequency - f) / size;
      let next = this.nextSample;
      for (let i = 0; i < size; i++) {
        let current = next;
        next = 0;
        f += df;
        this.phase += f;
        if (this.phase >= 1) {
          this.phase -= 1;
          const t = this.phase / f;
          current -= thisBlep(t);
          next -= nextBlep(t);
        }
        next += this.phase;
        this.lp += 0.25 * ((this.hp - current) - this.lp);
        out[i] = 4 * this.lp;
        this.hp = current;
      }
      this.nextSample = next;
      this.frequency = f;
    }
  }
  // NaiveSpeechSynth: five phonemes × five registers × five formants (frequency, amplitude).
  const NAIVE_PHONEMES = [
    [[74,255,83,114,97,90,98,90,100,25],[75,255,84,128,100,114,101,101,103,20],[76,255,85,128,100,18,102,16,104,3],[79,255,85,161,101,25,104,4,110,0],[79,255,85,128,101,6,106,25,110,0]],
    [[67,255,91,64,98,90,101,64,102,32],[67,255,92,51,99,64,103,51,105,25],[69,255,93,51,100,32,102,25,103,25],[67,255,91,16,100,8,103,4,110,0],[65,255,95,25,101,45,105,2,110,0]],
    [[59,255,92,8,99,40,102,20,104,10],[61,255,94,45,101,32,103,25,105,8],[60,255,93,16,101,16,104,4,105,4],[65,255,92,25,100,8,105,4,110,0],[60,255,96,64,101,12,106,12,110,1]],
    [[67,255,78,72,98,22,99,25,101,2],[67,255,79,80,99,64,101,64,102,12],[68,255,79,80,100,12,102,20,103,5],[69,255,79,90,101,40,104,10,110,0],[69,255,79,72,101,20,106,20,110,0]],
    [[65,255,74,25,98,6,100,10,101,4],[65,255,74,25,100,36,101,51,103,12],[66,255,75,25,100,18,102,8,104,5],[63,255,77,64,99,8,104,2,110,0],[63,255,77,40,100,4,106,2,110,0]],
  ];
  class NaiveSpeechSynth {
    pulse = new ImpulseTrain(); clickDuration = 0;
    filters = [new Svf(), new Svf(), new Svf(), new Svf(), new Svf()];
    coloration = new Svf();
    colorationHz = -1;
    render(click: boolean, frequency: number, phoneme: number, register: number, brightness: number,
      excitation: Float32Array, output: Float32Array, size: number) {
      // Character "Voice brightness" moves the pulse coloration (800 Hz).
      const hz = 800 * Math.pow(2, 2 * brightness);
      if (hz !== this.colorationHz) { this.colorationHz = hz; this.coloration.setFQ(hz / SAMPLE_RATE, 0.5, DIRTY); }
      if (click) this.clickDuration = Math.trunc(SAMPLE_RATE * 0.05);
      this.clickDuration -= Math.min(this.clickDuration, size);
      if (this.clickDuration) frequency *= 0.5;
      this.pulse.render(frequency, excitation, size);
      this.coloration.block(excitation, excitation, size, BP);
      for (let i = 0; i < size; i++) excitation[i] *= 4;
      const p = phoneme * (5 - 1.001), r = register * (5 - 1.001);
      const pi = Math.trunc(p), pf = p - pi, ri = Math.trunc(r), rf = r - ri;
      output.fill(0, 0, size);
      for (let i = 0; i < 5; i++) {
        const p0r0 = NAIVE_PHONEMES[pi][ri], p0r1 = NAIVE_PHONEMES[pi][ri + 1];
        const p1r0 = NAIVE_PHONEMES[pi + 1][ri], p1r1 = NAIVE_PHONEMES[pi + 1][ri + 1];
        const fa = p0r0[2 * i] + (p0r1[2 * i] - p0r0[2 * i]) * rf, fb = p1r0[2 * i] + (p1r1[2 * i] - p1r0[2 * i]) * rf;
        let f = fa + (fb - fa) * pf;
        const aa = p0r0[2 * i + 1] + (p0r1[2 * i + 1] - p0r0[2 * i + 1]) * rf;
        const ab = p1r0[2 * i + 1] + (p1r1[2 * i + 1] - p1r0[2 * i + 1]) * rf;
        const a = (aa + (ab - aa) * pf) / 256;
        if (f >= 160) f = 160;
        f = A0 * semitones(f - 33);
        if (this.clickDuration && i === 0) f *= 0.5;
        this.filters[i].setFQ(f, 20, DIRTY);
        this.filters[i].add(excitation, output, size, BP, a);
      }
    }
  }

  // SAMSpeechSynth: 9 vowels and 8 consonants (+ guard), 3 formants each.
  const SAM_PHONEMES = [
    [60,15,90,13,200,1],[40,13,114,12,139,6],[33,14,155,12,209,7],[22,13,189,10,247,8],[51,15,99,12,195,1],
    [29,13,65,8,180,0],[13,12,103,3,182,0],[20,15,114,3,213,0],[13,7,164,3,222,14],[13,9,121,9,254,0],
    [40,12,112,10,114,5],[24,13,54,8,157,0],[33,14,155,12,166,7],[36,14,83,8,249,1],[40,14,114,12,139,6],
    [13,5,58,5,182,5],[13,7,164,10,222,14],[13,7,164,10,222,14],
  ];
  const SAM_AMPLITUDE = [0.03125000, 0.03756299, 0.04515131, 0.05427259, 0.06523652, 0.07841532, 0.09425646, 0.11329776,
    0.13618570, 0.16369736, 0.19676682, 0.23651683, 0.28429697, 0.34172946, 0.41076422, 0.49374509];
  class SAMSpeechSynth {
    phase = 0; frequency = 0; pulseNext = 0; pulseLp = 0;
    formantPhase = new Uint32Array(3); consonantSamples = 0; consonantIndex = 0;
    formantFrequency = new Uint32Array(3); formantAmplitude = new Float64Array(3);
    interpolatePhonemes(phoneme: number, shift: number) {
      const pi = Math.trunc(phoneme), pf = phoneme - pi;
      const a = SAM_PHONEMES[pi], b = SAM_PHONEMES[pi + 1];
      shift = 1 + shift * 2.5;
      for (let i = 0; i < 3; i++) {
        const f = (a[2 * i] + (b[2 * i] - a[2 * i]) * pf) * 8 * shift * 4294967296 / SAMPLE_RATE;
        this.formantFrequency[i] = f >>> 0;
        const a1 = SAM_AMPLITUDE[a[2 * i + 1]], a2 = SAM_AMPLITUDE[b[2 * i + 1]];
        this.formantAmplitude[i] = a1 + (a2 - a1) * pf;
      }
    }
    render(consonant: boolean, frequency: number, vowel: number, shift: number, brightness: number,
      excitation: Float32Array, output: Float32Array, size: number) {
      if (frequency >= 0.0625) frequency = 0.0625;
      if (consonant) {
        this.consonantSamples = Math.trunc(SAMPLE_RATE * 0.05);
        const r = Math.trunc((vowel + 3 * frequency + 7 * shift) * 8);
        this.consonantIndex = r % 8;
      }
      this.consonantSamples -= Math.min(this.consonantSamples, size);
      const phoneme = this.consonantSamples ? this.consonantIndex + 9 : vowel * (9 - 1.0001);
      this.interpolatePhonemes(phoneme, shift);
      const ff = this.formantFrequency, fp = this.formantPhase, fa = this.formantAmplitude;
      // Character "Voice brightness": the excitation's one-pole coefficient.
      const lpScale = 16 * Math.pow(2, 2 * brightness);
      let f = this.frequency;
      const df = (frequency - f) / size;
      let pulseNext = this.pulseNext;
      for (let i = 0; i < size; i++) {
        let pulseThis = pulseNext;
        pulseNext = 0;
        f += df;
        this.phase += f;
        if (this.phase >= 1) {
          this.phase -= 1;
          const t = this.phase / f;
          fp[0] = t * ff[0]; fp[1] = t * ff[1]; fp[2] = t * ff[2];
          pulseThis -= thisBlep(t);
          pulseNext -= nextBlep(t);
        } else {
          fp[0] += ff[0]; fp[1] += ff[1]; fp[2] += ff[2];
        }
        pulseNext += this.phase;
        const d = pulseThis - 0.5 - this.pulseLp;
        this.pulseLp += Math.min(lpScale * f, 1) * d;
        excitation[i] = d;
        let s = sineRaw(fp[0]) * fa[0] + sineRaw(fp[1]) * fa[1] + sineRaw(fp[2]) * fa[2];
        s *= 1 - this.phase;
        output[i] = s;
      }
      this.frequency = f;
      this.pulseNext = pulseNext;
    }
  }

  // LPC frames are stored as 12 numbers: energy, period, k0 … k9.
  const FRAME = 12;
  const LPC_PHONEMES = Float64Array.from(res.lpcPhonemes);
  const ENERGY = [0x00, 0x02, 0x03, 0x04, 0x05, 0x07, 0x0a, 0x0f, 0x14, 0x20, 0x29, 0x39, 0x51, 0x72, 0xa1, 0xff];
  const PERIOD = [0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 45,
    47, 49, 51, 53, 54, 57, 59, 61, 63, 66, 69, 71, 73, 77, 79, 81, 85, 87, 92, 95, 99, 102, 106, 110, 115, 119, 123, 128, 133, 138, 143, 149, 154, 160];
  const K0 = [-32064, -31872, -31808, -31680, -31552, -31424, -31232, -30848, -30592, -30336, -30016, -29696, -29376, -28928, -28480, -27968,
    -26368, -24256, -21632, -18368, -14528, -10048, -5184, 0, 5184, 10048, 14528, 18368, 21632, 24256, 26368, 27968];
  const K1 = [-20992, -19328, -17536, -15552, -13440, -11200, -8768, -6272, -3712, -1088, 1536, 4160, 6720, 9216, 11584, 13824,
    15936, 17856, 19648, 21248, 22656, 24000, 25152, 26176, 27072, 27840, 28544, 29120, 29632, 30080, 30464, 32384];
  const K2 = [-110, -97, -83, -70, -56, -43, -29, -16, -2, 11, 25, 38, 52, 65, 79, 92];
  const K3 = [-82, -68, -54, -40, -26, -12, 1, 15, 29, 43, 57, 71, 85, 99, 113, 126];
  const K4 = [-82, -70, -59, -47, -35, -24, -12, -1, 11, 23, 34, 46, 57, 69, 81, 92];
  const K5 = [-64, -53, -42, -31, -20, -9, 3, 14, 25, 36, 47, 58, 69, 80, 91, 102];
  const K6 = [-77, -65, -53, -41, -29, -17, -5, 7, 19, 31, 43, 55, 67, 79, 90, 102];
  const K7 = [-64, -40, -16, 7, 31, 55, 79, 102];
  const K8 = [-64, -44, -24, -4, 16, 37, 57, 77];
  const K9 = [-51, -33, -15, 4, 22, 32, 59, 77];
  type Bank = { frames: Float64Array; count: number; words: Int32Array };
  // Decoded word banks are shared by every voice of the worklet.
  const banks: (Bank | undefined)[] = [];
  function decodeBank(index: number): Bank {
    const cached = banks[index];
    if (cached) return cached;
    const data = core.bytes(res.lpcBanks[index]);
    const frames: number[] = [], words: number[] = [];
    let p = 0, available = 0, bits = 0;
    const reverse = (b: number) => {
      b = ((b >> 4) | (b << 4)) & 255;
      b = (((b & 0xcc) >> 2) | ((b & 0x33) << 2)) & 255;
      return (((b & 0xaa) >> 1) | ((b & 0x55) << 1)) & 255;
    };
    const getBits = (n: number) => {
      let shift = n;
      if (n > available) {
        bits = (bits << available) & 0xffff;
        shift -= available;
        bits |= reverse(data[p++] ?? 0);
        available += 8;
      }
      bits = (bits << shift) & 0xffff;
      const result = (bits >> 8) & 0xff;
      bits &= 0xff;
      available -= n;
      return result;
    };
    while (p < data.length) {
      words.push(frames.length / FRAME);
      available = 0; bits = 0;
      const frame = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (;;) {
        const energy = getBits(4);
        if (energy === 0) frame[0] = 0;
        else if (energy === 0xf) { while (available) getBits(1); break; }
        else {
          frame[0] = ENERGY[energy];
          const repeat = getBits(1);
          frame[1] = PERIOD[getBits(6)];
          if (!repeat) {
            frame[2] = K0[getBits(5)]; frame[3] = K1[getBits(5)]; frame[4] = K2[getBits(4)]; frame[5] = K3[getBits(4)];
            if (frame[1]) {
              frame[6] = K4[getBits(4)]; frame[7] = K5[getBits(4)]; frame[8] = K6[getBits(4)];
              frame[9] = K7[getBits(3)]; frame[10] = K8[getBits(3)]; frame[11] = K9[getBits(3)];
            }
          }
        }
        frames.push(...frame);
      }
    }
    words.push(frames.length / FRAME);
    const bank = { frames: Float64Array.from(frames), count: frames.length / FRAME, words: Int32Array.from(words) };
    banks[index] = bank;
    return bank;
  }

  class LPCSpeechSynth {
    phase = 0; frequency = 0.0125; noiseEnergy = 0; pulseEnergy = 0; nextSample = 0; pulseIndex = 0;
    k = new Float64Array(10); s = new Float64Array(11); e = new Float64Array(11);
    constructor(private rng: Rng, private extra: Rng) {}
    render(prosody: number, pitchShift: number, breath: number, excitation: Float32Array, output: Float32Array, offset: number) {
      const baseF0 = 100 / 8000;
      const d = this.frequency - baseF0;
      const f = clamp((baseF0 + d * prosody) * pitchShift, 0, 0.5);
      const k = this.k, s = this.s, e = this.e;
      let next = this.nextSample;
      this.phase += f;
      let current = next;
      next = 0;
      if (this.phase >= 1) {
        this.phase -= 1;
        const resetTime = this.phase / f;
        const resetSample = Math.trunc(32 * resetTime);
        let discontinuity = 0;
        if (this.pulseIndex < 640) {
          this.pulseIndex -= resetSample;
          discontinuity = excitationPulse[this.pulseIndex] / 128 * this.pulseEnergy;
        }
        current += -discontinuity * thisBlep(resetTime);
        next += -discontinuity * nextBlep(resetTime);
        this.pulseIndex = resetSample;
      }
      e[10] = this.rng.sample() > 0 ? this.noiseEnergy : -this.noiseEnergy;
      // Character "Breathiness": noise under voiced frames.
      if (breath > 0) e[10] += (this.extra.sample() > 0 ? 0.5 : -0.5) * breath * this.pulseEnergy;
      if (this.pulseIndex < 640) {
        next += excitationPulse[this.pulseIndex] / 128 * this.pulseEnergy;
        this.pulseIndex += 32;
      }
      e[10] += current;
      e[10] *= 1.5;
      for (let i = 9; i >= 0; i--) e[i] = e[i + 1] - k[i] * s[i];
      e[0] = clamp(e[0], -2, 2);
      for (let i = 9; i >= 1; i--) s[i] = s[i - 1] + k[i - 1] * e[i - 1];
      s[0] = e[0];
      excitation[offset] = e[10];
      output[offset] = e[0];
      this.nextSample = next;
    }
    playFrame(frames: Float64Array, frame: number, interpolate: boolean) {
      const i = Math.trunc(frame);
      // The module reads the frame behind the last one here and multiplies it
      // by 0; in JavaScript that would be NaN and silence the voice.
      this.blend(frames, i, interpolate ? i + 1 : i, interpolate ? frame - i : 0);
    }
    blend(frames: Float64Array, a: number, b: number, t: number) {
      const A = a * FRAME, B = b * FRAME;
      const f1 = frames[A + 1] === 0 ? this.frequency : 1 / frames[A + 1];
      const f2 = frames[B + 1] === 0 ? this.frequency : 1 / frames[B + 1];
      this.frequency = f1 + (f2 - f1) * t;
      const e1 = frames[A] / 256, e2 = frames[B] / 256;
      const n1 = frames[A + 1] === 0 ? e1 : 0, n2 = frames[B + 1] === 0 ? e2 : 0;
      this.noiseEnergy = n1 + (n2 - n1) * t;
      const p1 = frames[A + 1] !== 0 ? e1 : 0, p2 = frames[B + 1] !== 0 ? e2 : 0;
      this.pulseEnergy = p1 + (p2 - p1) * t;
      for (let j = 0; j < 10; j++) {
        const scale = j < 2 ? 32768 : 128;
        const x = frames[A + 2 + j] / scale, y = frames[B + 2 + j] / scale;
        this.k[j] = x + (y - x) * t;
      }
    }
  }
  class LPCSpeechController {
    clockPhase = 0; sample = new Float64Array(2); next = new Float64Array(2); gain = 0;
    synth: LPCSpeechSynth; playbackFrame = -1; lastPlaybackFrame = -1; remaining = 0;
    bank: Bank | null = null; loadedBank = -1;
    tmpExcitation = new Float32Array(1); tmpOutput = new Float32Array(1);
    constructor(rng: Rng, extra: Rng) { this.synth = new LPCSpeechSynth(rng, extra); }
    resetBank() { this.loadedBank = -1; this.bank = null; }
    render(freeRunning: boolean, trigger: boolean, bank: number, frequency: number, prosody: number, speed: number,
      address: number, formantShift: number, gain: number, breath: number, excitation: Float32Array, output: Float32Array, size: number) {
      const rateRatio = semitones((formantShift - 0.5) * 36);
      const rate = rateRatio / 6;
      const pitchShift = frequency / (rateRatio * 100 / SAMPLE_RATE);
      const timeStretch = semitones(-speed * 24 + (formantShift < 0.4 ? (formantShift - 0.4) * -45
        : formantShift > 0.6 ? (formantShift - 0.6) * -45 : 0));
      if (bank !== -1 && bank !== this.loadedBank) {
        this.bank = decodeBank(bank);
        this.loadedBank = bank;
        this.playbackFrame = -1;
        this.lastPlaybackFrame = -1;
      }
      const numFrames = bank === -1 ? 5 : this.bank!.count;
      const frames = bank === -1 ? LPC_PHONEMES : this.bank!.frames;
      if (trigger) {
        if (bank === -1) {
          const r = Math.trunc((address + 3 * formantShift + 7 * frequency) * 8);
          this.playbackFrame = (r % 10) + 5;
          this.lastPlaybackFrame = this.playbackFrame + 1;
        } else {
          const words = this.bank!.words, count = words.length - 1;
          const word = Math.min(Math.trunc(address * count), count - 1);
          this.playbackFrame = words[word];
          this.lastPlaybackFrame = words[word + 1] - 1;
        }
        this.remaining = 0;
      }
      if (this.playbackFrame === -1 && this.remaining === 0) {
        this.synth.playFrame(frames, address * (numFrames - 1.0001), true);
      } else {
        if (this.remaining === 0) {
          this.synth.playFrame(frames, this.playbackFrame, false);
          this.remaining = Math.trunc(SAMPLE_RATE / 40 * timeStretch);
          ++this.playbackFrame;
          if (this.playbackFrame >= this.lastPlaybackFrame) {
            const backToScan = bank === -1 || freeRunning;
            this.playbackFrame = backToScan ? -1 : this.lastPlaybackFrame;
          }
        }
        this.remaining -= Math.min(size, this.remaining);
      }
      let g = this.gain;
      const dg = (gain - g) / size;
      for (let i = 0; i < size; i++) {
        const t0 = this.next[0], t1 = this.next[1];
        let current0 = t0, current1 = t1;
        this.next[0] = 0; this.next[1] = 0;
        this.clockPhase += rate;
        if (this.clockPhase >= 1) {
          this.clockPhase -= 1;
          const resetTime = this.clockPhase / rate;
          this.synth.render(prosody, pitchShift, breath, this.tmpExcitation, this.tmpOutput, 0);
          const d0 = this.tmpExcitation[0] - this.sample[0], d1 = this.tmpOutput[0] - this.sample[1];
          current0 += d0 * thisBlep(resetTime); this.next[0] += d0 * nextBlep(resetTime);
          current1 += d1 * thisBlep(resetTime); this.next[1] += d1 * nextBlep(resetTime);
          this.sample[0] = this.tmpExcitation[0]; this.sample[1] = this.tmpOutput[0];
        }
        this.next[0] += this.sample[0];
        this.next[1] += this.sample[1];
        g += dg;
        excitation[i] = current0 * g;
        output[i] = current1 * g;
      }
      this.gain = g;
    }
  }
  /** The word bank (0–4) of a HARMONICS value, -1 for the vowel modes. */
  function speechWordBank(quantizer: InstanceType<typeof HysteresisQuantizer>, harmonics: number) {
    const group = harmonics * 6;
    return group <= 2 ? -1 : quantizer.process((group - 2) * 0.275) - 1;
  }
  class SpeechEngine {
    naive = new NaiveSpeechSynth(); sam = new SAMSpeechSynth(); lpc: LPCSpeechController;
    quantizer = new HysteresisQuantizer(6, 0.1, false);
    temp0 = new Float32Array(BLOCK); temp1 = new Float32Array(BLOCK);
    enveloped = false;
    constructor(rng: Rng, extra: Rng) { this.lpc = new LPCSpeechController(rng, extra); }
    render(p: PlaitsParameters, out: Float32Array, aux: Float32Array, size: number) {
      const c = p.c;
      const f0 = noteToFrequency(p.note);
      const timbre = clamp(p.timbre + (c.pspFine ?? 0), 0, 1);
      const brightness = c.pspBright ?? 0, breath = c.pspBreath ?? 0;
      const group = p.harmonics * 6;
      // The original compares the whole trigger word with RISING_EDGE, which a
      // patched trigger (rising edge | high) never equals: no click / consonant.
      const click = p.trigger === TRIGGER_RISING_EDGE;
      if (group <= 2) {
        this.enveloped = false;
        let blend = group;
        if (group <= 1) {
          this.naive.render(click, f0, p.morph, timbre, brightness, aux, out, size);
        } else {
          this.lpc.render(!!(p.trigger & TRIGGER_UNPATCHED), !!(p.trigger & TRIGGER_RISING_EDGE), -1, f0, 0, 0,
            p.morph, timbre, 1, breath, aux, out, size);
          blend = 2 - blend;
        }
        this.sam.render(click, f0, p.morph, timbre, brightness, this.temp0, this.temp1, size);
        blend *= blend * (3 - 2 * blend);
        blend *= blend * (3 - 2 * blend);
        for (let i = 0; i < size; i++) {
          aux[i] += (this.temp0[i] - aux[i]) * blend;
          out[i] += (this.temp1[i] - out[i]) * blend;
        }
      } else {
        const bank = speechWordBank(this.quantizer, p.harmonics);
        const replay = bank >= 0 && !(p.trigger & TRIGGER_UNPATCHED);
        this.enveloped = replay;
        // Intonation and speech rate are the FM and MORPH attenuverters of
        // the module, active with a patched trigger.
        const patched = !(p.trigger & TRIGGER_UNPATCHED);
        this.lpc.render(!patched, !!(p.trigger & TRIGGER_RISING_EDGE), bank, f0,
          patched ? c.pspIntonation ?? 0 : 0, patched ? c.pspRate ?? 0 : 0, p.morph, timbre,
          replay ? p.accent : 1, breath, aux, out, size);
      }
    }
  }

  /* ================================================================== modal */
  /** plaits/dsp/physical_modelling/resonator: 24 band-pass modes. */
  class ModalResonator {
    amplitude = new Float64Array(24); s1 = new Float64Array(24); s2 = new Float64Array(24);
    g = new Float64Array(24); rg = new Float64Array(24); h = new Float64Array(24); a = new Float64Array(24);
    position = -1;
    setPosition(position: number) {
      if (position === this.position) return;
      this.position = position;
      const cosine = new CosineOscillator();
      cosine.init(position);
      for (let i = 0; i < 24; i++) this.amplitude[i] = cosine.next() * 0.25;
    }
    process(f0: number, structure: number, brightness: number, damping: number, hfDamping: number,
      input: Float32Array, out: Float32Array, size: number) {
      let stiffness = interpolate(lutStiffness, structure, 64);
      let stretch = 1, compensation = stiffness;
      for (let i = 0; i < 2; i++) { stretch += compensation; compensation *= compensation < 0 ? 0.93 : 0.98; }
      f0 *= 1 / stretch;
      let harmonic = f0, stretchFactor = 1;
      const qSqrt = semitones(damping * 79.7);
      let q = 500 * qSqrt * qSqrt;
      brightness *= 1 - structure * 0.3;
      brightness *= 1 - damping * 0.3;
      // Character "High-frequency damping" only moves the mode-to-mode Q loss.
      const qBrightness = clamp(brightness - hfDamping, 0, 1);
      const qLoss = qBrightness * (2 - qBrightness) * 0.85 + 0.15;
      for (let m = 0; m < 24; m++) {
        let f = harmonic * stretchFactor;
        if (f >= 0.499) f = 0.499;
        const attenuation = 1 - f * 2;
        const g = core.tan(f, FAST), r = 1 / (1 + f * q), h = 1 / (1 + r * g + g * g), rg = r + g;
        this.g[m] = g; this.rg[m] = rg; this.h[m] = h; this.a[m] = this.amplitude[m] * attenuation;
        stretchFactor += stiffness;
        stiffness *= stiffness < 0 ? 0.93 : 0.98;
        harmonic += f0;
        q *= qLoss;
      }
      // Each sample of a mode waits for the one before it, so the processor
      // finishes four modes side by side almost as fast as one. The sum is
      // rounded after every mode, as when they are added one after the other.
      const { g, rg, h, a, s1, s2 } = this, round = Math.fround;
      for (let m = 0; m < 24; m += 4) {
        const n = m + 1, o = m + 2, p = m + 3;
        const gm = g[m], gn = g[n], go = g[o], gp = g[p], rm = rg[m], rn = rg[n], ro = rg[o], rp = rg[p];
        const hm = h[m], hn = h[n], ho = h[o], hp = h[p], am = a[m], an = a[n], ao = a[o], ap = a[p];
        let xm = s1[m], xn = s1[n], xo = s1[o], xp = s1[p], ym = s2[m], yn = s2[n], yo = s2[o], yp = s2[p];
        for (let i = 0; i < size; i++) {
          const x = input[i];
          const um = gm * ((x - rm * xm - ym) * hm), un = gn * ((x - rn * xn - yn) * hn);
          const uo = go * ((x - ro * xo - yo) * ho), up = gp * ((x - rp * xp - yp) * hp);
          const bm = um + xm, bn = un + xn, bo = uo + xo, bp = up + xp;
          xm = um + bm; xn = un + bn; xo = uo + bo; xp = up + bp;
          const vm = gm * bm, vn = gn * bn, vo = go * bo, vp = gp * bp;
          ym = vm + (vm + ym); yn = vn + (vn + yn); yo = vo + (vo + yo); yp = vp + (vp + yp);
          out[i] = round(round(round(out[i] + am * bm) + an * bn) + ao * bo) + ap * bp;
        }
        s1[m] = xm; s1[n] = xn; s1[o] = xo; s1[p] = xp; s2[m] = ym; s2[n] = yn; s2[o] = yo; s2[p] = yp;
      }
    }
  }
  /** ResonatorSvf<1> as a low-pass with gain 1. */
  class ExcitationFilter {
    s1 = 0; s2 = 0;
    process(f: number, q: number, buffer: Float32Array, size: number) {
      const g = core.tan(f, FAST), r = 1 / q, h = 1 / (1 + r * g + g * g), rg = r + g;
      let s1 = this.s1, s2 = this.s2;
      for (let i = 0; i < size; i++) {
        const hp = (buffer[i] - rg * s1 - s2) * h;
        const bp = g * hp + s1;
        s1 = g * hp + bp;
        const lp = g * bp + s2;
        s2 = g * bp + lp;
        buffer[i] = lp;
      }
      this.s1 = s1; this.s2 = s2;
    }
  }
  const dust = (rng: Rng, frequency: number) => {
    const u = rng.float();
    return u < frequency ? u / frequency : 0;
  };
  class ModalEngine {
    excitation = new ExcitationFilter(); resonator = new ModalResonator(); harmonicsLp = NaN;
    temp = new Float32Array(BLOCK);
    constructor(private rng: Rng) {}
    render(p: PlaitsParameters, out: Float32Array, aux: Float32Array, size: number) {
      const c = p.c;
      out.fill(0, 0, size); aux.fill(0, 0, size);
      // Each note is a fresh voice: start the HARMONICS smoothing at its value.
      if (Number.isNaN(this.harmonicsLp)) this.harmonicsLp = p.harmonics;
      this.harmonicsLp += 0.01 * (p.harmonics - this.harmonicsLp);
      const continuous = (c.pmdMode ?? 0) >= 0.5;
      const sustain = continuous, trigger = !continuous && !!(p.trigger & TRIGGER_RISING_EDGE);
      // Character: the excitation level replaces the fixed accent (0.8) of an
      // unpatched LEVEL input; brightness and density get their own offsets.
      const accent = c.pmdLevel ?? p.accent;
      const f0 = noteToFrequency(p.note), structure = this.harmonicsLp;
      let brightness = p.timbre, damping = p.morph;
      const densityBase = clamp(p.timbre + (c.pmdDust ?? 0), 0, 1);
      const density = densityBase * densityBase;
      let exciteBrightness = clamp(p.timbre + (c.pmdBright ?? 0), 0, 1);
      brightness += 0.25 * accent * (1 - brightness);
      exciteBrightness += 0.25 * accent * (1 - exciteBrightness);
      damping += 0.25 * accent * (1 - damping);
      const range = sustain ? 36 : 60;
      const f = sustain ? 4 * f0 : 2 * f0;
      const cutoff = Math.min(f * semitones((exciteBrightness * (2 - exciteBrightness) - 0.5) * range), 0.499);
      const q = sustain ? 0.7 : 1.5;
      const temp = this.temp;
      if (sustain) {
        const dustF = 0.00005 + 0.99995 * density * density;
        for (let i = 0; i < size; i++) temp[i] = dust(this.rng, dustF) * (4 - dustF * 3) * accent;
      } else {
        temp.fill(0, 0, size);
        if (trigger) {
          const attenuation = 1 - damping * 0.5;
          const amplitude = (0.12 + 0.08 * accent) * attenuation;
          temp[0] = amplitude * semitones(cutoff * cutoff * 24) / cutoff;
        }
      }
      this.excitation.process(cutoff, q, temp, size);
      for (let i = 0; i < size; i++) aux[i] += temp[i];
      this.resonator.setPosition(c.pmdPosition ?? 0.015);
      this.resonator.process(f0, structure, brightness, damping, c.pmdHf ?? 0, temp, out, size);
    }
  }

  /* ======================================================= granular formant */
  class Interp {
    value = 0; increment = 0;
    init(state: number, target: number, size: number) { this.value = state; this.increment = (target - state) / size; }
    next() { this.value += this.increment; return this.value; }
    sub(t: number) { return this.value + this.increment * t; }
  }
  class GrainletOscillator {
    carrierPhase = 0; formantPhase = 0; nextSample = 0;
    carrierFrequency = 0; formantFrequency = 0; carrierShape = 0; carrierBleed = 0;
    fm = new Interp(); ff = new Interp(); fs = new Interp(); fb = new Interp();
    static carrier(phase: number, shape: number) {
      shape *= 3;
      const si = Math.trunc(shape);
      let t = 1 - (shape - si);
      if (si === 0) {
        phase = phase * (1 + t * t * t * 15);
        if (phase >= 1) phase = 1;
        phase += 0.75;
      } else if (si === 1) {
        const breakpoint = 0.001 + 0.499 * t * t * t;
        phase = phase < breakpoint ? phase * (0.5 / breakpoint) : 0.5 + (phase - breakpoint) * 0.5 / (1 - breakpoint);
        phase += 0.75;
      } else {
        t = 1 - t;
        phase = 0.25 + phase * (0.5 + t * t * t * 14.5);
        if (phase >= 0.75) phase = 0.75;
      }
      return (sine(phase) + 1) * 0.25;
    }
    static grainlet(carrierPhase: number, formantPhase: number, shape: number, bleed: number) {
      return GrainletOscillator.carrier(carrierPhase, shape) * (sine(formantPhase) + bleed) / (1 + bleed);
    }
    render(carrierFrequency: number, formantFrequency: number, shape: number, bleed: number, phaseOffset: number, out: Float32Array, size: number) {
      if (carrierFrequency >= MAX_FREQUENCY * 0.5) carrierFrequency = MAX_FREQUENCY * 0.5;
      if (formantFrequency >= MAX_FREQUENCY) formantFrequency = MAX_FREQUENCY;
      this.fm.init(this.carrierFrequency, carrierFrequency, size);
      this.ff.init(this.formantFrequency, formantFrequency, size);
      this.fs.init(this.carrierShape, shape, size);
      this.fb.init(this.carrierBleed, bleed, size);
      let next = this.nextSample;
      for (let i = 0; i < size; i++) {
        let current = next;
        next = 0;
        const f0 = this.fm.next(), f1 = this.ff.next();
        this.carrierPhase += f0;
        if (this.carrierPhase >= 1) {
          this.carrierPhase -= 1;
          const resetTime = this.carrierPhase / f0;
          const before = GrainletOscillator.grainlet(1, this.formantPhase + (1 - resetTime) * f1,
            this.fs.sub(1 - resetTime), this.fb.sub(1 - resetTime));
          // Character "Formant phase offset": the phase the formant restarts at.
          const after = GrainletOscillator.grainlet(0, phaseOffset, this.fs.sub(1), this.fb.sub(1));
          const discontinuity = after - before;
          current += discontinuity * thisBlep(resetTime);
          next += discontinuity * nextBlep(resetTime);
          this.formantPhase = resetTime * f1 + phaseOffset;
          if (this.formantPhase >= 1) this.formantPhase -= 1;
        } else {
          this.formantPhase += f1;
          if (this.formantPhase >= 1) this.formantPhase -= 1;
        }
        next += GrainletOscillator.grainlet(this.carrierPhase, this.formantPhase, this.fs.next(), this.fb.next());
        out[i] = current;
      }
      this.nextSample = next;
      this.carrierFrequency = this.fm.value; this.formantFrequency = this.ff.value;
      this.carrierShape = this.fs.value; this.carrierBleed = this.fb.value;
    }
  }
  class ZOscillator {
    carrierPhase = 0; discontinuityPhase = 0; formantPhase = 0; nextSample = 0;
    carrierFrequency = 0; formantFrequency = 0; carrierShape = 0; mode = 0;
    fm = new Interp(); ff = new Interp(); fs = new Interp(); fmode = new Interp();
    static z(c: number, d: number, f: number, shape: number, mode: number) {
      let rampDown = 0.5 * (1 + sine(0.5 * d + 0.25));
      let offset: number, phaseShift: number;
      if (mode < 0.333) { offset = 1; phaseShift = 0.25 + mode * 1.5; }
      else if (mode < 0.666) { phaseShift = 0.7495 - (mode - 0.33) * 0.75; offset = -sine(phaseShift); }
      else { phaseShift = 0.7495 - (mode - 0.33) * 0.75; offset = 0.001; }
      const discontinuity = sine(f + phaseShift);
      let contour: number;
      if (shape < 0.5) {
        shape *= 2;
        if (c >= 0.5) rampDown *= shape;
        contour = 1 + (sine(c + 0.25) - 1) * shape;
      } else contour = sine(c + shape * 0.5);
      return (rampDown * (offset + discontinuity) - offset) * contour;
    }
    render(carrierFrequency: number, formantFrequency: number, shape: number, mode: number, phaseOffset: number, out: Float32Array, size: number) {
      if (carrierFrequency >= MAX_FREQUENCY * 0.5) carrierFrequency = MAX_FREQUENCY * 0.5;
      if (formantFrequency >= MAX_FREQUENCY) formantFrequency = MAX_FREQUENCY;
      this.fm.init(this.carrierFrequency, carrierFrequency, size);
      this.ff.init(this.formantFrequency, formantFrequency, size);
      this.fs.init(this.carrierShape, shape, size);
      this.fmode.init(this.mode, mode, size);
      let next = this.nextSample;
      for (let i = 0; i < size; i++) {
        let current = next;
        next = 0;
        const f0 = this.fm.next(), f1 = this.ff.next();
        this.discontinuityPhase += 2 * f0;
        this.carrierPhase += f0;
        if (this.discontinuityPhase >= 1) {
          this.discontinuityPhase -= 1;
          const resetTime = this.discontinuityPhase / (2 * f0);
          const before = ZOscillator.z(this.carrierPhase >= 1 ? 1 : 0.5, 1, this.formantPhase + (1 - resetTime) * f1,
            this.fs.sub(1 - resetTime), this.fmode.sub(1 - resetTime));
          const after = ZOscillator.z(this.carrierPhase >= 1 ? 0 : 0.5, 0, phaseOffset, this.fs.sub(1), this.fmode.sub(1));
          const discontinuity = after - before;
          current += discontinuity * thisBlep(resetTime);
          next += discontinuity * nextBlep(resetTime);
          this.formantPhase = resetTime * f1 + phaseOffset;
          if (this.formantPhase >= 1) this.formantPhase -= 1;
          if (this.carrierPhase > 1) this.carrierPhase = this.discontinuityPhase * 0.5;
        } else {
          this.formantPhase += f1;
          if (this.formantPhase >= 1) this.formantPhase -= 1;
        }
        if (this.carrierPhase >= 1) this.carrierPhase -= 1;
        next += ZOscillator.z(this.carrierPhase, this.discontinuityPhase, this.formantPhase, this.fs.next(), this.fmode.next());
        out[i] = current;
      }
      this.nextSample = next;
      this.carrierFrequency = this.fm.value; this.formantFrequency = this.ff.value;
      this.carrierShape = this.fs.value; this.mode = this.fmode.value;
    }
  }
  class GrainEngine {
    grainlet = [new GrainletOscillator(), new GrainletOscillator()]; z = new ZOscillator();
    dc = [new OnePole(), new OnePole()];
    constructor() { this.dc[0].state = 0; this.dc[1].state = 0; }
    render(p: PlaitsParameters, out: Float32Array, aux: Float32Array, size: number) {
      const c = p.c;
      const root = p.note, f0 = noteToFrequency(root);
      // Character: formant offsets, levels, key tracking and restart phase.
      const keyTrack = (c.pgfKey ?? 0) * (root - 60), phase = c.pgfPhase ?? 0;
      const f1 = noteToFrequency(24 + 84 * p.timbre + keyTrack + (c.pgfF1 ?? 0));
      const f2Offset = semitones((c.pgfF2 ?? 0) - (c.pgfF1 ?? 0));
      const ratio = semitones(-24 + 48 * p.harmonics);
      const bleed = p.harmonics < 0.5 ? 1 - 2 * p.harmonics : 0;
      const bleedFixed = bleed * (2 - bleed);
      const shape = 0.33 + (p.morph - 0.33) * Math.max(1 - f0 * 24, 0);
      this.grainlet[0].render(f0, f1, shape, bleedFixed, phase, out, size);
      this.grainlet[1].render(f0, f1 * ratio * f2Offset, shape, bleedFixed, phase, aux, size);
      this.dc[0].setF(0.3 * f0, DIRTY);
      const l1 = c.pgfL1 ?? 1, l2 = c.pgfL2 ?? 1;
      for (let i = 0; i < size; i++) out[i] = this.dc[0].process(l1 * out[i] + l2 * aux[i], HP);
      const cutoff = noteToFrequency(root + 96 * p.timbre + (c.pgfF1 ?? 0));
      this.z.render(f0, cutoff, p.morph, p.harmonics, phase, aux, size);
      this.dc[1].setF(0.3 * f0, DIRTY);
      for (let i = 0; i < size; i++) aux[i] = this.dc[1].process(aux[i], HP);
    }
  }

  /* ========================================================= particle noise */
  class Diffuser {
    engine = new FxEngine(8192, true, [126, 180, 269, 444, 1653, 2010, 3411]); lpDecay = 0;
    constructor() { this.engine.setLfo(0, 0.3 / 48000); }
    clear() { this.engine.clear(); }
    process(amount: number, rt: number, klp: number, buffer: Float32Array, size: number) {
      const e = this.engine, kap = 0.625;
      let lp = this.lpDecay;
      for (let i = 0; i < size; i++) {
        e.start();
        e.readValue(buffer[i]);
        e.read(0, -1, kap); e.writeAllPass(0, 0, -kap);
        e.read(1, -1, kap); e.writeAllPass(1, 0, -kap);
        e.read(2, -1, kap); e.writeAllPass(2, 0, -kap);
        e.interpolate(3, 400, 0, 43, kap); e.writeAllPass(3, 0, -kap);
        e.interpolate(6, 3070, 0, 340, rt);
        lp = e.lp(lp, klp);
        e.read(4, -1, -kap); e.writeAllPass(4, 0, kap);
        e.read(5, -1, kap); e.writeAllPass(5, 0, -kap);
        e.write(6, 0, 2);
        const wet = e.take(0);
        buffer[i] += amount * (wet - buffer[i]);
      }
      this.lpDecay = lp;
    }
  }
  class Particle {
    preGain = 0; filter = new Svf(); pan = 0;
    render(rng: Rng, extra: Rng, sync: boolean, density: number, gain: number, frequency: number, spread: number, q: number,
      randomAmplitude: number, out: Float32Array, aux: Float32Array, side: Float32Array, size: number) {
      let u = rng.float();
      if (sync) u = density;
      let canRandomize = true;
      for (let i = 0; i < size; i++) {
        let s = 0;
        if (u <= density) {
          // Character "Amplitude randomization": 1 = the original random level.
          s = randomAmplitude === 1 ? u * gain : gain * (density * (1 - randomAmplitude) + randomAmplitude * u);
          if (canRandomize) {
            const r = 2 * rng.float() - 1;
            const f = Math.min(semitones(spread * r) * frequency, 0.25);
            this.preGain = 0.5 / Math.sqrt(q * f * Math.sqrt(density));
            this.filter.setFQ(f, q, DIRTY);
            this.pan = 2 * extra.float() - 1;
            canRandomize = false;
          }
        }
        aux[i] += s;
        const y = this.filter.process(this.preGain * s, BP);
        out[i] += y;
        side[i] += this.pan * y;
        u = rng.float();
      }
    }
  }
  class ParticleEngine {
    particles = [new Particle(), new Particle(), new Particle(), new Particle(), new Particle(), new Particle()];
    diffuser = new Diffuser(); sideDiffuser = new Diffuser(); post = new Svf(); postSide = new Svf();
    side = new Float32Array(BLOCK);
    constructor(private rng: Rng, private extra: Rng) {}
    render(p: PlaitsParameters, out: Float32Array, aux: Float32Array, outSide: Float32Array, size: number) {
      const c = p.c;
      const f0 = noteToFrequency(p.note);
      const densitySqrt = noteToFrequency(60 + p.timbre * p.timbre * 72);
      const density = densitySqrt * densitySqrt * (1 / 6);
      const gain = 1 / density;
      // Character "Resonance offset": ±24 semitones on the Q's square root.
      const qSqrt = semitones((p.morph >= 0.5 ? (p.morph - 0.5) * 120 : 0) + 24 * (c.pptReso ?? 0));
      const q = 0.5 + qSqrt * qSqrt;
      const spread = 48 * p.harmonics * p.harmonics;
      const rawSqrt = 2 * Math.abs(p.morph - 0.5);
      const raw = rawSqrt * rawSqrt;
      const diffusion = clamp((p.morph < 0.5 ? raw : 0) + (c.pptDiff ?? 0), 0, 1);
      const sync = !!(p.trigger & TRIGGER_RISING_EDGE);
      const stereo = c.pptStereo ?? 0, randomAmplitude = c.pptAmp ?? 1;
      out.fill(0, 0, size); aux.fill(0, 0, size); this.side.fill(0, 0, size);
      for (const particle of this.particles)
        particle.render(this.rng, this.extra, sync, density, gain, f0, spread, q, randomAmplitude, out, aux, this.side, size);
      this.post.setFQ(Math.min(f0, 0.49), 0.5, DIRTY);
      this.post.block(out, out, size, LP);
      this.postSide.copy(this.post);
      this.postSide.block(this.side, this.side, size, LP);
      // Character "Resonator damping": decay and damping of the diffusion network.
      const damping = c.pptDamp ?? 0;
      let rt = 0.5 * diffusion + 0.25, klp = 0.75;
      if (damping > 0) { rt *= 1 - 0.7 * damping; klp *= 1 - 0.8 * damping; }
      else if (damping < 0) { rt += -damping * (0.95 - rt); klp += -damping * 0.25; }
      const amount = 0.8 * diffusion * diffusion;
      this.diffuser.process(amount, rt, klp, out, size);
      this.sideDiffuser.process(amount, rt, klp, this.side, size);
      for (let i = 0; i < size; i++) outSide[i] = this.side[i] * stereo;
    }
  }

  /* ========================================================= granular cloud */
  class GrainEnvelope {
    from = 0; interval = 1; phase = 1; fm = 0; amplitude = 0.5; previousSizeRatio = 0; filterCoefficient = 0;
    step(rng: Rng, rate: number, burst: boolean, startBurst: boolean, jitter: number) {
      let randomize = false;
      if (startBurst) { this.phase = 0.5; this.fm = 16; randomize = true; }
      else {
        this.phase += rate * this.fm;
        if (this.phase >= 1) { this.phase -= Math.trunc(this.phase); randomize = true; }
      }
      if (randomize) {
        this.from += this.interval;
        this.interval = rng.float() - this.from;
        // Character "Density jitter": 1 = the original spread of grain rates.
        if (burst) this.fm *= 1 - 0.2 * jitter + 0.2 * jitter * rng.float();
        else this.fm = 1.25 + (rng.float() * 1.5 - 0.75) * jitter;
      }
    }
    frequency(sizeRatio: number) { return sizeRatio < 1 ? 2 * (this.from + this.interval * this.phase) - 1 : this.from; }
    level(sizeRatio: number) {
      let target = 1;
      if (sizeRatio >= 1) {
        const phase = clamp((this.phase - 0.5) * sizeRatio, -1, 1);
        target = 0.5 * (sine(0.5 * phase + 1.25) + 1);
      }
      if ((sizeRatio >= 1) !== (this.previousSizeRatio >= 1)) this.filterCoefficient = 0.5;
      this.filterCoefficient *= 0.95;
      this.previousSizeRatio = sizeRatio;
      this.amplitude += (0.5 - this.filterCoefficient) * (target - this.amplitude);
      return this.amplitude;
    }
  }
  class AdditiveSaw {
    phase = 0; nextSample = 0; frequency = 0.01; gain = 0;
    render(frequency: number, level: number, out: Float32Array, size: number) {
      if (frequency >= MAX_FREQUENCY) frequency = MAX_FREQUENCY;
      let f = this.frequency, g = this.gain;
      const df = (frequency - f) / size, dg = (level - g) / size;
      let next = this.nextSample, phase = this.phase;
      for (let i = 0; i < size; i++) {
        let current = next;
        next = 0;
        f += df; g += dg;
        phase += f;
        if (phase >= 1) { phase -= 1; const t = phase / f; current -= thisBlep(t); next -= nextBlep(t); }
        next += phase;
        out[i] += (2 * current - 1) * g;
      }
      this.phase = phase; this.nextSample = next; this.frequency = f; this.gain = g;
    }
  }
  class SwarmVoice {
    envelope = new GrainEnvelope(); saw = new AdditiveSaw(); sine = new FastSine();
    constructor(public rank: number) {}
  }
  class SwarmEngine {
    voices: SwarmVoice[] = [];
    saw = new Float32Array(BLOCK); sin = new Float32Array(BLOCK);
    constructor(private rng: Rng) { this.reset(0, rng); }
    reset(phaseRandom: number, extra: Rng) {
      const n = (8 - 1) / 2;
      this.voices = [];
      for (let i = 0; i < 8; i++) {
        const voice = new SwarmVoice((i - n) / n);
        // Character "Phase randomization": start phases of saw and sine.
        if (phaseRandom > 0) {
          voice.saw.phase = extra.float() * phaseRandom;
          voice.sine.setPhase(extra.float() * phaseRandom);
        }
        this.voices.push(voice);
      }
    }
    render(p: PlaitsParameters, out: Float32Array, aux: Float32Array, outSide: Float32Array, auxSide: Float32Array, size: number) {
      const c = p.c;
      const f0 = noteToFrequency(p.note);
      // Character "Grain duration offset": ±2 octaves on the grain period.
      const density = noteToFrequency(p.timbre * 120) * 0.025 * size * Math.pow(2, -2 * (c.pswDuration ?? 0));
      const spread = p.harmonics * p.harmonics * p.harmonics;
      // Character "Grain overlap offset": ±3 octaves on the size ratio.
      let sizeRatio = 0.25 * semitones((1 - p.morph) * 84) * Math.pow(2, -3 * (c.pswOverlap ?? 0));
      const free = (c.pswTrigger ?? 0) >= 0.5;
      const burst = !free && !(p.trigger & TRIGGER_UNPATCHED);
      const startBurst = !free && !!(p.trigger & TRIGGER_RISING_EDGE);
      const jitter = c.pswJitter ?? 1, distribution = c.pswDist ?? 0, stereo = c.pswStereo ?? 0;
      const exponent = Math.pow(2, 1.5 * distribution);
      out.fill(0, 0, size); aux.fill(0, 0, size); outSide.fill(0, 0, size); auxSide.fill(0, 0, size);
      for (const v of this.voices) {
        v.envelope.step(this.rng, density, burst, startBurst, jitter);
        const amplitude = v.envelope.level(sizeRatio) * (1 / 8);
        const expoAmount = v.envelope.frequency(sizeRatio);
        // Character "Pitch distribution": bends the rank of each grain voice.
        const rank = distribution === 0 ? v.rank : Math.sign(v.rank) * Math.pow(Math.abs(v.rank), exponent);
        let f = f0 * semitones(48 * expoAmount * spread * rank);
        f *= 1 + rank * (rank + 0.01) * spread * 0.25;
        this.saw.fill(0, 0, size); this.sin.fill(0, 0, size);
        v.saw.render(f, amplitude, this.saw, size);
        v.sine.render(f, amplitude, this.sin, null, size, 1);
        const pan = v.rank * stereo;
        for (let i = 0; i < size; i++) {
          out[i] += this.saw[i]; aux[i] += this.sin[i];
          outSide[i] += pan * this.saw[i]; auxSide[i] += pan * this.sin[i];
        }
        sizeRatio *= 0.97;
      }
    }
  }

  /* ============================================================== wavetable */
  /** plaits/dsp/engine/wavetable_engine: four banks of 8 × 8 integrated waves,
   * read with trilinear interpolation. HARMONICS runs through the banks 1–4
   * and back; on the way back the interpolation gives way to steps. An own
   * table takes the fourth bank, the module's place for user data. */
  const WAVE_SIZE = 128, WAVE_STRIDE = WAVE_SIZE + 4, WAVES_PER_BANK = 64, WAVE_COUNT = 192;
  // Start of each wave by bank and position. Without user data the fourth bank
  // is a fixed shuffle of the other three.
  const waveMap = Int32Array.from({ length: 4 * WAVES_PER_BANK }, (_, i) =>
    (i < WAVE_COUNT ? i : i * 101 % WAVE_COUNT) * WAVE_STRIDE);
  const waveBank = (z: number) => (z >= 4 ? 7 - z : z) * WAVES_PER_BANK;
  const step = (fraction: number, amount: number) => fraction + amount * (clamp((fraction - 0.5) * 16, -0.5, 0.5) + 0.5 - fraction);
  /** InterpolateWaveHermite. */
  const readWave = (waves: Int16Array, offset: number, t: number) => {
    const xm1 = waves[offset], x0 = waves[offset + 1], x1 = waves[offset + 2], x2 = waves[offset + 3];
    const c = (x1 - xm1) * 0.5, v = x0 - x1, w = c + v, a = w + v + (x2 - x0) * 0.5;
    return (((a * t) - (w + a)) * t + c) * t + x0;
  };
  /** Bilinear blend of the four waves around a position of one bank. */
  const readPlane = (wave: number, xf: number, yf: number, index: number, t: number) => {
    const a = readWave(integratedWaves, waveMap[wave] + index, t), b = readWave(integratedWaves, waveMap[wave + 1] + index, t);
    const d = readWave(integratedWaves, waveMap[wave + 8] + index, t), e = readWave(integratedWaves, waveMap[wave + 9] + index, t);
    const upper = a + (b - a) * xf, lower = d + (e - d) * xf;
    return upper + (lower - upper) * yf;
  };
  /** The same from an own table; `piece` counts the periods of its waves. */
  const readOwn = ({ waves, periods, gain }: ModuleTable, wave: number, piece: number, xf: number, yf: number, index: number, t: number) => {
    const right = periods * WAVE_STRIDE, down = 8 * right, at = wave * right + piece * WAVE_STRIDE + index, sums = waves as Int16Array;
    const a = readWave(sums, at, t), b = readWave(sums, at + right, t), d = readWave(sums, at + down, t), e = readWave(sums, at + down + right, t);
    const upper = a + (b - a) * xf, lower = d + (e - d) * xf;
    return gain * (upper + (lower - upper) * yf);
  };
  class WavetableEngine {
    phase = 0; piece = 0; started = false; previousF0 = 0; differentiated = 0; previousSample = 0;
    // X (TIMBRE), Y (MORPH) and bank (HARMONICS): the character slew, the
    // module's smoothing per block, its interpolated value and its smoothing
    // per sample.
    target = new Float64Array(3); slewed = new Float64Array(3); pre = new Float64Array(3);
    value = new Float64Array(3); lp = new Float64Array(3);
    constructor(private own?: ModuleTable) {}
    start(c: Record<string, number>) { this.phase = c.pwtPhase ?? 0; }
    /** The bank at place `z` (0–7) of HARMONICS. */
    bank(z: number, corner: number, xf: number, yf: number, index: number, t: number) {
      return this.own && (z === 3 || z === 4) ? readOwn(this.own, corner, this.piece, xf, yf, index, t)
        : readPlane(waveBank(z) + corner, xf, yf, index, t);
    }
    render(p: PlaitsParameters, out: Float32Array, aux: Float32Array, size: number) {
      const { target, slewed, pre, value, lp } = this, c = p.c;
      const f0Target = noteToFrequency(p.note), started = this.started, stepping = c.pwtStep ?? 0;
      target[0] = p.timbre * 6.9999; target[1] = p.morph * 6.9999; target[2] = p.harmonics * 6.9999;
      // Character "Position slew": a glide in front of the module's smoothing.
      const slew = c.pwtSlew ?? 0, glide = slew > 0 ? 1 - Math.exp(-size / (SAMPLE_RATE * 0.002 * Math.pow(500, slew))) : 1;
      let quantization = 0;
      for (let i = 2; i >= 0; i--) {
        // Each note is a fresh voice: every smoother starts at its value.
        slewed[i] = started && slew > 0 ? slewed[i] + glide * (target[i] - slewed[i]) : target[i];
        pre[i] = started ? pre[i] + (i === 2 ? 0.05 : 0.2) * (slewed[i] - pre[i]) : slewed[i];
        // From the fourth bank on the positions turn into steps. Character
        // "Stepping" does the same to X and Y in every bank.
        if (i === 2) quantization = Math.min(Math.max(pre[2] - 3, 0), 1);
        const whole = Math.trunc(pre[i]);
        let fraction = step(pre[i] - whole, quantization);
        if (i < 2 && stepping > 0) fraction = step(fraction, stepping);
        target[i] = whole + fraction;
        if (!started) value[i] = lp[i] = target[i];
      }
      const smoothing = Math.min(Math.max(2 * f0Target * (4 - 3 * quantization), 0.01), 0.1);
      if (!started) this.previousF0 = f0Target;
      let f0 = this.previousF0, phase = this.phase, differentiated = this.differentiated, previous = this.previousSample;
      let x = value[0], y = value[1], z = value[2], xl = lp[0], yl = lp[1], zl = lp[2];
      const df0 = (f0Target - f0) / size, dx = (target[0] - x) / size, dy = (target[1] - y) / size, dz = (target[2] - z) / size;
      // Character: brightness of the output low-pass and the resolution of
      // the AUX output (5 bits: the module's 32 steps).
      const bright = Math.pow(2, 3 * (c.pwtBright ?? 0)), steps = Math.pow(2, Math.round(c.pwtBits ?? 5));
      for (let i = 0; i < size; i++) {
        f0 += df0;
        x += dx; y += dy; z += dz;
        xl += smoothing * (x - xl); yl += smoothing * (y - yl); zl += smoothing * (z - zl);
        // A step can reach the last position exactly: stay on its left side.
        const xi = Math.min(6, Math.trunc(xl)), yi = Math.min(6, Math.trunc(yl)), zi = Math.min(6, Math.trunc(zl));
        const xf = xl - xi, yf = yl - yi, zf = zl - zi;
        phase += f0;
        if (phase >= 1) { phase -= 1; if (this.own) this.piece = (this.piece + 1) % this.own.periods; }
        const position = phase * WAVE_SIZE, index = Math.trunc(position), t = position - index, corner = xi + yi * 8;
        let mix = this.bank(zi, corner, xf, yf, index, t);
        if (zf > 0) mix += (this.bank(zi + 1, corner, xf, yf, index, t) - mix) * zf;
        if (!this.started) { this.started = true; previous = mix; }
        differentiated += Math.min(WAVE_SIZE * f0 * bright, 1) * (mix - previous - differentiated);
        previous = mix;
        const sample = differentiated * (1 / (f0 * 131072)) * (0.95 - f0);
        out[i] = sample;
        aux[i] = Math.trunc(sample * steps) / steps;
      }
      this.previousF0 = f0; this.phase = phase; this.differentiated = differentiated; this.previousSample = previous;
      value[0] = x; value[1] = y; value[2] = z; lp[0] = xl; lp[1] = yl; lp[2] = zl;
    }
  }

  /* ================================================================== voice */
  /** Out / aux gains of Voice::Init; negative values run the limiter. */
  const GAINS = [[0.7, 0.7], [-0.7, 0.8], [-1, 0.8], [0.7, 0.6], [-2, 1], [-3, 1], [0.6, 0.6]];
  /** One Plaits voice: an engine plus the post-processing of plaits/dsp/voice.
   * The low-pass gate is left to PHASE's amplifier. */
  class PlaitsVoice {
    out = new Float32Array(BLOCK); aux = new Float32Array(BLOCK);
    outSide = new Float32Array(BLOCK); auxSide = new Float32Array(BLOCK);
    limiters = [new Limiter(), new Limiter()];
    previousNote = NaN; triggered = false; params: PlaitsParameters;
    terrain?: WaveTerrainEngine; speech?: SpeechEngine; modal?: ModalEngine; grain?: GrainEngine;
    particle?: ParticleEngine; swarm?: SwarmEngine; wavetable?: WavetableEngine;
    readonly blockSize = BLOCK; readonly sampleRate = SAMPLE_RATE;
    /** Whether left and right are always the same: only the particle and
     * swarm engines write a side signal. */
    readonly mono: boolean;
    /** `table`: an own table for the wavetable engine. */
    constructor(public machine: number, rng: Rng, extra: Rng, c: Record<string, number>, table?: ModuleTable) {
      this.mono = machine !== 4 && machine !== 5;
      this.params = { trigger: TRIGGER_UNPATCHED, note: 60, timbre: 0.5, morph: 0.5, harmonics: 0.5, accent: 0.8, c };
      switch (machine) {
        case 0: this.terrain = new WaveTerrainEngine(); this.terrain.start(c); break;
        case 1: this.speech = new SpeechEngine(rng, extra); break;
        case 2: this.modal = new ModalEngine(rng); break;
        case 3: this.grain = new GrainEngine(); break;
        case 4: this.particle = new ParticleEngine(rng, extra); break;
        case 6: this.wavetable = new WavetableEngine(table); this.wavetable.start(c); break;
        default: this.swarm = new SwarmEngine(rng); this.swarm.reset(c.pswPhase ?? 0, extra);
      }
    }
    /** Whether the voice may end once it is silent (an enveloped sound). */
    decays() {
      if (this.modal) return (this.params.c.pmdMode ?? 0) < 0.5;
      if (this.speech) return this.speech.enveloped;
      return false;
    }
    render(note: number, gate: boolean, timbre: number, morph: number, harmonics: number, mix: number, left: Float32Array, right: Float32Array) {
      const p = this.params, size = BLOCK;
      const rising = gate && !this.triggered;
      this.triggered = gate;
      p.trigger = (rising ? TRIGGER_RISING_EDGE : 0) | (gate ? TRIGGER_HIGH : 0);
      // The module averages successive notes of a block.
      p.note = Number.isNaN(this.previousNote) ? note : (note + this.previousNote) * 0.5;
      this.previousNote = note;
      p.timbre = clamp(timbre, 0, 1); p.morph = clamp(morph, 0, 1); p.harmonics = clamp(harmonics, 0, 1);
      const { out, aux, outSide, auxSide } = this;
      outSide.fill(0); auxSide.fill(0);
      if (this.terrain) this.terrain.render(p, out, aux, size);
      else if (this.speech) this.speech.render(p, out, aux, size);
      else if (this.modal) this.modal.render(p, out, aux, size);
      else if (this.grain) this.grain.render(p, out, aux, size);
      else if (this.particle) this.particle.render(p, out, aux, outSide, size);
      else if (this.wavetable) this.wavetable.render(p, out, aux, size);
      else this.swarm!.render(p, out, aux, outSide, auxSide, size);
      const [outGain, auxGain] = GAINS[this.machine];
      this.post(outGain, out, outSide, 0);
      this.post(auxGain, aux, auxSide, 1);
      for (let i = 0; i < size; i++) {
        const ol = clamp(out[i] + outSide[i], -1, 1), or = clamp(out[i] - outSide[i], -1, 1);
        const al = clamp(aux[i] + auxSide[i], -1, 1), ar = clamp(aux[i] - auxSide[i], -1, 1);
        left[i] = ol + (al - ol) * mix;
        right[i] = or + (ar - or) * mix;
      }
    }
    /** ChannelPostProcessor without the LPG: limiter for negative gains,
     * then the module's inverted output polarity. */
    post(gain: number, buffer: Float32Array, side: Float32Array, index: number) {
      if (gain < 0) this.limiters[index].process(-gain, buffer, BLOCK, side);
      const post = -(gain < 0 ? 1 : gain);
      for (let i = 0; i < BLOCK; i++) { buffer[i] *= post; side[i] *= post; }
    }
  }

  return { PlaitsVoice, SAMPLE_RATE, BLOCK, speechWordBank, HysteresisQuantizer };
}
export type MiPlaits = ReturnType<typeof createMiPlaits>;
