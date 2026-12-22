import { makeRealFft } from "./fft";
import type { RealFft } from "./fft";
import { pcmWavHeader, WAV_HEADER_BYTES } from "./wav-header";

/** Own wavetables: a row of single waves the Wavetable engine travels through.
 *
 * Stored and exchanged as one WAV file (mono, 16 bit, 2048 values per wave),
 * the form Serum, Vital, Hive and Phase Plant read too. The chunk "clm " tells
 * them the length of a wave, "phwt" tells PHASE how many periods a wave holds. */
export const WAVE_SIZE = 2048;
export const MAX_WAVES = 256;
/** Periods of the sound one wave can hold: two or four for a sound with a sub
 * octave or fractional ratios. It is read one or two octaves lower then. */
export type WavePeriods = 1 | 2 | 4;
const isPeriods = (value: number): value is WavePeriods => value === 1 || value === 2 || value === 4;
/** The waves one after the other, each WAVE_SIZE values within ±1. */
export type WaveFrames = { waves: Float32Array; count: number; periods: WavePeriods };

const CLM = "<!>2048 10000000 wavetable (PHASE)";
const CLM_BYTES = CLM.length + CLM.length % 2;
const PHWT_BYTES = 4;
const PEAK = .98;

export function encodeWavetable({ waves, count, periods }: WaveFrames): Blob {
  const plain = new Uint8Array(WAV_HEADER_BYTES), dataBytes = count * WAVE_SIZE * 2;
  pcmWavHeader(new DataView(plain.buffer), 44100, 1, 16, dataBytes);
  // The two chunks go between the format and the data (its header is 8 bytes).
  const extra = 8 + CLM_BYTES + 8 + PHWT_BYTES, start = WAV_HEADER_BYTES + extra;
  const bytes = new Uint8Array(start + dataBytes), view = new DataView(bytes.buffer);
  bytes.set(plain.subarray(0, WAV_HEADER_BYTES - 8));
  bytes.set(plain.subarray(WAV_HEADER_BYTES - 8), start - 8);
  view.setUint32(4, bytes.length - 8, true);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i); };
  let at = WAV_HEADER_BYTES - 8;
  text(at, "clm "); view.setUint32(at + 4, CLM.length, true); text(at + 8, CLM);
  at += 8 + CLM_BYTES;
  text(at, "phwt"); view.setUint32(at + 4, PHWT_BYTES, true);
  view.setUint16(at + 8, 1, true); view.setUint16(at + 10, periods, true);
  for (let i = 0; i < count * WAVE_SIZE; i++)
    view.setInt16(start + i * 2, Math.max(-32768, Math.min(32767, Math.round(waves[i] * 32768))), true);
  return new Blob([bytes], { type: "audio/wav" });
}

/** Scales all waves together so that the loudest value reaches PEAK. */
export function normalizeWaves(waves: Float32Array): boolean {
  let peak = 0;
  for (const value of waves) peak = Math.max(peak, Math.abs(value));
  if (!(peak > 1e-5) || !Number.isFinite(peak)) return false;
  for (let i = 0; i < waves.length; i++) waves[i] *= PEAK / peak;
  return true;
}

const notATable = (detail: string) => new Error(`Das ist keine Wavetable: ${detail}`);
/** Reads the numbers of the file itself. A browser would resample them to the
 * rate of its audio output, and the waves would no longer start and end at
 * their edges. */
