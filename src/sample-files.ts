import { aiffSampleRate, aiffToWav, fourCC } from "./aiff";
import { canStoreSampleSeconds, openSampleFile, sampleFoldersState, withSampleStorage } from "./sample-folders";
import { deleteStored, readStored, updateStored } from "./storage";

/** Audio bytes a browser can decode. */
export async function readSampleFile(file: Blob): Promise<Blob> {
  const head = new DataView(await file.slice(0, 12).arrayBuffer());
  if (head.byteLength < 12 || fourCC(head, 0) !== "FORM" || !["AIFF", "AIFC"].includes(fourCC(head, 8))) return file;
  const wav = aiffToWav(await file.arrayBuffer());
  return wav ? new Blob([wav], { type: "audio/wav" }) : file;
}

function headerReader(file: Blob) {
  let start = 0, bytes = new ArrayBuffer(0);
  return async (offset: number, length: number) => {
    if (offset + length > file.size) return;
    if (offset < start || offset + length > start + bytes.byteLength) {
      start = offset;
      bytes = await file.slice(start, start + 65536).arrayBuffer();
    }
    return new DataView(bytes, offset - start, length);
  };
}

async function wavSeconds(file: Blob, header: ReturnType<typeof headerReader>) {
  let bytesPerSecond = 0, dataBytes: number | undefined;
  for (let offset = 12; offset + 8 <= file.size;) {
    const chunk = (await header(offset, 8))!;
    const type = fourCC(chunk, 0), size = chunk.getUint32(4, true), body = offset + 8;
    if (type === "fmt " && size >= 16) {
      const format = await header(body, 16);
      if (format) bytesPerSecond = format.getUint32(8, true);
    } else if (type === "data") {
      dataBytes = size === 0 || size === 0xffffffff ? file.size - body : Math.min(size, file.size - body);
    }
    if (bytesPerSecond && dataBytes !== undefined) return dataBytes / bytesPerSecond;
    if (type === "data" && (!size || size >= file.size - body)) return;
    offset = body + size + (size & 1);
  }
}

async function aiffSeconds(header: ReturnType<typeof headerReader>, end: number) {
  for (let offset = 12; offset + 8 <= end;) {
    const chunk = (await header(offset, 8))!;
    const size = chunk.getUint32(4), body = offset + 8;
    if (fourCC(chunk, 0) === "COMM" && size >= 18 && body + 18 <= end) {
      const comm = (await header(body, 18))!;
      return comm.getUint32(2) / aiffSampleRate(comm, 8);
    }
    offset = body + size + (size & 1);
  }
}

async function metadataSeconds(file: Blob, signal?: AbortSignal) {
  const audio = document.createElement("audio");
  const url = URL.createObjectURL(file);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await new Promise<number | undefined>(resolve => {
      if (signal?.aborted) { resolve(undefined); return; }
      abort = () => resolve(undefined);
      signal?.addEventListener("abort", abort, { once: true });
      audio.preload = "metadata";
      audio.onloadedmetadata = () => resolve(audio.duration);
      audio.onerror = () => resolve(undefined);
      timeout = setTimeout(() => resolve(undefined), 5000);
      audio.src = url;
    });
  } finally {
    clearTimeout(timeout);
    if (abort) signal?.removeEventListener("abort", abort);
    audio.onloadedmetadata = audio.onerror = null;
    URL.revokeObjectURL(url);
    audio.removeAttribute("src");
    audio.load();
  }
}

/** Length in seconds from the header, or from browser metadata for other formats. */
export async function sampleFileSeconds(file: Blob, signal?: AbortSignal): Promise<number | undefined> {
  try {
    const header = headerReader(file);
    const first = await header(0, 12);
    if (!first) return;
    const type = fourCC(first, 0), format = fourCC(first, 8);
    let seconds: number | undefined;
    if ((type === "RIFF" || type === "RF64") && format === "WAVE") {
      seconds = await wavSeconds(file, header);
    } else if (type === "FORM" && (format === "AIFF" || format === "AIFC")) {
      seconds = await aiffSeconds(header, Math.min(file.size, 8 + first.getUint32(4)));
    } else {
      let offset = 0;
      if (type.startsWith("ID3")) {
        offset = 10;
        const footer = first.getUint8(3) === 4 && (first.getUint8(5) & 16);
        for (let i = 6; i < 10; i++) offset += (first.getUint8(i) & 127) * 2 ** (7 * (9 - i));
        if (footer) offset += 10;
      }
      const stream = await header(offset, 8);
      if (stream && fourCC(stream, 0) === "fLaC") {
        if ((stream.getUint8(4) & 127) !== 0 || (stream.getUint32(4) & 0xffffff) < 34) return;
        const info = await header(offset + 8, 34);
        if (!info) return;
        const high = info.getUint32(10);
        seconds = ((high & 15) * 2 ** 32 + info.getUint32(14)) / (high >>> 12);
      } else {
        seconds = await metadataSeconds(file, signal);
      }
    }
    return seconds !== undefined && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  } catch {
    return undefined;
  }
}

