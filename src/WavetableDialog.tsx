import { useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { Headphones, Trash2 } from "lucide-react";
import type { SynthEngine } from "./audio";
import { formatHz, formatTime, IconButton, Knob, Modal, percent, Select, SettingsSegments } from "./components";
import { playsTables } from "./engine-config";
import { controlDef, controlFormat } from "./machine-ui";
import { lockCatalog, modulationTargetCategories, targetName } from "./machine-modulation-targets";
import type { TargetCatalog } from "./machine-modulation-targets";
import { KEYBOARD_KEYS, makePatch, noteName } from "./model";
import type { Param, Patch, Track } from "./model";
import { integral, PARAMETER_REGISTRY } from "./parameters";
import type { ProjectWavetable } from "./project-samples";
import { audioRef } from "./sample-store";
import { trackLabel } from "./Sampling";
import { TargetPicker } from "./target-picker";
import { buildWavetable, encodeWavetable, WAVE_SIZE } from "./wavetable-file";
import type { WaveFrames } from "./wavetable-file";
import { generateWavetable, LEFT_OUT, MOMENT_RANGE, sweepsFilter, TIME_RANGE } from "./wavetable-generator";
import { exportWavetable, saveWavetableFile, storeWavetable } from "./wavetable-library";
import { keepWavetable, loadWavetable, pauseWork } from "./wavetable-store";
import { useWavetable, WavetableStack } from "./wavetable-view";

type Settings = {
  /** Index of the track whose sound is taken. */
  source: number;
  path: "parameter" | "time";
  key: Param;
  from: number; to: number;
  /** The stretch of the time path in seconds. */
  start: number; end: number;
  moment: number;
  note: number;
  filter: boolean;
  modulation: boolean;
};
type Made = { file: Blob; audio: string; suitability: number; still: boolean; settings: Settings; patch: Patch };
/** What the dialog keeps for the next time it opens. */
export type WavetableDraft = { settings: Settings; name: string; made?: Made };

const NOTES = [24, 36, 48, 60, 72, 84];
const PATHS = [{ id: "parameter", label: "Parameter" }, { id: "time", label: "Zeit" }] as const;
/** Below this share of regular sound the table noticeably differs. */
const SUITABLE = .95;
/** The controls a new way starts with, by what shapes the engines most. */
const FAVOURITES: readonly Param[] = ["fmIndex21", "plTimbre", "brTimbre", "rgStructure", "syMod", "wtFold1", "dtLevelA", "acPosition", "kyPickup",
  "rsTimbre", "spectralTilt", "ringBias", "position", "pickupPosition", "shape"];
/** Whole-number controls with a scale; the others choose between kinds. */
const COUNTS = new Set<Param>(["harmonics", "osc2Tune", "wavetable"]);
const POINTLESS = /(?:Release|ReleaseCurve|Reset|RandomPhase)$|^(?:wtPhase|wtSpread)$/;
/** Where 64 waves keep up with the sound; the whole range of these controls
 * jumps from wave to wave. */
const RANGES: Partial<Record<Param, readonly [number, number]>> = { cutoff: [80, 12000], pulseWidth: [.5, .95], pulseWidth2: [.5, .95],
  syncAmount: [0, .5], fmIndex21: [0, 8], fmIndex31: [0, 8], fmIndex32: [0, 8] };
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** The controls a table can follow: those of the engine and the filter that
 * have a scale, with modulation also the macros. */
function pathCatalog(patch: Patch, modulation: boolean): TargetCatalog {
  const catalog = modulationTargetCategories(patch), [engine] = catalog.categories;
  const macro = (id: string) => /^macro[1-4]$/.test(id);
  const categories = catalog.categories.filter((c) => c === engine || c.label === "Filter" || modulation && c.sections.some((s) => s.targets.some(({ id }) => macro(id))));
  return lockCatalog({ ...catalog, categories: categories.map((c) => ({ ...c, sections: c.sections.map((s) => ({ ...s, targets: s.targets.filter(({ id }) => {
    const key = id as Param;
    return !!PARAMETER_REGISTRY[key] && !PARAMETER_REGISTRY[key].options && (!integral.has(key) || COUNTS.has(key)) && !LEFT_OUT.has(id) && !POINTLESS.test(id) &&
      (c === engine || c.label === "Filter" || macro(id));
  }) })) })) });
}
const usualKey = (catalog: TargetCatalog) => FAVOURITES.find((key) => catalog.byTarget.has(key)) ?? "cutoff";
const usualRange = (key: Param) => RANGES[key] ?? [PARAMETER_REGISTRY[key].min, PARAMETER_REGISTRY[key].max] as const;
function valueFormat(key: Param): (value: number) => string {
  if (controlDef(key)) return controlFormat(key);
  const { min, max } = PARAMETER_REGISTRY[key];
  if (integral.has(key)) return (value) => String(Math.round(value));
  if (/cutoff|highpass|frequency$|Hz$|^baseWidthBase$/i.test(key)) return formatHz;
  if (/(?:Attack|Decay|Duration)$/.test(key) && min >= 0) return formatTime;
  return max === 1 && (min === 0 || min === -1) ? percent : (value) => value.toFixed(2);
}
/** Whether all waves are the same. */
function isStill({ waves, count }: WaveFrames) {
  for (let wave = 1; wave < count; wave++) {
    let change = 0, energy = 0;
    for (let i = 0; i < WAVE_SIZE; i++) { change += (waves[wave * WAVE_SIZE + i] - waves[i]) ** 2; energy += waves[i] ** 2; }
    if (change > energy * 1e-4) return false;
  }
  return true;
}
/** The bare table, moving through all its waves and back in five seconds. */
function auditionPatch(audio: string): Patch {
  const patch = makePatch({ engine: "wavetable", wtTable: audio, shape: .5, detune: 0, sub: 0, noise: 0, cutoff: PARAMETER_REGISTRY.cutoff.max, resonance: .7, filterAmount: 0,
    drive: 0, attack: .004, sustain: 1, release: .12 });
  return { ...patch, mods: [{ source: "lfo1", target: "shape", amount: 1 }],
    lfos: [{ ...patch.lfos[0], shape: "triangle", mode: "trig", sync: false, rate: .2, depth: 1, phase: 0, polarity: 0 }, patch.lfos[1], patch.lfos[2]] };
}
const sourceSettings = (tracks: Track[], source: number): Settings => {
  const key = usualKey(pathCatalog(tracks[source].patch, false)), [from, to] = usualRange(key);
  return { source, path: "parameter", key, from, to, start: TIME_RANGE[0], end: 2, moment: .25, note: 36, filter: false, modulation: false };
};
const isDrum = ({ patch }: Track) => /^(?:kicks|snare|hats|techKick|dnDrum|utility)$/.test(patch.engine);

/** Makes own wavetables from the sound of a track. */
export default function WavetableDialog({ tracks, selectedTrack, octave, tables, draft, ensureAudio, onSave, onAssign, onRemove, notify, onClose }: {
  tracks: Track[];
  selectedTrack: number;
  /** The octave of the computer keyboard. */
  octave: number;
  tables: ProjectWavetable[];
  draft: MutableRefObject<WavetableDraft | undefined>;
  ensureAudio: () => Promise<SynthEngine>;
  /** Adds the table to the project's own ones or renames it there. */
  onSave: (table: ProjectWavetable) => boolean;
  /** Gives a track the Wavetable engine with this table. */
  onAssign: (table: ProjectWavetable, track: number) => boolean;
  onRemove: (table: ProjectWavetable) => void;
  notify: (text: string) => void;
  /** Must keep its identity: the dialog takes the focus when it changes. */
  onClose: () => void;
}) {
  const [settings, setSettings] = useState<Settings>(() => {
    const kept = draft.current?.settings;
    if (kept && tracks[kept.source] && kept.source !== selectedTrack) return kept;
    const other = tracks.findIndex((track, i) => i !== selectedTrack && track.patch.engine !== "wavetable" && !isDrum(track));
    return sourceSettings(tracks, other < 0 ? selectedTrack : other);
  });
  const [made, setMade] = useState(draft.current?.made);
  const [name, setName] = useState(draft.current?.name ?? "");
  const [target, setTarget] = useState(selectedTrack);
  const [progress, setProgress] = useState<number>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [sounding, setSounding] = useState<string>();
  const change = (partial: Partial<Settings>) => { setSettings((current) => ({ ...current, ...partial })); setProblem(""); };
  useEffect(() => { draft.current = { settings, name, made }; }, [draft, settings, name, made]);

  const source = tracks[settings.source] ?? tracks[0], patch = source.patch;
  const catalog = useMemo(() => pathCatalog(patch, settings.modulation), [patch, settings.modulation]);
  // The track may have changed its engine or machine since.
  const known = catalog.byTarget.has(settings.key), key = known ? settings.key : usualKey(catalog);
  const [from, to] = known ? [settings.from, settings.to] : usualRange(key);
  const meta = PARAMETER_REGISTRY[key], format = valueFormat(key), range = usualRange(key);
  const alongTime = settings.path === "time", withFilter = settings.filter || !alongTime && sweepsFilter(key);
  const table = useWavetable(made?.audio);
  const saved = made && tables.find(({ audio }) => audio === made.audio);
  const outdated = !!made && (made.settings !== settings || made.patch !== patch);

  const work = useRef<AbortController>(undefined);
  const compute = async () => {
    const controller = new AbortController(), { signal } = controller;
    work.current?.abort();
    work.current = controller;
    stopNotes();
    setProblem("");
    setProgress(0);
    const { note, moment, modulation, start, end } = settings;
    try {
      const { frames, suitability } = await generateWavetable({ patch, note, moment, filter: withFilter, modulation,
        path: alongTime ? { kind: "time", from: start, to: end } : { kind: "parameter", key, from, to } }, signal, (share) => setProgress(Math.round(share * 100)));
      const table = await buildWavetable(frames, pauseWork), file = encodeWavetable(frames), audio = await audioRef(file);
      if (signal.aborted) return;
      keepWavetable(audio, table);
      const used = known ? settings : { ...settings, key, from, to };
      setSettings(used);
      setMade({ file, audio, suitability, still: isStill(frames), settings: used, patch });
      setName(tables.find((entry) => entry.audio === audio)?.name ?? `${source.name} ${alongTime ? "Zeit" : targetName(catalog, key)}`.slice(0, 60));
    } catch (error) {
      if (!signal.aborted) setProblem(message(error));
    } finally {
      if (work.current === controller) { work.current = undefined; setProgress(undefined); }
    }
  };
  const cancel = () => { work.current?.abort(); work.current = undefined; setProgress(undefined); };

  // Notes this dialog holds, by the key or button that holds them.
  const held = useRef(new Map<string, { track: number; note: number }>()), player = useRef<SynthEngine>(undefined);
  const release = (id: string) => {
    const note = held.current.get(id);
    if (!note) return;
    held.current.delete(id);
    player.current?.release(note.track, note.note);
  };
  const stopNotes = () => { for (const id of [...held.current.keys()]) release(id); setSounding(undefined); };
  const play = async (id: string, audio: string, note: number) => {
    release(id);
    const mine = { track: target, note };
    held.current.set(id, mine);
    try {
      const [engine] = await Promise.all([ensureAudio(), loadWavetable(audio)]);
      if (held.current.get(id) !== mine) return;
      player.current = engine;
      if (engine.trigger(target, note, .8, auditionPatch(audio), undefined, undefined, { audition: true })) return;
      notify(`Track ${target + 1} ist stumm geschaltet. Wähle unten einen hörbaren Track.`);
    } catch (error) { notify(`Vorhören: ${message(error)}`); }
    if (held.current.get(id) === mine) held.current.delete(id);
    setSounding((current) => current === audio ? undefined : current);
  };
  const toggle = (audio: string) => {
    const stop = sounding === audio;
    stopNotes();
    if (stop) return;
    setSounding(audio);
    void play("button", audio, made?.audio === audio ? made.settings.note : 36);
  };
  const keys = useRef({ octave, play, release, stopNotes, audio: made?.audio });
  keys.current = { octave, play, release, stopNotes, audio: made?.audio };
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const at = KEYBOARD_KEYS.indexOf(event.code), { audio, octave, play } = keys.current;
      if (at < 0 || !audio || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
        (event.target as HTMLElement).closest('input:not([type="checkbox"]),select,textarea')) return;
      event.preventDefault();
      void play(event.code, audio, octave * 12 + at);
    };
    const up = (event: KeyboardEvent) => keys.current.release(event.code), blur = () => keys.current.stopNotes();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      work.current?.abort();
      for (const id of [...held.current.keys()]) keys.current.release(id);
    };
  }, []);

  /** Puts the shown table into the audio store, then does `then` with it. */
  const store = async (then: (table: ProjectWavetable) => boolean, done: (name: string) => string) => {
    if (!made || busy) return;
    setBusy(true);
    try {
      const audio = await storeWavetable(made.file), table = { audio, name: name.trim() || "Wavetable" };
      // With the browser's storage full, the project carries the table itself.
      if (audio !== made.audio) { await loadWavetable(audio); setMade((current) => current === made ? { ...made, audio } : current); }
      if (then(table)) notify(done(table.name));
    } catch (error) { notify(`Speichern fehlgeschlagen: ${message(error)}`); }
    finally { setBusy(false); }
  };
  const assigned = (name: string) => `„${name}“ spielt jetzt auf Track ${target + 1}.`;
  const running = progress !== undefined;
  return (
    <Modal title="Wavetable erzeugen" subtitle="64 Wellen aus dem Klang eines Tracks · Für die Wavetable-Engine aller Tracks" onClose={onClose} wide>
      <section className="sample-editor">
        {made ? <WavetableStack table={table} label={`Die Wellen von „${name}“, die erste vorn`} />
          : <p className="sample-editor-empty">Noch keine Wavetable berechnet. Wähle einen Track und einen Regler, der seinen Klang verändert: Position fährt später durch genau diese Veränderung.</p>}
        <div className="sample-editor-assign">
          <label>
            <span>Klang von</span>
            <Select label="Track, dessen Klang aufgenommen wird" value={settings.source} disabled={running} onChange={(value) => setSettings((current) => {
              const next = sourceSettings(tracks, +value);
              return { ...next, path: current.path, start: current.start, end: current.end, moment: current.moment, note: current.note, filter: current.filter };
            })}>
              {tracks.map((track, index) => <option key={track.id} value={index}>{trackLabel(track, index)}</option>)}
            </Select>
          </label>
          <SettingsSegments label="Weg durch den Klang" options={PATHS} value={settings.path} disabled={running} onChange={(path) => change({ path })} />
          {!alongTime && <TargetPicker catalog={catalog} value={key} categoryLabel="Bereich des Reglers" targetLabel="Regler, der sich bewegt"
            onChange={(id) => { const next = id as Param, [from, to] = usualRange(next); change({ key: next, from, to }); }} />}
          <label>
            <span>Aufnahmenote</span>
            <Select label="Note, bei der der Klang aufgenommen wird" value={settings.note} disabled={running} onChange={(value) => change({ note: +value })}>
              {NOTES.map((note) => <option key={note} value={note}>{noteName(note)}</option>)}
            </Select>
          </label>
        </div>
        <div className="sample-editor-controls">
          {/* Settings of the dialog, not track parameters: no modulation. */}
          {alongTime ? <>
            <Knob modulation={false} label="Start" description="Erste Welle: Zeit nach dem Anschlag" value={settings.start} min={TIME_RANGE[0]} max={TIME_RANGE[1]} log
              format={formatTime} defaultValue={TIME_RANGE[0]} onChange={(start) => change({ start })} />
            <Knob modulation={false} label="Ende" description="Letzte Welle: Zeit nach dem Anschlag" value={settings.end} min={TIME_RANGE[0]} max={TIME_RANGE[1]} log
              format={formatTime} defaultValue={2} onChange={(end) => change({ end })} />
          </> : <>
            <Knob modulation={false} key={`${key} from`} label="Start" description="Wert des Reglers bei der ersten Welle" value={from} min={meta.min} max={meta.max} log={meta.scale === "log"}
              step={integral.has(key) ? 1 : undefined} format={format} defaultValue={range[0]} onChange={(from) => change({ key, from, to })} />
            <Knob modulation={false} key={`${key} to`} label="Ende" description="Wert des Reglers bei der letzten Welle" value={to} min={meta.min} max={meta.max} log={meta.scale === "log"}
              step={integral.has(key) ? 1 : undefined} format={format} defaultValue={range[1]} onChange={(to) => change({ key, from, to })} />
            <Knob modulation={false} label="Zeitpunkt" description="Zeit nach dem Anschlag, zu der jede Welle aufgenommen wird" value={settings.moment} min={MOMENT_RANGE[0]} max={MOMENT_RANGE[1]} log
              format={formatTime} defaultValue={.25} onChange={(moment) => change({ moment })} />
          </>}
        </div>
        <div>
          <label className="toggle-row">
            <span>
              <strong>Filter mit aufnehmen</strong>
              <small>{withFilter && !settings.filter ? "Beim Weg über einen Filterregler ist der Filter immer dabei"
                : "Filter und Drive des Tracks werden Teil der Wellen"}</small>
            </span>
            <input type="checkbox" checked={withFilter} disabled={running || withFilter && !settings.filter} onChange={(event) => change({ filter: event.target.checked })} />
          </label>
          <label className="toggle-row">
            <span>
              <strong>Modulation mit aufnehmen</strong>
              <small>LFOs, Hüllkurven und Macros des Tracks wirken auf die Wellen</small>
            </span>
            <input type="checkbox" checked={settings.modulation} disabled={running} onChange={(event) => change({ modulation: event.target.checked })} />
          </label>
        </div>
        <div className="sample-editor-info">
          {running ? <button type="button" className="small-button" onClick={cancel}>ABBRECHEN</button>
            : <button type="button" className={`small-button ${!made || outdated ? "on" : ""}`} onClick={() => void compute()}>{made ? "NEU BERECHNEN" : "BERECHNEN"}</button>}
          <button type="button" className={`small-button ${made && sounding === made.audio ? "on" : ""}`} disabled={!made || running} onClick={() => made && toggle(made.audio)}
            title="Fährt durch alle Wellen und zurück; auch die Computer-Tastatur spielt">
            <Headphones size={11} /> {made && sounding === made.audio ? "VORHÖREN STOPPEN" : "VORHÖREN"}
          </button>
          <span role="status">{running ? `Berechnet … ${progress} %` : problem || made && [
            `Eignung ${(made.suitability * 100).toFixed(1).replace(".", ",")} %`,
            made.suitability < SUITABLE && "Rauschen, Schwebungen und unharmonische Töne gehen verloren",
            made.still && "Dieser Weg ändert den Klang nicht: alle Wellen sind gleich",
            outdated && "Einstellungen geändert, noch nicht berechnet",
          ].filter(Boolean).join(" · ") || "Aufgenommen wird der reine Klang, ohne Effekte, Rauschen, Unison und Lautstärke-Hüllkurve"}</span>
        </div>
        <div className="sample-editor-save">
          <label>
            <span>Name</span>
            <input value={name} disabled={busy || !made} maxLength={60} onChange={(event) => setName(event.target.value)} aria-label="Name der Wavetable" />
          </label>
          <button type="button" className="primary-button" disabled={busy || running || !made || saved?.name === (name.trim() || "Wavetable")}
            onClick={() => void store(onSave, (name) => `„${name}“ steht jetzt unter Eigene.`)}>
            {!saved ? "Unter Eigene speichern" : saved.name === (name.trim() || "Wavetable") ? "Gespeichert" : "Änderungen speichern"}
          </button>
          <button type="button" className="small-button" disabled={busy || running || !made} onClick={() => made && saveWavetableFile(made.file, name)}
            title="WAV mit 2048 Samples je Welle, wie sie Vital, Hive und Phase Plant lesen">ALS WAV SICHERN</button>
        </div>
        <div className="sample-editor-assign">
          <label>
            <span>Track</span>
            <Select label="Zuweisen an Track" value={target} onChange={(value) => { stopNotes(); setTarget(+value); }}>
              {tracks.map((track, index) => <option key={track.id} value={index}>{trackLabel(track, index)}</option>)}
            </Select>
          </label>
          <button type="button" className="small-button" disabled={busy || running || !made} onClick={() => { stopNotes(); void store((table) => onAssign(table, target), assigned); }}
            title="Dem Track diese Wavetable geben. Er wechselt auf die Wavetable-Engine, wenn er nicht schon sie, Plaits Wavetable oder Braids WLIN spielt">ZUWEISEN</button>
        </div>
      </section>
      <section className="custom-library">
        <span className="eyebrow">EIGENE WAVETABLES · IN DIESEM PROJEKT</span>
        {tables.length === 0 ? <p>Noch keine eigenen Wavetables.</p> : (
          <ul>
            {tables.map((item) => {
              const users = tracks.flatMap(({ patch }, index) => playsTables(patch) && patch.wtTable === item.audio ? `T${String(index + 1).padStart(2, "0")}` : []);
              return <li key={item.audio} className={item.audio === made?.audio ? "current" : ""}>
                <span>{item.name}</span>
                <small>{users.join(" ")}</small>
                <button type="button" className={`small-button ${sounding === item.audio ? "on" : ""}`} onClick={() => toggle(item.audio)}>{sounding === item.audio ? "STOPPEN" : "VORHÖREN"}</button>
                <button type="button" className="small-button" disabled={busy} onClick={() => { stopNotes(); if (onAssign(item, target)) notify(assigned(item.name)); }}
                  title={`In Track ${target + 1} laden`}>T{String(target + 1).padStart(2, "0")}</button>
                <button type="button" className="small-button" onClick={() => void exportWavetable(item).catch((error) => notify(`WAV: ${message(error)}`))}
                  title="Als WAV sichern">WAV</button>
                <IconButton label={`„${item.name}“ aus Eigene entfernen`} onClick={() => onRemove(item)}><Trash2 size={12} /></IconButton>
              </li>;
            })}
          </ul>
        )}
      </section>
    </Modal>
  );
}
