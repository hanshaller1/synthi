import { makeRealFft } from "./fft";
import { PARAMS } from "./model";
import type { Param } from "./model";
import type { Wavetable } from "./wavetable-file";

/** The parameters the oscillator for own wavetables follows. */
export const TABLE_KEYS = ["shape", "wtWarp", "wtWarpMode", "wtSpread", "wtMorphSkew", "wtPhase", "wtPhaseReset", "wtRandomPhase"] as const satisfies readonly Param[];

// Own wavetables arrive once per context in band-limited stages, computed on
// the main thread, and all voices read the same data. A moving position only
// blends two waves. Warp bends the wave in time and is band-limited anew
// whenever something about it changes.
export const tableProcessor = `
const phaseTableFft = ${makeRealFft.toString()};
const phaseTableBank = new Map();
// Shared by all voices, which run one after the other: transforms and work
// space must not be made on the audio thread while notes play.
const phaseTableWork = Object.fromEntries([1024,2048].map(size=>[size,{
  fft:phaseTableFft(size),re:new Float64Array(size/2+1),im:new Float64Array(size/2+1),wave:new Float64Array(size),
  log:Float64Array.from({length:size},(_,i)=>Math.log(i/size)),sine:Float64Array.from({length:size},(_,i)=>Math.sin(2*Math.PI*i/size))}]));
const phaseTableBlend = new Float32Array(2048);
class PhaseTableOscillator extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 440, minValue: 0, maxValue: 24000, automationRate: 'a-rate' },
      { name: 'detune', defaultValue: 0, minValue: -19200, maxValue: 19200, automationRate: 'a-rate' },
      { name: 'active', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      ...${JSON.stringify(TABLE_KEYS.map((name) => ({ name, minValue: PARAMS[name][0], maxValue: PARAMS[name][1], defaultValue: PARAMS[name][2], automationRate: "k-rate" })))}
    ];
  }
  constructor(options) {
    super();
    const o = options.processorOptions;
    if (o.table) phaseTableBank.set(o.tableKey, o.table);
    this.table = phaseTableBank.get(o.tableKey);
    this.layer = o.position || 0;
    this.phase = 0; this.phaseInitialized = false;
    this.stage = -1; this.place = -1;
    this.warped = null; this.previous = null; this.built = new Float64Array(4);
    this.started = false; this.disposed = false;
    this.port.onmessage = ({data}) => {
      if (data === 'dispose') { this.disposed = true; this.table = undefined; this.port.close(); }
      else if (data.dropTable) phaseTableBank.delete(data.dropTable);
    };
  }
  // The wave at \`place\`, warped and with \`limit\` harmonics, into \`out\`. The
  // four modes are those of the built-in tables (see spectral-worklet.ts).
  bend(out, place, warp, mode, limit) {
    const size = out.length, { fft, re, im, wave, log, sine } = phaseTableWork[size], { count, stages } = this.table;
    let stage = stages[0];
    for (const s of stages) { stage = s; if (s.size <= 2048) break; }
    const n = stage.size, mask = n - 1, row = Math.min(count - 1, Math.floor(place)), a = row * n, b = Math.min(count - 1, row + 1) * n, blend = place - row, data = stage.data, source = phaseTableBlend;
    for (let i = 0; i < n; i++) source[i] = data[a + i] + (data[b + i] - data[a + i]) * blend;
    const amount = Math.abs(warp), back = warp < 0;
    for (let i = 0; i < size; i++) {
      const k = back ? size - i : i, phase = k / size;
      let bent = phase;
      if (amount > 0) {
        if (mode === 0) bent = k === 0 ? 0 : k === size ? 1 : Math.exp((1 + amount * 3) * log[k]);
        else if (mode === 1) {
          // asin(sin(x)): a triangle over x.
          const turn = sine[k & size - 1] * (1 + amount * 7) / (2 * Math.PI) + .25, t = turn - Math.floor(turn);
          bent = phase * (1 - amount) + (t < .5 ? 2 * t : 2 - 2 * t) * amount;
        } else if (mode === 2) bent = phase * (1 + amount * 7) % 1;
        else bent = phase * (1 - amount) + (phase < .5 ? phase * 2 : 2 - phase * 2) * amount;
      }
      if (back) bent = 1 - bent;
      const x = (bent - Math.floor(bent)) * n, j = Math.floor(x), t = x - j;
      const y0 = source[j - 1 & mask], y1 = source[j & mask], y2 = source[j + 1 & mask], y3 = source[j + 2 & mask];
      wave[i] = y1 + .5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
    }
    fft.forward(wave, re, im);
    re[0] = im[0] = 0;
    re.fill(0, limit + 1); im.fill(0, limit + 1);
    fft.inverse(re, im, out);
    for (let i = 0; i < size; i++) out[i] /= size;
  }
  process(inputs, outputs, p) {
    if (this.disposed) return false;
    const out = outputs[0][0];
    if (!out) return true;
    const f = p.frequency, detune = p.detune, active = p.active, table = this.table, frames = out.length;
    if (active.length === 1 && active[0] === 0 || !table) {
      out.fill(0);
      if (active.length === 1 && active[0] === 0 && this.started) { this.port.postMessage('ended'); return false; }
      if (!table && active[active.length - 1] >= .5) this.started = true;
      return true;
    }
    const { count, periods, stages } = table, end = frames - 1;
    const hz = (i) => Math.max(0, Math.min(sampleRate * .45, f[f.length === 1 ? 0 : i] * Math.pow(2, detune[detune.length === 1 ? 0 : i] / 1200))) / periods;
    const first = hz(0), last = f.length === 1 && detune.length === 1 ? first : hz(end), highest = Math.max(1, first, last);
    const position = Math.max(0, Math.min(1, p.shape[0] + this.layer * p.wtSpread[0] * .5));
    const target = Math.pow(position, Math.pow(2, p.wtMorphSkew[0] * 2)) * (count - 1), warp = p.wtWarp[0], mode = Math.round(p.wtWarpMode[0]);
    if (!this.phaseInitialized) {
      let start = 0;
      while (start < end && active[active.length === 1 ? 0 : start] < .5) start++;
      this.phase = ((p.wtPhase[0] + (p.wtPhaseReset[0] < .5 ? (currentFrame + start) / sampleRate * first : 0) + (p.wtRandomPhase[0] >= .5 ? Math.random() : 0)) % 1 + 1) % 1;
      if (active[active.length === 1 ? 0 : start] >= .5) this.phaseInitialized = true;
      this.place = target;
    }
    const steady = first === last && f.length === 1 && detune.length === 1, step = first / sampleRate;
    // Harmonics above half the rate fold back. Up to this one they land above
    // 18 kHz, so a stage half an octave too rich stays clean.
    const ceiling = Math.max(sampleRate * .5, sampleRate - 18000) / highest;
    let stage = stages.length - 1;
    for (let i = 0; i < stages.length; i++) if (stages[i].limit <= ceiling) { stage = i; break; }
    const warping = Math.abs(warp) > 1e-4;
    let phase = this.phase;
    // Straight again, and the last block has faded to it: the shared stages
    // take over with the same wave.
    if (this.warped && !warping && this.built[1] === 0) { this.warped = this.previous = null; this.stage = stage; }
    if (warping || this.warped) {
      const limit = Math.max(1, Math.min(512, Math.floor(sampleRate * .45 / highest))), size = limit > 256 ? 2048 : 1024;
      if (!this.warped || this.warped.length !== size) {
        // Entering: from the wave as it sounded so far, at the start of the
        // note from the one it starts with.
        if (!this.warped) {
          if (this.started) this.built.set([this.place, 0, mode, limit]); else this.built.set([target, warp, mode, limit]);
        }
        this.warped = new Float32Array(size); this.previous = new Float32Array(size);
        this.bend(this.warped, this.built[0], this.built[1], this.built[2], Math.min(this.built[3], size / 2 - 1));
      }
      const built = this.built, next = warping ? warp : 0;
      const changed = built[0] !== target || built[1] !== next || built[2] !== mode || built[3] !== limit;
      if (changed) {
        const swap = this.previous; this.previous = this.warped; this.warped = swap;
        this.bend(this.warped, target, next, mode, limit);
        built[0] = target; built[1] = next; built[2] = mode; built[3] = limit;
      }
      const now = this.warped, before = this.previous, mask = size - 1;
      for (let i = 0; i < frames; i++) {
        if (active[active.length === 1 ? 0 : i] < .5) { out[i] = 0; continue; }
        this.started = true;
        const x = phase * size, j = Math.floor(x), t = x - j, h = j - 1 & mask, k = j + 1 & mask, l = j + 2 & mask;
        let y0 = now[h], y1 = now[j], y2 = now[k], y3 = now[l];
        if (changed) { const old = 1 - (i + 1) / frames; y0 += (before[h] - y0) * old; y1 += (before[j] - y1) * old; y2 += (before[k] - y2) * old; y3 += (before[l] - y3) * old; }
        out[i] = y1 + .5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
        phase += steady ? step : hz(i) / sampleRate;
        phase -= Math.floor(phase);
      }
      this.place = target;
    } else {
      const from = this.place, move = (target - from) / frames, fade = this.stage >= 0 && this.stage !== stage ? stages[this.stage] : null;
      const main = stages[stage];
      for (let i = 0; i < frames; i++) {
        if (active[active.length === 1 ? 0 : i] < .5) { out[i] = 0; continue; }
        this.started = true;
        const place = move ? from + move * (i + 1) : target, row = Math.min(count - 1, Math.floor(place)), blend = place - row;
        let value = this.read(main, row, blend, phase);
        if (fade) { const old = this.read(fade, row, blend, phase); value += (old - value) * (1 - (i + 1) / frames); }
        out[i] = value;
        phase += steady ? step : hz(i) / sampleRate;
        phase -= Math.floor(phase);
      }
      this.stage = stage; this.place = target;
    }
    this.phase = phase;
    return true;
  }
  // Four neighbouring values of the wave, blended with those of the next one.
  read(stage, row, blend, phase) {
    const size = stage.size, mask = size - 1, data = stage.data, a = row * size, x = phase * size, j = Math.floor(x), t = x - j;
    const h = j - 1 & mask, k = j + 1 & mask, l = j + 2 & mask;
    let y0 = data[a + h], y1 = data[a + j], y2 = data[a + k], y3 = data[a + l];
    if (blend > 0) { const b = a + size; y0 += (data[b + h] - y0) * blend; y1 += (data[b + j] - y1) * blend; y2 += (data[b + k] - y2) * blend; y3 += (data[b + l] - y3) * blend; }
    return y1 + .5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
  }
}
registerProcessor('phase-table-oscillator', PhaseTableOscillator);
`;

type Context = AudioContext | OfflineAudioContext;
const BANK_BYTES = 64 * 1024 * 1024;
const tableBanks = new WeakMap<Context, { tables: Map<Wavetable, string>; bytes: number; serial: number }>();
/** What a processor needs to play the table: its key, with the data itself on
 * the first use in this context. `dropped` are keys no longer kept there;
 * voices that play them hold on to their data. */
export function tableOptions(context: Context, table: Wavetable) {
  let bank = tableBanks.get(context);
  if (!bank) tableBanks.set(context, bank = { tables: new Map(), bytes: 0, serial: 0 });
  const known = bank.tables.get(table), key = known ?? `table-${++bank.serial}`, dropped: string[] = [];
  bank.tables.delete(table);
  bank.tables.set(table, key);
  if (!known) bank.bytes += table.bytes;
  while (bank.bytes > BANK_BYTES && bank.tables.size > 1) {
    const [old, id] = bank.tables.entries().next().value!;
    bank.tables.delete(old);
    bank.bytes -= old.bytes;
    dropped.push(id);
  }
  const { count, periods, stages } = table;
  return { options: { tableKey: key, table: known ? undefined : { count, periods, stages } }, dropped };
}