type Lengths = Map<string, number>;
type DirtyLengths = { scanned?: number; values: Lengths };
type Item = { folder: string; path: string };
type Request = {
  items: Item[];
  next: number;
  cancelled: boolean;
  controller: AbortController;
  onResult: (folder: string, path: string, seconds: number | undefined) => void;
};
type Reading = { folder: string; stale?: boolean };

const lengths = new Map<string, Promise<Lengths>>();
const dirty = new Map<string, DirtyLengths>();
const active = new Set<Reading>();
const requests: Request[] = [];
const key = (folder: string) => `sample-index:${folder}:seconds`;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Merging the lengths of a huge folder takes time: then they are written less often. */
let writeDelay = 2000;
let readDeadline = 0;
let yieldingReads = false;

/** Lengths known for a folder. Zero records a file without a usable length. */
export function knownSeconds(folder: string): Promise<Lengths> {
  let pending = lengths.get(folder);
  if (pending) lengths.delete(folder);
  else pending = (async () => {
    const stored = await readStored<Record<string, number>>(key(folder)).catch(() => undefined);
    const values = new Map(Object.entries(stored ?? {}));
    for (const [path, seconds] of dirty.get(folder)?.values ?? []) values.set(path, seconds);
    return values;
  })();
  lengths.set(folder, pending);
  if (lengths.size > 4) lengths.delete(lengths.keys().next().value!);
  return pending;
}

export function releaseSampleLengths() {
  lengths.clear();
}

function queueWrite(folder: string, scanned: number | undefined, path: string, seconds: number) {
  let changes = dirty.get(folder);
  if (!changes || changes.scanned !== scanned) {
    changes = { scanned, values: new Map() };
    dirty.set(folder, changes);
  }
  changes.values.set(path, seconds);
  timer ??= setTimeout(() => {
    timer = undefined;
    void withSampleStorage(async () => {
      const started = performance.now();
      for (const [id, batch] of [...dirty]) {
        const values = new Map(batch.values);
        try {
          if (await canStoreSampleSeconds(id, batch.scanned) && dirty.get(id) === batch) {
            const changes = Object.fromEntries(values);
            await updateStored(key(id), current => ({ ...(current as Record<string, number> | undefined), ...changes }));
          }
        } catch { /* The lengths remain usable in memory. */ }
        for (const [path, seconds] of values) if (batch.values.get(path) === seconds) batch.values.delete(path);
        if (!batch.values.size && dirty.get(id) === batch) dirty.delete(id);
      }
      writeDelay = Math.max(2000, 30 * (performance.now() - started));
    }).catch(() => {});
  }, writeDelay);
}

/** Clears local copies after the host commits a removal or a new index. */
export function invalidateSampleSeconds(folder: string) {
  lengths.delete(folder);
  dirty.delete(folder);
  for (const reading of active) if (reading.folder === folder) reading.stale = true;
}

export async function forgetSeconds(folder: string): Promise<void> {
  invalidateSampleSeconds(folder);
  await withSampleStorage(async () => {
    try { await deleteStored(key(folder)); }
    finally { invalidateSampleSeconds(folder); }
  }).catch(() => {});
}

async function readLength(request: Request, reading: Reading, { folder, path }: Item) {
  const entry = sampleFoldersState().folders.find(item => item.id === folder);
  const values = await knownSeconds(folder);
  if (request.cancelled || reading.stale) return;
  let seconds = values.get(path);
  if (seconds === undefined && entry) {
    let file: File | undefined;
    try { file = await openSampleFile(folder, path); } catch { /* Access can change while a request waits. */ }
    if (file && !request.cancelled && !reading.stale) {
      seconds = await sampleFileSeconds(file, request.controller.signal) ?? 0;
      if (!request.cancelled && !reading.stale) {
        values.set(path, seconds);
        const current = lengths.get(folder);
        if (current) (await current).set(path, seconds);
        if (!reading.stale && !request.cancelled) queueWrite(folder, entry.scanned, path, seconds);
      }
    }
  }
  return reading.stale ? undefined : seconds || undefined;
}

function readLengths() {
  if (yieldingReads) return;
  if (!active.size) readDeadline = performance.now() + 10;
  while (active.size < 4 && requests.length) {
    const request = requests[requests.length - 1];
    const item = request.items[request.next++];
    if (request.next === request.items.length) requests.pop();
    const reading: Reading = { folder: item.folder };
    active.add(reading);
    void readLength(request, reading, item).catch(() => undefined).then(seconds => {
      if (!request.cancelled) request.onResult(item.folder, item.path, seconds);
    }).finally(() => {
      active.delete(reading);
      if (!yieldingReads && requests.length && performance.now() >= readDeadline) {
        yieldingReads = true;
        setTimeout(() => {
          yieldingReads = false;
          readDeadline = performance.now() + 10;
          readLengths();
        }, 0);
      }
      readLengths();
    });
  }
}

/** Reads missing lengths in the background, newest request first. */
export function requestSeconds(items: Item[], onResult: Request["onResult"]): () => void {
  const request = { items, onResult, next: 0, cancelled: false, controller: new AbortController() };
  if (items.length) requests.push(request);
  readLengths();
  return () => {
    request.cancelled = true;
    request.controller.abort();
    const index = requests.indexOf(request);
    if (index >= 0) requests.splice(index, 1);
  };
}
