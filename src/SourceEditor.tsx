import EngineExtensions from "./EngineExtensions";
import { PanelHelp } from "./HelpDialog";
import { MachineCharacter, MachineSource } from "./MachineEditor";
import { ListStepper } from "./machine-ui";
import { VoiceEditor, VoiceWave, sliceRegion } from "./VoiceEditor";
import { VOICE_FIRST_KEY, VOICE_SOUNDS, VOICE_START, VOICE_VOICE, makeVoiceBank, voiceSoundEdit, sliceLabel, visibleSlices } from "./voice-model";
import type { KnobFn } from "./machine-ui";
import type { VoiceBankWriter } from "./voice-model";
import { hasElektronVoiceExtras, isElektronEngine } from "./elektron-config";
import type { SampleMenuProps, WavetableMenu } from "./sample-actions";
import { WAVETABLE_RECIPES } from "./wavetable-recipes";
import type { SampleEngine } from "./project-samples";
import { OWN_PREFIX } from "./project-samples";
import { decodeTake, recordingSeconds, wavePeaks } from "./sample-recorder";
import type { CustomSample, Recording } from "./sample-recorder";
import { WaveZoom, useWaveView } from "./wave-view";
import type { WaveHandle } from "./wave-view";
import { useParameterLocked } from "./modulation-ui";
import { isDrumEngine, isSampleLoop, maxUnison, sampleSliceSelection } from "./engine-config";
import { FmOscillator, FmCharacter } from "./FmEditor";
import type { FmOperator } from "./fm-config";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { AudioLines, Download, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import { Disclosure, IconButton, P_LOCK_DESCRIPTION, ParameterButton, Select, Slider, Waveform, formatHz, formatTime, percent } from "./components";
import { MONO_GLIDE_DEFAULT, PARAMS, PARAM_LABELS, clamp, noteName } from "./model";
import { EngineMenu } from "./EngineMenu";
import { RISER_VOICE } from "./riser";
import { ACOUSTIC_VOICE } from "./acoustic";
import { KEYS_VOICE } from "./keys";
import type { MidiTarget, Param, Patch, Wave } from "./model";
import {
  WAVETABLES,
  WAVETABLE_TYPES,
  SAMPLER_SAMPLES,
  GRANULAR_SAMPLES,
  SAMPLE_LIBRARY,
  sampleData,
} from "./catalog";
/** Option values of the Custom group, see sample-recorder.ts. */
const CUSTOM_PREFIX = "custom:";
/** Option values of the wavetables that are computed from an engine's sound. */
const RECIPE_PREFIX = "recipe:";
type Props = SampleMenuProps & {
  wavetables: WavetableMenu;
  patch: Patch;
  onPatch: (p: Partial<Patch>) => void;
  onCheckpoint: () => void;
  onLearn: (key: MidiTarget) => void;
  onParam: (p: Param, v: number) => void;
  onSamples: (engine: SampleEngine, slot?: 1 | 2) => void;
  /** Project tempo, for timing displays such as the Tech Kick timeline. */
  tempo: number;
  /** Saved recordings; the sampler lists them under Custom. */
  customSamples: CustomSample[];
  onCustomSample: (id: string) => void;
  /** Opens the track's sample in the sample editor. */
  onEditSample: () => void;
  onVoicePreview: (audio?: string, start?: number, end?: number) => void;
  /** DA_VOICE: binds the track and bank a render or import starts from. */
  bindVoiceBank: () => VoiceBankWriter;
  knob: KnobFn;
  /** The source column's reset and random buttons. */
  random: ReactNode;
  /** The Character column's reset and random buttons, if it has controls. */
  characterTools: ReactNode;
};
const ADDITIVE_SPECTRA = [
  { id: "sine", name: "Pure sine", harmonics: 1, shape: 0, brightness: 0.5, spectralTilt: 0, spectralPeak: 4, spectralResonance: 0, inharmonicity: 0 },
  { id: "harmonic", name: "Harmonic saw", harmonics: 24, shape: 0, brightness: 0.75, spectralTilt: 0, spectralPeak: 4, spectralResonance: 0, inharmonicity: 0 },
  { id: "odd", name: "Hollow odd", harmonics: 16, shape: 1, brightness: 0.55, spectralTilt: -0.2, spectralPeak: 4, spectralResonance: 0, inharmonicity: 0 },
  { id: "bell", name: "Inharmonic bell", harmonics: 12, shape: 0.35, brightness: 0.4, spectralTilt: 0, spectralPeak: 5, spectralResonance: 0.7, inharmonicity: 0.015 },
] as const;
const ADDITIVE_KEYS = [
  "harmonics", "shape", "brightness", "spectralTilt", "spectralPeak", "spectralResonance", "inharmonicity",
] as const;

function SourceSlot({ label, detail, children, selector, interactive = false, locked = false }: {
  label: string;
  detail?: string;
  /** The display has controls of its own, such as zoom and markers. */
  interactive?: boolean;
  locked?: boolean;
  children: ReactNode;
  selector: ReactNode;
}) {
  const lockClass = locked ? " lock-label locked" : "";
  return (
    <div className="source-slot">
      <div className="source-display" role={interactive ? "group" : "img"} aria-label={`${label}${detail ?? ""}`}>
        <span className={`source-caption${detail ? "" : lockClass}`}>
          {detail ? <><span className={lockClass}>{label}</span>{detail}</> : label}
        </span>
        {children}
      </div>
      {selector}
    </div>
  );
}
/** Rate the factory sounds are drawn at: coarse as a whole, close up as the
 * engine plays them. */
const COARSE_RATE = 12000, FULL_RATE = 48000;
type SampleMarker = "sampleStart" | "sampleEnd" | "sampleLoopStart" | "sampleLoopEnd";
/** The sample of a sampler or granular sound, from the library or the
 * patch's own audio, with its playback range, loop and grain window. The
 * sampler's markers can be dragged, zoomed in to the single sample. */
function SampleDisplay({ patch: p, onParam, onCheckpoint }: Pick<Props, "patch" | "onParam" | "onCheckpoint">) {
  const granular = p.engine === "granular", id = granular ? p.grainSampleId : p.sampleId, own = p.sample;
  const descriptor = own ? undefined : SAMPLE_LIBRARY.find((s) => s.id === id);
  const [loaded, setLoaded] = useState<{ data: string; take?: Recording }>();
  useEffect(() => {
    if (!own) return;
    let current = true;
    void decodeTake(own).then((take) => { if (current) setLoaded({ data: own, take }); }, () => { if (current) setLoaded({ data: own }); });
    return () => { current = false; };
  }, [own]);
  const take = own && loaded?.data === own ? loaded.take : undefined;
  const seconds = descriptor?.duration ?? (take ? recordingSeconds(take) : 1);
  const lo = Math.min(p.sampleStart, p.sampleEnd - .01), hi = Math.max(p.sampleEnd, p.sampleStart + .01);
  // The loop lies inside the played slice, as in the sampler voice.
  const { sampleSlices, sampleSlice } = sampleSliceSelection(p.sampleSlices, p.sampleSlice);
  const part = (hi - lo) / sampleSlices, first = lo + sampleSlice * part;
  const loop = !granular && isSampleLoop(p) ? [first + p.sampleLoopStart * part, first + p.sampleLoopEnd * part] as const : undefined;
  const lockedMarkers = {
    sampleStart: useParameterLocked("sampleStart"),
    sampleEnd: useParameterLocked("sampleEnd"),
    sampleLoopStart: useParameterLocked("sampleLoopStart"),
    sampleLoopEnd: useParameterLocked("sampleLoopEnd"),
  };
  const handles: WaveHandle<SampleMarker>[] = granular ? [] : [
    { id: "sampleStart", at: p.sampleStart }, { id: "sampleEnd", at: p.sampleEnd },
    ...(loop ? [{ id: "sampleLoopStart", at: loop[0], loop: true }, { id: "sampleLoopEnd", at: loop[1], loop: true }] as const : []),
  ];
  const wave = useWaveView({
    sample: own ?? id,
    frames: seconds * (take?.sampleRate ?? FULL_RATE),
    handles,
    onGrab: onCheckpoint,
    onMove: (key, at) => {
      const [min, max] = PARAMS[key], value = key === "sampleStart" || key === "sampleEnd" ? at : (at - first) / part;
      onParam(key, clamp(value, key === "sampleEnd" ? Math.max(min, p.sampleStart + .01) : key === "sampleLoopEnd" ? Math.max(min, p.sampleLoopStart + .01) : min,
        key === "sampleStart" ? Math.min(max, p.sampleEnd - .01) : key === "sampleLoopStart" ? Math.min(max, p.sampleLoopEnd - .01) : max));
    },
  });
  const { from, to } = wave.view, span = to - from, close = span < .25;
  const channels = useMemo(() => take?.channels ?? (descriptor && [sampleData(descriptor, close ? FULL_RATE : COARSE_RATE)]), [take, descriptor, close]);
  const points = useMemo(() => {
    if (!channels) return "";
    const peaks = wavePeaks(channels, 400, from, to);
    return [...peaks.map(([, max], i) => `${i / 2},${35 - max * 30}`), ...peaks.map(([min], i) => `${i / 2},${35 - min * 30}`).reverse()].join(" ");
  }, [channels, from, to]);
  if (!channels) return (
    <div className="imported-sample">
      <Upload size={22} />
      <span>{p.sampleName}{own && loaded?.data !== own ? " …" : ""}</span>
    </div>
  );
  const x = (at: number) => (at - from) / span * 200;
  const area = (className: string, a: number, b: number) => <rect className={className} x={x(a)} y="0" width={Math.max(0, x(b) - x(a))} height="70" />;
  const line = (className: string, at: number) => <line className={className} x1={x(at)} x2={x(at)} y1="0" y2="70" />;
  const grain = Math.max(1.5 / 200 * span, p.grainSize / seconds) / 2;
  const marked = handles.filter((handle) => lockedMarkers[handle.id] && handle.at >= from && handle.at <= to);
  return <>
    <WaveZoom wave={wave} />
    <svg className="waveform sample-preview" viewBox="0 0 200 70" preserveAspectRatio="none" role="img" aria-label="Sample-Wellenform"
      aria-description={marked.length ? `${P_LOCK_DESCRIPTION}: ${marked.map(({ id }) => PARAM_LABELS[id]).join(", ")}` : undefined} {...wave.bind}>
      {!granular && <title>Start und Ende oben, Loop unten ziehen · Strg + Mausrad: Zoom · daneben ziehen: verschieben · Doppelklick: alles</title>}
      <polygon points={points} fill="currentColor" opacity=".65" />
      <g aria-hidden="true">
        {loop && <>{area("sample-loop", ...loop)}{line("sample-loop-edge", loop[0])}{line("sample-loop-edge", loop[1])}</>}
        {granular ? <>
          {area("grain-jitter", p.position - p.spread / 2, p.position + p.spread / 2)}
          {area("grain-window", p.position - grain, p.position + grain)}
          {line("sample-marker", p.position)}
        </> : <>
          {area("sample-mask", 0, lo)}{area("sample-mask", hi, 1)}
          {line("sample-marker", lo)}{line("sample-marker", hi)}
        </>}
        {wave.zoomed && <rect x={from * 200} y="68" width={Math.max(1, span * 200)} height="2" fill="currentColor" />}
      </g>
    </svg>
  </>;
}
const characterGroupTitles: Partial<Record<Patch["engine"], string>> = {
  subtractive: "Oscillator Character",
  wavetable: "Warp / Formant",
  additive: "Spectrum",
  ring: "Carrier / Modulator Mix",
  granular: "Grain Scatter",
  sampler: "Sample Range / Pitch",
  voice: "Slice Loop",
};

export default function SourceEditor({
  patch: p,
  onPatch,
  onParam,
  onSamples, ownSamples, onOwnSample, onRemoveOwnSample, pendingSample, cancelSample,
  wavetables,
  customSamples,
  onCustomSample,
  onEditSample,
  onVoicePreview,
  bindVoiceBank,
  knob,
  onCheckpoint,
  onLearn,
  tempo,
  random,
  characterTools,
}: Props) {
  const [fmOp, setFmOp] = useState<FmOperator>(1);
  // DA_VOICE: the editor dialog, and the slice shown in slice-per-key mode
  // (there the key decides what plays; the menu only shows and auditions).
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [shownSlice, setShownSlice] = useState(0);
  const [fmEnv, setFmEnv] = useState<FmOperator>(2);
  const cents = (v: number) => `${v.toFixed(1)} ct`,
    // The zoomed display sets the sampler's markers finer than whole percent.
    range = (v: number) => `${+(v * 100).toFixed(2)}%`,
    semitone = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(0)} st`,
    number = (v: number) => v.toFixed(2);
  const isSample = p.engine === "sampler" || p.engine === "granular",
    dual = ["subtractive", "ring"].includes(p.engine);
  const drums = isDrumEngine(p.engine);
  const elektron = isElektronEngine(p.engine);
  const machine = drums || elektron;
  // Engines whose character controls fit next to the basic ones in column 01.
  const merged = ["subtractive", "wavetable", "additive", "ring", "sampler"].includes(p.engine);
  const machineEditor = { patch: p, onParam, onCheckpoint, onLearn, knob, onSamples, onPatch, tempo,
    ownSamples, onOwnSample, onRemoveOwnSample, pendingSample, cancelSample };
  // The Plaits and Rings resonator and cloud models, and Subtractive on the
  // engine worklet (hard sync, OSC 2 pulse width, phases), play up to four voices.
  const maxVoices = maxUnison(p), unison = Math.min(Math.round(p.unison), maxVoices);
  const samples = p.engine === "granular" ? GRANULAR_SAMPLES : SAMPLER_SAMPLES,
    selectedId = p.engine === "granular" ? p.grainSampleId : p.sampleId;
  const wave = (key: "wave" | "wave2", label: string) => (
    <Select
      label={label}
      value={p[key]}
      onChange={(value) => onPatch(key === "wave" ? { wave: value as Wave } : { wave2: value as Wave })}
    >
      {["sawtooth", "square", "triangle", "sine"].map((type) => (
        <option key={type} value={type}>
          {type}
        </option>
      ))}
    </Select>
  );
  const basic: Partial<Record<Patch["engine"], ReactNode>> = {
    kicks: null,
    snare: null,
    hats: null,
    subtractive: (
      <>
        {knob("detune", "Detune", cents)}
        {knob("mix", "Osc mix")}
        {knob("sub", "Sub level")}
      </>
    ),
    wavetable: (
      <>
        {knob("shape", "Position")}
        {knob("detune", "Detune", cents)}
        {!p.wtTable && knob("brightness", "Brightness")}
      </>
    ),
    fm: null,
    additive: (
      <>
        {knob("harmonics", "Partials", (v) => `${Math.round(v)}`, false, 1)}
        {knob("brightness", "Brightness")}
        {knob("shape", "Odd / even")}
      </>
    ),
    ring: (
      <>
        {p.ringModMode < .5 ? knob("fmRatio", "Mod ratio", (v) => `${v.toFixed(2)}×`) : knob("ringModHz", "Modulator Hz", formatHz)}
        {knob("shape", "AM / Ring")}
        {knob("ringDepth", "Depth")}
      </>
    ),
    granular: (
      <>
        {knob("grainSize", "Grain size", formatTime, true)}
        {knob("grainDensity", "Density", (v) => `${Math.round(v)}/s`, false, 1)}
        {knob("position", "Position")}
      </>
    ),
    sampler: (
      <>
        {knob("sampleStart", "Start", range)}
        {knob("sampleEnd", "End", range)}
        {knob("sampleFine", "Fine tune", cents)}
      </>
    ),
    voice: (
      <>
        {knob("sampleFine", "Fine tune", cents)}
        {knob("sampleFade", "Edge fade", formatTime)}
        {knob("sampleRoot", "Root note", (v) => ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][Math.round(v) % 12] + (Math.floor(v / 12) - 1), false, 1)}
      </>
    ),
    physical: (
      <>
        {knob("damping", "Damping")}
        {knob("brightness", "Excitation")}
        {knob("stringDecay", "Decay", formatTime, true)}
      </>
    ),
  };
  const extra: Partial<Record<Patch["engine"], ReactNode>> = {
    kicks: null,
    snare: null,
    hats: null,
    subtractive: (
      <>
        {knob("osc2Tune", "Osc 2 tune", semitone, false, 1)}
        {knob("pulseWidth", "OSC 1 pulse width")}
      </>
    ),
    wavetable: (
      <>
        {knob("wtWarp", "Warp amount", number)}
        {!p.wtTable && knob("wtFormant", "Formant")}
        {knob("sub", "Sub level")}
      </>
    ),
    fm: null,
    additive: (
      <>
        {knob("spectralTilt", "Spectral tilt", number)}
        {knob("spectralPeak", "Peak partial", (v) => v.toFixed(0), false, 1)}
        {knob("spectralResonance", "Peak boost")}
        {knob("inharmonicity", "Inharmonic", (v) => v.toFixed(3))}
      </>
    ),
    ring: (
      <>
        {knob("ringDry", "Dry carrier")}
        {knob("ringBias", "DC bias", number)}
        {knob("ringOffset", "Mod offset", (v) => `${v.toFixed(0)} Hz`)}
      </>
    ),
    granular: (
      <>
        {knob("spread", "Position jitter")}
        {knob("grainPitch", "Pitch scatter", semitone)}
        {knob("grainScan", "Scan speed", number)}
        {knob("grainReverse", "Reverse chance")}
        {knob("grainPan", "Stereo scatter")}
        {knob("grainWindow", "Window attack")}
      </>
    ),
    voice: (
      <>
        {knob("sampleLoopStart", "Loop start")}
        {knob("sampleLoopEnd", "Loop end")}
      </>
    ),
    sampler: (
      <>
        {knob("sampleLoopStart", "Loop start", range)}
        {knob("sampleLoopEnd", "Loop end", range)}
        {knob("sampleFade", "Edge fade", formatTime)}
        {knob(
          "sampleRoot",
          "Root note",
          (v) =>
            ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][
              Math.round(v) % 12
            ] +
            (Math.floor(v / 12) - 1),
          false,
          1,
        )}
      </>
    ),
    physical: null,
  };
  const additiveSpectrum = ADDITIVE_SPECTRA.find((spectrum) =>
    ADDITIVE_KEYS.every((key) => Math.abs(p[key] - spectrum[key]) < 0.00001),
  )?.id ?? "custom";
  const sampleTarget = p.engine === "granular" ? "granular" : "sampler";
  const own = isSample ? ownSamples.filter(sample => sample.engines.includes(sampleTarget)) : [];
  const playingOwn = own.find(sample => sample.audio === p.sample);
  const currentSample = playingOwn ? OWN_PREFIX + playingOwn.audio : p.sample ? "uploaded" : selectedId;
  const pickSample = (id: string) => {
    if (id.startsWith(OWN_PREFIX)) {
      const sample = own.find(sample => OWN_PREFIX + sample.audio === id);
      if (sample) onOwnSample(sample);
      return;
    }
    if (id.startsWith(CUSTOM_PREFIX)) {
      onCustomSample(id.slice(CUSTOM_PREFIX.length));
      return;
    }
    const sample = samples.find((s) => s.id === id);
    if (sample) {
      cancelSample();
      onCheckpoint();
      onPatch({
        sample: null,
        [p.engine === "granular" ? "grainSampleId" : "sampleId"]: id,
        sampleName: sample.name,
        sampleRoot: sample.root,
        sampleLoop: sample.granular || sample.category === "Pad",
      } as Partial<Patch>);
    }
  };
  const sampleCategories = [...new Set(samples.map((s) => s.category))];
  const sampleOrder = [
    ...own.map(({ audio }) => OWN_PREFIX + audio),
    ...sampleCategories.flatMap((category) => samples.filter((s) => s.category === category).map((s) => s.id)),
    ...(p.engine === "sampler" ? customSamples.map((sample) => CUSTOM_PREFIX + sample.id) : []),
  ];
  const sampleLabel = p.engine === "granular" ? "Granular-Sample" : "Sampler-Sample";
  const sampleSelector = (
    <ListStepper label={sampleLabel} values={sampleOrder} current={currentSample} pending={pendingSample}
      onPick={pickSample}>
    <Select
      label={`${sampleLabel} auswählen`}
      value={currentSample}
      onChange={pickSample}
    >
      {own.length > 0 && <optgroup label="Eigene">
        {own.map(({ audio, name }) => <option key={audio} value={OWN_PREFIX + audio}>{name}</option>)}
      </optgroup>}
      {p.sample && !playingOwn && <option value="uploaded">Imported · {p.sampleName}</option>}
      {sampleCategories.map((category) => (
        <optgroup key={category} label={category}>
          {samples.filter((s) => s.category === category).map((sample) => (
            <option key={sample.id} value={sample.id}>{sample.name}</option>
          ))}
        </optgroup>
      ))}
      {p.engine === "sampler" && customSamples.length > 0 && (
        <optgroup label="Custom">
          {customSamples.map((sample) => (
            <option key={sample.id} value={CUSTOM_PREFIX + sample.id}>{sample.name}</option>
          ))}
        </optgroup>
      )}
    </Select>
    </ListStepper>
  );
  const bank = p.voiceBank, voiceSlices = bank ? visibleSlices(bank) : [];
  const sliceMode = Math.round(p.voiceKeys) === 0;
  const voiceSliceLocked = useParameterLocked("voiceSlice");
  const wavetableLocked = useParameterLocked("wavetable");
  const voiceShown = bank && (p.voiceSlice > 0 && (voiceSliceLocked || !sliceMode)
    ? bank.slices.find((s) => s.id === Math.round(p.voiceSlice))
    : sliceMode && !voiceSliceLocked ? voiceSlices.find((s) => s.id === shownSlice) ?? voiceSlices[0] : voiceSlices[0]);
  const voiceRegion = bank && voiceShown ? sliceRegion(bank, voiceShown) : undefined;
  const pickSlice = (value: string) => {
    const id = +value, slice = bank?.slices.find((s) => s.id === id);
    if (!bank || !slice) return;
    setShownSlice(id);
    // Slice per key: the sound keeps no slice (a P-LOCK edit locks it on the step).
    onParam("voiceSlice", id);
    const region = sliceRegion(bank, slice);
    if (region) onVoicePreview(region.take.audio, region.start, region.end);
  };
  const voiceSelector = (
    <ListStepper label="Slice" values={voiceSlices.map((s) => String(s.id))} current={voiceShown ? String(voiceShown.id) : ""} onPick={pickSlice}>
      <Select label={sliceMode ? "Slice ansehen und vorhören (die Taste wählt, was spielt)" : "Slice auswählen"} lockParameterId="voiceSlice" hasLockLabel={!!voiceShown} value={voiceShown?.id ?? ""} onChange={pickSlice}>
        {!voiceSlices.length && <option value="">Noch keine Slices</option>}
        {bank && voiceSlices.map((s, i) => <option key={s.id} value={s.id}>{sliceMode ? `${noteName(VOICE_FIRST_KEY + i)} · ` : ""}{sliceLabel(bank, s.id)}</option>)}
        {bank && voiceShown && !voiceSlices.includes(voiceShown) && <option value={voiceShown.id}>{sliceLabel(bank, voiceShown.id)}</option>}
      </Select>
    </ListStepper>
  );
  const ownTable = p.engine === "wavetable" && p.wtTable ? wavetables.own.find(({ audio }) => audio === p.wtTable) : undefined;
  const currentTable = wavetables.computing ? "computing" : !p.wtTable ? String(Math.round(p.wavetable)) : ownTable ? OWN_PREFIX + ownTable.audio : "uploaded";
  const pickTable = (value: string) => {
    if (value.startsWith(RECIPE_PREFIX)) { wavetables.onRecipe(value.slice(RECIPE_PREFIX.length)); return; }
    if (value.startsWith(OWN_PREFIX)) {
      const table = wavetables.own.find(({ audio }) => OWN_PREFIX + audio === value);
      if (table) wavetables.onPick(table);
      return;
    }
    wavetables.cancel();
    onCheckpoint();
    onParam("wavetable", +value);
  };
  const singleSelector = p.engine === "voice" ? voiceSelector : p.engine === "wavetable" ? (
    <ListStepper label="Wavetable"
      values={[...wavetables.own.map(({ audio }) => OWN_PREFIX + audio),
        ...WAVETABLE_TYPES.flatMap((type) => WAVETABLES.filter((table) => table.family === type).map((table) => String(table.id)))]}
      current={currentTable} pending={wavetables.pending} onPick={pickTable}>
    <Select
      label="Wavetable auswählen"
      lockParameterId="wavetable"
      hasLockLabel
      value={currentTable}
      onChange={pickTable}
    >
      {wavetables.computing && <option value="computing">{wavetables.computing} · wird berechnet …</option>}
      {wavetables.own.length > 0 && <optgroup label="Eigene">
        {wavetables.own.map(({ audio, name }) => <option key={audio} value={OWN_PREFIX + audio}>{name}</option>)}
      </optgroup>}
      {p.wtTable && !ownTable && <option value="uploaded">Imported · {p.wtTableName}</option>}
      {WAVETABLE_TYPES.map((type) => (
        <optgroup label={type} key={type}>
          {WAVETABLES.filter((table) => table.family === type).map((table) => (
            <option value={table.id} key={table.id}>{table.name}</option>
          ))}
        </optgroup>
      ))}
      <optgroup label="Aus PHASE-Engines berechnen">
        {WAVETABLE_RECIPES.map(({ id, name }) => <option value={RECIPE_PREFIX + id} key={id}>{name}</option>)}
      </optgroup>
    </Select>
    </ListStepper>
  ) : isSample ? sampleSelector : p.engine === "physical" ? (
    <Select
      label="Saitenanregung"
      value={p.excitation}
      onChange={(value) => {
        onCheckpoint();
        onPatch({ excitation: value as Patch["excitation"], ...(value === "bow" ? { engineVersion: 2 } : {}) });
      }}
    >
      <option value="noise">Noise · Pluck</option>
      <option value="pick">Pick · Position comb</option>
      <option value="bow">Bow · Friction</option>
    </Select>
  ) : (
    <Select
      label="Additives Spektrum auswählen"
      value={additiveSpectrum}
      onChange={(id) => {
        const spectrum = ADDITIVE_SPECTRA.find((s) => s.id === id);
        if (spectrum) {
          const { id: _id, name: _name, ...params } = spectrum;
          onPatch(params);
        }
      }}
    >
      <option value="custom" disabled>Custom spectrum</option>
      {ADDITIVE_SPECTRA.map((spectrum) => (
        <option key={spectrum.id} value={spectrum.id}>{spectrum.name}</option>
      ))}
    </Select>
  );
  const signedPercent = (v: number) => `${v > 0.0005 ? "+" : ""}${Math.round(v * 100)}%`;
  const voiceCell = (key: "noise" | "noiseColor" | "unisonDetune" | "unisonWidth" | "drift" | "glide" | "accent", label: string, aria: string, format: (v: number) => string, defaultValue?: number) => (
    <label className="voice-cell">
      <span><b>{label}</b><output>{format(p[key])}</output></span>
      <Slider aria-label={aria} parameterId={key} value={p[key]} format={format} defaultValue={defaultValue} onDoubleClick={defaultValue === undefined ? undefined : onCheckpoint} onPointerDown={onCheckpoint} onLearn={() => onLearn(key)} onChange={(v) => onParam(key, v)} />
    </label>
  );
  return (
    <>
      <section className="module oscillator-module source-module" data-engine={p.engine}>
        <div className="module-title">
          <h3><AudioLines size={14} /><span className="sr-only">Klangquelle</span></h3>
          <EngineMenu
            value={p.engine}
            onChange={(engine) => {
              if (engine === p.engine) return;
              onCheckpoint();
              // Siren & Riser shapes its own level over bars, Acoustic
              // Instruments their own onset and tail: the track's envelope
              // opens fully, so a low sustain cannot cut them short.
              onPatch(engine === "riser" ? { engine, ...RISER_VOICE } : engine === "acoustic" ? { engine, ...ACOUSTIC_VOICE }
                : engine === "keys" ? { engine, ...KEYS_VOICE } : engine === "voice" ? { engine, ...VOICE_VOICE, ...(p.voiceBank ? {} : { ...VOICE_START, voiceBank: makeVoiceBank() }) } : { engine: engine as Patch["engine"] });
            }}
          />
          <div className="module-actions">
            {random}
            <PanelHelp panel="source" patch={p} />
          </div>
        </div>
        {machine ? <MachineSource {...machineEditor} /> : p.engine === "fm" ? <FmOscillator patch={p} op={fmOp} setOp={setFmOp} onParam={onParam} knob={knob} onLearn={onLearn} onCheckpoint={onCheckpoint} /> : <>
        <div className={`source-visuals ${dual ? "source-dual" : ""}`}>
          {dual ? (["wave", "wave2"] as const).map((key, i) => {
            const label = p.engine === "ring"
                ? i ? "MODULATOR" : "CARRIER"
                : `OSCILLATOR ${i + 1}`;
            return (
              <SourceSlot key={key} label={label} selector={wave(key, `${label} Wellenform`)}>
                <Waveform patch={{ ...p, engine: "subtractive", wave: p[key] }} pulseWidth={p.engine === "subtractive" ? i ? p.pulseWidth2 : p.pulseWidth : undefined} />
              </SourceSlot>
            );
          }) : (
            <SourceSlot
              label={p.engine === "voice" ? (voiceShown ? "SLICE" : "DA_VOICE") : isSample ? "SAMPLE" : p.engine === "physical" ? "EXCITATION" : p.engine === "additive" ? "SPECTRUM" : "WAVETABLE"}
              detail={p.engine === "voice" && voiceShown && bank ? ` · ${sliceLabel(bank, voiceShown.id)}` : undefined}
              locked={p.engine === "voice" ? !!voiceShown && voiceSliceLocked : p.engine === "wavetable" && wavetableLocked}
              selector={singleSelector}
              interactive={isSample}
            >
              {p.engine === "voice" ? voiceRegion ? <VoiceWave take={voiceRegion.take} from={voiceRegion.start} to={voiceRegion.end} />
                : <div className="imported-sample"><span>{bank?.phrases.length ? "Noch nicht gerendert" : "TEXT & STIMMEN öffnen"}</span></div>
              : isSample ? <SampleDisplay patch={p} onParam={onParam} onCheckpoint={onCheckpoint} /> : <Waveform patch={p} />}
            </SourceSlot>
          )}
        </div>
        <div className={`knob-grid source-basic ${merged ? "source-expanded" : ""}`}>{basic[p.engine]}{merged && extra[p.engine]}</div>
        </>}
        {/* Voice: noise, unison and pitch drift act on every engine. */}
        <div className="voice-block">
          {hasElektronVoiceExtras(p) && <>
          <div className="voice-pair">
            {voiceCell("noise", "NOISE", "Noise level", percent)}
            {voiceCell("noiseColor", "COLOR", "Noise color", signedPercent)}
          </div>
          <div className="voice-pair">
            <div className="voice-cell">
              <span><b>UNISON</b></span>
              <Select label="Unison-Stimmen" parameterId="unison" hasLockLabel showModulation={machine} value={unison} onLearn={() => onLearn("unison")} onChange={(v) => { onCheckpoint(); onParam("unison", +v); }}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option value={n} key={n} disabled={n > maxVoices}>{n === 1 ? "Off · 1 voice" : `${n} voices`}{n > maxVoices ? " · max. " + maxVoices : ""}</option>
                ))}
              </Select>
            </div>
            {voiceCell("drift", "DRIFT", "Analog drift", cents)}
          </div>
          {/* Detune and width only act on two or more voices. */}
          {unison > 1 && <div className="voice-pair">
            {voiceCell("unisonDetune", "DETUNE", "Unison detune", cents)}
            {voiceCell("unisonWidth", "WIDTH", "Unison width", percent)}
          </div>}
          </>}
          <div className="voice-pair">
            {voiceCell("glide", "GLIDE", "Portamento", formatTime, p.voiceMode === "mono" ? MONO_GLIDE_DEFAULT : PARAMS.glide[2])}
            {voiceCell("accent", "ACCENT", "Accent-Stärke", percent, PARAMS.accent[2])}
          </div>
          <div className="voice-pair">
            <div className="glide-mode" role="radiogroup" aria-label="Glide-Modus">
              {([["legato", "GLIDE LEGATO", "Glide nur, wenn die vorige Note beim Anschlag noch klingt"],
                ["always", "GLIDE IMMER", "Glide bei jeder Note, auch nach losgelassener Taste"]] as const).map(([id, label, title]) => (
                <button key={id} type="button" role="radio" aria-checked={p.glideMode === id} title={title}
                  className={`small-button ${p.glideMode === id ? "on" : ""}`}
                  onClick={() => { if (p.glideMode !== id) { onCheckpoint(); onPatch({ glideMode: id }); } }}>{label}</button>
              ))}
            </div>
            {p.voiceMode === "mono" && <button
              className={`small-button legato-button ${p.legato ? "on" : ""}`}
              aria-pressed={p.legato}
              title="Legato: Überlappende Noten behalten ihre Stimme und Hüllkurven"
              onClick={() => onPatch({ legato: !p.legato })}
            >LEGATO {p.legato ? "AN" : "AUS"}</button>}
          </div>
        </div>
      </section>
      <section className="module character-module" data-engine={p.engine}>
        <div className="module-title">
          <h3><SlidersHorizontal size={14} /> Character</h3>
          <div className="module-actions">
            {characterTools}
            <PanelHelp panel="character" patch={p} />
          </div>
        </div>
        <div className="character-content">
          {machine && <MachineCharacter {...machineEditor} />}
          {p.engine === "fm" && <FmCharacter patch={p} op={fmEnv} setOp={setFmEnv} onParam={onParam} knob={knob} onLearn={onLearn} onCheckpoint={onCheckpoint} onAlgorithm={(fmAlgorithm) => { onCheckpoint(); onPatch({ fmAlgorithm }); }} />}
          {isSample && (
            <div className="source-sample-tools">
              <button type="button" className="small-button upload" onClick={() => onSamples(sampleTarget)}>
                <Upload size={12} /> Import sample
              </button>
              {playingOwn && <IconButton label={`„${playingOwn.name}“ aus dem Menü dieser Engine entfernen`}
                onClick={() => onRemoveOwnSample(playingOwn, sampleTarget)}><Trash2 size={12} /></IconButton>}
              {p.engine === "sampler" && (
                <>
                  <button type="button" className="small-button" title="Das Sample im Editor öffnen: trimmen, Loop, mit einem Werkzeug bearbeiten, unter Custom speichern"
                    onClick={onEditSample}>EDIT</button>
                  <ParameterButton
                    parameterId="samplePlayback"
                    className={`small-button lock-label ${isSampleLoop(p) ? "on" : ""}`}
                    onClick={() => onPatch({ samplePlayback: isSampleLoop(p) ? 2 : 3, sampleLoop: !isSampleLoop(p) })}
                  >LOOP</ParameterButton>
                  <ParameterButton
                    parameterId="sampleReverse"
                    className={`small-button lock-label ${p.sampleReverse >= 0.5 ? "on" : ""}`}
                    onClick={() => onParam("sampleReverse", p.sampleReverse >= 0.5 ? 0 : 1)}
                  >REVERSE</ParameterButton>
                </>
              )}
            </div>
          )}
          {p.engine === "wavetable" && (
            <div className="source-sample-tools">
              <label className="small-button upload" tabIndex={0} role="button" title="Wavetables als WAV laden: 2048 Samples je Welle, wie sie Serum, Vital oder Hive schreiben"
                onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); event.currentTarget.querySelector("input")?.click(); } }}>
                <Upload size={12} /> Import table
                <input type="file" multiple accept=".wav,audio/wav" onChange={(event) => {
                  const files = [...(event.currentTarget.files ?? [])];
                  event.currentTarget.value = "";
                  if (files.length) wavetables.onImport(files);
                }} />
              </label>
              <button type="button" className="small-button" title="Aus dem Klang eines Tracks eine eigene Wavetable machen" onClick={wavetables.onCreate}>ERZEUGEN</button>
              {p.wtTable && <IconButton label={`„${ownTable?.name ?? p.wtTableName}“ als WAV sichern`}
                onClick={() => wavetables.onExport({ audio: p.wtTable!, name: ownTable?.name ?? p.wtTableName })}><Download size={12} /></IconButton>}
              {ownTable && <IconButton label={`„${ownTable.name}“ aus dem Menü entfernen`} onClick={() => wavetables.onRemove(ownTable)}><Trash2 size={12} /></IconButton>}
            </div>
          )}
          {p.engine === "voice" && (
            <div className="source-sample-tools">
              <button className="small-button on" onClick={() => setVoiceOpen(true)}>TEXT &amp; STIMMEN</button>
              <ParameterButton
                parameterId="samplePlayback"
                className={`small-button lock-label ${isSampleLoop(p) ? "on" : ""}`}
                onClick={() => onPatch({ samplePlayback: isSampleLoop(p) ? 2 : 3, sampleLoop: !isSampleLoop(p) })}
              >LOOP</ParameterButton>
              <ParameterButton
                parameterId="sampleReverse"
                className={`small-button lock-label ${p.sampleReverse >= 0.5 ? "on" : ""}`}
                onClick={() => onParam("sampleReverse", p.sampleReverse >= 0.5 ? 0 : 1)}
              >REVERSE</ParameterButton>
              <Select label="Klangvorlage (Filter, Effekte, Vocoder; Text und Takes bleiben)" value="" onChange={(name) => {
                const sound = VOICE_SOUNDS.find((x) => x.name === name);
                if (!sound) return;
                onCheckpoint();
                onPatch(voiceSoundEdit(p, sound) as Partial<Patch>);
              }}>
                <option value="">Klangvorlage …</option>
                {VOICE_SOUNDS.map((x) => <option key={x.name} value={x.name} title={x.description}>{x.name}</option>)}
              </Select>
            </div>
          )}
          {p.engine === "voice" && Math.round(p.voiceSource) === 2 && <Disclosure title="Grain (Drone)" initiallyOpen>
            <div className="knob-grid source-detail-controls">
              {knob("grainSize", "Grain size", formatTime, true)}
              {knob("grainDensity", "Density", (v) => `${Math.round(v)}/s`, false, 1)}
              {knob("position", "Position")}
              {knob("spread", "Position jitter")}
              {knob("grainPitch", "Pitch scatter", (v) => `${v.toFixed(1)} st`)}
              {knob("grainScan", "Scan speed", (v) => v.toFixed(2))}
            </div>
            <ParameterButton parameterId="grainFreeze" className={`small-button lock-label ${p.grainFreeze >= .5 ? "on" : ""}`} onClick={() => onParam("grainFreeze", p.grainFreeze >= .5 ? 0 : 1)}>FREEZE</ParameterButton>
          </Disclosure>}
          {voiceOpen && p.engine === "voice" && <VoiceEditor patch={p} onPatch={onPatch} onCheckpoint={onCheckpoint} bindBank={bindVoiceBank} onPreview={onVoicePreview} onClose={() => setVoiceOpen(false)} />}
          {characterGroupTitles[p.engine] && !merged && p.engine !== "granular" && <Disclosure key={`character-${p.engine}`} title={characterGroupTitles[p.engine]} initiallyOpen>
            <div className="knob-grid source-detail-controls">{extra[p.engine]}</div>
          </Disclosure>}
          <EngineExtensions key={p.engine} patch={p} onParam={onParam} onCheckpoint={onCheckpoint} onLearn={onLearn} knob={knob}
            lead={p.engine === "granular" ? { title: "Scatter", content: <div className="knob-grid source-detail-controls">{extra.granular}</div> } : undefined} />
        </div>
      </section>
    </>
  );
}
