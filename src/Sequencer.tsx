import {
  ChevronLeft,
  ChevronRight,
  Copy,
  CopyPlus,
  Dices,
  Layers3,
  ListPlus,
  LockKeyhole,
  RotateCcw,
  X,
  Trash2,
  UnlockKeyhole,
  History,
} from "lucide-react";
import { IconButton, Select, Modal, NumberInput, PanelHeader } from "./components";
import {
  CHAIN_MAX,
  CHORDS,
  MAX_STEPS,
  STEP_SPANS,
  patternTimeline,
  stepLengthLabel,
  noteName,
  trackTitle,
} from "./model";
import type {
  Condition,
  EditorMode,
  Pattern,
  PianoNote,
  Project,
  Step,
} from "./model";
import { useCallback, useEffect, useRef, useState } from "react";

import PianoRoll from "./PianoRoll";
import { LockControls } from "./ParameterLocks";
import type { TrackPlaybackState } from "./track-playback";

/** One bar in sixty-fourth notes: the width of a step-sequencer page. */
const BAR_UNITS = 64;
/** Pixels of vertical drag on a note trig for its whole velocity range, and
 * the movement after which a drag counts as vertical. */
const VELOCITY_DRAG = 150, VELOCITY_THRESHOLD = 4;

type TrackSwitch = "mute" | "solo";
/** Track indices whose mute or solo is queued with Shift + click. */
type QueuedSwitches = Record<TrackSwitch, number[]>;
const NO_SWITCHES: QueuedSwitches = { mute: [], solo: [] };

