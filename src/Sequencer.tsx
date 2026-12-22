import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Dices,
  FoldVertical,
  Layers3,
  ListPlus,
  LockKeyhole,
  Minus,
  Plus,
  RotateCcw,
  X,
  Trash2,
  UnlockKeyhole,
  History,
} from "lucide-react";
import { IconButton, Select, Modal, NumberInput, PanelHeader, SettingsSegments } from "./components";
import { RetrigEditor, retrigRateLabel } from "./RetrigEditor";
import { patternTiming, stepHits } from "./sequence";
import { lengthChoice } from "./engine-config";
import { LengthField } from "./LengthField";
import { PATTERN_LENGTH_HELP } from "./help-content";
import {
  CHAIN_MAX,
  PATTERN_COUNT,
  MAX_STEPS,
  MASTER_LENGTH_MAX,
  STEP_DIVISIONS,
  noteValueLabel,
  patternLabel,
  makeStep,
  playedPattern,
  stepEditable,
  stepNotes,
  clamp,
  clone,
  microFromTicks,
  microLimit,
  microTicks,
  microLabel,
  patternTimeline,
  stepLengthLabel,
  noteName,
  trackTitle,
  endlessLength,
} from "./model";
import type {
  Euclid,
  EditorMode,
  Param,
  Pattern,
  PatternLengthEdit,
  PatternSettings,
  PatternStep,
  PianoNote,
  Project,
  Step,
} from "./model";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { playheads } from "./playheads";

import PianoRoll from "./PianoRoll";
import type { PianoEntryControls } from "./PianoRoll";
import type { PickedFile } from "./midi-packs";
import { ConditionSelect } from "./ConditionSelect";
import { StepNotes } from "./StepNotes";
import { EuclidPanel } from "./EuclidPanel";
import { chordName } from "./chords";
import { slicePerKey } from "./piano-tools";
import { LockControls } from "./ParameterLocks";
import type { TrackPlaybackState } from "./track-playback";

/** One bar in sixty-fourth notes: the width of a step-sequencer page. */
const BAR_UNITS = 64;
/** Pixels of vertical drag on a note trig for its whole velocity range, and
 * the movement after which a drag counts as vertical. */
const VELOCITY_DRAG = 150, VELOCITY_THRESHOLD = 4;
/** Bars per page at the widest horizontal zoom. */
export const MAX_STEP_ZOOM = 4;
/** The fold view: the selected track in FOLD_ROWS rows of FOLD_STEPS steps,
 * FOLD_UNITS grid columns per step so half-step lengths keep their place. */
const FOLD_STEPS = 16, FOLD_ROWS = MAX_STEPS / FOLD_STEPS, FOLD_UNITS = 2;
/** The values a double-click on a step slider restores. */
const STEP_DEFAULTS = makeStep();
/** The retrig mark of a step: a stroke per retrig of Note 1 (up to four),
 * + for more. */
const retrigBadge = (s: Step, span: number, division: number) => {
  const count = stepHits(s, stepNotes(s)[0], span, division, undefined).length;
  return count > 4 ? "ıııı+" : "ı".repeat(count);
};
/** A copied step and where it came from. */
export type StepClip = { step: Step; track: number; index: number };
/** Several steps (Strg+C): each relative to the top left marked step, as
 * the Digitone II pastes held trigs from the destination trig on. */
export type StepsClip = { cells: { track: number; at: number; step: Step }[] };
const markKey = (track: number, index: number) => `${track}:${index}`;
/** A chord on a step in the grid: its symbol ("m7", "/E") or the count of
 * its further notes ("+3"). */
const chordBadge = (s: Step) => {
  const name = chordName(stepNotes(s).map((n) => n.note));
  return name ? name.replace(/^[A-G]♯?/, "").replace(/\/.*$/, "") || "maj" : `+${stepNotes(s).length - 1}`;
};
/** Microtiming in the grid, in 24ths of a grid position, signed: "+12",
 * "−8"; off that grid in percent of the step. */
const microText = (micro: number, span: number) => {
  const ticks = microTicks(micro, span);
  return Math.abs(ticks - Math.round(ticks)) > 1e-6 ? `${micro > 0 ? "+" : "−"}${Math.round(Math.abs(micro * span) * 100)}%` : `${micro > 0 ? "+" : "−"}${Math.abs(Math.round(ticks))}`;
};

type TrackSwitch = "mute" | "solo";
/** Track indices whose mute or solo is queued with Shift + click. */
type QueuedSwitches = Record<TrackSwitch, number[]>;
const NO_SWITCHES: QueuedSwitches = { mute: [], solo: [] };

const PATTERN_MODES = [{ id: "pattern", label: "Pattern" }, { id: "track", label: "Spur" }] as const;
const BLOCKED_CHANGE = "Kein Patternwechsel möglich, solange Master INF und Change OFF.";

/** One history entry for the whole field edit, including repeated arrow keys. */
function LengthNumberInput({ onCheckpoint, onFocus, onChange, ...input }: ComponentProps<typeof NumberInput> & { onCheckpoint: () => void }) {
  const edited = useRef(false);
  return <NumberInput {...input} onFocus={(event) => {
    edited.current = false;
    onFocus?.(event);
  }} onChange={(value) => {
    if (!edited.current) {
      edited.current = true;
      onCheckpoint();
    }
    onChange(value);
  }} />;
}

