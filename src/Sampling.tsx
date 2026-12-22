import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Disc, FolderOpen, Headphones, Library, SlidersHorizontal, Square, Trash2 } from "lucide-react";
import { SAMPLE_LIBRARY, sampleData } from "./catalog";
import { IconButton, Knob, Modal, Select, Slider, formatTime } from "./components";
import { isSampleLoop } from "./engine-config";
import { useSampleTools } from "./SampleTools";
import { WaveZoom, useWaveView } from "./wave-view";
import type { SynthEngine } from "./audio";
import type { Track } from "./model";
import { noteName } from "./model";
import { audioRef } from "./sample-store";
import { readSampleFile, sampleFileSeconds } from "./sample-files";
import { grantPhaseFolder, isPhaseSample, librarySampleKey, phaseFolderState, refreshPhaseFolder, savePhaseSample, usePhaseFolder } from "./phase-folder";
import { libraryAudioRef, readLibraryAudio } from "./sample-library";
import type { ProjectSample } from "./project-samples";
import { fileData, readStored, writeStored } from "./storage";
import {
  DEFAULT_SAMPLING, MAX_SAMPLE_SECONDS, MIN_SAMPLE_SECONDS, SAMPLING_LENGTHS, SampleRecorder,
  customSampleId, decodeTake, decodeTakeBytes, defaultEdit, deleteCustomSample, effectiveCrossfade, normalizeEdit, previewAudio,
  recordingSeconds, sanitizeSampling, samplingSeconds, saveCustomSample, trimmedWav, wavePeaks,
} from "./sample-recorder";
import type { CustomSample, Recording, SampleEdit, SamplingSettings } from "./sample-recorder";

type Phase = "idle" | "starting" | "armed" | "recording";
export type SampleEditRequest = { track: number }
  | { source: "file"; audio: Blob | string; name: string; loop?: ProjectSample["loop"]; root?: number }
  | { source: "custom"; id: string } | { source: "factory"; id: string };
type Props = {
  ensureAudio: () => Promise<SynthEngine>;
  audioReady: boolean;
  tempo: number;
  tracks: Track[];
  selectedTrack: number;
  library: CustomSample[];
  onLibrary: (library: CustomSample[]) => void;
  request: SampleEditRequest | null;
  /** Called after the unsaved-take check, before replacing the editor contents. */
  onAcceptRequest: (request: SampleEditRequest, mayReplace: boolean) => boolean;
  onSamples: (keys?: string[]) => void;
  /** Loads a saved sample into `track`'s sampler; false when it failed. */
  onAssign: (sample: CustomSample, track: number, root: number) => Promise<boolean>;
  notify: (text: string) => void;
  /** A take ended, by Stop or at its length: the sequencer stops with it. */
  onTake: () => void;
};
const SETTINGS_KEY = "sampling-settings";
const ROOTS = [36, 48, 60, 72];
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const trackLabel = (track: Track, index: number) => `T${String(index + 1).padStart(2, "0")} · ${track.name}`;
const lengthLabel = (steps: number, tempo: number) => steps === 0 ? `Max · ${MAX_SAMPLE_SECONDS} s`
  : `${steps} ${steps === 1 ? "Step" : "Steps"} · ${formatTime(Math.min(MAX_SAMPLE_SECONDS, steps * 15 / tempo))}`;
/** Times in the editor to 10 µs, half a sample at 48 kHz. */
const formatExact = (seconds: number) => seconds < 1 ? `${(seconds * 1000).toFixed(2)} ms` : `${seconds.toFixed(5)} s`;
const FACTORY_RATE = 48000;
export const FACTORY_GROUPS = [false, true].flatMap((granular) => {
  const samples = SAMPLE_LIBRARY.filter((sample) => sample.granular === granular);
  return [...new Set(samples.map((sample) => sample.category))].map((category) => ({
    label: granular ? `Granular · ${category}` : category, samples: samples.filter((sample) => sample.category === category),
  }));
});
/** A factory sound as a take: it is computed, so the original always stays. */
function factoryTake(id: string): { take: Recording; name: string } | undefined {
  const descriptor = SAMPLE_LIBRARY.find((sample) => sample.id === id);
  if (!descriptor) return undefined;
  const data = sampleData(descriptor, FACTORY_RATE);
  return { take: { channels: [data, data], sampleRate: FACTORY_RATE }, name: descriptor.name };
}
const peakDb = (peak: number) => peak > 0 ? 20 * Math.log10(peak) : -Infinity;
/** Whether the take is silent (below -90 dBFS everywhere). */
const silent = (take: Recording) => take.channels.every((data) => data.every((v) => Math.abs(v) < 3e-5));

/** Sampling in the title bar: settings, ARM (threshold), REC (sample now),
 * preview and stop, which opens the editor for trim, loop and saving. */
