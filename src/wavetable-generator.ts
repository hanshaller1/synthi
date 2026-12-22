import { SynthEngine } from "./audio";
import { elektronLayerCost, isElektronEngine } from "./elektron-config";
import { makeRealFft } from "./fft";
import { makeProject, midiHz, PARAMS } from "./model";
import type { Param, Patch } from "./model";
import { integral, PARAMETER_REGISTRY, setParameters } from "./parameters";
import { TRACK_COUNT } from "./track-layout";
import { normalizeWaves, WAVE_SIZE } from "./wavetable-file";
import type { WaveFrames, WavePeriods } from "./wavetable-file";
import { pauseWork } from "./wavetable-store";

/** Makes a wavetable from the sound of a patch: 64 waves along the travel of
 * one parameter, or along the time of one long note. */
export const TABLE_WAVES = 64;
export type TablePath = { kind: "parameter"; key: Param; from: number; to: number } | { kind: "time"; from: number; to: number };
export type TableRequest = {
  patch: Patch;
  path: TablePath;
  /** The note the sound is taken at. */
  note: number;
  /** How long a note has sounded when its wave is taken (parameter path). */
  moment: number;
  /** Take the track's filter and drive along. */
  filter: boolean;
  /** Take the modulation of the patch along. */
  modulation: boolean;
};
/** `suitability`: the share of the sound that repeats with every wave, 0…1.
 * Noise, beating and inharmonic partials are the rest, which a table loses. */
export type GeneratedTable = { frames: WaveFrames; suitability: number };
export const MOMENT_RANGE = [.02, 2] as const;
export const TIME_RANGE = [.01, 8] as const;

const RATE = 44100;
/** Before the notes start, gains and effects of the fresh graph settle. */
const LEAD = 12800 / RATE;
/** Periods one wave is measured over. */
const PERIODS = 8;
const BLOCK = PERIODS * WAVE_SIZE;
/** From here on a note is fully open: its start would blur a wave. */
const OPEN = .009;
/** Voices one engine renders without taking any of them away again (see the
 * layer budget in SynthEngine.noteOn). */
const LAYER_BUDGET = 48;

/** Fully open. The control's lowest resonance still lifts the top octave by a
 * decibel or two; three decibels below it the filter is flat. */
const FILTER_OFF = {
  filterType: "lowpass", filterVersion: 2, cutoff: PARAMS.cutoff[1], resonance: 20 * Math.log10(Math.SQRT1_2), filterAmount: 0, filterVelocity: 0, drive: 0, drivePosition: 0,
} satisfies Partial<Patch>;
/** Level, place and pitch are not part of a table. */
export const LEFT_OUT: ReadonlySet<string> = new Set(["level", "amplitude", "pan", "panSpread", "tune", "glide", "unison", "unisonDetune", "unisonWidth", "detune", "drift", "noise", "send1", "send2"]);
/** The sound alone: no effects, no mix, no second voice, an open envelope. */
function bareSound(patch: Patch, filter: boolean, modulation: boolean): Patch {
  return {
    ...patch,
    unison: 1, noise: 0, drift: 0, detune: 0, tune: 0, accent: 0, glide: 0, voiceMode: "poly",
    pan: 0, panSpread: 0, level: .5, send1: 0, send2: 0,
    attack: PARAMS.attack[0], ampHold: PARAMS.ampHold[0], decay: PARAMS.decay[0], sustain: 1, release: PARAMS.release[0],
    fxEnabled: { saturationMode: false, modulationMode: false, delayMode: false, reverbMode: false },
    fxPlugins: undefined, strip: { ...patch.strip, enabled: false },
    ...(filter ? {} : FILTER_OFF),
    mods: modulation ? patch.mods.filter(({ target }) => !LEFT_OUT.has(target) && PARAMETER_REGISTRY[target as Param]?.scope !== "fx") : [],
  };
}

/** The value of the parameter for wave `index`: even steps, in octaves where
 * the control works in octaves. */
export function pathValue({ key, from, to }: { key: Param; from: number; to: number }, index: number, count = TABLE_WAVES) {
  const x = count > 1 ? index / (count - 1) : 0, log = PARAMETER_REGISTRY[key].scale === "log" && from > 0 && to > 0;
  const value = log ? from * (to / from) ** x : from + (to - from) * x;
  return integral.has(key) || PARAMETER_REGISTRY[key].options ? Math.round(value) : value;
}

type Take = { data: Float32Array; at: number };
const aborted = () => new DOMException("Abgebrochen", "AbortError");