type Props = {
  /** In the keyboard panel: only the selected track's steps and step editor. */
  dock?: boolean;
  project: Project;
  preview: TrackPlaybackState;
  onPlayTrack: (track: number) => void;
  onPauseTrack: () => void;
  onStopTrack: () => void;
  /** Opens the MIDI import for the track's active pattern. */
  onImportMidi: (track: number, onImported: (notes: PianoNote[], message: string) => void, files?: Promise<PickedFile[]>) => void;
  onMode: (track: number, mode: EditorMode) => void;
  onNotes: (track: number, notes: PianoNote[]) => void;
  onAudition: (track: number, note: number, velocity: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  noteClipboard: PianoNote[];
  onNoteClipboard: (notes: PianoNote[]) => void;
  pianoEntry: PianoEntryControls;
  pianoZoom: number | null;
  onPianoZoom: (zoom: number | null) => void;
  getPosition: (track: number) => number | null;
  onRestorePiano: (track: number) => void;
  track: number;
  selectTrack: (i: number) => void;
  selectedStep: number;
  setStep: (i: number) => void;
  page: number;
  setPage: (p: number) => void;
  playing: boolean;
  recording: boolean;
  lockMode: boolean;
  setLockMode: (b: boolean) => void;
  fill: boolean;
  setFill: (b: boolean) => void;
  /** `pattern` defaults to the active one; a drag passes the pattern it began in. */
  onStep: (track: number, index: number, patch: Partial<Step>, pattern?: number) => void;
  onTrack: (track: number, patch: { mute?: boolean; solo?: boolean }) => void;
  onPattern: (track: number, patch: Partial<Pattern>) => void;
  onPatternLength: (index: number, track: number, length: number, before?: readonly PatternLengthEdit[]) => void;
  onPatternMode: (index: number, mode: PatternSettings["mode"]) => void;
  onPatternTiming: (index: number, patch: Partial<Pick<PatternSettings, "masterLength" | "changeLength">>) => void;
  onCheckpoint: () => void;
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
  /** Bars per step-sequencer page (horizontal zoom). */
  zoom: number;
  setZoom: (zoom: number) => void;
  /** Only the selected track, all steps in rows of FOLD_STEPS. */
  fold: boolean;
  setFold: (fold: boolean) => void;
  stepClipboard: StepClip | null;
  onStepClipboard: (clip: StepClip) => void;
  /** Replaces a step with a pasted one; undoable. */
  onPasteStep: (track: number, index: number, step: Step) => void;
  /** Plays one step (all its notes and locks) on its track. */
  /** Plays step `index` as the sequencer would; `span`: its played length. */
  onPreviewStep: (track: number, step: Step, index: number, span: number) => void;
  /** The Euclidean sequencer of the track's active pattern: settings, or
   * on/off (one undo step), off with `convert` keeping its trigs. */
  onEuclid: (track: number, change: { patch?: Partial<Euclid>; on?: boolean; convert?: boolean }) => void;
  /** Switches the track's sound between Gate (the trig length decides) and One-shot (its own length). */
  onSoundLength: (track: number, decides: boolean) => void;
  /** Several steps at once, one undo step; `patch` replaces those fields. */
  onSteps: (edits: { track: number; index: number; patch: Partial<Step> }[]) => void;
  stepsClipboard: StepsClip | null;
  onStepsClipboard: (clip: StepsClip) => void;
};
/** The last page (a bar) of the keyboard's step sequencer: it ends with the
 * pattern. */
export const lastStepPage = (pattern: Pattern) => Math.max(0, Math.ceil(pattern.length / pattern.division) - 1);
/** The page buttons with the steps on the page. */
export function StepPages({ page, last, from, to, title, onPage }: {
  page: number; last: number; from: number; to: number; title: string; onPage: (page: number) => void;
}) {
  return (
    <div className="step-pages">
      <IconButton label="Vorherige Step-Seite" onClick={() => onPage(Math.max(0, page - 1))} disabled={page === 0}>
        <ChevronLeft size={12} />
      </IconButton>
      <span title={title}>{from}–{to}</span>
      <IconButton label="Nächste Step-Seite" onClick={() => onPage(Math.min(last, page + 1))} disabled={page >= last}>
        <ChevronRight size={12} />
      </IconButton>
    </div>
  );
}
export default function Sequencer(p: Props) {
  const { project, track, selectedStep, page } = p,
    pattern = project.tracks[track].patterns[project.activePattern],
    // As played: with the Euclidean sequencer on, its trigs (see playedPattern).
    shownPattern = project.tracks[track].mode === "step" ? playedPattern(pattern) : pattern,
    euclidOn = project.tracks[track].mode === "step" && !!pattern.euclid?.enabled,
    step = shownPattern.steps[selectedStep],
    editable = stepEditable(pattern, selectedStep);
  // Gate (the length decides) or One-shot (Elektron AHD with a fixed HOLD).
  const lengthMode = lengthChoice(project.tracks[track].patch);
  const lengthTip = lengthMode && !lengthMode.decides
    ? `${lengthMode.what} One-shot: der Klang spielt seine eigene Länge, LENGTH begrenzt ihn nicht (wie Elektron AHD mit fester HOLD).`
    : undefined;
  const [editor, setEditor] = useState<EditorMode>(project.tracks[track].mode);
  useEffect(() => {
    setEditor(project.tracks[track].mode);
  }, [track, project.tracks[track].mode]);
  const modeMatches =
    editor === "step" || project.tracks[track].mode === editor;
  // The playheads move on every step: they are marked here in the DOM, not
  // rendered (see playheads.ts). A step button gets data-playhead, a piano
  // track's preview its line; after every render again, as React builds new
  // rows (page, fold, pattern) without them.
  const root = useRef<HTMLElement>(null), playingRef = useRef(p.playing);
  const [lengthSlot, setLengthSlot] = useState<number | null>(null);
  const closeLength = useCallback(() => setLengthSlot(null), []);
  const lengthEdit = useRef<PatternLengthEdit[] | undefined>(undefined);
  const activeSettings = project.patternSettings[project.activePattern];
  const changeBlocked = p.playing && p.preview.state !== "playing"
    && patternTiming(project, project.activePattern).changeTicks === Infinity;
  const lengthButton = activeSettings.mode === "pattern" ? "LEN"
    : `M${activeSettings.masterLength === "inf" ? "∞" : activeSettings.masterLength}·CH${activeSettings.changeLength === "off"
      ? "–" : activeSettings.changeLength === "longest" ? "L" : activeSettings.changeLength}`;
  const lengthInput = (index: number, inDialog = false) => {
    const shared = project.patternSettings[index].mode === "pattern";
    return <LengthNumberInput
      key={`${index}:${track}:${shared}`}
      aria-label={shared ? "Gemeinsame Pattern-Länge" : "Pattern-Länge der gewählten Spur"}
      title={`${shared ? "Gilt für alle Spuren. " : "Gilt für die gewählte Spur. "}Beim Verlängern werden Steps wiederholt.`}
      className={inDialog ? "text-input pattern-length-value" : undefined}
      min={1}
      max={MAX_STEPS}
      value={project.tracks[track].patterns[index].length}
      onFocus={() => { lengthEdit.current = project.tracks.map((t) => t.patterns[index]); }}
      onCheckpoint={p.onCheckpoint}
      onChange={(length) => p.onPatternLength(index, track, length, lengthEdit.current)}
    />;
  };
  const timingDialog = (index: number) => {
    const { mode, masterLength, changeLength } = project.patternSettings[index];
    const masterSteps = typeof masterLength === "number", changeSteps = typeof changeLength === "number";
    const setTiming = (patch: Partial<Pick<PatternSettings, "masterLength" | "changeLength">>) => {
      p.onCheckpoint();
      p.onPatternTiming(index, patch);
    };
    return <Modal title={`Pattern-Länge · ${patternLabel(index)}`} onClose={closeLength}>
      <div className="audio-recording-settings">
        <div className="toggle-row">
          <strong>Modus</strong>
          <SettingsSegments label="Modus" options={PATTERN_MODES} value={mode} onChange={(value) => p.onPatternMode(index, value)} />
        </div>
        {mode === "pattern" ? (
          <div className="toggle-row">
            <span><strong>LENGTH</strong><small>Alle Spuren, jede in ihrer eigenen Auflösung.</small></span>
            {lengthInput(index, true)}
          </div>
        ) : (
          <>
            <div className="toggle-row output-row">
              <span><strong>MASTER LENGTH</strong><small>{PATTERN_LENGTH_HELP[2].text}</small></span>
              <div className="pattern-length-controls">
                <Select label="Master Length" value={masterSteps ? "steps" : "inf"} onChange={(value) => setTiming({ masterLength: value === "inf" ? "inf" : 16 })}>
                  <option value="inf">INF</option>
                  <option value="steps">Steps</option>
                </Select>
                <LengthNumberInput aria-label="Master Length in Sechzehnteln" className="text-input pattern-length-value"
                  disabled={!masterSteps} min={1} max={MASTER_LENGTH_MAX} value={masterSteps ? masterLength : 16}
                  onCheckpoint={p.onCheckpoint} onChange={(value) => p.onPatternTiming(index, { masterLength: value })} />
              </div>
            </div>
            <div className="toggle-row output-row">
              <span><strong>CHANGE LENGTH</strong><small>{PATTERN_LENGTH_HELP[3].text} {PATTERN_LENGTH_HELP[4].text}</small></span>
              <div className="pattern-length-controls">
                <Select label="Change Length" value={changeSteps ? "steps" : changeLength} onChange={(value) =>
                  setTiming({ changeLength: value === "steps" ? 16 : value === "longest" ? "longest" : "off" })}>
                  <option value="off">OFF</option>
                  <option value="longest">Längste Spur</option>
                  <option value="steps">Steps</option>
                </Select>
                <LengthNumberInput aria-label="Change Length in Sechzehnteln" className="text-input pattern-length-value"
                  disabled={!changeSteps} min={1} max={MASTER_LENGTH_MAX} value={changeSteps ? changeLength : 16}
                  onCheckpoint={p.onCheckpoint} onChange={(value) => p.onPatternTiming(index, { changeLength: value })} />
              </div>
            </div>
            {masterLength === "inf" && changeLength === "off" && <p className="plugin-message" role="status">{BLOCKED_CHANGE}</p>}
          </>
        )}
      </div>
    </Modal>;
  };
  playingRef.current = p.playing;
  const paintPlayheads = useCallback(() => {
    const element = root.current;
    if (!element) return;
    const heads = playheads.get(), playing = playingRef.current;
    for (const lane of element.querySelectorAll<HTMLElement>(".steps[data-track]")) {
      const head = playing ? heads[Number(lane.dataset.track)] ?? -1 : -1;
      for (const button of lane.children)
        button.toggleAttribute("data-playhead", head >= 0 && (button as HTMLElement).dataset.step === String(head));
    }
    for (const lane of element.querySelectorAll<HTMLElement>(".piano-step-preview[data-track]")) {
      const mark = lane.querySelector<HTMLElement>(":scope > b");
      if (!mark) continue;
      const head = playing ? heads[Number(lane.dataset.track)] ?? -1 : -1;
      const first = Number(lane.dataset.first), width = Number(lane.dataset.width);
      const shown = head >= first && head < first + width;
      mark.toggleAttribute("data-on", shown);
      if (shown) mark.style.left = `${((head - first) / width) * 100}%`;
    }
  }, []);
  useLayoutEffect(paintPlayheads);
  useEffect(() => {
    // Several tracks move at once: one paint per frame.
    let frame = 0;
    const unsubscribe = playheads.subscribe(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; paintPlayheads(); });
    });
    return () => { unsubscribe(); cancelAnimationFrame(frame); };
  }, [paintPlayheads]);
  const canEdit = project.tracks[track].mode === editor;
  const visibleTracks =
    editor === "step"
      ? project.tracks
      : project.tracks.filter((t) => t.mode === editor);
  const [editorOpen, setEditorOpen] = useState(false);
  const closeEditor = useCallback(() => setEditorOpen(false), []);
  /** Marked steps (Strg + Klick, Strg + Shift + Klick: range) for copy,
   * paste, duplicate, clear and micro timing; "track:index". */
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [markStatus, setMarkStatus] = useState("");
  useEffect(() => { setMarked(new Set()); setMarkStatus(""); }, [project.activePattern, editor]);
  // In the keyboard a message takes the place of the locks: only for a while.
  useEffect(() => {
    if (!p.dock || !markStatus || marked.size) return;
    const timer = setTimeout(() => setMarkStatus(""), 4000);
    return () => clearTimeout(timer);
  }, [p.dock, markStatus, marked]);
  // "Kopiert" on the copy button for a moment after copying a step.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(timer);
  }, [copied]);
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
    /** The pattern the drag began in: it keeps editing that one, also when
     * the transport or the chain switches patterns meanwhile. */
    pattern: number;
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
      const raw = current.tracks[drag.track].patterns[drag.pattern], pat = playedPattern(raw);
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
        if (pat.steps[drag.index].velocity !== velocity) onStep(drag.track, drag.index, { velocity }, drag.pattern);
        return;
      }
      // Euclidean mode: the generator places the trigs. With P-LOCK on, trigs
      // are set but not removed.
      if (raw.euclid?.enabled || (latest.current.lockMode && !drag.on)) return;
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
        if (pat.steps[index].on !== drag.on) onStep(drag.track, index, { on: drag.on }, drag.pattern);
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
    return patternTimeline(t.mode === "step" ? playedPattern(pat) : pat, true);
  });
  // A page is one bar (64 sixty-fourth notes) on the shared time axis, so
  // 1/2 to 1/32 tracks show 2 to 32 steps in the same window.
  const shown = visibleTracks.length ? visibleTracks : [project.tracks[track]];
  // Zooming out puts several bars on a page; the fold view has no pages.
  const zoom = p.fold ? 1 : Math.min(MAX_STEP_ZOOM, Math.max(1, p.zoom));
  const lastPage = p.dock ? lastStepPage(pattern) : Math.max(0, ...shown.map((t) => {
    const pat = t.patterns[project.activePattern];
    return Math.ceil(pat.steps.length / pat.division / zoom) - 1;
  }));
  const pageIndex = Math.min(page, lastPage);
  const pageUnits = BAR_UNITS * zoom,
    startUnit = pageIndex * pageUnits;
  /** Step indices [first, end) of a pattern inside the visible bars. */
  const stepWindow = (pat: Pattern) => [pageIndex * pat.division * zoom, (pageIndex + 1) * pat.division * zoom] as const;
  const selectedWindow = stepWindow(pattern);
  // The keyboard's steps have no track overview: their page follows the
  // selected step (arrows, recording, another track), unless it shows already.
  const { dock, setPage } = p, selectedEntry = timelines[track].find((e) => e.index === selectedStep);
  const stepShown = !!selectedEntry && selectedEntry.index < selectedWindow[1] && selectedEntry.index + selectedEntry.slots > selectedWindow[0];
  const shownRef = useRef(stepShown);
  shownRef.current = stepShown;
  useEffect(() => {
    if (dock && !shownRef.current) setPage(Math.floor(selectedStep / pattern.division));
  }, [dock, setPage, track, project.activePattern, selectedStep, pattern.division]);
  const columns = (count: number) => ({ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` });
  /** Heading numbers: every sixteenth at one bar per page, else every beat. */
  const labelUnits = zoom === 1 ? 4 : 16;
  /** Changes the bars per page and keeps the first visible bar in view. */
  const zoomTo = (next: number) => {
    p.setPage(Math.floor((pageIndex * zoom) / next));
    p.setZoom(next);
  };
  const outside = selectedStep >= pattern.length;
  const clip = p.stepClipboard;
  const copyStep = () => {
    p.onStepClipboard({ step: { ...step, locks: { ...step.locks } }, track, index: selectedStep });
    setCopied(true);
  };
  const pasteStep = () => {
    if (clip && !outside) p.onPasteStep(track, selectedStep, { ...clip.step, locks: { ...clip.step.locks } });
  };
  const pasteTitle = !clip
    ? "Zwischenablage leer: zuerst einen Step kopieren"
    : outside
      ? "Der Step liegt hinter der Pattern-Länge. Zuerst LENGTH erhöhen."
      : `Step einfügen: ${clip.step.trigless ? "Lock-Trig" : `${noteName(clip.step.note)} · ${Math.round(clip.step.velocity * 100)} %`}${Object.keys(clip.step.locks).length ? " · mit Parameter-Locks" : ""} aus Track ${clip.track + 1}, Step ${clip.index + 1}. Ersetzt diesen Step.`;
  const editableSteps = timelines[track];
  const selection = editableSteps.findIndex((s) => s.index === selectedStep);
  const change = (patch: Partial<Step>) => p.onStep(track, selectedStep, patch);
  const mono = project.tracks[track].patch.voiceMode === "mono";
  const slideOn = step.trigless ? step.slide : step.noteSlide;
  /** Micro timing of the selected step is relative to the length it plays
   * with; a new LENGTH keeps the time (Elektron: micro timing does not
   * depend on the note length). */
  const playedSpan = (span: number) => (selectedStep < pattern.length ? Math.min(span, pattern.length - selectedStep) : span);
  const selectedSpan = playedSpan(step.span);
  const keepMicro = (span: number): Partial<Step> => {
    const factor = selectedSpan / playedSpan(span), limit = microLimit(span);
    const scale = (m: number) => clamp(m * factor, -limit, limit);
    return { micro: scale(step.micro), chord: step.chord.map((c) => (c.micro === undefined ? c : { ...c, micro: scale(c.micro) })) };
  };
  // Marked steps: Strg+C / X / V / D, Entf, Strg+A, Strg+←/→ (micro timing).
  const stepAt = (t: number, i: number) => playedPattern(project.tracks[t].patterns[project.activePattern]).steps[i];
  /** The length a step plays with (cut at the pattern end): micro timing
   * is stored relative to it. */
  const spanOf = (t: number, i: number) => timelines[t].find((e) => e.index === i)?.span ?? stepAt(t, i).span;
  const plural = (n: number) => `${n} Step${n === 1 ? "" : "s"}`;
  /** The marked steps, or the selected one. */
  const markedCells = (): [number, number][] => marked.size
    ? [...marked].map((k) => k.split(":").map(Number) as [number, number]).filter(([t]) => project.tracks[t]?.mode === "step")
    : [[track, selectedStep]];
  const clipOf = (cells: [number, number][]): StepsClip => {
    const top = Math.min(...cells.map(([t]) => t)), left = Math.min(...cells.map(([, i]) => i));
    return { cells: cells.map(([t, i]) => ({ track: t - top, at: i - left, step: clone(stepAt(t, i)) })) };
  };
  const pasteClip = (clip: StepsClip, anchorTrack: number, anchorIndex: number, verb: string) => {
    const edits: { track: number; index: number; patch: Partial<Step> }[] = [], placed = new Set<string>();
    let skipped = 0;
    for (const cell of clip.cells) {
      const t = anchorTrack + cell.track, i = anchorIndex + cell.at, target = project.tracks[t];
      if (!target || target.mode !== "step" || i >= target.patterns[project.activePattern].length) { skipped++; continue; }
      edits.push({ track: t, index: i, patch: clone(cell.step) });
      placed.add(markKey(t, i));
    }
    if (edits.length) p.onSteps(edits);
    setMarked(placed);
    setMarkStatus(`${plural(edits.length)} ${verb}${skipped ? ` · ${skipped} hinter der Pattern-Länge oder ohne Step-Track ausgelassen` : ""}.`);
  };
  const markOps = {
    copy: () => {
      const cells = markedCells();
      if (!cells.length) return;
      p.onStepsClipboard(clipOf(cells));
      setMarkStatus(`${plural(cells.length)} kopiert. Strg+V fügt ab dem ausgewählten Step ein.`);
    },
    clear: (cells = markedCells()) => {
      const edits = cells.filter(([t, i]) => stepAt(t, i).on).map(([t, i]) => ({ track: t, index: i, patch: { on: false, trigless: false, slide: false, noteSlide: false, accent: false } }));
      if (edits.length) p.onSteps(edits);
      setMarkStatus(`${plural(edits.length)} gelöscht.`);
    },
    cut: () => { const cells = markedCells(); if (!cells.length) return; p.onStepsClipboard(clipOf(cells)); markOps.clear(cells); setMarkStatus(`${plural(cells.length)} ausgeschnitten.`); },
    paste: () => {
      if (!p.stepsClipboard) { setMarkStatus("Die Zwischenablage ist leer: zuerst Steps kopieren (Strg+C)."); return; }
      pasteClip(p.stepsClipboard, track, selectedStep, "eingefügt");
    },
    duplicate: () => {
      const cells = markedCells();
      if (!cells.length) return;
      // Directly after the marked steps, past the end of a long last step.
      const top = Math.min(...cells.map(([t]) => t));
      const end = Math.max(...cells.map(([t, i]) => i + Math.max(1, Math.ceil(stepAt(t, i).span)) - 1));
      pasteClip(clipOf(cells), top, end + 1, "dupliziert");
    },
    selectAll: () => {
      const length = pattern.length;
      setMarked(new Set(timelines[track].filter((e) => e.index < length).map((e) => markKey(track, e.index))));
      setMarkStatus("");
    },
    nudge: (ticks: number, all: boolean) => {
      const cells: [number, number][] = all ? timelines[track].filter((e) => e.index < pattern.length).map((e) => [track, e.index]) : markedCells();
      const edits = cells.filter(([t, i]) => stepAt(t, i).on && !stepAt(t, i).trigless).map(([t, i]) => {
        const s = stepAt(t, i), span = spanOf(t, i);
        const move = (m: number) => microFromTicks(Math.round(microTicks(m, span)) + ticks, span);
        return { track: t, index: i, patch: { micro: move(s.micro), chord: s.chord.map((c) => (c.micro === undefined ? c : { ...c, micro: move(c.micro) })) } };
      });
      if (!edits.length) { setMarkStatus("Micro timing wirkt nur auf Noten-Trigs."); return; }
      p.onSteps(edits);
      const first = edits[0];
      setMarkStatus(`Micro timing ${edits.length > 1 ? `von ${plural(edits.length)} ` : ""}${ticks > 0 ? "später" : "früher"}${edits.length === 1 ? `: ${microLabel(first.patch.micro, spanOf(first.track, first.index))}` : ""}.`);
    },
  };
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const markRef = useRef(markOps);
  markRef.current = markOps;
  const markedCount = useRef(0);
  markedCount.current = marked.size;
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (editorRef.current !== "step" || !root.current?.getClientRects().length) return;
      if (el?.closest?.('input,select,textarea,[contenteditable="true"],[data-piano-roll]') || document.querySelector('[role="dialog"]')) return;
      // Beside the synthesizer's controls, a key pressed on one of them is
      // not meant for the steps.
      if (latest.current.dock && el && el !== document.body && !root.current.contains(el)) return;
      const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
      if (mod && !e.altKey && (key === "c" || key === "x") && window.getSelection()?.toString()) return;
      if (mod && !e.altKey && !e.shiftKey && ["c", "x", "v", "d", "a"].includes(key)) {
        e.preventDefault();
        if (e.repeat && key !== "v") return;
        ({ c: markRef.current.copy, x: markRef.current.cut, v: markRef.current.paste, d: markRef.current.duplicate, a: markRef.current.selectAll } as Record<string, () => void>)[key]();
        return;
      }
      if (mod && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        markRef.current.nudge(e.key === "ArrowLeft" ? -1 : 1, e.shiftKey);
        return;
      }
      if (!mod && !e.altKey && (e.key === "Delete" || e.key === "Backspace") && markedCount.current) {
        e.preventDefault();
        markRef.current.clear();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  const markArticulation = (key: "noteSlide" | "accent") => {
    const cells = markedCells().filter(([t, i]) => {
      const s = stepAt(t, i);
      return s.on && !s.trigless && (key === "accent" || project.tracks[t].patch.voiceMode === "mono");
    });
    const on = cells.length > 0 && cells.every(([t, i]) => stepAt(t, i)[key]);
    return { on, disabled: !cells.length,
      toggle: () => p.onSteps(cells.map(([track, index]) => ({ track, index, patch: { [key]: !on } }))) };
  };
  const markedSlide = markArticulation("noteSlide"), markedAccent = markArticulation("accent");
  const markBar = (marked.size > 0 || markStatus) && editor === "step" && (
    <div className="step-marks" role="toolbar" aria-label="Markierte Steps">
      <strong>{marked.size ? `${plural(marked.size)} markiert` : "Steps"}</strong>
      <button type="button" className="small-button" disabled={!marked.size} onClick={markOps.copy} title="Kopieren (Strg+C)">Kopieren</button>
      <button type="button" className="small-button" disabled={!marked.size} onClick={markOps.cut} title="Ausschneiden (Strg+X)">Ausschneiden</button>
      <button type="button" className="small-button" disabled={!p.stepsClipboard} onClick={markOps.paste} title={`Einfügen ab Track ${track + 1}, Step ${selectedStep + 1} (Strg+V)`}>Einfügen ab {selectedStep + 1}</button>
      <button type="button" className="small-button" disabled={!marked.size} onClick={markOps.duplicate} title="Dahinter duplizieren (Strg+D)">Duplizieren</button>
      <button type="button" className="small-button" disabled={!marked.size} onClick={() => markOps.clear()} title="Trigs entfernen (Entf)">Löschen</button>
      {/* A single step has MICRO in the trig editor; Strg+←/→ still nudges it. */}
      {marked.size > 1 && <span className="step-marks-micro" title="Micro timing der markierten Noten-Trigs um 1/24 einer Rasterposition (Strg+←/→; mit Shift alle Trigs des Tracks)">
        Micro
        <button type="button" className="small-button" aria-label="Micro timing früher" onClick={() => markOps.nudge(-1, false)}>‹</button>
        <button type="button" className="small-button" aria-label="Micro timing später" onClick={() => markOps.nudge(1, false)}>›</button>
      </span>}
      {marked.size > 1 && <>
        <button type="button" className={`small-button ${markedSlide.on ? "on" : ""}`} disabled={markedSlide.disabled}
          aria-pressed={markedSlide.on} title="Slide für markierte Noten-Trigs · nur Mono" onClick={markedSlide.toggle}>SLIDE</button>
        <button type="button" className={`small-button ${markedAccent.on ? "on" : ""}`} disabled={markedAccent.disabled}
          aria-pressed={markedAccent.on} title="Accent für markierte Noten-Trigs" onClick={markedAccent.toggle}>ACCENT</button>
      </>}
      {markStatus && <span className="step-marks-status" role="status">{markStatus}</span>}
      <button type="button" className="small-button" aria-label="Markierung aufheben" onClick={() => { setMarked(new Set()); setMarkStatus(""); }}>×</button>
    </div>
  );
  /** One trig of track `ti` in a row showing its steps [first, until),
   * `unit` grid columns per step. */
  const stepButton = (ti: number, entry: PatternStep, first: number, until: number, unit: number) => {
    const raw = project.tracks[ti].patterns[project.activePattern], pat = playedPattern(raw), euclid = !!raw.euclid?.enabled;
    const { index, span, slots } = entry,
      start = Math.max(index, first) * unit,
      end = Math.min(index + span, until) * unit,
      width = end - start,
      columnSpan = Math.ceil(width),
      continuation = index < first,
      s = pat.steps[index],
      hasLock = Object.keys(s.locks).length > 0;
    const selectStep = () => {
      if (ti !== track) p.selectTrack(ti);
      p.setStep(index);
    };
    const duration = s.endless && !s.trigless ? "∞" : stepLengthLabel(span, pat.division);
    const note = s.on && !s.trigless && index < pat.length;
    const dragging = velocityStep?.track === ti && velocityStep.index === index;
    // Microtiming moves note trigs only; lock trigs act on the grid point.
    const micro = s.on && !s.trigless && !continuation && Math.abs(microTicks(s.micro, span)) >= .5;
    const instructions = p.lockMode && (s.on || !euclid)
      ? `P-LOCK aktiv: ${!s.on ? "Klick setzt den Step" : euclid ? "Klick wählt den Step" : index === selectedStep && ti === track ? "Klick entfernt den ausgewählten Step" : "Klick wählt den Step, ein weiterer entfernt ihn"}${note ? " · Klicken und nach oben/unten ziehen: Velocity (Shift: fein) · Alt + Klick: vorhören" : ""} · Strg + Klick: markieren · Shift/Rechtsklick: Step bearbeiten oder entfernen`
      : euclid
      ? `Euklid-Modus: Die Trigs setzt der Generator (EUCLID).${note ? " Klicken und nach oben/unten ziehen: Velocity (Shift: fein) · Alt + Klick: vorhören ·" : ""} Shift/Rechtsklick: Note & P-Locks des generierten Trigs · Strg + Klick: markieren`
      : `Klick: Trig umschalten · Klicken und seitlich ziehen: mehrere Trigs setzen oder löschen${note ? " · Klicken und nach oben/unten ziehen: Velocity (Shift: fein) · Alt + Klick: vorhören" : ""} · Strg + Klick: markieren (Strg+Shift: Bereich) · Shift/Rechtsklick: Note & P-Locks`;
    return (
      <button
        key={index}
        style={{
          gridColumn: `${start - first * unit + 1} / span ${columnSpan}`,
          // Grid spans must be integers. Draw the fractional part inside the grid area.
          width: width === columnSpan ? undefined : `calc(${100 * width / columnSpan}% - var(--step-gap))`,
        }}
        className={`step ${s.on ? "enabled" : ""} ${euclid && s.on && index < pat.length ? "euclid" : ""} ${marked.has(markKey(ti, index)) ? "marked" : ""} ${s.on && s.trigless ? "trigless" : ""} ${index === selectedStep && ti === track ? "inspected" : ""} ${index >= pat.length ? "outside" : ""} ${index % Math.max(1, pat.division / 4) === 0 ? "beat-start" : ""} ${index % pat.division === 0 ? "bar-start" : ""} ${dragging ? "velocity-drag" : ""}`}
        aria-label={`Track ${ti + 1} Step ${index + 1} ${s.on ? s.trigless ? "Lock-Trig" : "on" : "off"}${slots > 1 ? ` · Positionen ${index + 1}–${index + slots}` : ""}${continuation ? " · Fortsetzung" : ""}`}
        aria-pressed={s.on}
        title={s.on && s.trigless ? `Lock-Trig${s.slide ? " · Slide" : ""} · ${duration}${hasLock ? " · Parameter locks" : " · noch ohne Locks"}
${instructions}` : s.on ? `${s.chord.length ? `${chordName(stepNotes(s).map((n) => n.note)) ?? "Akkord"}: ${stepNotes(s).map((n) => noteName(n.note)).join(" ")}` : noteName(s.note)} · ${duration} · ${Math.round(s.velocity * 100)}%${micro ? ` · Micro ${microLabel(s.micro, span)} (${Math.round(s.micro * span * 100)} % einer Rasterposition)` : ""}${s.retrig ? ` · Retrig ${retrigRateLabel(s.retrigRate)}${s.retrigVelocity ? ` · Vel ${s.retrigVelocity > 0 ? "+" : ""}${s.retrigVelocity}` : ""}` : ""}${hasLock ? " · Parameter locks" : ""}${span < s.span ? " · am Pattern-Ende gekürzt" : ""}\n${instructions}` : instructions}
        data-step={index}
        onPointerDown={(e) => {
          painted.current = false;
          if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || index >= pat.length) return;
          paint.current = {
            track: ti,
            index,
            pattern: p.project.activePattern,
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
          if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
            // Alt + click: hear the step as the sequencer plays it, without
            // changing it (or the marks); a step without notes stays silent.
            if (note) p.onPreviewStep(ti, s, index, span);
            selectStep();
            return;
          }
          if (e.ctrlKey || e.metaKey) {
            const next = new Set(marked);
            if (e.shiftKey) {
              // A range: every step between the selected step and this one,
              // over the step-sequencer tracks in between.
              for (let t = Math.min(track, ti); t <= Math.max(track, ti); t++) {
                if (project.tracks[t].mode !== "step") continue;
                for (const entry of timelines[t]) if (entry.index >= Math.min(selectedStep, index) && entry.index <= Math.max(selectedStep, index)) next.add(markKey(t, entry.index));
              }
            } else if (next.has(markKey(ti, index))) next.delete(markKey(ti, index));
            else next.add(markKey(ti, index));
            setMarked(next);
            setMarkStatus("");
            selectStep();
            return;
          }
          selectStep();
          if (marked.size) setMarked(new Set());
          if (e.shiftKey) setEditorOpen(true);
          // P-LOCK: choosing the trig to lock must not clear it and its locks;
          // only another click on the chosen one removes it.
          else if (p.lockMode && s.on && !(index === selectedStep && ti === track)) return;
          else if (euclid) setMarkStatus(`Track ${ti + 1} ist im Euklid-Modus: Trigs setzt der Generator (EUCLID). Generierte Trigs lassen sich bearbeiten und locken.`);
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
          <span className="step-note">{continuation ? "↤ " : ""}{noteName(s.note)}{s.chord.length > 0 && <span className="step-chord">{chordBadge(s)}</span>}
            {s.noteSlide && project.tracks[ti].patch.voiceMode === "mono" && <span className="step-chord" title="Slide">↗</span>}
            {s.accent && <span className="step-chord" title="Accent">!</span>}
          </span>
          <span className="step-duration">{dragging ? `${Math.round(s.velocity * 100)}%` : duration}</span>
          {hasLock && <i className="step-lock" />}
          {s.probability < 1 && <small>{Math.round(s.probability * 100)}</small>}
          {s.retrig && <em>{retrigBadge(s, span, pat.division)}</em>}
          <b style={{ height: `${s.velocity * 100}%` }} />
          {micro && <>
            {/* From the middle: left early, right late, as far as the shift. */}
            <i className="step-micro" aria-hidden="true"
              style={{ left: `${50 + Math.min(0, s.micro) * 50}%`, width: `${Math.abs(s.micro) * 50}%` }} />
            <span className="step-micro-value">{microText(s.micro, span)}</span>
          </>}
        </>}
      </button>
    );
  };
  /** Lines between the beats (quarter notes) of a row showing the steps
   * [first, until) of `pat`, stronger at a bar: in the gap before the step
   * that starts the beat, behind longer steps that reach over it. */
  const beatLines = (pat: Pattern, first: number, until: number) => {
    // At 1/2 a step holds two beats: a line between every step.
    const perBeat = Math.max(1, pat.division / 4), lines: ReactNode[] = [];
    for (let at = (Math.floor(first / perBeat) + 1) * perBeat; at < until; at += perBeat)
      lines.push(<i key={at} aria-hidden="true" className={`beat-line ${at % pat.division === 0 ? "bar" : ""}`}
        style={{ left: `${((at - first) / (until - first)) * 100}%` }} />);
    return lines;
  };
  /** A track's row for its steps [first, until): trig buttons, or the
   * read-only notes of a piano-roll track. */
  const lane = (ti: number, first: number, until: number, unit: number) => {
    const t = project.tracks[ti], pat = t.patterns[project.activePattern], width = until - first;
    if (t.mode === "piano") {
      const low = Math.min(60, ...pat.notes.map((n) => n.note));
      const high = Math.max(72, ...pat.notes.map((n) => n.note));
      return (
        <div
          className="piano-step-preview"
          data-track={ti} data-first={first} data-width={width}
          role="img"
          aria-label={`${trackTitle(t)}: Piano-Roll-Noten, schreibgeschützt`}
        >
          <span>PIANO ROLL</span>
          {pat.notes
            .filter((n) => n.start < until && n.start + n.duration > first)
            .map((n) => {
              const start = Math.max(first, n.start),
                end = Math.min(until, n.start + n.duration);
              return (
                <i
                  key={n.id}
                  title={`${noteName(n.note)} · ${n.duration.toFixed(2)} Steps`}
                  className={n.start >= pat.length ? "outside" : ""}
                  style={{
                    left: `${((start - first) / width) * 100}%`,
                    width: `${((end - start) / width) * 100}%`,
                    top: `${18 + ((high - n.note) / Math.max(12, high - low)) * 62}%`,
                    opacity: 0.4 + n.velocity * 0.6,
                  }}
                />
              );
            })}
          <b />
        </div>
      );
    }
    return (
      <div className="steps" data-track={ti} style={columns(width * unit)}>
        {beatLines(pat, first, until)}
        {timelines[ti]
          .filter((entry) => entry.index < until && entry.index + entry.span > first)
          .map((entry) => stepButton(ti, entry, first, until, unit))}
      </div>
    );
  };
  const setLock = (key: Param, value: number | null) => {
    const locks = { ...step.locks };
    if (value === null) delete locks[key];
    else locks[key] = value;
    change({ locks, ...(value !== null ? { on: true } : {}) });
  };
  const lockEditor = (
    <div className="lock-editor">
      <LockControls locks={step.locks} patch={project.tracks[track].patch} onSet={setLock} />
    </div>
  );
  const retrigEditor = step.retrig && !step.trigless && editable && (
    <RetrigEditor step={step} span={selectedSpan} division={shownPattern.division} onChange={change}
      hold={step.endless && selectedStep < shownPattern.length && shownPattern.direction !== "random"
        ? endlessLength(shownPattern.direction === "forward" ? shownPattern : { ...shownPattern, direction: "forward" }, selectedStep, p.fill) : undefined} />
  );
  /** The retrig settings hang from the RETRIG button like a register tab:
   * the button's tab reaches down to the panel (--tab-drop, in CSS pixels
   * of the scaled studio). */
  const retrigButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = retrigButton.current;
    if (!button || !retrigEditor) return;
    const place = () => {
      const editor = button.closest(".step-editor");
      const next = editor?.nextElementSibling;
      const panel = editor?.querySelector(":scope > .retrig-editor") ?? (next?.classList.contains("retrig-editor") ? next : next?.querySelector(":scope > .retrig-editor"));
      if (!panel) return;
      const from = button.getBoundingClientRect(), to = panel.getBoundingClientRect();
      const scale = from.height ? button.offsetHeight / from.height : 1;
      button.style.setProperty("--tab-drop", `${Math.max(0, (to.top - from.bottom) * scale)}px`);
      // A tab flush with the panel's edge continues that edge: no rounded corner there.
      (panel as HTMLElement).style.borderTopLeftRadius = Math.abs(from.left - to.left) < 2 ? "0" : "";
      (panel as HTMLElement).style.borderTopRightRadius = Math.abs(from.right - to.right) < 2 ? "0" : "";
    };
    place();
    const observer = new ResizeObserver(place);
    const editor = button.closest(".step-editor");
    if (editor) observer.observe(editor);
    window.addEventListener("resize", place);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); };
  });
  /** The trig editor; in the step dialog (`dialog`) with the retrig
   * settings in its grid, right below RETRIG, else in one row with them
   * below it. */
  const stepEditorView = (dialog: boolean) => (
    <div className="step-editor" inert={euclidOn && !editable} title={euclidOn && !editable ? "Euklid-Modus: An dieser Position setzt der Generator keinen Trig." : undefined}>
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
      <label className={lengthMode ? "step-length-gate" : undefined}>
        LENGTH
        <span className={`length-row ${lengthTip ? "ignored" : ""}`} title={lengthTip}>
        <LengthField span={step.span} endless={step.endless} division={pattern.division} allowEndless={!step.trigless} disabled={euclidOn}
          onChange={(v) => change({ ...(v === "max" ? { endless: true, span: 1 } : { span: v, endless: false }), ...keepMicro(v === "max" ? 1 : v) })} />
        {lengthMode && <button type="button" className={`small-button length-gate ${lengthMode.decides ? "on" : ""}`} aria-pressed={lengthMode.decides}
          title={lengthMode.decides
            ? `${lengthMode.what} Gate: die Step-Länge bestimmt, wie lange der Klang spielt (wie Elektron ADSR). Klick: zurück auf One-shot.`
            : `${lengthTip} Klick: auf Gate stellen, dann bestimmt LENGTH.`}
          onClick={() => p.onSoundLength(track, !lengthMode.decides)}>Länge bestimmt (Gate)</button>}
        </span>
      </label>
      <label>
        VELOCITY
        <input
          aria-label="Step velocity"
          title={`Doppelklick: Standardwert ${Math.round(STEP_DEFAULTS.velocity * 100)} %`}
          onDoubleClick={() => change({ velocity: STEP_DEFAULTS.velocity })}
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
          disabled={step.endless && !step.trigless}
          title={step.endless && !step.trigless ? "Bei Länge MAX ∞ hält die Note bis zum nächsten spielenden Trig oder bis Stop." : `Doppelklick: Standardwert ${Math.round(STEP_DEFAULTS.gate * 100)} %`}
          onDoubleClick={() => change({ gate: STEP_DEFAULTS.gate })}
          type="range"
          min=".05"
          max="4"
          step=".05"
          value={step.gate}
          onChange={(e) => change({ gate: +e.target.value })}
        />
        <output>{step.endless && !step.trigless ? "∞" : `${Math.round(step.gate * 100)}%`}</output>
      </label>
      <label>
        CHANCE
        <input
          aria-label="Step probability"
          title={`Doppelklick: Standardwert ${Math.round(STEP_DEFAULTS.probability * 100)} %`}
          onDoubleClick={() => change({ probability: STEP_DEFAULTS.probability })}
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
          title={`Micro timing in 24steln einer Rasterposition (unabhängig von der Länge), bis ±23/24 · ${microLabel(step.micro, selectedSpan)} = ${Math.round(step.micro * selectedSpan * 100)} % einer Rasterposition ≈ ${Math.round(Math.abs(step.micro * selectedSpan) * 240000 / (project.tempo * pattern.division))} ms bei ${project.tempo} BPM · Doppelklick: 0`}
          onDoubleClick={() => change({ micro: STEP_DEFAULTS.micro })}
          type="range"
          min={-23}
          max={23}
          step="1"
          value={clamp(Math.round(microTicks(step.micro, selectedSpan)), -23, 23)}
          onChange={(e) => change({ micro: microFromTicks(+e.target.value, selectedSpan) })}
        />
        <output>{microLabel(step.micro, selectedSpan)}</output>
      </label>
      <div className="step-trig-kind step-retrig" role="group" aria-label="Retrig">
        RETRIG
        <span><button
          ref={retrigButton}
          type="button"
          className={`small-button ${step.retrig && !step.trigless ? "on" : ""} ${retrigEditor ? "tab-open" : ""}`}
          aria-pressed={step.retrig}
          disabled={step.trigless}
          title={step.trigless ? "Lock-Trigs spielen keine Noten" : step.retrig
            ? `Retrig ${retrigRateLabel(step.retrigRate)}: Die Noten des Steps wiederholen sich über seine Länge. RATE, LEN und VEL stehen unter dem Editor. Klick: aus`
            : "Retrig einschalten: Die Noten des Steps wiederholen sich im Abstand RATE über die Länge des Steps, mit Velocity-Kurve (LEN, VEL)."}
          onClick={() => change({ retrig: !step.retrig })}
        >
          {step.retrig ? retrigRateLabel(step.retrigRate) : "OFF"}
        </button></span>
      </div>
      <label>
        CONDITION
        <ConditionSelect label="Step condition" value={step.condition} onChange={(condition) => change({ condition })} />
      </label>
      <div className="step-notes-open">
        NOTES
        <button type="button" className="small-button" disabled={step.trigless}
          title={step.trigless ? "Lock-Trigs spielen keine Noten" : `${stepNotes(step).map((n) => noteName(n.note)).join(" · ")}
Noten, Akkorde, Voicing, Strum und Chord Memory bearbeiten`}
          onClick={() => setEditorOpen(true)}>
          {step.chord.length ? chordName(stepNotes(step).map((n) => n.note)) ?? `${stepNotes(step).length} Noten` : "1 Note"}
        </button>
      </div>
      <div className="step-trig-kind" role="group" aria-label="Trig-Art">
        TRIG
        <span>
          <button
            type="button"
            className={`small-button ${step.trigless ? "on" : ""}`}
            aria-pressed={step.trigless}
            title="Lock-Trig: spielt keine Note. Die Parameter-Locks des Steps wirken an seiner Position bis zum nächsten Step auf Track-FX und auf noch klingende Stimmen."
            disabled={euclidOn}
            onClick={() => change(step.trigless ? { trigless: false, slide: false } : { trigless: true, on: true, noteSlide: false, accent: false })}
          >
            LOCK
          </button>
          <button
            type="button"
            className={`small-button ${slideOn ? "on" : ""}`}
            aria-pressed={slideOn}
            disabled={!step.trigless && (!step.on || !mono)}
            title={step.trigless ? "Die gelockten Werte gleiten über die Länge des Steps vom vorherigen Wert zum Ziel."
              : mono ? "Die Note gleitet in die nächste gespielte Note, ohne neuen Anschlag." : "Noten-Slide ist nur in Mono verfügbar."}
            onClick={() => change(step.trigless ? { slide: !step.slide } : { noteSlide: !step.noteSlide })}
          >
            SLIDE
          </button>
          <button type="button" className={`small-button ${step.accent ? "on" : ""}`} aria-pressed={step.accent}
            disabled={!step.on || step.trigless} title="Betont den Anschlag mit mehr Pegel, stärkerer Filterhüllkurve und kürzerem Filter-Decay."
            onClick={() => change({ accent: !step.accent })}>ACCENT</button>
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
      {dialog && retrigEditor}
    </div>
  );
  /** The shared time axis above the visible steps. */
  const timelineHeading = (
    <div
      className="timeline-heading"
      style={columns(pageUnits)}
      aria-label="Gemeinsames Zeitraster in Sechzehntelnoten"
    >
      {Array.from({ length: pageUnits / labelUnits }, (_, i) => startUnit + i * labelUnits).map((unit) => (
        <span
          key={unit}
          className={zoom > 1 && unit % BAR_UNITS === 0 ? "bar-start" : unit % (BAR_UNITS / 4) === 0 ? "beat-start" : ""}
          style={{ gridColumn: `${unit - startUnit + 1} / span ${labelUnits}` }}
        >
          {unit / 4 + 1}
        </span>
      ))}
    </div>
  );
  /** The step dialog (Shift + click, right click or NOTES). */
  const stepDialog = () => (
    <Modal
      title={`Track ${track + 1} · Step ${String(selectedStep + 1).padStart(2, "0")}`}
      subtitle="Note, Trig-Eigenschaften und Parameter-Locks bearbeiten"
      wide
      onClose={closeEditor}
    >
      <div className="step-dialog-switch">
        {euclidOn ? (
          <button
            type="button"
            className="small-button"
            disabled={!pattern.euclid?.pressed.includes(selectedStep)}
            title={editable
              ? "Euklid-Modus: Der Trig kommt vom Generator. Zurücksetzen verwirft seine eigenen Werte und Locks; er spielt dann wieder Note, Velocity und Gate aus EUCLID, und der zuvor an dieser Position gespeicherte Step ist wieder da."
              : "Euklid-Modus: An dieser Position setzt der Generator keinen Trig."}
            onClick={() => change({ on: false })}
          >
            <RotateCcw size={12} /> Zurücksetzen
          </button>
        ) : step.on ? (
          <button
            type="button"
            className="small-button"
            title="Trig entfernen. Der Step verliert dabei Note, Länge und Locks."
            onClick={() => change({ on: false })}
          >
            <Minus size={12} /> Entfernen
          </button>
        ) : (
          <button
            type="button"
            className="small-button on step-add"
            disabled={outside}
            title={outside ? "Der Step liegt hinter der Pattern-Länge. Zuerst LENGTH erhöhen." : "Note-Trig auf diesem Step setzen"}
            onClick={() => change({ on: true, trigless: false, slide: false, noteSlide: false, accent: false })}
          >
            <Plus size={12} /> Hinzufügen
          </button>
        )}
        <button
          type="button"
          className={`small-button ${copied ? "on" : ""}`}
          disabled={!step.on}
          title={step.on ? "Step kopieren: Note, Länge, Trig-Eigenschaften und Parameter-Locks" : "Ein leerer Step lässt sich nicht kopieren"}
          onClick={copyStep}
        >
          <Copy size={12} /> {copied ? "Kopiert" : "Step kopieren"}
        </button>
        <button
          type="button"
          className="small-button"
          disabled={!clip || outside || !editable}
          title={pasteTitle}
          onClick={pasteStep}
        >
          <ClipboardPaste size={12} /> Step einfügen
        </button>
        <span className="step-dialog-nav">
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
        </span>
      </div>
      {stepEditorView(true)}
      {!step.trigless && editable && <StepNotes key={`${track}:${selectedStep}`} step={step} span={selectedSpan} pattern={pattern}
        mono={project.tracks[track].patch.voiceMode === "mono"}
        onChange={change}
        onMemory={(chordMemory) => p.onPattern(track, { chordMemory })}
        onScale={slicePerKey(project.tracks[track].patch) ? undefined : (scale) => { p.onCheckpoint(); p.onPattern(track, { scale }); }}
        onPreview={() => p.onPreviewStep(track, step, selectedStep, selectedSpan)} />}
      {lockEditor}
    </Modal>
  );
  if (p.dock) {
    const t = project.tracks[track];
    return (
      <section ref={root} className="sequencer studio-panel keyboard-sequencer"
        aria-label={`Step-Sequencer · Track ${track + 1} · ${trackTitle(t)}`}>
        <div className="sequence-grid zoom-1">
          <div className="step-numbers">{timelineHeading}</div>
          <div className={`sequence-track selected ${t.mute ? "muted-track" : ""}`}
            style={{ "--step-color": t.color } as React.CSSProperties}>
            {lane(track, selectedWindow[0], selectedWindow[1], BAR_UNITS / pattern.division)}
          </div>
        </div>
        {canEdit && (editorOpen ? stepDialog() : <>
          {stepEditorView(false)}
          {/* One row of fixed height: the steps stay in place under the
              pointer, whatever the selected step holds. */}
          <div className="step-details">
            {markBar || <>
              <div className="lock-editor">
                <LockControls locks={step.locks} patch={t.patch} onSet={setLock} adding={false} />
                {!Object.keys(step.locks).length && <small>{p.lockMode
                  ? "Regler des Tracks bewegen: Der Wert gilt nur für diesen Step."
                  : "Keine Locks. P-LOCK einschalten und Regler des Tracks bewegen."}</small>}
              </div>
              {retrigEditor}
            </>}
          </div>
        </>)}
      </section>
    );
  }
  return (
    <section ref={root} className="sequencer studio-panel" id="workspace-panel-sequencer"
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
            <span className="tag">PATTERN {patternLabel(project.activePattern)}</span>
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
            <IconButton label={`Pattern ${patternLabel(project.activePattern)} aller Tracks kopieren`} onClick={p.onCopy}>
              <Copy size={14} />
            </IconButton>
            <IconButton
              label={`Pattern in ${patternLabel(p.cuedPattern ?? project.activePattern)} einfügen · ${editor === "step" ? "Step" : "Piano-Roll"}-Tracks`}
              disabled={!p.hasClipboard || !project.tracks.some((t) => t.mode === editor)}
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
            <div className="pattern-picker">
              <div className="pattern-bank" role="group" aria-label="Pattern-Speicher">
                {Array.from({ length: PATTERN_COUNT }, (_, i) => {
                  const label = patternLabel(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`${project.activePattern === i ? "selected" : ""} ${p.cuedPattern === i ? "cued" : ""}`}
                      aria-pressed={project.activePattern === i}
                      title={p.playing
                        ? changeBlocked && p.cuedPattern === i
                          ? `${BLOCKED_CHANGE} Shift + Klick wechselt sofort.`
                          : `${label} nach dem laufenden Pattern spielen. Shift + Klick wechselt sofort.`
                        : `Pattern ${label} wählen`}
                      onClick={(e) => p.onSelectPattern(i, e.shiftKey)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="pattern-bank-actions">
                <IconButton
                  label="Pattern aller Tracks duplizieren und den nächsten Slot überschreiben"
                  onClick={p.onDuplicatePattern}
                >
                  <CopyPlus size={14} />
                </IconButton>
                <div className="pattern-chain" role="group" aria-label="Pattern-Länge und Pattern-Kette">
                  <button type="button" aria-haspopup="dialog" aria-expanded={lengthSlot !== null}
                    title={`Pattern-Länge · ${patternLabel(project.activePattern)} einstellen`}
                    onClick={() => setLengthSlot(project.activePattern)}>
                    {lengthButton}
                  </button>
                  <button
                    type="button"
                    className={project.chainEnabled ? "selected" : ""}
                    aria-pressed={project.chainEnabled}
                    title={project.chainEnabled && changeBlocked ? BLOCKED_CHANGE
                      : "Pattern-Kette. Play spielt die Kette in Reihenfolge und wiederholt sie. Der Wechsel folgt der Pattern-Länge oder den Einstellungen im Spurmodus."}
                    onClick={() => p.onChain({ chainEnabled: !project.chainEnabled })}
                  >
                    CHAIN
                  </button>
                  <IconButton
                    label={`${patternLabel(p.cuedPattern ?? project.activePattern)} an die Kette anhängen`}
                    disabled={project.chain.length >= CHAIN_MAX}
                    onClick={() => p.onChain({ chain: [...project.chain, p.cuedPattern ?? project.activePattern] })}
                  >
                    <ListPlus size={14} />
                  </IconButton>
                  {project.chain.length > 0 && (
                    <ol>
                      {project.chain.map((entry, i) => (
                        <li key={i}>
                          <button
                            type="button"
                            className={i === p.chainPosition && entry === project.activePattern ? "playing" : ""}
                            title={`Position ${i + 1}: ${patternLabel(entry)}. Klicken entfernt den Eintrag.`}
                            aria-label={`Position ${i + 1}, ${patternLabel(entry)} entfernen`}
                            onClick={() => p.onChain({ chain: project.chain.filter((_, j) => j !== i) })}
                          >
                            {patternLabel(entry)}
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                  {project.chain.length > 0 && (
                    <IconButton label="Kette leeren" onClick={() => p.onChain({ chain: [] })}>
                      <X size={14} />
                    </IconButton>
                  )}
                </div>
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
                {lengthInput(project.activePattern)}
              </label>
              <Select
                label="Step-Auflösung"
                value={pattern.division}
                onChange={(v) => p.onPattern(track, { division: +v })}
              >
                {STEP_DIVISIONS.map((division) => (
                  <option key={division} value={division}>
                    {noteValueLabel(division)}
                  </option>
                ))}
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
              {editor === "step" && project.tracks[track].mode === "step" && <EuclidPanel track={track} pattern={pattern}
                onChange={(patch) => p.onEuclid(track, { patch })}
                onSwitch={(on, convert) => p.onEuclid(track, { on, convert })} />}
            </fieldset>
            {editor === "step" && (
              <div className="step-view" role="group" aria-label="Step-Ansicht">
                <IconButton
                  label={p.fold ? "Zoom ist in der Einzeltrack-Ansicht nicht aktiv" : "Horizontal herauszoomen: mehr Takte pro Zeile"}
                  disabled={p.fold || zoom >= MAX_STEP_ZOOM}
                  onClick={() => zoomTo(zoom + 1)}
                >
                  <Minus size={13} />
                </IconButton>
                <IconButton
                  label={p.fold ? "Zoom ist in der Einzeltrack-Ansicht nicht aktiv" : "Horizontal hineinzoomen: weniger Takte pro Zeile"}
                  disabled={p.fold || zoom <= 1}
                  onClick={() => zoomTo(zoom - 1)}
                >
                  <Plus size={13} />
                </IconButton>
                <IconButton
                  label={p.fold
                    ? "Einzeltrack-Ansicht beenden: wieder alle Tracks zeigen"
                    : `Nur Track ${track + 1} zeigen: alle ${MAX_STEPS} Steps in ${FOLD_ROWS} Reihen zu ${FOLD_STEPS}`}
                  active={p.fold}
                  className="step-fold-toggle"
                  onClick={() => p.setFold(!p.fold)}
                >
                  <FoldVertical size={13} />
                </IconButton>
              </div>
            )}
            {editor === "step" && !p.fold && (
              <StepPages page={pageIndex} last={lastPage} onPage={p.setPage}
                from={selectedWindow[0] + 1} to={Math.min(pattern.steps.length, selectedWindow[1])}
                title={`${zoom > 1 ? `Takte ${pageIndex * zoom + 1}–${(pageIndex + 1) * zoom}` : `Takt ${pageIndex + 1}`} · Steps des gewählten Tracks`} />
            )}
          </div>
          {editor === "piano" && (
            <>
              <PianoRoll
                key={`${track}:${project.activePattern}`}
                pattern={pattern}
                entry={p.pianoEntry}
                manualZoom={p.pianoZoom}
                onZoom={p.onPianoZoom}
                patch={project.tracks[track].patch}
                color={project.tracks[track].color}
                playing={
                  p.playing &&
                  (p.preview.state !== "playing" || p.preview.track === track)
                }
                playhead={() => playheads.get()[track]}
                playbackState={
                  p.preview.track === track ? p.preview.state : "stopped"
                }
                onPlay={() => p.onPlayTrack(track)}
                onPause={p.onPauseTrack}
                onStop={p.onStopTrack}
                onImportMidi={(onImported, files) => p.onImportMidi(track, onImported, files)}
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
              {p.fold ? (
                <div className="sequence-grid step-fold"
                  aria-label={`Track ${track + 1}: alle ${MAX_STEPS} Steps in ${FOLD_ROWS} Reihen zu ${FOLD_STEPS}`}>
                  <div className="step-numbers">
                    <span>{FOLD_STEPS} × {FOLD_ROWS} STEPS</span>
                    <div
                      className="timeline-heading"
                      style={columns(FOLD_STEPS * FOLD_UNITS)}
                      aria-label="Step in der Reihe"
                    >
                      {Array.from({ length: FOLD_STEPS }, (_, i) => (
                        <span key={i} className={i % Math.max(1, pattern.division / 4) === 0 ? "beat-start" : ""}
                          style={{ gridColumn: `${i * FOLD_UNITS + 1} / span ${FOLD_UNITS}` }}>
                          {i + 1}
                        </span>
                      ))}
                    </div>
                    <span />
                  </div>
                  {Array.from({ length: FOLD_ROWS }, (_, row) => {
                    const t = project.tracks[track], first = row * FOLD_STEPS;
                    return (
                      <div
                        className={`sequence-track selected fold-row ${t.mute ? "muted-track" : ""}`}
                        key={row}
                        style={{ "--step-color": t.color } as React.CSSProperties}
                      >
                        <div className="sequence-track-label fold-label"
                          title={`Track ${track + 1} · ${trackTitle(t)} · Steps ${first + 1}–${first + FOLD_STEPS}`}>
                          <i />
                          <span>{first + 1}–{first + FOLD_STEPS}</span>
                          {row === 0 && <b>{trackTitle(t)}</b>}
                        </div>
                        {lane(track, first, first + FOLD_STEPS, FOLD_UNITS)}
                        {row === 0 ? trackSwitches(track) : <span />}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={`sequence-grid zoom-${zoom}`}>
                  <div className="step-numbers">
                    <span>TRACK / TRIG</span>
                    {timelineHeading}
                    <span />
                  </div>
                  {project.tracks.map((t, ti) => {
                    const pat = t.patterns[project.activePattern];
                    const [first, until] = stepWindow(pat);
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
                        {lane(ti, first, until, BAR_UNITS / pat.division)}
                        {trackSwitches(ti)}
                      </div>
                    );
                  })}
                </div>
              )}
              {canEdit &&
                (editorOpen ? (
                  stepDialog()
                ) : (
                  <>
                    {markBar}
                    {stepEditorView(false)}
                    {retrigEditor}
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
      {lengthSlot !== null && timingDialog(lengthSlot)}
    </section>
  );
}