export default function Sampling(props: Props) {
  const { ensureAudio, audioReady, tempo, tracks, selectedTrack, library, onLibrary, onAssign, notify, request, onAcceptRequest, onSamples } = props;
  const phaseFolder = usePhaseFolder();
  const takeVersion = useRef(0);
  const saving = useRef(false);
  const [fallback, setFallback] = useState<{ take: Recording; asNew: boolean }>();
  // The session's callbacks outlive renders; they call the latest handler.
  const onTake = useRef(props.onTake);
  onTake.current = props.onTake;
  const [settings, setSettings] = useState<SamplingSettings>(DEFAULT_SAMPLING);
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState({ peak: 0, seconds: 0 });
  const [take, setTake] = useState<Recording | null>(null);
  const [edit, setEdit] = useState<SampleEdit | null>(null);
  const [name, setName] = useState("");
  /** The library entry of this take (a new save replaces it) and the edit
   * and name it was saved with: only that state may be assigned. */
  const [entry, setEntry] = useState<{ item: CustomSample; edit: SampleEdit } | null>(null);
  /** The takes the sample tool's results came from, the first recording at
   * the bottom: ÜBERNEHMEN never drops one, ZURÜCK ZUR VORLAGE goes back. */
  const [templates, setTemplates] = useState<{ take: Recording; edit: SampleEdit; name: string; entry: typeof entry }[]>([]);
  const template = templates.at(-1);
  /** The take shown is the open tool's own result. The tool goes on with the
   * template, so turning on and applying again never stacks the effects. */
  const [derived, setDerived] = useState(false);
  /** What an existing sample was opened with: unchanged, it may be closed
   * without asking. */
  const [opened, setOpened] = useState<{ take: Recording; edit: SampleEdit; name: string } | null>(null);
  const [assignTrack, setAssignTrack] = useState(selectedTrack);
  const [root, setRoot] = useState(60);
  const [libraryBusy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  useEffect(() => { if (editorOpen) void refreshPhaseFolder(); }, [editorOpen]);
  const [previewing, setPreviewing] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const recorder = useRef<SampleRecorder | null>(null);
  /** Counts session starts: closing a session (audio off, leaving) makes a
   * start that still waits for audio or the input a stale one. */
  const startId = useRef(0);
  const preview = useRef<{ source: AudioBufferSourceNode; gain: GainNode; context: BaseAudioContext } | null>(null);
  const engineRef = useRef<SynthEngine | null>(null);
  const cluster = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLElement>(null);
  const settingsRef = useRef(settings), tempoRef = useRef(tempo);
  settingsRef.current = settings;
  tempoRef.current = tempo;

  useEffect(() => {
    let current = true;
    void readStored<unknown>(SETTINGS_KEY).then((stored) => {
      if (current && stored) setSettings(sanitizeSampling(stored, tracks.length));
    }).catch(() => undefined);
    return () => { current = false; };
    // Read once; the track count is fixed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const changeSettings = (partial: Partial<SamplingSettings>) => {
    const next = { ...settingsRef.current, ...partial };
    settingsRef.current = next;
    setSettings(next);
    void writeStored(SETTINGS_KEY, next).catch(() => undefined);
  };

  const previewRequest = useRef(0);
  const stopPreview = useCallback((immediate = false) => {
    previewRequest.current++;
    const current = preview.current;
    if (!current) return;
    preview.current = null;
    setPreviewing(false);
    const { source, gain, context } = current;
    const release = () => { source.disconnect(); gain.disconnect(); };
    source.onended = null;
    if (immediate || context.state !== "running") {
      try { source.stop(); } catch { /* not started */ }
      release();
      return;
    }
    // A short fade instead of a click.
    const now = context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + .02);
    source.onended = release;
    source.stop(now + .025);
  }, []);
  const playPreview = useCallback((engine: SynthEngine, recording: Recording, settingsEdit: SampleEdit) => {
    stopPreview();
    const context = engine.context, audio = previewAudio(recording, settingsEdit);
    const buffer = new AudioBuffer({ length: audio.channels[0].length, numberOfChannels: 2, sampleRate: recording.sampleRate });
    audio.channels.forEach((data, channel) => buffer.copyToChannel(data, channel));
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = buffer;
    if (audio.loop) {
      source.loop = true;
      [source.loopStart, source.loopEnd] = audio.loop;
    }
    // After the master limiter: heard and metered, never sampled.
    source.connect(gain).connect(engine.analyser);
    const playing = { source, gain, context };
    source.onended = () => {
      if (preview.current !== playing) return;
      preview.current = null;
      source.disconnect();
      gain.disconnect();
      setPreviewing(false);
    };
    source.start();
    preview.current = playing;
    setPreviewing(true);
  }, [stopPreview]);
  const restore = () => {
    if (!template || busy) return;
    tools.stopTool();
    stopPreview();
    setTake(template.take);
    setEdit(template.edit);
    setName(template.name);
    setEntry(template.entry && library.some(item => item.id === template.entry?.item.id) ? template.entry : null);
    setRoot(template.entry?.item.root ?? root);
    setFallback(undefined);
    setTemplates(templates.slice(0, -1));
    setDerived(false);
  };
  const tools = useSampleTools({
    ...(derived && template ? template : { take, edit, name }), derived, restore,
    open: editorOpen, audioReady, ensureAudio, tempo, busy: libraryBusy, stopPreview, notify,
    apply(result, tool) {
      if (!take || !edit) return;
      if (!derived) {
        setTemplates([...templates, { take, edit, name, entry }]);
        setDerived(true);
        const suffix = " · " + tool.slice(0, 40);
        const base = name.trim() || "Aufnahme";
        setName(base.endsWith(suffix) ? base : base.slice(0, 60 - suffix.length) + suffix);
      }
      setTake(result);
      // Applied again at the same length: the loop set for it still fits.
      setEdit(derived && take.channels[0].length === result.channels[0].length ? edit : defaultEdit(result));
      setEntry(null);
      notify(`Neue Aufnahme · ${formatTime(recordingSeconds(result))}`);
    },
  });
  const busy = libraryBusy || tools.rendering;
  // Closed: opened again, the tool works on the take shown.
  useEffect(() => { if (!tools.active) setDerived(false); }, [tools.active]);
  const togglePreview = async () => {
    if (preview.current) { stopPreview(); return; }
    if (!take || !edit) return;
    const token = ++previewRequest.current;
    try {
      const engine = await ensureAudio();
      if (token !== previewRequest.current) return;
      tools.stopTool();
      engineRef.current = engine;
      playPreview(engine, take, edit);
    } catch { /* ensureAudio reports */ }
  };
  // A running preview follows trim and loop edits.
  useEffect(() => {
    if (!preview.current || !take || !edit) return;
    const engine = engineRef.current;
    if (!engine || engine.context.state !== "running") return;
    const playing = preview.current;
    const timer = window.setTimeout(() => {
      if (preview.current === playing) playPreview(engine, take, edit);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [edit, take, playPreview]);

  const closeSession = useCallback(() => {
    startId.current++;
    recorder.current?.close();
    recorder.current = null;
    setPhase("idle");
    setLevel({ peak: 0, seconds: 0 });
  }, []);
  // Audio off or a new audio context ends a session and the preview.
  useEffect(() => {
    if (audioReady) return;
    closeSession();
    stopPreview(true);
  }, [audioReady, closeSession, stopPreview]);
  useEffect(() => () => { startId.current++; recorder.current?.close(); recorder.current = null; stopPreview(true); }, [stopPreview]);

  /** Puts a take into the editor, in place of the one there. */
  const show = (next: Recording, nextEdit: SampleEdit, nextName: string, nextEntry: typeof entry = null) => {
    // ARM can finish while the editor is open. An in-flight render of
    // the previous take must never replace the new one.
    takeVersion.current++;
    setFallback(undefined);
    tools.close();
    stopPreview(true);
    setTemplates([]);
    setDerived(false);
    setTake(next);
    setEdit(nextEdit);
    setName(nextName);
    setEntry(nextEntry);
    setOpened({ take: next, edit: nextEdit, name: nextName });
    setSettingsOpen(false);
    setEditorOpen(true);
    editor.current?.scrollIntoView({ block: "nearest" });
  };
  const receive = (recording: Recording) => {
    const now = new Date();
    show(recording, defaultEdit(recording),
      `Aufnahme ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`);
    setOpened(null);
    setRoot(60);
    setAssignTrack(settingsRef.current.source === "track" ? settingsRef.current.track : selectedTrack);
    notify(silent(recording)
      ? "Die Aufnahme ist still: nichts gespielt, Track stumm oder Eingang ohne Signal?"
      : `Aufnahme fertig: ${recordingSeconds(recording).toFixed(2)} s`);
  };
  const start = async (mode: "arm" | "record") => {
    const active = recorder.current;
    if (active) {
      // REC while armed samples at once.
      if (mode === "record" && phase === "armed") {
        active.record(samplingSeconds(settingsRef.current, tempoRef.current));
        setPhase("recording");
      }
      return;
    }
    if (phase !== "idle") return;
    const id = ++startId.current, current = () => startId.current === id;
    setPhase("starting");
    setSettingsOpen(false);
    stopPreview();
    let engine: SynthEngine;
    try {
      engine = await ensureAudio();
    } catch {
      if (current()) setPhase("idle");
      return;
    }
    // Audio was switched off (and maybe on again) meanwhile: this start is over.
    if (!current()) return;
    engineRef.current = engine;
    if (!engine.combAvailable) {
      notify("Sampling benötigt AudioWorklet über HTTPS oder localhost.");
      setPhase("idle");
      return;
    }
    const s = settingsRef.current;
    let source: AudioNode, release: (() => void) | undefined;
    if (s.source === "input") {
      if (!navigator.mediaDevices?.getUserMedia || !(engine.context instanceof AudioContext)) {
        notify("Audio-Eingang: Dieser Browser erlaubt hier keine Aufnahme (HTTPS oder localhost nötig).");
        setPhase("idle");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: {
          ...(s.device ? { deviceId: { exact: s.device } } : {}),
          // The signal as it is: no processing meant for calls.
          echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        } });
        const stopStream = () => stream.getTracks().forEach((track) => track.stop());
        // The input arrived after audio was switched off (or on again), or
        // after leaving: the microphone goes off at once, nothing records.
        if (!current()) { stopStream(); return; }
        let input: MediaStreamAudioSourceNode;
        try { input = engine.context.createMediaStreamSource(stream); } catch (error) { stopStream(); throw error; }
        source = input;
        release = () => { input.disconnect(); stopStream(); };
        void navigator.mediaDevices.enumerateDevices().then((list) => setDevices(list.filter((d) => d.kind === "audioinput"))).catch(() => undefined);
      } catch (error) {
        if (!current()) return;
        notify(`Audio-Eingang: ${message(error)}`);
        setPhase("idle");
        return;
      }
    } else if (s.source === "track") {
      source = engine.sampleTap(s.track);
      engine.setSampledTrack(s.track);
      release = () => engine.setSampledTrack(null);
    } else source = engine.sampleTap("master");
    // Audio may have been switched off while the input was requested.
    if (!current() || engine.context.state !== "running" || engineRef.current !== engine) {
      release?.();
      if (current()) setPhase("idle");
      return;
    }
    let session: SampleRecorder;
    try {
      session = new SampleRecorder(engine.context, source, {
        level: (peak, seconds) => setLevel({ peak, seconds }),
        started: () => setPhase("recording"),
        finished: (recording) => {
          if (recorder.current !== session) return;
          recorder.current = null;
          setPhase("idle");
          setLevel({ peak: 0, seconds: 0 });
          if (recording) {
            onTake.current();
            receive(recording);
          } else notify("Sampling beendet, ohne Aufnahme.");
        },
      }, release);
    } catch (error) {
      release?.();
      notify(`Sampling: ${message(error)}`);
      setPhase("idle");
      return;
    }
    recorder.current = session;
    const seconds = samplingSeconds(s, tempoRef.current);
    if (mode === "arm") {
      session.arm(s.threshold, seconds);
      setPhase("armed");
    } else {
      session.record(seconds);
      setPhase("recording");
    }
  };
  const arm = () => {
    if (phase === "armed") {
      closeSession();
      notify("ARM aufgehoben.");
    } else void start("arm");
  };
  const stop = () => {
    stopPreview();
    if (phase === "armed") {
      closeSession();
      notify("ARM aufgehoben.");
    } else if (phase === "recording") recorder.current?.stop();
    else if (take) {
      setSettingsOpen(false);
      setEditorOpen(true);
    }
  };

  // Settings popover: closes on a click outside and on Escape.
  useEffect(() => {
    if (!settingsOpen) return;
    const down = (event: PointerEvent) => {
      if (cluster.current && !cluster.current.contains(event.target as Node)) setSettingsOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setSettingsOpen(false); };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    // Device names are only known once an input was allowed.
    void navigator.mediaDevices?.enumerateDevices?.().then((list) => setDevices(list.filter((d) => d.kind === "audioinput"))).catch(() => undefined);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
    };
  }, [settingsOpen]);

  const closeEditor = useCallback(() => {
    if (saving.current) return;
    takeVersion.current++;
    stopPreview();
    setEditorOpen(false);
  }, [stopPreview]);
  const changeEdit = (partial: Partial<SampleEdit>) => {
    if (!take || !edit || busy || saving.current) return;
    setEdit(normalizeEdit({ ...edit, ...partial }, recordingSeconds(take)));
  };
  const saved = !!entry && !!edit && fallback?.take !== take && JSON.stringify(entry.edit) === JSON.stringify(edit) &&
    entry.item.name === name.trim() && (!isPhaseSample(entry.item.id) || root === (entry.item.root ?? 60));
  const goesToPhase = entry ? isPhaseSample(entry.item.id) : !!phaseFolder.folder;
  const save = async (asNew = false, browser = false) => {
    if (!take || !edit || busy || saving.current) return;
    const label = name.trim() || "Aufnahme";
    const original = asNew ? undefined : entry?.item;
    const replacePhase = original && isPhaseSample(original.id);
    const disk = !browser && (original ? replacePhase : !!phaseFolderState().folder);
    const version = takeVersion.current;
    saving.current = true;
    setBusy(true);
    try {
      // An imported file can be longer than a recording.
      if (edit.end - edit.start > MAX_SAMPLE_SECONDS) throw new Error(`Höchstens ${MAX_SAMPLE_SECONDS} s. Kürze den Bereich zwischen Start und Ende.`);
      if (disk && phaseFolderState().busy) throw new Error("Die PHASE-Ablage ist gerade beschäftigt.");
      const target = phaseFolderState().folder;
      if (disk && !await grantPhaseFolder()) throw new Error(phaseFolderState().message ?? "Die PHASE-Ablage braucht eine Freigabe.");
      if (disk && target !== phaseFolderState().folder) throw new Error("Die PHASE-Ablage wurde gewechselt.");
      if (version !== takeVersion.current) return;
      const { wav, seconds } = trimmedWav(take, edit);
      const replaced = disk || !replacePhase ? original : undefined;
      const sample: CustomSample = { id: replaced?.id ?? customSampleId(), name: label, seconds, created: replaced?.created ?? Date.now(),
        loop: edit.loop, loopStart: edit.loopStart, loopEnd: edit.loopEnd, crossfade: edit.crossfade, root };
      let item: CustomSample;
      if (disk) {
        const written = await savePhaseSample(sample, wav, original?.id, original);
        item = phaseFolderState().samples.find(({ id }) => id === written.id) ?? written;
      } else {
        const list = await saveCustomSample(sample, await fileData(wav), replaced);
        item = list.find(({ id }) => id === sample.id)!;
        onLibrary(list);
      }
      if (version === takeVersion.current) {
        setName(label);
        setEntry({ item, edit });
        setFallback(undefined);
      }
      notify(`„${label}“ ${disk ? "in der PHASE-Ablage" : "unter Custom"} gespeichert.`);
    } catch (error) {
      if (disk && version === takeVersion.current) setFallback({ take, asNew });
      notify(`Speichern fehlgeschlagen: ${message(error)}`);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  /** Whether the take may be replaced: it is saved or an unchanged existing
   * sample, or its loss is confirmed. */
  const mayReplace = () => {
    const unchanged = fallback?.take !== take && !!opened && opened.take === take && opened.name === name &&
      JSON.stringify(opened.edit) === JSON.stringify(edit) && (!entry || !isPhaseSample(entry.item.id) || root === (entry.item.root ?? 60));
    // A saved result can still have an unsaved recording as its template.
    const lost = !take ? undefined : saved || unchanged ? templates.find((item) => !item.entry && item.take !== opened?.take) : { name };
    return !lost || window.confirm(`„${lost.name.trim() || "Aufnahme"}“ ist nicht gespeichert und geht verloren. Trotzdem ein anderes Sample öffnen?`);
  };
  const openFactory = (id: string) => {
    if (busy || !mayReplace()) return;
    const sample = factoryTake(id);
    if (sample) show(sample.take, defaultEdit(sample.take), sample.name);
  };
  /** The library entry of a saved sample: its audio is the whole range. */
  const entryOf = (item: CustomSample, recording: Recording) => {
    const { loop, loopStart, loopEnd, crossfade } = item;
    return { item, edit: normalizeEdit({ ...defaultEdit(recording), loop, loopStart, loopEnd, crossfade }, recordingSeconds(recording)) };
  };
  const decodeFile = async (file: Blob) => {
    const limit = () => new Error("Im Editor sind höchstens 30 Minuten und 500 MB möglich.");
    if (file.size > 500 * 1024 * 1024 || (await sampleFileSeconds(file) ?? 0) > 1800) throw limit();
    const converted = await readSampleFile(file);
    if (converted.size > 500 * 1024 * 1024) throw limit();
    const recording = await decodeTakeBytes(await converted.arrayBuffer());
    if (recordingSeconds(recording) > 1800) throw limit();
    return recording;
  };
  const openItem = async (item: CustomSample) => {
    const version = takeVersion.current;
    const recording = await decodeFile(await readLibraryAudio(item)), saved = entryOf(item, recording);
    if (version !== takeVersion.current) return false;
    show(recording, saved.edit, item.name, saved);
    setRoot(item.root ?? 60);
    return true;
  };
  /** Opens the sampler's sample of a track with its range and loop. Audio that
   * is a saved sample opens as that one, so saving changes it. */
  const openTrack = async (index: number) => {
    const version = takeVersion.current;
    const patch = tracks[index].patch, data = patch.sample;
    const factory = data ? undefined : factoryTake(patch.sampleId);
    const recording = data ? await decodeTake(data) : factory?.take;
    if (!recording) throw new Error("Der Track hat kein Sample.");
    let item: CustomSample | undefined;
    if (data) {
      await refreshPhaseFolder();
      const ref = await audioRef(data);
      for (const candidate of [...phaseFolderState().samples, ...library.filter(item => !isPhaseSample(item.id))]) {
        if (candidate.name !== patch.sampleName) continue;
        if (await libraryAudioRef(candidate).catch(() => undefined) === ref) { item = candidate; break; }
      }
    }
    if (version !== takeVersion.current) return;
    const seconds = recordingSeconds(recording);
    show(recording, normalizeEdit({
      start: patch.sampleStart * seconds, end: patch.sampleEnd * seconds, loop: isSampleLoop(patch),
      loopStart: patch.sampleLoopStart, loopEnd: patch.sampleLoopEnd, crossfade: patch.sampleLoopCrossfade,
    }, seconds), item?.name ?? (factory?.name ?? patch.sampleName.replace(/\.[a-z0-9]{2,4}$/i, "")).slice(0, 60),
    item && entryOf(item, recording));
    setAssignTrack(index);
    setRoot(Math.round(patch.sampleRoot));
  };
  /** Opening reads and decodes: nothing else changes the editor meanwhile. */
  const open = async (work: () => Promise<unknown>, accept?: (allowed: boolean) => boolean) => {
    const allowed = !busy && !saving.current && mayReplace();
    if ((accept && !accept(allowed)) || !allowed) return;
    setBusy(true);
    try { await work(); } catch (error) { notify(`Sample öffnen: ${message(error)}`); } finally { setBusy(false); }
  };
  const openRequest = useRef<(request: SampleEditRequest) => void>(() => undefined);
  openRequest.current = (request) => void open(async () => {
    const version = takeVersion.current;
    if ("track" in request) {
      await openTrack(request.track);
      return;
    }
    if (request.source === "custom") {
      const item = library.find(({ id }) => id === request.id);
      if (!item) throw new Error("Das Sample ist nicht mehr in der Bibliothek.");
      if (await openItem(item)) setAssignTrack(selectedTrack);
      return;
    } else if (request.source === "factory") {
      const factory = factoryTake(request.id);
      if (factory) show(factory.take, defaultEdit(factory.take), factory.name);
    } else {
      const { audio, loop, name } = request;
      const limit = () => new Error("Im Editor sind höchstens 30 Minuten und 500 MB möglich.");
      const recording = typeof audio === "string" ? await decodeTake(audio) : await decodeFile(audio);
      const seconds = recordingSeconds(recording);
      if (seconds > 1800) throw limit();
      const edit = defaultEdit(recording);
      if (version !== takeVersion.current) return;
      show(recording, normalizeEdit({ ...edit, end: Math.min(edit.end, MAX_SAMPLE_SECONDS),
        ...(loop ? { loop: true, loopStart: loop.start, loopEnd: loop.end, crossfade: loop.crossfade } : {}),
      }, seconds), name.slice(0, 60));
    }
    setAssignTrack(selectedTrack);
    setRoot(request.source === "file" ? request.root ?? 60
      : request.source === "factory" ? SAMPLE_LIBRARY.find(({ id }) => id === request.id)?.root ?? 60 : 60);
  }, allowed => onAcceptRequest(request, allowed));
  useEffect(() => { if (request) openRequest.current(request); }, [request]);
  const assign = async (item: CustomSample, note = root) => {
    if (busy) return;
    setBusy(true);
    try {
      if (await onAssign(item, assignTrack, note))
        notify(`„${item.name}“ ist jetzt das Sample von Track ${assignTrack + 1}.`);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (item: CustomSample) => {
    if (busy || isPhaseSample(item.id) || !window.confirm(`„${item.name}“ endgültig aus der Custom-Bibliothek löschen? Das lässt sich nicht rückgängig machen. Tracks, denen es zugewiesen ist, behalten ihre Kopie.`)) return;
    setBusy(true);
    try {
      onLibrary(await deleteCustomSample(item.id));
      setEntry(current => current?.item.id === item.id ? null : current);
      notify(`„${item.name}“ gelöscht.`);
    } catch (error) {
      notify(`Löschen fehlgeschlagen: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const savedEntry = saved ? library.find((item) => item.id === entry!.item.id) : undefined;
  const sourceLabel = settings.source === "master" ? "MASTER" : settings.source === "input" ? "INPUT" : `T${String(settings.track + 1).padStart(2, "0")}`;
  const status = phase === "armed" ? `ARMED ${settings.threshold} dB` : phase === "recording" ? `REC ${level.seconds.toFixed(1)} s`
    : phase === "starting" ? "…" : take ? `${recordingSeconds(take).toFixed(1)} s` : "READY";
  const meter = Math.max(0, Math.min(1, (peakDb(level.peak) + 60) / 60));
  const thresholdAt = (settings.threshold + 60) / 60;
  const session = phase !== "idle";
  return (
    <div className={`sampling phase-${phase}`} ref={cluster}>
      <div className="sampling-buttons" title={`Sampling · ${sourceLabel} · ${status}`}>
        <IconButton label="Sampling-Einstellungen: Quelle, Schwelle, Länge" active={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)}>
          <SlidersHorizontal size={13} />
        </IconButton>
        <button type="button" className={`sampling-arm ${phase === "armed" ? "active" : ""}`} aria-pressed={phase === "armed"}
          title={phase === "armed" ? "ARM aufheben" : "ARM: Aufnahme startet, sobald die Quelle die Schwelle erreicht"}
          disabled={phase === "starting" || phase === "recording"} onClick={arm}>ARM</button>
        <IconButton label="Sample now: sofort aufnehmen" className="sampling-rec" active={phase === "recording"}
          disabled={phase === "starting" || phase === "recording"} onClick={() => void start("record")}>
          <Disc size={14} />
        </IconButton>
        <IconButton label={previewing ? "Vorhören beenden" : "Letzte Aufnahme vorhören (mit Trim und Loop)"} active={previewing}
          disabled={!take || session} onClick={() => void togglePreview()}>
          <Headphones size={14} />
        </IconButton>
        <IconButton label={phase === "recording" ? "Aufnahme beenden und bearbeiten" : phase === "armed" ? "ARM aufheben" : "Trim, Loop, Speichern und Zuweisen"}
          disabled={phase === "starting" || (phase === "idle" && !take)} onClick={stop}>
          <Square size={11} fill="currentColor" />
        </IconButton>
        <IconButton label="Samples: Ordner durchsuchen, laden und verwalten" onClick={() => { setSettingsOpen(false); onSamples(); }}>
          <FolderOpen size={14} />
        </IconButton>
        {/* Input level while armed or recording, with the ARM threshold. */}
        {session && <i className="sampling-meter" style={{ width: `${meter * 100}%` }} />}
        {phase === "armed" && <em className="sampling-threshold" style={{ left: `${thresholdAt * 100}%` }} />}
        <span className="sr-only" aria-live="polite">{`Sampling ${sourceLabel}: ${status}`}</span>
      </div>
      {settingsOpen && (
        <div className="sampling-popover" role="dialog" aria-label="Sampling-Einstellungen">
          <span className="eyebrow">SAMPLING</span>
          <label>
            <span>Quelle</span>
            <Select label="Sampling-Quelle" value={settings.source} onChange={(source) => changeSettings({ source: source as SamplingSettings["source"] })}>
              <option value="master">Gesamtaudio (Master)</option>
              <option value="track">Einzelner Track</option>
              <option value="input">Audio-Eingang</option>
            </Select>
          </label>
          {settings.source === "track" && (
            <label>
              <span>Track</span>
              <Select label="Aufzunehmender Track" value={settings.track} onChange={(value) => changeSettings({ track: +value })}>
                {tracks.map((track, index) => <option key={track.id} value={index}>{trackLabel(track, index)}</option>)}
              </Select>
            </label>
          )}
          {settings.source === "input" && (
            <label>
              <span>Eingang</span>
              <Select label="Audio-Eingang" value={settings.device} onChange={(device) => changeSettings({ device })}>
                <option value="">Standard-Eingang</option>
                {devices.filter((device) => device.deviceId && device.deviceId !== "default").map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>{device.label || `Eingang ${index + 1}`}</option>
                ))}
              </Select>
            </label>
          )}
          <label>
            <span>Schwelle für ARM · {settings.threshold} dBFS</span>
            {/* A sampling setting, not a sound parameter: no track modulation. */}
            <Slider modulation={false} aria-label="ARM-Schwelle" value={settings.threshold} min={-60} max={0} step={1}
              format={(value) => `${value} dBFS`} onChange={(threshold) => changeSettings({ threshold })} />
          </label>
          <label>
            <span>Länge</span>
            <Select label="Aufnahmelänge" value={settings.length} onChange={(value) => changeSettings({ length: +value })}>
              {SAMPLING_LENGTHS.map((steps) => <option key={steps} value={steps}>{lengthLabel(steps, tempo)}</option>)}
            </Select>
          </label>
          <p>
            {settings.source === "master" ? "Nimmt auf, was zu hören ist, nach Master FX und Limiter." :
              settings.source === "track" ? "Nimmt den Track nach seinen Effekten und dem Pegel auf; Hall und Delay laufen dabei im Track. Ein stummer Track nimmt Stille auf." :
              "Nimmt den Eingang ohne Echo- und Rauschunterdrückung auf. Er wird nicht abgehört."}
            {" "}ARM wartet auf die Schwelle, REC nimmt sofort auf, Stop beendet die Aufnahme und öffnet den Editor.
          </p>
          <button type="button" className="small-button" onClick={() => { setSettingsOpen(false); setEditorOpen(true); }}>
            <Library size={11} /> Editor und Custom-Bibliothek
          </button>
        </div>
      )}
      {editorOpen && (
        <Modal title="Sample bearbeiten" subtitle="Trimmen, Loop und Crossfade · Gespeicherte Samples stehen im Sampler unter Custom" onClose={closeEditor} wide closeOnBackdrop={!tools.active}>
          {take && edit ? (
            <section className="sample-editor" ref={editor}>
              <SampleWave take={take} edit={edit} onEdit={changeEdit} />
              <div className="sample-editor-controls">
                {/* Editor controls, not track parameters: no modulation. */}
                <Knob modulation={false} label="Start" value={edit.start} min={0} max={recordingSeconds(take)} step={.00001}
                  format={formatExact} defaultValue={0} onChange={(start) => changeEdit({ start })} />
                <Knob modulation={false} label="Ende" value={edit.end} min={0} max={recordingSeconds(take)} step={.00001}
                  format={formatExact} defaultValue={recordingSeconds(take)} onChange={(end) => changeEdit({ end })} />
                <button type="button" className={`small-button ${edit.loop ? "on" : ""}`} aria-pressed={edit.loop}
                  onClick={() => changeEdit({ loop: !edit.loop })}>LOOP {edit.loop ? "AN" : "AUS"}</button>
                <Knob modulation={false} label="Loop-Start" value={edit.loopStart} min={0} max={.95} step={.001}
                  defaultValue={0} onChange={(loopStart) => changeEdit({ loopStart })} />
                <Knob modulation={false} label="Loop-Ende" value={edit.loopEnd} min={.05} max={1} step={.001}
                  defaultValue={1} onChange={(loopEnd) => changeEdit({ loopEnd })} />
                <Knob modulation={false} label="Crossfade" description="Loop-Crossfade (höchstens 45 % des Loops)" value={edit.crossfade}
                  min={0} max={.25} step={.001} format={formatTime} units={{ unit: "ms", factor: 1000 }} defaultValue={0}
                  onChange={(crossfade) => changeEdit({ crossfade })} />
              </div>
              <div className="sample-editor-info">
                <button type="button" className={`small-button ${previewing ? "on" : ""}`} onClick={() => void togglePreview()}>
                  <Headphones size={11} /> {previewing ? "VORHÖREN STOPPEN" : "VORHÖREN"}
                </button>
                {tools.controls}
                {template && !tools.active && <button type="button" className="small-button" disabled={busy} onClick={restore}>ZURÜCK ZUR VORLAGE</button>}
                <span>Länge {formatExact(edit.end - edit.start)} von {formatTime(recordingSeconds(take))}
                  {edit.loop && ` · Loop ${formatTime((edit.loopEnd - edit.loopStart) * (edit.end - edit.start))}` +
                    ` · Crossfade wirksam ${formatTime(effectiveCrossfade(take, edit))}`}</span>
              </div>
              {tools.panel}
              <div className="sample-editor-save">
                <label>
                  <span>Name</span>
                  <input value={name} disabled={busy} maxLength={60} onChange={(event) => setName(event.target.value)} aria-label="Name des Samples" />
                </label>
                <button type="button" className="primary-button" disabled={busy || saved} onClick={() => void save()}>
                  {saved ? "Gespeichert" : goesToPhase ? "In PHASE-Ablage speichern" : entry ? "Änderungen speichern" : "Unter Custom speichern"}
                </button>
                {entry && <button type="button" className="small-button" disabled={busy} onClick={() => void save(true)}
                  title="Als weiteres Sample speichern; das bisherige bleibt, wie es ist">ALS NEUES SPEICHERN</button>}
                {fallback?.take === take && <button type="button" className="small-button" disabled={busy}
                  onClick={() => void save(fallback.asNew, true)}>Im Browser speichern</button>}
              </div>
              <div className="sample-editor-assign">
                <label>
                  <span>Track</span>
                  <Select label="Zuweisen an Track" value={assignTrack} onChange={(value) => setAssignTrack(+value)}>
                    {tracks.map((track, index) => <option key={track.id} value={index}>{trackLabel(track, index)}</option>)}
                  </Select>
                </label>
                <label>
                  <span>Originaltonhöhe auf</span>
                  <Select label="Originaltonhöhe auf Note" value={root} disabled={busy} onChange={(value) => setRoot(+value)}>
                    {[...new Set([...ROOTS, root])].sort((a, b) => a - b).map((note) => <option key={note} value={note}>{noteName(note)}</option>)}
                  </Select>
                </label>
                <button type="button" className="small-button" disabled={busy || !savedEntry} onClick={() => savedEntry && void assign(savedEntry)}
                  title={savedEntry ? "Den Track auf den Sampler mit diesem Sample umstellen" : "Erst speichern, dann zuweisen"}>
                  ZUWEISEN
                </button>
                <button type="button" className="small-button" disabled={busy || !savedEntry}
                  onClick={() => { if (savedEntry) { closeEditor(); onSamples([librarySampleKey(savedEntry.id)]); } }}>
                  IN ENGINES LADEN …
                </button>
                {!savedEntry && <em>Erst speichern, dann zuweisen.</em>}
              </div>
            </section>
          ) : (
            <p className="sample-editor-empty">Noch keine Aufnahme. ARM oder REC in der Titelleiste nimmt eine auf. Oder öffne unten ein vorhandenes Sample.</p>
          )}
          {(phaseFolder.folder ? [true, false] : [false]).map(disk => {
            const items = library.filter(item => isPhaseSample(item.id) === disk);
            return <section className="custom-library" key={String(disk)}>
              <span className="eyebrow">{disk ? `PHASE-ABLAGE · ${phaseFolder.folder!.name}/PHASE` : "CUSTOM-BIBLIOTHEK · IM BROWSER GESPEICHERT"}</span>
              {disk && phaseFolder.permission !== "granted" ? <button type="button" className="small-button" disabled={busy}
                onClick={() => void grantPhaseFolder()}>Freigabe erteilen</button>
                : items.length === 0 ? <p>Noch keine gespeicherten Samples.</p> : (
                <ul>
                  {items.map(item => (
                    <li key={item.id} className={entry?.item.id === item.id ? "current" : ""}>
                      <span>{item.name}</span>
                      <small>{item.seconds ? formatTime(item.seconds) : ""}{item.loop ? " · Loop" : ""}</small>
                      <button type="button" className="small-button" disabled={busy} onClick={() => void open(() => openItem(item))}
                        title="Im Editor öffnen">BEARBEITEN</button>
                      <button type="button" className="small-button" disabled={busy} onClick={() => void assign(item, item.root ?? 60)}
                        title={`In Track ${assignTrack + 1} laden`}>T{String(assignTrack + 1).padStart(2, "0")}</button>
                      {!disk && <IconButton label={`„${item.name}“ löschen`} disabled={busy} onClick={() => void remove(item)}>
                        <Trash2 size={12} />
                      </IconButton>}
                    </li>
                  ))}
                </ul>
              )}
              {disk && phaseFolder.message && <p className="plugin-message" role="status">{phaseFolder.message}</p>}
            </section>;
          })}
          <section className="custom-library">
            <span className="eyebrow">FACTORY-SAMPLES · DAS ORIGINAL BLEIBT IMMER ERHALTEN</span>
            <p>
              <Select label="Factory-Sample im Editor öffnen" value="" disabled={busy} onChange={openFactory}>
                <option value="">Factory-Sample bearbeiten …</option>
                {FACTORY_GROUPS.map((group) => <optgroup key={group.label} label={group.label}>
                  {group.samples.map((sample) => <option key={sample.id} value={sample.id}>{sample.name}</option>)}
                </optgroup>)}
              </Select>
            </p>
          </section>
        </Modal>
      )}
    </div>
  );
}

const WAVE_WIDTH = 900, WAVE_HEIGHT = 150;
/** Seconds shown around a marker by ZUM START and ZUM ENDE. */
const CLOSE_UP = .04;
type Handle = "start" | "end" | "loopStart" | "loopEnd";
/** The take with trim (outside dimmed), loop and crossfade; the four markers
 * can be dragged, zoomed in to the single sample. */
function SampleWave({ take, edit, onEdit }: { take: Recording; edit: SampleEdit; onEdit: (partial: Partial<SampleEdit>) => void }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const duration = recordingSeconds(take), span = edit.end - edit.start;
  const loopAt = (fraction: number) => edit.start + fraction * span;
  const wave = useWaveView<Handle>({
    sample: take,
    frames: take.channels[0].length,
    handles: [
      { id: "start", at: edit.start / duration }, { id: "end", at: edit.end / duration },
      ...(edit.loop ? [{ id: "loopStart", at: loopAt(edit.loopStart) / duration, loop: true }, { id: "loopEnd", at: loopAt(edit.loopEnd) / duration, loop: true }] as const : []),
    ],
    onMove: (handle, fraction) => {
      const at = fraction * duration;
      if (handle === "start") onEdit({ start: Math.min(at, edit.end - MIN_SAMPLE_SECONDS) });
      else if (handle === "end") onEdit({ end: Math.max(at, edit.start + MIN_SAMPLE_SECONDS) });
      else {
        const loop = span > 0 ? (at - edit.start) / span : 0;
        onEdit(handle === "loopStart" ? { loopStart: Math.min(loop, edit.loopEnd - .01) } : { loopEnd: Math.max(loop, edit.loopStart + .01) });
      }
    },
  });
  const { from: left, to: right } = wave.view, shown = (right - left) * duration;
  const peaks = useMemo(() => wavePeaks(take.channels, WAVE_WIDTH, left, right), [take, left, right]);
  const { ref: attach, ...gestures } = wave.bind;
  const mount = useCallback((element: HTMLCanvasElement | null) => { canvas.current = element; attach(element); }, [attach]);
  const x = (seconds: number) => (seconds - left * duration) / shown * WAVE_WIDTH;
  useEffect(() => {
    const element = canvas.current, context = element?.getContext("2d");
    if (!element || !context) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = WAVE_WIDTH * ratio;
    element.height = WAVE_HEIGHT * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, WAVE_WIDTH, WAVE_HEIGHT);
    const middle = WAVE_HEIGHT / 2, scale = WAVE_HEIGHT * .46;
    const from = x(edit.start), to = x(edit.end);
    if (edit.loop) {
      const ls = x(loopAt(edit.loopStart)), le = x(loopAt(edit.loopEnd)), fade = effectiveCrossfade(take, edit) / shown * WAVE_WIDTH;
      context.fillStyle = "#aab4a322";
      context.fillRect(ls, 0, le - ls, WAVE_HEIGHT);
      context.fillStyle = "#e5ac8630";
      context.fillRect(le - fade, 0, fade, WAVE_HEIGHT);
    }
    peaks.forEach(([min, max], column) => {
      context.fillStyle = column >= from && column <= to ? "#c9cfc2" : "#5b605a";
      context.fillRect(column, middle - max * scale, 1, Math.max(1, (max - min) * scale));
    });
    context.fillStyle = "#0d0e0d8c";
    context.fillRect(0, 0, Math.max(0, from), WAVE_HEIGHT);
    context.fillRect(to, 0, Math.max(0, WAVE_WIDTH - to), WAVE_HEIGHT);
    const marker = (at: number, color: string, label: string, top: boolean) => {
      if (at < -1 || at > WAVE_WIDTH + 1) return;
      context.fillStyle = color;
      context.fillRect(Math.round(at) - 1, 0, 2, WAVE_HEIGHT);
      context.font = "9px Consolas, monospace";
      context.fillText(label, Math.min(WAVE_WIDTH - 22, at + 4), top ? 11 : WAVE_HEIGHT - 5);
    };
    marker(from, "#e5ac86", "S", true);
    marker(to, "#e5ac86", "E", true);
    if (edit.loop) {
      marker(x(loopAt(edit.loopStart)), "#aab4a3", "LS", false);
      marker(x(loopAt(edit.loopEnd)), "#aab4a3", "LE", false);
    }
    // Where the view lies in the whole take.
    if (wave.zoomed) {
      context.fillStyle = "#c9cfc2";
      context.fillRect(left * WAVE_WIDTH, WAVE_HEIGHT - 3, Math.max(2, (right - left) * WAVE_WIDTH), 3);
    }
  });
  return (
    <>
      <canvas
        ref={mount}
        className="sample-wave"
        style={{ aspectRatio: `${WAVE_WIDTH} / ${WAVE_HEIGHT}` }}
        aria-label="Wellenform: oben Start und Ende, unten die Loop-Punkte ziehen"
        title="Oben S/E (Start, Ende), unten LS/LE (Loop) ziehen · Strg + Mausrad: Zoom · daneben ziehen: verschieben · Doppelklick: alles"
        {...gestures}
      />
      <div className="sample-editor-info">
        <WaveZoom wave={wave}>
          <button type="button" className="small-button" title="Die Startmarke aus der Nähe zeigen" onClick={() => wave.focus("start", CLOSE_UP / duration)}>ZUM START</button>
          <button type="button" className="small-button" title="Die Endmarke aus der Nähe zeigen" onClick={() => wave.focus("end", CLOSE_UP / duration)}>ZUM ENDE</button>
        </WaveZoom>
        <span>Ansicht {formatExact(left * duration)} bis {formatExact(right * duration)}</span>
      </div>
    </>
  );
}
