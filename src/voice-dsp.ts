/* DA_VOICE signal processing on rendered audio (mono Float32Array):
   the channel vocoder and the PSOLA voice shaping. Pure functions, used on
   the main thread when a take is rendered or a note's buffer is built. */

const TAU = Math.PI * 2;
/** RBJ bandpass (constant 0 dB peak); the frequency stays below Nyquist. */
function bandpass(freq: number, q: number, sampleRate: number) {
  const w = TAU * Math.min(freq, sampleRate * .45) / sampleRate, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
  const b0 = alpha / a0, b2 = -alpha / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number) => {
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}
const blep = (t: number, dt: number) =>
  t < dt ? ((t /= dt), t + t - t * t - 1) : t > 1 - dt ? ((t = (t - 1) / dt), t * t + t + t + 1) : 0;
const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / Math.max(1, x.length)); };

/** Channel vocoder: the speech (input) sets the level of 20 bands of a
 * carrier at `carrierHz` — 0 sawtooth, 1 noise, 2 sawtooth with noise for
 * the consonants. `mix` blends with the dry speech; the result keeps the
 * input's loudness. */
export function vocode(input: Float32Array, sampleRate: number, carrierHz: number, carrier: number, mix: number, seed = 1) {
  const bands = 20, low = 120, high = Math.min(8000, sampleRate * .42);
  const centers = Array.from({ length: bands }, (_, i) => low * (high / low) ** (i / (bands - 1)));
  const q = 1 / (2 ** (Math.log2(high / low) / (bands - 1) / 2) - 2 ** (-Math.log2(high / low) / (bands - 1) / 2));
  const analysis = centers.map((f) => [bandpass(f, q, sampleRate), bandpass(f, q, sampleRate)]);
  const synthesis = centers.map((f) => [bandpass(f, q, sampleRate), bandpass(f, q, sampleRate)]);
  const envelopes = new Float64Array(bands);
  const attack = 1 - Math.exp(-1 / (.004 * sampleRate)), release = 1 - Math.exp(-1 / (.03 * sampleRate));
  const out = new Float32Array(input.length);
  let phase = 0, random = seed >>> 0 || 1;
  const dt = Math.min(.45, carrierHz / sampleRate);
  for (let i = 0; i < input.length; i++) {
    random = (random * 1664525 + 1013904223) >>> 0;
    const noise = random / 2147483648 - 1;
    const saw = 2 * phase - 1 - blep(phase, dt);
    phase += dt;
    if (phase >= 1) phase -= 1;
    const x = input[i];
    let y = 0;
    for (let b = 0; b < bands; b++) {
      const level = Math.abs(analysis[b][1](analysis[b][0](x)));
      envelopes[b] += (level - envelopes[b]) * (level > envelopes[b] ? attack : release);
      // Noise takes over the high bands where the consonants are.
      const source = carrier === 0 ? saw : carrier === 1 ? noise : centers[b] > 3500 ? noise : saw + noise * .15;
      y += synthesis[b][1](synthesis[b][0](source)) * envelopes[b];
    }
    out[i] = y;
  }
  const gain = rms(input) / Math.max(1e-6, rms(out));
  for (let i = 0; i < out.length; i++) out[i] = input[i] * (1 - mix) + out[i] * gain * mix;
  return out;
}

/* ------------------------------------------------------------ PSOLA */
export type VoiceShape = {
  /** Pitch shift of the whole voice in semitones. */
  shift: number;
  /** Intonation: 0 monotone, 1 as spoken, 2 exaggerated. */
  melody: number;
  /** Formant scale: below 1 a larger, darker voice, above 1 a smaller, brighter one. */
  formant: number;
  /** Roughness (period jitter and shimmer) and breath noise, 0–1. */
  rough: number;
  breath: number;
};
/** Pitch per 5 ms frame (0 = unvoiced) with a YIN difference function. */
export function pitchTrack(x: Float32Array, sampleRate: number, low = 60, high = 500) {
  const hop = Math.round(sampleRate * .005), size = Math.round(sampleRate * .03);
  const minLag = Math.floor(sampleRate / high), maxLag = Math.ceil(sampleRate / low);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const frames: number[] = [], diff = new Float64Array(maxLag + 1);
  for (let start = 0; start + size + maxLag < x.length; start += hop) {
    let energy = 0;
    for (let i = start; i < start + size; i++) energy += x[i] * x[i];
    if (Math.sqrt(energy / size) < peak * .03) { frames.push(0); continue; }
    let sum = 0, best = 0;
    diff[0] = 1;
    for (let lag = 1; lag <= maxLag; lag++) {
      let d = 0;
      for (let i = start; i < start + size; i++) { const e = x[i] - x[i + lag]; d += e * e; }
      sum += d;
      diff[lag] = d * lag / Math.max(1e-12, sum);
      if (lag >= minLag && !best && diff[lag] < .2 && diff[lag] < diff[lag - 1]) {
        // Walk down to the local minimum, then interpolate.
        let l = lag;
        while (l + 1 <= maxLag) { let d2 = 0; for (let i = start; i < start + size; i++) { const e = x[i] - x[i + l + 1]; d2 += e * e; } const next = d2 * (l + 1) / (sum + d2); if (next >= diff[l]) break; sum += d2; diff[l + 1] = next; l++; }
        best = l;
        break;
      }
    }
    frames.push(best ? sampleRate / best : 0);
  }
  // A median of three removes single octave jumps.
  return { hop, frames: frames.map((f, i) => {
    const near = [frames[i - 1] ?? f, f, frames[i + 1] ?? f];
    return f ? near.filter(Boolean).sort((a, b) => a - b)[Math.floor(near.filter(Boolean).length / 2)] : 0;
  }) };
}
const hann = (n: number) => Float32Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(TAU * (i + .5) / n));
/** TD-PSOLA: the speech is cut into grains of two periods around its pitch
 * marks and laid out again at the target periods (pitch, melody), read
 * faster or slower inside each grain (formant), with jitter and breath.
 * The length stays; the result keeps the input's loudness. */
