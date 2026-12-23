import { ModulationProvider } from "./modulation-ui";
import { appendModulation, ParameterMenuProvider } from "./parameter-menu";
import InstrumentRack from "./InstrumentRack";
import TrackRelations from "./TrackRelations";
import { getParameter, parameterEdits, PARAMETER_REGISTRY, setParameters, withLocks } from "./parameters";
import { defaultPanelValues, randomPanelValues } from "./panel-random";
import type { RandomPanel } from "./panel-random";
import { normalizeTrackSampleLocks } from "./model";
import { enginePatchEdits, lengthChoice, needsEngineWorklet, playsTables, sampleSliceSelection } from "./engine-config";
import { filterPatchEdits, needsAdvancedFilter } from "./filter-config";
import { FM_ALGORITHMS, randomizeFmPatch, fmPatchEdits } from "./fm-config";
import { randomizeKickPatch } from "./kick-config";
import { randomizeSnarePatch } from "./snare-config";
import { randomizeHatPatch } from "./hat-config";
import { isElektronEngine, patchSamplePayloads, randomizeElektronPatch } from "./elektron-config";
import MasterFX from "./MasterFX";
import { TrackPlayback } from "./track-playback";
import type { TrackPlaybackState } from "./track-playback";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import DebugPanel from "./DebugPanel";
import { debugMonitor } from "./debug-monitor";
import { audioBufferLead, midiOutputTime } from "./audio-timing";
import { playheads, usePlayhead } from "./playheads";
import {
  ArrowDownToLine,
  ArrowRight,
  AudioLines,
  Bug,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleHelp,
  Download,
  FilePlus2,
  FolderOpen,
  Headphones,
  Keyboard as KeyboardIcon,
  Grid2X2,
  Layers3,
  LoaderCircle,
  Pause,
  Play,
  PlugZap,
  Power,
  Radio,
  RotateCcw,
  Save,
  Search,
  Settings2,
  SlidersHorizontal,
  Square,
  Undo2,
  Redo2,
  Upload,
  Volume2,
  Waves,
  X,
} from "lucide-react";
import {
  IconButton,
  TempoInput,
  Keyboard,
  KeyboardPanel,
  LevelMeter,
  Modal,
  Scope,
  Select,
  SettingsSegments,
  Waveform,
} from "./components";
import Instrument from "./Instrument";
import Sequencer, { StepPages, lastStepPage } from "./Sequencer";
import type { StepClip, StepsClip } from "./Sequencer";
import type { PianoLength, StepRecordAdvance, StepRecordLength } from "./PianoRoll";
import { activeChain, makeNote, migrateToSteps, patternTicks, patternTiming, resizePatternSlot, stepHits, stepsToNotes, withPattern } from "./sequence";
import { generateNotes, resolvePianoLength, slicePerKey } from "./piano-tools";
import type { MigrationReport, PatternEdit } from "./sequence";
import { SynthEngine, Transport, exportPlugins, playedPatch, renderProject } from "./audio";
import { CHORD_INPUT_DEFAULT, expandKey, sanitizeChordInput, scaleLabel } from "./chords";
import type { ChordInput } from "./chords";
import { ChordInputControls } from "./ChordInput";
import { ScaleControls } from "./ScaleControls";
import { jam, performed } from "./performance";
import { jamControls } from "./performance-controls";
import { setupOf } from "./performance-model";
import Performance, { JamLight } from "./PerformanceView";
import { effectiveSwing } from "./swing";
import { lfoParameterId } from "./lfo-migration";
import { MidiController } from "./midi";
import {
  TRACK_COUNT,
  TRACK_LABEL_MAX,
  RELATION_KINDS,
  relationSources,
  relationTargets,
  MAX_STEPS,
  MASTER_LENGTH_MAX,
  MAX_STEP_NOTES,
  MAX_PIANO_NOTES,
  editStep,
  makeEuclid,
  replaceSteps,
  patternTimeline,
  playedPattern,
  setEuclid,
  stepEditable,
  endlessLength,
  refreshEndlessLengths,
  playedStepNotes,
  KEYBOARD_KEYS,
  KEYBOARD_OCTAVE_MAX,
  KEYBOARD_OCTAVE_MIN,
  SCALES,
  ENGINES,
  LOCK_PARAMS,
  PARAMS,
  PATTERN_COUNT,
  PRESETS,
  PROJECT_VERSIONS,
  clamp,
  clone,
  encodeWav,
  layeredTracks,
  makeProject,
  makeStep,
  patternLabel,
  resizePattern,
  stepAtPosition,
  sanitizePatch,
  sanitizeProject,
} from "./model";
import type { EditorMode, FxSlot, MasterFx, MidiTarget, Param, Patch, Pattern, PatternLengthEdit, PatternSettings, PianoNote, Project, Step, TempSave, Track } from "./model";
import { download, fileData, readStored, readStoredMany, writeRevisioned, writeStored } from "./storage";
import Sampling from "./Sampling";
import type { SampleEditRequest } from "./Sampling";
import SamplesDialog from "./SamplesDialog";
import MidiImport from "./MidiImport";
import WavetableDialog from "./WavetableDialog";
import type { WavetableDraft } from "./WavetableDialog";
import { exportWavetable, importWavetable, recipeWavetable } from "./wavetable-library";
import { WAVETABLE_RECIPES } from "./wavetable-recipes";
import { loadWavetable, retryWavetables } from "./wavetable-store";
import type { MidiPreview } from "./MidiImport";
import type { PickedFile } from "./midi-packs";
import type { SampleChanges, SamplesRequest } from "./sample-actions";
import { sampleEngine, samplePatch } from "./sample-patch";
import { AudioRecordButton, AudioRecordingSettings } from "./AudioRecording";
import { AudioRecording } from "./audio-recording";
import { AUDIO_RECORDING_HELP, PATTERN_BANK_HELP, PATTERN_LENGTH_HELP, TEMP_SAVE_HELP } from "./help-content";
import { AudioOutputSetting, applyAudioOutput, createAudioContext, playsOn } from "./AudioOutput";
import { PluginSettings } from "./PluginSettings";
import { SampleSettings } from "./SampleSettings";
import { migrateSendId } from "./model";
import { loadedPlugin, startPluginHost, usePluginHost } from "./plugin-host";
import { MASTER_RESONATOR_ID } from "./plugin-api";
import type { MasterPluginTarget } from "./master-audio";
import { HostedPluginWindow, PatternShortcutContext } from "./PluginWindow";
import { FX_SLOT_TITLES } from "./FxRack";
const pluginVersion = (id: string) => loadedPlugin(id)?.manifest.version;
import { ensurePluginParameter, pluginParameterId, pluginParameterMeta } from "./plugin-parameters";
import { adoptAudio, audioDataUrl, backupBeforeAdoption, isAudioRef, MissingAudioError, openAudioStore, readAudio, storeAudio } from "./sample-store";
import { addProjectSamples, addProjectWavetables, missingNames, OWN_PREFIX, patchAudio, projectAudio, removeProjectSamples, replacePatchAudio, replaceProjectAudio } from "./project-samples";
import type { ProjectSample, ProjectWavetable, SampleEngine } from "./project-samples";
import { listCustomSamples } from "./sample-recorder";
import { isPhaseSample, startPhaseFolder, usePhaseFolder } from "./phase-folder";
import { readSampleFile } from "./sample-files";
import { readLibraryAudio } from "./sample-library";
import type { CustomSample } from "./sample-recorder";
import type { VoiceBankWriter } from "./voice-model";

type ModalName =
  | "library"
  | "midi"
  | "project"
  | "help"
  | "export"
  | "settings"
  | "preset"
  | null;
type Binding = { cc: number; track: number; param: MidiTarget; legacyPeak?: boolean; legacyRetrigger?:boolean };
/** A MIDI note held (or held by the pedal): where it plays and where it came from. */
type MidiHeld = { track: number; note: number; port: string; channel: number };
const midiKey = (port: string, channel: number, note?: number) => JSON.stringify(note === undefined ? [port, channel] : [port, channel, note]);
/** Audio buffer size, chosen via the AudioContext latency hint. */
const LATENCY_MODES = [
  { id: "interactive", latencyHint: "interactive", label: "Niedrig", hint: "Rund 10 ms Puffer für direktes Spielgefühl. Bei hoher Last sind Aussetzer möglich." },
  { id: "balanced", latencyHint: 0.04, fallback: "balanced", label: "Ausgewogen", hint: "Rund 40 ms Puffer für mehr Spielraum bei Lastspitzen." },
  { id: "playback", latencyHint: 0.1, fallback: "playback", label: "Stabil", hint: "Rund 100 ms Puffer gegen Knistern und Aussetzer. Live-Spiel reagiert spürbar später." },
  { id: "large", latencyHint: 0.2, fallback: "playback", label: "Groß", hint: "Rund 180 ms Puffer für dichte Projekte. Live-Spiel reagiert deutlich später." },
] as const;
type LatencyMode = (typeof LATENCY_MODES)[number]["id"];
/** Octave down and up: Q and W. */
const OCTAVE_DOWN = "KeyQ", OCTAVE_UP = "KeyW";
/** Previous and next trig in P-LOCK (Shift: any step): the free keys at both
 * ends of the black key row (A and Ä on a German keyboard, A and ' on an
 * English one). */
const STEP_BACK = "KeyA", STEP_NEXT = "Quote";
const WORKSPACES = [
  { id: "synthesizer", label: "Synthesizer", icon: AudioLines },
  { id: "sequencer", label: "Sequencer", icon: Layers3 },
  { id: "performance", label: "Performance", icon: Grid2X2 },
  { id: "master", label: "Master FX", icon: SlidersHorizontal },
] as const;
type Workspace = (typeof WORKSPACES)[number]["id"];

/** The title bar's trig counter: it alone follows the playhead. */
function TrigPosition({ track }: { track: number }) {
  const head = usePlayhead(track);
  return <span>{String(Math.max(0, head) + 1).padStart(2, "0")}</span>;
}
const missingAudioMessage = (names: string[]) =>
  `Audio fehlt: ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` und ${names.length - 5} weitere` : ""}. Diese Samples bleiben stumm, bis sie neu geladen werden.`;
function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** Largest project file "Open project" accepts: a browser reads a file as one
 * text of at most 512 MB. */
const MAX_PROJECT_FILE_MB = 400;
const DEFAULT_OCTAVE = 3;
const DEFAULT_PIANO_LENGTH = { pianoLength: 1, lastNumericLength: 1 };
/** A track's pattern on a clipboard, with the mode it was written in. */
type CopiedPattern = { pattern: Pattern; mode: EditorMode };

