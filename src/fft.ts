/** Fourier transform of real data, with its tables computed once. Kept free of
 * outside names: the worklet gets this function as text. */
export function makeRealFft(size: number) {
  const half = size / 2, bits = Math.log2(half);
  const cos = new Float64Array(half), sin = new Float64Array(half), swap = new Uint32Array(half);
  const a = new Float64Array(half), b = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    cos[i] = Math.cos(2 * Math.PI * i / size);
    sin[i] = Math.sin(2 * Math.PI * i / size);
    let reversed = 0;
    for (let bit = 0; bit < bits; bit++) if (i >> bit & 1) reversed |= 1 << bits - 1 - bit;
    swap[i] = reversed;
  }
  /** The forward transform of a + ib at half the size, in place. */
  const complex = () => {
    for (let i = 0; i < half; i++) {
      const j = swap[i];
      if (j <= i) continue;
      const x = a[i], y = b[i];
      a[i] = a[j]; b[i] = b[j]; a[j] = x; b[j] = y;
    }
    for (let length = 2; length <= half; length <<= 1) {
      const middle = length >> 1, step = size / length;
      for (let start = 0; start < half; start += length) for (let j = 0, k = 0; j < middle; j++, k += step) {
        const p = start + j, q = p + middle, c = cos[k], s = sin[k];
        const x = a[q] * c + b[q] * s, y = b[q] * c - a[q] * s;
        a[q] = a[p] - x; b[q] = b[p] - y; a[p] += x; b[p] += y;
      }
    }
  };
  return {
    size,
    /** `wave` (size values) into the bins 0…size/2. */
    forward(wave: ArrayLike<number>, re: Float64Array, im: Float64Array) {
      for (let i = 0; i < half; i++) { a[i] = wave[2 * i]; b[i] = wave[2 * i + 1]; }
      complex();
      re[0] = a[0] + b[0]; re[half] = a[0] - b[0]; im[0] = im[half] = 0;
      for (let k = 1; k <= half >> 1; k++) {
        const j = half - k, c = cos[k], s = sin[k];
        const er = (a[k] + a[j]) / 2, ei = (b[k] - b[j]) / 2, or = (b[k] + b[j]) / 2, oi = (a[j] - a[k]) / 2;
        const x = or * c + oi * s, y = oi * c - or * s;
        re[k] = er + x; im[k] = ei + y; re[j] = er - x; im[j] = y - ei;
      }
    },
    /** Back from the bins 0…size/2, times size. */
    inverse(re: Float64Array, im: Float64Array, wave: Float32Array | Float64Array) {
      for (let k = 0; k < half; k++) {
        const j = half - k, c = cos[k], s = sin[k];
        const x = re[k] - re[j], y = im[k] + im[j];
        a[k] = re[k] + re[j] - x * s - y * c;
        b[k] = -(im[k] - im[j] + x * c - y * s);
      }
      complex();
      for (let i = 0; i < half; i++) { wave[2 * i] = a[i]; wave[2 * i + 1] = -b[i]; }
    },
  };
}
export type RealFft = ReturnType<typeof makeRealFft>;
