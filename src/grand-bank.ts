import { useSyncExternalStore } from "react";
import { GRAND_MODEL, RECORDED_MODELS, UPRIGHT_MODEL, recordedModel } from "./keys";
import type { RecordedModel } from "./keys";
import { readStored, writeStored } from "./storage";

/* The recordings of the grand and of the upright piano: one file each beside
   the app (public/instruments), so nothing is loaded before a sound plays the
   instrument. Opened as a file, PHASE may not read what lies next to it: there
   the file is imported once and kept in this browser, like the voices of
   DA_VOICE.

   The file: "PGP1", the length of its JSON head (32 bit, little endian), the
   head, then the recordings as Ogg Opus, addressed from the end of the head.
   Every third key has strokes from soft to hard (the grand six, the upright
   four), each scaled to the same peak; the head says how loud and how bright
   it was. Where a stroke rings for longer than its recording, the end of it
   repeats: from `flat` on the decay was taken out of it, and playing puts it
   back (grand.ts). */

/** `title`: how the name in the head of its file starts. `size`: MB. */
export const PIANOS = {
  [GRAND_MODEL]: { file: "salamander-grand.phasepiano", store: "salamander-grand", title: "Salamander", name: "Flügel", size: 22 },
  [UPRIGHT_MODEL]: { file: "meta-upright.phasepiano", store: "meta-upright", title: "Meta Piano", name: "Klavier", size: 13 },
} as const satisfies Record<RecordedModel, { file: string; store: string; title: string; name: string; size: number }>;
/** The lowest recorded key and the keys from one recording to the next. */
export const GRAND_LOWEST = 21;
export const GRAND_SPACING = 3;
/** Rate the recordings are kept at (Opus knows no other). */
const RATE = 48000;

type Place = readonly [offset: number, bytes: number];
export type GrandStrokeInfo = {
  /** Loudness of the first 0.4 s and brightness (share above the shelf), dB. */
  level: number; bright: number; seconds: number;
  /** Start and end of the repeated part, start of the levelled part (s), its decay (dB/s). */
  loop?: readonly [start: number, end: number, flat: number, rate: number];
  /** How far the stroke has decayed where the levelled part starts, dB. */
  drop?: number;
  /** Missing where the recording was not good enough: the next stroke plays. */
  at?: Place;
};
type Clip = { at: Place; gain: number };
/** What the upright's file says beyond the grand's. */
type Extra = {
  /** Velocities (0…1) at which the strokes were played. */
  strokes?: number[];
  /** Brightness per recorded key and stroke, evened out over the keys, dB. */
  tone?: number[][];
  /** The tuning of the whole instrument, where `cents` holds that of single recordings. */
  stretch?: number[];
  /** The lowest key without a damper, and the keys from one echo to the next. */
  undamped?: number; echoSpacing?: number;
};
type Head = Extra & {
  format: 1; name: string; author: string;
  velocities: number[]; zones: GrandStrokeInfo[][]; cents: number[]; loud: number[];
  release: Clip[]; echo: Clip[]; pedal: Clip[]; strings: { at: Place }; room: { at: Place };
};
export type GrandClip = { buffer: AudioBuffer; gain: number };
/** An impulse response and the gain that gives it the energy of a unit impulse. */
export type GrandSpace = { buffer: AudioBuffer; gain: number };
export type GrandBank = Omit<Extra, "strokes"> & {
  model: RecordedModel;
  velocities?: readonly number[];
  /** Per recorded key the strokes, soft to hard; a device with little memory leaves some out. */
  strokes: ({ info: GrandStrokeInfo; buffer?: AudioBuffer })[][];
  cents: readonly number[];
  loud: readonly number[];
  release: GrandClip[];
  echo: GrandClip[];
  pedal: GrandClip[];
  /** The open strings and the room, per sample rate: a convolver takes no other. */
  spaces: Map<number, { strings: GrandSpace; room: GrandSpace }>;
};
export type GrandState = { phase: "idle" | "loading" | "ready" | "missing"; progress: number; error?: string };