export default function App() {
  const [project, setProject] = useState<Project>(makeProject),
    [track, setTrack] = useState(0),
    [tab, setTab] = useState("synth"),
    [view, setView] = useState<Workspace>(
      "synthesizer",
    ),
    [selectedPosition, setSelectedStep] = useState(0),
    [page, setPage] = useState(0),
    /** The keyboard panel shows the track's steps, and on which page. */
    [keyboardSteps, setKeyboardSteps] = useState(false),
    [keyboardPage, setKeyboardPage] = useState(0),
    [modal, setModal] = useState<ModalName>(null);
  // Effect plugins: the remembered folder loads at start if the browser still
  // grants it. The whole studio re-renders when plugins change (catalogs,
  // panels).
  const pluginHost = usePluginHost();
  useEffect(() => { void startPluginHost(); }, []);
  /** The open window of a plugin's own interface (PLG-02): the master's
   * resonator slot, a send (PLG-07/PLG-08) or a Track FX slot of a track. */
  const [pluginWindow, setPluginWindow] = useState<MasterPluginTarget | { trackId: number; slot: FxSlot }>();
  /** The Custom sample library (recordings), see sample-recorder.ts. */
  const [customSamples, setCustomSamples] = useState<CustomSample[]>([]);
  const phaseFolder = usePhaseFolder();
  const librarySamples = useMemo(() => phaseFolder.permission === "granted" ? [...phaseFolder.samples, ...customSamples] : customSamples,
    [phaseFolder.permission, phaseFolder.samples, customSamples]);
  const [sampleRequest, setSampleRequest] = useState<SampleEditRequest | null>(null);
  const dialogEdit = useRef<{ request: SampleEditRequest; session: number; current: () => boolean } | undefined>(undefined);
  const [samplesDialog, setSamplesDialog] = useState<{ request: SamplesRequest; session: number; trackId?: number }>();
  const closeSamples = useCallback(() => {
    const edit = dialogEdit.current;
    if (edit) {
      dialogEdit.current = undefined;
      setSampleRequest(current => current === edit.request ? null : current);
    }
    setSamplesDialog(undefined);
  }, []);
  /** The MIDI import, for the pattern it was opened from. */
  const [midiImport, setMidiImport] = useState<{ track: number; slot: number; files?: Promise<PickedFile[]>;
    onImported: (notes: PianoNote[], message: string) => void }>();
  /** Its preview plays in place of the pattern, the project stays as it is.
   * `solo`: the track alone, as the sequencer is stopped. */
  const auditionRef = useRef<{ track: number; slot: number; solo: boolean; preview: MidiPreview } | null>(null);
  const auditionRequest = useRef(0);
  const [auditioning, setAuditioning] = useState(false);
  const samplePicks = useRef(new Map<string, { value: string; session: number }>());
  const [wavetableOpen, setWavetableOpen] = useState(false);
  const closeWavetables = useCallback(() => setWavetableOpen(false), []);
  const wavetableDraft = useRef<WavetableDraft>(undefined);
  /** The table from a PHASE engine that is being computed, and for which track. */
  const [computingTable, setComputingTable] = useState<{ track: number; name: string }>();
  useEffect(() => {
    let current = true;
    void startPhaseFolder();
    void listCustomSamples().then((list) => { if (current) setCustomSamples(list); }).catch(() => undefined);
    return () => { current = false; };
  }, []);
  const selectedStep = stepAtPosition(
    // As shown: with the Euclidean sequencer every position is a step.
    project.tracks[track].mode === "step" ? playedPattern(project.tracks[track].patterns[project.activePattern]) : project.tracks[track].patterns[project.activePattern], selectedPosition,
  ).index;
  const [hold, setHold] = useState(false);
  const holdRef = useRef(false);
  const latchedNotes = useRef(new Map<string, { note: number; track: number; sendMidi: boolean }>());
  const previewRef = useRef<TrackPlayback | null>(null);
  const [preview, setPreview] = useState<TrackPlaybackState>({ track: -1, state: "stopped" });
  const [playing, setPlaying] = useState(false),
    [audioReady, setAudioReady] = useState(false),
    [debugOpen, setDebugOpen] = useState(false),
    [audioBusy, setAudioBusy] = useState(false),
    [recording, setRecording] = useState(false),
    [lockMode, setLockMode] = useState(false),
    [fill, setFill] = useState(false);
  const [octave, setOctave] = useState(DEFAULT_OCTAVE),
    [activeNotes, setActiveNotes] = useState(new Set<number>()),
    [keyboardVisible, setKeyboardVisible] = useState(true),
    [keyboardCompact, setKeyboardCompact] = useState(false),
    [toast, setToast] = useState(""),
    [saveState, setSaveState] = useState<"saved" | "saving" | "error" | "conflict">("saved"),
    [loaded, setLoaded] = useState(false);
  const [userPresets, setUserPresets] = useState<Patch[]>([]),
    [search, setSearch] = useState(""),
    [engineFilter, setEngineFilter] = useState("all"),
    [clipboard, setClipboard] = useState<{ source: number; tracks: CopiedPattern[] } | null>(null),
    [undoAvailable, setUndoAvailable] = useState(false);
  const [midiConnected, setMidiConnected] = useState(false),
    [midiError, setMidiError] = useState(""),
    [midiVersion, setMidiVersion] = useState(0),
    [externalClock, setExternalClock] = useState(false),
    [midiLearn, setMidiLearn] = useState<{
      track: number;
      param: MidiTarget;
    } | null>(null),
    [bindings, setBindings] = useState<Binding[]>([]);
  /** While the sequencer runs: the pattern selected to follow the playing
   * one, and the playing entry of the pattern chain. */
  const [cuedPattern, setCuedPattern] = useState<number | null>(null),
    [chainPosition, setChainPosition] = useState(-1);
  const [exportBars, setExportBars] = useState(4),
    [rendering, setRendering] = useState(false),
    /** A new project waiting for the answer whether to save the current one. */
    [pendingNew, setPendingNew] = useState<"presets" | "empty" | null>(null),
    [studioResetCount, setStudioResetCount] = useState(0),
    [audioInfo, setAudioInfo] = useState({ sampleRate: 0, latency: 0 }),
    [latencyMode, setLatencyMode] = useState<LatencyMode>("interactive"),
    [audioOutput, setAudioOutput] = useState("");
  const [presetName, setPresetName] = useState("");
  const [redoAvailable, setRedoAvailable] = useState(false);
  const [noteClipboard, setNoteClipboard] = useState<PianoNote[]>([]);
  const [{ pianoLength, lastNumericLength }, setPianoEntryLength] = useState<{
    pianoLength: PianoLength;
    lastNumericLength: number;
  }>(DEFAULT_PIANO_LENGTH);
  const setPianoLength = (length: PianoLength) => {
    setPianoEntryLength((previous) => ({
      pianoLength: length,
      lastNumericLength: length === "inf" ? previous.lastNumericLength : length,
    }));
  };
  const [stepRecordLength, setStepRecordLength] = useState<StepRecordLength>("length");
  const [stepRecordAdvance, setStepRecordAdvance] = useState<StepRecordAdvance>("step");
  const pianoEntryRef = useRef({ pianoLength, lastNumericLength, stepRecordLength, stepRecordAdvance });
  pianoEntryRef.current = { pianoLength, lastNumericLength, stepRecordLength, stepRecordAdvance };
  // Keep the manual Piano Roll zoom for each track and pattern across editor switches.
  const [pianoZooms, setPianoZooms] = useState<Partial<Record<string, number | null>>>({});
  // Step-sequencer view and step clipboard: kept while switching tabs, never
  // saved with the project.
  const [stepZoom, setStepZoom] = useState(1);
  const [stepFold, setStepFold] = useState(false);
  const [stepClipboard, setStepClipboard] = useState<StepClip | null>(null);
  const [stepsClipboard, setStepsClipboard] = useState<StepsClip | null>(null);
  // The rack's track clipboards: a track's sound, or its active pattern.
  const [soundClipboard, setSoundClipboard] = useState<{ patch: Patch; name: string; track: number } | null>(null);
  const [sequenceClipboard, setSequenceClipboard] = useState<CopiedPattern & { track: number; source: number; engine: string } | null>(null);
  const [migration, setMigration] = useState<{ track: number; patterns: Pattern[]; reports: MigrationReport[] } | null>(null);
  const migrationRef = useRef(migration);
  migrationRef.current = migration;
  const closeMigration = useCallback(() => setMigration(null), []);
  /** Jumps to another step (A and Ä keys) while P-LOCK is on. */
  const jumpStepRef = useRef<((direction: 1 | -1, every: boolean) => void) | null>(null);
  const redoRef = useRef<Project[]>([]);
  const recordedNotes = useRef(new Map<string, { id: string; track: number; pattern: number; absolute: number; time: number; unit: number; live: boolean; fixed: boolean }>());
  /** Step recording of a chord: notes played together go onto one step. The
   * step the first note set stays open while any of them is held (live: for
   * that step or 80 ms). */
  const chordCapture = useRef<{ track: number; pattern: number; index: number; held: Set<number>; time: number; masterPhase?: number } | null>(null);
  /** The keyboard's chord mode (Digitone II KEYBOARD SETUP). */
  const [chordInput, setChordInput] = useState<ChordInput>(CHORD_INPUT_DEFAULT);
  const chordInputRef = useRef(chordInput);
  chordInputRef.current = chordInput;
  /** Keys held by the player and the notes each plays; notes several keys
   * share sound until the last of them is released. */
  const keyChords = useRef(new Map<string, number[]>()), noteHolds = useRef(new Map<string, number>());
  const pendingNotes = useRef(new Map<string, symbol>());
  const playRequest = useRef(0);
  const audioInit = useRef<Promise<SynthEngine> | null>(null);
  const clockTimes = useRef<number[]>([]);
  const engineRef = useRef<SynthEngine | null>(null),
    transportRef = useRef<Transport | null>(null),
    midiRef = useRef(new MidiController()),
    projectRef = useRef(project),
    trackRef = useRef(track),
    recordRef = useRef(recording),
    octaveRef = useRef(octave),
    modalRef = useRef(modal),
    learnRef = useRef(midiLearn),
    bindingsRef = useRef(bindings),
    externalRef = useRef(externalClock),
    latencyRef = useRef(latencyMode),
    outputRef = useRef(audioOutput),
    viewRef = useRef(view),
    fillRef = useRef(fill),
    cuedRef = useRef(cuedPattern);
  const toastTimer = useRef<number | undefined>(undefined),
    undoRef = useRef<Project[]>([]),
    keyboardHeld = useRef(new Map<string, { note: number; track: number }>()),
    // Per input port, channel and note (see midiKey): two devices playing
    // the same note keep their own note-off, and an unplugged one releases
    // only its own notes and pedal.
    midiHeld = useRef(new Map<string, MidiHeld>()),
    sustainRef = useRef(new Set<string>()),
    deferredNotes = useRef(new Map<string, MidiHeld>()),
    liveVoices = useRef(new Map<number, number>());
  /** Local saving (see storeProject): the stored revision this tab read or
   * wrote last, the project object stored then, and the saves in order. */
  const revisionRef = useRef<string | undefined>(undefined),
    storedRef = useRef<Project | null>(null),
    saveChain = useRef<Promise<unknown>>(Promise.resolve());
  /** The project that is open, as a number given when it was opened (start,
   * file, new, demo): an operation that waits (a sample load) writes only
   * into the project it started in. Undo and redo return to the number of
   * the project they restore (`snapshotSession`), so undoing back past an
   * opened project counts as a switch, an ordinary undo does not. */
  const projectSession = useRef(0),
    sessionCounter = useRef(0),
    snapshotSession = useRef(new WeakMap<Project, number>()),
    sessionTempSaves = useRef(new Map<number, Project["tempSaves"]>()),
    importRequest = useRef(0);
  const switchProjectSession = (next: number) => {
    sessionTempSaves.current.set(projectSession.current, projectRef.current.tempSaves);
    // Keep banks only as long as a history entry can reopen their session.
    const retained = new Set([next, ...undoRef.current.map(p => snapshotSession.current.get(p)),
      ...redoRef.current.map(p => snapshotSession.current.get(p))]);
    for (const session of sessionTempSaves.current.keys())
      if (!retained.has(session)) sessionTempSaves.current.delete(session);
    projectSession.current = next;
    importRequest.current++;
    setPianoZooms({});
    samplePicks.current.clear();
    setComputingTable(undefined);
    wavetableDraft.current = undefined;
    closeWavetables();
    closeSamples();
    closeMidiImport();
    jamControls.forget();
  };
  const newProjectSession = () => switchProjectSession(++sessionCounter.current);
  /** A history entry shares immutable project data and owns its session key. */
  const snapshot = () => {
    const { tempSaves: _, ...project } = projectRef.current;
    snapshotSession.current.set(project, projectSession.current);
    return project;
  };
  /** Opens an undo or redo snapshot: its project and its session. */
  const restoreSnapshot = (p: Project) => {
    const restored = snapshotSession.current.get(p) ?? projectSession.current;
    const sameSession = restored === projectSession.current;
    if (sameSession) samplePicks.current.clear();
    else switchProjectSession(restored);
    const next = { ...p, tempSaves: sameSession ? projectRef.current.tempSaves : sessionTempSaves.current.get(restored) };
    projectRef.current = next;
    setProject(next);
  };
  /** Counts DA_VOICE preview requests (see onVoicePreview). */
  const voicePreview = useRef(0);
  projectRef.current = project;
  trackRef.current = track;
  recordRef.current = recording;
  octaveRef.current = octave;
  modalRef.current = modal;
  learnRef.current = midiLearn;
  bindingsRef.current = bindings;
  externalRef.current = externalClock;
  viewRef.current = view;
  fillRef.current = fill;
  cuedRef.current = cuedPattern;
  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 750);
  }, []);
  const [audioRecording] = useState(() => new AudioRecording(notify));
  useEffect(() => audioRecording.load(), [audioRecording]);
  const checkpoint = useCallback(() => {
    redoRef.current = [];
    setRedoAvailable(false);
    undoRef.current.push(snapshot());
    if (undoRef.current.length > 20) undoRef.current.shift();
    setUndoAvailable(true);
  }, []);
  const updateProject = useCallback(
    (fn: (p: Project) => Project, patternSlot?: number) => {
      const previous = projectRef.current, proposed = fn(previous);
      const tracks = proposed.tracks === previous.tracks ? previous.tracks : proposed.tracks.map((track, i) => {
        const before = previous.tracks[i];
        if (track === before) return track;
        const patterns = track.patterns === before.patterns ? track.patterns : track.patterns.map((pattern, j) => {
          const old = before.patterns[j];
          if (pattern.notes === old.notes && pattern.length === old.length) return pattern;
          const notes = refreshEndlessLengths(pattern.notes, pattern.length);
          return notes === pattern.notes ? pattern : { ...pattern, notes };
        });
        const adjusted = patterns.every((pattern, j) => pattern === track.patterns[j]) ? track : { ...track, patterns };
        const normalized = normalizeTrackSampleLocks(adjusted, before, patternSlot);
        // Any edit of the sound ends a slot's untouched state, see isFreeTrack().
        return normalized.pristine && normalized.patch !== previous.tracks[i]?.patch
          ? { ...normalized, pristine: false } : normalized;
      });
      const next = { ...proposed, tracks };
      projectRef.current = next;
      setProject(next);
      redoRef.current = [];
      setRedoAvailable(false);
    },
    [],
  );
  const savePattern = useCallback(() => {
    if (migrationRef.current) return;
    const p = projectRef.current, slot = p.activePattern;
    const saved: TempSave = clone({
      tracks: p.tracks.map(({ patterns, patch, mode, relations }) => ({ pattern: patterns[slot], patch, mode, relations })),
      settings: p.patternSettings[slot],
      swing: p.swing,
      swingResolution: p.swingResolution,
      masterFx: p.masterFx,
    });
    const tempSaves = Array.from({ length: PATTERN_COUNT }, (_, i) => i === slot ? saved : p.tempSaves?.[i] ?? null);
    const next = { ...p, tempSaves };
    projectRef.current = next;
    setProject(next);
    notify(`Pattern ${patternLabel(slot)} temporär gesichert.`);
  }, [notify]);
  const reloadPattern = useCallback(() => {
    if (migrationRef.current) return;
    const p = projectRef.current, slot = p.activePattern, saved = p.tempSaves?.[slot];
    if (!saved) {
      notify(`Pattern ${patternLabel(slot)}: keine temporäre Sicherung.`);
      return;
    }
    const { tracks, settings, swing, swingResolution, masterFx } = clone(saved);
    checkpoint();
    transportRef.current?.reloadEndless();
    // Apply as a live edit. The transport keeps its cursors and queued finite notes.
    updateProject((p) => ({
      ...p, swing, swingResolution, masterFx,
      patternSettings: p.patternSettings.map((current, i) => i === slot ? settings : current),
      tracks: p.tracks.map((track, i) => {
        const { pattern, patch, mode, relations } = tracks[i];
        return { ...track, patch, mode, relations, patterns: track.patterns.map((current, j) => j === slot ? pattern : current) };
      }),
    }), slot);
    const length = tracks[trackRef.current].pattern.length;
    setSelectedStep((position) => Math.min(position, length - 1));
    notify(`Pattern ${patternLabel(slot)} neu geladen.`);
  }, [checkpoint, notify, updateProject]);
  const patternShortcut = useCallback((e: KeyboardEvent) => {
    if ((e.code !== "KeyT" && e.code !== "KeyR") || e.ctrlKey || e.metaKey || e.altKey || e.repeat || migrationRef.current) return;
    const el = e.composedPath()[0] as HTMLElement | undefined;
    if (el?.isContentEditable || el?.closest?.('textarea,input:not([type="range"],[type="checkbox"],[type="radio"],[type="button"])')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === "KeyT") savePattern();
    else reloadPattern();
  }, [savePattern, reloadPattern]);
  useEffect(() => {
    window.addEventListener("keydown", patternShortcut, true);
    return () => window.removeEventListener("keydown", patternShortcut, true);
  }, [patternShortcut]);
  /** Stores the state of a master plugin, the resonator's or a send's
   * (window and panel knobs). */
  const storeMasterPlugin = useCallback((target: MasterPluginTarget, state: unknown) => {
    updateProject((p) => {
      if (target === "resonator") {
        const version = pluginVersion(MASTER_RESONATOR_ID);
        return { ...p, masterFx: { ...p.masterFx, resonator: { version: version ?? p.masterFx.resonator?.version ?? "", state } } };
      }
      const plugin = p.masterFx.sends[target].plugin;
      if (!plugin) return p;
      const sends = p.masterFx.sends.map((send, i) => i === target ? { ...send, plugin: { ...plugin, version: pluginVersion(plugin.id) ?? plugin.version, state } } : send) as MasterFx["sends"];
      return { ...p, masterFx: { ...p.masterFx, sends } };
    });
  }, [updateProject]);
  const changeMasterFx = useCallback((masterFx: MasterFx) => {
    updateProject((p) => ({ ...p, masterFx }));
  }, [updateProject]);
  const editedPatch = useCallback(
    (previous: Patch, partial: Partial<Patch>) => {
      const edits = enginePatchEdits(filterPatchEdits(partial), previous);
      const removesRoutes = partial.mods && partial.mods.length < previous.mods.length &&
        partial.mods.every((route) => previous.mods.includes(route)) && Object.keys(partial).length === 1;
      const next = { ...previous, ...edits };
      if (!removesRoutes && engineRef.current && !engineRef.current.combAvailable && (needsAdvancedFilter(next) || needsEngineWorklet(next))) {
        notify("Diese Klangfunktionen benötigen AudioWorklet über HTTPS oder localhost."); return;
      }
      return parameterEdits(previous, fmPatchEdits(previous, edits));
    }, [notify],
  );
  const changePatch = useCallback(
    (partial: Partial<Patch>, which = trackRef.current) => {
      const patch = editedPatch(projectRef.current.tracks[which].patch, partial);
      if (!patch) return;
      updateProject((p) => ({
        ...p,
        tracks: p.tracks.map((t, i) =>
          i === which ? { ...t, patch } : t,
        ),
      }));
    },
    [updateProject, editedPatch],
  );
  /** DA_VOICE renders and imports asynchronously, and the editor can close
   * meanwhile: the result goes to the track selected at the start, and only
   * while that track still has the bank it started from. */
  const bindVoiceBank = useCallback((): VoiceBankWriter => {
    const session = projectSession.current;
    const which = trackRef.current, base = projectRef.current.tracks[which]?.patch.voiceBank;
    return (next) => {
      const before = projectRef.current;
      // The editor may be closed by now: a toast also tells what happened.
      if (projectSession.current !== session || before.tracks[which]?.patch.voiceBank !== base) {
        notify("DA_VOICE: Ergebnis verworfen, die Voice-Bank wurde inzwischen geändert.");
        return false;
      }
      checkpoint();
      changePatch({ voiceBank: next }, which);
      if (projectRef.current === before) return false;
      if (which !== trackRef.current) notify(`DA_VOICE: Ergebnis in Track ${which + 1} übernommen.`);
      return true;
    };
  }, [checkpoint, changePatch, notify]);
  /** Edits one step; with the Euclidean sequencer only a generated trig
   * (see editStep). */
  const changeStep = useCallback(
    (which: number, index: number, partial: Partial<Step>, pattern?: number) => {
      updateProject((p) => ({
        ...p,
        tracks: p.tracks.map((t, i) =>
          i === which
            ? { ...t, patterns: t.patterns.map((pat, j) => (j === (pattern ?? p.activePattern) ? editStep(pat, index, partial) : pat)) }
            : t,
        ),
      }));
    },
    [updateProject],
  );
  const changeTrack = (which: number, partial: Partial<Track>) =>
    updateProject((p) => {
      let next = { ...p, tracks: p.tracks.map((t, i) => i === which ? { ...t, ...partial } : t) };
      // A replacement may restore a different Piano Roll length. In a
      // Pattern-mode slot the replacing track sets the length for all tracks.
      partial.patterns?.forEach((pattern, i) => {
        if (p.patternSettings[i].mode === "pattern" && pattern.length !== p.tracks[which].patterns[i].length)
          next = resizePatternSlot(next, i, pattern.length);
      });
      return next;
    });
  /** Changes the active pattern of a track: values, or a function of it. */
  const changePattern = (which: number, partial: Partial<Pattern> | PatternEdit) =>
    updateProject((p) => withPattern(p, which, p.activePattern, typeof partial === "function" ? partial : (pat) => ({ ...pat, ...partial })));
  const changePatternLength = (index: number, which: number, length: number, before?: readonly PatternLengthEdit[]) =>
    updateProject((p) => {
      if (p.patternSettings[index].mode === "pattern") return resizePatternSlot(p, index, length, before);
      return { ...p, tracks: p.tracks.map((t, i) => i === which
        ? { ...t, patterns: t.patterns.map((pat, j) => j === index ? resizePattern(pat, t.mode, length, before?.[i]) : pat) }
        : t) };
    });
  const editPatternTiming = (index: number, patch: Partial<Pick<PatternSettings, "masterLength" | "changeLength">>) =>
    updateProject((p) => ({
      ...p,
      patternSettings: p.patternSettings.map((settings, i) => i === index ? { ...settings, ...patch } : settings),
    }));
  const changePatternMode = (index: number, mode: PatternSettings["mode"]) => {
    if (projectRef.current.patternSettings[index].mode === mode) return;
    checkpoint();
    updateProject((p) => {
      const patternSettings = p.patternSettings.map((settings, i): PatternSettings => {
        if (i !== index) return settings;
        if (mode === "pattern") return { ...settings, mode };
        return { mode, masterLength: clamp(Math.ceil(patternTicks(p, index) / 2), 1, MASTER_LENGTH_MAX), changeLength: "off" };
      });
      const next = { ...p, patternSettings };
      return mode === "pattern"
        ? resizePatternSlot(next, index, p.tracks[trackRef.current].patterns[index].length)
        : next;
    });
  };
  const setParams = (values: Partial<Record<Param, number>>) => {
    // From the newest state, not the rendered one: a plugin window may set
    // several values in one gesture, and each must keep the locks before it.
    const project = projectRef.current;
    if (lockMode && project.tracks[track].mode === "step") {
      if (Object.keys(values).some((key) => !LOCK_PARAMS.includes(key as Param))) {
        notify(
          "Dieser Effekt verändert den Audiographen. Bitte außerhalb des P-Lock-Modus einstellen.",
        );
        return;
      }
      const pat = project.tracks[track].patterns[project.activePattern];
      if (!stepEditable(pat, selectedStep)) {
        notify("Im Euklid-Modus lassen sich nur generierte Trigs locken.");
        return;
      }
      const s = playedPattern(pat).steps[selectedStep];
      changeStep(track, selectedStep, {
        on: true,
        locks: { ...s.locks, ...values },
      });
    } else changePatch(values);
  };
  const setParam = (key: Param, value: number) => setParams({ [key]: value });
  /** While the notes of one chord key are released: their shared audio time,
   * so all of them end at the same moment (see keyUp). */
  const releaseAt = useRef<number | undefined>(undefined);
  const finishRecording = useCallback((key: string) => {
    const take = recordedNotes.current.get(key);
    if (!take) return;
    recordedNotes.current.delete(key);
    if (!take.fixed) {
      const context = engineRef.current?.context, now = releaseAt.current ?? context?.currentTime ?? take.time;
      const position = (previewRef.current?.state === "playing" ? previewRef.current.position(take.track, now) : null) ?? transportRef.current?.position(take.track, now);
      const pattern = context && audioBufferLead(context) ? position?.pattern : projectRef.current.activePattern;
      const elapsed = take.live && position && pattern === take.pattern
        ? position.absolute - take.absolute
        : (now - take.time) / take.unit;
      const duration = clamp(elapsed, .01, 256);
      updateProject((p) => ({ ...p, tracks: p.tracks.map((t) => t.id === take.track ? { ...t, patterns: t.patterns.map((pat, i) => i === take.pattern ? { ...pat,
        notes: pat.notes.map((n) => n.id === take.id ? { ...n, duration } : n),
      } : pat) } : t) }));
    }
    if (!take.live && ![...recordedNotes.current.values()].some((n) => n.track === take.track)) {
      const { pianoLength, lastNumericLength, stepRecordAdvance } = pianoEntryRef.current;
      const advanceLength = take.fixed ? pianoLength : lastNumericLength;
      const advance = stepRecordAdvance === "length" && advanceLength !== "inf" ? Math.max(1, Math.ceil(advanceLength)) : 1;
      const length = projectRef.current.tracks[take.track].patterns[take.pattern].length;
      setSelectedStep((selectedPosition + advance) % length);
    }
  }, [updateProject, selectedPosition]);
  const finishRecordingRef = useRef(finishRecording);
  finishRecordingRef.current = finishRecording;
  const releaseLiveNotes = useCallback(() => {
    for (const key of [...recordedNotes.current.keys()]) finishRecordingRef.current(key);
    for (const key of pendingNotes.current.keys()) {
      const [which, note] = key.split(":").map(Number);
      engineRef.current?.release(which, note);
    }
    midiRef.current.panic();
    latchedNotes.current.clear();
    pendingNotes.current.clear();
    keyboardHeld.current.clear();
    keyChords.current.clear();
    noteHolds.current.clear();
    chordCapture.current = null;
    midiHeld.current.clear();
    deferredNotes.current.clear();
    liveVoices.current.clear();
    sustainRef.current.clear();
    setActiveNotes(new Set());
  }, []);
  /** What plays: the project, or with the preview of the MIDI import in its
   * pattern. The same object until one of them changes, as playback compares. */
  const played = useRef<{ project: Project; audition: typeof auditionRef.current; result: Project } | null>(null);
  const auditionedProject = useCallback(() => {
    const project = projectRef.current, audition = auditionRef.current;
    if (!audition) return project;
    if (played.current?.project !== project || played.current.audition !== audition) {
      const { track, slot, solo, preview } = audition, heard = solo || project.activePattern === slot;
      const next = withPattern(project, track, slot, (pat) => ({ ...preview.edit(pat), pianoPlayback: preview.range }));
      played.current = { project, audition, result: { ...next, activePattern: solo ? slot : project.activePattern,
        tracks: next.tracks.map((t) => t.id === track && heard ? { ...t, mute: false, solo: next.tracks.some(({ solo }) => solo) } : t) } };
    }
    return played.current.result;
  }, []);
  /** The same with what the Performance view does to it at the moment. */
  const playedProject = useCallback(() => performed(auditionedProject(), jam.get()), [auditionedProject]);
  /** Also drops a preview that still waits for the audio to start. */
  const clearAudition = useCallback(() => {
    auditionRequest.current++;
    auditionRef.current = played.current = null;
    setAuditioning(false);
  }, []);
  /** Swaps what a track plays while the sequencer runs. Another pattern plays on. */
  const swapAudition = useCallback(({ track, slot }: { track: number; slot: number }) => {
    const engine = engineRef.current!, heard = projectRef.current.activePattern === slot;
    if (heard) for (const id of layeredTracks(playedProject().tracks, track)) engine.panic(id);
    engine.update(playedProject());
    if (heard) transportRef.current!.exchangeNotes(track);
  }, [playedProject]);
  const endAudition = useCallback(() => {
    const audition = auditionRef.current;
    clearAudition();
    if (!audition) return;
    if (audition.solo) previewRef.current?.stop();
    else if (transportRef.current?.running) swapAudition(audition);
  }, [clearAudition, swapAudition]);
  const closeMidiImport = useCallback(() => {
    endAudition();
    setMidiImport(undefined);
  }, [endAudition]);
  const stop = useCallback(() => {
    clearAudition();
    releaseLiveNotes();
    playRequest.current++;
    transportRef.current?.stop();
    previewRef.current?.stop();
    jam.halt();
    engineRef.current?.panic();
    engineRef.current?.restore(playedProject());
    setPlaying(false);
    setCuedPattern(null);
    playheads.clear();
    // Stop returns to the top: step recording (Live Rec while stopped)
    // starts again at step 1, not after the last recorded step.
    setSelectedStep(0);
    setPage(0);
    setKeyboardPage(0);
  }, [clearAudition, playedProject, releaseLiveNotes]);
  /** A finished sample take stops the sequencer and a playing piano track;
   * the take is complete before, so the stop is not in the recording. */
  const stopAfterSampling = useCallback(() => {
    if (transportRef.current?.running || previewRef.current?.state === "playing") stop();
  }, [stop]);
  /** Like stop, but Play (or MIDI Continue) resumes at the playheads. */
  const pause = useCallback(() => {
    clearAudition();
    releaseLiveNotes();
    playRequest.current++;
    transportRef.current?.pause();
    jam.halt();
    engineRef.current?.panic();
    engineRef.current?.restore(playedProject());
    setPlaying(false);
    setCuedPattern(null);
  }, [clearAudition, playedProject, releaseLiveNotes]);
  /** Releases the audio context and everything that runs on it. */
  const closeAudio = useCallback(() => {
    audioRecording.interruptAudio();
    const context = engineRef.current?.context;
    clearAudition();
    transportRef.current?.stop();
    previewRef.current?.stop(false);
    jam.halt();
    releaseLiveNotes();
    engineRef.current?.dispose();
    if (context instanceof AudioContext) {
      // Its asynchronous "closed" state must not overwrite a newer context.
      context.onstatechange = null;
      void context.close();
    }
    engineRef.current = null;
    transportRef.current = null;
    previewRef.current = null;
    setAudioReady(false);
  }, [audioRecording, clearAudition, releaseLiveNotes]);
  const ensureAudio = useCallback(() => {
    if (audioInit.current) return audioInit.current;
    if (!engineRef.current || engineRef.current.context.state !== "running")
      setAudioBusy(true);
    const initialize = async () => {
      if (!engineRef.current || engineRef.current.context.state === "closed") {
        // The chosen output plays from the start, see createAudioContext().
        const output = outputRef.current;
        const mode = LATENCY_MODES.find(({ id }) => id === latencyRef.current) ?? LATENCY_MODES[0];
        const context = createAudioContext(mode, output),
          engine = new SynthEngine(context),
          transport = new Transport(engine, playedProject);
        engineRef.current = engine;
        transportRef.current = transport;
        const preview = new TrackPlayback(engine, playedProject);
        previewRef.current = preview;
        preview.onState = (state) => {
          if (state.state === "stopped" && auditionRef.current?.solo) {
            clearAudition();
            engine.restore(playedProject());
          }
          setPreview(state);
          if (state.state === "stopped") playheads.clear(state.track);
        };
        preview.onSilence = releaseLiveNotes;
        preview.onPosition = (track, step) => playheads.set(track, step);
        engine.update(playedProject());
        jamControls.attach(transport);
        transport.onStep = (e) => playheads.set(e.track, e.step);
        transport.onPlaybackStart = audioRecording.transportStart;
        transport.onPlaybackStop = audioRecording.transportStop;
        // The editor follows the pattern that is heard. A switch is no edit:
        // it neither adds an undo step nor drops the redo history.
        transport.onPattern = (e) => {
          setChainPosition(e.chainPosition);
          setCuedPattern((cued) => (cued === e.pattern ? null : cued));
          if (projectRef.current.activePattern === e.pattern) return;
          const next = { ...projectRef.current, activePattern: e.pattern };
          projectRef.current = next;
          setProject(next);
          setLockMode(false);
        };
        transport.onClock = (status, time) => {
          const midi = midiRef.current;
          if (midi.clockOut && !externalRef.current)
            midi.send([status], status === 0xfc ? performance.now() : midiOutputTime(context, time));
        };
        transport.onSongPosition = (sixteenths, time) => {
          const midi = midiRef.current;
          if (midi.clockOut && !externalRef.current)
            midi.send([0xf2, sixteenths & 127, (sixteenths >> 7) & 127],
              midiOutputTime(context, time));
        };
        transport.onNote = (track, note, velocity, time, duration) => {
          const midi = midiRef.current;
          if (midi.access?.outputs.has(midi.output)) {
            const end = midi.scheduleNote(track, note, velocity, midiOutputTime(context, time), duration);
            if (end) return (at) => end(midiOutputTime(context, at));
          }
        };
        preview.onNote = transport.onNote;
        context.onstatechange = () =>
          setAudioReady(context.state === "running");
        setAudioInfo({
          sampleRate: context.sampleRate,
          latency: context.baseLatency,
        });
        // Resume within the user gesture, and share worklet/sample preparation
        // with simultaneous notes instead of exposing a half-ready engine.
        let outputNoted = false;
        const outputMissing = () => {
          if (outputNoted) return;
          outputNoted = true;
          notify("Das gewählte Audio-Ausgabegerät ist nicht verfügbar. Es spielt der System-Standard.");
        };
        // A device the context was created for but could not open leaves it
        // on the system default: its sinkId turns "" and it fires "error",
        // possibly only after the start below.
        if (output) context.addEventListener("error", () => { if (outputRef.current === output && !playsOn(context, output)) outputMissing(); });
        const [, , switched] = await Promise.all([context.resume(), engine.prepare(projectRef.current),
          output && !playsOn(context, output) ? applyAudioOutput(context, output) : Promise.resolve(true)]);
        // Already fallen back: try switching once.
        const routed = switched && (!output || playsOn(context, output) || await applyAudioOutput(context, output));
        if (!routed) outputMissing();
        engine.update(playedProject());
      }
      const engine = engineRef.current!;
      if (
        engine.context instanceof AudioContext &&
        engine.context.state !== "running"
      )
        await engine.context.resume();
      await engine.prepare(projectRef.current);
      setAudioReady(true);
      return engine;
    };
    const pending = initialize()
      .catch((error: unknown) => {
        closeAudio();
        notify(`Audio: ${errorMessage(error)}`);
        throw error;
      })
      .finally(() => {
        audioInit.current = null;
        setAudioBusy(false);
      });
    audioInit.current = pending;
    return pending;
  }, [audioRecording, clearAudition, closeAudio, notify, playedProject]);
  /** The buffer size is fixed when an AudioContext is created. A new setting
   * therefore restarts the audio engine; this click is the user gesture. */
  const changeLatency = useCallback(async (mode: LatencyMode) => {
    if (mode === latencyRef.current) return;
    latencyRef.current = mode;
    setLatencyMode(mode);
    void writeStored("audioLatency", mode).catch(() => {});
    await audioInit.current?.catch(() => {});
    const engine = engineRef.current;
    if (!engine) return;
    const running = engine.context.state === "running";
    setPlaying(false);
    playheads.clear();
    await audioRecording.stopAudio();
    closeAudio();
    if (running) await ensureAudio().catch(() => {});
  }, [audioRecording, closeAudio, ensureAudio]);
  /** The output device can change while the context runs. */
  const changeOutput = useCallback(async (id: string) => {
    const previous = outputRef.current;
    if (id === previous) return;
    const context = engineRef.current?.context;
    if (context instanceof AudioContext && context.state !== "closed" && !(await applyAudioOutput(context, id))) {
      notify("Dieses Audio-Ausgabegerät ist nicht verfügbar. Der bisherige Ausgang bleibt aktiv.");
      return;
    }
    outputRef.current = id;
    setAudioOutput(id);
    void writeStored("audioOutput", id).catch(() => {});
  }, [notify]);
  const play = useCallback(async () => {
    if (previewRef.current && previewRef.current.state !== "stopped") stop();
    const request = ++playRequest.current;
    try {
      await ensureAudio();
      await audioRecording.waitForArm();
      if (request !== playRequest.current || !transportRef.current) return;
      jamControls.sync();
      transportRef.current.start(externalRef.current, true);
      setPlaying(true);
      if (externalRef.current) notify("Bereit für eingehende MIDI Clock.");
    } catch {
      /* Audio error is displayed at its source. */
    }
  }, [audioRecording, ensureAudio, notify, stop]);
  const playTrack = async (which: number) => {
    const resume = previewRef.current?.state === "paused" && previewRef.current.track === which;
    if (!resume) stop();
    const request = ++playRequest.current;
    try {
      await ensureAudio();
      if (request !== playRequest.current) return;
      previewRef.current!.fill = fill;
      previewRef.current!.start(which);
      setPlaying(false);
    } catch { /* ensureAudio displays the error. */ }
  };
  /** Plays a preview of the MIDI import (null ends it): within the running
   * sequencer, else the track alone. */
  const audition = async (track: number, slot: number, preview: MidiPreview | null) => {
    if (!preview) { endAudition(); return; }
    const request = ++playRequest.current, wanted = ++auditionRequest.current;
    try { await ensureAudio(); } catch { return; /* ensureAudio displays the error. */ }
    if (request !== playRequest.current || wanted !== auditionRequest.current) return;
    const solo = !transportRef.current!.running;
    auditionRef.current = { track, slot, solo, preview };
    setAuditioning(true);
    if (!solo) { swapAudition({ track, slot }); return; }
    previewRef.current!.stop(false);
    previewRef.current!.fill = fill;
    previewRef.current!.start(track);
  };
  const playRef = useRef(play);
  playRef.current = play;
  const togglePlay = () => (playing ? (externalRef.current ? stop() : pause()) : void play());
  const noteOn = useCallback(
    async (
      note: number,
      velocity = 0.8,
      which = trackRef.current,
      sendMidi = true,
      /** The notes of one chord key share it: the first sets the audio time
       * all of them are recorded at, so they start together. */
      group?: { time?: number; chord: readonly number[] },
    ) => {
      const key = `${which}:${note}`, token = Symbol();
      const latched = latchedNotes.current.get(key);
      if (latched) {
        latchedNotes.current.delete(key);
        finishRecordingRef.current(key);
        engineRef.current?.release(which, note);
        if (latched.sendMidi) midiRef.current.send([0x80 + which, note, 0]);
      }
      pendingNotes.current.set(key, token);
      try {
        const engine = await ensureAudio();
        if (pendingNotes.current.get(key) !== token) return;
        const p = projectRef.current,
          t = p.tracks[which];
        const buffered = audioBufferLead(engine.context) > 0;
        const time = group ? (group.time ??= engine.context.currentTime) : buffered ? engine.context.currentTime : undefined;
        engine.play(which, note, velocity, playedProject().tracks[which].patch, time, undefined, { chord: group?.chord });
        setActiveNotes((prev) => new Set(prev).add(note));
        liveVoices.current.set(note, which);
        const midi = midiRef.current;
        if (sendMidi)
          midi.send([0x90 + which, note, Math.round(velocity * 127)]);
        if (recordRef.current) {
          // Record where the live note enters the same audio stream as the
          // grid. A playhead last updated by the timer can still show an older step.
          const at = time;
          const transport = transportRef.current?.position(which, at);
          const position = (previewRef.current?.state === "playing" ? previewRef.current.position(which, at) : null) ?? transport;
          const patternIndex = buffered ? position?.pattern ?? p.activePattern : p.activePattern;
          const pat = t.patterns[patternIndex];
          if (t.mode === "piano") {
            if (pat.notes.length >= MAX_PIANO_NOTES) { notify(`Maximal ${MAX_PIANO_NOTES} Noten pro Pattern.`); return; }
            if (!recordedNotes.current.size) checkpoint();
            // Reverse playback starts at the right edge on a master reset.
            const step = position && transport?.masterPhase !== undefined && position === transport
              ? position.step : position ? position.step % pat.length : selectedStep;
            const start = clamp(step, 0, pat.length - .001);
            const { pianoLength, stepRecordLength } = pianoEntryRef.current;
            const fixed = !position && stepRecordLength === "length";
            const duration = fixed ? resolvePianoLength(pianoLength, pat.notes, start, pat.length) : 1;
            const n: PianoNote = { ...makeNote(start, note, duration), velocity,
              ...(fixed && pianoLength === "inf" ? { endless: true } : {}) };
            recordedNotes.current.set(key, { id: n.id, track: which, pattern: patternIndex,
              absolute: position?.absolute ?? start, time: at ?? engine.context.currentTime,
              unit: 240 / p.tempo / pat.division, live: !!position, fixed });
            updateProject((q) => ({ ...q, tracks: q.tracks.map((x) => {
              if (x.id !== which) return x;
              return { ...x, patterns: x.patterns.map((pattern, i) => {
                if (i !== patternIndex) return pattern;
                return { ...pattern, notes: [...pattern.notes, n] };
              }) };
            }) }));
          } else {
            // A master restart can already be audible before its timer-driven
            // step highlight has caught up.
            const masterPhase = transport?.masterPhase;
            const head = buffered || masterPhase !== undefined ? transport?.index ?? -1 : playheads.get()[which];
            const entry = stepAtPosition(playedPattern(pat), (head < 0 ? selectedStep : head) % pat.length);
            const capture = chordCapture.current, now = performance.now();
            if (capture && capture.track === which && capture.pattern === patternIndex && capture.held.size > 0
              && capture.masterPhase === masterPhase
              && (head < 0 || capture.index === entry.index || now - capture.time < 80)) {
              // A further note of a chord: onto the step of its first note.
              capture.held.add(note);
              const s = playedPattern(projectRef.current.tracks[which].patterns[patternIndex]).steps[capture.index], offset = note - s.note;
              if (offset !== 0 && !s.chord.some((c) => c.offset === offset) && s.chord.length < MAX_STEP_NOTES - 1)
                changeStep(which, capture.index, { chord: [...s.chord, { offset }] }, capture.pattern);
            } else if (!stepEditable(pat, entry.index)) {
              // Euclidean mode: notes go only onto generated trigs.
              if (head < 0) setSelectedStep((entry.index + entry.slots) % pat.length);
            } else {
              chordCapture.current = { track: which, pattern: patternIndex, index: entry.index, held: new Set([note]), time: now, masterPhase };
              changeStep(which, entry.index, { on: true, trigless: false, slide: false, noteSlide: false, accent: false, note, velocity, chord: [] }, patternIndex);
              if (head < 0) setSelectedStep((entry.index + entry.slots) % pat.length);
            }
          }
        }
      } catch (error) {
        if (pendingNotes.current.get(key) === token) {
          pendingNotes.current.delete(key);
          latchedNotes.current.delete(key);
        }
        notify(`Audio: ${errorMessage(error)}`);
      }
    },
    [ensureAudio, changeStep, selectedStep, notify, checkpoint, updateProject, playedProject],
  );
  const noteOff = useCallback(
    (
      note: number,
      which = liveVoices.current.get(note) ?? trackRef.current,
      sendMidi = true,
      force = false,
    ) => {
      const key = `${which}:${note}`;
      const capture = chordCapture.current;
      if (capture && capture.track === which) {
        capture.held.delete(note);
        if (!capture.held.size) chordCapture.current = null;
      }
      if (!pendingNotes.current.has(key) && !latchedNotes.current.has(key) && liveVoices.current.get(note) !== which) return;
      if (holdRef.current && !force) {
        latchedNotes.current.set(key, { note, track: which, sendMidi });
        return;
      }
      latchedNotes.current.delete(`${which}:${note}`);
      finishRecordingRef.current(`${which}:${note}`);
      pendingNotes.current.delete(`${which}:${note}`);
      engineRef.current?.release(which, note);
      if (sendMidi) midiRef.current.send([0x80 + which, note, 0]);
      if (![...pendingNotes.current.keys()].some((key) => key.endsWith(`:${note}`))) {
        setActiveNotes((prev) => {
          const s = new Set(prev); s.delete(note); return s;
        });
      }
      if (liveVoices.current.get(note) === which) liveVoices.current.delete(note);
    },
    [],
  );
  const toggleHold = () => {
    const enabled = !holdRef.current; holdRef.current = enabled; setHold(enabled);
    if (!enabled) {
      releaseAt.current = engineRef.current?.context.currentTime;
      try {
        for (const held of [...latchedNotes.current.values()]) noteOff(held.note, held.track, held.sendMidi, true);
      } finally { releaseAt.current = undefined; }
    }
  };
  const noteOnRef = useRef(noteOn);
  noteOnRef.current = noteOn;
  /** A key of the keyboard, the computer keys or MIDI: one note, or in a
   * chord mode the chord it stands for (lowest first, so it is Note 1 when
   * recorded). The pattern's scale moves notes outside it (see expandKey). */
  const keyDown = useCallback((key: number, velocity = 0.8, which = trackRef.current, sendMidi = true) => {
    const id = `${which}:${key}`;
    if (keyChords.current.has(id)) keyUpRef.current(key, which, sendMidi);
    const p = projectRef.current, pat = p.tracks[which].patterns[p.activePattern];
    // DA_VOICE in slice-per-key mode: each key is a word, so chord modes
    // would fire several words at once; the key plays alone.
    const notes = slicePerKey(p.tracks[which].patch) ? [key] : [...new Set(expandKey(key, chordInputRef.current, pat.scale, pat.chordMemory))].sort((a, b) => a - b);
    keyChords.current.set(id, notes);
    const newNotes = notes.filter((n) => !noteHolds.current.get(`${which}:${n}`));
    // With a scale two keys can stand for the same note: the second one
    // strikes it again instead of staying silent. Recording step by step,
    // keys held together are one chord, which has each note once.
    const stepwise = recordRef.current && !transportRef.current?.running && previewRef.current?.state !== "playing";
    const struck = newNotes.length || stepwise ? newNotes : notes;
    const group = struck.length > 1 ? { chord: struck } : undefined;
    for (const n of notes) {
      const ref = `${which}:${n}`, holds = noteHolds.current.get(ref) ?? 0;
      noteHolds.current.set(ref, holds + 1);
      if (!struck.includes(n)) continue;
      if (holds) noteOff(n, which, sendMidi, true);
      void noteOnRef.current(n, velocity, which, sendMidi, group);
    }
  }, [noteOff]);
  const keyUp = useCallback((key: number, which?: number, sendMidi = true) => {
    const id = which !== undefined ? `${which}:${key}` : [...keyChords.current.keys()].find((k) => k.endsWith(`:${key}`));
    const notes = id ? keyChords.current.get(id) : undefined;
    if (!id || !notes) { noteOff(key, which, sendMidi); return; }
    const track = Number(id.split(":")[0]);
    keyChords.current.delete(id);
    releaseAt.current = engineRef.current?.context.currentTime;
    try {
      for (const n of notes) {
        const ref = `${track}:${n}`, holds = noteHolds.current.get(ref) ?? 0;
        if (holds > 1) { noteHolds.current.set(ref, holds - 1); continue; }
        noteHolds.current.delete(ref);
        noteOff(n, track, sendMidi);
      }
    } finally { releaseAt.current = undefined; }
  }, [noteOff]);
  const keyUpRef = useRef(keyUp), keyDownRef = useRef(keyDown);
  keyUpRef.current = keyUp;
  /** A new MIDI input or channel filters out the note-offs and pedal
   * releases of the old one: its held and sustained notes end first. */
  const switchMidiInput = useCallback((change: () => void) => {
    for (const held of [...midiHeld.current.values(), ...deferredNotes.current.values()]) keyUpRef.current(held.note, held.track, false);
    midiHeld.current.clear();
    deferredNotes.current.clear();
    sustainRef.current.clear();
    change();
    setMidiVersion((n) => n + 1);
  }, []);
  keyDownRef.current = keyDown;
  const changeChordInput = (next: ChordInput) => {
    setChordInput(next);
    void writeStored("chordInput", next).catch(() => {});
  };
  /** Plays a step as the sequencer would: all notes with their own velocity,
   * length and timing, with the step's locks. */
  /** Plays step `index` as the sequencer does (see sequenceFrame), without
   * its chance and condition: every note of every retrig, MAX held up to the
   * next trig of a forward pass, and the step's locks on the track effects.
   * `span`: the length the step plays with. */
  const previewStep = async (which: number, step: Step, index: number, span: number) => {
    const request = playRequest.current;
    try {
      const engine = await ensureAudio();
      if (request !== playRequest.current) return;
      const p = projectRef.current, t = p.tracks[which], pat = playedPattern(t.patterns[p.activePattern]);
      // The sound as it plays now, with what the Performance view does to it.
      const unit = 240 / p.tempo / pat.division, sound = playedProject().tracks[which].patch, patch = playedPatch(sound, step.locks);
      const forward = pat.direction === "forward" ? pat : { ...pat, direction: "forward" as const };
      const hold = step.endless && index < pat.length ? endlessLength(forward, index) : undefined;
      const notes = playedStepNotes(step, t.patch.voiceMode === "mono"), first = Math.min(...notes.map((n) => n.micro)) * span;
      const at = engine.context.currentTime + .03 + audioBufferLead(engine.context);
      let end = at;
      // In time order, retrig by retrig, as the sequencer plays them.
      const hits = notes.map((n) => stepHits(step, n, span, pat.division, hold, notes.length));
      for (let r = 0; r < Math.max(...hits.map((h) => h.length)); r++) notes.forEach((n, c) => {
        const hit = hits[c][r];
        if (!hit) return;
        const when = at + (hit.at - first) * unit;
        // A step audition has no running sequencer to close its gate.
        const gate = Math.max(0.02, (Number.isFinite(hit.duration) ? hit.duration : span) * unit);
        const chord = notes.filter((_, i) => hits[i][r]?.at === hit.at).map((tone) => tone.note).sort((a, b) => a - b);
        engine.play(which, n.note, hit.velocity, patch, when, gate, {
          configure: true, scheduledAt: when, chord, sequence: { accent: step.accent }, audition: true,
        });
        end = Math.max(end, when + gate);
      });
      // The track takes its sound back once the step has played; while the
      // sequencer runs, its next grid point does that.
      if (!playing && Object.keys(step.locks).length) engine.scheduleTrack(which, sound, end);
    } catch { /* ensureAudio shows the error. */ }
  };
  const undo = useCallback(() => {
    const p = undoRef.current.pop();
    if (p) {
      stop();
      redoRef.current.push(snapshot());
      setRedoAvailable(true);
      restoreSnapshot(p);
      setUndoAvailable(undoRef.current.length > 0);
      notify("Letzte Aktion rückgängig gemacht.");
    }
  }, [stop, notify]);

  const redo = useCallback(() => {
    const next = redoRef.current.pop(); if (!next) return;
    stop(); undoRef.current.push(snapshot());
    restoreSnapshot(next);
    setUndoAvailable(true); setRedoAvailable(redoRef.current.length > 0);
    notify("Aktion wiederhergestellt.");
  }, [stop, notify]);
  const undoRef2 = useRef(undo), redoRef2 = useRef(redo);
  undoRef2.current = undo;
  redoRef2.current = redo;
  useEffect(() => {
    if (!recording) {
      for (const key of [...recordedNotes.current.keys()]) finishRecordingRef.current(key);
    }
  }, [recording]);

  useEffect(() => {
    // `keepStored`: an unreadable stored project could not be copied aside,
    // so autosave stays off and does not replace it.
    let cancelled = false, keepStored = false;
    const initialProject = projectRef.current, initialSessionCount = sessionCounter.current;
    // First the audio store: it cleans up before this tab refers to anything.
    void openAudioStore().then(() => Promise.all([
      // The project with its revision, from the same moment.
      readStoredMany(["project", "projectRevision"]),
      readStored<Patch[]>("presets"),
      readStored<Binding[]>("midiBindings"),
      readStored<unknown>("audioLatency"),
      readStored<unknown>("audioOutput"),
      readStored<unknown>("chordInput"),
    ]))
      .then(async ([[p, revision], presets, mapping, latency, output, chords]) => {
        if (cancelled) return;
        revisionRef.current = typeof revision === "string" ? revision : undefined;
        // A stored project this version cannot read is kept under its own key
        // before autosave may replace it; the other settings still load.
        let restored: Project | null = null;
        if (p) {
          try {
            restored = sanitizeProject(p);
          } catch (error) {
            const reason = errorMessage(error).replace(/\.$/, "");
            try {
              await writeStored("projectRecovery", p);
            } catch {
              keepStored = true;
            }
            if (cancelled) return;
            notify(keepStored
              ? `Das gespeicherte Projekt ließ sich nicht laden (${reason}). Automatisches Speichern bleibt aus, damit es nicht überschrieben wird.`
              : `Das gespeicherte Projekt ließ sich nicht laden (${reason}). Es bleibt als Sicherung im Browser erhalten; gestartet wird mit dem Demo-Projekt.`);
          }
        }
        if (chords !== undefined) setChordInput(sanitizeChordInput(chords));
        if (typeof output === "string" && output.length < 512) {
          outputRef.current = output;
          setAudioOutput(output);
        }
        if (LATENCY_MODES.some((mode) => mode.id === latency)) {
          latencyRef.current = latency as LatencyMode;
          setLatencyMode(latency as LatencyMode);
        }
        // An unreadable preset is left out; it must not keep the project from loading.
        let own = Array.isArray(presets) ? presets.flatMap((preset) => { try { return [sanitizePatch(preset)]; } catch { return []; } }) : [];
        // Audio that older versions kept inside the project and the presets
        // moves to the sample store. What was stored stays as a backup; without
        // room for that, everything plays from where it is.
        let payloads = [...(restored ? projectAudio(restored) : []), ...own.flatMap(patchAudio)];
        if (payloads.some((audio) => !isAudioRef(audio))) {
          try { await backupBeforeAdoption(p, presets); } catch { payloads = payloads.filter(isAudioRef); }
        }
        if (payloads.length) {
          const { map, missing } = await adoptAudio(payloads);
          if (cancelled) return;
          if (restored) {
            restored = replaceProjectAudio(restored, map);
            const names = missingNames(restored, missing);
            if (names.length) notify(missingAudioMessage(names));
          }
          own = own.map((preset) => replacePatchAudio(preset, map));
        }
        // What is stored (or, without a project, the demo it starts with) is
        // not written back until it changes: a tab only opened writes nothing.
        storedRef.current = restored ?? initialProject;
        if (restored && sessionCounter.current === initialSessionCount) {
          newProjectSession();
          projectRef.current = restored;
          setProject(restored);
        }
        if (own.length) setUserPresets(own);
        if (Array.isArray(mapping))
          setBindings(
            mapping.map((m) => m && { ...m, param: migrateSendId(m.param) as MidiTarget }).map((m) => m && m.param === "resonance" && restored?.tracks[m.track]?.patch.legacyPeakModulation ? { ...m, param: "filterPeakGain" as const, legacyPeak: true } : m&&/^lfo\.[1-3]\.retrigger$/.test(m.param)?{...m,param:lfoParameterId(m.param) as MidiTarget,legacyRetrigger:true}:m).filter(
              (m) =>
                m &&
                (Object.hasOwn(PARAMS, m.param) || m.param === "fmAlgorithm" || ensurePluginParameter(m.param)) &&
                m.cc >= 0 &&
                m.cc <= 127 &&
                m.track >= 0 &&
                m.track < TRACK_COUNT,
            ),
          );
      })
      .catch(() =>
        notify(
          "Lokaler Speicher ist nicht verfügbar. Projekte bitte als Datei exportieren.",
        ),
      )
      .finally(() => {
        if (cancelled) return;
        if (keepStored) setSaveState("error");
        else setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);
  /** Saves the project locally, one save after the other, and only over the
   * revision this tab read or wrote last (see writeRevisioned): another tab
   * that saved meanwhile is not overwritten unless `force` (Save) says so. */
  const storeProject = useCallback((value: Project, force: boolean) => {
    const run = saveChain.current.then(async () => {
      const revision = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const result = await writeRevisioned("project", value, revisionRef.current, revision, "projectConflict", force);
      if (result !== "conflict") {
        revisionRef.current = revision;
        storedRef.current = value;
      }
      return result;
    });
    saveChain.current = run.catch(() => undefined);
    return run;
  }, []);
  const savePaused = saveState === "conflict";
  useEffect(() => {
    if (!loaded || savePaused || project === storedRef.current) return;
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      void storeProject(project, false)
        .then((result) => {
          if (result !== "conflict") { setSaveState("saved"); return; }
          setSaveState("conflict");
          notify("Ein anderer Tab hat dieses Projekt inzwischen gespeichert. Automatisches Speichern ist hier angehalten, damit nichts überschrieben wird: Neu laden übernimmt die andere Fassung, „Projekt speichern“ ersetzt sie durch diese, oder das Projekt als JSON exportieren.");
        })
        .catch(() => setSaveState("error"));
    }, 600);
    return () => clearTimeout(timer);
  }, [project, loaded, savePaused, storeProject, notify]);
  useEffect(() => {
    const engine = engineRef.current, played = playedProject();
    if (engine && !engine.updateMasterPluginState(played)) {
      engine.update(played);
      void engine
        .prepare(project)
        .catch((e) =>
          notify(`Sample konnte nicht geladen werden: ${errorMessage(e)}`),
        );
    }
    jamControls.sync();
    transportRef.current?.plan();
    previewRef.current?.plan();
  }, [project, notify, playedProject]);
  useEffect(() => {
    jamControls.sync();
    if (previewRef.current) previewRef.current.fill = fill;
  }, [fill]);
  useEffect(() => {
    const midi = midiRef.current;
    midi.onPorts = () => setMidiVersion((v) => v + 1);
    midi.onNote = (note, velocity, ch, port) => {
      const which = trackRef.current;
      const id = midiKey(port, ch, note);
      midiHeld.current.set(id, { track: which, note, port, channel: ch });
      deferredNotes.current.delete(id);
      keyDownRef.current(note, velocity, which, false);
    };
    midi.onOff = (note, ch, port) => {
      const id = midiKey(port, ch, note),
        held = midiHeld.current.get(id);
      if (!held) return;
      midiHeld.current.delete(id);
      if (sustainRef.current.has(midiKey(port, ch))) deferredNotes.current.set(id, held);
      else keyUpRef.current(note, held.track, false);
    };
    // An unplugged input sends no note-off and no pedal release any more.
    midi.onInputLost = (port) => {
      for (const notes of [midiHeld.current, deferredNotes.current])
        for (const [id, held] of notes)
          if (held.port === port) {
            notes.delete(id);
            keyUpRef.current(held.note, held.track, false);
          }
      for (let channel = 0; channel < 16; channel++) sustainRef.current.delete(midiKey(port, channel));
    };
    midi.onCC = (cc, value, ch, port) => {
      if (learnRef.current) {
        const target = learnRef.current;
        const next = [
          ...bindingsRef.current.filter(
            (b) =>
              b.cc !== cc &&
              !(b.track === target.track && b.param === target.param),
          ),
          { cc, ...target },
        ];
        setBindings(next);
        void writeStored("midiBindings", next).catch(() => {});
        setMidiLearn(null);
        notify(`CC ${cc} → ${target.param}`);
        return;
      }
      const binding = bindingsRef.current.find((b) => b.cc === cc);
      if (binding) {
        if (binding.param === "fmAlgorithm") {
          const fmAlgorithm = FM_ALGORITHMS[Math.min(FM_ALGORITHMS.length - 1, Math.floor(value * FM_ALGORITHMS.length))].id;
          if (projectRef.current.tracks[binding.track].patch.fmAlgorithm !== fmAlgorithm) {
            checkpoint(); changePatch({ fmAlgorithm }, binding.track);
          }
          return;
        }
        const range = binding.legacyPeak ? [0, 20] : binding.param === "sampleSlice"
          ? [0, sampleSliceSelection(projectRef.current.tracks[binding.track].patch.sampleSlices, 0).sampleSlices - 1]
          : PARAMS[binding.param];
        // A control of a missing effect plugin has no range to map onto.
        if(pluginParameterMeta(binding.param)?.placeholder)return;
        const meta=PARAMETER_REGISTRY[binding.param];
        let mapped=meta.scale==="log"&&range[0]>0?range[0]*Math.pow(range[1]/range[0],value):range[0]+value*(range[1]-range[0]);
        if(meta.options)mapped=meta.options[Math.min(meta.options.length-1,Math.floor(value*meta.options.length))].value;
        if(binding.legacyRetrigger){
          const patch=projectRef.current.tracks[binding.track].patch,index=+binding.param.split(".")[1]-1;
          changePatch({lfos:patch.lfos.map((l,i)=>i===index?{...l,mode:value>=.5?"trig":"free"}:l) as Patch["lfos"]},binding.track);return;
        }
        changePatch({[binding.param]:mapped},binding.track);
        return;
      }
      if (cc === 1 && engineRef.current) engineRef.current.modwheel = value;
      if (cc === 74) changePatch({ cutoff: 30 * Math.pow(600, value) });
      if (cc === 71)
        changePatch(
          projectRef.current.tracks[trackRef.current].patch.filterType ===
            "comb"
            ? { combFeedback: value * 0.98 }
            : projectRef.current.tracks[trackRef.current].patch.filterType === "multimode" && projectRef.current.tracks[trackRef.current].patch.multimodeType === "peak" ? { filterPeakGain: value * 20 } : { resonance: value * 20 },
        );
      if (cc === 7) changePatch({ level: value });
      if (cc === 123 || cc === 120) {
        releaseLiveNotes();
        engineRef.current?.panic();
      }
      if (cc === 64) {
        engineRef.current?.sustain(value >= 0.5 ? trackRef.current : undefined);
        if (value >= 0.5) sustainRef.current.add(midiKey(port, ch));
        else {
          sustainRef.current.delete(midiKey(port, ch));
          for (const [id, note] of deferredNotes.current)
            if (note.port === port && note.channel === ch) {
              keyUpRef.current(note.note, note.track, false);
              deferredNotes.current.delete(id);
            }
        }
      }
    };
    midi.onPressure=(value,_channel,note)=>{
      // Key pressure goes to the notes the key plays, which a scale or a chord mode can change.
      const which=trackRef.current;
      for(const played of note===undefined?[undefined]:keyChords.current.get(`${which}:${note}`)??[note])engineRef.current?.pressure(which,value,played);
    };
    midi.onBend = (value) =>
      engineRef.current?.pitchBend(trackRef.current, value);
    midi.onSongPosition = (sixteenths) => {
      if (externalRef.current) transportRef.current?.songPosition(sixteenths);
    };
    midi.onClock = (status) => {
      if (!externalRef.current) return;
      if (status === 0xfa || status === 0xfb) {
        // Start plays from the top; Continue resumes where Stop left off or
        // at a received Song Position Pointer.
        previewRef.current?.stop();
        const transport = transportRef.current;
        if (status === 0xfb) transport?.pause();
        else transport?.stop();
        transport?.start(true, status === 0xfb);
        setPlaying(true);
      }
      if (status === 0xfc) pause();
      if (status === 0xf8) {
        const now = performance.now(),
          times = clockTimes.current;
        // After a pause the clock is measured anew.
        if (now - (times.at(-1) ?? now) > 200) times.length = 0;
        times.push(now);
        if (times.length > 25) times.shift();
        if (times.length === 25 && transportRef.current?.running) {
          const bpm = clamp(
            Math.round(60000 / (((times[24] - times[0]) / 24) * 24)),
            40,
            240,
          );
          if (Math.abs(bpm - projectRef.current.tempo) > 1)
            updateProject((p) => ({ ...p, tempo: bpm }));
        }
        transportRef.current?.clock();
      }
    };
    return () => midi.dispose();
  }, [changePatch, noteOff, notify, stop, pause, releaseLiveNotes]);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const historyKey = (e.ctrlKey || e.metaKey) && !e.altKey ? e.key.toLowerCase() : "";
      // Project undo/redo everywhere except text fields, dialogs and the
      // piano roll, which handles the same shortcuts itself.
      if ((historyKey === "z" || historyKey === "y") && !el.closest(
        'input:not([type="range"]),select,textarea,[role="dialog"],[contenteditable="true"],[data-piano-roll]',
      ) && !modalRef.current && !migrationRef.current && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        if (historyKey === "y" || e.shiftKey) redoRef2.current(); else undoRef2.current();
        return;
      }
      if (
        el.closest(
          'input:not([type="range"]),select,textarea,[role="dialog"],[contenteditable="true"]',
        ) ||
        modalRef.current ||
        migrationRef.current ||
        document.querySelector('[role="dialog"]') ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      const key = e.code;
      const noteIndex = KEYBOARD_KEYS.indexOf(key), octaveKey = key === OCTAVE_DOWN || key === OCTAVE_UP;
      // The Performance view plays its pads with these keys, see Performance.
      if (viewRef.current === "performance" && key !== "Space" && e.key !== "Escape") return;
      // Also from a focused slider: turn, next step, turn.
      if ((key === STEP_BACK || key === STEP_NEXT) && jumpStepRef.current) {
        e.preventDefault();
        jumpStepRef.current(key === STEP_BACK ? -1 : 1, e.shiftKey);
        return;
      }
      // A focused slider only uses the arrows, Home, End, Enter and F2, none of
      // which is handled below: Play, Stop and the piano work right after a turn.
      // The piano roll has its own keys; the octave keys still switch.
      if (el.closest("[data-piano-roll]") && e.code !== "Space" && e.key !== "Escape" && !octaveKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        if (e.repeat) return;
        if (transportRef.current?.running) stop();
        else void playRef.current();
        return;
      }
      if (e.key === "Escape") {
        stop();
        return;
      }
      if (e.repeat) return;
      if (key === OCTAVE_DOWN) {
        e.preventDefault();
        setOctave((n) => Math.max(KEYBOARD_OCTAVE_MIN, n - 1));
        return;
      }
      if (key === OCTAVE_UP) {
        e.preventDefault();
        setOctave((n) => Math.min(KEYBOARD_OCTAVE_MAX, n + 1));
        return;
      }
      if (noteIndex >= 0) {
        e.preventDefault();
        const note = octaveRef.current * 12 + noteIndex,
          which = trackRef.current;
        keyboardHeld.current.set(key, { note, track: which });
        keyDownRef.current(note, 0.8, which);
      }
    };
    const keyup = (e: KeyboardEvent) => {
      const key = e.code,
        held = keyboardHeld.current.get(key);
      if (held) {
        keyUpRef.current(held.note, held.track);
        keyboardHeld.current.delete(key);
      }
    };
    const blur = () => {
      for (const held of keyboardHeld.current.values())
        keyUpRef.current(held.note, held.track);
      keyboardHeld.current.clear();
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", blur);
    };
  }, [noteOff, stop]);
  useEffect(
    () => () => {
      audioRecording.interruptAudio();
      transportRef.current?.stop();
      previewRef.current?.stop(false);
      const ctx = engineRef.current?.context;
      engineRef.current?.dispose();
      if (ctx instanceof AudioContext) void ctx.close();
      midiRef.current.dispose();
    },
    [audioRecording],
  );

  const current = project.tracks[track],
    patch = current.patch,
    currentPattern = current.patterns[project.activePattern],
    currentStep = playedPattern(currentPattern).steps[selectedStep];
  const stepLocks = lockMode && current.mode === "step" ? currentStep.locks : undefined;
  // The Sequencer view has the steps already, a piano track has none: the
  // keyboard keeps its keys there.
  const stepsHint = view === "sequencer" ? "Die Steps stehen hier schon im Sequencer. Der Umschalter gilt für Synthesizer und Master FX."
    : current.mode === "piano" ? "Dieser Track spielt die Piano Roll und hat keine Steps." : undefined;
  const stepsInKeyboard = keyboardSteps && !stepsHint;
  const keysAreSlices = slicePerKey(patch);
  const keyboardLastPage = lastStepPage(currentPattern), keyboardPageIndex = Math.min(keyboardPage, keyboardLastPage);
  /** The next or previous trig of the track, around the ends of the pattern;
   * `every`: empty steps as well (always in a pattern without trigs). The
   * Euclidean sequencer's empty steps take no locks. */
  const jumpStep = (direction: 1 | -1, every: boolean) => {
    const shown = playedPattern(currentPattern), steps = patternTimeline(shown).map((entry) => entry.index);
    const trigs = steps.filter((index) => shown.steps[index].on);
    const stops = currentPattern.euclid?.enabled || (trigs.length && !every) ? trigs : steps;
    if (!stops.length) return;
    const index = direction > 0
      ? stops.find((i) => i > selectedStep) ?? stops[0]
      : [...stops].reverse().find((i) => i < selectedStep) ?? stops[stops.length - 1];
    setSelectedStep(index);
    setPage(Math.floor(index / currentPattern.division / stepZoom));
    setKeyboardPage(Math.floor(index / currentPattern.division));
  };
  jumpStepRef.current = lockMode && current.mode === "step" ? jumpStep : null;
  const selectTrack = (i: number) => {
    setTrack(i);
    setLockMode(false);
  };
  const loadPreset = (preset: Patch, which = trackRef.current) => {
    if (
      (preset.filterType === "comb" || needsAdvancedFilter(preset) || needsEngineWorklet(preset)) &&
      engineRef.current &&
      !engineRef.current.combAvailable
    ) {
      notify(
        "Dieses Filtermodell benötigt AudioWorklet über HTTPS oder localhost.",
      );
      return;
    }
    checkpoint();
    engineRef.current?.panic(which);
    changeTrack(which, { patch: clone(preset), name: preset.name });
    if (which === trackRef.current) setLockMode(false);
    notify(`${preset.name} geladen.`);
  };
  // The arrows step through the presets of the track's engine only, so a
  // Cello stays an Acoustic Instruments sound.
  const cyclePreset = (offset: number) => {
    const all = [...PRESETS, ...userPresets].filter((p) => p.engine === patch.engine);
    if (!all.length) return;
    const index = all.findIndex((p) => p.name === patch.name);
    loadPreset(all[index < 0 ? (offset > 0 ? 0 : all.length - 1) : (index + offset + all.length) % all.length]);
  };
  // The library opens on the presets of the track's engine; "All engines"
  // in its filter shows the rest.
  const openLibrary = () => {
    setEngineFilter(patch.engine);
    setModal("library");
  };
  const openSavePreset = () => {
    setPresetName(patch.name);
    setModal("preset");
  };
  const savePreset = async () => {
    if (!presetName.trim()) return;
    const preset = { ...clone(patch), name: presetName.trim().slice(0, 80) },
      next = [...userPresets.filter((p) => p.name !== preset.name), preset];
    try {
      await writeStored("presets", next);
      setUserPresets(next);
      changePatch({ name: preset.name });
      openLibrary();
      notify("Preset in deiner Library gespeichert.");
    } catch {
      notify(
        "Preset konnte lokal nicht gespeichert werden. Bitte als Datei exportieren.",
      );
    }
  };
  const randomizePatch = () => {
    checkpoint();
    changePatch(patch.engine === "kicks" ? randomizeKickPatch(patch)
      : patch.engine === "snare" ? randomizeSnarePatch(patch) : patch.engine === "hats" ? randomizeHatPatch(patch)
      : isElektronEngine(patch.engine) ? randomizeElektronPatch(patch) : {
      cutoff: 200 + Math.random() * 7000,
      resonance: Math.random() * 8,
      shape: Math.random(),
      detune: Math.random() * 30,
      mix: Math.random(),
      brightness: Math.random(),
      harmonics: Math.ceil(Math.random() * 24),
      decay: 0.08 + Math.random() * 0.9,
      delay: Math.random() * 0.35,
      reverb: Math.random() * 0.4,
      ...(patch.engine === "fm" ? randomizeFmPatch() : patch.engine === "ring" ? { fmRatio: [0.5, 1, 1.5, 2, 3, 4, 7][Math.floor(Math.random() * 7)] } : {}),
    });
    notify(
      "Sound variiert. Mit Undo lässt sich der vorherige Klang wiederherstellen.",
    );
  };
  /** Random or default values for panels; while a step is locked they become
   * its locks. */
  const setPanelValues = (draw: (patch: Patch) => Record<string, number | string | boolean>) => {
    const lockedPattern = project.tracks[track].patterns[project.activePattern];
    if (lockMode && project.tracks[track].mode === "step" && !stepEditable(lockedPattern, selectedStep)) {
      notify("Im Euklid-Modus lassen sich nur generierte Trigs locken.");
      return;
    }
    const step = lockMode && project.tracks[track].mode === "step" ? playedPattern(lockedPattern).steps[selectedStep] : undefined;
    const values = draw(step ? withLocks(patch, step.locks) : patch);
    checkpoint();
    if (!step) {
      changePatch(values as Partial<Patch>);
      return;
    }
    const locks = Object.fromEntries(Object.entries(values)
      .filter(([id, value]) => typeof value === "number" && LOCK_PARAMS.includes(id as Param)));
    changeStep(track, selectedStep, { on: true, locks: { ...step.locks, ...locks } });
    if (Object.keys(locks).length < Object.keys(values).length)
      notify("Auswahlfelder wie Wellenform oder Filtertyp lassen sich nicht locken und bleiben unverändert.");
  };
  const randomizePanel = (panels: RandomPanel[]) =>
    setPanelValues((p) => randomPanelValues(p, panels, { comb: typeof AudioWorkletNode !== "undefined" }));
  const resetPanel = (panel: RandomPanel) => setPanelValues((p) => defaultPanelValues(p, [panel]));
  /** Whether the project an operation started in is still open; otherwise
   * says that its result was dropped. */
  const sameProject = (session: number, what: string) => {
    if (projectSession.current === session) return true;
    notify(`${what}: verworfen, inzwischen wurde ein anderes Projekt geöffnet.`);
    return false;
  };
  const openSamples = (request: SamplesRequest = {}) => {
    const trackId = request.track === undefined ? undefined : projectRef.current.tracks[request.track]?.id;
    setSamplesDialog({ request, trackId, session: projectSession.current });
  };
  const preloadSample = async (audio: string, current: () => boolean) => {
    let prepared: SynthEngine | null = null;
    while (current() && engineRef.current && engineRef.current !== prepared) {
      prepared = engineRef.current;
      try { await prepared.loadSample(audio); }
      catch (error) { if (prepared === engineRef.current) throw error; }
    }
  };
  const applySamples = async ({ loads, engines, removals, play }: SampleChanges, signal: AbortSignal) => {
    if (!samplesDialog) return false;
    const { request: { track: which, engine, slot }, trackId, session } = samplesDialog;
    const current = () => !signal.aborted && projectSession.current === session;
    if (play && which !== undefined && engine) {
      samplePicks.current.delete(pickKey(which, slot));
      await preloadSample(play.audio, current);
    }
    if (signal.aborted || !sameProject(session, "Samples")) return false;
    const before = projectRef.current;
    const target = which === undefined ? undefined : before.tracks[which];
    let patch: Patch | undefined;
    if (play && engine && target && target.id === trackId && sampleEngine(target.patch) === engine) {
      patch = editedPatch(target.patch, samplePatch(engine, play, target.patch, slot));
    }
    let samples = before.samples;
    for (const { audios, engine } of removals) samples = removeProjectSamples(samples, audios, [engine]);
    samples = addProjectSamples(samples, loads, engines);
    const audios = new Set(samples.map(sample => sample.audio));
    if (loads.some(sample => !audios.has(sample.audio))) {
      notify("Das Projekt kann bis zu 5000 geladene Samples verwalten.");
      return false;
    }
    if (samples !== before.samples || patch) {
      checkpoint();
      updateProject(p => ({ ...p, samples, tracks: patch ? p.tracks.map((t, i) => i === which ? { ...t, patch } : t) : p.tracks }));
    }
    return true;
  };
  const pickKey = (which: number, slot?: 1 | 2) => `${which}/${slot ?? 0}`;
  const beginSamplePick = (which: number, value: string, slot?: 1 | 2) => {
    const key = pickKey(which, slot), pick = { value, session: projectSession.current };
    samplePicks.current.set(key, pick);
    return {
      current: () => samplePicks.current.get(key) === pick && projectSession.current === pick.session,
      finish: () => { if (samplePicks.current.get(key) === pick) samplePicks.current.delete(key); },
    };
  };
  const pickOwnSample = async (sample: ProjectSample, slot?: 1 | 2) => {
    const which = track, before = projectRef.current.tracks[which], engine = sampleEngine(before.patch);
    if (!engine) return;
    const pick = beginSamplePick(which, OWN_PREFIX + sample.audio, slot);
    try {
      await preloadSample(sample.audio, pick.current);
      if (!pick.current()) return;
      const target = projectRef.current.tracks[which];
      if (target?.id !== before.id || sampleEngine(target.patch) !== engine) return;
      const next = editedPatch(target.patch, samplePatch(engine, sample, target.patch, slot));
      if (!next) return;
      checkpoint();
      updateProject(p => ({ ...p, tracks: p.tracks.map((t, i) => i === which ? { ...t, patch: next } : t) }));
    } catch (error) {
      if (pick.current()) notify(`Sample: ${errorMessage(error)}`);
    } finally { pick.finish(); }
  };
  const removeOwnSample = (sample: ProjectSample, engine: SampleEngine) => {
    const before = projectRef.current.samples, next = removeProjectSamples(before, new Set([sample.audio]), [engine]);
    if (next === before) return;
    checkpoint();
    updateProject(p => ({ ...p, samples: next }));
  };
  /** The track's sound as the panels show it: with the locks of the step being
   * edited, which can choose a machine that plays tables. */
  const editedSound = (which: number) => {
    const { patch, patterns } = projectRef.current.tracks[which];
    const locks = which === track && stepLocks ? playedPattern(patterns[project.activePattern]).steps[selectedStep]?.locks : undefined;
    return { locks, shown: locks ? withLocks(patch, locks) : patch };
  };
  /** Gives a track an own table, which the project lists from then on. A track
   * whose sound plays none gets the Wavetable engine. */
  const setWavetable = (table: ProjectWavetable, which: number) => {
    // A recipe computed again, because its audio was gone, can come out as
    // another file: it takes the old one's place everywhere.
    const gone = projectRef.current.wavetables.find(({ audio, recipe }) => recipe !== undefined && recipe === table.recipe && audio !== table.audio);
    const renewed = (p: Project) => gone ? replaceProjectAudio(p, new Map([[gone.audio, table.audio]])) : p;
    const before = renewed(projectRef.current), target = before.tracks[which];
    const wavetables = addProjectWavetables(before.wavetables, [table]);
    if (!wavetables.some(({ audio }) => audio === table.audio)) {
      notify("Das Projekt kann bis zu 1000 eigene Wavetables verwalten.");
      return false;
    }
    const { locks, shown } = editedSound(which), plays = playsTables(target.patch);
    // Plaits plays it as its fourth bank: HARMONICS goes there if it is elsewhere.
    const elsewhere = (p: Patch) => p.engine === "plaits" && playsTables(p) && Math.abs(p.plHarmonics - .5) > .5 / 7;
    const patch = editedPatch(target.patch, { ...(!plays && !playsTables(shown) && { engine: "wavetable" }), ...(elsewhere(target.patch) && { plHarmonics: .43 }),
      wtTable: table.audio, wtTableName: table.name });
    if (!patch) return false;
    checkpoint();
    if (patch.engine !== target.patch.engine) engineRef.current?.panic(which);
    updateProject((current) => { const p = renewed(current); return { ...p, wavetables, tracks: p.tracks.map((t, i) => i === which ? { ...t, patch } : t) }; });
    // A built-in table or another bank locked on the step being edited would
    // keep playing there.
    const otherBank = elsewhere(shown) && (locks?.plHarmonics !== undefined || !plays);
    if (locks && (locks.wavetable !== undefined || otherBank)) {
      const { wavetable: _, ...left } = locks;
      if (otherBank && plays) delete left.plHarmonics;
      else if (otherBank) left.plHarmonics = .43;
      changeStep(which, selectedStep, { locks: left }, project.activePattern);
    }
    return true;
  };
  /** Prepares an own table and gives it to the track, unless another one was
   * chosen there meanwhile. */
  const pickWavetable = async (value: string, prepare: (current: () => boolean) => ProjectWavetable | Promise<ProjectWavetable>) => {
    const which = track, { id } = projectRef.current.tracks[which], pick = beginSamplePick(which, value);
    try {
      const table = await prepare(pick.current);
      await loadWavetable(table.audio);
      const target = projectRef.current.tracks[which];
      if (!pick.current() || target?.id !== id || !playsTables(target.patch) && !playsTables(editedSound(which).shown)) return;
      setWavetable(projectRef.current.wavetables.find(({ audio }) => audio === table.audio) ?? table, which);
    } catch (error) {
      if (pick.current()) notify(`Wavetable: ${errorMessage(error)}`);
    } finally { pick.finish(); }
  };
  const pickRecipe = async (recipeId: string) => {
    const known = projectRef.current.wavetables.find(({ recipe }) => recipe === recipeId);
    const name = WAVETABLE_RECIPES.find(({ id }) => id === recipeId)?.name ?? "", computing = { track, name };
    try {
      await pickWavetable(known ? OWN_PREFIX + known.audio : `recipe:${recipeId}`, async (current) => {
        // The project's own one, unless its audio is gone.
        if (known && await readAudio(known.audio).then(() => true, () => false)) return known;
        if (current()) setComputingTable(computing);
        const table = await recipeWavetable(recipeId);
        return known ? { ...table, name: known.name } : table;
      });
    }
    finally { setComputingTable((current) => current === computing ? undefined : current); }
  };
  const importWavetables = async (files: File[]) => {
    const which = track, { id } = projectRef.current.tracks[which], session = projectSession.current;
    const tables: ProjectWavetable[] = [], problems: string[] = [];
    for (const file of files) {
      try { tables.push(await importWavetable(file)); }
      catch (error) { problems.push(`„${file.name}“: ${errorMessage(error)}`); }
    }
    if (tables.length) await loadWavetable(tables[0].audio);
    if (!sameProject(session, "Wavetables laden")) return;
    const target = projectRef.current.tracks[which];
    if (tables.length) {
      const plays = target?.id === id && (playsTables(target.patch) || playsTables(editedSound(which).shown));
      if (plays && !setWavetable(tables[0], which)) return;
      if (!plays) checkpoint();
      updateProject((p) => ({ ...p, wavetables: addProjectWavetables(p.wavetables, tables) }));
    }
    notify(problems.length ? `Wavetable: ${problems[0]}${problems.length > 1 ? ` (und ${problems.length - 1} weitere)` : ""}`
      : tables.length === 1 ? `Wavetable „${tables[0].name}“ geladen.` : `${tables.length} Wavetables geladen.`);
  };
  const saveWavetable = (table: ProjectWavetable) => {
    const wavetables = addProjectWavetables(projectRef.current.wavetables, [table]);
    if (!wavetables.some(({ audio }) => audio === table.audio)) {
      notify("Das Projekt kann bis zu 1000 eigene Wavetables verwalten.");
      return false;
    }
    checkpoint();
    updateProject((p) => ({ ...p, wavetables }));
    return true;
  };
  const removeWavetable = (table: ProjectWavetable) => {
    checkpoint();
    updateProject((p) => ({ ...p, wavetables: p.wavetables.filter(({ audio }) => audio !== table.audio) }));
  };
  /** Puts a saved Custom sample into a track's sampler (switching the track
   * to the sampler): the whole sample, its loop and crossfade, original
   * pitch on `root`. The audio goes into the sample store, as an import does,
   * so projects and their export keep working without the library. */
  const assignCustomSample = async (sample: CustomSample, which: number, root = sample.root ?? 60, current = () => true) => {
    const session = projectSession.current;
    try {
      const file = await readLibraryAudio(sample);
      const tooLong = () => new Error("Dieses Sample ist zu lang oder zu groß. Wähle im Editor einen Ausschnitt.");
      const phase = isPhaseSample(sample.id), maxBytes = 15 * 1024 * 1024;
      if (phase && (file.size > maxBytes || sample.seconds > 60)) throw tooLong();
      const stored = phase ? await readSampleFile(file) : file;
      if (phase && stored.size > maxBytes) throw tooLong();
      // With the browser's storage full, the project carries the audio itself.
      const data = await storeAudio(stored).catch(() => fileData(stored.slice(0, stored.size,
        stored.type.startsWith("audio/") ? stored.type : "audio/octet-stream")));
      if (!current()) return false;
      const engine = await ensureAudio();
      if (!engine.combAvailable) {
        notify("Der Sampler benötigt AudioWorklet über HTTPS oder localhost.");
        return false;
      }
      // Loaded first: a voice reads the decoded sample synchronously.
      await engine.loadSample(data);
      if (!current() || !sameProject(session, `„${sample.name}“`)) return false;
      checkpoint();
      engine.panic(which);
      changePatch({
        engine: "sampler", sample: data, sampleName: sample.name, sampleRoot: root, sampleFine: 0,
        sampleStart: 0, sampleEnd: 1, sampleReverse: 0, sampleSlices: 1, sampleSlice: 0, sampleVelocityStart: 0,
        samplePlayback: sample.loop ? 3 : 1, sampleLoop: sample.loop, samplePingPong: 0,
        sampleLoopStart: sample.loopStart, sampleLoopEnd: sample.loopEnd, sampleLoopCrossfade: sample.crossfade,
        sampleStretchMode: 0, sampleStretch: 1,
      }, which);
      return true;
    } catch (e) {
      notify(`Sample: ${errorMessage(e)}`);
      return false;
    }
  };
  const connectMidi = async () => {
    setMidiError("");
    try {
      await ensureAudio();
      await midiRef.current.connect();
      setMidiConnected(true);
      setMidiVersion((v) => v + 1);
      notify(
        "MIDI verbunden. Eingehende Noten spielen den ausgewählten Track.",
      );
    } catch (e) {
      setMidiError(errorMessage(e));
    }
  };
  const saveNow = async () => {
    try {
      // Saved on purpose: also over what another tab saved meanwhile.
      const result = await storeProject(project, true);
      setSaveState("saved");
      // Autosave, if it was held back at start or by another tab, resumes.
      setLoaded(true);
      notify(result === "replaced" ? "Projekt lokal gespeichert; es ersetzt die Fassung, die ein anderer Tab gespeichert hatte." : "Projekt lokal gespeichert.");
    } catch {
      setSaveState("error");
      notify(
        "Lokales Speichern fehlgeschlagen. Bitte das Projekt als JSON exportieren.",
      );
    }
  };
  /** Returns whether the file can be opened again; a larger one is still
   * written as a backup. */
  const exportJson = async () => {
    const missing = new Set<string>(), parts: string[] = [];
    try {
      // The audio follows the project once per sample; a track and the loaded
      // samples name it. As parts, so that it need not fit into one text.
      for (const audio of projectAudio(project)) {
        if (!isAudioRef(audio)) continue;
        try {
          parts.push(`${parts.length ? "," : ""}\n    ${JSON.stringify(audio)}: ${JSON.stringify(await audioDataUrl(audio))}`);
        } catch (error) {
          if (!(error instanceof MissingAudioError)) throw error;
          missing.add(audio);
        }
      }
    } catch (error) {
      notify(`Export fehlgeschlagen: ${errorMessage(error)}`);
      return false;
    }
    const file = new Blob([JSON.stringify(project, null, 2).replace(/\n\}$/, ""), ',\n  "audio": {', ...parts, "\n  }\n}"], {
      type: "application/json",
    });
    download(file, `${project.name.replace(/[^a-z0-9_-]/gi, "-")}.phase.json`);
    if (file.size > MAX_PROJECT_FILE_MB * 1024 * 1024) {
      notify(`Projekt exportiert, aber ${Math.ceil(file.size / 1024 / 1024)} MB groß: „Open project“ öffnet höchstens ${MAX_PROJECT_FILE_MB} MB. Samples kürzen oder entfernen, damit es sich wieder öffnen lässt.`);
      return false;
    }
    notify(missing.size ? `Projekt exportiert. ${missingAudioMessage(missingNames(project, missing))}` : "Projekt inklusive Samples exportiert.");
    return true;
  };
  /** A preset file carries its samples in the patch itself, as ever, so that
   * older versions read it too. */
  const exportPatch = async () => {
    try {
      const map = new Map<string, string>();
      for (const audio of patchAudio(patch)) map.set(audio, await audioDataUrl(audio));
      download(new Blob([JSON.stringify(replacePatchAudio(patch, map), null, 2)], { type: "application/json" }), `${patch.name}.phase-preset.json`);
    } catch (error) {
      notify(`Export fehlgeschlagen: ${errorMessage(error)}`);
    }
  };
  const importFile = async (file: File) => {
    const request = ++importRequest.current, session = projectSession.current, which = trackRef.current;
    const current = () => importRequest.current === request && projectSession.current === session;
    if (file.size > MAX_PROJECT_FILE_MB * 1024 * 1024) {
      notify(`Die Projektdatei ist zu groß (maximal ${MAX_PROJECT_FILE_MB} MB).`);
      return;
    }
    try {
      const source = await file.text();
      if (!current()) return;
      const raw = JSON.parse(source);
      // A project is recognised by its tracks, whatever its version: one this
      // version cannot read is refused, not taken for a preset.
      if (raw && typeof raw === "object" && "tracks" in raw) {
        if (!PROJECT_VERSIONS.includes(raw.version))
          throw new Error(`Projektdatei der Version ${typeof raw.version === "number" || typeof raw.version === "string" ? raw.version : "?"} wird von dieser PHASE-Version nicht unterstützt`);
        const sanitized = sanitizeProject(raw);
        const { map, missing } = await adoptAudio(projectAudio(sanitized), raw.audio);
        retryWavetables();
        if (!current()) return;
        const imported = replaceProjectAudio(sanitized, map), names = missingNames(imported, missing);
        if (engineRef.current) await engineRef.current.prepare(imported);
        if (!current()) return;
        checkpoint();
        stop();
        newProjectSession();
        projectRef.current = imported;
        setProject(imported);
        setModal(null);
        notify(names.length ? `Projekt importiert. ${missingAudioMessage(names)}` : "Projekt importiert.");
      } else {
        const sanitized = sanitizePatch(raw);
        const { map } = await adoptAudio(patchAudio(sanitized));
        retryWavetables();
        if (!current()) return;
        const imported = replacePatchAudio(sanitized, map);
        const engine = engineRef.current;
        if (engine) await Promise.all([...patchSamplePayloads(imported).map((data) => engine.loadSample(data)),
          ...(imported.wtTable ? [loadWavetable(imported.wtTable)] : [])]);
        if (!current()) return;
        loadPreset(imported, which);
        setModal(null);
      }
    } catch (e) {
      if (current()) notify(`Import fehlgeschlagen: ${errorMessage(e)}`);
    }
  };
  const exportChain = modal === "export" ? activeChain(project) : undefined;
  const blockingExportPattern = exportChain?.find((index) => !Number.isFinite(patternTiming(project, index).changeTicks));
  const canExportChainOnce = !!exportChain && blockingExportPattern === undefined;
  const wavBars = exportBars === 0 && !canExportChainOnce ? 4 : exportBars;
  const renderWav = async () => {
    setRendering(true);
    try {
      const chain = !!exportChain, bars = wavBars;
      const missing: string[] = [];
      const rendered = await renderProject(clone(project), bars, fill, chain, missing);
      download(
        encodeWav(rendered.buffer, rendered.start),
        `${project.name.replace(/[^a-z0-9_-]/gi, "-")}-${chain ? "chain-" : ""}${bars ? `${bars}bars` : "once"}.wav`,
      );
      notify(missing.length
        ? `Stereo-WAV exportiert · 44,1 kHz / 16 Bit, aber ohne ${missing.join(", ")}: fehlt oder ließ sich nicht laden.`
        : "Stereo-WAV exportiert · 44,1 kHz / 16 Bit.");
      setModal(null);
    } catch (e) {
      notify(`WAV-Export: ${errorMessage(e)}`);
    } finally {
      setRendering(false);
    }
  };
  const newProject = (template: "presets" | "empty", exported = false) => {
    // Finish held notes in the old project, then keep it and its T/R bank for Undo.
    stop();
    checkpoint();
    void audioRecording.stopAudio();
    voicePreview.current++;
    const engine = engineRef.current;
    if (engine) {
      engine.stopRegionPreview();
      engine.modwheel = 0;
      for (let i = 0; i < TRACK_COUNT; i++) {
        engine.pitchBend(i, 0);
        engine.pressure(i, 0);
      }
    }
    const next = makeProject(template);
    newProjectSession();
    projectRef.current = next;
    setProject(next);

    holdRef.current = false;
    recordRef.current = false;
    trackRef.current = 0;
    octaveRef.current = DEFAULT_OCTAVE;
    learnRef.current = null;
    clockTimes.current = [];
    setHold(false);
    setRecording(false);
    setLockMode(false);
    setFill(false);
    setTrack(0);
    setOctave(DEFAULT_OCTAVE);
    setMidiLearn(null);
    setChainPosition(-1);
    setPreview({ track: -1, state: "stopped" });
    setPianoEntryLength(DEFAULT_PIANO_LENGTH);
    setStepRecordLength("length");
    setStepRecordAdvance("step");
    setStepZoom(1);
    setStepFold(false);
    setTab("synth");
    setSearch("");
    setEngineFilter("all");
    setPresetName("");
    setExportBars(4);
    setMigration(null);
    setSampleRequest(null);
    setPluginWindow(undefined);
    setDebugOpen(false);
    setPendingNew(null);
    setModal(null);
    // Drop editor-local selections, gestures, and dialogs even on the same track.
    setStudioResetCount((count) => count + 1);
    const message = template === "empty"
      ? "Leeres Projekt mit zwölf Subtractive-Tracks angelegt."
      : "Projekt mit zwölf Presets angelegt.";
    notify(`${message} ${exported ? "Vorheriges Projekt als JSON exportiert." : "Vorheriges Projekt ist per Undo wiederherstellbar."}`);
  };
  const duplicatePattern = () => {
    const source = projectRef.current.activePattern;
    const target = (source + 1) % PATTERN_COUNT;
    checkpoint();
    updateProject((p) => ({
      ...p,
      activePattern: target,
      patternSettings: p.patternSettings.map((settings, i) =>
        i === target ? { ...p.patternSettings[source] } : settings,
      ),
      tracks: p.tracks.map((t) => ({
        ...t,
        patterns: t.patterns.map((pat, i) =>
          i === target ? clone(t.patterns[source]) : pat,
        ),
      })),
    }));
    notify(`Pattern nach ${patternLabel(target)} dupliziert.`);
  };
  const changeMode = (which: number, mode: EditorMode) => {
    if (projectRef.current.tracks[which].mode === mode) return;
    const source = projectRef.current.tracks[which];
    // Chords and retrigs can yield more notes than a piano-roll pattern holds;
    // such a pattern could not be loaded again, so the change is refused.
    const converted = mode === "piano" ? source.patterns.map((pat) => ({ ...pat, notes: stepsToNotes(playedPattern(pat)) })) : undefined;
    const full = converted ? converted.findIndex((pat) => pat.notes.length > MAX_PIANO_NOTES) : -1;
    if (converted && full >= 0) {
      notify(`Track ${which + 1}: Pattern ${patternLabel(full)} ergäbe ${converted[full].notes.length} Noten, die Piano Roll fasst höchstens ${MAX_PIANO_NOTES}. Akkorde oder Retrigs reduzieren.`);
      return;
    }
    stop(); setLockMode(false); setRecording(false); recordRef.current = false;
    if (converted) {
      checkpoint();
      changeTrack(which, { mode, patterns: converted });
      notify(`Track ${which + 1}: alle Patterns als Piano Roll übernommen.`);
    } else {
      const result = source.patterns.map((pat) => migrateToSteps(pat, effectiveSwing(pat, projectRef.current)));
      setMigration({ track: which, patterns: source.patterns.map((pat, i) => ({ ...pat, steps: result[i].steps, ...(pat.euclid ? { euclid: { ...pat.euclid, enabled: false, pressed: [], originals: [] } } : {}), pianoBackup: clone({ notes: pat.notes, steps: pat.steps, length: pat.length, division: pat.division, direction: pat.direction, swingMode:pat.swingMode,swing:pat.swing,swingResolution:pat.swingResolution }) })), reports: result.map((r) => r.report) });
    }
  };
  const confirmMigration = () => {
    if (!migration) return;
    checkpoint();
    changeTrack(migration.track, { mode: "step", patterns: migration.patterns });
    setLockMode(false); setMigration(null);
    notify("Track migriert. Die ursprüngliche Piano Roll bleibt wiederherstellbar.");
  };
  /** A copied pattern for a track: same mode as copied, steps shown as
   * notes on a piano-roll track, and piano notes turned into steps on a
   * step track by the same migration as a track-mode change. */
  const adoptPattern = (target: Track, copied: CopiedPattern, index: number): { pattern: Pattern; report?: MigrationReport; tooMany?: number } => {
    const project = projectRef.current;
    const pattern = clone(copied.pattern);
    const fitLength = (p: Pattern) => project.patternSettings[index].mode === "pattern"
      ? resizePattern(p, target.mode, target.patterns[index].length) : p;
    if (target.mode === copied.mode) return { pattern: fitLength(pattern) };
    if (target.mode === "piano") {
      const notes = stepsToNotes(playedPattern(copied.pattern));
      // `tooMany`: more notes than a piano-roll pattern holds; not pasted.
      return { pattern: fitLength({ ...pattern, notes }), ...(notes.length > MAX_PIANO_NOTES ? { tooMany: notes.length } : {}) };
    }
    const result = migrateToSteps(copied.pattern, effectiveSwing(copied.pattern, project));
    const converted = {
      ...pattern,
      steps: result.steps,
      ...(pattern.euclid ? { euclid: { ...pattern.euclid, enabled: false, pressed: [], originals: [] } } : {}),
    };
    return { pattern: fitLength(converted), report: result.report };
  };
  const migrationNote = (reports: MigrationReport[]) => {
    const total = reports.reduce((sum, r) => ({ dropped: sum.dropped + r.dropped, timing: sum.timing + r.timing, lengths: sum.lengths + r.lengths, expression: sum.expression + r.expression }), { dropped: 0, timing: 0, lengths: 0, expression: 0 });
    return total.dropped + total.timing + total.lengths + total.expression === 0
      ? "Piano-Roll-Noten verlustfrei in Steps umgewandelt."
      : `Piano-Roll-Noten in Steps umgewandelt: ${total.dropped} Noten entfallen, ${total.timing} Zeitpunkte, ${total.lengths} Längen und ${total.expression} Ausdruckswerte angepasst.`;
  };
  /** Pastes go to the pattern the user picked: while running, a picked
   * pattern only follows the playing one. */
  const pasteTarget = () => cuedPattern ?? projectRef.current.activePattern;
  const copySound = (which: number) => {
    const t = projectRef.current.tracks[which];
    setSoundClipboard({ patch: clone(t.patch), name: t.name, track: which });
    notify(`Sound von Track ${which + 1} kopiert.`);
  };
  const pasteSound = (which: number) => {
    const copied = soundClipboard;
    if (!copied) return;
    if ((copied.patch.filterType === "comb" || needsAdvancedFilter(copied.patch) || needsEngineWorklet(copied.patch)) &&
      engineRef.current && !engineRef.current.combAvailable) {
      notify("Dieser Sound benötigt AudioWorklet über HTTPS oder localhost.");
      return;
    }
    checkpoint();
    engineRef.current?.panic(which);
    // Name, relations, mute/solo and patterns stay with the track.
    changeTrack(which, { patch: clone(copied.patch), name: copied.name });
    if (which === trackRef.current) setLockMode(false);
    notify(`Sound von Track ${copied.track + 1} in Track ${which + 1} eingefügt.`);
  };
  const copySequence = (which: number) => {
    const p = projectRef.current, t = p.tracks[which];
    setSequenceClipboard({ pattern: clone(t.patterns[p.activePattern]), mode: t.mode, track: which, source: p.activePattern, engine: t.patch.engine });
    notify(`Sequenz von Track ${which + 1} (${patternLabel(p.activePattern)}) kopiert.`);
  };
  const pasteSequence = (which: number) => {
    const copied = sequenceClipboard;
    if (!copied) return;
    const target = pasteTarget(), t = projectRef.current.tracks[which];
    const adopted = adoptPattern(t, copied, target);
    if (adopted.tooMany) {
      notify(`Die Sequenz ergäbe ${adopted.tooMany} Noten, die Piano Roll fasst höchstens ${MAX_PIANO_NOTES}. Nichts eingefügt.`);
      return;
    }
    checkpoint();
    changeTrack(which, { patterns: t.patterns.map((pat, j) => (j === target ? adopted.pattern : pat)) });
    // Locks of an engine's own parameters may do nothing on another engine.
    const locked = adopted.pattern.steps.some((step) => Object.keys(step.locks).length > 0) ||
      adopted.pattern.notes.some((n) => Object.keys(n.locks ?? {}).length > 0);
    notify(`Sequenz von Track ${copied.track + 1} (${patternLabel(copied.source)}) in Track ${which + 1} (${patternLabel(target)}) eingefügt.` +
      (target !== projectRef.current.activePattern ? " Sie spielt nach dem laufenden Pattern." : "") +
      (adopted.report ? ` ${migrationNote([adopted.report])}` : "") +
      (locked && copied.engine !== t.patch.engine ? " Parameter-Locks einer anderen Engine wirken hier teils nicht." : ""));
  };
  const restorePiano = (which: number) => {
    stop(); checkpoint(); setLockMode(false);
    const t = projectRef.current.tracks[which];
    changeTrack(which, { mode: "piano", patterns: t.patterns.map((pat) => ({ ...pat, ...(pat.pianoBackup ? clone(pat.pianoBackup) : {}) })) });
    notify("Ursprüngliche Piano Roll wiederhergestellt.");
  };
  const randomPattern = () => {
    checkpoint();
    if (current.mode === "piano") {
      const scale = currentPattern.scale.enabled ? currentPattern.scale : { enabled: true, root: 0, name: "minorPentatonic" as const };
      const notes = generateNotes({ kind: "melody", from: 0, to: currentPattern.length, grid: 1, density: .45, pulses: 5, cycle: 16, octave: 3, octaves: 2, gate: .8, velocity: .8, order: "up" }, scale, []);
      changePattern(track, { notes });
      notify(`Pattern generiert · ${["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][scale.root]} ${SCALES[scale.name].label}.`);
      return;
    }
    const scale = [0, 3, 5, 7, 10],
      root = track === 1 ? 36 : track === 2 ? 72 : 48;
    const generated = Array.from({ length: MAX_STEPS }, (_, i) => ({
        ...makeStep(),
        on:
          i < currentPattern.length &&
          Math.random() < (track === 1 ? 0.28 : 0.45),
        note:
          track === 1 || track === 2
            ? root
            : root +
              scale[Math.floor(Math.random() * scale.length)] +
              (Math.random() > 0.85 ? 12 : 0),
        velocity: 0.45 + Math.random() * 0.5,
        probability: Math.random() > 0.8 ? 0.7 : 1,
      }));
    changePattern(track, (pat) => replaceSteps(pat, generated));
    notify("Pattern generiert · C-Moll-Pentatonik.");
  };
  const allPresets = [...PRESETS, ...userPresets].filter(
    (p) =>
      (engineFilter === "all" || p.engine === engineFilter) &&
      `${p.name} ${p.engine}`.toLowerCase().includes(search.toLowerCase()),
  );
  const midi = midiRef.current;
  void midiVersion;
  const closeModal = useCallback(() => { setModal(null); setPendingNew(null); }, []);
  const changeKeyboardVisibility = (visible: boolean) => {
    setKeyboardVisible(visible);
    if (!visible) setKeyboardCompact(false);
  };

  // Debug monitor: runs while switched on and audio runs; the project goes
  // into its export, so a report says what played.
  const debugOn = useSyncExternalStore(debugMonitor.subscribe, () => debugMonitor.getState().enabled);
  useEffect(() => {
    debugMonitor.connect(audioReady ? engineRef.current : null, () => {
      const p = projectRef.current;
      return {
        tempo: p.tempo, swing: p.swing, master: p.master, activePattern: p.activePattern,
        tracks: p.tracks.map((t, i) => ({
          track: i + 1, name: t.label || t.name, engine: t.patch.engine, voiceMode: t.patch.voiceMode, unison: t.patch.unison,
          level: t.patch.level, mute: t.mute, solo: t.solo, modulations: t.patch.mods.length,
          attack: t.patch.attack, release: t.patch.release, panSpread: t.patch.panSpread,
        })),
      };
    });
  }, [audioReady]);

  // The plugin window follows its plugin: another plugin in the send gets
  // its own window (key); a send without one (or no window) closes it. A
  // Track FX window belongs to its track and slot: it closes when another
  // track is selected (the panel knobs, and so the window's writes, act on
  // the selected track) or the slot no longer plays that plugin.
  const trackWindow = typeof pluginWindow === "object" ? pluginWindow : undefined;
  const windowTrack = trackWindow && current.id === trackWindow.trackId ? current : undefined;
  const windowId = pluginWindow === undefined ? undefined
    : pluginWindow === "resonator" ? MASTER_RESONATOR_ID
    : typeof pluginWindow === "object" ? windowTrack?.patch.fxPlugins?.[pluginWindow.slot]?.id
    : project.masterFx.sends[pluginWindow].plugin?.id;
  const windowPlugin = windowId ? pluginHost.plugins[windowId] : undefined;
  const windowGone = pluginWindow !== undefined && !windowPlugin?.module.ui;
  useEffect(() => { if (windowGone) setPluginWindow(undefined); }, [windowGone]);
  const session = projectSession.current;
  const pianoZoomKey = `${track}:${project.activePattern}`;
  /** While running, a pattern follows at the end of the playing one. */
  const selectPattern = (activePattern: number, immediate: boolean) => {
    const transport = transportRef.current;
    jamControls.withdrawPattern();
    if (transport?.running && !immediate) {
      const cued = activePattern === projectRef.current.activePattern ? null : activePattern;
      transport.cue(cued);
      setCuedPattern(cued);
      return;
    }
    setLockMode(false);
    setCuedPattern(null);
    updateProject((p) => ({ ...p, activePattern }));
  };
  jamControls.app = {
    engine: () => engineRef.current, transport: () => transportRef.current,
    project: () => projectRef.current, base: auditionedProject,
    commit: (next) => { projectRef.current = next; setProject(next); },
    selectPattern, cued: () => cuedRef.current, fill: () => fillRef.current, setFill,
    refresh: () => {
      engineRef.current?.update(playedProject());
      transportRef.current?.plan();
      previewRef.current?.plan();
    },
  };
  /** The step sequencer: the whole view or, with `dock`, the selected track's
   * steps in the keyboard panel. Never both at once. */
  const sequencer = (dock: boolean) => (
    <Sequencer
      dock={dock}
      project={project}
      onMode={changeMode}
      onRestorePiano={restorePiano}
      onNotes={(which, notes) => { checkpoint(); changePattern(which, { notes }); }}
      onAudition={(which, note, velocity) => { const request = playRequest.current; void ensureAudio().then((engine) => { if (request === playRequest.current) engine.play(which, note, velocity, playedProject().tracks[which].patch, engine.context.currentTime, .2); }).catch((e) => notify(errorMessage(e))); }}
      onUndo={undo} onRedo={redo}
      noteClipboard={noteClipboard} onNoteClipboard={setNoteClipboard}
      pianoEntry={{ pianoLength, lastNumericLength, setPianoLength, stepRecordLength, setStepRecordLength, stepRecordAdvance, setStepRecordAdvance }}
      pianoZoom={pianoZooms[pianoZoomKey] ?? null}
      onPianoZoom={(zoom) => setPianoZooms((previous) => (previous[pianoZoomKey] ?? null) === zoom
        ? previous : { ...previous, [pianoZoomKey]: zoom })}
      onImportMidi={(which, onImported, files) => setMidiImport({ track: which, slot: projectRef.current.activePattern, files, onImported })}
      getPosition={(which) => previewRef.current?.position(which)?.step ?? transportRef.current?.position(which)?.step ?? null}
      preview={preview} onPlayTrack={(which) => void playTrack(which)} onPauseTrack={() => previewRef.current?.pause()}
      onStopTrack={() => { playRequest.current++; previewRef.current?.stop(); }}
      track={track}
      selectTrack={selectTrack}
      selectedStep={selectedStep}
      setStep={setSelectedStep}
      page={dock ? keyboardPage : page}
      setPage={dock ? setKeyboardPage : setPage}
      playing={playing || preview.state === "playing"}
      recording={recording}
      lockMode={lockMode}
      setLockMode={setLockMode}
      fill={fill}
      setFill={setFill}
      onStep={changeStep}
      onTrack={(which, partial) => {
        // The sequencer flushes queued Shift+Mute/Solo switches on unmount.
        if (projectSession.current === session) changeTrack(which, partial);
      }}
      onPattern={changePattern}
      onPatternLength={changePatternLength}
      onPatternTiming={editPatternTiming}
      onPatternMode={changePatternMode}
      onCheckpoint={checkpoint}
      onSelectPattern={selectPattern}
      cuedPattern={cuedPattern}
      chainPosition={playing ? chainPosition : -1}
      onChain={(patch) => {
        checkpoint();
        updateProject((p) => ({ ...p, ...patch }));
      }}
      onDuplicatePattern={duplicatePattern}
      onCopy={() => {
        setClipboard({
          source: project.activePattern,
          tracks: project.tracks.map((t) =>
            ({ pattern: clone(t.patterns[project.activePattern]), mode: t.mode }),
          ),
        });
        notify(`Pattern ${patternLabel(project.activePattern)} aller zwölf Tracks kopiert.`);
      }}
      onPaste={(editor) => {
        if (!clipboard) return;
        const target = pasteTarget();
        const adopted = projectRef.current.tracks.map((t, i) =>
          t.mode === editor ? adoptPattern(t, clipboard.tracks[i], target) : null);
        if (!adopted.some(Boolean)) return;
        const full = adopted.findIndex((a) => a?.tooMany);
        if (full >= 0) {
          notify(`Track ${full + 1}: das Pattern ergäbe ${adopted[full]!.tooMany} Noten, die Piano Roll fasst höchstens ${MAX_PIANO_NOTES}. Nichts eingefügt.`);
          return;
        }
        checkpoint();
        updateProject((p) => ({
          ...p,
          tracks: p.tracks.map((t, i) => {
            const pasted = adopted[i];
            return !pasted || t.mode !== editor ? t : {
              ...t,
              patterns: t.patterns.map((pat, j) => (j === target ? pasted.pattern : pat)),
            };
          }),
        }));
        const reports = adopted.flatMap((a) => (a?.report ? [a.report] : []));
        notify(`Pattern ${patternLabel(clipboard.source)} in ${patternLabel(target)} eingefügt (${editor === "step" ? "Step" : "Piano-Roll"}-Tracks).` +
          (target !== project.activePattern ? " Es spielt nach dem laufenden Pattern." : "") +
          (reports.length ? ` ${migrationNote(reports)}` : ""));
      }}
      onClear={() => {
        checkpoint();
        changePattern(track, current.mode === "piano" ? { notes: [] } : (pat) => replaceSteps(pat, Array.from({ length: MAX_STEPS }, makeStep)));
        notify(
          `Pattern von Track ${track + 1} geleert. Undo ist verfügbar.`,
        );
      }}
      onRandom={randomPattern}
      hasClipboard={!!clipboard}
      zoom={dock ? 1 : stepZoom}
      setZoom={setStepZoom}
      fold={!dock && stepFold}
      setFold={setStepFold}
      stepClipboard={stepClipboard}
      onStepClipboard={setStepClipboard}
      onPasteStep={(which, index, step) => {
        checkpoint();
        changeStep(which, index, step);
      }}
      onPreviewStep={(which, step, index, span) => void previewStep(which, step, index, span)}
      onSoundLength={(which, decides) => {
        const choice = lengthChoice(projectRef.current.tracks[which].patch);
        if (!choice || choice.decides === decides) return;
        checkpoint();
        changePatch(decides ? choice.gate : choice.own, which);
        notify(decides ? `${choice.what} Gate: die Step-Länge bestimmt, wie lange der Klang spielt.`
          : `${choice.what} One-shot: der Klang spielt seine eigene Länge.`);
      }}
      onEuclid={(which, change) => {
        // Switching is one undo step; settings change like other pattern settings.
        if (!change.patch) checkpoint();
        updateProject((q) => ({ ...q, tracks: q.tracks.map((t, i) => i !== which ? t : { ...t,
          patterns: t.patterns.map((pat, j) => j !== q.activePattern ? pat : change.patch
            ? { ...pat, euclid: { ...(pat.euclid ?? makeEuclid()), ...change.patch } }
            : setEuclid(pat, !!change.on, change.convert)) }) }));
        if (change.convert) notify(`Track ${which + 1}: Euklid-Folge als Trigs übernommen. Undo ist verfügbar.`);
      }}
      stepsClipboard={stepsClipboard}
      onStepsClipboard={setStepsClipboard}
      onSteps={(edits) => {
        checkpoint();
        updateProject((q) => ({ ...q, tracks: q.tracks.map((t, i) => {
          const mine = edits.filter((e) => e.track === i);
          if (!mine.length) return t;
          return { ...t, patterns: t.patterns.map((pat, j) => j !== q.activePattern ? pat : { ...pat,
            ...mine.reduce((edited, e) => editStep(edited, e.index, e.patch), pat) }) };
        }) }));
      }}
    />
  );
  return (
    <ModulationProvider track={track} patch={patch} locks={stepLocks}
      read={()=>engineRef.current?.modulationReading(track)} release={()=>engineRef.current?.releaseModulationReading(track)}>
    <ParameterMenuProvider key={studioResetCount} track={track} mods={patch.mods} onCheckpoint={checkpoint} onRoute={(target, source, amount) => {
      const mods = appendModulation(projectRef.current.tracks[track].patch.mods, target, source, amount);
      if (!mods) return;
      checkpoint();
      changePatch({ mods }, track);
    }} onRouteEdit={(index, expected, edit) => {
      // Index plus source/target: routes may share both, and the list can
      // have changed since the menu was drawn. The menu checkpoints edits.
      const mods = projectRef.current.tracks[track].patch.mods, route = mods[index];
      if (!route || route.source !== expected.source || route.target !== expected.target) return;
      changePatch({ mods: mods.map((r, i) => (i === index ? { ...r, ...edit } : r)) }, track);
    }} onRouteRemove={(index, expected) => {
      const mods = projectRef.current.tracks[track].patch.mods, route = mods[index];
      if (!route || route.source !== expected.source || route.target !== expected.target) return;
      checkpoint();
      changePatch({ mods: mods.filter((_, i) => i !== index) }, track);
    }}>
    <PatternShortcutContext.Provider value={patternShortcut}>
    <div className="app-shell studio-viewport">
      {migration && <Modal title={`Track ${migration.track + 1} in Step-Sequencer migrieren?`} subtitle={`Vorschau für alle ${PATTERN_COUNT} Patterns dieses Tracks`} onClose={closeMigration}>
        <div className="migration-details">
          <p>Die Step-Ansicht unterstützt pro Position eine Note oder einen festen Akkord mit gemeinsamer Länge, Velocity und Trigger-Einstellungen. Nicht darstellbare Teile können beim Migrieren verloren gehen.</p>
          <ul>{migration.reports.map((r, i) => <li key={i}><b>{patternLabel(i)}:</b> {r.dropped + r.timing + r.lengths + r.expression === 0 ? "Verlustfrei übertragbar." : `${r.dropped} Noten entfallen · ${r.timing} Zeitpunkte/Richtungsabläufe angepasst · ${r.lengths} Längen angepasst · ${r.expression} Ausdrucks-/Trigger-Einstellungen vereinheitlicht.`}</li>)}</ul>
          <p>Die Zuordnung behält möglichst viele passende Akkordtöne. Bei Konflikten bestimmen die stärksten Noten die gemeinsamen Werte. Es werden keine zusätzlichen Akkordtöne erzeugt.</p>
          <p>Deine ursprünglichen Piano-Roll-Noten bleiben im Projekt gespeichert und lassen sich über „Original-Piano-Roll wiederherstellen“ zurückholen.</p>
        </div>
        <div className="migration-actions"><button className="small-button" onClick={closeMigration}>Abbrechen</button><button className="primary-button" onClick={confirmMigration}>Jetzt migrieren</button></div>
      </Modal>}
      <header className="topbar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setTab("synth");
            setView("synthesizer");
          }}
          aria-label="PHASE Studio"
        >
          <span className="brand-mark">
            <svg viewBox="0 0 34 32">
              <path d="M3 25V7l9 18V7l10 18V7l9 18" />
            </svg>
          </span>
          <span>
            PHASE<small>SOUND IN MOTION</small>
          </span>
        </a>
        <div className="topbar-divider" />
        <button className="project-switch" onClick={() => setModal("project")}>
          <span>
            <i className={saveState === "error" || saveState === "conflict" ? "error" : ""} />
            {project.name}
          </span>
          <small>STUDIO SESSION / {patternLabel(project.activePattern)}</small>
          <ChevronDown size={13} />
        </button>
        <div className="transport">
          <div className="tempo-control">
            <TempoInput value={project.tempo} onChange={(tempo) => updateProject((p) => ({ ...p, tempo }))} />
            <button
              onClick={() => {
                const now = performance.now();
                const taps = tapRef.current.filter((t) => now - t < 2200);
                taps.push(now);
                tapRef.current = taps.slice(-5);
                if (taps.length > 1) {
                  const bpm =
                    60000 /
                    ((taps[taps.length - 1] - taps[0]) / (taps.length - 1));
                  updateProject((p) => ({
                    ...p,
                    tempo: clamp(Math.round(bpm), 40, 240),
                  }));
                }
              }}
              title="Tempo tappen"
            >
              TAP
            </button>
          </div>
          <div className="transport-buttons">
            <button
              className={`play-button ${playing ? "playing" : ""}`}
              onClick={togglePlay}
              aria-label={playing ? "Sequencer pausieren" : transportRef.current?.paused ? "Sequencer fortsetzen" : "Sequencer starten"}
              title="Play / Pause · Stop setzt auf den Anfang zurück · Leertaste: Start / Stop"
            >
              {playing ? (
                <Pause size={16} fill="currentColor" />
              ) : (
                <Play size={16} fill="currentColor" />
              )}
            </button>
            <IconButton label="Stop und alle Noten beenden" onClick={stop}>
              <Square size={12} fill="currentColor" />
            </IconButton>
            <IconButton
              label="Live-Aufnahme in Steps"
              onClick={() => {
                setRecording(!recording);
                notify(
                  !recording
                    ? "Live Rec: Noten werden im gewählten Track-Editor aufgenommen."
                    : "Live-Aufnahme beendet.",
                );
              }}
              active={recording}
              className="record-button"
            >
              <Circle size={13} fill={recording ? "currentColor" : "none"} />
            </IconButton>
          </div>
          <div className="position-display">
            <span>{String(track + 1).padStart(2, "0")}</span>
            <b>:</b>
            <TrigPosition track={track} />
            <small>TRACK / TRIG</small>
          </div>
        </div>
        <Sampling ensureAudio={ensureAudio} audioReady={audioReady} tempo={project.tempo} tracks={project.tracks}
          selectedTrack={track} library={librarySamples} onLibrary={setCustomSamples} request={sampleRequest}
          onAcceptRequest={(request, allowed) => {
            setSampleRequest(current => current === request ? null : current);
            const edit = dialogEdit.current;
            if (edit?.request !== request) return allowed;
            dialogEdit.current = undefined;
            if (!allowed || !edit.current() || !sameProject(edit.session, "Sample öffnen")) return false;
            closeSamples();
            return true;
          }}
          onSamples={(keys) => openSamples({ keys })}
          onAssign={assignCustomSample} notify={notify} onTake={stopAfterSampling} />
        <AudioRecordButton recording={audioRecording} ensureAudio={ensureAudio} />
        <div className="topbar-actions">

          <IconButton label="Projekt speichern" onClick={() => void saveNow()}>
            <Save size={16} />
          </IconButton>
          <IconButton
            label="Projekt und Audio exportieren"
            onClick={() => setModal("export")}
          >
            <ArrowDownToLine size={16} />
          </IconButton>
          <button
            className={`audio-button ${audioReady ? "enabled" : ""}`}
            title={audioReady ? "Audio anhalten" : "Audio starten, um das Instrument zu hören"}
            aria-label={audioReady ? "Audio anhalten" : "Audio starten"}
            aria-pressed={audioReady}
            onClick={async () => {
              if (audioReady) {
                stop();
                await audioRecording.stopAudio();
                await (engineRef.current?.context as AudioContext)?.suspend();
                setAudioReady(false);
              } else
                try {
                  await ensureAudio();
                } catch {
                  /* displayed */
                }
            }}
            disabled={audioBusy}
          >
            {audioBusy ? (
              <LoaderCircle size={13} className="spin" />
            ) : (
              <Power size={13} />
            )}
            <span>{audioReady ? "AUDIO ON" : "AUDIO START"}</span>
            <i />
          </button>
        </div>
        <div className="topbar-utilities">
          {" "}
          <span
            className={`local-status save-${saveState}`}
            title={
              saveState === "saved"
                ? "Lokal gespeichert"
                : saveState === "error"
                  ? "Speichern fehlgeschlagen – Projekt exportieren"
                  : saveState === "conflict"
                    ? "Ein anderer Tab hat gespeichert: Neu laden übernimmt seine Fassung, „Projekt speichern“ ersetzt sie"
                    : "Wird gespeichert"
            }
            aria-live="polite"
          >
            {saveState === "saved" ? (
              <Check size={11} />
            ) : saveState === "error" || saveState === "conflict" ? (
              <Circle size={10} />
            ) : (
              <LoaderCircle size={11} className="spin" />
            )}
            {saveState === "saved"
              ? "SAVED LOCALLY"
              : saveState === "error"
                ? "EXPORT TO SAVE"
                : saveState === "conflict"
                  ? "OTHER TAB SAVED"
                  : "SAVING…"}
          </span>
          <IconButton
            label={debugOn ? "Debug-Monitor (läuft)" : "Debug-Monitor"}
            active={debugOpen || debugOn}
            onClick={() => setDebugOpen((open) => !open)}
          >
            <Bug size={14} />
          </IconButton>
          <IconButton
            label="Bedienung und Tastenkürzel"
            onClick={() => setModal("help")}
          >
            <CircleHelp size={14} />
          </IconButton>
          <IconButton
            label="MIDI-Einstellungen"
            active={midiConnected}
            onClick={() => setModal("midi")}
          >
            <PlugZap size={16} />
          </IconButton>
          <IconButton
            label="Studio-Einstellungen"
            onClick={() => setModal("settings")}
          >
            <Settings2 size={14} />
          </IconButton>
        </div>
      </header>
      <div className="studio-body">
        <aside className="rack-sidebar">
          <div className="rack-heading">
            <span className="eyebrow">INSTRUMENT RACK</span>
          </div>
          <InstrumentRack tracks={project.tracks} activePattern={project.activePattern} selected={track}
            clipboard={{
              sound: soundClipboard && `T${String(soundClipboard.track + 1).padStart(2, "0")} · ${soundClipboard.name}`,
              sequence: sequenceClipboard && `T${String(sequenceClipboard.track + 1).padStart(2, "0")} · ${patternLabel(sequenceClipboard.source)}`,
            }}
            onCopySound={copySound} onPasteSound={pasteSound}
            onCopySequence={copySequence} onPasteSequence={pasteSequence} engine={audioReady ? engineRef.current : undefined}
            onSelect={selectTrack} onSwitch={(index, key) => {
              checkpoint();
              changeTrack(index, { [key]: !projectRef.current.tracks[index][key] });
            }} onFader={(index, fader) => {
              // Like the master volume: a mixer move, no undo step per tick.
              if (fader !== projectRef.current.tracks[index].fader) changeTrack(index, { fader });
            }} onRename={(index, text) => {
              // An empty name shows the preset name again.
              const label = text.trim().slice(0, TRACK_LABEL_MAX);
              if (label === projectRef.current.tracks[index].label) return;
              checkpoint();
              changeTrack(index, { label });
            }} />
          <div className="sidebar-bottom">
            {/* Heading, scope and meter open the Master FX panel; the volume
                slider below stays outside, so dragging it never switches views. */}
            <div className="master-output-link" title="Master FX öffnen" onClick={() => setView("master")}>
              <button type="button" className="master-heading" aria-label="Master Output: Master FX öffnen">
                <span className="eyebrow">MASTER OUTPUT</span>
                <Headphones size={13} aria-hidden="true" />
              </button>
              <Scope analyser={engineRef.current?.analyser} active={audioReady} />
              <LevelMeter
                analyser={audioReady ? engineRef.current?.analyser : undefined}
              />
            </div>
            <label className="master-volume">
              <Volume2 size={14} />
              <input
                aria-label="Master volume"
                type="range"
                min="0"
                max="1"
                step=".01"
                value={project.master}
                onChange={(e) =>
                  updateProject((p) => ({ ...p, master: +e.target.value }))
                }
              />
              <output>{Math.round(project.master * 100)}%</output>
            </label>
            <div className="master-meta">
              <span>
                {audioInfo.sampleRate
                  ? `${audioInfo.sampleRate / 1000} kHz`
                  : "WEB AUDIO"}
              </span>
              <span>STEREO OUT</span>
            </div>
          </div>
        </aside>
        <main className="studio-main">
          <div className="main-heading">
            <nav
              className="workspace-tabs"
              role="tablist"
              aria-label="Arbeitsbereich"
              onKeyDown={(event) => {
                // The Performance view is played: Space is Play right away.
                if (event.code === "Space" && view !== "performance") event.stopPropagation();
                const current = WORKSPACES.findIndex(({ id }) => id === view);
                const last = WORKSPACES.length - 1;
                const index = event.key === "Home" ? 0 : event.key === "End" ? last
                  : event.key === "ArrowLeft" ? (current + last) % WORKSPACES.length
                  : event.key === "ArrowRight" ? (current + 1) % WORKSPACES.length : -1;
                if (index < 0) return;
                event.preventDefault();
                const next = WORKSPACES[index].id;
                setView(next);
                event.currentTarget.querySelector<HTMLButtonElement>(`#workspace-tab-${next}`)?.focus();
              }}
            >
              {WORKSPACES.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  id={`workspace-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={view === id}
                  aria-controls={view === id ? `workspace-panel-${id}` : undefined}
                  tabIndex={view === id ? 0 : -1}
                  onClick={() => setView(id)}
                >
                  <Icon size={15} aria-hidden="true" />
                  {label}
                  {id === "performance" && <JamLight />}
                </button>
              ))}
            </nav>
            <div className="swing-control">
              <Waves size={12} />
              <label>
                SWING
                <input
                  aria-label="Swing"
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={project.swing}
                  onChange={(e) =>
                    updateProject((p) => ({ ...p, swing: +e.target.value }))
                  }
                />
                <output>{Math.round(project.swing * 100)}%</output>
              </label>
              <Select label="Globale Swing-Auflösung" value={project.swingResolution} onChange={v=>{checkpoint();updateProject(p=>({...p,swingResolution:+v as 8|16}));}}><option value="8">1/8</option><option value="16">1/16</option></Select>
            </div>
            <div className="main-heading-actions">
              {lockMode && current.mode === "step" && (
                <button
                  type="button"
                  className="lock-context"
                  title="Vorheriger Trig (A) · mit Shift: vorheriger Step, auch ein leerer"
                  aria-label="P-LOCK: vorheriger Trig"
                  onClick={(e) => jumpStep(-1, e.shiftKey)}
                >
                  <ChevronLeft size={11} aria-hidden="true" />
                </button>
              )}
              {lockMode && (
                // Clicking ends P-LOCK: the controls show the track's own
                // values again.
                <button
                  type="button"
                  className="lock-context"
                  title="P-LOCK beenden: Die Regler zeigen und ändern wieder die Werte des Tracks."
                  aria-label={`P-LOCK auf Track ${track + 1}, Step ${selectedStep + 1} beenden`}
                  onClick={() => setLockMode(false)}
                >
                  {/* As many digits as the longest number: the arrows stay
                      under the pointer. */}
                  P-LOCK · T{track + 1} / STEP {String(selectedStep + 1).padStart(String(currentPattern.length).length, "0")}
                  <X size={11} aria-hidden="true" />
                </button>
              )}
              {lockMode && current.mode === "step" && (
                <button
                  type="button"
                  className="lock-context"
                  title="Nächster Trig (Ä) · mit Shift: nächster Step, auch ein leerer"
                  aria-label="P-LOCK: nächster Trig"
                  onClick={(e) => jumpStep(1, e.shiftKey)}
                >
                  <ChevronRight size={11} aria-hidden="true" />
                </button>
              )}
              <div className="temp-save-actions">
                <button
                  type="button"
                  className="heading-action"
                  title="Pattern temporär sichern (T)"
                  aria-label="Pattern temporär sichern (T)"
                  disabled={!!migration}
                  onClick={savePattern}
                >
                  <Save size={14} aria-hidden="true" /> <span>T.Save</span>
                </button>
                <button
                  type="button"
                  className="heading-action"
                  title="Gesicherten Pattern-Zustand neu laden (R)"
                  aria-label="Gesicherten Pattern-Zustand neu laden (R)"
                  disabled={!!migration || !project.tempSaves?.[project.activePattern]}
                  onClick={reloadPattern}
                >
                  <RotateCcw size={14} aria-hidden="true" /> <span>Reload</span>
                </button>
              </div>
              <button
                onClick={() => changeKeyboardVisibility(!keyboardVisible)}
                className={`heading-action ${keyboardVisible && view !== "performance" ? "active" : ""}`}
                disabled={view === "performance"}
                aria-pressed={keyboardVisible}
                aria-label={keyboardVisible ? "Keyboard ausblenden" : "Keyboard einblenden"}
                title={view === "performance" ? "In der Performance-Sicht spielen die Tasten die Pads" : keyboardVisible ? "Keyboard ausblenden" : "Keyboard einblenden"}
              >
                <KeyboardIcon size={14} /> <span>Keyboard</span>
              </button>
              <div className="button-pair history-buttons" role="group" aria-label="Verlauf">
                <IconButton
                  label="Rückgängig (Ctrl+Z)"
                  disabled={!undoAvailable}
                  onClick={undo}
                >
                  <Undo2 size={15} />
                </IconButton>
                <IconButton
                  label="Wiederholen (Ctrl+Shift+Z / Ctrl+Y)"
                  disabled={!redoAvailable}
                  onClick={redo}
                >
                  <Redo2 size={15} />
                </IconButton>
              </div>
              <button
                className="text-button browse-sounds"
                onClick={openLibrary}
                aria-label="Sound-Bibliothek öffnen"
                title="Sound-Bibliothek öffnen"
              >
                <FolderOpen size={13} /> <span>Browse sounds</span> <ArrowRight size={12} />
              </button>
            </div>
          </div>
          {view === "synthesizer" && (
            <Instrument
              patch={patch}
              strip={audioReady ? engineRef.current?.trackStrip(track) : undefined}
              color={current.color}
              tempo={project.tempo}
              sampleRate={audioInfo.sampleRate || 48000}
              tab={tab}
              setTab={setTab}
              onPatch={(partial) => {
                if (
                  partial.filterType === "comb" &&
                  engineRef.current &&
                  !engineRef.current.combAvailable
                ) {
                  notify(
                    "Comb ist in diesem Audiokontext nicht verfügbar. Bitte AudioWorklet über HTTPS oder localhost verwenden.",
                  );
                  return;
                }
                if (partial.mods && (partial.mods.length !== patch.mods.length || partial.mods.some((m, i) => m.target !== patch.mods[i]?.target || m.source !== patch.mods[i]?.source))) checkpoint();
                if (partial.voiceMode || partial.engine) engineRef.current?.panic(track);
                changePatch(partial);
              }}
              onCheckpoint={checkpoint}
              onOpenPlugin={(slot) => setPluginWindow({ trackId: current.id, slot })}
              onParam={setParam}
              onParams={setParams}
              locks={stepLocks ?? {}}
              onLearn={(param) => {
                setMidiLearn({ track, param });
                notify(
                  `MIDI Learn: Bewege einen Hardware-Regler für ${param}.`,
                );
                if (!midiConnected) setModal("midi");
              }}
              onLibrary={openLibrary}
              onSave={openSavePreset}
              onRandom={randomizePatch}
              onRandomPanel={randomizePanel}
              onResetPanel={resetPanel}
              onPreset={cyclePreset}
              onSamples={(engine, slot) => openSamples({ engine, track, slot })}
              ownSamples={project.samples} onOwnSample={(sample, slot) => void pickOwnSample(sample, slot)}
              onRemoveOwnSample={removeOwnSample}
              pendingSample={(slot) => samplePicks.current.get(pickKey(track, slot))?.value}
              cancelSample={(slot) => samplePicks.current.delete(pickKey(track, slot))}
              wavetables={{
                own: project.wavetables, onPick: (table) => void pickWavetable(OWN_PREFIX + table.audio, () => table),
                onRecipe: (id) => void pickRecipe(id), onRemove: removeWavetable, onImport: (files) => void importWavetables(files),
                onExport: (table) => void exportWavetable(table).catch((e) => notify(`WAV: ${errorMessage(e)}`)),
                onCreate: () => setWavetableOpen(true),
                pending: () => samplePicks.current.get(pickKey(track))?.value,
                computing: computingTable?.track === track ? computingTable.name : undefined,
                cancel: () => { samplePicks.current.delete(pickKey(track)); setComputingTable(undefined); },
              }}
              customSamples={librarySamples}
              bindVoiceBank={bindVoiceBank}
              onVoicePreview={(audio, start = 0, end = 0) => {
                // Only the newest request plays: a stop (the editor closing)
                // or a newer preview cancels one still waiting for audio.
                const request = ++voicePreview.current;
                if (!audio) { engineRef.current?.stopRegionPreview(); return; }
                void ensureAudio().then((engine) => { if (request === voicePreview.current) return engine.previewRegion(audio, start, end); })
                  .catch((e) => notify(errorMessage(e)));
              }}
              onEditSample={() => { dialogEdit.current = undefined; setSampleRequest({ track }); }}
              onCustomSample={(id) => {
                const sample = librarySamples.find((item) => item.id === id), which = track;
                if (!sample) return;
                const idBefore = projectRef.current.tracks[which].id;
                const pick = beginSamplePick(which, `custom:${id}`);
                void assignCustomSample(sample, which, sample.root ?? 60, () => {
                  const target = projectRef.current.tracks[which];
                  return pick.current() && target?.id === idBefore && target.patch.engine === "sampler";
                })
                  .then((done) => { if (done) notify(`Custom-Sample geladen: ${sample.name}`); }).finally(pick.finish);
              }}
              relationCount={RELATION_KINDS.reduce((sum, kind) => sum + relationTargets(project.tracks, track, kind, false).length + relationSources(project.tracks, track, kind, false).length, 0)}
              relations={<TrackRelations tracks={project.tracks} index={track} patch={patch} onSelect={selectTrack}
                onChange={(which, kind, relation) => {
                  checkpoint();
                  changeTrack(which, { relations: { ...projectRef.current.tracks[which].relations, [kind]: relation } });
                }}
                onCheckpoint={checkpoint}
                onTune={(which, duck) => changeTrack(which, { relations: { ...projectRef.current.tracks[which].relations, duck } })} />}
            />
          )}
          {view === "master" && (
            <MasterFX
              engine={audioReady ? engineRef.current ?? undefined : undefined}
              value={project.masterFx}
              tracks={project.tracks}
              tempo={project.tempo}
              onChange={changeMasterFx}
              onPluginState={storeMasterPlugin}
              onOpenPlugin={setPluginWindow}
            />
          )}
          {view === "performance" && (
            <Performance
              project={project}
              engine={audioReady ? engineRef.current ?? undefined : undefined}
              playing={playing}
              progress={() => transportRef.current?.progress() ?? null}
              cuedPattern={cuedPattern}
              fill={fill}
              onSetup={(change, step) => {
                if (step) checkpoint();
                updateProject((p) => ({ ...p, performance: { ...setupOf(p), ...change } }));
              }}
              onSend={(send) => {
                const { masterFx } = projectRef.current;
                changeMasterFx({ ...masterFx, enabled: true, sends: masterFx.sends.map((s, i) => i === send ? { ...s, enabled: true } : s) as typeof masterFx.sends });
              }}
            />
          )}
          {view === "sequencer" && sequencer(false)}
          {keyboardVisible && view !== "performance" && (
            <Keyboard
              active={activeNotes}
              compact={keyboardCompact}
              onToggleCompact={() => setKeyboardCompact((compact) => !compact)}
              hold={hold}
              onHold={toggleHold}
              onDown={(note) => keyDown(note)}
              onUp={(note) => keyUp(note)}
              chord={<ChordInputControls value={chordInput} onChange={changeChordInput}
                scale={currentPattern.scale}
                memory={project.tracks[track].patterns[project.activePattern].chordMemory}
                held={[...activeNotes]}
                onMemory={(chordMemory) => { checkpoint(); changePattern(track, { chordMemory }); }} />}
              scale={keysAreSlices ? undefined : currentPattern.scale}
              scaleControls={<KeyboardPanel button="SCALE" on={currentPattern.scale.enabled && !keysAreSlices} label="Skala des Keyboards" disabled={keysAreSlices}
                title={keysAreSlices ? "DA_VOICE spielt pro Taste einen Slice: Die Skala gilt hier nicht."
                  : `Skala: ${currentPattern.scale.enabled ? scaleLabel(currentPattern.scale) : "Aus"}`}>
                <ScaleControls scale={currentPattern.scale} choosing title="Skala ein- und ausschalten"
                  onChange={(scale) => { checkpoint(); changePattern(track, { scale }); }} />
                <p>Tasten außerhalb der Skala spielen die nächste Skalennote, bei gleichem Abstand die tiefere. Gilt auch für Computertasten, MIDI und Aufnahme.</p>
                <p>Eine Skala je Track und Pattern, gemeinsam mit Step-Dialog und Piano Roll.</p>
              </KeyboardPanel>}
              octave={octave}
              setOctave={setOctave}
              onSteps={() => setKeyboardSteps((on) => !on)}
              stepsHint={stepsHint}
              steps={stepsInKeyboard && sequencer(true)}
              pages={<StepPages page={keyboardPageIndex} last={keyboardLastPage} onPage={setKeyboardPage}
                from={keyboardPageIndex * currentPattern.division + 1}
                to={(keyboardPageIndex + 1) * currentPattern.division}
                title={`Takt ${keyboardPageIndex + 1} · Steps des aktiven Tracks`} />}
            />
          )}

        </main>
      </div>

      {midiLearn && (
        <div className="midi-learn-banner">
          <Radio size={14} className="pulse" /> MIDI LEARN{" "}
          <b>{midiLearn.param}</b>
          <span>Hardware-Regler bewegen</span>
          <button
            onClick={() => setMidiLearn(null)}
            aria-label="MIDI Learn abbrechen"
          >
            <X size={14} />
          </button>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={15} />
          <span>{toast}</span>
          <button onClick={() => setToast("")} aria-label="Hinweis schließen">
            <X size={13} />
          </button>
        </div>
      )}

      {samplesDialog && <SamplesDialog request={samplesDialog.request} samples={project.samples} tracks={project.tracks}
        library={librarySamples} ensureAudio={ensureAudio} onApply={applySamples}
        onEdit={(request, current) => {
          if (!current() || !sameProject(samplesDialog.session, "Sample öffnen")) return;
          dialogEdit.current = { request, current, session: samplesDialog.session };
          setSampleRequest(request);
        }} onClose={closeSamples} notify={notify} />}

      {midiImport && <MidiImport files={midiImport.files} track={project.tracks[midiImport.track]} slot={midiImport.slot}
        shared={project.patternSettings[midiImport.slot].mode === "pattern"} elsewhere={playing && project.activePattern !== midiImport.slot}
        playing={auditioning} ensureAudio={ensureAudio}
        onPreview={(preview) => void audition(midiImport.track, midiImport.slot, preview)}
        onImport={(edit, notes, name) => {
          const { track, slot, onImported } = midiImport;
          // Within the running sequencer the same notes simply play on.
          if (auditionRef.current?.solo) endAudition(); else clearAudition();
          setMidiImport(undefined);
          checkpoint();
          updateProject((p) => withPattern(p, track, slot, edit));
          onImported(notes, `${notes.length} ${notes.length === 1 ? "Note" : "Noten"} aus „${name}“ importiert.`);
        }}
        onClose={closeMidiImport} notify={notify} />}

      {wavetableOpen && <WavetableDialog tracks={project.tracks} selectedTrack={track} octave={octave} tables={project.wavetables} draft={wavetableDraft}
        ensureAudio={ensureAudio} onSave={saveWavetable} onAssign={setWavetable} onRemove={removeWavetable} notify={notify} onClose={closeWavetables} />}

      {modal === "library" && (
        <Modal
          title="A sound for every idea."
          subtitle="Entdecke einen Ausgangspunkt. Mach ihn zu deinem."
          onClose={closeModal}
          wide
        >
          <div className="library-toolbar">
            <label className="search-field">
              <Search size={15} />
              <input
                placeholder="Find a sound…"
                aria-label="Presets durchsuchen"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <Select
              label="Preset engine filter"
              value={engineFilter}
              onChange={setEngineFilter}
            >
              <option value="all">All engines</option>
              {ENGINES.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </Select>
            <button className="small-button" onClick={openSavePreset}>
              <Save size={12} /> Save current
            </button>
          </div>
          <div className="preset-grid">
            {allPresets.map((preset, i) => (
              <button
                className={`preset-card ${preset.name === patch.name ? "selected" : ""}`}
                key={`${preset.name}-${i}`}
                onClick={() => {
                  loadPreset(preset);
                  setModal(null);
                }}
              >
                <div>
                  <span className="eyebrow">
                    {ENGINES.find((e) => e.id === preset.engine)?.short}
                  </span>
                  <span>
                    {userPresets.some((p) => p.name === preset.name)
                      ? "USER"
                      : String(i + 1).padStart(2, "0")}
                  </span>
                </div>
                <Waveform patch={preset} />
                <strong>{preset.name}</strong>
                <span className="preset-card-meta">
                  {preset.voiceMode.toUpperCase()} <b>·</b>{" "}
                  {preset.cutoff < 1000 ? "DARK" : "BRIGHT"}{" "}
                  <ArrowRight size={13} />
                </span>
              </button>
            ))}
          </div>
          {allPresets.length === 0 && (
            <div className="empty-state">
              <Search size={24} />
              <h3>No sounds found.</h3>
              <p>
                Versuche einen anderen Suchbegriff oder eine andere
                Syntheseform.
              </p>
            </div>
          )}
          <div className="modal-footer">
            <span>
              {allPresets.length} SOUNDS / TRACK {String(track + 1).padStart(2, "0")}
            </span>
            <button
              className="text-button"
              onClick={() => void exportPatch()}
            >
              <Download size={12} /> Export current patch
            </button>
          </div>
        </Modal>
      )}

      {modal === "midi" && (
        <Modal
          title="Connect your instruments."
          subtitle="Noten, Controller und Clock. Direkt mit deiner Hardware."
          onClose={closeModal}
        >
          <div className="connection-status">
            <span className={`status-orb ${midiConnected ? "connected" : ""}`}>
              <PlugZap size={23} />
            </span>
            <div>
              <strong>
                {midiConnected ? "MIDI connected" : "MIDI is waiting"}
              </strong>
              <p>
                {midiConnected
                  ? `${midi.inputs.length} inputs · ${midi.outputs.length} outputs`
                  : "Chrome oder Edge · HTTPS oder localhost"}
              </p>
            </div>
            <button
              className="primary-button"
              onClick={() => void connectMidi()}
            >
              {midiConnected ? "Refresh" : "Connect MIDI"}
            </button>
          </div>
          {midiError && <p className="error-message">{midiError}</p>}
          <div className="settings-grid">
            <label>
              INPUT DEVICE
              <Select
                label="MIDI Input"
                value={midi.input}
                onChange={(v) => switchMidiInput(() => { midi.input = v; })}
              >
                <option value="all">All MIDI inputs</option>
                {midi.inputs.map((port) => (
                  <option value={port.id} key={port.id}>
                    {port.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              INPUT CHANNEL
              <Select
                label="MIDI input channel"
                value={midi.channel}
                onChange={(v) => switchMidiInput(() => { midi.channel = +v; })}
              >
                <option value="0">Omni / all channels</option>
                {Array.from({ length: 16 }, (_, i) => (
                  <option value={i + 1} key={i}>
                    {i + 1}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              OUTPUT DEVICE
              <Select
                label="MIDI Output"
                value={midi.output}
                onChange={(v) => {
                  midi.panic();
                  midi.output = v;
                  setMidiVersion((n) => n + 1);
                }}
              >
                <option value="none">No MIDI output</option>
                {midi.outputs.map((port) => (
                  <option value={port.id} key={port.id}>
                    {port.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              CLOCK SOURCE
              <Select
                label="MIDI clock source"
                value={externalClock ? "external" : "internal"}
                onChange={(v) => {
                  stop();
                  setExternalClock(v === "external");
                }}
              >
                <option value="internal">Internal tempo</option>
                <option value="external">External MIDI clock</option>
              </Select>
            </label>
          </div>
          <label className="toggle-row">
            <span>
              <strong>Send MIDI clock</strong>
              <small>24 PPQN und Start/Stop zum ausgewählten Ausgang</small>
            </span>
            <input
              type="checkbox"
              checked={midi.clockOut}
              onChange={(e) => {
                midi.clockOut = e.target.checked;
                setMidiVersion((n) => n + 1);
              }}
            />
          </label>
          <p className="info-note">
            Eingehende Noten spielen den ausgewählten Track. Ausgehende
            Keyboard- und Sequencer-Noten: Track 1–12 auf Kanal 1–12. Pitch Bend:
            ±2 Halbtöne. Sustain: CC64. CC1: Modwheel, CC7: Level, CC71:
            Resonanz, CC74: Cutoff.
          </p>
          <div className="midi-mapping">
            <div className="module-title">
              <h3>MIDI Learn mappings</h3>
              <button
                className="small-button"
                onClick={() => {
                  setBindings([]);
                  void writeStored("midiBindings", []);
                }}
              >
                Clear all
              </button>
            </div>
            <p>
              Rechtsklick auf einen Drehregler, dann Hardware-Regler bewegen.
            </p>
            {bindings.map((b) => (
              <div className="mapping-row" key={b.cc}>
                <span>CC {b.cc}</span>
                <span>
                  → TRACK {String(b.track+1).padStart(2,"0")} / {b.param==="fmAlgorithm"?"FM algorithm":PARAMETER_REGISTRY[b.param].label}
                </span>
                <button
                  onClick={() => {
                    const next = bindings.filter((x) => x.cc !== b.cc);
                    setBindings(next);
                    void writeStored("midiBindings", next);
                  }}
                  aria-label={`CC ${b.cc} Mapping entfernen`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {modal === "preset" && (
        <Modal
          title="Keep that sound."
          subtitle="Dein Preset wird inklusive aller Klangparameter und Samples gespeichert."
          onClose={closeModal}
        >
          <label className="field-label">
            PRESET NAME
            <input
              className="text-input"
              value={presetName}
              maxLength={80}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void savePreset();
              }}
            />
          </label>
          <div className="preset-preview">
            <Waveform patch={patch} />
            <span>
              {ENGINES.find((e) => e.id === patch.engine)?.label} ·{" "}
              {patch.voiceMode.toUpperCase()}
            </span>
          </div>
          <button
            className="primary-button full-width"
            disabled={!presetName.trim()}
            onClick={() => void savePreset()}
          >
            <Save size={14} /> Save to my sound library
          </button>
        </Modal>
      )}

      {modal === "project" && (
        <Modal
          title="Your next late-night idea."
          subtitle="Projekte bleiben auf diesem Gerät. JSON-Exporte enthalten auch Samples."
          onClose={closeModal}
        >
          <label className="field-label">
            PROJECT NAME
            <input
              className="text-input"
              value={project.name}
              maxLength={80}
              onChange={(e) =>
                updateProject((p) => ({ ...p, name: e.target.value }))
              }
            />
          </label>
          <div className="project-actions">
            <button
              onClick={() => {
                void saveNow();
              }}
            >
              <Save size={20} />
              <strong>Save project</strong>
              <span>Im Browser speichern</span>
            </button>
            <button onClick={() => void exportJson()}>
              <Download size={20} />
              <strong>Export project</strong>
              <span>Mit eingebetteten Samples</span>
            </button>
            <label>
              <Upload size={20} />
              <strong>Open project / patch</strong>
              <span>PHASE JSON importieren</span>
              <input
                type="file"
                accept=".json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importFile(file);
                  e.target.value = "";
                }}
              />
            </label>
            {pendingNew ? (
              <div className="project-create-confirm" role="group" aria-labelledby="new-project-question">
                <p>
                  <strong id="new-project-question">Aktuelles Projekt „{project.name}“ vorher speichern?</strong>
                  <span>
                    Der Browser hält nur ein Projekt: {pendingNew === "empty" ? "New empty project" : "New project"} ersetzt
                    das automatisch gespeicherte. Speichern exportiert das aktuelle Projekt mit Samples als JSON-Datei,
                    die „Open project“ später wieder öffnet.
                  </span>
                </p>
                <div>
                  <button className="primary" autoFocus onClick={() => void exportJson().then((done) => { if (done && projectSession.current === session) newProject(pendingNew, true); })}>
                    <Download size={15} /> Speichern und neu
                  </button>
                  <button onClick={() => newProject(pendingNew)}>Ohne Speichern</button>
                  <button onClick={() => setPendingNew(null)}>Abbrechen</button>
                </div>
              </div>
            ) : (
              <div className="project-create-actions">
                <button onClick={() => setPendingNew("presets")}>
                  <FilePlus2 size={20} />
                  <strong>New project</strong>
                  <span>Zwölf Tracks, zwölf presets</span>
                </button>
                <button onClick={() => setPendingNew("empty")}>
                  <FilePlus2 size={20} />
                  <strong>New empty project</strong>
                  <span>Zwölf Tracks mit dem Subtractive-Init-Preset</span>
                </button>
              </div>
            )}
          </div>
          <p className="info-note">
            Automatisches Speichern über IndexedDB. Browserdaten löschen oder
            privater Modus können lokale Projekte entfernen. Bewahre wichtige
            Sessions als Export auf.
          </p>
        </Modal>
      )}

      {modal === "export" && (
        <Modal
          title="Take the sound with you."
          subtitle="Deine Session als Projekt, Sound oder fertiges Audio."
          onClose={rendering ? () => {} : closeModal}
        >
          <div className="export-options">
            <button onClick={() => void exportJson()}>
              <Layers3 size={23} />
              <div>
                <strong>PHASE project</strong>
                <p>Alle Tracks, Patterns, Sounds und Samples · JSON</p>
              </div>
              <Download size={16} />
            </button>
            <button
              onClick={() => void exportPatch()}
            >
              <AudioLines size={23} />
              <div>
                <strong>Current patch</strong>
                <p>{patch.name} · wiederverwendbares Preset</p>
              </div>
              <Download size={16} />
            </button>
          </div>
          <div className="wav-export">
            <div>
              <span className="eyebrow">OFFLINE AUDIO RENDER</span>
              <h3>Stereo WAV</h3>
              <p>
                {exportChain ? "Pattern-Kette ab dem ersten Eintrag" : "Aktuelles Pattern"}, hörbare Tracks und Effekte.
                <br />
                44,1 kHz · 16 Bit · mit Effekt-Ausklang.
              </p>
            </div>
            <Select
              label="WAV export bars"
              value={wavBars}
              onChange={(v) => setExportBars(+v)}
            >
              {canExportChainOnce && <option value={0}>Kette 1×</option>}
              {[1, 2, 4, 8, 16].map((n) => (
                <option value={n} key={n}>
                  {n} {n === 1 ? "bar" : "bars"}
                </option>
              ))}
            </Select>
          </div>
          {blockingExportPattern !== undefined && (
            <p className="info-note" role="status">
              „Kette 1×“ entfällt, weil Pattern {patternLabel(blockingExportPattern)} keine Wechselgrenze hat. Wähle eine feste Taktzahl.
            </p>
          )}
          <button
            className="primary-button full-width"
            onClick={() => void renderWav()}
            disabled={rendering}
          >
            {rendering ? (
              <>
                <LoaderCircle size={15} className="spin" /> Rendering audio…
              </>
            ) : (
              <>
                <Download size={15} /> Render & download WAV
              </>
            )}
          </button>
          {/* Known before rendering: plugins the mix plays that the folder
              lacks. One that fails to load is named after the export. */}
          {(() => {
            const missing = pluginHost.loading ? [] : [...exportPlugins(project)].filter((id) => !pluginHost.plugins[id]);
            return missing.length > 0 && (
              <p className="info-note" role="status">
                Nicht im Plugin-Ordner: {missing.join(", ")}. Im WAV werden diese Effekte umgangen. Den Ordner in den Studio-Einstellungen wählen oder neu laden.
              </p>
            );
          })()}
          <p className="info-note">
            Wahrscheinlichkeits-Trigs und Granular-/Physical-Zufall werden für
            jeden Export neu berechnet. Bei langen Track-Patterns entsprechend
            viele Takte wählen.
          </p>
        </Modal>
      )}

      {modal === "settings" && (
        <Modal
          wide
          title="Fine-tune your studio."
          subtitle="Audio, Spielweise und Session-Werkzeuge."
          onClose={closeModal}
        >
          <div className="settings-stats">
            <div>
              <span>AUDIO ENGINE</span>
              <strong>{audioReady ? "Running" : "Standby"}</strong>
            </div>
            <div>
              <span>SAMPLE RATE</span>
              <strong>
                {audioInfo.sampleRate
                  ? `${audioInfo.sampleRate / 1000} kHz`
                  : "Auto"}
              </strong>
            </div>
            <div>
              <span>BASE LATENCY</span>
              <strong>
                {audioInfo.latency
                  ? `${(audioInfo.latency * 1000).toFixed(1)} ms`
                  : "Auto"}
              </strong>
            </div>
          </div>
          <label className="settings-master">
            <Volume2 size={16} />
            <span>Master volume</span>
            <input
              aria-label="Master volume settings"
              type="range"
              min="0"
              max="1"
              step=".01"
              value={project.master}
              onChange={(e) =>
                updateProject((p) => ({ ...p, master: +e.target.value }))
              }
            />
            <output>{Math.round(project.master * 100)}%</output>
          </label>
          <div className="toggle-row latency-row">
            <span>
              <strong>Latenz</strong>
              <small>
                {LATENCY_MODES.find((mode) => mode.id === latencyMode)?.hint}
              </small>
            </span>
            <SettingsSegments
              label="Audio-Latenz"
              options={LATENCY_MODES}
              value={latencyMode}
              onChange={mode => void changeLatency(mode)}
            />
          </div>
          <AudioOutputSetting value={audioOutput} onChange={(id) => void changeOutput(id)} />
          <AudioRecordingSettings recording={audioRecording} tracks={project.tracks} />
          <SampleSettings library={customSamples} onLibrary={setCustomSamples} />
          <PluginSettings />
          <label className="toggle-row">
            <span>
              <strong>On-screen keyboard</strong>
              <small>
                Vier Oktaven · Maus und Computer-Tastatur
              </small>
            </span>
            <input
              type="checkbox"
              checked={keyboardVisible}
              onChange={(e) => changeKeyboardVisibility(e.target.checked)}
            />
          </label>
          <div className="settings-text">
            <h3>24 voices. Three ways to play.</h3>
            <p>
              Poly: Filter und Hüllkurven pro Stimme. Para: gemeinsame
              Filter-/Amp-Hüllkurven. Mono spielt eine Note und kann überlappende Noten per Legato verbinden.
              Portamento (GLIDE) gibt es in allen Modi, in Poly und Para Ton für Ton. GLIDE LEGATO gleitet bei gehaltenen Noten, GLIDE IMMER auch nach dem Loslassen.
              Der Modus lässt sich pro Track im Instrument umschalten. Bis zu
              8 Stimmen pro Track; ausklingende Stimmen werden zuerst ersetzt.
            </p>
            <h3>Everything stays here.</h3>
            <p>
              Klangerzeugung und WAV-Export laufen lokal im Browser. Keine
              Registrierung, kein Upload deiner Samples. Für MIDI wird eine
              sichere Verbindung (HTTPS oder localhost) benötigt.
            </p>
          </div>
          <div className="modal-footer">
            <button
              className="small-button"
              onClick={() => {
                stop();
                notify("Alle Noten und die Wiedergabe gestoppt.");
              }}
            >
              <Square size={11} /> Panic / all notes off
            </button>
            <button
              className="small-button"
              onClick={() => {
                checkpoint();
                stop();
                const demo = makeProject();
                newProjectSession();
                projectRef.current = demo;
                setProject(demo);
                notify("Demo-Session wiederhergestellt.");
                setModal(null);
              }}
            >
              <RotateCcw size={12} /> Restore demo
            </button>
          </div>
        </Modal>
      )}

      {debugOpen && <DebugPanel onClose={() => setDebugOpen(false)} />}
      {windowPlugin && trackWindow && windowTrack && (() => {
        // The values as the slot's panel shows them: in P-Lock mode with the
        // selected step's locks. The window writes like a panel knob.
        const shown = setParameters(windowTrack.patch, stepLocks ?? {});
        const id = windowPlugin.manifest.id;
        const values = Object.fromEntries(windowPlugin.manifest.parameters.map((c) => [c.key, getParameter(shown, pluginParameterId(id, c.key))]));
        const slot = trackWindow.slot;
        return (
          <HostedPluginWindow
            key={`track:${trackWindow.trackId}:${slot}:${id}:${windowPlugin.serial}`}
            plugin={windowPlugin}
            placement="insert"
            stepLocks={stepLocks}
            location={`T${track + 1} · ${FX_SLOT_TITLES[slot]}`}
            state={undefined}
            values={values}
            readValues={() => values}
            write={(key, value) => setParam(pluginParameterId(id, key) as Param, value)}
            tempo={project.tempo}
            readState={() => undefined}
            store={() => {}}
            checkpoint={checkpoint}
            slot={() => (audioReady ? engineRef.current?.trackPlugin(track, slot) : undefined)}
            onClose={() => setPluginWindow(undefined)}
          />
        );
      })()}
      {windowPlugin && pluginWindow !== undefined && !trackWindow && (() => {
        const target = pluginWindow as MasterPluginTarget;
        const stateOf = (p: Project) => target === "resonator" ? p.masterFx.resonator?.state : p.masterFx.sends[target].plugin?.state;
        return (
          <HostedPluginWindow
            key={`${target}:${windowPlugin.manifest.id}:${windowPlugin.serial}`}
            plugin={windowPlugin}
            placement={target === "resonator" ? "master" : "send"}
            location={target === "resonator" ? "Master · Resonator" : `Master · Send ${target + 1}`}
            state={stateOf(project)}
            values={target === "resonator" ? undefined : project.masterFx.sends[target].plugin?.values}
            tempo={project.tempo}
            readState={() => stateOf(projectRef.current)}
            store={(state) => storeMasterPlugin(target, state)}
            readValues={target === "resonator" ? undefined : () => projectRef.current.masterFx.sends[target].plugin?.values}
            storeValues={target === "resonator" ? undefined : (values) => updateProject((p) => {
              const plugin = p.masterFx.sends[target].plugin;
              if (!plugin) return p;
              const sends = p.masterFx.sends.map((send, i) => i === target ? { ...send, plugin: { ...plugin, values } } : send) as MasterFx["sends"];
              return { ...p, masterFx: { ...p.masterFx, sends } };
            })}
            checkpoint={checkpoint}
            slot={() => (audioReady ? engineRef.current?.masterPlugin(target) : undefined)}
            onClose={() => setPluginWindow(undefined)}
          />
        );
      })()}
      {modal === "help" && (
        <Modal
          title="A few keys to get going."
          subtitle="PHASE ist ein Instrument. Hör hin, dreh auf, experimentiere."
          onClose={closeModal}
          wide
        >
          <div className="help-grid">
            <section>
              <h3>Play & explore</h3>
              <p>
                <kbd>Space</kbd> Sequencer starten / stoppen
              </p>
              <p>
                <kbd>Y S X D C V G B H N J M , L . Ö -</kbd> Keyboard (deutsche Tastatur)
              </p>
              <p>
                <kbd>T</kbd> Pattern temporär sichern · <kbd>R</kbd> gesichertes Pattern neu laden
              </p>
              <p>
                <kbd>Q</kbd> / <kbd>W</kbd> Oktave wechseln; über dem höchsten Bereich der Tastatur wandern die Computertasten weiter
              </p>
              <p>
                <kbd>Esc</kbd> Alle Noten stoppen
              </p>
              <p>
                In der Sicht <b>Performance</b> spielen die Tasten die Pads: <kbd>1</kbd> bis <kbd>´</kbd> Tracks, <kbd>Q</kbd> bis <kbd>P</kbd> Pattern, <kbd>A</kbd> bis <kbd>K</kbd> Szenen, <kbd>Y X C V</kbd> Punch-Effekte. Mehr im <b>?</b> dort.
              </p>
              <p>
                <kbd>Shift</kbd> + Regler ziehen: fein einstellen
              </p>
              <p>Doppelklick auf einen Drehregler setzt ihn auf den Standardwert. Ein Klick auf den angezeigten Wert oder Enter öffnet die numerische Eingabe.</p>
              <p>Das <b>?</b> im Titel von Klangquelle, Filter und Amplifier erklärt das Panel und alle Einstellungen der gewählten Machine.</p>
              <p><b>Relations</b> (Synthesizer-Register): <b>Layering</b> lässt einen Track bei jedem Trig weitere Tracks mitspielen, <b>Choke</b> schneidet andere Tracks sofort ab, <b>Ducking</b> senkt sie mit Depth, Attack, Hold und Release ab – bis zur Stille. Gilt für Step- und Piano-Roll-Tracks und das Live-Spiel. Icons im Rack: gefüllt = Master bzw. chokt, umrandet = Slave bzw. wird gechoked, gestrichelt = ausgeschaltet.</p>
              <p>Gestrichelte, hohle Tracks mit <b>FREI</b> sind unbenutzt. Gemutete Tracks sind geschlossen, abgeblendet und schraffiert.</p>
              <p><b>Track umbenennen:</b> Doppelklick oder F2 auf den Track im Rack, Enter übernimmt, Esc bricht ab. Ein leeres Feld zeigt wieder den Preset-Namen. Der Name wird automatisch gespeichert.</p>
              <p><b>Rechtsklick auf einen Track im Rack:</b> Sound oder Sequenz kopieren und in einen anderen Track einfügen, ohne etwas zu speichern. Die Sequenz landet im gewählten Pattern, bei laufendem Transport im vorgemerkten.</p>
              <p>BPM ziehen: Tempo ändern; Shift für feine Schritte. Den Wert anklicken, löschen und neu eingeben; Enter übernimmt, Esc verwirft.</p>
              <p>Der Button im Keyboard halbiert seine Höhe und gibt dem Editor mehr Platz.</p>
              <p><b>Keyboard als Step-Sequencer:</b> Der Knopf links neben − zeigt in Synthesizer und Master FX statt der Tasten die Steps des aktiven Tracks, darunter alle Einstellungen des gewählten Steps, sein Retrig und seine Locks. Computertasten und MIDI spielen weiter.</p>
              <p><b>Hold:</b> Hält Keyboard- und MIDI-Noten nach dem Loslassen. Hold ausschalten lässt diese Noten los; Stop oder Esc stoppt alle Noten.</p>
              <p><b>Scale:</b> Grundton und Skala für das Keyboard wählen. Die Tasten der Skala sind markiert; die übrigen spielen die nächste Skalennote. Gilt auch für Computertasten, MIDI, Aufnahme und die Tastatur im Step-Dialog, je Track und Pattern.</p>
              <p>Auswahlfelder geben nach einer Auswahl den Fokus frei, damit das Computer-Keyboard wieder spielt.</p>
              <p>Rechtsklick auf einen Track-Parameter öffnet Modulationszuweisung und MIDI Learn. Bei Drehreglern steht dort auch der Standardwert.</p>
            </section>
            <section>
              <h3>Sequence & lock</h3>
              <p>Ein Klick schaltet den Step an oder aus; ein neuer Trig beginnt immer mit den Standardwerten. <kbd>Strg</kbd> + Klick markiert Steps (auch über mehrere Tracks), <kbd>Strg</kbd> + <kbd>Shift</kbd> + Klick einen Bereich ab dem ausgewählten Step. Markierte Steps: <kbd>Strg</kbd> + <kbd>C</kbd> / <kbd>X</kbd> kopieren / ausschneiden, <kbd>Strg</kbd> + <kbd>V</kbd> fügt ab dem ausgewählten Step ein, <kbd>Strg</kbd> + <kbd>D</kbd> dupliziert dahinter, <kbd>Entf</kbd> löscht, <kbd>Strg</kbd> + <kbd>A</kbd> markiert alle Steps des Tracks, <kbd>Strg</kbd> + <kbd>←</kbd>/<kbd>→</kbd> verschiebt das Micro timing um 1/24 einer Rasterposition (mit <kbd>Shift</kbd> alle Trigs des Tracks).</p>
              <p>Auf einen Step klicken, gedrückt halten und nach links oder rechts ziehen: Alle überstrichenen Steps der Spur werden wie der erste an- bzw. ausgeschaltet.</p>
              <p>
                <kbd>Shift</kbd> + Klick oder Rechtsklick: Step und Parameter-Locks direkt bearbeiten. Lock-Werte mit dem Maus-Slider oder als Zahl einstellen.
              </p>
              <p><kbd>Shift</kbd> halten und mehrere <b>M</b>- oder <b>S</b>-Tasten im Sequencer anklicken: Sie werden vorgemerkt (gestrichelt) und beim Loslassen von Shift alle zugleich umgeschaltet.</p>
              <p>
                <b>P-LOCK aktivieren</b>, zu <b>Synthesizer</b> wechseln und
                einen Regler bewegen: Der Wert gilt nur für diesen Step. Ein Klick auf die Anzeige
                <b>P-LOCK · T / STEP</b> oben beendet P-LOCK.
              </p>
              <p>
                Die Pfeile daneben oder <kbd>A</kbd> / <kbd>Ä</kbd> springen zum vorherigen bzw. nächsten Trig des Tracks, mit <kbd>Shift</kbd> auch zu leeren Steps.
                Solange P-LOCK aktiv ist, setzt ein Klick leere Steps und wählt gesetzte aus; ein weiterer Klick auf den ausgewählten Step entfernt ihn.
              </p>
              <p>
                Wahrscheinlichkeit, Gate, Microtiming, Retrig und Bedingungen im
                Trig-Editor bearbeiten. <b>LENGTH ∞</b> hält bis zum nächsten spielenden Trig oder bis Stop.
              </p>
              <p><b>SLIDE und ACCENT</b> (Trig-Editor, für markierte Steps auch in der Leiste): Bei einem Noten-Trig auf einem Mono-Track gleitet SLIDE ohne neuen Anschlag in die nächste gespielte Note, wie bei einer Acid-Bassline; die Glide-Zeit kommt aus dem Sound. ACCENT betont den Anschlag mit der Stärke des Accent-Reglers. Im Raster: <b>↗</b> Slide, <b>!</b> Accent. Bei Lock-Trigs gleitet SLIDE die gelockten Werte.</p>
              <p><b>Fill:</b> Schaltet Noten mit Bedingung <code>fill</code> frei und unterdrückt <code>!fill</code>. Always-Noten spielen weiter. FILL ON zeigt den aktiven Zustand.</p>
              <p><b>Bedingungen:</b> <code>1ST</code> nur im ersten Durchlauf, <code>A:B</code> im Durchlauf A von je B (1:2 bis 8:8), <code>PRE</code> wenn die letzte ausgewertete Bedingung des Tracks wahr war, <code>NEI</code> dasselbe für den Track davor; <code>!</code> kehrt um.</p>
              <p>
                Jeder Track hat eigene Länge (1–128), Geschwindigkeit und
                Richtung. {PATTERN_BANK_HELP}
              </p>
              <p><b>Pattern-Länge.</b> {PATTERN_LENGTH_HELP[0].text} {PATTERN_LENGTH_HELP[1].text} {PATTERN_LENGTH_HELP[5].text}</p>
              <p><b>Temporäres Save / Reload.</b> {TEMP_SAVE_HELP}</p>
              <p>
                <b>Live Rec:</b> Im Step-Modus werden Trigs eingetragen. In der
                Piano Roll werden polyphone Noten mit Anschlagstärke und gemessener
                Dauer aufgenommen, auch über Loop-Grenzen hinweg.
              </p>
            </section>
            <section>
              <h3>Audio-Aufnahme</h3>
              {AUDIO_RECORDING_HELP.map(item => <p key={item.name}><b>{item.name}.</b> {item.text}</p>)}
            </section>
            <section>
              <h3>Piano Roll</h3>
              <p>Den Editortyp pro Track im Sequencer wählen. Das Step-Register zeigt Piano-Tracks als schreibgeschützte Notenübersicht; Mute und Solo bleiben bedienbar.</p>
              <p>Bei Step-Record ohne laufende Wiedergabe wählt <b>Rec-Länge</b> zwischen eingestellter Länge und Haltedauer, und <b>Weiter</b> setzt den Aufnahmecursor nach dem Loslassen um einen Step oder die aufgerundete eingestellte Länge vor.</p>
              <p>Mit <b>∞</b> hält die Note bis zur nächsten spielenden Note auf dem Track oder bis Stop. Gleichzeitige Noten können als Akkord halten. Beim Step-Record mit Rec-Länge „Länge“ rückt der Cursor um einen Step vor.</p>
              <p><b>Track-Wiedergabe:</b> Play spielt nur diesen Track ab der Startmarkierung, Pause hält die Position, Stop beendet die Wiedergabe. Die Solo-Einstellungen bleiben erhalten; Mute wird berücksichtigt. Der Bereich spielt vorwärts, unabhängig von der Richtung des gemeinsamen Transports.</p>
              <p><b>Bereich:</b> Die beiden Marker oben im Lineal ziehen. Shift+Klick setzt den Anfang, Alt+Klick das Ende. Fokussierte Marker mit Links/Rechts verschieben (Shift: vier Steps); Home/End setzt an die jeweilige Grenze. Loop wiederholt den Bereich; ausgeschaltet endet die Wiedergabe am Endmarker.</p>
              <p><b>Follow:</b> Die Ansicht scrollt während der Wiedergabe automatisch mit dem Abspielkopf.</p>
              <p>Zeichnen: Note setzen und Länge ziehen. Noten verschieben, an beiden Rändern skalieren, mit Shift mehrfach auswählen. Das Hand-Werkzeug verschiebt den Ausschnitt.</p>
              <p>Velocity unten ziehen; genaue Werte, Chance, Microtiming, Bedingungen und Noten-Locks im Inspector bearbeiten. Ctrl/Cmd+C/V/D kopiert, fügt am Cursor ein und dupliziert; Ctrl/Cmd+Z macht rückgängig. Shift+Pfeile oben/unten transponieren um eine Oktave.</p>
              <p><b>Scale:</b> Grundton und Skala wählen; neue und vertikal verschobene Noten rasten in der Skala ein. Fold zeigt verwendete Noten und bei aktiver Skala deren Töne. Bestehende Noten bleiben erhalten. Dieselbe Skala gilt für das Keyboard und den Step-Dialog.</p>
              <p><b>Zoom:</b> Im Zeitlineal vertikal ziehen zum Zoomen, horizontal zum Verschieben. Ctrl/Cmd + Mausrad zoomt die Zeitachse am Mauszeiger, Alt + Mausrad die Tonhöhenachse. Doppelklick auf das Lineal oder H passt das Pattern ein; +/− zoomt zur Mitte.</p>
              <p><b>Werkzeuge:</b> Melodie, Euclid-Rhythmus und Arpeggio generieren; Zeit/Tonhöhen spiegeln, Legato, Zeit strecken/stauchen, rotieren und quantisieren. Humanize variiert Timing, Velocity und Länge. Bereich wählen, Vorschau erzeugen, übernehmen; jede Anwendung lässt sich mit Undo zurücknehmen.</p>
              <p>Rechtsklick oder Doppelklick löscht eine Note, Alt + Ziehen kopiert sie. Ctrl/Cmd+A wählt alle Noten, Ctrl/Cmd+X schneidet aus, Ctrl/Cmd+Shift+Z wiederholt. Ränder ziehen ändert die Länge. Alle Änderungen der Notenposition werden vorgehört.</p>
              <p>Step → Piano Roll übernimmt alle Patterns. Piano Roll → Step zeigt vorab mögliche Verluste und verlangt eine Bestätigung. Die ursprünglichen Patterns bleiben wiederherstellbar.</p>
            </section>
            <section>
              <h3>FM · drei Operatoren</h3>
              <p>In Oscillator OP 1/2/3 wählen: Waveform, Ratio oder Fixed Hz, Fine, Level und Feedback. Nur die zum Algorithmus passenden Verbindungs-Indizes werden angezeigt. Level und OP-ADSR wirken vor Modulations- und Audioausgängen; jeder Modulationspfeil hat eine eigene Tiefe.</p>
              <p>Character / Unison bietet Serial, Parallel, Branched, Dual Carrier, Hybrid und Triple Carrier samt Schaltbild. Die separate OP-Auswahl darunter wechselt zwischen drei vollständigen ADSRs mit Attack-/Decay-/Release-Kurven. Kurve 0 ist linear; positive Werte beginnen langsamer, negative schneller. Globale Amp-ADSR und Filter bleiben zusätzlich aktiv.</p>
              <p>Fixed Hz folgt nicht der gespielten Note; globale Transposition, Fine und Pitch Bend wirken weiterhin. Routing, Waveform, Frequenzmodus und Operator-ADSR werden beim nächsten Anschlag übernommen. Randomize variiert alle drei Operatoren, ihre Hüllkurven und die sechs Routings mit moderaten Indizes. Neue FM-Patches starten mit wirksamen OP-3-Verbindungen; importierte Indexwerte bleiben erhalten. Laufende Ratio-/Hz-/Level-/Fine-/Feedback-/Index-Änderungen sind geglättet. Rechtsklick auf Operator-Waveform, Frequenzmodus oder Algorithmusauswahl: MIDI Learn. Der Algorithmus wird in sechs gleich großen MIDI-CC-Bereichen gewählt.</p>
              <p>Alte FM-Presets und Locks werden automatisch migriert. Feedback und Release können durch den neuen Signalweg anders klingen. FM benötigt AudioWorklet über HTTPS/localhost. Maximal 32 FM-Noten beziehungsweise insgesamt 128 Unison-Layer; bei acht Layern sind dies bis zu 16 Noten einschließlich Release-Phasen.</p>
            </section>
            <section>
              <h3>Filter & envelope</h3>
              <p><b>Base-Width:</b> 6-dB-Hochpass und Tiefpass vor dem Main Filter für alle Engines. Base setzt die untere Grenze, Width die Bandbreite in Oktaven. Base und Width auf Open sind auch bei eingeschaltetem Filter neutral.</p>
              <p><b>Main:</b> Classic behält die bisherige Abstimmung. Butterworth, Ladder, State Variable und Acid bieten neue Resonanzverläufe; Multimode ergänzt 36/48 dB und Morph LP ↔ BP ↔ HP. Ladder/Acid bieten unter Main Character optional 2×-Oversampling gegen Aliasing, mit zusätzlicher CPU-Last und 31 Samples Latenz; 1× bleibt Standard. Peak gain erlaubt Absenkung und Anhebung. Main Character enthält Keytrack, Resonance compensation, Mix und Drive Pre/Post.</p>
              <p><b>Comb:</b> Feedback oder Feedforward, ±-Polarität, Wet gain, Keytrack, Fine und Stereo spread. Feedback HP und Saturation bearbeiten nur den Feedback-Pfad. HD verwendet Lagrange-Interpolation; Legacy bewahrt alte Klänge. Wet gain verstärkt den gesamten Wet-Pfad, auch ohne Feedback; seine Umbenennung ändert keine gespeicherten Werte.</p>
              <p><b>ENV DEPTH:</b> ±6 Oktaven, separate Attack-/Decay-/Release-Kurven. Kurve 0 erhält den bisherigen Verlauf. Velocity → depth skaliert die Tiefe mit dem Anschlag. Keytrack 100 % verschiebt die Frequenz pro zwölf Halbtönen um eine Oktave, Referenz C4.</p>
              <p>Die normierte Filter-ADSR zeigt 0–100 %, ihre Kurven und proportionalen Zeitverhältnisse, unabhängig von Cutoff, Env depth und Velocity. Auch bei Tiefe 0 oder negativer Tiefe bleibt die Form sichtbar. Die vier ADSR-Regler stehen in einer Reihe. Die Response zeigt Base, Peak und Sustain bei C4 und Velocity 127, einschließlich Base-Width und Filter-Mix. Bei Sättigung ist sie eine Kleinsignalantwort. Ohne laufende Matrix/LFOs. Neue Parameter unterstützen Locks und MIDI Learn; mit „Anschlag“ markierte Matrixziele gelten ab dem nächsten Anschlag.</p>
            </section>
            <section>
              <h3>Erweiterte Klangquellen</h3>
              <p>In Character lassen sich die Parametergruppen einzeln aufklappen; Ring/AM, Granular und Additive zeigen sie als Tabs. Subtractive: Hard Sync, zwei Pulsbreiten, Phase und Sub-Wellenform/Oktave. Wavetable, FM, Additive und Ring/AM haben eine eigene Sub-Oscillator-Sektion. Noise Color, Analog Drift, Unison und Glide stehen im Voice-Block jeder Engine. Wavetable: Bend/Fold/Sync/Mirror, Unison-Positionen, Morph Skew, Phase und Blur. Additive: acht Bänder für alle 32 Partials, Spectral Decay, Detune/Drift, Blur und Random Phase.</p>
              <p>Ring/AM: Ratio oder Fixed Hz, Modulatorphase, eigene Pitch- und Depth-ADSR, Sideband Tilt/LP und echter DC-Modulator-Bias. Granular: vier Fensterformen mit Attack/Release, Skalenquantisierung, Tempo Sync, Freeze und Stereo Motion/Drift. Freeze hält die aktuelle Cloud; Änderungen greifen bei neuen Grains innerhalb des 150-ms-Vorlaufs.</p>
              <p>Sampler: One-shot, Gate oder Loop; bis zu 32 gleiche Slices, Velocity → Start, Loop Crossfade und Ping-pong. Time Stretch trennt Dauer von Tonhöhe; Duration wirkt in diesem Modus, starke Dehnungen können körnig klingen. One-shot ignoriert das Loslassen und plant sein Ende aus Slice-Länge und Anschlagstonhöhe. Physical: Pick Hardness, Pickup, Anregungsdauer, Body-Frequenz/Q, Steifigkeit, kontinuierlicher Bogen und drei gekoppelte Saiten.</p>
              <p><b>LKTRN Kicks</b> bietet acht Bassdrum-Machines. Das Display zeigt Amplitude, Pitch-Sweep und Transient; ◀/▶ wechseln die Machine. Die Spielregler stehen direkt darunter, Character gruppiert die zusätzlichen Klangparameter. Noise, Unison, Filter, Amplifier und Track FX lassen sich mit jeder Machine verwenden.</p>
              <p><b>LKTRN Snare</b> bietet sieben Snares, zwei Rimshots und einen Clap. <b>LKTRN Hats</b> enthält dreizehn Machines für Hi-Hats, Cymbals, Ride, Cowbells und metallische Percussion. Für jede Machine gibt es ein Factory-Preset.</p>
              <p><b>Debug-Monitor:</b> Der Käfer vor dem ? öffnet ein schwebendes Fenster. Eingeschaltet protokolliert es Aussetzer, Last und Uhr des Audio-Threads, Übersteuerung, Sprünge, NaN und Gleichanteil in Master und Tracks, abgeschnittene Stimmen, zu spät geplante Noten, lange Tasks, Speicher und Garbage Collection. Kopieren liefert eine Zusammenfassung, Speichern das vollständige Log als JSON.</p>
              <p>Rechtsklick öffnet das Parameter-Menü mit MIDI Learn und Modulationszuweisung. Neue Parameter sind in Presets, Projekten, Undo/Redo, Locks, Matrix und WAV integriert. Mit „Anschlag“ markierte Ziele greifen ab der nächsten Note. Alte Sounds behalten ihren Legacy-Pfad; neue Klangfunktionen benötigen AudioWorklet. Sieben zusätzliche Expansion-Sounds stehen im Soundbrowser.</p>
            </section>
            <section>
              <h3>Make it yours</h3>
              <p>
                LKTRN Tonal enthält acht Syntakt-Machines. Im Envelope mode Gate hält der Amplifier die Note. One shot lässt die Machine selbst ausklingen.
                LKTRN Utility enthält Twinshot mit zwei unabhängigen Sample-Slots, Noise Gen und Impulse.
                DN II Swarmer, Wavetone, FM Drum und FM Tone sind eigenständige Synthesetypen. FM Tone zeigt das Algorithmus-Schaltbild; in Character wählen die Tabs A, B, B1, B2 und TONE einen Operator bzw. die Operator-Matrix.
              </p>
              <p>
                <b>Samples</b> öffnet sich über das Ordnersymbol in SAMPLING oder den Import-Knopf der Engine.
                Suche in Ordnern, Dateien, Favoriten, Custom und Factory, höre vor und wähle die Ziel-Engines.
                Geladene Samples stehen je Projekt unter <b>Eigene</b>. Ein einzelnes Sample vom Import-Knopf spielt der Track sofort.
                Beim Entfernen aus dem Menü spielt der Track seinen bisherigen Klang weiter. Für Dateien über 15 MB oder 60 s wählst du im Editor einen Ausschnitt.
              </p>
              <p>
                <b>Eigene Wavetables:</b> Bei der Engine Wavetable, bei Plaits Wavetable und bei Braids WLIN öffnet <b>ERZEUGEN</b> den Generator. Wähle einen Track und einen Regler, der seinen Klang verändert, oder den zeitlichen Verlauf einer Note.
                PHASE berechnet daraus 64 Wellen, durch die Position fährt. Der Quelltrack bleibt unverändert. <b>Eignung</b> zeigt, wie viel vom Klang erhalten bleibt; Rauschen, Schwebungen und unharmonische Töne gehen verloren.
                VORHÖREN oder die Computer-Tastatur spielt das Ergebnis. <b>Unter Eigene speichern</b> stellt es allen Tracks zur Verfügung, ZUWEISEN lädt es sofort in einen Track.{" "}
                <b>Import table</b> und <b>ALS WAV SICHERN</b> tauschen Tabellen mit anderen Synthesizern aus (2048 Samples je Welle, höchstens 256 Wellen). Brightness, Formant und Blur gibt es nur für die eingebauten Tabellen.
                Plaits und Braids lesen eigene Tabellen wie ihre eingebauten Wellen, mit 128 Werten je Periode, und klingen dadurch in tiefen Lagen dunkler und insgesamt gröber als die Engine Wavetable.
              </p>
              <p>
                <b>Sampling</b> (Titelleiste): Quelle, Schwelle und Länge im Regler-Button. ARM wartet auf die Schwelle, REC nimmt sofort auf, Stop öffnet den Editor für Trim (S/E), Loop (LS/LE) und Crossfade.
                − und + oder Strg + Mausrad zoomen die Wellenform, ZUM START und ZUM ENDE zeigen die Marken aus der Nähe, Ziehen neben den Marken verschiebt die Ansicht.
                Speichern legt neue Samples in der markierten PHASE-Ablage oder in der Custom-Bibliothek des Browsers ab. Danach kannst du sie einem Track zuweisen oder über IN ENGINES LADEN … vorauswählen.
                Vorhandene Samples öffnest du über BEARBEITEN im Dialog Samples oder in den Bibliothekslisten, über die Factory-Liste im Editor oder über <b>EDIT</b> im Sampler.
              </p>
              <p>
                <b>Sample-Werkzeuge</b> aktivierst du in den Studio-Einstellungen unter Effekt-Plugins → Sample. Öffne das Werkzeug neben VORHÖREN.
                Es spielt den Bereich von Start bis Ende ohne die Loop-Punkte. PLAY und STOP im Fenster steuern das Vorhören unabhängig vom Sequencer.
                Takte, Tempo und ÜBERNEHMEN stehen oben im Fenster. Wähle 1, 2, 4, 8 oder 16 Takte im Projekttempo. Bei „Sample-Länge“ entspricht der ganze Bereich dieser Taktzahl und bestimmt das Tempo (20 bis 1000 BPM).
                ÜBERNEHMEN erzeugt eine neue Aufnahme (max. 48 s) mit den Reglerstellungen in diesem Moment; sie beginnt mit dem Anfang des Samples. Das Fenster bleibt offen und bearbeitet weiter die Vorlage: erneutes Übernehmen ersetzt das Ergebnis.
                ZURÜCK ZUR VORLAGE stellt die Vorlage samt Schnitt wieder her. Der Knopf neben dem Schließen des Fensters oder ein Doppelklick auf die Titelleiste stellt es neben den Editor. Über 0 dBFS greift beim Vorhören und im Ergebnis ein Limiter.
                Die letzten Einstellungen je Werkzeug bleiben im Browser. Das Projekt-Undo gilt hier nicht.
              </p>
              <p>
                Modulation: 24 Routen mit eigener Linear-/Exp-/Log-Kurve. Drei LFOs bieten Free Run, Note Retrigger, One Shot, Half Cycle und Sample &amp; Hold, Sync von 1/64 bis acht Takten einschließlich Triolen und punktierter Werte, Phase, Delay/Fade, Skew, Slew, Polarität und Pulsbreite. Amp-/Filter-Envelope, zwei Mod-ADSRs, Random, Aftertouch, Pitch Bend und vier Macros ergänzen die Quellen.
              </p>
              <p>
                Alle FX-Regler, LFO-Regler sowie Slot-Bypass und Variante stehen in Matrix, Locks und MIDI Learn bereit. „Anschlag“ bedeutet Note-On/Step; Zyklen zwischen Generatoren sind gesperrt. Neue Stimmen-Ziele greifen ab der nächsten Note. Die Knöpfe zeigen Grundwert, möglichen Modulationsbereich und einen Punkt für den wirksamen Wert.
              </p>
              <p>
                Vier serielle FX-Slots mit je fünf Varianten: zusätzliche Klangregler, dauerhaftes BPM-Sync für Delay sowie Vibrato/Tremolo, sichere kurze Überblendungen für Varianten und Struktur. Track-FX verwenden die zuletzt gehaltene Note, danach deren Release; Track-LFOs laufen während der Effekt-Tails weiter. Gemeinsame FX-Locks folgen der Ereignisreihenfolge. Master FX bleiben separat.
              </p>
              <p>
                Alte Sounds behalten ihre bisherigen FX-/LFO-Pfade. Alte eingefrorene Hold-LFOs sind als „Legacy Hold“ bezeichnet; eine Bearbeitung der erweiterten LFO-Funktionen aktiviert das neue Verhalten. Effektgrafiken zeigen wirksame Einstellungen als schematische Vorschau.
              </p>
              <p>
                Sounds über die Library speichern, Projekte inklusive Samples
                als JSON exportieren. Stereo-WAV über das Download-Symbol
                exportieren.
              </p>
            </section>
          </div>
          <section className="help-license">
            <h3>Lizenz</h3>
            <p>
              PHASE · Copyright © 2026 nukular. PHASE ist freie Software: Du darfst sie unter den Bedingungen der
              GNU General Public License, Version 3 oder (nach deiner Wahl) jeder späteren Version, weitergeben und
              verändern. Den Lizenztext enthält die Datei <code>LICENSE</code> im Quellcode-Repository; der Quellcode
              liegt dort vollständig vor.
            </p>
            <p>
              PHASE wird ohne jede Gewährleistung bereitgestellt, auch ohne die stillschweigende Gewährleistung der
              Marktreife oder der Eignung für einen bestimmten Zweck. Einzelheiten stehen in der GPL.
            </p>
            <p>
              Enthaltener Fremdcode: eSpeak NG (GPL-3.0-or-later) für die Sprachsynthese von DA_VOICE, ONNX Runtime Web
              (MIT) für importierte Piper-Stimmen sowie Portierungen von Plaits, Braids und Rings (MIT). Hinweise und Quellen in <code>THIRD_PARTY_NOTICES.md</code>.
            </p>
          </section>
          <div className="help-callout">
            <Headphones size={19} />
            <div>
              <strong>Start with a little volume.</strong>
              <p>
                Audio startet nach deiner ersten Interaktion. Drehe den
                Master-Pegel nach Bedarf auf. Für MIDI empfehlen wir Chrome oder
                Edge.
              </p>
            </div>
          </div>
        </Modal>
      )}
    </div>
    </PatternShortcutContext.Provider>
    </ParameterMenuProvider>
    </ModulationProvider>
  );
}
const tapRef = { current: [] as number[] };
