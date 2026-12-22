/*! @license Plaits, Braids, Rings and stmlib DSP ports (src/mi-*.ts).
 * Copyright 2012-2022 Emilie Gillet. MIT license:
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE. See THIRD_PARTY_NOTICES.md. */
import type { MI_RESOURCES } from "./mi-resources";

/* Shared building blocks of the Plaits, Braids and Rings ports: TypeScript
   ports of stmlib (Emilie Gillet, MIT license) plus the resampler that runs
   each module at its original sample rate inside the browser's.

   Every create* factory in the mi-*.ts files is self-contained: the Elektron
   worklet embeds it with Function.prototype.toString(), so a factory may only
   use its parameters and globals, never module imports. */

export type MiResources = typeof MI_RESOURCES;
/** The license of the ported code, shipped inside the worklet source. */
export const MI_LICENSE = `Plaits, Braids, Rings and stmlib DSP ports. Copyright 2012-2022 Emilie Gillet.
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright
notice and this permission notice shall be included in all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

export function createMiCore(R: MiResources) {
  /* ------------------------------------------------------------ resources */
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) lookup[B64.charCodeAt(i)] = i;
  function bytes(text: string): Uint8Array {
    const clean = text.replace(/=+$/, "");
    const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
    let bits = 0, value = 0, n = 0;
    for (let i = 0; i < clean.length; i++) {
      value = (value << 6) | lookup[clean.charCodeAt(i)];
      bits += 6;
      if (bits >= 8) { bits -= 8; out[n++] = (value >> bits) & 255; }
    }
    return out;
  }
  const int8 = (text: string) => { const b = bytes(text); return Int8Array.from(b, (v) => (v << 24) >> 24); };
  const int16 = (text: string) => {
    const b = bytes(text), out = new Int16Array(b.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = ((b[2 * i] | (b[2 * i + 1] << 8)) << 16) >> 16;
    return out;
  };
  const uint16 = (text: string) => {
    const b = bytes(text), out = new Uint16Array(b.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = b[2 * i] | (b[2 * i + 1] << 8);
    return out;
  };
  const uint32 = (text: string) => {
    const b = bytes(text), out = new Uint32Array(b.length >> 2);
    for (let i = 0; i < out.length; i++) out[i] = (b[4 * i] | (b[4 * i + 1] << 8) | (b[4 * i + 2] << 16) | (b[4 * i + 3] << 24)) >>> 0;
    return out;
  };

  /* ---------------------------------------------------------------- units */
  const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
  const semitones = (x: number) => Math.pow(2, x / 12);
  /** stmlib::Interpolate: linear lookup at index × size (index ≥ 0). */
  const interpolate = (table: ArrayLike<number>, index: number, size: number) => {
    index *= size;
    const i = Math.trunc(index), f = index - i;
    const a = table[i];
    // At the end of the table nothing follows.
    return f ? a + (table[i + 1] - a) * f : a;
  };
  const softLimit = (x: number) => x * (27 + x * x) / (27 + 9 * x * x);
  const thisBlep = (t: number) => 0.5 * t * t;
  const nextBlep = (t: number) => { t = 1 - t; return -0.5 * t * t; };

  /** stmlib::Random: the same linear congruential generator, one per voice. */
  class Rng {
    state: number;
    constructor(seed: number) { this.state = (seed >>> 0) || 0x21; }
    word() { this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0; return this.state; }
    /** int16 sample: the upper 16 bits, signed. */
    sample() { return (this.word() >>> 16) << 16 >> 16; }
    float() { return this.word() / 4294967296; }
  }

  /* -------------------------------------------------------------- filters */
  const PI = Math.PI, PI3 = PI * PI * PI, PI5 = PI3 * PI * PI, PI7 = PI5 * PI * PI, PI9 = PI7 * PI * PI, PI11 = PI9 * PI * PI;
  const EXACT = 0, ACCURATE = 1, FAST = 2, DIRTY = 3;
  function tan(f: number, approximation: number) {
    if (approximation === DIRTY) return f * (PI + 3.736e-01 * PI3 * f * f);
    if (approximation === FAST) { const f2 = f * f; return f * (PI + f2 * (3.260e-01 * PI3 + 1.823e-01 * PI5 * f2)); }
    if (approximation === ACCURATE) {
      const f2 = f * f;
      return f * (PI + f2 * (3.333314036e-01 * PI3 + f2 * (1.333923995e-01 * PI5 + f2 * (5.33740603e-02 * PI7
        + f2 * (2.900525e-03 * PI9 + f2 * 9.5168091e-03 * PI11)))));
    }
    return Math.tan(PI * Math.min(f, 0.497));
  }
  const LP = 0, BP = 1, BPN = 2, HP = 3;

  /** stmlib::Svf, the trapezoidal state-variable filter. */
  class Svf {
    g = 0; r = 0; h = 0; s1 = 0; s2 = 0;
    constructor() { this.setFQ(0.01, 100, DIRTY); }
    reset() { this.s1 = this.s2 = 0; }
    setFQ(f: number, resonance: number, approximation: number) {
      this.g = tan(f, approximation);
      this.r = 1 / resonance;
      this.h = 1 / (1 + this.r * this.g + this.g * this.g);
    }
    copy(other: Svf) { this.g = other.g; this.r = other.r; this.h = other.h; }
    process(x: number, mode: number) {
      const g = this.g;
      const hp = (x - this.r * this.s1 - g * this.s1 - this.s2) * this.h;
      const bp = g * hp + this.s1;
      this.s1 = g * hp + bp;
      const lp = g * bp + this.s2;
      this.s2 = g * bp + lp;
      return mode === LP ? lp : mode === BP ? bp : mode === BPN ? bp * this.r : hp;
    }
    block(input: Float32Array, output: Float32Array, size: number, mode: number) {
      for (let i = 0; i < size; i++) output[i] = this.process(input[i], mode);
    }
    /** ProcessAdd: output += gain × filtered input. */
    add(input: Float32Array, output: Float32Array, size: number, mode: number, gain: number) {
      for (let i = 0; i < size; i++) output[i] += gain * this.process(input[i], mode);
    }
  }

  /** stmlib::OnePole (only the variants the ports use). */
  class OnePole {
    g = 0; gi = 0; state = 0;
    constructor() { this.setF(0.01, DIRTY); }
    setF(f: number, approximation: number) { this.g = tan(f, approximation); this.gi = 1 / (1 + this.g); }
    process(x: number, mode: number) {
      const lp = (this.g * x + this.state) * this.gi;
      this.state = this.g * (x - lp) + lp;
      return mode === LP ? lp : x - lp;
    }
  }

  class DCBlocker {
    x = 0; y = 0;
    constructor(public pole: number) {}
    process(buffer: Float32Array, size: number) {
      let x = this.x, y = this.y;
      for (let i = 0; i < size; i++) { const old = x; x = buffer[i]; buffer[i] = y = y * this.pole + x - old; }
      this.x = x; this.y = y;
    }
  }

  /** stmlib::CosineOscillator. */
  class CosineOscillator {
    y0 = 0; y1 = 0; coefficient = 0; initial = 0;
    init(frequency: number, exact = false) {
      if (exact) this.coefficient = 2 * Math.cos(2 * PI * frequency);
      else {
        let sign = 16;
        frequency -= 0.25;
        if (frequency < 0) frequency = -frequency;
        else if (frequency > 0.5) frequency -= 0.5;
        else sign = -16;
        this.coefficient = sign * frequency * (1 - 2 * frequency);
      }
      this.initial = this.coefficient * 0.25;
      this.start();
    }
    start() { this.y1 = this.initial; this.y0 = 0.5; }
    value() { return this.y1 + 0.5; }
    next() { const t = this.y0; this.y0 = this.coefficient * this.y0 - this.y1; this.y1 = t; return t + 0.5; }
  }

  /** stmlib::DelayLine<float, size> with the same read conventions. */
  class DelayLine {
    line: Float32Array; write = 0;
    constructor(public size: number) { this.line = new Float32Array(size); }
    reset() { this.line.fill(0); this.write = 0; }
    push(x: number) { this.line[this.write] = x; this.write = (this.write - 1 + this.size) % this.size; }
    readInt(delay: number) { return this.line[(this.write + delay) % this.size]; }
    read(delay: number) {
      const i = Math.trunc(delay), f = delay - i;
      const a = this.line[(this.write + i) % this.size], b = this.line[(this.write + i + 1) % this.size];
      return a + (b - a) * f;
    }
    readHermite(delay: number) {
      const i = Math.trunc(delay), f = delay - i, n = this.size, t = this.write + i + n, l = this.line;
      const xm1 = l[(t - 1) % n], x0 = l[t % n], x1 = l[(t + 1) % n], x2 = l[(t + 2) % n];
      const c = (x1 - xm1) * 0.5, v = x0 - x1, w = c + v, a = w + v + (x2 - x0) * 0.5, bNeg = w + a;
      return (((a * f) - bNeg) * f + c) * f + x0;
    }
    allpass(x: number, delay: number, coefficient: number) {
      const read = this.line[(this.write + Math.trunc(delay)) % this.size];
      const write = x + coefficient * read;
      this.push(write);
      return -write * coefficient + read;
    }
  }

  /** stmlib::Limiter. With `side`, the gain found on the mid signal also
   * scales the side signal (the ports' stereo extras keep the original mono
   * limiting). */
  class Limiter {
    peak = 0.5;
    process(preGain: number, buffer: Float32Array, size: number, side?: Float32Array) {
      for (let i = 0; i < size; i++) {
        const s = buffer[i] * preGain;
        const error = Math.abs(s) - this.peak;
        this.peak += (error > 0 ? 0.05 : 0.00002) * error;
        const gain = (this.peak <= 1 ? 1 : 1 / this.peak) * 0.8;
        buffer[i] = s * gain;
        if (side) side[i] *= preGain * gain;
      }
    }
  }

  /** stmlib::HysteresisQuantizer2. */
  class HysteresisQuantizer {
    value = 0; scale: number; offset: number;
    constructor(public steps: number, public hysteresis: number, symmetric: boolean) {
      this.scale = symmetric ? steps - 1 : steps;
      this.offset = symmetric ? 0 : -0.5;
    }
    process(x: number) {
      x = x * this.scale + this.offset;
      const sign = x > this.value ? -1 : 1;
      this.value = clamp(Math.trunc(x + sign * this.hysteresis + 0.5), 0, this.steps - 1);
      return this.value;
    }
  }

  /** The FxEngine of Plaits and Rings: one circular buffer with 12- or 16-bit
   * samples, delay lines laid out by their lengths, two cosine LFOs updated
   * every 32 samples. Read/write calls mirror the C++ Context. */
  class FxEngine {
    buffer: Int16Array; mask: number; scale: number; writePtr = 0;
    base: number[] = []; length: number[] = [];
    lfo = [new CosineOscillator(), new CosineOscillator()]; lfoValue = [0, 0];
    acc = 0; previousRead = 0;
    constructor(size: number, twelveBit: boolean, lengths: readonly number[]) {
      this.buffer = new Int16Array(size);
      this.mask = size - 1;
      this.scale = twelveBit ? 4096 : 32768;
      let base = 0;
      for (const length of lengths) { this.base.push(base); this.length.push(length); base += length + 1; }
    }
    clear() { this.buffer.fill(0); this.writePtr = 0; }
    setLfo(index: number, frequency: number) { this.lfo[index].init(frequency * 32); }
    start() {
      if (--this.writePtr < 0) this.writePtr += this.buffer.length;
      this.acc = 0; this.previousRead = 0;
      if ((this.writePtr & 31) === 0) { this.lfoValue[0] = this.lfo[0].next(); this.lfoValue[1] = this.lfo[1].next(); }
      else { this.lfoValue[0] = this.lfo[0].value(); this.lfoValue[1] = this.lfo[1].value(); }
    }
    private compress(x: number) { return clamp(Math.trunc(x * this.scale), -32768, 32767); }
    private at(line: number, offset: number) {
      return (this.writePtr + this.base[line] + (offset === -1 ? this.length[line] - 1 : offset)) & this.mask;
    }
    load(x: number) { this.acc = x; }
    readValue(x: number, scale = 1) { this.acc += x * scale; }
    /** Read(d TAIL, scale) when offset is -1. */
    read(line: number, offset: number, scale: number) {
      const r = this.buffer[this.at(line, offset)] / this.scale;
      this.previousRead = r;
      this.acc += r * scale;
    }
    write(line: number, offset: number, scale: number) {
      this.buffer[this.at(line, offset)] = this.compress(this.acc);
      this.acc *= scale;
    }
    writeAllPass(line: number, offset: number, scale: number) { this.write(line, offset, scale); this.acc += this.previousRead; }
    /** Write(value, scale): returns the accumulator, then scales it. */
    take(scale: number) { const value = this.acc; this.acc *= scale; return value; }
    lp(state: number, coefficient: number) { state += coefficient * (this.acc - state); this.acc = state; return state; }
    interpolate(line: number, offset: number, lfo: number, amplitude: number, scale: number) {
      if (lfo >= 0) offset += amplitude * this.lfoValue[lfo];
      const i = Math.trunc(offset), f = offset - i;
      const a = this.buffer[(this.writePtr + i + this.base[line]) & this.mask] / this.scale;
      const b = this.buffer[(this.writePtr + i + this.base[line] + 1) & this.mask] / this.scale;
      const x = a + (b - a) * f;
      this.previousRead = x;
      this.acc += x * scale;
    }
  }

  /* ------------------------------------------------------------ resampler */
  /** Windowed-sinc resampler from a module's native rate to the context rate.
   * Equal rates pass the module's samples through unchanged. The kernel's
   * cutoff sits at 92 % of the lower Nyquist frequency, eight zero crossings
   * of the lower rate on each side, Kaiser window (β = 8). */
  const kernels = new Map<string, Float32Array>();
  class Resampler {
    ratio: number; bypass: boolean; width = 0; table: Float32Array; steps = 256;
    ringL = new Float32Array(512); ringR = new Float32Array(512);
    written = 0; position = 0;
    /** `mono`: both channels are always the same. */
    constructor(public inRate: number, outRate: number, public mono = false) {
      this.ratio = inRate / outRate;
      this.bypass = Math.abs(inRate - outRate) < 0.5;
      const lower = Math.min(1, outRate / inRate);
      const cutoff = 0.5 * lower * 0.92;
      this.width = Math.ceil(8 / lower);
      // Start with the kernel's latency already buffered (silence).
      this.written = this.bypass ? 0 : this.width + 1;
      this.position = this.bypass ? 0 : 1;
      // One kernel per pair of rates: a note must not compute it on the audio
      // thread. Equal rates need none.
      const key = `${inRate}:${outRate}`, kernel = this.bypass ? new Float32Array(0) : kernels.get(key);
      this.table = kernel ?? new Float32Array(this.width * this.steps + 2);
      if (kernel) return;
      kernels.set(key, this.table);
      const bessel = (x: number) => { let sum = 1, term = 1; for (let k = 1; k < 30; k++) { term *= (x / (2 * k)) * (x / (2 * k)); sum += term; } return sum; };
      const beta = 8, norm = bessel(beta);
      for (let i = 0; i < this.table.length; i++) {
        const t = i / this.steps, u = t / this.width;
        const window = u >= 1 ? 0 : bessel(beta * Math.sqrt(1 - u * u)) / norm;
        const x = 2 * cutoff * t;
        this.table[i] = 2 * cutoff * (x === 0 ? 1 : Math.sin(PI * x) / (PI * x)) * window;
      }
    }
    /** Input samples still needed before the next output sample. */
    needed() { return this.bypass ? (this.written > this.position ? 0 : 1) : Math.max(0, Math.floor(this.position) + this.width + 1 - this.written); }
    push(l: number, r: number) {
      const i = this.written & 511;
      this.ringL[i] = l; this.ringR[i] = r;
      this.written++;
    }
    /** Writes the next output pair into out[0], out[1]. */
    pull(out: Float64Array) {
      if (this.bypass) {
        const i = this.position & 511;
        out[0] = this.ringL[i]; out[1] = this.ringR[i];
        this.position++;
      } else {
        const { width, steps, table, ringL, ringR, mono } = this;
        const base = Math.floor(this.position), frac = this.position - base;
        let l = 0, r = 0, norm = 0;
        for (let n = 1 - width; n <= width; n++) {
          const d = Math.abs(n - frac) * steps, i = d | 0, a = table[i];
          const h = a + (table[i + 1] - a) * (d - i), j = (base + n) & 511;
          l += ringL[j] * h; norm += h;
          if (!mono) r += ringR[j] * h;
        }
        if (mono) r = l;
        const scale = norm > 0 ? 1 / norm : 0;
        out[0] = l * scale; out[1] = r * scale;
        this.position += this.ratio;
      }
      // Keep the counters small; the ring index only needs the low bits.
      if (this.position > 1048576) { this.position -= 1048576; this.written -= 1048576; }
    }
  }

  return {
    bytes, int8, int16, uint16, uint32, clamp, semitones, interpolate, softLimit, thisBlep, nextBlep,
    EXACT, ACCURATE, FAST, DIRTY, LP, BP, BPN, HP,
    Rng, Svf, OnePole, DCBlocker, CosineOscillator, DelayLine, Limiter, HysteresisQuantizer, FxEngine, Resampler, tan,
    resources: R,
  };
}
export type MiCore = ReturnType<typeof createMiCore>;
