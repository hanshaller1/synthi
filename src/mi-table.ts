import { makeRealFft } from "./fft";
import type { Wavetable } from "./wavetable-file";

/* Own wavetables for the module machines: Plaits Wavetable and Braids WLIN
   read them in the form of their built-in waves, 64 waves with 128 values per
   period. A wave with 2 or 4 periods stands there as so many pieces, which the
   voice plays in turn. */

export type ModuleTable = {
  /** Plaits: running sums (4 more values per piece), Braids: 8 bits (1 more). */
  waves: Int16Array | Uint8Array;
  periods: number;
  /** What the values are multiplied by: 1 unless the sums would not fit. */
  gain: number;
  bytes: number;
};

const WAVES = 64, SIZE = 128;
/** The step between two running sums at full scale. */
const FULL_STEP = 1024;

/** The 64 waves at evenly spaced places of the table, with the harmonics that
 * fit. The loudest wave reaches full scale, as all built-in ones do; the
 * others keep their distance to it. */
function reduced({ count, periods, stages }: Wavetable) {
  const length = SIZE * periods, stage = stages.filter(({ limit }) => limit >= length / 2 - 1).at(-1) ?? stages[0];
  const { size, data } = stage, bins = Math.min(size, length) / 2;
  const forward = makeRealFft(size), back = makeRealFft(length), wave = new Float64Array(size);
  const re = new Float64Array(Math.max(size, length) / 2 + 1), im = new Float64Array(re.length);
  const waves = Array.from({ length: WAVES }, (_, i) => {
    const place = i / (WAVES - 1) * (count - 1), row = Math.min(count - 1, Math.floor(place)), next = Math.min(count - 1, row + 1), blend = place - row;
    for (let j = 0; j < size; j++) wave[j] = data[row * size + j] * (1 - blend) + data[next * size + j] * blend;
    re.fill(0); im.fill(0);
    forward.forward(wave, re, im);
    re[0] = im[0] = 0;
    re.fill(0, bins); im.fill(0, bins);
    const out = new Float64Array(length);
    back.inverse(re, im, out);
    return out;
  });
  let peak = 0;
  for (const wave of waves) for (const value of wave) peak = Math.max(peak, Math.abs(value));
  if (peak > 1e-6 * size) for (const wave of waves) for (let i = 0; i < length; i++) wave[i] /= peak;
  else for (const wave of waves) wave.fill(0);
  return waves;
}

function plaitsTable(table: Wavetable): ModuleTable {
  const { periods } = table, length = SIZE * periods, stride = SIZE + 4;
  let peak = 0;
  const sums = reduced(table).map((wave) => {
    let sum = 0, mean = 0;
    const out = wave.map((value) => { sum += value * FULL_STEP; mean += sum / length; return sum; });
    for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(out[i] -= mean));
    return out;
  });
  const gain = Math.max(1, peak / 32767), waves = new Int16Array(WAVES * periods * stride);
  sums.forEach((wave, row) => {
    for (let piece = 0; piece < periods; piece++) for (let i = 0; i < stride; i++)
      waves[(row * periods + piece) * stride + i] = Math.round(wave[(piece * SIZE + i) % length] / gain);
  });
  return { waves, periods, gain, bytes: waves.byteLength };
}

function braidsTable(table: Wavetable): ModuleTable {
  const { periods } = table, length = SIZE * periods, stride = SIZE + 1, waves = new Uint8Array(WAVES * periods * stride);
  reduced(table).forEach((wave, row) => {
    for (let piece = 0; piece < periods; piece++) for (let i = 0; i < stride; i++)
      waves[(row * periods + piece) * stride + i] = 128 + Math.round(127 * wave[(piece * SIZE + i) % length]);
  });
  return { waves, periods, gain: 1, bytes: waves.byteLength };
}

const forms = { plaits: new WeakMap<Wavetable, ModuleTable>(), braids: new WeakMap<Wavetable, ModuleTable>() };
/** The table as the machine of this family reads it. */
export function moduleTable(table: Wavetable, family: "plaits" | "braids"): ModuleTable {
  let form = forms[family].get(table);
  if (!form) forms[family].set(table, form = (family === "plaits" ? plaitsTable : braidsTable)(table));
  return form;
}
