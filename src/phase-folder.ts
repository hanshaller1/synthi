import { useSyncExternalStore } from "react";
import { readSampleFile, sampleFileSeconds } from "./sample-files";
import { excludePhaseDirectory, grantSampleFolders, SAMPLE_AUDIO, sampleFolderHandle } from "./sample-folders";
import type { DirectoryHandle } from "./sample-folders";
import { listCustomSamples, readBrowserSample } from "./sample-recorder";
import type { CustomSample } from "./sample-recorder";
import { audioRef, isAudioRef } from "./sample-store";
import { readStored, writeStored } from "./storage";

export type PhaseFolderState = {
  folder?: { id: string; name: string };
  permission: "none" | "granted" | "prompt" | "denied";
  samples: CustomSample[];
  busy?: string;
  message?: string;
};
type Mark = NonNullable<PhaseFolderState["folder"]> & { handle: DirectoryHandle };
type Metadata = Record<string, unknown> & { version: number; samples: Record<string, unknown> };
type Manifest = { name: string; file: File; text: string; data: Metadata };
type Snapshot = { mark: Mark; file: File; metadata: unknown };
type CachedFile = { file: File; seconds?: number | null; ref?: Promise<string> };
type CopyProgress = { done: number; total: number };
type CopyResult = { copied: number; present: number; failed: string[]; cancelled: boolean };

const KEY = "phaseFolder";
const WRITE = { mode: "readwrite" } as const;
const METADATA = "phase-samples.json";
const MANIFEST = /^phase-samples(?: ([2-9]|[1-9]\d+))?\.json$/i;
const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
const missing = (error: unknown) => (error as DOMException | null)?.name === "NotFoundError";
const accessError = () => new Error("Die PHASE-Ablage braucht eine Freigabe zum Lesen und Schreiben.");
const changedFolder = () => new Error("Die PHASE-Ablage wurde gewechselt. Öffne das Sample erneut.");
const changedFile = () => new Error("Die Datei wurde inzwischen geändert. Öffne das Sample erneut.");
const query = (handle: DirectoryHandle) => handle.queryPermission?.(WRITE).catch(() => "prompt" as const) ?? Promise.resolve("prompt" as const);
const ask = (handle: DirectoryHandle) => handle.requestPermission?.(WRITE) ?? Promise.reject(accessError());
const sameFile = (a: File, b: File) => a.lastModified === b.lastModified && a.size === b.size;
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const version = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
const numeric = (value: unknown, fallback: number, min: number, max = Infinity) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

let state: PhaseFolderState = { permission: "none", samples: [] };
let mark: Mark | undefined;
let started: Promise<void> | undefined;
let channel: BroadcastChannel | undefined;
let refreshing = Promise.resolve();
const listeners = new Set<() => void>();
const snapshots = new WeakMap<CustomSample, Snapshot>();
let cache = new Map<string, CachedFile>();

function update(next: Partial<PhaseFolderState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const phaseFolderState = () => state;
export const usePhaseFolder = () => useSyncExternalStore(subscribe, phaseFolderState);
export const isPhaseSample = (id: string) => id.startsWith("phase:");
export const librarySampleKey = (id: string) => isPhaseSample(id) ? `phase/${id.slice(6)}` : `custom/${id}`;
export function librarySampleId(key: string) {
  if (key.startsWith("phase/")) return `phase:${key.slice(6)}`;
  if (key.startsWith("custom/")) return key.slice(7);
}

async function locked<T>(work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error("Dieser Browser kann Schreibzugriffe auf die PHASE-Ablage nicht koordinieren.");
  return await navigator.locks.request(KEY, work);
}

function folderError(error: unknown) {
  switch ((error as DOMException | null)?.name) {
    case "NotAllowedError":
    case "SecurityError": return accessError().message;
    case "NotFoundError": return "Die PHASE-Ablage oder die Datei ist nicht mehr erreichbar.";
    case "TypeMismatchError": return "An dieser Stelle steht bereits eine Datei oder ein Ordner gleichen Namens.";
    case "QuotaExceededError": return "Der Speicherplatz reicht nicht aus.";
    case "NoModificationAllowedError": return "Die Datei ist gesperrt oder schreibgeschützt.";
    default: return error instanceof Error && !(error instanceof DOMException) ? error.message : "Die PHASE-Ablage konnte nicht gelesen oder geschrieben werden.";
  }
}

async function applyMark(next: Mark | undefined, rescan: boolean) {
  if (next && (next.handle.kind !== "directory" || next.handle.name !== "PHASE")) throw changedFolder();
  const previous = mark;
  if (previous?.id === next?.id && (!previous || !next || await previous.handle.isSameEntry(next.handle))) return;
  mark = next;
  cache = new Map();
  update({ folder: next && { id: next.id, name: next.name }, permission: next ? "prompt" : "none", samples: [], message: undefined });
  await excludePhaseDirectory(next?.handle, previous, next?.id, rescan);
}

export function startPhaseFolder(): Promise<void> {
  started ??= (async () => {
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(KEY);
        channel.onmessage = () => { void refreshPhaseFolder(true); };
      }
      await applyMark(await readStored<Mark>(KEY), false);
      if (mark) await readListing(mark, false);
    } catch (error) {
      update({ message: folderError(error) });
    }
  })();
  return started;
}

