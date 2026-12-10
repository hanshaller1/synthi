/// <reference lib="webworker" />
import type { WriterMessage, WriterReply } from "./audio-recording-disk";
import { recordingDirectory } from "./audio-recording-disk";
import { pcmWavHeader, WAV_HEADER_BYTES } from "./wav-header";
import type { WavBits } from "./wav-header";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (message: WriterReply, transfer: Transferable[] = []) => scope.postMessage(message, transfer);
const header = new DataView(new ArrayBuffer(WAV_HEADER_BYTES));
let file: FileSystemSyncAccessHandle | undefined;
let rate: number, bits: WavBits, align: number;
let pcm: Uint8Array<ArrayBuffer>;
let bytes = 0, failed = false;
const parts: Blob[] = [];

function writeAll(data: Uint8Array<ArrayBuffer>, offset: number) {
  let done = 0;
  while (done < data.length) {
    const written = file!.write(data.subarray(done), { at: offset + done });
    if (written <= 0) throw new Error("Der Browser konnte den WAV-Block nicht vollständig schreiben.");
    done += written;
  }
}

function writeHeader(dataBytes: number) {
  pcmWavHeader(header, rate, 2, bits, dataBytes);
  if (file) writeAll(new Uint8Array(header.buffer as ArrayBuffer), 0);
}

function close() {
  const handle = file;
  file = undefined;
  handle?.close();
}

async function open(message: Extract<WriterMessage, { type: "open" }>) {
  rate = message.rate;
  bits = message.bits;
  align = bits / 4;
  pcm = new Uint8Array(Math.ceil(rate / 4) * align);
  if (message.name) {
    const directory = await recordingDirectory(true);
    const handle = await directory.getFileHandle(message.name, { create: true });
    if (!handle.createSyncAccessHandle) throw new DOMException("Direktes Speichern ist hier nicht verfügbar.", "NotSupportedError");
    file = await handle.createSyncAccessHandle();
  }
  writeHeader(0);
  file?.flush();
  post({ type: "ready" });
}

function append(buffer: ArrayBuffer, frames: number) {
  if (failed) return;
  const input = new Float32Array(buffer);
  const size = frames * align;
  const narrow = bits === 16;
  const negativeScale = narrow ? 32768 : 8388608;
  const positiveScale = negativeScale - 1;
  let offset = 0;
  for (let i = 0; i < frames * 2; i++) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    const integer = sample * (sample < 0 ? negativeScale : positiveScale);
    pcm[offset++] = integer & 255;
    pcm[offset++] = (integer >> 8) & 255;
    if (!narrow) pcm[offset++] = (integer >> 16) & 255;
  }

  try {
    const data = pcm.subarray(0, size);
    if (file) {
      writeAll(data, WAV_HEADER_BYTES + bytes);
      writeHeader(bytes + size);
      file.flush();
    } else {
      parts.push(new Blob([data]));
    }
    bytes += size;
    post({ type: "written", buffer, bytes }, [buffer]);
  } catch (error) {
    failed = true;
    if (file) {
      // Keep the last checkpoint when the next block failed partway through.
      try {
        file.truncate(WAV_HEADER_BYTES + bytes);
        writeHeader(bytes);
        file.flush();
      } catch { /* The previously flushed checkpoint may still be recoverable. */ }
    }
    post({ type: "write-error", message: error instanceof Error ? error.message : String(error) });
  }
}

function finish(frames: number) {
  const size = Math.min(bytes, frames * align);
  if (file) {
    if (size !== bytes) {
      writeHeader(size);
      file.truncate(WAV_HEADER_BYTES + size);
      file.flush();
    }
    close();
    post({ type: "finished", bytes: size });
  } else {
    writeHeader(size);
    const pcm = new Blob(parts).slice(0, size);
    const blob = new Blob([header.buffer, pcm], { type: "audio/wav" });
    parts.length = 0;
    post({ type: "finished", bytes: size, blob });
  }
}

scope.onmessage = async ({ data }: MessageEvent<WriterMessage>) => {
  try {
    if (data.type === "open") await open(data);
    else if (data.type === "block") append(data.buffer, data.frames);
    else finish(data.frames);
  } catch (error) {
    close();
    post({
      type: "error",
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
