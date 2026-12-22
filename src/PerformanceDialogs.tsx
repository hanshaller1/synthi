import { useMemo } from "react";
import type { CSSProperties } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { IconButton, Modal, Select, SettingsSegments, Slider, percent } from "./components";
import { modulationTargetCategories } from "./machine-modulation-targets";
import type { TargetCatalog, TargetCategory } from "./machine-modulation-targets";
import { PARAM_LABELS, PATTERN_COUNT, patternLabel, trackTitle } from "./model";
import type { ModTarget, Param, Project, Track } from "./model";
import { PARAMETER_REGISTRY } from "./parameters";
import { integral } from "./ParameterLocks";
import { MACRO_TARGETS_MAX, PERFORMANCE_NAME_MAX, SCENE_BARS } from "./performance-model";
import type { JamMacro, JamScene, MacroParam, MacroTarget } from "./performance-model";
import { freeTracks } from "./performance";
import { TargetPicker } from "./target-picker";

const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(Math.round(value * 100))} %`;
const paramName = (param: MacroParam) => param === "fader" ? "Fader" : PARAM_LABELS[param] ?? PARAMETER_REGISTRY[param]?.label ?? param;
const trackNumber = (track: number | "all") => track === "all" ? "Alle" : `T${String(track + 1).padStart(2, "0")}`;
/** One line per target, for the macro's page and its tooltip. */
export const macroSummary = ({ targets }: JamMacro, tracks: Track[]) => targets.filter(({ track }) => track === "all" || !!tracks[track])
  .map(({ track, param, amount }) => `${track === "all" ? "" : `${trackNumber(track)} `}${paramName(param)} ${signed(amount)}`);

/** What a macro can move: everything continuous of a sound, by the same areas
 * as the modulation matrix, and the track's fader. For all tracks at once:
 * what each of their sounds has. */
function macroCatalog(tracks: Track[]): TargetCatalog {
  const catalogs = tracks.map(({ patch }) => modulationTargetCategories(patch, true));
  const [first] = catalogs;
  const continuous = (id: ModTarget) => {
    const meta = PARAMETER_REGISTRY[id as Param];
    return !!meta && !meta.options && !integral.has(id as Param) && catalogs.every(({ byTarget }) => byTarget.has(id));
  };
  const categories: TargetCategory[] = [
    // Not a parameter of the sound, so not in the matrix: the track's level in the rack.
    { label: "Mixer", short: "Mixer", sections: [{ targets: [{ id: "fader" as ModTarget, label: "Fader", trigger: false }] }] },
    ...(first?.categories ?? []).map((category) => ({ ...category, sections: category.sections
      .map((section) => ({ ...section, targets: section.targets.filter(({ id }) => continuous(id)) }))
      .filter(({ targets }) => targets.length > 0) })).filter(({ sections }) => sections.length > 0),
  ];
  const byTarget = new Map<ModTarget, TargetCategory>();
  for (const category of categories) for (const { targets } of category.sections) for (const { id } of targets) byTarget.set(id, category);
  return { categories, byTarget, fxAliases: new Map() };
}

function MacroRow({ target, project, onChange, onRemove }: {
  target: MacroTarget; project: Project; onChange: (target: MacroTarget) => void; onRemove: () => void;
}) {
  const { tracks } = project;
  const catalog = useMemo(() => {
    const free = freeTracks(tracks);
    return macroCatalog(target.track === "all" ? tracks.filter((_, i) => !free[i]) : [tracks[target.track]]);
  }, [tracks, target.track]);
  return <div className="jam-target">
    <Select label="Track" value={target.track} onChange={(value) => onChange({ ...target, track: value === "all" ? "all" : +value })}>
      <option value="all">Alle Tracks</option>
      {tracks.map((track, i) => <option key={track.id} value={i}>{trackNumber(i)} · {trackTitle(track)}</option>)}
    </Select>
    <TargetPicker catalog={catalog} value={target.param as ModTarget} categoryLabel="Bereich" targetLabel="Parameter"
      onChange={(param) => onChange({ ...target, param: param as MacroParam })} />
    <Slider modulation={false} aria-label="Stärke" min={-1} max={1} step={.01} value={target.amount} defaultValue={0} format={signed}
      onChange={(amount) => onChange({ ...target, amount: Math.abs(amount) < .015 ? 0 : amount })} />
    <output>{signed(target.amount)}</output>
    <IconButton label="Ziel entfernen" onClick={onRemove}><X size={13} /></IconButton>
  </div>;
}

export function MacroDialog({ project, macro, index, onChange, onClose }: {
  project: Project; macro: JamMacro; index: number; onChange: (macro: JamMacro) => void; onClose: () => void;
}) {
  const setTarget = (i: number, target: MacroTarget | null) =>
    onChange({ ...macro, targets: macro.targets.flatMap((old, j) => j !== i ? [old] : target ? [target] : []) });
  return <Modal title={`Makro ${index + 1}`} subtitle="Bewegt Parameter, solange es aufgedreht ist. Das Preset bleibt unverändert." onClose={onClose} wide>
    <div className="settings-text">
      <label className="toggle-row">
        <span><strong>Name</strong><small>Steht unter dem Regler</small></span>
        <input className="text-input" value={macro.name} maxLength={PERFORMANCE_NAME_MAX} spellCheck={false} aria-label="Name des Makros"
          onChange={(event) => onChange({ ...macro, name: event.target.value })} />
      </label>
      <div className="toggle-row jam-row">
        <span><strong>Ziele</strong><small>Stärke: so weit bewegt das ganz aufgedrehte Makro den Regler, von seiner Stellung im Sound oder vom P-Lock des Steps aus.</small></span>
        <div className="jam-targets">
          {macro.targets.map((target, i) => <MacroRow key={i} target={target} project={project} onChange={(next) => setTarget(i, next)} onRemove={() => setTarget(i, null)} />)}
          <button type="button" className="small-button" disabled={macro.targets.length >= MACRO_TARGETS_MAX}
            onClick={() => onChange({ ...macro, targets: [...macro.targets, { track: "all", param: "cutoff", amount: .5 }] })}><Plus size={12} aria-hidden="true" /> Ziel</button>
        </div>
      </div>
    </div>
  </Modal>;
}

export function SceneDialog({ project, scene, macros, index, onChange, onCapture, onClose }: {
  project: Project; scene: JamScene; macros: JamMacro[]; index: number;
  onChange: (scene: JamScene | null) => void; onCapture: () => void; onClose: () => void;
}) {
  const free = freeTracks(project.tracks);
  return <Modal title={`Szene ${index + 1}`} subtitle="Stellt Mutes und Makros mit einem Druck." onClose={onClose} wide>
    <div className="settings-text">
      <label className="toggle-row">
        <span><strong>Name</strong><small>Steht auf dem Pad</small></span>
        <input className="text-input" value={scene.name} maxLength={PERFORMANCE_NAME_MAX} spellCheck={false} aria-label="Name der Szene"
          onChange={(event) => onChange({ ...scene, name: event.target.value })} />
      </label>
      <div className="toggle-row">
        <span><strong>Pattern</strong><small>Wechselt zusammen mit der Szene</small></span>
        <Select label="Pattern der Szene" value={scene.pattern ?? "keep"} onChange={(value) => onChange({ ...scene, pattern: value === "keep" ? null : +value })}>
          <option value="keep">bleibt</option>
          {Array.from({ length: PATTERN_COUNT }, (_, i) => <option key={i} value={i}>{patternLabel(i)}</option>)}
        </Select>
      </div>
      <div className="toggle-row latency-row">
        <span><strong>Makro-Fahrt</strong><small>So viele Takte brauchen die Makros bis zu ihrem Wert</small></span>
        <SettingsSegments label="Makro-Fahrt in Takten" value={scene.bars} options={SCENE_BARS.map((bars) => ({ id: bars as number, label: bars ? `${bars} ${bars === 1 ? "Takt" : "Takte"}` : "Sofort" }))}
          onChange={(bars) => onChange({ ...scene, bars })} />
      </div>
      <div className="toggle-row jam-row">
        <span><strong>Tracks</strong><small>Klicken wechselt zwischen an, stumm und bleibt (die Szene lässt den Track, wie er ist)</small></span>
        <div className="relation-targets jam-scene-tracks">
          {project.tracks.map((track, i) => {
            const mute = scene.mutes[i] ?? null, text = mute === null ? "BLEIBT" : mute ? "STUMM" : "AN";
            return <button key={track.id} type="button" className={`relation-track ${free[i] ? "is-free" : ""}`} aria-pressed={mute === false} aria-label={`Track ${i + 1} · ${trackTitle(track)}: ${text}`}
              style={{ "--track-color": track.color } as CSSProperties}
              onClick={() => onChange({ ...scene, mutes: scene.mutes.map((old, j) => j !== i ? old : mute === null ? false : mute ? null : true) })}>
              <b>{String(i + 1).padStart(2, "0")}</b><span>{trackTitle(track)}</span><small>{text}</small>
            </button>;
          })}
        </div>
      </div>
      <div className="toggle-row jam-row">
        <span><strong>Makros</strong><small>Ohne Wert bleibt das Makro, wo es gerade steht</small></span>
        <div className="jam-targets">
          {macros.map((macro, i) => {
            const value = scene.macros[i];
            const set = (next: number | null) => onChange({ ...scene, macros: scene.macros.map((old, j) => j === i ? next : old) });
            return <div className="jam-target jam-scene-macro" key={i}>
              <span>{macro.name}</span>
              <Slider modulation={false} aria-label={macro.name} value={value ?? 0} defaultValue={0} disabled={value === null} onChange={set} />
              <output>{value === null ? "–" : percent(value)}</output>
              <button type="button" className={`small-button ${value === null ? "on" : ""}`} aria-pressed={value === null} onClick={() => set(value === null ? 0 : null)}>bleibt</button>
            </div>;
          })}
        </div>
      </div>
    </div>
    <div className="jam-dialog-actions">
      <button type="button" className="small-button" title="Übernimmt Mutes und Makros, wie sie jetzt zu hören sind" onClick={onCapture}>Aktuellen Stand übernehmen</button>
      <button type="button" className="small-button" onClick={() => { onChange(null); onClose(); }}><Trash2 size={12} aria-hidden="true" /> Szene löschen</button>
    </div>
  </Modal>;
}