export function decodeWavetable(file: ArrayBuffer): WaveFrames {
  const view = new DataView(file), length = view.byteLength;
  const text = (offset: number, size: number) => {
    let value = "";
    for (let i = 0; i < size && offset + i < length; i++) value += String.fromCharCode(view.getUint8(offset + i));
    return value;
  };
  if (length < 12 || text(0, 4) !== "RIFF" || text(8, 4) !== "WAVE") throw notATable("PHASE liest Wavetables als WAV-Datei.");
  let format = 0, channels = 0, bits = 0, data: { at: number; bytes: number } | undefined;
  let marked = 0, periods: WavePeriods | undefined;
  for (let offset = 12; offset + 8 <= length;) {
    const type = text(offset, 4), size = view.getUint32(offset + 4, true), body = offset + 8, here = Math.min(size, length - body);
    if (type === "fmt " && here >= 16) {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      bits = view.getUint16(body + 14, true);
      // Extensible: the actual format starts its sub format.
      if (format === 0xfffe && here >= 26) format = view.getUint16(body + 24, true);
    } else if (type === "clm ") {
      const found = /^<!>(\d+)/.exec(text(body, Math.min(here, 16)));
      if (found) marked = +found[1];
    } else if (type === "phwt" && here >= 4 && view.getUint16(body, true) === 1) {
      const value = view.getUint16(body + 2, true);
      if (isPeriods(value)) periods = value;
    } else if (type === "data" && !data) data = { at: body, bytes: here };
    offset = body + size + size % 2;
  }
  const width = bits / 8, float = format === 3;
  if (!data || !channels || !(format === 1 && [1, 2, 3, 4].includes(width) || float && (width === 4 || width === 8)))
    throw notATable("Möglich sind unkomprimierte WAV-Dateien mit 8 bis 32 Bit.");
  const step = width * channels, total = Math.floor(data.bytes / step), start = data.at;
  const read = (i: number) => {
    const at = start + i * step;
    if (float) return width === 4 ? view.getFloat32(at, true) : view.getFloat64(at, true);
    if (width === 1) return (view.getUint8(at) - 128) / 128;
    if (width === 2) return view.getInt16(at, true) / 32768;
    if (width === 3) return (view.getUint16(at, true) | view.getInt8(at + 2) << 16) / 8388608;
    return view.getInt32(at, true) / 2147483648;
  };
  // Waves of another length say so; without a mark 2048 is the usual length,
  // and a short file is one single wave.
  const own = periods !== undefined;
  const size = !own && marked >= 16 && marked <= 16384 ? marked : total >= WAVE_SIZE && total % WAVE_SIZE === 0 ? WAVE_SIZE : total <= 4096 ? total : 0;
  if (total < 16 || !size || total < size) throw notATable(`Ihre Länge von ${total} Werten ist kein Vielfaches von ${WAVE_SIZE}.`);
  const found = Math.floor(total / size), count = Math.min(MAX_WAVES, found);
  if (found > MAX_WAVES * 8) throw notATable(`Sie enthielte ${found} Wellen, möglich sind ${MAX_WAVES}.`);
  const waves = new Float32Array(count * WAVE_SIZE), source = new Float64Array(size);
  const convert = size === WAVE_SIZE ? undefined : waveResizer(size);
  for (let wave = 0; wave < count; wave++) {
    // More waves than fit: evenly spread ones, the first and last included.
    const from = count === found ? wave : Math.round(wave * (found - 1) / (count - 1));
    for (let i = 0; i < size; i++) {
      const value = read(from * size + i);
      source[i] = Number.isFinite(value) ? value : 0;
    }
    if (convert) convert(source, waves.subarray(wave * WAVE_SIZE, (wave + 1) * WAVE_SIZE));
    else waves.set(source, wave * WAVE_SIZE);
  }
  // PHASE's own files keep their exact values: the same table stays the same audio.
  if (!own && !normalizeWaves(waves)) throw notATable("Sie enthält nur Stille.");
  return { waves, count, periods: periods ?? 1 };
}

/** Brings a wave of `size` values to WAVE_SIZE by its harmonics. */
function waveResizer(size: number) {
  const bins = Math.min(size / 2, WAVE_SIZE / 2), fast = Number.isInteger(Math.log2(size)) ? makeRealFft(size) : undefined;
  const out = makeRealFft(WAVE_SIZE), re = new Float64Array(Math.max(size, WAVE_SIZE) / 2 + 1), im = new Float64Array(re.length);
  return (source: Float64Array, target: Float32Array) => {
    re.fill(0); im.fill(0);
    if (fast) fast.forward(source, re, im);
    else for (let n = 0; n < bins; n++) for (let i = 0; i < size; i++) {
      const angle = 2 * Math.PI * (i * n % size) / size;
      re[n] += source[i] * Math.cos(angle); im[n] -= source[i] * Math.sin(angle);
    }
    re.fill(0, Math.ceil(bins)); im.fill(0, Math.ceil(bins));
    out.inverse(re, im, target);
    for (let i = 0; i < target.length; i++) target[i] /= size;
  };
}

/** One resolution of a table: every wave with its first `limit` harmonics in
 * `size` values. */
export type WaveStage = { limit: number; size: number; data: Float32Array };
/** A table ready to play. */
export type Wavetable = { count: number; periods: WavePeriods; stages: WaveStage[]; bytes: number };
/** Half-octave steps from the most harmonics down to one, with at least eight
 * values per period of the highest one (four for the top two): reading between
 * the values then stays clean. */