export function shapeVoice(x: Float32Array, sampleRate: number, shape: VoiceShape, seed = 7): Float32Array {
  const { hop, frames } = pitchTrack(x, sampleRate);
  const f0At = (i: number) => frames[Math.min(frames.length - 1, Math.max(0, Math.floor(i / hop)))] ?? 0;
  const voiced = frames.filter(Boolean).sort((a, b) => a - b);
  const median = voiced.length ? voiced[voiced.length >> 1] : 0;
  const unvoicedPeriod = Math.round(sampleRate * .008);
  // Analysis marks, one per period: the first of a voiced stretch at its
  // highest sample, each next one a period later, moved to the highest
  // sample within a quarter period (same phase in every period, so the
  // grains add up instead of cancelling); every 8 ms where unvoiced.
  const marks: number[] = [];
  let previousVoiced = false;
  for (let at = 0; at < x.length;) {
    const f0 = f0At(at), period = f0 ? Math.round(sampleRate / f0) : unvoicedPeriod;
    if (!f0) { marks.push(at); at += period; previousVoiced = false; continue; }
    const from = previousVoiced ? at - (period >> 2) : at, to = previousVoiced ? at + (period >> 2) : at + period;
    let best = Math.max(0, from);
    for (let i = best; i < Math.min(x.length, to); i++) if (x[i] > x[best]) best = i;
    marks.push(best);
    at = best + period;
    previousVoiced = true;
  }
  let random = seed >>> 0 || 1;
  const rnd = () => (random = (random * 1664525 + 1013904223) >>> 0) / 4294967296 * 2 - 1;
  const out = new Float32Array(x.length);
  const target = (f0: number) => !median || !f0 ? f0
    : Math.exp(Math.log(median) + shape.shift * Math.LN2 / 12 + shape.melody * (Math.log(f0) - Math.log(median)));
  let mark = 0;
  for (let t = 0; t < x.length;) {
    while (mark + 1 < marks.length && Math.abs(marks[mark + 1] - t) <= Math.abs(marks[mark] - t)) mark++;
    const center = marks[mark], f0 = f0At(center);
    const inPeriod = f0 ? sampleRate / f0 : unvoicedPeriod;
    const outF0 = target(f0), jitter = f0 ? 1 + rnd() * shape.rough * .08 : 1;
    const outPeriod = (outF0 ? sampleRate / outF0 : unvoicedPeriod) * jitter;
    // Grain: two input periods; read at `formant` speed, so its spectral
    // envelope moves by that factor while the grain lasts 2·period/formant.
    const half = Math.max(8, Math.round(inPeriod)), length = Math.max(8, Math.round(2 * half / shape.formant));
    const window = hann(length), gain = 1 + (f0 ? rnd() * shape.rough * .25 : 0);
    for (let k = 0; k < length; k++) {
      const pos = center - half + k * shape.formant, i0 = Math.floor(pos), f = pos - i0;
      const v = ((x[i0] ?? 0) * (1 - f) + (x[i0 + 1] ?? 0) * f) * window[k] * gain;
      const o = Math.round(t - length / 2 + k);
      if (o >= 0 && o < out.length) out[o] += v;
    }
    t += Math.max(4, outPeriod);
  }
  // Overlap of two-period Hann grains at one period sums to about 1; match loudness.
  const gain = rms(x) / Math.max(1e-9, rms(out));
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  if (shape.breath > 0) {
    // Breath: noise following the voice's envelope, high-passed.
    let env = 0, prev = 0, last = 0;
    for (let i = 0; i < out.length; i++) {
      env += (Math.abs(x[i]) - env) * .002;
      const n = rnd();
      const high = n - prev; prev = n;
      last += (high - last) * .6;
      out[i] += last * env * shape.breath * .5;
    }
  }
  return out;
}

/** True when the shaping changes nothing (the take is used as rendered). */
export const neutralShape = (shape: VoiceShape) =>
  Math.abs(shape.shift) < .01 && Math.abs(shape.melody - 1) < .01 && Math.abs(shape.formant - 1) < .005 && shape.rough < .005 && shape.breath < .005;

