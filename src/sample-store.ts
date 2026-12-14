import { fileData, transactStored } from "./storage";

/**
 * The audio of imported samples, kept apart from the project and once per
 * sound: a patch, a preset and the project's loaded samples only name it, as
 * `phase-audio:<SHA-256 of the file>`. The same file imported twice is the
 * same audio. Everything stays in this browser (IndexedDB).
 *
 * A payload field may still hold the audio itself (a data URL), as projects
 * and presets of older versions do: both forms play. `adoptAudio` turns the
 * one into the other.
 *
 * Audio is stored before anything refers to it and never deleted while PHASE
 * runs, since undo, clipboards and other tabs may still need it. What nothing
 * stored refers to any more goes at the next start (see `openAudioStore`).
 */
const REF = /^phase-audio:[0-9a-f]{64}$/;
const REF_PREFIX = "phase-audio:", KEY_PREFIX = "audio:";
/** Largest audio a project or preset file may carry inline, in characters. */
const MAX_INLINE = 30_000_000;

export const isAudioRef = (value: unknown): value is string => typeof value === "string" && REF.test(value);
/** Whether a value can be the audio of a patch: a reference or a data URL. */
export const isSamplePayload = (value: unknown): value is string =>
  isAudioRef(value) || typeof value === "string" && value.startsWith("data:audio/") && value.length < MAX_INLINE;

type StoredAudio = { type: string; bytes: ArrayBuffer };
const keyOf = (ref: string) => KEY_PREFIX + ref.slice(REF_PREFIX.length);
/** Audio that is neither in this browser nor in the file that names it. */
export class MissingAudioError extends Error {
  constructor() { super("Das Audio dieses Samples ist nicht mehr im Browser gespeichert."); }
}

/** Data URLs need an audio type (see isSamplePayload); browsers report none
 * or a video type for some audio files. Decoding looks at the content. */
const audioType = (type: string) => /^audio\/[\w.+-]+$/.test(type) ? type : "audio/octet-stream";
function parseDataUrl(data: string): StoredAudio {
  const comma = data.indexOf(","), raw = atob(data.slice(comma + 1)), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return { type: audioType(data.slice(5, comma).split(";")[0]), bytes: bytes.buffer };
}

/** SHA-256 for pages without `crypto.subtle` (plain HTTP on a local network). */
function sha256(bytes: Uint8Array): Uint8Array {
  const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  const fraction = (x: number) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
  const k = Uint32Array.from(primes, (p) => fraction(Math.cbrt(p)));
  const h = Uint32Array.from(primes.slice(0, 8), (p) => fraction(Math.sqrt(p)));
  const padded = new Uint8Array(((bytes.length + 8 >> 6) + 1) * 64), view = new DataView(padded.buffer), w = new Uint32Array(64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 2 ** 29));
  view.setUint32(padded.length - 4, bytes.length << 3 >>> 0);
  const rotate = (x: number, n: number) => x >>> n | x << 32 - n;
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getUint32(at + i * 4); continue; }
      const a = w[i - 15], b = w[i - 2];
      w[i] = w[i - 16] + (rotate(a, 7) ^ rotate(a, 18) ^ a >>> 3) + w[i - 7] + (rotate(b, 17) ^ rotate(b, 19) ^ b >>> 10);
    }
    const s = Uint32Array.from(h);
    for (let i = 0; i < 64; i++) {
      const [a, b, c, , e, f, g] = s;
      const t1 = s[7] + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + (e & f ^ ~e & g) + k[i] + w[i];
      const t2 = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + (a & b ^ a & c ^ b & c);
      s.copyWithin(1, 0, 7);
      s[4] += t1;
      s[0] = t1 + t2;
    }
    for (let i = 0; i < 8; i++) h[i] += s[i];
  }
  const out = new Uint8Array(32), result = new DataView(out.buffer);
  h.forEach((value, i) => result.setUint32(i * 4, value));
  return out;
}
async function refOf(bytes: ArrayBuffer) {
  const digest = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)) : sha256(new Uint8Array(bytes));
  return REF_PREFIX + Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
/** The reference a payload has or would have, without storing anything. */
export const audioRef = async (payload: string | Blob) =>
  typeof payload === "string" ? isAudioRef(payload) ? payload : refOf(parseDataUrl(payload).bytes) : refOf(await payload.arrayBuffer());

/** Keys whose values never refer to audio: the audio itself, the library's
 * recordings and the folder index, which can be large. */
