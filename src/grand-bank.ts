import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "./storage";

/* The recordings of the Salamander grand: one file beside the app
   (public/instruments), so nothing is loaded before a sound plays the grand.
   Opened as a file, PHASE may not read what lies next to it: there the file
   is imported once and kept in this browser, like the voices of DA_VOICE.

   The file: "PGP1", the length of its JSON head (32 bit, little endian), the
   head, then the recordings as Ogg Opus, addressed from the end of the head.
   Every third key has six strokes from soft to hard, each scaled to the same
   peak; the head says how loud and how bright it was. Where a stroke rings
   for longer than its recording, the end of it repeats: from `flat` on the
   decay was taken out of it, and playing puts it back (grand-voice.ts). */

export const GRAND_FILE = "salamander-grand.phasepiano";
const URL_PATH = "instruments/" + GRAND_FILE, STORE_KEY = "salamander-grand";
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
  at: Place;
};
type Clip = { at: Place; gain: number };
type Head = {
  format: 1; name: string; author: string;
  velocities: number[]; zones: GrandStrokeInfo[][]; cents: number[]; loud: number[];
  release: Clip[]; echo: Clip[]; pedal: Clip[]; strings: { at: Place }; room: { at: Place };
};
export type GrandClip = { buffer: AudioBuffer; gain: number };
/** An impulse response and the gain that gives it the energy of a unit impulse. */
export type GrandSpace = { buffer: AudioBuffer; gain: number };
export type GrandBank = {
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

let state: GrandState = { phase: "idle", progress: 0 }, bank: GrandBank | undefined, load: Promise<void> | undefined;
let release: number | undefined;
const listeners = new Set<() => void>();
const publish = (next: GrandState) => { state = next; for (const listener of listeners) listener(); };
export const grandState = () => state;
export const useGrand = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, grandState);
/** The recordings, once they are ready. A note cannot wait for them. */
export const grandBank = () => bank;

class Missing extends Error {}
function readHead(file: ArrayBuffer): { head: Head; base: number } {
  const bytes = new Uint8Array(file), view = new DataView(file);
  if (file.byteLength < 12 || String.fromCharCode(...bytes.subarray(0, 4)) !== "PGP1") throw new Error(`Das ist nicht ${GRAND_FILE}.`);
  const length = view.getUint32(4, true);
  let head: Head;
  try { head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as Head; } catch { throw new Error(`${GRAND_FILE} ist beschädigt.`); }
  if (head.format !== 1 || !Array.isArray(head.zones)) throw new Error(`${GRAND_FILE} hat ein unbekanntes Format.`);
  const last = 8 + length + head.room.at[0] + head.room.at[1];
  if (last > file.byteLength) throw new Error(`${GRAND_FILE} ist unvollständig.`);
  return { head, base: 8 + length };
}
async function readFile(): Promise<ArrayBuffer> {
  const url = new URL(URL_PATH, document.baseURI);
  if (url.protocol !== "file:") try {
    const response = await fetch(url, { mode: "same-origin" });
    // A server without the file may answer with its start page.
    if (response.ok && !response.headers.get("content-type")?.startsWith("text/html")) return await response.arrayBuffer();
  } catch { /* Offline: an imported file still plays. */ }
  const stored = await readStored<ArrayBuffer>(STORE_KEY).catch(() => undefined);
  if (stored) return stored;
  throw new Missing();
}
/** Half the strokes where memory is short: all six take about 400 MB. */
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
let impulses: { strings: ArrayBuffer; room: ArrayBuffer } | undefined;
async function readSpaces(rate: number) {
  if (!bank || !impulses || bank.spaces.has(rate)) return;
  const target = bank, context = new OfflineAudioContext(2, 1, rate);
  // Decoding resamples to the rate of its context, and takes its data away.
  const read = async (data: ArrayBuffer, seconds = Infinity) => {
    const whole = await context.decodeAudioData(data.slice(0)), buffer = seconds < whole.duration ? shortened(context, whole, seconds) : whole;
    return { buffer, gain: spaceGain(buffer) };
  };
  const [strings, room] = await Promise.all([read(impulses.strings, STRINGS_LENGTH), read(impulses.room)]);
  target.spaces.set(rate, { strings, room });
}
async function readBank(): Promise<GrandBank> {
  const file = await readFile(), { head, base } = readHead(file), few = lowMemory();
  const context = new OfflineAudioContext(2, 1, RATE);
  const part = ({ at: [offset, bytes] }: { at: Place }) => file.slice(base + offset, base + offset + bytes);
  const decode = (from: { at: Place }) => context.decodeAudioData(part(from));
  const next: GrandBank = {
    strokes: head.zones.map((strokes) => strokes.map((info) => ({ info }))), cents: head.cents, loud: head.loud,
    release: [], echo: [], pedal: [], spaces: new Map(),
  };
  const jobs: (() => Promise<unknown>)[] = [];
  for (const strokes of next.strokes) strokes.forEach((stroke, layer) => {
    if (!few || layer % 2) jobs.push(async () => { stroke.buffer = await decode(stroke.info); });
  });
  for (const key of ["release", "echo", "pedal"] as const) head[key].forEach((clip, i) =>
    jobs.push(async () => { next[key][i] = { buffer: await decode(clip), gain: clip.gain }; }));
  impulses = { strings: part(head.strings), room: part(head.room) };
  // The browser decodes in threads of its own; a few at a time keep them busy.
  let at = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (at < jobs.length) {
      await jobs[at++]();
      if (at % 24 === 0) publish({ phase: "loading", progress: at / jobs.length });
    }
  }));
  return next;
}
/** Loads the recordings for a context of this rate, unless they are there. Never fails: without them the
 * grand is silent, and the panel says why and takes the file. */
export async function loadGrand(rate = RATE): Promise<void> {
  await loadRecordings();
  await readSpaces(rate).catch((error) => console.warn("Raum des Flügels nicht lesbar", error));
}
function loadRecordings(): Promise<void> {
  if (release !== undefined) { window.clearTimeout(release); release = undefined; }
  if (bank) return Promise.resolve();
  if (state.phase === "missing") return Promise.resolve();
  return load ??= (async () => {
    publish({ phase: "loading", progress: 0 });
    try {
      bank = await readBank();
      publish({ phase: "ready", progress: 1 });
    } catch (error) {
      if (!(error instanceof Missing)) console.warn("Flügel nicht lesbar", error);
      publish({ phase: "missing", progress: 0, error: error instanceof Missing ? undefined : error instanceof Error ? error.message : String(error) });
    } finally { load = undefined; }
  })();
}
/** No sound of the project plays the grand any more: its memory is freed
 * after a minute, so that undo or a look at another engine finds it ready. */
export function releaseGrand() {
  if (!bank || release !== undefined) return;
  release = window.setTimeout(() => {
    release = undefined; bank = undefined; impulses = undefined;
    publish({ phase: "idle", progress: 0 });
  }, 60_000);
}
/** Keeps the grand's file in this browser and loads it. */
export async function importGrand(file: File) {
  const data = await file.arrayBuffer();
  readHead(data);
  await writeStored(STORE_KEY, data);
  bank = undefined;
  publish({ phase: "idle", progress: 0 });
  await loadGrand();
  if (state.phase === "missing") throw new Error(state.error ?? `${GRAND_FILE} ließ sich nicht laden.`);
}
/** Whether the grand's file can be there at all: opened as a file, PHASE has
 * it only after an import. */
export const grandExpected = () => state.phase !== "missing" && (location.protocol !== "file:" || !!bank);