/** Call from the marking button. No asynchronous work precedes the request. */
export async function setPhaseFolder(id: string | undefined) {
  if (state.busy) return false;
  const parent = id === undefined ? undefined : sampleFolderHandle(id);
  update({ busy: "PHASE-Ablage wird eingerichtet …", message: undefined });
  try {
    if (id !== undefined && (!parent || await ask(parent) !== "granted")) throw accessError();
    await startPhaseFolder();
    await locked(async () => {
      if (id !== undefined && (!parent || sampleFolderHandle(id) !== parent)) throw changedFolder();
      let next: Mark | undefined;
      if (id !== undefined && parent) {
        const handle = await parent.getDirectoryHandle("PHASE", { create: true }) as DirectoryHandle;
        if (handle.name !== "PHASE") throw changedFolder();
        next = { id, name: parent.name, handle };
      }
      await writeStored(KEY, next);
      await applyMark(next, true);
      channel?.postMessage(null);
      if (mark) await readListing(mark, false);
    });
    return true;
  } catch (error) {
    update({ message: folderError(error) });
    return false;
  } finally { update({ busy: undefined }); }
}

export function grantPhaseFolder(): Promise<boolean> {
  const target = mark;
  if (!target) return Promise.resolve(false);
  return (async () => {
    try {
      const previous = state.permission, result = await ask(target.handle);
      if (mark !== target) throw changedFolder();
      update({ permission: result, ...(result === "granted" ? {} : { samples: [] }) });
      if (result !== "granted") throw accessError();
      if (previous !== "granted") await refreshPhaseFolder();
      return mark === target && state.permission === "granted";
    } catch (error) {
      const permission = await query(target.handle);
      if (mark === target) update({ permission, ...(permission === "granted" ? {} : { samples: [] }), message: folderError(error) });
      return false;
    }
  })();
}

/** One click for the storage and every other folder, as far as the browser
 * lets one gesture reach. */
export async function grantAllFolders() {
  if (mark && state.permission !== "granted") await grantPhaseFolder();
  await grantSampleFolders();
}

export function refreshPhaseFolder(reloadMark = false) {
  const pending = refreshing.then(async () => {
    await startPhaseFolder();
    if (!mark && !reloadMark) return;
    try {
      await locked(async () => {
        if (reloadMark) await applyMark(await readStored<Mark>(KEY), true);
        if (mark) await readListing(mark, false);
      });
    } catch (error) { update({ message: folderError(error) }); }
  });
  refreshing = pending;
  return pending;
}

export function parsePhaseMetadata(text: string): Metadata {
  const data = object(JSON.parse(text));
  if (!data || !version(data.version) || (data.version === 1 && !object(data.samples)))
    throw new Error("Die Datei phase-samples.json hat ein ungültiges Format.");
  return { ...data, version: data.version, samples: object(data.samples) ?? {} };
}

export function sampleMetadata({ name, seconds, created, loop, loopStart, loopEnd, crossfade, root }: CustomSample, id?: string) {
  return { name, seconds, created, loop, loopStart, loopEnd, crossfade, root: root ?? 60, id };
}