const UNREFERRING = [KEY_PREFIX, "custom-sample:", "sample-index:"];
const BACKUP_KEY = "projectBeforeAudioStore", BACKUP_DAYS = 60;
/** Collects the references anywhere in a stored value. */
function collectRefs(value: unknown, found: Set<string>) {
  if (typeof value === "string") { if (value.length === REF_PREFIX.length + 64 && REF.test(value)) found.add(value); return; }
  if (!value || typeof value !== "object" || value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob) return;
  for (const item of Array.isArray(value) ? value : Object.values(value)) collectRefs(item, found);
}
/** Deletes the audio no stored value refers to, in one transaction. */
const cleanAudio = () => transactStored<void>((store) => {
  const listed = store.getAllKeys();
  listed.onsuccess = () => {
    const keys = listed.result.filter((key): key is string => typeof key === "string");
    const backup = store.get(BACKUP_KEY);
    backup.onsuccess = () => {
      if (backup.result && !(Date.now() - backup.result.saved < BACKUP_DAYS * 864e5)) store.delete(BACKUP_KEY);
    };
    const audio = keys.filter((key) => key.startsWith(KEY_PREFIX));
    if (!audio.length) return;
    const others = keys.filter((key) => !UNREFERRING.some((prefix) => key.startsWith(prefix)));
    const used = new Set<string>();
    const sweep = () => { for (const key of audio) if (!used.has(REF_PREFIX + key.slice(KEY_PREFIX.length))) store.delete(key); };
    let waiting = others.length;
    if (!waiting) sweep();
    for (const key of others) {
      const request = store.get(key);
      request.onsuccess = () => {
        collectRefs(request.result, used);
        if (!--waiting) sweep();
      };
    }
  };
});

const LOCK = "phase-audio-store";
let opened: Promise<void> | undefined;
/** Opens the store for this tab. Every tab holds a shared lock as long as it
 * lives; only a tab that finds no other one cleans up first, so nothing an
 * open tab has in memory (its project, undo, clipboards) loses its audio.
 * Without Web Locks nothing is ever deleted. */
export function openAudioStore() {
  return opened ??= (async () => {
    const locks = navigator.locks as LockManager | undefined;
    if (!locks) return;
    try {
      await locks.request(LOCK, { mode: "exclusive", ifAvailable: true }, async (lock) => { if (lock) await cleanAudio(); });
    } catch (error) { console.warn("Nicht mehr benötigtes Sample-Audio wurde nicht aufgeräumt", error); }
    await new Promise<void>((resolve) => {
      const held = async () => locks.request(LOCK, { mode: "shared" }, () => { resolve(); return new Promise<never>(() => undefined); });
      // A page without an origin of its own may not use locks.
      held().catch(() => resolve());
    });
  })();
}

/** Stores audio (a file or a data URL) unless it is there already and returns
 * its reference. Rejects when the browser's storage is full or missing. */
export async function storeAudio(audio: Blob | string): Promise<string> {
  await openAudioStore();
  const value: StoredAudio = typeof audio === "string" ? parseDataUrl(audio) : { type: audioType(audio.type), bytes: await audio.arrayBuffer() };
  const ref = await refOf(value.bytes), key = keyOf(ref);
  await transactStored<void>((store) => {
    const known = store.count(key);
    known.onsuccess = () => { if (!known.result) store.put(value, key); };
  });
  return ref;
}
/** The audio file behind a payload; the caller owns the bytes. */
export async function readAudio(payload: string): Promise<StoredAudio> {
  if (!isAudioRef(payload)) return parseDataUrl(payload);
  const stored = await transactStored<StoredAudio | undefined>((store, done) => {
    const request = store.get(keyOf(payload));
    request.onsuccess = () => done(request.result);
  }, "readonly");
  if (!stored) throw new MissingAudioError();
  return stored;
}
/** A payload as a data URL, for files that leave the browser. */
export async function audioDataUrl(payload: string): Promise<string> {
  if (!isAudioRef(payload)) return payload;
  const { type, bytes } = await readAudio(payload);
  return fileData(new Blob([bytes], { type }));
}

/** Brings the audio of a project or preset into the store: data URLs (older
 * versions, presets) and the table of an exported project become references.
 * `map` names the replacement of each payload that changes; one that could
 * not be stored keeps playing from its data URL. `missing` lists references
 * whose audio is nowhere. */
export async function adoptAudio(payloads: Iterable<string>, table?: unknown): Promise<{ map: Map<string, string>; missing: Set<string> }> {
  const map = new Map<string, string>(), missing = new Set<string>();
  const carried = (ref: string) => {
    const data = table && typeof table === "object" && Object.hasOwn(table, ref) ? (table as Record<string, unknown>)[ref] : undefined;
    return isSamplePayload(data) && !isAudioRef(data) ? data : undefined;
  };
  for (const payload of new Set(payloads)) {
    const data = isAudioRef(payload) ? carried(payload) : payload;
    try {
      if (data) {
        const ref = await storeAudio(data);
        if (ref !== payload) map.set(payload, ref);
      } else {
        const known = await transactStored<number>((store, done) => {
          const request = store.count(keyOf(payload));
          request.onsuccess = () => done(request.result);
        }, "readonly");
        if (!known) missing.add(payload);
      }
    } catch {
      if (!data) missing.add(payload);
      else if (data !== payload) map.set(payload, data);
    }
  }
  return { map, missing };
}
/** Keeps what older versions stored, once and before it is first saved in
 * the new form: with it a conversion can be taken back by hand. */
export const backupBeforeAdoption = (project: unknown, presets: unknown) => transactStored<void>((store) => {
  const known = store.count(BACKUP_KEY);
  known.onsuccess = () => { if (!known.result) store.put({ saved: Date.now(), project, presets }, BACKUP_KEY); };
});