const STAGES: readonly (readonly [limit: number, size: number])[] = [
  [1023, 4096], [724, 4096], [512, 4096], [362, 4096], [256, 2048], [181, 2048], [128, 1024], [90, 1024], [64, 1024],
  [45, 512], [32, 512], [23, 512], [16, 256], [11, 256], [8, 256], [6, 256], [4, 256], [3, 256], [2, 256], [1, 256],
];
/** Harmonics kept of one period: 22 kHz at a played note of 43 Hz. */
const TOP_HARMONIC = 512;
/** Harmonics below −100 dB of the table's strongest one need no stage. */
const INAUDIBLE = 1e-5;

/** The played form of a table. Works in short pieces with `pause` in between. */
export async function buildWavetable({ waves, count, periods }: WaveFrames, pause: () => Promise<void>): Promise<Wavetable> {
  const top = Math.min(WAVE_SIZE / 2 - 1, TOP_HARMONIC * periods), forward = makeRealFft(WAVE_SIZE);
  const re = Array.from({ length: count }, () => new Float64Array(WAVE_SIZE / 2 + 1)), im = re.map((bins) => new Float64Array(bins.length));
  const strongest = new Float64Array(WAVE_SIZE / 2 + 1);
  let until = performance.now() + 6;
  const rest = async () => { if (performance.now() < until) return; await pause(); until = performance.now() + 6; };
  for (let wave = 0; wave < count; wave++) {
    forward.forward(waves.subarray(wave * WAVE_SIZE, (wave + 1) * WAVE_SIZE), re[wave], im[wave]);
    for (let n = 1; n <= top; n++) strongest[n] = Math.max(strongest[n], Math.hypot(re[wave][n], im[wave][n]));
    await rest();
  }
  const floor = INAUDIBLE * strongest.reduce((a, b) => Math.max(a, b), 0);
  let highest = 1;
  for (let n = 1; n <= top; n++) if (strongest[n] > floor) highest = n;
  const first = STAGES.filter(([limit]) => limit >= highest).length - 1;
  const stages: WaveStage[] = [], transforms = new Map<number, RealFft>();
  let bytes = 0;
  for (const [limit, size] of STAGES.slice(first)) {
    let transform = transforms.get(size);
    if (!transform) transforms.set(size, transform = makeRealFft(size));
    const data = new Float32Array(count * size), x = new Float64Array(size / 2 + 1), y = new Float64Array(size / 2 + 1);
    const used = Math.min(limit, top, size / 2 - 1);
    for (let wave = 0; wave < count; wave++) {
      // No constant part: it would only click with the envelope.
      x.fill(0); y.fill(0);
      for (let n = 1; n <= used; n++) { x[n] = re[wave][n] / WAVE_SIZE; y[n] = im[wave][n] / WAVE_SIZE; }
      transform.inverse(x, y, data.subarray(wave * size, (wave + 1) * size));
      await rest();
    }
    stages.push({ limit, size, data });
    bytes += data.byteLength;
  }
  return { count, periods, stages, bytes };
}

/** The place in the table (0…count−1) for a position 0…1 and the skew. */
export const wavePlace = (position: number, skew: number, count: number) =>
  Math.max(0, Math.min(1, position)) ** 2 ** (skew * 2) * (count - 1);

/** One wave at a place of the table, for drawing. */
export function waveAt(table: Wavetable, place: number, points = 256): Float32Array {
  const stage = table.stages.find(({ size }) => size <= 1024) ?? table.stages[table.stages.length - 1];
  const wave = Math.max(0, Math.min(table.count - 1, Math.floor(place))), next = Math.min(table.count - 1, wave + 1), blend = place - wave;
  return Float32Array.from({ length: points }, (_, i) => {
    const x = i / points * stage.size, k = Math.floor(x), t = x - k, after = (k + 1) % stage.size;
    const value = (row: number) => stage.data[row * stage.size + k] * (1 - t) + stage.data[row * stage.size + after] * t;
    return value(wave) * (1 - blend) + value(next) * blend;
  });
}

/** Where in the wave a warped phase reads: the formulas of the oscillators. */
export function warpPhase(at: number, warp: number, mode: number) {
  const amount = Math.abs(warp), phase = warp < 0 ? 1 - at : at;
  let bent = phase;
  if (amount > 0) switch (Math.round(mode)) {
    case 0: bent = phase ** (1 + amount * 3); break;
    case 1: bent = phase * (1 - amount) + (Math.asin(Math.sin(Math.sin(2 * Math.PI * phase) * (1 + amount * 7))) + Math.PI / 2) / Math.PI * amount; break;
    case 2: bent = phase * (1 + amount * 7) % 1; break;
    default: bent = phase * (1 - amount) + (phase < .5 ? phase * 2 : 2 - phase * 2) * amount;
  }
  if (warp < 0) bent = 1 - bent;
  return bent - Math.floor(bent);
}
