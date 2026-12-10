/// <reference types="vite/client" />
import RecordingWriter from "./audio-recording-writer?worker&inline";
import type { WriterMessage, WriterReply } from "./audio-recording-disk";
import { controlFrame } from "./lfo-phase";
import { MAX_WAV_BYTES, WAV_HEADER_BYTES } from "./wav-header";
import type { WavBits } from "./wav-header";

export type RecordingResult = { bytes: number; blob?: Blob; note?: string };
type CaptureEvent =
  | { type: "started" }
  | { type: "block"; buffer: ArrayBuffer; frames: number }
  | { type: "end"; reason: "stopped" | "late" | "limit" | "overload"; frames: number };

const endNotes = {
  stopped: undefined,
  late: "Der Starttermin wurde beim Audio-Rendering verpasst.",
  limit: "Die WAV-Aufnahme wurde an der Dateigrenze von 4 GiB beendet.",
  overload: "Der WAV-Schreiber kam mit der Echtzeitaufnahme nicht nach.",
};

export class AudioFileRecorder {
  private readonly node: AudioWorkletNode;
  private readonly sink: GainNode;
  private readonly worker: Worker;
  private detached = false;
  private finishing = false;
  private opened = false;
  private stopTimer: number | undefined;
  private note: string | undefined;
  private bytes = 0;
  private readyResolve!: () => void;
  private readyReject!: (error: unknown) => void;
  private doneResolve!: (result: RecordingResult) => void;
  readonly ready = new Promise<void>((resolve, reject) => {
    this.readyResolve = resolve;
    this.readyReject = reject;
  });
  readonly done = new Promise<RecordingResult>(resolve => { this.doneResolve = resolve; });

  constructor(
    private readonly context: AudioContext,
    private readonly source: AudioNode,
    bits: WavBits,
    name: string | undefined,
    started: () => void,
    progress: (bytes: number, seconds: number) => void,
  ) {
    const align = bits / 4;
    this.node = new AudioWorkletNode(context, "phase-audio-recorder", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers",
      processorOptions: { limit: Math.floor((MAX_WAV_BYTES - WAV_HEADER_BYTES) / align) },
    });
    this.sink = context.createGain();
    this.sink.gain.value = 0;
    try {
      this.worker = new RecordingWriter();
    } catch (error) {
      this.node.port.close();
      throw error;
    }
    this.node.port.onmessage = ({ data }: MessageEvent<CaptureEvent>) => {
      if (this.detached) return;
      if (data.type === "started") started();
      else if (data.type === "block") this.send(data, [data.buffer]);
      else this.finish(data.frames, endNotes[data.reason]);
    };
    this.worker.onmessage = ({ data }: MessageEvent<WriterReply>) => {
      if (data.type === "ready") {
        this.opened = true;
        this.readyResolve();
      } else if (data.type === "written") {
        this.bytes = data.bytes;
        if (!this.detached) this.node.port.postMessage({ type: "recycle", buffer: data.buffer }, [data.buffer]);
        progress(data.bytes + WAV_HEADER_BYTES, data.bytes / align / context.sampleRate);
      } else if (data.type === "write-error") {
        this.note = "Schreibfehler: " + data.message;
        this.finish(Infinity);
      } else if (data.type === "finished") {
        this.complete({ bytes: data.bytes, blob: data.blob, note: this.note });
      } else {
        this.fail(new DOMException(data.message, data.name));
      }
    };
    this.worker.onerror = event => {
      event.preventDefault();
      this.fail(new Error(event.message || "Der WAV-Schreiber wurde unterbrochen."));
    };
    this.worker.onmessageerror = () => this.fail(new Error("Der WAV-Schreiber konnte einen Audioblock nicht lesen."));
    this.node.onprocessorerror = () => this.finish(Infinity, "Das Aufnahme-Worklet wurde unterbrochen.");
    context.addEventListener("statechange", this.contextChanged);
    try {
      this.node.connect(this.sink).connect(context.destination);
      source.connect(this.node);
      this.send({ type: "open", rate: context.sampleRate, bits, name });
    } catch (error) {
      this.fail(error);
    }
  }

  private send(message: WriterMessage, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer);
  }

  private contextChanged = () => {
    if (this.context.state !== "running" && this.opened)
      this.finish(Infinity, "Die Audio-Engine wurde unterbrochen.");
  };

  start(time?: number) {
    if (!this.finishing) this.node.port.postMessage({
      type: "start", frame: time === undefined ? null : controlFrame(time, this.context.sampleRate),
    });
  }

  stop(time = this.context.currentTime) {
    if (this.finishing || this.stopTimer !== undefined) return;
    if (this.context.state !== "running") { this.finish(Infinity); return; }
    this.node.port.postMessage({ type: "stop", frame: controlFrame(time, this.context.sampleRate) });
    this.stopTimer = window.setTimeout(() => this.finish(Infinity, "Die letzten Audioblöcke wurden nicht mehr zugestellt."), 1500);
  }

  interrupt() {
    this.finish(Infinity, "Die Audio-Engine wurde beendet.");
  }

  private finish(frames: number, note?: string) {
    if (this.finishing) return;
    this.finishing = true;
    this.note = note ?? this.note;
    this.detach();
    if (this.opened) this.send({ type: "finish", frames });
    else void this.ready.then(() => this.send({ type: "finish", frames }), () => {});
  }

  private detach() {
    if (this.detached) return;
    this.detached = true;
    window.clearTimeout(this.stopTimer);
    this.context.removeEventListener("statechange", this.contextChanged);
    try { this.source.disconnect(this.node); } catch { /* The engine may have disconnected first. */ }
    this.node.disconnect();
    this.sink.disconnect();
    this.node.port.onmessage = null;
    this.node.port.close();
    this.node.onprocessorerror = null;
  }

  private fail(error: unknown) {
    this.detach();
    if (!this.opened) this.readyReject(error);
    const message = error instanceof Error ? error.message : String(error);
    this.complete({ bytes: this.bytes, note: "WAV-Schreiber: " + message });
  }

  private complete(result: RecordingResult) {
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    this.worker.terminate();
    this.doneResolve(result);
  }
}