const RETRY_AFTER = 10_000;
/** A download that brings nothing for so long has failed (ms). */
const STALLED = 20_000;
/** The share of the progress that the download takes; decoding has the rest. */
const DOWNLOAD = .8;
type Recordings = {
  model: RecordedModel; state: GrandState; bank?: GrandBank; load?: Promise<void>; release?: number;
  /** Counts the loads: one that an import has overtaken reports nothing more. */
  attempt: number;
  /** After a failed load: when playing may try again by itself (ms, performance.now()). */
  retryAt: number;
  impulses?: { strings: ArrayBuffer; room: ArrayBuffer };
};
const recordings = Object.fromEntries(RECORDED_MODELS.map((model): [number, Recordings] =>
  [model, { model, state: { phase: "idle", progress: 0 }, attempt: 0, retryAt: 0 }])) as Record<RecordedModel, Recordings>;
const listeners = new Set<() => void>();
const publish = (piano: Recordings, next: GrandState) => { piano.state = next; for (const listener of listeners) listener(); };
export const grandState = (model: RecordedModel) => recordings[model].state;
/** The state of the recordings a Keys model plays; other models have none. */
export const useGrand = (model: number) => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  () => recordings[recordedModel(model) ?? GRAND_MODEL].state);
/** The recordings, once they are ready. A note cannot wait for them. */
export const grandBank = (model: RecordedModel) => recordings[model].bank;

/** The file is not there. */
class Missing extends Error {}
/** The server did not answer, or not to the end. */
class Unreachable extends Error {}
function readHead(model: RecordedModel, file: ArrayBuffer): { head: Head; base: number } {
  const { file: name, title } = PIANOS[model];
  const bytes = new Uint8Array(file), view = new DataView(file);
  if (file.byteLength < 12 || String.fromCharCode(...bytes.subarray(0, 4)) !== "PGP1") throw new Error(`Das ist nicht ${name}.`);
  const length = view.getUint32(4, true);
  let head: Head;
  try { head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as Head; } catch { throw new Error(`${name} ist beschädigt.`); }
  if (typeof head.name === "string" && !head.name.startsWith(title)) throw new Error(`Diese Datei enthält ein anderes Instrument (${head.name}), hier fehlt ${name}.`);
  if (head.format !== 1 || !Array.isArray(head.zones)) throw new Error(`${name} hat ein unbekanntes Format.`);
  const last = 8 + length + head.room.at[0] + head.room.at[1];
  if (last > file.byteLength) throw new Error(`${name} ist unvollständig.`);
  return { head, base: 8 + length };
}
type Report = (progress: number) => void;
/** Fetches the file, or nothing where the server does not have it. */
async function download(url: URL, fresh: boolean, report: Report): Promise<ArrayBuffer | undefined> {
  const abort = new AbortController();
  let timer = 0;
  const alive = () => { window.clearTimeout(timer); timer = window.setTimeout(() => abort.abort(), STALLED); };
  alive();
  try {
    const response = await fetch(url, { mode: "same-origin", signal: abort.signal, cache: fresh ? "reload" : "default" });
    if (response.status >= 500) throw new Unreachable();
    // A server without the file may answer with its start page.
    if (!response.ok || response.headers.get("content-type")?.startsWith("text/html")) return undefined;
    const total = Number(response.headers.get("content-length")), reader = response.body?.getReader();
    if (!reader) return await response.arrayBuffer();
    const parts: Uint8Array[] = [];
    let size = 0, told = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      parts.push(value); size += value.length;
      if (total && size - told > total / 40) { told = size; report(DOWNLOAD * Math.min(1, size / total)); }
    }
    const file = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { file.set(part, at); at += part.length; }
    return file.buffer;
  } finally { window.clearTimeout(timer); }
}
async function readFile(model: RecordedModel, fresh: boolean, report: Report): Promise<ArrayBuffer> {
  const url = new URL("instruments/" + PIANOS[model].file, document.baseURI);
  let failed = false;
  if (url.protocol !== "file:") try {
    const file = await download(url, fresh, report);
    if (file) return file;
  } catch { failed = true; /* Offline: an imported file still plays. */ }
  const stored = await readStored<ArrayBuffer>(PIANOS[model].store).catch(() => undefined);
  if (stored) return stored;
  throw failed ? new Unreachable() : new Missing();
}
/** Half the strokes where memory is short: all of the grand take about 400 MB,
 * of the upright 230. */
