import { readSampleFile, sampleFileSeconds } from "./sample-files";
import type { ProjectSample } from "./project-samples";
import { storeAudio } from "./sample-store";

export type SampleItem = {
  key: string;
  name: string;
  path?: string;
  seconds?: number;
  root?: number;
  loop?: ProjectSample["loop"];
  audio?: string;
  read: () => Promise<Blob>;
};

export class SampleTooLongError extends Error {}
/** The browser's storage is full or missing: no further sample fits either. */
export class SampleStorageError extends Error {
  constructor() { super("Der Browserspeicher ist voll oder gesperrt. Es wurde nichts geladen."); }
}

export async function decodeSample(blob: Blob, name: string): Promise<AudioBuffer> {
  try {
    return await decodeBlob(await readSampleFile(blob));
  } catch {
    throw new Error(`„${name}“ lässt sich nicht als Audio lesen.`);
  }
}

function decodeBlob(blob: Blob) {
  // Decoding detaches the copy returned by arrayBuffer; the Blob is kept for storage.
  return blob.arrayBuffer().then(bytes => new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes));
}

const activeLoads = new Set<Promise<Omit<ProjectSample, "engines">>>();

export async function loadItem(item: SampleItem, signal?: AbortSignal): Promise<Omit<ProjectSample, "engines">> {
  // A cancelled or closed dialog may still have native decodes finishing.
  while (activeLoads.size >= 3 && !signal?.aborted) await Promise.race(activeLoads).catch(() => undefined);
  signal?.throwIfAborted();
  const task = readItem(item, signal);
  activeLoads.add(task);
  try { return await task; }
  finally { activeLoads.delete(task); }
}

async function readItem(item: SampleItem, signal?: AbortSignal): Promise<Omit<ProjectSample, "engines">> {
  const { key, name, loop, root, audio } = item;
  const metadata = { name, loop, root, sources: key.startsWith("audio/") ? undefined : [key] };
  if (audio) return { ...metadata, audio, seconds: item.seconds ?? 0 };
  const file = await item.read();
  if (file.size > 15 * 1024 * 1024 || (item.seconds ?? await sampleFileSeconds(file, signal) ?? 0) > 60) throw new SampleTooLongError(name);
  signal?.throwIfAborted();
  let blob: Blob, duration: number;
  try {
    blob = await readSampleFile(file);
    if (blob.size > 15 * 1024 * 1024) throw new SampleTooLongError(name);
    const buffer = await decodeBlob(blob);
    duration = buffer.duration;
  } catch (error) {
    if (error instanceof SampleTooLongError) throw error;
    throw new Error(`„${name}“ lässt sich nicht als Audio lesen.`);
  }
  signal?.throwIfAborted();
  if (duration > 60) throw new SampleTooLongError(name);
  const stored = await storeAudio(blob).catch(() => { throw new SampleStorageError(); });
  return { ...metadata, audio: stored, seconds: duration };
}