export function sampleFromMetadata(id: string, name: string, seconds: number, created: number, value: unknown): CustomSample {
  const meta = object(value);
  const loopStart = numeric(meta?.loopStart, 0, 0, .95), loopEnd = numeric(meta?.loopEnd, 1, Math.max(.05, loopStart + .01), 1);
  return {
    id, name: typeof meta?.name === "string" && meta.name.trim() ? meta.name : name,
    seconds: numeric(meta?.seconds, seconds, 0), created: numeric(meta?.created, created, 0),
    loop: meta?.loop === true, loopStart, loopEnd, crossfade: numeric(meta?.crossfade, 0, 0, .25),
    root: Math.round(numeric(meta?.root, 60, 0, 127)),
  };
}

async function directory(handle: DirectoryHandle) {
  const entries = new Map<string, FileSystemHandle>();
  for await (const entry of handle.values()) entries.set(entry.name, entry);
  return entries;
}

const manifestNumber = (name: string) => BigInt(MANIFEST.exec(name)?.[1] ?? 1);
async function manifest(entries: Map<string, FileSystemHandle>) {
  const candidates: Manifest[] = [];
  const unreadableNames: string[] = [];
  let latest = 1n;
  for (const [name, handle] of entries) {
    if (!MANIFEST.test(name)) continue;
    const number = manifestNumber(name);
    if (number > latest) latest = number;
    try {
      if (handle.kind !== "file") throw new Error();
      const file = await (handle as FileSystemFileHandle).getFile();
      const text = await file.text();
      candidates.push({ name, file, text, data: parsePhaseMetadata(text) });
    } catch (error) {
      if ((error as DOMException | null)?.name === "NotAllowedError") throw error;
      unreadableNames.push(name);
    }
  }
  // Recovery names are successive generations, independent of copied file timestamps.
  candidates.sort((a, b) => {
    const first = manifestNumber(a.name), second = manifestNumber(b.name);
    return first < second ? 1 : first > second ? -1 : b.file.lastModified - a.file.lastModified;
  });
  const current = candidates[0];
  const recover = unreadableNames.some(name => !current || manifestNumber(name) >= manifestNumber(current.name));
  return { current, candidates, recover, latest, unreadable: unreadableNames.length };
}

async function readListing(target: Mark, keepMessage: boolean) {
  try {
    const permission = await query(target.handle);
    if (permission !== "granted") {
      update({ permission, samples: [] });
      return;
    }
    const entries = await directory(target.handle), { current, candidates, unreadable } = await manifest(entries);
    const samples: CustomSample[] = [], fresh = new Map<string, CachedFile>();
    for (const [name, handle] of entries) {
      if (handle.kind !== "file" || !SAMPLE_AUDIO.test(name)) continue;
      let file: File;
      try { file = await (handle as FileSystemFileHandle).getFile(); }
      catch (error) { if (missing(error)) continue; throw error; }
      // An interrupted save can leave an empty file behind; PHASE deletes nothing.
      if (!file.size) continue;
      const old = cache.get(name), meta = Object.hasOwn(current?.data.samples ?? {}, name) ? current!.data.samples[name] : undefined;
      const cached = old && sameFile(old.file, file) ? old : { file };
      if (typeof object(meta)?.seconds !== "number" && cached.seconds === undefined) cached.seconds = await sampleFileSeconds(file) ?? null;
      const item = sampleFromMetadata(`phase:${name}`, name.replace(SAMPLE_AUDIO, ""), cached.seconds ?? 0, file.lastModified, meta);
      fresh.set(name, cached);
      snapshots.set(item, { mark: target, file, metadata: meta });
      samples.push(item);
    }
    cache = fresh;
    const newer = candidates.some(({ data }) => data.version > 1);
    const message = newer ? "Die Metadaten der PHASE-Ablage stammen aus einer neueren Version. Speichern ist gesperrt."
      : unreadable ? current
        ? `Unlesbare Metadaten bleiben erhalten. PHASE liest „${current.name}“.`
        : "Die Metadaten sind nicht lesbar. Beim Speichern legt PHASE eine neue Metadatendatei an."
      : undefined;
    update({ permission, samples: samples.sort((a, b) => collator.compare(a.name, b.name)),
      message: keepMessage ? state.message ?? message : message });
  } catch (error) {
    update({ samples: [], permission: await query(target.handle), message: folderError(error) });
  }
}