export async function generateWavetable(request: TableRequest, signal: AbortSignal, progress: (share: number) => void): Promise<GeneratedTable> {
  const { path, note, moment, modulation } = request, check = () => { if (signal.aborted) throw aborted(); };
  const hz = midiHz(note), window = PERIODS / hz * 1.06 + .003;
  const filter = request.filter || path.kind === "parameter" && sweepsFilter(path.key);
  const sound = bareSound(request.patch, filter, modulation);
  const takes: Take[] = [];
  if (path.kind === "time") {
    const [data] = await renderNotes([sound], note, Math.max(path.from, path.to) + OPEN + window, signal);
    for (let i = 0; i < TABLE_WAVES; i++) takes.push({ data, at: Math.max(OPEN, path.from + (path.to - path.from) * i / (TABLE_WAVES - 1) - window / 2) });
    progress(.5);
  } else {
    // A control with few positions repeats them.
    const values = Array.from({ length: TABLE_WAVES }, (_, i) => pathValue(path, i)), distinct = [...new Set(values)];
    const patches = distinct.map((value) => setParameters(sound, { [path.key]: value }));
    const cost = isElektronEngine(sound.engine) ? elektronLayerCost(sound) : 1;
    const size = Math.max(1, Math.min(TRACK_COUNT, Math.floor(LAYER_BUDGET / Math.max(1, cost))));
    const groups = Array.from({ length: Math.ceil(patches.length / size) }, (_, i) => patches.slice(i * size, (i + 1) * size));
    const rendered: Float32Array[][] = [];
    let next = 0, done = 0;
    // A few renders side by side; each has a thread of its own.
    await Promise.all(Array.from({ length: Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) >> 1)) }, async () => {
      while (next < groups.length) {
        const index = next++;
        rendered[index] = await renderNotes(groups[index], note, moment + window, signal);
        progress(.7 * ++done / groups.length);
      }
    }));
    const recordings = rendered.flat();
    for (const value of values) takes.push({ data: recordings[distinct.indexOf(value)], at: moment });
  }
  check();
  return analyse(takes, hz, check, (share) => progress(.7 + .3 * share));
}
/** A way along a control of the filter always takes the filter along. */
export const sweepsFilter = (key: Param) => /filter/i.test(PARAMETER_REGISTRY[key].group);

/** One note per patch, each on a track of its own, so none rings into the
 * next. The result starts with the note. */
async function renderNotes(patches: Patch[], note: number, seconds: number, signal: AbortSignal): Promise<Float32Array[]> {
  const context = new OfflineAudioContext(patches.length, Math.ceil((LEAD + seconds + .01) * RATE), RATE);
  const engine = new SynthEngine(context, new Map());
  try {
    const project = makeProject("empty");
    project.masterFx = { ...project.masterFx, enabled: false };
    project.tracks = project.tracks.map((track, i) => patches[i] ? { ...track, patch: patches[i], mute: false, solo: false, fader: 0 } : track);
    engine.update(project);
    await engine.prepare(project);
    if (signal.aborted) throw aborted();
    if (!engine.combAvailable) throw new Error("Der Wavetable-Generator benötigt AudioWorklet über HTTPS oder localhost.");
    // The tracks alone: master chain and limiter stay out.
    engine.analyser.disconnect();
    const merger = context.createChannelMerger(patches.length);
    patches.forEach((_, i) => engine.sampleTap(i).connect(merger, 0, i));
    merger.connect(context.destination);
    patches.forEach((patch, i) => engine.trigger(i, note, .8, patch, LEAD, seconds));
    engine.finishScheduling();
    await pauseWork();
    const buffer = await context.startRendering(), start = Math.round(LEAD * RATE);
    if (signal.aborted) throw aborted();
    return patches.map((_, i) => buffer.getChannelData(i).slice(start));
  } finally { engine.dispose(); }
}

