import { FACTORY_GROUPS } from "./Sampling";
import { SAMPLE_LIBRARY, sampleData } from "./catalog";
import { encodeWav } from "./model";
import { openSampleFile } from "./sample-folders";
import type { SampleDir, SampleIndex } from "./sample-folders";
import { readCustomSample } from "./sample-recorder";
import type { CustomSample } from "./sample-recorder";
import { readAudio } from "./sample-store";
import type { SampleItem } from "./sample-loading";
import type { ProjectSample } from "./project-samples";

export const withoutExtension = (name: string) => name.replace(/\.(wav|wave|aif|aiff|aifc|flac|mp3|ogg|oga|opus|m4a|aac|webm|mp4)$/i, "");
export const factoryKeys = FACTORY_GROUPS.map(({ samples }) => samples.map(({ id }) => `factory/${id}`));
const factory = new Map(SAMPLE_LIBRARY.map(descriptor => [descriptor.id, descriptor]));
const audioBlob = async (payload: string) => {
  const { bytes, type } = await readAudio(payload);
  return new Blob([bytes], { type });
};

// Keep picked files available for the life of the tab. Persisted favourites
// must never resolve to an unrelated file in a later session.
export const sessionFiles = new Map<string, File>();
let nextFile = Date.now() * 1000;
export function rememberFile(file: File) {
  const key = `file/${nextFile++}`;
  sessionFiles.set(key, file);
  return key;
}

export function sampleItem(key: string, samples: Map<string, ProjectSample>, library: Map<string, CustomSample>): SampleItem | undefined {
  const slash = key.indexOf("/"), source = key.slice(0, slash), id = key.slice(slash + 1);
  if (source === "audio") {
    const sample = samples.get(key);
    if (sample) return { ...sample, key, read: () => audioBlob(sample.audio) };
  } else if (source === "custom") {
    const item = library.get(id);
    if (item) return { key, name: item.name, root: 60, seconds: item.seconds,
      loop: item.loop ? { start: item.loopStart, end: item.loopEnd, crossfade: item.crossfade } : undefined,
      read: async () => {
        const audio = await readCustomSample(id);
        if (!audio) throw new Error(`„${item.name}“ ist nicht mehr in der Custom-Bibliothek.`);
        return audioBlob(audio);
      } };
  } else if (source === "factory") {
    const descriptor = factory.get(id);
    if (descriptor) return { key, name: descriptor.name, path: descriptor.granular ? `Granular · ${descriptor.category}` : descriptor.category,
      root: descriptor.root, seconds: descriptor.duration,
      loop: descriptor.granular || descriptor.category === "Pad" ? { start: 0, end: 1, crossfade: 0 } : undefined,
      read: async () => {
        const sampleRate = 48000, data = sampleData(descriptor, sampleRate);
        const buffer = new AudioBuffer({ numberOfChannels: 1, length: data.length, sampleRate });
        buffer.getChannelData(0).set(data);
        return encodeWav(buffer);
      } };
  } else if (source === "file") {
    const file = sessionFiles.get(key);
    if (file) return { key, name: withoutExtension(file.name), read: async () => file };
  } else if (slash > 0) {
    const at = id.lastIndexOf("/");
    return { key, name: withoutExtension(id.slice(at + 1)), path: at < 0 ? undefined : id.slice(0, at), read: () => openSampleFile(source, id) };
  }
}

export type FolderIndex = {
  dirs: SampleDir[];
  positions: Map<string, number>;
  ends: Uint32Array;
  counts: Float64Array;
};

export const nextSlice = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** The scan already produces preorder, so every directory is a contiguous range. */
export async function folderIndex({ dirs }: SampleIndex, signal: AbortSignal): Promise<FolderIndex | undefined> {
  const positions = new Map<string, number>(), ends = new Uint32Array(dirs.length), counts = new Float64Array(dirs.length);
  const parents = new Uint32Array(dirs.length);
  let deadline = performance.now() + 8;
  for (let i = 0; i < dirs.length; i++) {
    const { path, files } = dirs[i];
    positions.set(path, i);
    if (path) parents[i] = positions.get(path.slice(0, Math.max(0, path.lastIndexOf("/")))) ?? 0;
    counts[i] = files.length;
    ends[i] = i + 1;
    if (performance.now() >= deadline) {
      await nextSlice();
      if (signal.aborted) return;
      deadline = performance.now() + 8;
    }
  }
  for (let i = dirs.length - 1; i > 0; i--) {
    const parent = parents[i];
    ends[parent] = Math.max(ends[parent], ends[i]);
    counts[parent] += counts[i];
    if (performance.now() >= deadline) {
      await nextSlice();
      if (signal.aborted) return;
      deadline = performance.now() + 8;
    }
  }
  return { dirs, positions, ends, counts };
}

type SampleDirectory = { path: string; files: readonly string[] };
export type SampleSource = {
  dirs: readonly SampleDirectory[];
  start: number;
  end: number;
  folder?: string;
  name?: string;
};

/** Two integers per result. Names and audio stay in their source. */
export class SampleRows {
  private coordinates = new Uint32Array(2048);
  size = 0;
  constructor(private readonly source: SampleSource) {}
  push(dir: number, file: number) {
    if (this.size * 2 === this.coordinates.length) {
      const next = new Uint32Array(this.coordinates.length * 2);
      next.set(this.coordinates);
      this.coordinates = next;
    }
    this.coordinates[this.size * 2] = dir;
    this.coordinates[this.size * 2 + 1] = file;
    this.size++;
  }
  key(index: number) {
    const dir = this.source.dirs[this.coordinates[index * 2]], file = dir.files[this.coordinates[index * 2 + 1]];
    return this.source.folder ? `${this.source.folder}/${dir.path ? dir.path + "/" : ""}${file}` : file;
  }
  copyRow(from: SampleRows, index: number) {
    this.push(from.coordinates[index * 2], from.coordinates[index * 2 + 1]);
  }
}