export async function readPhaseSample(id: string, item?: CustomSample): Promise<Blob> {
  const target = mark;
  const snapshot = item && snapshots.get(item);
  if (!isPhaseSample(id) || !target || state.permission !== "granted") throw accessError();
  if (item && snapshot?.mark !== target) throw changedFolder();
  try {
    const file = await (await target.handle.getFileHandle(id.slice(6))).getFile();
    if (target !== mark) throw changedFolder();
    if (snapshot && !sameFile(snapshot.file, file)) throw changedFile();
    return file;
  } catch (error) {
    if (target === mark) void refreshPhaseFolder();
    throw new Error(folderError(error));
  }
}

/** Hash only when comparing with audio already loaded into a project. */
export async function phaseSampleRef(item: CustomSample) {
  const name = item.id.slice(6), cached = cache.get(name), snapshot = snapshots.get(item);
  if (!cached || snapshot?.mark !== mark || !snapshot || !sameFile(cached.file, snapshot.file)) return;
  cached.ref ??= readPhaseSample(item.id, item).then(readSampleFile).then(audioRef).catch(() => {
    cached.ref = undefined;
    throw changedFile();
  });
  return cached.ref;
}

/** Names work both on disk and when unpacking the browser library. */
export function freeWavName(name: string, used: Set<string>) {
  let base = name.replace(/\.wav$/i, "").replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_").trim().replace(/[. ]+$/, "") || "Sample";
  if (/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)/i.test(base)) base = "_" + base;
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ".wav" : ` ${i}.wav`;
    const stem = base.slice(0, 80 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").replace(/[. ]+$/, "");
    const file = (stem || "Sample") + suffix;
    if (!used.has(file.toLowerCase())) return file;
  }
}