const lowMemory = () => ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) < 8 || matchMedia("(pointer: coarse)").matches;
/** The gain that gives an impulse response the energy of a unit impulse,
 * alike at every sample rate. */
function spaceGain(buffer: AudioBuffer) {
  let most = 1e-9;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    let sum = 0;
    for (const sample of buffer.getChannelData(channel)) sum += sample * sample;
    most = Math.max(most, sum);
  }
  return Math.sqrt(RATE / buffer.sampleRate / most);
}
/** Seconds of the open strings' response that are used: a convolution costs
 * in proportion, and later the held notes cover it. */
const STRINGS_LENGTH = 2;
/** The first `seconds` of a response, faded out over their second half. */
function shortened(context: BaseAudioContext, from: AudioBuffer, seconds: number) {
  const length = Math.min(from.length, Math.round(seconds * from.sampleRate)), half = length / 2;
  const buffer = context.createBuffer(from.numberOfChannels, length, from.sampleRate);
  for (let channel = 0; channel < from.numberOfChannels; channel++) {
    const target = buffer.getChannelData(channel);
    target.set(from.getChannelData(channel).subarray(0, length));
    for (let i = Math.ceil(half); i < length; i++) target[i] *= Math.cos(Math.PI / 2 * (i - half) / half) ** 2;
  }
  return buffer;
}
async function readSpaces({ bank, impulses }: Recordings, rate: number) {
  if (!bank || !impulses || bank.spaces.has(rate)) return;
  const context = new OfflineAudioContext(2, 1, rate);
  // Decoding resamples to the rate of its context, and takes its data away.
  const read = async (data: ArrayBuffer, seconds = Infinity) => {
    const whole = await context.decodeAudioData(data.slice(0)), buffer = seconds < whole.duration ? shortened(context, whole, seconds) : whole;
    return { buffer, gain: spaceGain(buffer) };
  };
  const [strings, room] = await Promise.all([read(impulses.strings, STRINGS_LENGTH), read(impulses.room)]);
  bank.spaces.set(rate, { strings, room });
}
async function readBank(piano: Recordings, file: ArrayBuffer, report: Report): Promise<GrandBank> {
  const { head, base } = readHead(piano.model, file), few = lowMemory();
  const context = new OfflineAudioContext(2, 1, RATE);
  const part = ({ at: [offset, bytes] }: { at: Place }) => file.slice(base + offset, base + offset + bytes);
  const decode = (from: { at: Place }) => context.decodeAudioData(part(from));
  const next: GrandBank = {
    model: piano.model, velocities: head.strokes, tone: head.tone, stretch: head.stretch, undamped: head.undamped, echoSpacing: head.echoSpacing,
    strokes: head.zones.map((strokes) => strokes.map((info) => ({ info }))), cents: head.cents, loud: head.loud,
    release: [], echo: [], pedal: [], spaces: new Map(),
  };
  const jobs: (() => Promise<unknown>)[] = [];
  for (const strokes of next.strokes) strokes.forEach((stroke, layer) => {
    const { at } = stroke.info;
    if (at && (!few || layer % 2)) jobs.push(async () => { stroke.buffer = await decode({ at }); });
  });
  for (const key of ["release", "echo", "pedal"] as const) head[key].forEach((clip, i) =>
    jobs.push(async () => { next[key][i] = { buffer: await decode(clip), gain: clip.gain }; }));
  piano.impulses = { strings: part(head.strings), room: part(head.room) };
  // The browser decodes in threads of its own; a few at a time keep them busy.
  let at = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (at < jobs.length) {
      await jobs[at++]();
      if (at % 24 === 0) report(DOWNLOAD + (1 - DOWNLOAD) * at / jobs.length);
    }
  }));
  return next;
}
/** Loads the recordings of a piano for a context of this rate, unless they are there. Never fails: without
 * them the piano is silent, and the panel says why and takes the file. A load that failed is tried again when
 * the user turns to the piano (`asked`), and while it is played every few seconds. */