/* ------------------------------------------------------------ alignment */
/** Log energies of 24 mel-spaced bands per 10 ms frame, mean-normalized:
 * features to compare two renderings of the same text. */
function features(x: Float32Array, sampleRate: number) {
  const hop = Math.round(sampleRate * .01), size = 512, bands = 24;
  const window = hann(size), mel = (f: number) => 2595 * Math.log10(1 + f / 700), hz = (m: number) => 700 * (10 ** (m / 2595) - 1);
  const edges = Array.from({ length: bands + 2 }, (_, i) => hz(mel(80) + (mel(Math.min(7600, sampleRate / 2)) - mel(80)) * i / (bands + 1)) / sampleRate * size);
  const frames: Float32Array[] = [];
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let start = 0; start + size <= x.length || start === 0; start += hop) {
    for (let i = 0; i < size; i++) { re[i] = (x[start + i] ?? 0) * window[i]; im[i] = 0; }
    fft(re, im);
    const frame = new Float32Array(bands);
    for (let b = 0; b < bands; b++) {
      // A floor about 60 dB under full scale keeps silence from dominating.
      let e = 1e-3;
      for (let k = Math.floor(edges[b]); k <= Math.ceil(edges[b + 2]) && k < size / 2; k++) {
        const w = k < edges[b + 1] ? (k - edges[b]) / (edges[b + 1] - edges[b]) : (edges[b + 2] - k) / (edges[b + 2] - edges[b + 1]);
        if (w > 0) e += w * (re[k] * re[k] + im[k] * im[k]);
      }
      frame[b] = Math.log(e);
    }
    frames.push(frame);
    if (start + size > x.length) break;
  }
  for (let b = 0; b < bands; b++) {
    const mean = frames.reduce((s, f) => s + f[b], 0) / frames.length;
    for (const f of frames) f[b] -= mean;
  }
  return { frames, hop: hop / sampleRate };
}
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -TAU / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
/** Maps times of a reference rendering (seconds) onto another rendering of
 * the same text by dynamic time warping of their spectra: how word and
 * syllable marks of eSpeak find their place in a Piper take. */
export function alignTimes(reference: Float32Array, referenceRate: number, target: Float32Array, targetRate: number, times: number[]) {
  // Only the sounding parts are compared: renderings start and end with
  // different silences (Piper about 0.2 s, eSpeak none).
  const [r0, r1] = soundingRange(reference, referenceRate), [t0, t1] = soundingRange(target, targetRate);
  const mapped = warp(reference.subarray(r0, r1), referenceRate, target.subarray(t0, t1), targetRate, times.map((t) => t - r0 / referenceRate));
  return mapped.map((t) => t + t0 / targetRate);
}
/** First and last sample of the part above 2 % of the peak (10 ms windows). */
function soundingRange(x: Float32Array, sampleRate: number): [number, number] {
  const win = Math.max(1, Math.round(sampleRate * .01));
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  let first = -1, last = x.length;
  for (let i = 0; i < x.length; i += win) {
    let p = 0;
    for (let j = i; j < Math.min(x.length, i + win); j++) p = Math.max(p, Math.abs(x[j]));
    if (p > peak * .02) { if (first < 0) first = i; last = Math.min(x.length, i + win); }
  }
  return first < 0 ? [0, x.length] : [first, last];
}
function warp(reference: Float32Array, referenceRate: number, target: Float32Array, targetRate: number, times: number[]) {
  const a = features(reference, referenceRate), b = features(target, targetRate);
  const n = a.frames.length, m = b.frames.length, cost = new Float32Array(n * m), INF = 1e30;
  const dist = (i: number, j: number) => { let d = 0; const x = a.frames[i], y = b.frames[j]; for (let k = 0; k < x.length; k++) d += (x[k] - y[k]) ** 2; return Math.sqrt(d); };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const best = i === 0 && j === 0 ? 0 : Math.min(i > 0 && j > 0 ? cost[(i - 1) * m + j - 1] : INF, i > 0 ? cost[(i - 1) * m + j] : INF, j > 0 ? cost[i * m + j - 1] : INF);
      cost[i * m + j] = best + dist(i, j);
    }
  // Back from the end: for every reference frame the first target frame it meets.
  const match = new Int32Array(n).fill(-1);
  for (let i = n - 1, j = m - 1; i >= 0 && j >= 0;) {
    match[i] = j;
    if (i === 0) j--;
    else if (j === 0) i--;
    else {
      const d = cost[(i - 1) * m + j - 1], up = cost[(i - 1) * m + j], left = cost[i * m + j - 1];
      if (d <= up && d <= left) { i--; j--; } else if (up <= left) i--; else j--;
    }
  }
  return times.map((t) => {
    const i = Math.min(n - 1, Math.max(0, Math.round(t / a.hop)));
    return Math.max(0, match[i]) * b.hop;
  });
}