async function writeFile(handle: DirectoryHandle, name: string, data: Blob, expected?: File, expectedText?: string) {
  let fileHandle: FileSystemFileHandle;
  if (expected) {
    fileHandle = await handle.getFileHandle(name);
  } else {
    try {
      await handle.getFileHandle(name);
      throw changedFile();
    } catch (error) { if (!missing(error)) throw error; }
    fileHandle = await handle.getFileHandle(name, { create: true });
  }
  const check = async () => {
    const file = await fileHandle.getFile();
    if (expected ? !sameFile(file, expected) || (expectedText !== undefined && await file.text() !== expectedText) : file.size !== 0)
      throw changedFile();
  };
  await check();
  const options = { keepExistingData: false, mode: "exclusive" };
  const stream = await fileHandle.createWritable(options);
  try {
    await stream.write(data);
    await check();
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

async function writableMark(target: Mark | undefined) {
  if (!target) throw changedFolder();
  const stored = await readStored<Mark>(KEY);
  if (!stored || stored.id !== target.id || !await stored.handle.isSameEntry(target.handle)) throw changedFolder();
  if (await query(target.handle) !== "granted") throw accessError();
  return target;
}

/** All disk writes run here under the same lock, including the fresh manifest read. */
async function save(target: Mark, entry: CustomSample, wav: Blob, original?: CustomSample, copy = false, signal?: AbortSignal) {
  const { handle } = target;
  const entries = await directory(handle), { current, candidates, recover, latest } = await manifest(entries);
  if (candidates.some(({ data }) => data.version > 1)) throw new Error("Die Metadaten stammen aus einer neueren PHASE-Version.");
  const metadata = current?.data ?? { version: 1, samples: Object.create(null) as Record<string, unknown> };
  const ref = await audioRef(wav);
  signal?.throwIfAborted();
  if (copy && isAudioRef(entry.audio) && ref !== entry.audio)
    throw new Error("Das Sample in der Custom-Bibliothek wurde inzwischen geändert.");
  if (copy) for (const [name, value] of Object.entries(metadata.samples)) {
    const meta = object(value), existing = entries.get(name);
    if (meta?.id !== entry.id || existing?.kind !== "file") continue;
    if (!isAudioRef(meta.audio) || meta.audio === ref && await audioRef(await (existing as FileSystemFileHandle).getFile()) === ref) return;
  }

  const used = new Set([...entries.keys()].map(name => name.toLowerCase()));
  const reserved = new Set([...used, ...Object.keys(metadata.samples).map(name => name.toLowerCase())]);
  let fileName = freeWavName(entry.name, reserved), previous: File | undefined, copyId = copy ? entry.id : undefined;
  const name = original?.id.slice(6), snapshot = original && snapshots.get(original);
  if (original && (snapshot?.mark !== target || !snapshot)) throw changedFolder();
  if (name && snapshot) {
    const value = Object.hasOwn(metadata.samples, name) ? metadata.samples[name] : undefined;
    const old = object(value);
    const file = await (await handle.getFileHandle(name)).getFile();
    if (!sameFile(file, snapshot.file) || JSON.stringify(value) !== JSON.stringify(snapshot.metadata)) throw changedFile();
    if (typeof old?.name === "string" && typeof old.seconds === "number" &&
      /\.wav$/i.test(name) && (!isAudioRef(old.audio) || await audioRef(file) === old.audio)) {
      fileName = name;
      previous = file;
      if (typeof old.id === "string") copyId = old.id;
    }
  }
  let manifestName = current?.name ?? METADATA;
  if (recover || (!current && used.has(METADATA))) {
    manifestName = `phase-samples ${latest + 1n}.json`;
  }
  const existing = current?.name === manifestName ? current : undefined;
  const value = { ...object(previous ? metadata.samples[fileName] : undefined), ...sampleMetadata(entry, copyId), audio: ref };
  Object.defineProperty(metadata.samples, fileName, { value, enumerable: true, configurable: true, writable: true });
  const json = new Blob([JSON.stringify(metadata, null, 2) + "\n"], { type: "application/json" });
  signal?.throwIfAborted();
  await writeFile(handle, fileName, wav, previous);
  try {
    await writeFile(handle, manifestName, json, existing?.file, existing?.text);
  } catch (error) {
    throw new Error(`Die WAV wurde geschrieben, die Metadaten konnten nicht gespeichert werden. ${folderError(error)}`);
  }
  if (manifestName !== current?.name && manifestName !== METADATA)
    update({ message: `Unlesbare Metadaten bleiben erhalten. PHASE verwendet jetzt „${manifestName}“.` });
  return { ...entry, id: `phase:${fileName}`, audio: ref };
}

export async function savePhaseSample(entry: CustomSample, wav: Blob, replaces?: string, original?: CustomSample) {
  const target = mark;
  if (state.busy) throw new Error("Die PHASE-Ablage ist gerade beschäftigt.");
  update({ busy: "Sample wird gespeichert …", message: undefined });
  try {
    return await locked(async () => {
      const active = await writableMark(target);
      if (replaces && original?.id !== replaces) throw changedFile();
      try { return (await save(active, entry, wav, replaces ? original : undefined))!; }
      finally {
        await readListing(active, true);
        channel?.postMessage(null);
      }
    });
  } catch (error) {
    const message = folderError(error);
    if (target === mark) update({ message });
    if (target) {
      const permission = await query(target.handle);
      if (target === mark && permission !== "granted") update({ permission, samples: [] });
    }
    throw new Error(message);
  } finally { update({ busy: undefined }); }
}

export async function copyLibrary(onProgress: (progress: CopyProgress) => void, signal: AbortSignal): Promise<CopyResult> {
  const target = mark;
  if (state.busy || !target) throw new Error("Die PHASE-Ablage ist gerade nicht verfügbar.");
  update({ busy: "Custom-Bibliothek wird kopiert …", message: undefined });
  const result: CopyResult = { copied: 0, present: 0, failed: [], cancelled: false };
  try {
    if (await ask(target.handle) !== "granted") throw accessError();
    const items = await listCustomSamples();
    let done = 0;
    onProgress({ done, total: items.length });
    for (const item of items) {
      if (signal.aborted) break;
      try {
        const wav = await readBrowserSample(item);
        const written = await locked(async () => save(await writableMark(target), item, wav, undefined, true, signal));
        if (written) result.copied++;
        else result.present++;
      } catch (error) {
        if (error === signal.reason && signal.aborted) break;
        result.failed.push(`„${item.name}“ (${folderError(error)})`);
      }
      onProgress({ done: ++done, total: items.length });
    }
    result.cancelled = signal.aborted;
    return result;
  } catch (error) {
    update({ message: folderError(error) });
    throw new Error(folderError(error));
  } finally {
    await locked(async () => { if (target === mark) await readListing(target, true); }).catch(() => {});
    channel?.postMessage(null);
    update({ busy: undefined });
  }
}
