import { pcmWavHeader, WAV_HEADER_BYTES } from "./wav-header";
import type { WavBits } from "./wav-header";

const directoryName = "phase-audio-recordings";
const draftName = /^PHASE-[\dT-]+-[a-f\d-]{36}\.wav$/;

type PickerOptions = {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
};
type PickerWindow = Window & {
  showSaveFilePicker?: (options: PickerOptions) => Promise<FileSystemFileHandle>;
};
export const canSaveRecording = () =>
  window.isSecureContext && typeof (window as PickerWindow).showSaveFilePicker === "function" &&
  !!navigator.storage?.getDirectory && !!navigator.locks;

export function chooseRecordingFile(name: string) {
  return (window as PickerWindow).showSaveFilePicker!({
    suggestedName: name,
    types: [{ description: "WAV-Audio", accept: { "audio/wav": [".wav"] } }],
  });
}

export async function recordingDirectory(create = false) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(directoryName, { create });
}

export function lockRecording<T>(name: string, work: () => Promise<T>) {
  return navigator.locks.request(directoryName + "/" + name, { ifAvailable: true }, lock => lock ? work() : undefined);
}

export async function recoverableRecordings() {
  if (!navigator.storage?.getDirectory || !navigator.locks) return [];
  let directory: FileSystemDirectoryHandle;
  try {
    directory = await recordingDirectory();
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return [];
    throw error;
  }
  const names: string[] = [];
  // TypeScript's DOM declaration omits this standard async iterator.
  const entries = directory as FileSystemDirectoryHandle & AsyncIterable<[string, FileSystemHandle]>;
  for await (const [name, entry] of entries) {
    if (entry.kind !== "file" || !draftName.test(name)) continue;
    const available = await lockRecording(name, async () =>
      (await (entry as FileSystemFileHandle).getFile()).size > WAV_HEADER_BYTES,
    ).catch(() => false);
    if (available) names.push(name);
  }
  return names.sort().reverse();
}

/** Copying streams the private file. The draft stays locked until close() has
 * published the destination. A partial write after the last header checkpoint
 * is excluded even when the file contains trailing bytes. */
export async function copyRecording(directory: FileSystemDirectoryHandle, name: string, target: FileSystemFileHandle) {
  const file = await (await directory.getFileHandle(name)).getFile();
  const header = new DataView(await file.slice(0, WAV_HEADER_BYTES).arrayBuffer());
  const rate = header.getUint32(24, true), bits = header.getUint16(34, true);
  if (!rate || (bits !== 16 && bits !== 24)) throw new Error("Der WAV-Header konnte nicht gelesen werden.");
  const align = bits / 4;
  const bytes = Math.floor(Math.min(header.getUint32(40, true), file.size - WAV_HEADER_BYTES) / align) * align;
  if (!bytes) throw new Error("Die Aufnahme enthält keine Audiodaten.");
  pcmWavHeader(header, rate, 2, bits, bytes);
  const wav = new Blob([header.buffer, file.slice(WAV_HEADER_BYTES, WAV_HEADER_BYTES + bytes)], { type: "audio/wav" });
  const writable = await target.createWritable();
  await wav.stream().pipeTo(writable);
}

export type WriterMessage =
  | { type: "open"; rate: number; bits: WavBits; name?: string }
  | { type: "block"; buffer: ArrayBuffer; frames: number }
  | { type: "finish"; frames: number };
export type WriterReply =
  | { type: "ready" }
  | { type: "written"; buffer: ArrayBuffer; bytes: number }
  | { type: "write-error"; message: string }
  | { type: "finished"; bytes: number; blob?: Blob }
  | { type: "error"; name: string; message: string };
