import { useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { SynthEngine } from "./audio";
import type { AudioRecording } from "./audio-recording";
import { canSaveRecording } from "./audio-recording-disk";
import { Select } from "./components";
import { AUDIO_RECORDING_HELP } from "./help-content";
import type { Track } from "./model";

function duration(seconds: number) {
  const count = Math.floor(seconds);
  const two = (value: number) => String(value).padStart(2, "0");
  const minutes = two(Math.floor(count / 60) % 60);
  const tail = minutes + ":" + two(count % 60);
  return count < 3600 ? tail : Math.floor(count / 3600) + ":" + tail;
}

function size(bytes: number) {
  if (bytes < 1024 ** 2) return Math.round(bytes / 1024) + " KiB";
  return (bytes / 1024 ** 2).toFixed(1) + " MiB";
}

export function AudioRecordButton({ recording, ensureAudio }: {
  recording: AudioRecording;
  ensureAudio: () => Promise<SynthEngine>;
}) {
  const { phase, seconds, bytes, options } = useSyncExternalStore(recording.subscribe, recording.snapshot);
  const label = {
    idle: options.trigger === "free" ? "Audio-Aufnahme starten" : "Audio-Aufnahme für Play vorbereiten",
    preparing: "Vorbereitung der Audio-Aufnahme abbrechen",
    armed: "Auf Play warten · Audio-Aufnahme abwählen",
    recording: "Audio-Aufnahme beenden",
    saving: "Audio-Aufnahme wird gespeichert",
  }[phase];
  const detail = phase === "recording" ? duration(seconds) + " · " + size(bytes)
    : phase === "armed" ? "WARTET AUF PLAY"
    : phase === "preparing" ? "VORBEREITEN"
    : phase === "saving" ? "SPEICHERN" : null;

  return <button type="button" className={`audio-button audio-rec-button${phase === "recording" ? " recording" : ""}`}
    aria-label={label} aria-pressed={phase !== "idle"} title={label}
    disabled={phase === "saving"} onClick={() => recording.toggle(ensureAudio)}>
    <span>AUDIO REC{detail && <span className="audio-rec-detail">{detail}</span>}</span>
    <i aria-hidden="true" />
  </button>;
}

function RecordingSetting({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="toggle-row output-row">
    <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
    <div className="output-options">{children}</div>
  </div>;
}

export function AudioRecordingSettings({ recording, tracks }: { recording: AudioRecording; tracks: Track[] }) {
  const { options, phase, recovery, recovering } = useSyncExternalStore(recording.subscribe, recording.snapshot);
  const disabled = phase !== "idle";
  const diskAvailable = canSaveRecording();
  const storageHint = !diskAvailable ? "Direktes Speichern ist hier nicht verfügbar. Beim Download begrenzt der Arbeitsspeicher die Aufnahme."
    : options.storage === "memory" ? "Der Arbeitsspeicher begrenzt die Aufnahme. Beim Schließen des Tabs gehen die gesammelten Daten verloren."
    : "Bis zum Speichern hält PHASE die WAV im privaten Browserspeicher. Es gelten die Speicherquote des Browsers und der freie Plattenplatz.";
  return <section className="settings-text" aria-labelledby="audio-rec-heading">
    <h3 id="audio-rec-heading">Audio-Aufnahme</h3>
    <RecordingSetting label="Speichern" hint={storageHint}>
      <Select label="Speichern" value={options.storage} disabled={disabled}
        onChange={value => recording.change({ storage: value === "disk" ? "disk" : "memory" })}>
        <option value="disk">Direkt in eine Datei</option>
        <option value="memory">Im Speicher sammeln und herunterladen</option>
      </Select>
    </RecordingSetting>
    <RecordingSetting label="Format" hint={AUDIO_RECORDING_HELP[1].text}>
      <Select label="Format" value={options.bits} disabled={disabled}
        onChange={value => recording.change({ bits: value === "16" ? 16 : 24 })}>
        <option value={24}>WAV · 24 Bit · Stereo</option>
        <option value={16}>WAV · 16 Bit · Stereo</option>
      </Select>
    </RecordingSetting>
    <RecordingSetting label="Start">
      <Select label="Start" value={options.trigger} disabled={disabled}
        onChange={value => recording.change({ trigger: value === "transport" ? "transport" : "free" })}>
        <option value="free">Frei per Klick</option>
        <option value="transport">An den Transport gekoppelt</option>
      </Select>
    </RecordingSetting>
    <RecordingSetting label="Quelle">
      <Select label="Quelle" value={options.source} disabled={disabled}
        onChange={value => recording.change({ source: value === "master" ? "master" : Number(value) })}>
        <option value="master">Gesamtsumme nach Master FX und Limiter</option>
        {tracks.map(track => <option key={track.id} value={track.id}>Track {track.id + 1} · {track.name}</option>)}
      </Select>
    </RecordingSetting>
    {recovery.length > 0 && <RecordingSetting label="Aufnahmen wiederherstellen">
      {recovery.map(name => <button key={name} type="button" className="small-button"
        disabled={recovering !== null || !diskAvailable}
        onClick={() => recording.recover(name)}>{recovering === name ? "Wird gespeichert…" : name.slice(6, 25) + " UTC · WAV speichern"}</button>)}
    </RecordingSetting>}
  </section>;
}