export async function loadGrand(model: RecordedModel, rate = RATE, asked = false): Promise<void> {
  const piano = recordings[model];
  await loadRecordings(piano, asked);
  await readSpaces(piano, rate).catch((error) => console.warn(`Raum von ${PIANOS[model].file} nicht lesbar`, error));
}
function loadRecordings(piano: Recordings, asked: boolean, given?: ArrayBuffer): Promise<void> {
  if (piano.release !== undefined) { window.clearTimeout(piano.release); piano.release = undefined; }
  if (piano.bank) return Promise.resolve();
  if (piano.load) return piano.load;
  const failed = piano.state.phase === "missing", { file, name } = PIANOS[piano.model];
  if (failed && !asked && performance.now() < piano.retryAt) return Promise.resolve();
  const mine = ++piano.attempt, current = () => mine === piano.attempt;
  // The import button stays while playing tries again by itself: its file
  // dialog may be open.
  const report: Report = (progress) => { if (current() && !(failed && !asked)) publish(piano, { phase: "loading", progress }); };
  const running = (async () => {
    report(0);
    // `load` is set before anything below can end it.
    await undefined;
    try {
      const next = await readBank(piano, given ?? await readFile(piano.model, failed, report), report);
      if (!current()) return;
      piano.bank = next;
      publish(piano, { phase: "ready", progress: 1 });
    } catch (error) {
      if (!current()) return;
      const away = error instanceof Unreachable, absent = error instanceof Missing;
      if (!away && !absent) console.warn(`${file} nicht lesbar`, error);
      // A damaged file does not mend by itself, nor does one appear beside a page opened as a file.
      piano.retryAt = away || absent && location.protocol !== "file:" ? performance.now() + RETRY_AFTER : Infinity;
      publish(piano, { phase: "missing", progress: 0, error: away ? `${name}: Die Aufnahmen sind gerade nicht erreichbar, das Instrument bleibt stumm. PHASE versucht es beim Spielen erneut.`
        : absent ? undefined : error instanceof Error ? error.message : String(error) });
    } finally { if (current()) piano.load = undefined; }
  })();
  return piano.load = running;
}
/** No sound of the project plays the piano any more: its memory is freed
 * after a minute, so that undo or a look at another engine finds it ready. */
export function releaseGrand(model: RecordedModel) {
  const piano = recordings[model];
  if (!piano.bank || piano.release !== undefined) return;
  piano.release = window.setTimeout(() => {
    piano.release = undefined; piano.bank = undefined; piano.impulses = undefined;
    publish(piano, { phase: "idle", progress: 0 });
  }, 60_000);
}
/** Keeps a piano's file in this browser and loads it. */
export async function importGrand(model: RecordedModel, file: File) {
  const piano = recordings[model], data = await file.arrayBuffer();
  readHead(model, data);
  await writeStored(PIANOS[model].store, data);
  piano.bank = undefined; piano.load = undefined;
  publish(piano, { phase: "idle", progress: 0 });
  await loadRecordings(piano, true, data);
  await loadGrand(model);
  if (piano.state.phase === "missing") throw new Error(piano.state.error ?? `${PIANOS[model].file} ließ sich nicht laden.`);
}
/** Whether a piano's file can be there at all: opened as a file, PHASE has
 * it only after an import. */
export const grandExpected = (model: RecordedModel) => recordings[model].state.phase !== "missing" && (location.protocol !== "file:" || !!recordings[model].bank);