type Props = {
  project: Project;
  preview: TrackPlaybackState;
  onPlayTrack: (track: number) => void;
  onPauseTrack: () => void;
  onStopTrack: () => void;
  onMode: (track: number, mode: EditorMode) => void;
  onNotes: (track: number, notes: PianoNote[]) => void;
  onAudition: (track: number, note: number, velocity: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  noteClipboard: PianoNote[];
  onNoteClipboard: (notes: PianoNote[]) => void;
  getPosition: (track: number) => number | null;
  onRestorePiano: (track: number) => void;
  track: number;
  selectTrack: (i: number) => void;
  selectedStep: number;
  setStep: (i: number) => void;
  page: number;
  setPage: (p: number) => void;
  playheads: number[];
  playing: boolean;
  recording: boolean;
  lockMode: boolean;
  setLockMode: (b: boolean) => void;
  fill: boolean;
  setFill: (b: boolean) => void;
  onStep: (track: number, index: number, patch: Partial<Step>) => void;
  onTrack: (track: number, patch: { mute?: boolean; solo?: boolean }) => void;
  onPattern: (track: number, patch: Partial<Pattern>) => void;
  /** `immediate`: switch at once instead of at the end of the playing pattern. */
  onSelectPattern: (index: number, immediate: boolean) => void;
  /** The pattern that follows the playing one, selected while running. */
  cuedPattern: number | null;
  /** The playing entry of the pattern chain, -1 when stopped or without chain. */
  chainPosition: number;
  onChain: (patch: { chain?: number[]; chainEnabled?: boolean }) => void;
  onDuplicatePattern: () => void;
  onCopy: () => void;
  onPaste: (editor: EditorMode) => void;
  onClear: () => void;
  onRandom: () => void;
  hasClipboard: boolean;
};
export default function Sequencer(p: Props) {
  const { project, track, selectedStep, page } = p,
    pattern = project.tracks[track].patterns[project.activePattern],
    step = pattern.steps[selectedStep];
  const [editor, setEditor] = useState<EditorMode>(project.tracks[track].mode);
  useEffect(() => {
    setEditor(project.tracks[track].mode);
  }, [track, project.tracks[track].mode]);
  const modeMatches =
    editor === "step" || project.tracks[track].mode === editor;
  const canEdit = project.tracks[track].mode === editor;
  const visibleTracks =
    editor === "step"
      ? project.tracks
      : project.tracks.filter((t) => t.mode === editor);
  const [editorOpen, setEditorOpen] = useState(false);
  const closeEditor = useCallback(() => setEditorOpen(false), []);
  // Window listeners read the current props through this ref.
  const latest = useRef(p);
  latest.current = p;
  // Shift + click on M or S only queues the switch (a second click takes it
  // back); releasing Shift flips every queued switch at once. A plain click
  // flips at once, together with anything still queued.
  const [queued, setQueued] = useState<QueuedSwitches>(NO_SWITCHES);
  const queuedRef = useRef(queued);
  const flushSwitches = useCallback(() => {
    const switches = queuedRef.current;
    if (switches === NO_SWITCHES) return;
    queuedRef.current = NO_SWITCHES;
    setQueued(NO_SWITCHES);
    const { project: current, onTrack } = latest.current;
    for (const ti of switches.mute) onTrack(ti, { mute: !current.tracks[ti].mute });
    for (const ti of switches.solo) onTrack(ti, { solo: !current.tracks[ti].solo });
  }, []);
  const clickSwitch = (event: React.MouseEvent, ti: number, key: TrackSwitch) => {
    const list = queuedRef.current[key];
    const next = { ...queuedRef.current, [key]: list.includes(ti) ? list.filter((i) => i !== ti) : [...list, ti] };
    queuedRef.current = next;
    setQueued(next);
    if (!event.shiftKey) flushSwitches();
  };
  useEffect(() => {
    const keyup = (event: KeyboardEvent) => {
      if (event.key === "Shift") flushSwitches();
    };
    // Shift may be released in another window.
    window.addEventListener("keyup", keyup);
    window.addEventListener("blur", flushSwitches);
    return () => {
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", flushSwitches);
      flushSwitches();
    };
  }, [flushSwitches]);
  // Press on a step and drag sideways: every step passed in that row takes
  // the new state of the first one. The row is hit by x only, so the pointer
  // may drift up or down; a fast drag still fills the steps in between.
  // Dragging a note trig up or down before leaving it sideways sets its
  // velocity instead (VELOCITY_DRAG pixels for the full range, Shift: fine).
  const paint = useRef<{
    track: number;
    index: number;
    row: HTMLElement;
    start: HTMLElement;
    on: boolean;
    x: number;
    y: number;
    pointer: number;
    active: boolean;
    /** Whether the step is a note trig, whose velocity a vertical drag sets. */
    note: boolean;
    /** The velocity while dragging it, unrounded. */
    velocity?: number;
    done: Set<number>;
    select: () => void;
  } | null>(null);
  // Set after a drag, so the click that may follow does not toggle again.
  const painted = useRef(false);
  /** The step whose velocity is being dragged: it shows the value. */
  const [velocityStep, setVelocityStep] = useState<{ track: number; index: number } | null>(null);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = paint.current;
      if (!drag || event.pointerId !== drag.pointer) return;
      const { project: current, onStep } = latest.current;
      const pat = current.tracks[drag.track].patterns[current.activePattern];
      if (drag.velocity === undefined && !drag.active && drag.note) {
        const box = drag.start.getBoundingClientRect(), dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (drag.start.isConnected && event.clientX >= box.left && event.clientX < box.right &&
            Math.abs(dy) >= VELOCITY_THRESHOLD && Math.abs(dy) > Math.abs(dx) * 1.5) {
          drag.velocity = pat.steps[drag.index].velocity;
          drag.select();
          try { drag.start.setPointerCapture(drag.pointer); } catch { /* The pointer is already gone. */ }
          setVelocityStep({ track: drag.track, index: drag.index });
        }
      }
      if (drag.velocity !== undefined) {
        // Up raises the velocity; the change counts from the press.
        const step = (event.clientY - drag.y) / (event.shiftKey ? VELOCITY_DRAG * 5 : VELOCITY_DRAG);
        drag.y = event.clientY;
        drag.velocity = Math.min(1, Math.max(.01, drag.velocity - step));
        const velocity = Math.round(drag.velocity * 100) / 100;
        if (pat.steps[drag.index].velocity !== velocity) onStep(drag.track, drag.index, { velocity });
        return;
      }
      const x = event.clientX;
      if (!drag.active) {
        const box = drag.start.getBoundingClientRect();
        if (drag.start.isConnected && x >= box.left && x < box.right) return;
        drag.active = true;
        drag.select();
      }
      const low = Math.min(drag.x, x), high = Math.max(drag.x, x);
      drag.x = x;
      for (const button of drag.row.querySelectorAll<HTMLElement>("button[data-step]")) {
        const box = button.getBoundingClientRect();
        if (box.left > high || box.right <= low) continue;
        const index = Number(button.dataset.step);
        if (index >= pat.length || drag.done.has(index)) continue;
        drag.done.add(index);
        if (pat.steps[index].on !== drag.on) onStep(drag.track, index, { on: drag.on });
      }
    };
    const end = (event: Event) => {
      const drag = paint.current;
      if (!drag || (event instanceof PointerEvent && event.pointerId !== drag.pointer)) return;
      paint.current = null;
      if (drag.velocity !== undefined) setVelocityStep(null);
      else if (!drag.active) return;
      painted.current = true;
      setTimeout(() => { painted.current = false; });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      paint.current = null;
    };
  }, []);
  const trackSwitches = (ti: number) => {
    const t = project.tracks[ti];
    return (
      <div className="track-switches">
        {(["mute", "solo"] as const).map((key) => {
          const pending = queued[key].includes(ti);
          const name = key === "mute" ? "Mute" : "Solo";
          return (
            <button
              key={key}
              type="button"
              className={`${t[key] ? (key === "mute" ? "active" : "solo") : ""}${pending ? " pending" : ""}`}
              onMouseDown={(e) => {
                // Shift + click must not extend the text selection.
                if (e.shiftKey) e.preventDefault();
              }}
              onClick={(e) => clickSwitch(e, ti, key)}
              aria-label={`Track ${ti + 1} ${key}`}
              aria-pressed={t[key]}
              title={`${name}${pending ? " · vorgemerkt" : ""} · Shift + Klick: mehrere vormerken, beim Loslassen von Shift alle umschalten`}
            >
              {key === "mute" ? "M" : "S"}
            </button>
          );
        })}
      </div>
    );
  };
  // One shared 1/64-note scale; never normalize each track independently.
  const timelines = project.tracks.map((t) => {
    const pat = t.patterns[project.activePattern];
    return patternTimeline(pat, true);
  });
  // A page is one bar (64 sixty-fourth notes) on the shared time axis, so
  // 1/8, 1/16 and 1/32 tracks show 8, 16 and 32 steps in the same window.
  const shown = visibleTracks.length ? visibleTracks : [project.tracks[track]];
  const lastPage = Math.max(0, ...shown.map((t) => {
    const pat = t.patterns[project.activePattern];
    return Math.ceil((pat.steps.length * BAR_UNITS) / pat.division / BAR_UNITS) - 1;
  }));
  const pageIndex = Math.min(page, lastPage);
  const startUnit = pageIndex * BAR_UNITS,
    endUnit = startUnit + BAR_UNITS;
  /** Step indices [first, end) of a pattern inside the visible bar. */
  const stepWindow = (pat: Pattern) => [pageIndex * pat.division, (pageIndex + 1) * pat.division] as const;
  const selectedWindow = stepWindow(pattern);
  const timelineStyle = {
    gridTemplateColumns: `repeat(${endUnit - startUnit}, minmax(0, 1fr))`,
  };
  const editableSteps = timelines[track];
  const selection = editableSteps.findIndex((s) => s.index === selectedStep);
  const change = (patch: Partial<Step>) => p.onStep(track, selectedStep, patch);
  const lockEditor = (
    <div className="lock-editor">
      <LockControls
        locks={step.locks}
        patch={project.tracks[track].patch}
        onSet={(key, value) => {
          const locks = { ...step.locks };
          if (value === null) delete locks[key];
          else locks[key] = value;
          change({ locks, ...(value !== null ? { on: true } : {}) });
        }}
      />
    </div>
  );
  const stepEditor = (
    <div className="step-editor">
      <div className="step-editor-label">
        <span className="eyebrow">TRIG EDITOR</span>
        <strong>Step {String(selectedStep + 1).padStart(2, "0")}</strong>
      </div>
      <label>
        NOTE
        <Select
          label="Step note"
          value={step.note}
          onChange={(v) => change({ note: +v })}
        >
          {Array.from({ length: 128 }, (_, note) => note).map((note) => (
            <option key={note} value={note}>
              {noteName(note)}
            </option>
          ))}
        </Select>
      </label>
      <label>
        LENGTH
        <Select
          label="Step length"
          value={step.span}
          onChange={(v) => change({ span: +v })}
        >
          {STEP_SPANS.map((span) => (
            <option key={span} value={span}>
              {stepLengthLabel(span, pattern.division)}
            </option>
          ))}
        </Select>
      </label>
      <label>
        VELOCITY
        <input
          aria-label="Step velocity"
          type="range"
          min=".01"
          max="1"
          step=".01"
          value={step.velocity}
          onChange={(e) => change({ velocity: +e.target.value })}
        />
        <output>{Math.round(step.velocity * 100)}%</output>
      </label>
      <label>
        GATE
        <input
          aria-label="Step gate"
          type="range"
          min=".05"
          max="4"
          step=".05"
          value={step.gate}
          onChange={(e) => change({ gate: +e.target.value })}
        />
        <output>{Math.round(step.gate * 100)}%</output>
      </label>
      <label>
        CHANCE
        <input
          aria-label="Step probability"
          type="range"
          min="0"
          max="1"
          step=".01"
          value={step.probability}
          onChange={(e) => change({ probability: +e.target.value })}
        />
        <output>{Math.round(step.probability * 100)}%</output>
      </label>
      <label>
        MICRO
        <input
          aria-label="Step microtiming"
          type="range"
          min="-.45"
          max=".45"
          step=".01"
          value={step.micro}
          onChange={(e) => change({ micro: +e.target.value })}
        />
        <output>
          {step.micro > 0 ? "+" : ""}
          {Math.round(step.micro * 100)}%
        </output>
      </label>
      <label>
        RETRIG
        <Select
          label="Step retrig"
          value={step.retrig}
          onChange={(v) => change({ retrig: +v })}
        >
          {[1, 2, 3, 4, 6, 8].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </Select>
      </label>
      <label>
        CONDITION
        <Select
          label="Step condition"
          value={step.condition}
          onChange={(v) => change({ condition: v as Condition })}
        >
          {[
            ["always", "Always"],
            ["1:2", "1 : 2"],
            ["2:2", "2 : 2"],
            ["1:4", "1 : 4"],
            ["fill", "Fill"],
            ["!fill", "Not fill"],
          ].map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </Select>
      </label>
      <label>
        CHORD
        <Select
          label="Step chord"
          value={step.chord}
          onChange={(v) => change({ chord: v as Step["chord"] })}
        >
          {Object.keys(CHORDS).map((chord) => (
            <option key={chord} value={chord}>
              {chord === "single"
                ? "Single"
                : chord[0].toUpperCase() + chord.slice(1)}
            </option>
          ))}
        </Select>
      </label>
      <div className="step-trig-kind" role="group" aria-label="Trig-Art">
        TRIG
        <span>
          <button
            type="button"
            className={`small-button ${step.trigless ? "on" : ""}`}
            aria-pressed={step.trigless}
            title="Lock-Trig: spielt keine Note. Die Parameter-Locks des Steps wirken an seiner Position bis zum nächsten Step auf Track-FX und auf noch klingende Stimmen."
            onClick={() => change(step.trigless ? { trigless: false, slide: false } : { trigless: true, on: true })}
          >
            LOCK
          </button>
          <button
            type="button"
            className={`small-button ${step.slide ? "on" : ""}`}
            aria-pressed={step.slide}
            disabled={!step.trigless}
            title="Slide (nur Lock-Trigs): Die gelockten Werte gleiten über die Länge des Steps vom vorherigen Wert zum Ziel."
            onClick={() => change({ slide: !step.slide })}
          >
            SLIDE
          </button>
        </span>
      </div>
      <button
        className={`lock-mode ${p.lockMode ? "active" : ""}`}
        onClick={() => p.setLockMode(!p.lockMode)}
        title="Aktiv: Instrument-Regler schreiben Parameter-Locks auf den ausgewählten Step"
      >
        {p.lockMode ? <LockKeyhole size={14} /> : <UnlockKeyhole size={14} />}
        <span>P-LOCK</span>
        <i />
      </button>
    </div>
  );
  return (
    <section className="sequencer studio-panel" id="workspace-panel-sequencer"
      role="tabpanel" aria-labelledby="workspace-tab-sequencer">
      <PanelHeader
        context={
          <>
            <div className="panel-tabs" role="tablist" aria-label="Sequencer-Editor">
              {(["step", "piano"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={editor === mode}
                  onClick={() => {
                    setEditor(mode);
                    p.setLockMode(false);
                  }}
                >
                  {mode === "step" ? "Step-Sequencer" : "Piano Roll"}
                  <small>
                    {project.tracks.filter((t) => t.mode === mode).length}
                    <span className="sr-only"> Tracks</span>
                  </small>
                </button>
              ))}
            </div>
            <span className="tag">PATTERN A0{project.activePattern + 1}</span>
            {p.recording && (
              <span className="record-tag">
                <i /> LIVE REC
              </span>
            )}
          </>
        }
        actions={
          <div className="sequencer-actions">
            <label>
              Track {String(track + 1).padStart(2, "0")} · Track Mode
              <Select
                label={`Track-Modus für Track ${track + 1}`}
                value={project.tracks[track].mode}
                onChange={(v) => p.onMode(track, v as EditorMode)}
              >
                <option value="step">Step-Sequencer</option>
                <option value="piano">Piano Roll</option>
              </Select>
            </label>
            {project.tracks[track].patterns.some((pat) => pat.pianoBackup) && (
              <button
                type="button"
                className="small-button restore-piano"
                title="Original-Piano-Roll wiederherstellen: holt die Noten zurück, die beim Wechsel in den Step-Sequencer gesichert wurden"
                onClick={() => p.onRestorePiano(track)}
              >
                <History size={12} /> Piano Roll
              </button>
            )}
            <button
              className={`small-button fill-button ${p.fill ? "on" : ""}`}
              onClick={() => p.setFill(!p.fill)}
              aria-pressed={p.fill}
              title={
                p.fill
                  ? "Fill aktiv: fill spielt, !fill pausiert"
                  : "Fill aktivieren: fill spielt, !fill pausiert"
              }
            >
              {p.fill ? "FILL ON" : "FILL"}
            </button>
            <IconButton label="Pattern kopieren" onClick={p.onCopy}>
              <Copy size={14} />
            </IconButton>
            <IconButton
              label="Pattern einfügen"
              disabled={!p.hasClipboard || !canEdit}
              onClick={() => p.onPaste(editor)}
            >
              <Layers3 size={14} />
            </IconButton>
            <IconButton
              label="Pattern generieren"
              disabled={!canEdit}
              onClick={p.onRandom}
            >
              <Dices size={16} />
            </IconButton>
            <IconButton
              label="Pattern leeren"
              disabled={!canEdit}
              onClick={p.onClear}
            >
              <Trash2 size={14} />
            </IconButton>
          </div>
        }
      />
      {modeMatches && (
        <>
          <div className="pattern-toolbar">
            <div className="pattern-bank" aria-label="Pattern-Speicher">
              {Array.from({ length: 8 }, (_, i) => (
                <button
                  key={i}
                  className={`${project.activePattern === i ? "selected" : ""} ${p.cuedPattern === i ? "cued" : ""}`}
                  title={p.playing
                    ? `A0${i + 1} nach dem laufenden Pattern spielen. Shift + Klick wechselt sofort.`
                    : `Pattern A0${i + 1} wählen`}
                  onClick={(e) => p.onSelectPattern(i, e.shiftKey)}
                >
                  A0{i + 1}
                </button>
              ))}
              <IconButton
                label="Pattern aller Tracks duplizieren und den nächsten Slot überschreiben"
                onClick={p.onDuplicatePattern}
              >
                <CopyPlus size={14} />
              </IconButton>
              <div className="pattern-chain" role="group" aria-label="Pattern-Kette">
                <button
                  type="button"
                  className={project.chainEnabled ? "selected" : ""}
                  aria-pressed={project.chainEnabled}
                  title="Pattern-Kette: Play spielt die Patterns der Kette nacheinander und wiederholt sie; gewechselt wird jeweils am Ende eines Patterns."
                  onClick={() => p.onChain({ chainEnabled: !project.chainEnabled })}
                >
                  CHAIN
                </button>
                {project.chain.length > 0 && (
                  <ol>
                    {project.chain.map((entry, i) => (
                      <li key={i}>
                        <button
                          type="button"
                          className={i === p.chainPosition && entry === project.activePattern ? "playing" : ""}
                          title={`Position ${i + 1}: A0${entry + 1}. Klicken entfernt den Eintrag.`}
                          aria-label={`Position ${i + 1}, A0${entry + 1} entfernen`}
                          onClick={() => p.onChain({ chain: project.chain.filter((_, j) => j !== i) })}
                        >
                          {entry + 1}
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
                <IconButton
                  label={`A0${(p.cuedPattern ?? project.activePattern) + 1} an die Kette anhängen`}
                  disabled={project.chain.length >= CHAIN_MAX}
                  onClick={() => p.onChain({ chain: [...project.chain, p.cuedPattern ?? project.activePattern] })}
                >
                  <ListPlus size={14} />
                </IconButton>
                {project.chain.length > 0 && (
                  <IconButton label="Kette leeren" onClick={() => p.onChain({ chain: [] })}>
                    <X size={14} />
                  </IconButton>
                )}
              </div>
            </div>
            {editor === "piano" && (
              <div
                className="piano-track-item"
                style={
                  {
                    "--track-color": project.tracks[track].color,
                  } as React.CSSProperties
                }
              >
                <Select
                  label="Piano-Roll-Track"
                  value={track}
                  onChange={(v) => p.selectTrack(+v)}
                >
                  {visibleTracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {String(t.id + 1).padStart(2, "0")} · {trackTitle(t)}
                    </option>
                  ))}
                </Select>
                {trackSwitches(track)}
              </div>
            )}
            <fieldset className="pattern-settings" disabled={!canEdit}>
              <Select
                label="Track Swing"
                value={pattern.swingMode}
                onChange={(v) =>
                  p.onPattern(track, { swingMode: v as Pattern["swingMode"] })
                }
              >
                <option value="global">Swing · GLOBAL</option>
                <option value="custom">Swing · CUSTOM</option>
                <option value="off">Swing · OFF</option>
              </Select>
              {pattern.swingMode === "custom" && (
                <>
                  <label className="track-swing-amount">
                    SWING
                    <input
                      aria-label="Track Swing-Wert"
                      type="range"
                      min="0"
                      max="1"
                      step=".01"
                      value={pattern.swing}
                      onChange={(e) =>
                        p.onPattern(track, { swing: +e.target.value })
                      }
                    />
                    <output>{Math.round(pattern.swing * 100)}%</output>
                  </label>
                  <Select
                    label="Track Swing-Auflösung"
                    value={pattern.swingResolution}
                    onChange={(v) =>
                      p.onPattern(track, { swingResolution: +v as 8 | 16 })
                    }
                  >
                    <option value="8">1/8</option>
                    <option value="16">1/16</option>
                  </Select>
                </>
              )}
              <label>
                LENGTH
                <NumberInput
                  aria-label="Pattern length"
                  min={1}
                  max={MAX_STEPS}
                  value={pattern.length}
                  onChange={(length) => p.onPattern(track, { length })}
                />
              </label>
              <Select
                label="Step-Auflösung"
                value={pattern.division}
                onChange={(v) => p.onPattern(track, { division: +v })}
              >
                <option value="8">1/8</option>
                <option value="16">1/16</option>
                <option value="32">1/32</option>
              </Select>
              <Select
                label="Abspielrichtung"
                value={pattern.direction}
                onChange={(v) =>
                  p.onPattern(track, { direction: v as Pattern["direction"] })
                }
              >
                <option value="forward">→ Forward</option>
                <option value="reverse">← Reverse</option>
                <option value="pingpong">↔ Ping-pong</option>
                <option value="random">⤨ Random</option>
              </Select>
              <IconButton
                label="Auflösung und Richtung zurücksetzen"
                onClick={() =>
                  p.onPattern(track, { direction: "forward", division: 16 })
                }
              >
                <RotateCcw size={13} />
              </IconButton>
            </fieldset>
            {editor === "step" && (
              <div className="step-pages">
                <IconButton
                  label="Vorherige Step-Seite"
                  onClick={() => p.setPage(Math.max(0, pageIndex - 1))}
                  disabled={pageIndex === 0}
                >
                  <ChevronLeft size={12} />
                </IconButton>
                <span title={`Takt ${pageIndex + 1} · Steps des gewählten Tracks`}>
                  {selectedWindow[0] + 1}–{Math.min(pattern.steps.length, selectedWindow[1])}
                </span>
                <IconButton
                  label="Nächste Step-Seite"
                  onClick={() => p.setPage(Math.min(lastPage, pageIndex + 1))}
                  disabled={pageIndex >= lastPage}
                >
                  <ChevronRight size={12} />
                </IconButton>
              </div>
            )}
          </div>
          {editor === "piano" && (
            <>
              <PianoRoll
                key={`${track}:${project.activePattern}`}
                pattern={pattern}
                patch={project.tracks[track].patch}
                color={project.tracks[track].color}
                playing={
                  p.playing &&
                  (p.preview.state !== "playing" || p.preview.track === track)
                }
                playhead={p.playheads[track]}
                playbackState={
                  p.preview.track === track ? p.preview.state : "stopped"
                }
                onPlay={() => p.onPlayTrack(track)}
                onPause={p.onPauseTrack}
                onStop={p.onStopTrack}
                onPlayback={(pianoPlayback) =>
                  p.onPattern(track, { pianoPlayback })
                }
                onScale={(scale) => p.onPattern(track, { scale })}
                onChange={(notes) => p.onNotes(track, notes)}
                onAudition={(note, velocity) =>
                  p.onAudition(track, note, velocity)
                }
                onUndo={p.onUndo}
                onRedo={p.onRedo}
                clipboard={p.noteClipboard}
                onClipboard={p.onNoteClipboard}
                getPosition={() => p.getPosition(track)}
              />
            </>
          )}
          {editor === "step" && (
            <>
              <div className="sequence-grid">
                <div className="step-numbers">
                  <span>TRACK / TRIG</span>
                  <div
                    className="timeline-heading"
                    style={timelineStyle}
                    aria-label="Gemeinsames Zeitraster in Sechzehntelnoten"
                  >
                    {Array.from(
                      { length: Math.ceil(endUnit / 4) },
                      (_, i) => i * 4,
                    )
                      .filter((unit) => unit >= startUnit && unit < endUnit)
                      .map((unit) => (
                        <span
                          key={unit}
                          style={{
                            gridColumn: `${unit - startUnit + 1} / span ${Math.min(4, endUnit - unit)}`,
                          }}
                        >
                          {unit / 4 + 1}
                        </span>
                      ))}
                  </div>
                  <span />
                </div>
                {project.tracks.map((t, ti) => {
                  const pat = t.patterns[project.activePattern];
                  const [first, until] = stepWindow(pat);
                  const low = Math.min(60, ...pat.notes.map((n) => n.note));
                  const high = Math.max(72, ...pat.notes.map((n) => n.note));
                  return (
                    <div
                      className={`sequence-track ${ti === track ? "selected" : ""} ${t.mute ? "muted-track" : ""}`}
                      key={t.id}
                      style={{ "--step-color": t.color } as React.CSSProperties}
                    >
                      <button
                        className="sequence-track-label"
                        disabled={t.mode === "piano"}
                        title={
                          t.mode === "piano"
                            ? "Piano Roll · schreibgeschützte Übersicht"
                            : undefined
                        }
                        onClick={() => p.selectTrack(ti)}
                      >
                        <i />
                        <span>{String(ti + 1).padStart(2, "0")}</span>
                        <b>{trackTitle(t)}</b>
                      </button>
                      {t.mode === "piano" ? (
                        <div
                          className="piano-step-preview"
                          role="img"
                          aria-label={`${trackTitle(t)}: Piano-Roll-Noten, schreibgeschützt`}
                        >
                          <span>PIANO ROLL</span>
                          {pat.notes
                            .filter(
                              (n) =>
                                n.start < until &&
                                n.start + n.duration > first,
                            )
                            .map((n) => {
                              const start =
                                (Math.max(first, n.start) * 64) / pat.division;
                              const end =
                                (Math.min(until, n.start + n.duration) *
                                  64) /
                                pat.division;
                              return (
                                <i
                                  key={n.id}
                                  title={`${noteName(n.note)} · ${n.duration.toFixed(2)} Steps`}
                                  className={
                                    n.start >= pat.length ? "outside" : ""
                                  }
                                  style={{
                                    left: `${((start - startUnit) / (endUnit - startUnit)) * 100}%`,
                                    width: `${((end - start) / (endUnit - startUnit)) * 100}%`,
                                    top: `${18 + ((high - n.note) / Math.max(12, high - low)) * 62}%`,
                                    opacity: 0.4 + n.velocity * 0.6,
                                  }}
                                />
                              );
                            })}
                          {p.playing &&
                            p.playheads[ti] >= first &&
                            p.playheads[ti] < until && (
                              <b
                                style={{
                                  left: `${(((p.playheads[ti] * 64) / pat.division - startUnit) / (endUnit - startUnit)) * 100}%`,
                                }}
                              />
                            )}
                        </div>
                      ) : (
                        <div className="steps" style={timelineStyle}>
                          {timelines[ti]
                            .filter(
                              (entry) =>
                                entry.index < until &&
                                entry.index + entry.span > first,
                            )
                            .map((entry) => {
                              const { index, span, slots } = entry,
                                start =
                                  (Math.max(index, first) * 64) / pat.division,
                                end =
                                  (Math.min(index + span, until) * 64) /
                                  pat.division,
                                continuation = index < first,
                                s = pat.steps[index],
                                hasLock = Object.keys(s.locks).length > 0;
                              const selectStep = () => {
                                if (ti !== track) p.selectTrack(ti);
                                p.setStep(index);
                              };
                              const duration = stepLengthLabel(span, pat.division);
                              const note = s.on && !s.trigless && index < pat.length;
                              const dragging = velocityStep?.track === ti && velocityStep.index === index;
                              const instructions = `Klick: Trig umschalten · Klicken und seitlich ziehen: mehrere Trigs setzen oder löschen${note ? " · Klicken und nach oben/unten ziehen: Velocity (Shift: fein)" : ""} · Strg + Klick: auswählen · Shift/Rechtsklick: Note & P-Locks`;
                              return (
                                <button
                                  key={index}
                                  style={{
                                    gridColumn: `${start - startUnit + 1} / span ${end - start}`,
                                  }}
                                  className={`step ${s.on ? "enabled" : ""} ${s.on && s.trigless ? "trigless" : ""} ${index === selectedStep && ti === track ? "inspected" : ""} ${p.playing && p.playheads[ti] === index ? "playhead" : ""} ${index >= pat.length ? "outside" : ""} ${index % 4 === 0 ? "beat-start" : ""} ${dragging ? "velocity-drag" : ""}`}
                                  aria-label={`Track ${ti + 1} Step ${index + 1} ${s.on ? s.trigless ? "Lock-Trig" : "on" : "off"}${slots > 1 ? ` · Positionen ${index + 1}–${index + slots}` : ""}${continuation ? " · Fortsetzung" : ""}`}
                                  aria-pressed={s.on}
                                  title={s.on && s.trigless ? `Lock-Trig${s.slide ? " · Slide" : ""} · ${duration}${hasLock ? " · Parameter locks" : " · noch ohne Locks"}
${instructions}` : s.on ? `${noteName(s.note)} · ${duration} · ${Math.round(s.velocity * 100)}%${hasLock ? " · Parameter locks" : ""}${span < s.span ? " · am Pattern-Ende gekürzt" : ""}\n${instructions}` : instructions}
                                  data-step={index}
                                  onPointerDown={(e) => {
                                    painted.current = false;
                                    if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || index >= pat.length) return;
                                    paint.current = {
                                      track: ti,
                                      index,
                                      row: e.currentTarget.parentElement as HTMLElement,
                                      start: e.currentTarget,
                                      on: !s.on,
                                      x: e.clientX,
                                      y: e.clientY,
                                      pointer: e.pointerId,
                                      active: false,
                                      note,
                                      done: new Set(),
                                      select: selectStep,
                                    };
                                  }}
                                  onClick={(e) => {
                                    if (painted.current) {
                                      painted.current = false;
                                      return;
                                    }
                                    selectStep();
                                    if (e.ctrlKey) return;
                                    if (e.shiftKey) setEditorOpen(true);
                                    else if (index < pat.length) p.onStep(ti, index, { on: !s.on });
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    selectStep();
                                    setEditorOpen(true);
                                  }}
                                >
                                  {s.on && s.trigless && <>
                                    <span className="step-note">{s.slide ? "SLIDE" : "LOCK"}</span>
                                    <span className="step-duration">{duration}</span>
                                    {hasLock && <i className="step-lock" />}
                                    {s.probability < 1 && <small>{Math.round(s.probability * 100)}</small>}
                                  </>}
                                  {s.on && !s.trigless && <>
                                    <span className="step-note">{continuation ? "↤ " : ""}{noteName(s.note)}</span>
                                    <span className="step-duration">{dragging ? `${Math.round(s.velocity * 100)}%` : duration}</span>
                                    {hasLock && <i className="step-lock" />}
                                    {s.probability < 1 && <small>{Math.round(s.probability * 100)}</small>}
                                    {s.retrig > 1 && <em>{"ı".repeat(s.retrig)}</em>}
                                    <b style={{ height: `${s.velocity * 100}%` }} />
                                  </>}
                                </button>
                              );
                            })}
                        </div>
                      )}
                      {trackSwitches(ti)}
                    </div>
                  );
                })}
              </div>
              {canEdit &&
                (editorOpen ? (
                  <Modal
                    title={`Track ${track + 1} · Step ${String(selectedStep + 1).padStart(2, "0")}`}
                    subtitle="Note, Trig-Eigenschaften und Parameter-Locks bearbeiten"
                    wide
                    onClose={closeEditor}
                  >
                    <div className="step-dialog-switch">
                      <button
                        className={`small-button ${step.on ? "on" : ""}`}
                        onClick={() => change({ on: !step.on })}
                      >
                        {step.on ? "TRIG ON" : "TRIG OFF"}
                      </button>
                      <button
                        className="small-button"
                        onClick={() =>
                          p.setStep(
                            editableSteps[Math.max(0, selection - 1)].index,
                          )
                        }
                      >
                        ← Step
                      </button>
                      <button
                        className="small-button"
                        onClick={() =>
                          p.setStep(
                            editableSteps[
                              Math.min(editableSteps.length - 1, selection + 1)
                            ].index,
                          )
                        }
                      >
                        Step →
                      </button>
                    </div>
                    {stepEditor}
                    {lockEditor}
                  </Modal>
                ) : (
                  <>
                    {stepEditor}
                    {(p.lockMode || Object.keys(step.locks).length > 0) &&
                      lockEditor}
                  </>
                ))}
            </>
          )}
        </>
      )}
      {!modeMatches && (
        <div className="sequencer-empty">
          <strong>Track {track + 1} · {trackTitle(project.tracks[track])} verwendet den Step-Sequencer.</strong>
          <p>{visibleTracks.length
            ? "Wähle einen Piano-Roll-Track oder ändere oben den Track Mode."
            : "Stelle oben den Track Mode auf Piano Roll, um seine Patterns zu übernehmen."}</p>
          {visibleTracks.length > 0 && (
            <Select label="Piano-Roll-Track auswählen" value="" onChange={(value) => p.selectTrack(+value)}>
              <option value="" disabled>Piano-Roll-Track auswählen</option>
              {visibleTracks.map((t) => <option key={t.id} value={t.id}>
                {String(t.id + 1).padStart(2, "0")} · {trackTitle(t)}
              </option>)}
            </Select>
          )}
        </div>
      )}
    </section>
  );
}