const TAPS = 32, FRACTIONS = 256;
let kernel: Float32Array | undefined;
/** Windowed sinc for reading between samples. */
const sincKernel = () => kernel ??= Float32Array.from({ length: (FRACTIONS + 1) * TAPS }, (_, index) => {
  const fraction = Math.floor(index / TAPS) / FRACTIONS, x = index % TAPS - (TAPS / 2 - 1) - fraction;
  return (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * Math.cos(Math.PI * x / (TAPS + 2)) ** 2;
});
function readBlock(data: Float32Array, start: number, step: number, out: Float64Array) {
  const taps = sincKernel();
  for (let i = 0; i < out.length; i++) {
    const at = start + i * step, whole = Math.floor(at), place = (at - whole) * FRACTIONS, row = Math.floor(place), blend = place - row;
    let value = 0;
    for (let k = 0; k < TAPS; k++) {
      const sample = data[whole + k - (TAPS / 2 - 1)];
      if (sample) value += sample * (taps[row * TAPS + k] + (taps[(row + 1) * TAPS + k] - taps[row * TAPS + k]) * blend);
    }
    out[i] = value;
  }
}

type Measured = { re: Float64Array; im: Float64Array; shares: [number, number, number] };
type Wave = { x: Float64Array; y: Float64Array };
async function analyse(takes: Take[], hz: number, check: () => void, progress: (share: number) => void): Promise<GeneratedTable> {
  const block = new Float64Array(BLOCK), full = makeRealFft(BLOCK), half = makeRealFft(BLOCK / 2);
  const re = new Float64Array(BLOCK / 2 + 1), im = new Float64Array(BLOCK / 2 + 1);
  const halves = [0, 1].map(() => ({ re: new Float64Array(BLOCK / 4 + 1), im: new Float64Array(BLOCK / 4 + 1) }));
  /** How far the pitch lies off, as a factor: the turn of the harmonics from
   * the first half of the block to the second. */
  const deviation = (harmonics: number) => {
    halves.forEach((bins, i) => half.forward(block.subarray(i * BLOCK / 2, (i + 1) * BLOCK / 2), bins.re, bins.im));
    const [a, b] = halves;
    let sum = 0, weight = 0;
    for (let n = 1; n <= harmonics; n++) {
      const bin = n * PERIODS / 2, x = b.re[bin] * a.re[bin] + b.im[bin] * a.im[bin], y = b.im[bin] * a.re[bin] - b.re[bin] * a.im[bin];
      const energy = Math.hypot(x, y);
      sum += Math.atan2(y, x) * n * energy;
      weight += n * n * energy;
    }
    return weight ? sum / weight / (2 * Math.PI * PERIODS / 2) : 0;
  };
  const measure = ({ data, at }: Take, pitch: number) => {
    readBlock(data, at * RATE, RATE / pitch / WAVE_SIZE, block);
    // A steady decay would smear every partial over its neighbours.
    let early = 0, late = 0;
    for (let i = 0; i < BLOCK; i++) if (i < BLOCK / 2) early += block[i] ** 2; else late += block[i] ** 2;
    const slope = early > 0 && late > 0 ? Math.log(late / early) / BLOCK : 0;
    if (slope && Math.abs(slope * BLOCK) < 6) for (let i = 0; i < BLOCK; i++) block[i] *= Math.exp(-slope * (i - BLOCK / 2));
    return early + late;
  };
  const shares = (): [number, number, number] => {
    full.forward(block, re, im);
    let all = 0, one = 0, two = 0, four = 0;
    for (let bin = 1; bin < BLOCK / 2; bin++) {
      const energy = re[bin] ** 2 + im[bin] ** 2;
      all += energy;
      if (bin % PERIODS === 0) one += energy;
      if (bin % (PERIODS / 2) === 0) two += energy;
      if (bin % (PERIODS / 4) === 0) four += energy;
    }
    return all > 0 ? [one / all, two / all, four / all] : [0, 0, 0];
  };
  const measured: Measured[] = [], loudness: number[] = [];
  for (const [index, take] of takes.entries()) {
    let pitch = hz, energy = measure(take, pitch), best = shares();
    if (energy / BLOCK > 1e-12) {
      // Instruments are rarely exactly in tune. First roughly by the lowest
      // harmonics, then by more of them; kept only where it fits better.
      for (const harmonics of [3, 12, 48]) {
        const next = pitch * (1 + deviation(harmonics));
        if (!(Math.abs(next / hz - 1) < .035) || Math.abs(next / pitch - 1) < 1e-6) break;
        measure(take, next);
        const found = shares();
        if (Math.max(...found) < Math.max(...best)) break;
        best = found; pitch = next;
      }
      energy = measure(take, pitch);
      best = shares();
    }
    loudness.push(energy / BLOCK);
    measured.push({ re: re.slice(), im: im.slice(), shares: best });
    if (index % 4 === 3) { progress(index / takes.length); await pauseWork(); check(); }
  }
  const loudest = Math.max(...loudness);
  if (!(loudest > 1e-10)) throw new Error("Der Klang bleibt in diesem Bereich still.");
  const heard = (index: number) => loudness[index] > loudest * 1e-6;
  const mean = (which: 0 | 1 | 2) => {
    let sum = 0, count = 0;
    measured.forEach((wave, i) => { if (heard(i)) { sum += wave.shares[which]; count++; } });
    return sum / count;
  };
  // Two or four periods per wave where that catches most of what one leaves
  // out: a sub octave or fractional ratios. Noise lies everywhere instead.
  const [one, two, four] = [mean(0), mean(1), mean(2)];
  let periods: WavePeriods = 1, suitability = one;
  if (1 - one > .005 && two - one > (1 - one) / 2) { periods = 2; suitability = two; }
  if (1 - suitability > .005 && four - suitability > (1 - suitability) / 2) { periods = 4; suitability = four; }

  // The harmonics of every wave, all equally loud: the recording ends at half
  // the rate. A silent wave takes the nearest one that sounds.
  const size = WAVE_SIZE / 2, top = Math.min(size - 1, Math.floor(RATE * .48 / hz * periods)), spacing = PERIODS / periods;
  const strongest = loudness.indexOf(loudest), sounding = loudness.flatMap((_, i) => heard(i) ? i : []);
  const waves = loudness.map((_, index): Wave => {
    const from = measured[sounding.reduce((best, i) => Math.abs(i - index) < Math.abs(best - index) ? i : best, strongest)];
    const x = new Float64Array(size + 1), y = new Float64Array(size + 1);
    let energy = 0;
    for (let n = 1; n <= top; n++) { x[n] = from.re[n * spacing]; y[n] = from.im[n * spacing]; energy += x[n] ** 2 + y[n] ** 2; }
    const gain = energy ? 1 / Math.sqrt(energy) : 0;
    for (let n = 1; n <= top; n++) { x[n] *= gain; y[n] *= gain; }
    return { x, y };
  });
  // Between two waves the played table reads a straight mix of both. Where a
  // harmonic turns its sign on the way (pulse width, sync, FM) only its own
  // phase gives the right level there; where oscillators run freely against
  // each other the phases say nothing, and mixing them would cancel. So every
  // harmonic takes the course that foretells each wave best from its two
  // neighbours: as recorded, with each wave turned to fit the one beside it,
  // or with one phase throughout.
  const transform = makeRealFft(WAVE_SIZE), shape = new Float64Array(WAVE_SIZE);
  const turn = (wave: Wave, shift: number): Wave => {
    const x = new Float64Array(size + 1), y = new Float64Array(size + 1);
    for (let n = 1; n <= top; n++) {
      const c = Math.cos(n * shift), s = Math.sin(n * shift);
      x[n] = wave.x[n] * c - wave.y[n] * s; y[n] = wave.x[n] * s + wave.y[n] * c;
    }
    return { x, y };
  };
  const fitted = (wave: Wave, to: Wave) => {
    const cx = new Float64Array(size + 1), cy = new Float64Array(size + 1);
    for (let n = 1; n <= top; n++) { cx[n] = to.x[n] * wave.x[n] + to.y[n] * wave.y[n]; cy[n] = to.y[n] * wave.x[n] - to.x[n] * wave.y[n]; }
    transform.inverse(cx, cy, shape);
    let best = 0;
    for (let i = 1; i < WAVE_SIZE; i++) if (shape[i] > shape[best]) best = i;
    const before = shape[(best + WAVE_SIZE - 1) % WAVE_SIZE], after = shape[(best + 1) % WAVE_SIZE], bend = before - 2 * shape[best] + after;
    return turn(wave, -(best + (bend ? (before - after) / 2 / bend : 0)) / WAVE_SIZE * 2 * Math.PI);
  };
  const turned = waves.slice();
  for (const direction of [1, -1])
    for (let i = strongest + direction; i >= 0 && i < waves.length; i += direction) turned[i] = fitted(waves[i], turned[i - direction]);
  const px = new Float64Array(size + 1), py = new Float64Array(size + 1);
  for (const { x, y } of turned) for (let n = 1; n <= top; n++) {
    const level = Math.hypot(x[n], y[n]);
    px[n] += x[n] * level; py[n] += y[n] * level;
  }
  const steady = waves.map(({ x, y }): Wave => {
    const u = new Float64Array(size + 1), v = new Float64Array(size + 1);
    for (let n = 1; n <= top; n++) {
      const level = Math.hypot(x[n], y[n]), length = Math.hypot(px[n], py[n]);
      u[n] = length ? level * px[n] / length : level; v[n] = length ? level * py[n] / length : 0;
    }
    return { x: u, y: v };
  });
  const courses = [waves, turned, steady], course = new Uint8Array(size + 1);
  for (let n = 1; n <= top; n++) {
    const errors = courses.map((list) => {
      let error = 0;
      for (let i = 1; i < list.length - 1; i++) {
        const { x, y } = list[i];
        error += (Math.hypot(list[i - 1].x[n] + list[i + 1].x[n], list[i - 1].y[n] + list[i + 1].y[n]) / 2 - Math.hypot(x[n], y[n])) ** 2;
      }
      return error;
    });
    const least = Math.min(...errors);
    course[n] = errors.findIndex((error) => error <= least * 1.2 + 1e-12);
  }
  const out = new Float32Array(waves.length * WAVE_SIZE), x = new Float64Array(size + 1), y = new Float64Array(size + 1);
  for (let index = 0; index < waves.length; index++) {
    for (let n = 1; n <= top; n++) { const from = courses[course[n]][index]; x[n] = from.x[n]; y[n] = from.y[n]; }
    transform.inverse(x, y, out.subarray(index * WAVE_SIZE, (index + 1) * WAVE_SIZE));
  }
  normalizeWaves(out);
  progress(1);
  return { frames: { waves: out, count: waves.length, periods }, suitability };
}
