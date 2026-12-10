import type { SynthEngine } from "./audio";
import { AudioFileRecorder } from "./audio-file-recorder";
import type { RecordingResult } from "./audio-file-recorder";
import {
  canSaveRecording, chooseRecordingFile, copyRecording, lockRecording, recordingDirectory,
  recoverableRecordings,
} from "./audio-recording-disk";
import { TRACK_COUNT } from "./model";
import { download, readStored, writeStored } from "./storage";
import { WAV_HEADER_BYTES } from "./wav-header";
import type { WavBits } from "./wav-header";

export type AudioRecordingOptions = {
  storage: "disk" | "memory";
  bits: WavBits;
  trigger: "free" | "transport";
  source: "master" | number;
};
type Phase = "idle" | "preparing" | "armed" | "recording" | "saving";
type Status = {
  phase: Phase;
  options: AudioRecordingOptions;
  seconds: number;
  bytes: number;
  recovery: string[];
  recovering: string | null;
};
type Take = {
  options: AudioRecordingOptions;
  session?: AudioFileRecorder;
  cancelled: boolean;
  startRequested: boolean;
  armed: Promise<void>;
  releaseArm: () => void;
};

const optionsKey = "audioRecordingOptions";
const defaultOptions: AudioRecordingOptions = { storage: "disk", bits: 24, trigger: "free", source: "master" };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const isError = (error: unknown, ...names: string[]) => error instanceof DOMException && names.includes(error.name);

export class AudioRecording {
  private listeners = new Set<() => void>();
  private take: Take | null = null;
  private status: Status = {
    phase: "idle", options: defaultOptions, seconds: 0, bytes: 0, recovery: [], recovering: null,
  };

  constructor(private readonly notify: (message: string) => void) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.status;

  private update(patch: Partial<Status>) {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) listener();
  }

  load() {
    let current = true;
    const initial = this.status.options;
    void readStored<Partial<AudioRecordingOptions>>(optionsKey).then(value => {
      if (!current || !value || this.status.options !== initial) return;
      const { storage, bits, trigger, source } = value;
      this.update({ options: {
        storage: storage === "memory" ? "memory" : "disk",
        bits: bits === 16 ? 16 : 24,
        trigger: trigger === "transport" ? "transport" : "free",
        source: typeof source === "number" && Number.isInteger(source) && source >= 0 && source < TRACK_COUNT ? source : "master",
      } });
    }).catch(() => {});
    void recoverableRecordings().then(recovery => {
      if (!current) return;
      this.update({ recovery });
      if (recovery.length) this.notify("Audio-Aufnahme wiederherstellbar · Studio-Einstellungen → Audio-Aufnahme.");
    }).catch(() => {});
    return () => { current = false; };
  }

  change(patch: Partial<AudioRecordingOptions>) {
    const options = { ...this.status.options, ...patch };
    this.update({ options });
    void writeStored(optionsKey, options).catch(error => this.notify("Audio-Aufnahme: Einstellungen konnten nicht gespeichert werden. " + errorText(error)));
  }

  toggle(ensureAudio: () => Promise<SynthEngine>) {
    if (this.take) {
      if (this.status.phase !== "saving") void this.stopAudio();
      return;
    }
    const options = this.status.options;
    let releaseArm!: () => void;
    const armed = new Promise<void>(resolve => { releaseArm = resolve; });
    const take: Take = { options, cancelled: false, startRequested: false, armed, releaseArm };
    this.take = take;
    this.update({ phase: "preparing", seconds: 0, bytes: 0 });
    const name = "PHASE-" + new Date().toISOString().slice(0, 19).replaceAll(":", "-") + "-" + crypto.randomUUID() + ".wav";
    void this.record(take, name, ensureAudio).catch(error => {
      if (!take.cancelled && !isError(error, "AbortError")) this.notify("Audio-Aufnahme: " + errorText(error));
    }).finally(() => {
      this.take = null;
      take.releaseArm();
      this.update({ phase: "idle" });
    });
  }

  /** Play waits for a preceding arm click to finish preparing the writer. */
  waitForArm() {
    return this.take?.options.trigger === "transport" ? this.take.armed : undefined;
  }

  transportStart = (time: number) => {
    const take = this.take;
    if (take && this.status.phase === "armed" && !take.startRequested) {
      take.startRequested = true;
      take.session!.start(time);
    }
  };

  transportStop = (time: number) => {
    const take = this.take;
    if (take?.options.trigger === "transport" && take.startRequested) take.session?.stop(time);
  };

  stopAudio = async () => {
    const take = this.take;
    if (!take || this.status.phase === "saving") return;
    if (this.status.phase === "preparing") { take.cancelled = true; take.releaseArm(); }
    if (take.session && (this.status.phase !== "preparing" || take.startRequested)) {
      take.session.stop();
      await take.session.done;
    }
  };

  interruptAudio = () => {
    const take = this.take;
    if (!take || this.status.phase === "saving") return;
    if (this.status.phase === "preparing") { take.cancelled = true; take.releaseArm(); }
    if (this.status.phase !== "preparing" || take.startRequested) take.session?.interrupt();
  };

  private async record(take: Take, name: string, ensureAudio: () => Promise<SynthEngine>) {
    const wantsDisk = take.options.storage === "disk";
    const disk = wantsDisk && canSaveRecording();
    if (wantsDisk && !disk) this.notify("Direktes Speichern ist hier nicht verfügbar. Der Download ist durch den Arbeitsspeicher begrenzt.");
    const choice = disk ? chooseRecordingFile(name).catch(error => {
      if (!isError(error, "SecurityError", "NotSupportedError")) throw error;
      this.notify("Der Dateidialog ist hier nicht verfügbar. Der Download ist durch den Arbeitsspeicher begrenzt.");
      return undefined;
    }) : Promise.resolve(undefined);
    const [target, engine] = await Promise.all([choice, ensureAudio()]);
    if (take.cancelled) return;

    if (target) {
      try {
        await lockRecording(name, async () => {
          let result: RecordingResult;
          try {
            result = await this.capture(take, engine, name);
          } catch (error) {
            await this.removeEmptyDraft(name).catch(() => {});
            throw error;
          }
          this.update({ phase: "saving" });
          if (result.bytes) {
            try {
              const directory = await recordingDirectory();
              await copyRecording(directory, name, target);
              await directory.removeEntry(name);
            } catch (error) {
              this.update({ recovery: [name, ...this.status.recovery.filter(item => item !== name)] });
              this.notify([result.note, "WAV konnte nicht am Ziel abgeschlossen werden. Wiederherstellung in den Studio-Einstellungen.", errorText(error)].filter(Boolean).join(" "));
              return;
            }
          } else {
            await this.removeEmptyDraft(name).catch(() => {});
          }
          this.report(result);
        });
        return;
      } catch (error) {
        if (!isError(error, "NotSupportedError", "SecurityError")) throw error;
        this.notify("Der private Browserspeicher ist nicht verfügbar. Der Download ist durch den Arbeitsspeicher begrenzt.");
      }
    }

    const result = await this.capture(take, engine);
    this.update({ phase: "saving" });
    if (result.bytes && result.blob) download(result.blob, name);
    this.report(result);
  }

  private async capture(take: Take, engine: SynthEngine, name?: string): Promise<RecordingResult> {
    if (take.cancelled) return { bytes: 0 };
    const { context } = engine;
    if (!(context instanceof AudioContext) || !context.audioWorklet || context.state !== "running")
      throw new Error("Die Audio-Aufnahme benötigt eine laufende Audio-Engine mit AudioWorklet.");
    const session = new AudioFileRecorder(context, engine.sampleTap(take.options.source), take.options.bits, name,
      () => this.update({ phase: "recording" }),
      (bytes, seconds) => this.update({ bytes, seconds }),
    );
    take.session = session;
    await session.ready;
    if (take.cancelled || context.state !== "running") session.stop();
    else if (take.options.trigger === "transport") this.update({ phase: "armed" });
    else {
      take.startRequested = true;
      session.start();
    }
    take.releaseArm();
    return session.done;
  }

  private async removeEmptyDraft(name: string) {
    const directory = await recordingDirectory();
    const file = await (await directory.getFileHandle(name)).getFile();
    if (file.size <= WAV_HEADER_BYTES) await directory.removeEntry(name);
  }

  private report({ bytes, note }: RecordingResult) {
    if (note) this.notify(note);
    else if (bytes) this.notify("Audio-Aufnahme gespeichert.");
  }

  recover(name: string) {
    if (this.status.recovering) return;
    this.update({ recovering: name });
    void this.saveRecovered(name).catch(error => {
      if (!isError(error, "AbortError")) this.notify("Wiederherstellung: " + errorText(error));
    }).finally(() => this.update({ recovering: null }));
  }

  private async saveRecovered(name: string) {
    const target = await chooseRecordingFile(name);
    const saved = await lockRecording(name, async () => {
      const directory = await recordingDirectory();
      await copyRecording(directory, name, target);
      await directory.removeEntry(name);
      return true;
    });
    if (!saved) throw new Error("Die Datei wird gerade in einem anderen Tab verwendet.");
    this.update({ recovery: this.status.recovery.filter(item => item !== name) });
    this.notify("Audio-Aufnahme wiederhergestellt.");
  }
}
