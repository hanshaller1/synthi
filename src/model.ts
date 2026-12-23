import { SAMPLER_SAMPLES } from "./catalog";
import { pcmWavHeader, WAV_HEADER_BYTES } from "./wav-header";
import { MODULATION_PARAMS, MODULATION_LABELS, MOD_SOURCES, LFO_MODES, LFO_SHAPES } from "./modulation-spec";
import { migrateLfoPatch, migrateLfoLocks } from "./lfo-migration";
import { TWINSHOT_VERSION, migrateTwinshotPatch, migrateTwinshotLocks } from "./twinshot-migration";
import { MI_VERSION, migrateMiPatch } from "./mi-migration";
import type { DynamicParam } from "./modulation-spec";
import { DYNAMIC_META, DYNAMIC_PARAMS, DYNAMIC_TARGETS, normalizeModulationPatch } from "./parameter-spec";
import { makeStrip, sanitizeStrip } from "./strip-spec";
import type { StripSettings } from "./strip-spec";
import { ENGINE_PARAMS, ENGINE_KEYS, ENGINE_TARGETS, ENGINE_DISCRETE, sampleSliceSelection, normalizeSampleLocks } from "./engine-config";
import { KICK_PARAMS, KICK_TARGETS } from "./kick-config";
import { SNARE_PARAMS, SNARE_TARGETS } from "./snare-config";
import { HAT_PARAMS, HAT_TARGETS } from "./hat-config";
import { ELEKTRON_PARAMS, ELEKTRON_TARGETS, makeElektronSoundBank } from "./elektron-config";
import { makeHatSoundBank, makeKickSoundBank, makeSnareSoundBank, makeSoundBank } from "./factory-presets";
import { makeTechKickSoundBank } from "./tech-kick";
import { makeRiserSoundBank } from "./riser";
import { makeAcousticSoundBank } from "./acoustic";
import { makeKeysSoundBank } from "./keys";
import { makeMiSoundBank } from "./mi-presets";
import { FILTER_PARAMS, FILTER_KEYS, FILTER_TARGETS, FILTER_DISCRETE } from "./filter-config";
import { FM_PARAMS, FM_KEYS, FM_TARGETS, FM_ALGORITHMS, LEGACY_FM_KEYS, migrateFmPatch, migrateFmLocks } from "./fm-config";
import type { FmAlgorithm } from "./fm-config";
import { FX_CONTROLS, FX_SLOT_MODES, LEGACY_FX_KEYS, FX_PARAMETER_META, defaultFxSettings } from "./fx-spec";
import type { FxControl, FxSettings } from "./fx-spec";
import { sanitizeVoiceBank } from "./voice-model";
import { addPluginParameterSink, ensurePluginParameter, isPluginParameterId } from "./plugin-parameters";
import { PLUGIN_ID, PLUGIN_PARAMETER_KEY } from "./plugin-api";
import { isSamplePayload } from "./sample-store";
import { sanitizeProjectSamples, sanitizeProjectWavetables } from "./project-samples";
import type { ProjectSample, ProjectWavetable } from "./project-samples";
import type { VoiceBank } from "./voice-model";
import { PATTERN_COUNT, TRACK_COUNT } from "./track-layout";
import { sanitizePerformance } from "./performance-model";
import type { PerformanceSetup } from "./performance-model";
export { PATTERN_COUNT, TRACK_COUNT };
export const MASTER_LENGTH_MAX = 1024;
export const patternLabel = (index: number) => `A${String(index + 1).padStart(2, "0")}`;
export const KEYBOARD_OCTAVES = 4;
/** The octave the computer keys start on (A = C of it): from 2 up to the
 * highest octave the on-screen keyboard shows. Up to KEYBOARD_VIEW_MAX the
 * keyboard follows; above, it stays and only the keys move up its octaves. */
export const KEYBOARD_OCTAVE_MIN = 2;
export const KEYBOARD_VIEW_MAX = 4;
export const KEYBOARD_OCTAVE_MAX = KEYBOARD_VIEW_MAX + KEYBOARD_OCTAVES - 1;
/** The computer piano by key position (KeyboardEvent.code), so it plays the
 * same on any layout, like a tracker: the lower letter row from Y is C to E
 * an octave higher (Y X C V B N M , . -), the middle row holds the black
 * keys (S D G H J L Ö). On a German keyboard "KeyZ" is Y, "Semicolon" Ö and
 * "Slash" the minus key. The upper letter row stays free (T and R are the
 * pattern save and reload shortcuts). */
export const KEYBOARD_KEYS = [
  "KeyZ", "KeyS", "KeyX", "KeyD", "KeyC", "KeyV", "KeyG", "KeyB", "KeyH",
  "KeyN", "KeyJ", "KeyM", "Comma", "KeyL", "Period", "Semicolon", "Slash",
];

export type Engine =
  | "subtractive"
  | "wavetable"
  | "fm"
  | "additive"
  | "ring"
  | "granular"
  | "sampler"
  | "physical"
  | "kicks"
  | "snare"
  | "hats"
  | "tonal"
  | "utility"
  | "dnSwarmer"
  | "dnWavetone"
  | "dnDrum"
  | "dnTone"
  | "techKick"
  | "riser"
  | "acoustic"
  | "keys"
  | "plaits"
  | "braids"
  | "rings"
  | "voice";
export type Wave = "sawtooth" | "square" | "triangle" | "sine";
export type FilterType =
  | "lowpass"
  | "highpass"
  | "bandpass"
  | "notch"
  | "multimode"
  | "comb";
export const MULTIMODE_FILTERS = [
  { id: "lp2", label: "LP 12 dB" },
  { id: "lp4", label: "LP 24 dB" },
  { id: "lp6", label: "LP 36 dB" },
  { id: "lp8", label: "LP 48 dB" },
  { id: "hp2", label: "HP 12 dB" },
  { id: "hp4", label: "HP 24 dB" },
  { id: "hp6", label: "HP 36 dB" },
  { id: "hp8", label: "HP 48 dB" },
  { id: "morph", label: "Morph LP ↔ BP ↔ HP · 24 dB" },
  { id: "bp", label: "Bandpass" },
  { id: "notch", label: "Notch / Bandstop" },
  { id: "peak", label: "Peak" },
] as const;
export type MultimodeFilter = (typeof MULTIMODE_FILTERS)[number]["id"];
export type Envelope = {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
};
export type LfoShape = (typeof LFO_SHAPES)[number];
export type LfoMode = (typeof LFO_MODES)[number];
export type Lfo = {
  shape: LfoShape;
  mode: LfoMode;
  legacyTriggerMod?:boolean;
  randomRepeat?:number;
  rate: number;
  sync: boolean;
  division: number;
  depth: number;
  phase?:number; delay?:number; fade?:number; fadeOut?:number; slew?:number; skew?:number; pulseWidth?:number; polarity?:number;
};
export type ModSource = keyof typeof MOD_SOURCES;
export type ModTarget = keyof typeof MOD_TARGETS;
export type Modulation = {
  source: ModSource;
  target: ModTarget;
  amount: number;
  curve?: "linear" | "exponential" | "logarithmic";
};
export const MONO_GLIDE_DEFAULT = .08;
export const BASE_PARAMS = {
  ...FM_PARAMS,
  ...FILTER_PARAMS,
  ...ENGINE_PARAMS,
  ...KICK_PARAMS,
  ...SNARE_PARAMS,
  ...HAT_PARAMS,
  ...ELEKTRON_PARAMS,
  ...MODULATION_PARAMS,
  tune: [-24, 24, 0],
  unison: [1, 8, 1],
  unisonDetune: [0, 50, 12],
  unisonWidth: [0, 1, 0.7],
  osc2Tune: [-24, 24, 0],
  pulseWidth: [0.05, 0.95, 0.5],
  drift: [0, 20, 0],
  wavetable: [0, 31, 0],
  wtWarp: [-1, 1, 0],
  wtFormant: [0, 1, 0],
  fmFeedback: [0, 1, 0],
  fmDecay: [0.01, 5, 1],
  fmEnd: [0, 1, 1],
  fmRatio2: [0.25, 16, 3],
  fmIndex2: [0, 20, 0],
  spectralTilt: [-1, 1, 0],
  spectralPeak: [1, 32, 4],
  spectralResonance: [0, 1, 0],
  inharmonicity: [0, 0.04, 0],
  ringDepth: [0, 1, 1],
  ringDry: [0, 1, 0],
  ringBias: [-1, 1, 0],
  ringOffset: [-2000, 2000, 0],
  grainScan: [-1, 1, 0],
  grainPitch: [0, 24, 0],
  grainReverse: [0, 1, 0],
  grainPan: [0, 1, 0.5],
  grainWindow: [0.05, 0.95, 0.4],
  sampleReverse: [0, 1, 0],
  sampleFine: [-100, 100, 0],
  sampleLoopStart: [0, 0.95, 0],
  sampleLoopEnd: [0.05, 1, 1],
  sampleFade: [0, 0.1, 0.005],
  pluckPosition: [0.01, 0.99, 0.2],
  stringDecay: [0.2, 12, 5],
  bodySize: [0, 1, 0.2],
  dispersion: [0, 1, 0.1],
  detune: [0, 50, 9],
  mix: [0, 1, 0.5],
  sub: [0, 1, 0.18],
  noise: [0, 1, 0.01],
  glide: [0, 2, 0],
  accent: [0, 1, 0.5],
  shape: [0, 1, 0.35],
  fmRatio: [0.25, 16, 2],
  fmIndex: [0, 20, 3],
  harmonics: [1, 32, 12],
  brightness: [0, 1, 0.5],
  grainSize: [0.015, 0.4, 0.1],
  grainDensity: [2, 40, 12],
  position: [0, 1, 0.3],
  spread: [0, 1, 0.25],
  damping: [0.1, 0.999, 0.985],
  sampleRoot: [24, 96, 60],
  sampleStart: [0, 0.95, 0],
  sampleEnd: [0.05, 1, 1],
  cutoff: [30, 18000, 2400],
  resonance: [0, 20, 2.2],
  combFeedback: [0, 0.98, 0.65],
  combDamping: [100, 18000, 8000],
  combMix: [0, 1, 0.75],
  filterAmount: [-6, 6, 2.6],
  drive: [0, 1, 0.12],
  attack: [0.002, 4, 0.008],
  decay: [0.01, 4, 0.32],
  sustain: [0, 1, 0.5],
  release: [0.01, 8, 0.45],
  // Hold after the attack; its lowest setting (1 ms) is off.
  ampHold: [0.001, 2, 0.001],
  ampAttackCurve: [-100, 100, 0],
  ampDecayCurve: [-100, 100, 0],
  ampReleaseCurve: [-100, 100, 0],
  // Spreads the notes sounding together across the stereo field.
  panSpread: [0, 1, 0],
  // Post-fader sends into Send 1 and Send 2 of the mix (Master FX · Sends).
  send1: [0, 1, 0],
  send2: [0, 1, 0],
  filterAttack: [0.002, 4, 0.006],
  filterDecay: [0.01, 4, 0.4],
  filterSustain: [0, 1, 0.15],
  filterRelease: [0.01, 8, 0.3],
  level: [0, 1, 0.65],
  pan: [-1, 1, 0],
  chorus: [0, 1, 0.12],
  delay: [0, 1, 0.16],
  delayTime: [0.04, 1.5, 0.375],
  feedback: [0, 0.85, 0.32],
  reverb: [0, 1, 0.2],
  reverbSize: [0.2, 5, 2.6],
  distortion: [0, 1, 0.05],
  saturationOutputTrim: [-24,12,0], reverbLowCut: [20,2000,20], reverbHighCut: [500,20000,20000], reverbWidth: [0,1,1],
} as const;
export const PARAMS: typeof BASE_PARAMS & typeof DYNAMIC_PARAMS = { ...BASE_PARAMS, ...DYNAMIC_PARAMS };
export type BaseParam = keyof typeof BASE_PARAMS;
export type Param = keyof typeof PARAMS;
export type MidiTarget = Param | "fmAlgorithm";
const destination = (label: string, group: string, trigger = false) => ({ label, group, trigger });
const TARGET_SPEC = {
  ...Object.fromEntries(Object.keys(BASE_PARAMS).map(key=>[key,destination(key, key.startsWith("modEnv")?"Modulation envelopes":key.startsWith("macro")?"Macros":"Synthesizer")])) as Record<BaseParam,ReturnType<typeof destination>>,
  ...Object.fromEntries(Object.entries(FX_PARAMETER_META).map(([id,m])=>[id,destination(m.label,m.group)])),
  ...Object.fromEntries(Object.entries(MODULATION_LABELS).map(([id,label])=>[id,destination(label,id.startsWith("modEnv")?"Modulation envelopes":id.startsWith("macro")?"Macros":"Random",id.startsWith("modEnv"))])),
  ...DYNAMIC_TARGETS,
  ...FM_TARGETS,
  ...FILTER_TARGETS,
  ...ENGINE_TARGETS,
  ...KICK_TARGETS,
  ...SNARE_TARGETS,
  ...HAT_TARGETS,
  ...ELEKTRON_TARGETS,
  distortion: destination("Saturation drive", "Track FX"), chorus: destination("Modulation FX mix", "Track FX"), delay: destination("Delay mix", "Track FX"), delayTime: destination("Delay time", "Track FX"), feedback: destination("Delay feedback", "Track FX"), reverb: destination("Reverb mix", "Track FX"), reverbSize: destination("Reverb decay", "Track FX"),
  ...Object.fromEntries(Object.keys(MODULATION_PARAMS).filter(key=>key.startsWith("modEnv")).map(key=>[key,destination(MODULATION_LABELS[key],"Modulation envelopes",true)])) as Record<keyof typeof MODULATION_PARAMS,ReturnType<typeof destination>>,
  pitch: destination("Pitch", "Global"),
  tune: destination("Transpose", "Amplifier"),
  unison: destination("Unison voices", "Global", true),
  unisonDetune: destination("Unison detune", "Global"),
  unisonWidth: destination("Unison width", "Global"),
  glide: destination("Portamento", "Global", true),
  accent: destination("Accent", "Global", true),
  wave: destination("Oscillator 1 waveform", "Subtractive", true),
  wave2: destination("Oscillator 2 waveform", "Subtractive", true),
  detune: destination("Oscillator detune", "Subtractive"),
  osc2Tune: destination("Oscillator 2 transpose", "Subtractive"),
  mix: destination("Oscillator mix", "Subtractive"),
  pulseWidth: destination("Pulse width", "Subtractive"),
  drift: destination("Analog drift", "Global", true),
  sub: destination("Sub level", "Sub oscillator"),
  noise: destination("Noise level", "Global"),
  wavetable: destination("Wavetable selection", "Wavetable"),
  shape: destination("Wavetable position / Additive odd-even / Ring AM-Ring", "Engine"),
  wtWarp: destination("Phase warp", "Wavetable"),
  wtFormant: destination("Formant", "Wavetable"),
  brightness: destination("Brightness / Physical excitation", "Engine"),
  fmRatio: destination("Ring modulator ratio", "Ring / AM"),
  fmIndex: destination("FM index", "FM"),
  fmFeedback: destination("FM feedback", "FM"),
  fmDecay: destination("Index decay", "FM", true),
  fmEnd: destination("Index end", "FM", true),
  fmRatio2: destination("Operator 3 ratio", "FM"),
  fmIndex2: destination("Operator 3 index", "FM"),
  fmAlgorithm: destination("FM algorithm", "FM", true),
  harmonics: destination("Partials", "Additive"),
  spectralTilt: destination("Spectral tilt", "Additive"),
  spectralPeak: destination("Peak partial", "Additive"),
  spectralResonance: destination("Peak boost", "Additive"),
  inharmonicity: destination("Inharmonicity", "Additive"),
  ringDepth: destination("Ring depth", "Ring / AM"),
  ringDry: destination("Dry carrier", "Ring / AM"),
  ringBias: destination("Ring bias", "Ring / AM"),
  ringOffset: destination("Modulator offset", "Ring / AM"),
  grainSize: destination("Grain size", "Granular"),
  grainDensity: destination("Grain density", "Granular"),
  position: destination("Grain position", "Granular"),
  spread: destination("Position jitter", "Granular"),
  grainScan: destination("Scan speed", "Granular"),
  grainPitch: destination("Pitch scatter", "Granular"),
  grainReverse: destination("Reverse chance", "Granular"),
  grainPan: destination("Stereo scatter", "Granular"),
  grainWindow: destination("Window attack", "Granular"),
  sampleId: destination("Sample selection", "Sampler", true),
  grainSampleId: destination("Texture selection", "Granular", true),
  sampleRoot: destination("Sample root", "Sampler"),
  sampleFine: destination("Sample fine tune", "Sampler"),
  sampleStart: destination("Sample start", "Sampler", true),
  sampleEnd: destination("Sample end", "Sampler", true),
  sampleReverse: destination("Sample reverse", "Sampler", true),
  sampleLoop: destination("Sample loop", "Sampler", true),
  sampleLoopStart: destination("Loop start", "Sampler", true),
  sampleLoopEnd: destination("Loop end", "Sampler", true),
  sampleFade: destination("Edge fade", "Sampler", true),
  damping: destination("String damping", "Physical", true),
  pluckPosition: destination("Pick position", "Physical", true),
  stringDecay: destination("String decay", "Physical", true),
  bodySize: destination("Body", "Physical"),
  dispersion: destination("Dispersion", "Physical", true),
  excitation: destination("Excitation type", "Physical", true),
  filterType: destination("Filter model", "Filter", true),
  multimodeType: destination("Multimode type", "Filter", true),
  combPolarity: destination("Comb polarity", "Filter", true),
  cutoff: destination("Cutoff / Comb frequency", "Filter"),
  resonance: destination("Resonance", "Filter"),
  combFeedback: destination("Comb feedback", "Filter"),
  combDamping: destination("Comb damping", "Filter"),
  combMix: destination("Comb dry / wet", "Filter"),
  drive: destination("Filter drive", "Filter"),
  filterAmount: destination("Filter · Env depth", "Filter"),
  filterAttack: destination("Filter attack", "Filter envelope", true),
  filterDecay: destination("Filter decay", "Filter envelope", true),
  filterSustain: destination("Filter sustain", "Filter envelope", true),
  filterRelease: destination("Filter release", "Filter envelope", true),
  amplitude: destination("Amplitude", "Amplifier"),
  level: destination("Level", "Amplifier"),
  pan: destination("Pan", "Amplifier"),
  attack: destination("Amp attack", "Amp envelope", true),
  decay: destination("Amp decay", "Amp envelope", true),
  sustain: destination("Amp sustain", "Amp envelope", true),
  release: destination("Amp release", "Amp envelope", true),
  ampHold: destination("Amp hold", "Amp envelope", true),
  ampAttackCurve: destination("Amp attack curve", "Amp envelope", true),
  ampDecayCurve: destination("Amp decay curve", "Amp envelope", true),
  ampReleaseCurve: destination("Amp release curve", "Amp envelope", true),
  panSpread: destination("Voice pan spread", "Amplifier", true),
  send1: destination("Send 1", "Amplifier"),
  send2: destination("Send 2", "Amplifier"),
};
export const MOD_TARGETS = TARGET_SPEC as typeof TARGET_SPEC & Record<DynamicParam,ReturnType<typeof destination>>;
// Event targets are sampled on the note/step timeline; continuous controls are smoothed.
export const LOCK_PARAMS = Object.keys(PARAMS) as Param[];
export const PARAM_LABELS = Object.fromEntries((Object.keys(PARAMS) as Param[]).map((key) => [key,
  key in MOD_TARGETS ? MOD_TARGETS[key as keyof typeof MOD_TARGETS].label : ({
    chorus: "Modulation FX · Mix", delay: "Delay · Mix", delayTime: "Delay · Time",
    feedback: "Delay · Feedback", reverb: "Reverb · Mix", reverbSize: "Reverb · Decay",
    distortion: "Saturation · Drive",
  } as Partial<Record<Param, string>>)[key] ?? key,
])) as Record<Param, string>;
export type Numbers = Record<Param, number>;
/** PLG-07: the tracks' sends were named after the effects they fed (Delay
 * and Reverb of Master FX · Space); they are Send 1 and Send 2 now. Older
 * patches, locks, routes and MIDI bindings are renamed on load. */
const LEGACY_SEND_IDS: Record<string, "send1" | "send2"> = { delaySend: "send1", reverbSend: "send2" };
export const migrateSendId = (id: string) => LEGACY_SEND_IDS[id] ?? id;
/** A record with the legacy send keys renamed (a new key already there wins). */
export function migrateSendKeys<T>(record: T): T {
  if (!record || typeof record !== "object" || Array.isArray(record)) return record;
  const source = record as Record<string, unknown>;
  if (!Object.keys(LEGACY_SEND_IDS).some((id) => id in source)) return record;
  const result: Record<string, unknown> = { ...source };
  for (const [old, id] of Object.entries(LEGACY_SEND_IDS))
    if (old in result) {
      if (!(id in result)) result[id] = result[old];
      delete result[old];
    }
  return result as T;
}
// Effect plugin parameters (plugin-parameters.ts) join these tables at run time.
addPluginParameterSink((id, meta) => {
  (PARAMS as Record<string, readonly [number, number, number]>)[id] = [meta.min, meta.max, meta.default];
  (MOD_TARGETS as Record<string, ReturnType<typeof destination>>)[id] = destination(meta.label, meta.group, meta.trigger);
  if (!LOCK_PARAMS.includes(id)) LOCK_PARAMS.push(id);
  PARAM_LABELS[id] = meta.label;
});
export const FX_OPTIONS = {
  saturationMode: [
    { id: "soft", label: "Soft clip", description: "Warme, weiche Sättigung" },
    {
      id: "hard",
      label: "Hard clip",
      description: "Kantiges symmetrisches Clipping",
    },
    {
      id: "fold",
      label: "Wavefolder",
      description: "Zurückgefaltete Obertöne",
    },
    {
      id: "crush",
      label: "Bit crush",
      description: "Quantisierung von 16 bis 3 Bit",
    },
    { id: "diode", label: "Diode", description: "Asymmetrische Sättigung" },
  ],
  modulationMode: [
    {
      id: "chorus",
      label: "Chorus",
      description: "Schwebende Delay-Modulation",
    },
    {
      id: "flanger",
      label: "Flanger",
      description: "Kurzes Delay mit Rückkopplung",
    },
    {
      id: "vibrato",
      label: "Vibrato",
      description: "Periodische Tonhöhenschwankung",
    },
    {
      id: "phaser",
      label: "Phaser",
      description: "Vier modulierte Allpass-Stufen",
    },
    {
      id: "tremolo",
      label: "Tremolo",
      description: "Rhythmische Amplitudenmodulation",
    },
  ],
  delayMode: [
    {
      id: "digital",
      label: "Digital",
      description: "Klare, ungefilterte Wiederholungen",
    },
    { id: "tape", label: "Tape", description: "Dunkle, gesättigte Echos" },
    {
      id: "pingpong",
      label: "Ping-pong",
      description: "Abwechselnde Echos links und rechts",
    },
    {
      id: "multitap",
      label: "Multi-tap",
      description: "Drei versetzte Stereo-Taps",
    },
    { id: "dub", label: "Dub", description: "Resonantes Bandpass-Feedback" },
    {
      id: "repeat",
      label: "Beat repeat",
      description: "Wiederholt ab Gate-Beginn ein Stück des Signals (Stutter)",
    },
  ],
  reverbMode: [
    {
      id: "room",
      label: "Room",
      description: "Kurzer Raum mit frühen Reflexionen",
    },
    {
      id: "hall",
      label: "Hall",
      description: "Weites, dichtes Stereo-Hallfeld",
    },
    {
      id: "plate",
      label: "Plate",
      description: "Heller, diffus einsetzender Nachhall",
    },
    {
      id: "spring",
      label: "Spring",
      description: "Dispersive metallische Federresonanzen",
    },
    {
      id: "gated",
      label: "Gated",
      description: "Abrupt abgeschnittene Hallfahne",
    },
  ],
} as const;
export type FxSlot = keyof typeof FX_OPTIONS;
type FxSelection = { [K in FxSlot]: (typeof FX_OPTIONS)[K][number]["id"] };
export type Patch = Record<BaseParam, number> & Partial<Record<DynamicParam,number>> &
  FxSelection & {
    name: string;
    engine: Engine;
    engineVersion: 1 | 2;
    modVersion: 1 | 2;
    lfoVersion: 2;
    twinshotVersion: typeof TWINSHOT_VERSION;
    miVersion: typeof MI_VERSION;
    fxVersion: 1 | 2;
    wave: Wave;
    wave2: Wave;
    filterType: FilterType;
    filterVersion: 1 | 2;
    legacyPeakModulation: boolean;
    multimodeType: MultimodeFilter;
    combPolarity: "positive" | "negative";
    voiceMode: "mono" | "para" | "poly";
    glideMode: "legato" | "always";
    legato: boolean;
    lfos: [Lfo, Lfo, Lfo];
    fxOrder: FxSlot[];
    fxEnabled: Record<FxSlot, boolean>;
    fxSettings: FxSettings;
    strip: StripSettings;
    sampleId: string;
    grainSampleId: string;
    fmAlgorithm: FmAlgorithm;
    fmVersion: 2;
    excitation: "noise" | "pick" | "bow";
    mods: Modulation[];
    sample: string | null;
    sampleName: string;
    sampleLoop: boolean;
    twinSample1: string | null;
    twinSample2: string | null;
    twinSampleName1: string;
    twinSampleName2: string;
    /** Tech Kick: the imported one-shot of the sample layer, its file name
     * and its length in seconds (the one-shot length depends on it). */
    techSample: string | null;
    techSampleName: string;
    techSampleSeconds: number;
    /** Wavetable: an own table (see wavetable-file.ts) and its name. It plays
     * instead of the built-in table `wavetable` names. */
    wtTable: string | null;
    wtTableName: string;
    /** DA_VOICE: text, styles, rendered takes and slices (voice-model.ts). */
    voiceBank: VoiceBank | null;
    /** Effect plugins chosen instead of the built-in mode of a Track FX slot
     * (`p[slot]` keeps the built-in mode). Absent without plugins. */
    fxPlugins?: Partial<Record<FxSlot, PluginChoice>>;
    /** Values of effect plugins by plugin id, kept when the plugin is missing
     * or a slot switches back to a built-in mode. Absent without plugins. */
    pluginValues?: Record<string, PluginValues>;
  };
export type PluginChoice = { id: string; version: string };
export type PluginValues = { version: string; values: Record<string, number> };
const PLUGIN_VERSION = /^[\w.+-]{1,40}$/;
/** Plugin choices and values of loaded data: ids and keys by pattern, numbers
 * only finite (not clamped: the plugin may not be loaded yet). */
function sanitizePlugins(value: Record<string, unknown>, p: Patch) {
  if (isRecord(value.fxPlugins)) {
    const used = new Set<string>(), choices: Partial<Record<FxSlot, PluginChoice>> = {};
    for (const slot of Object.keys(FX_OPTIONS) as FxSlot[]) {
      const choice = value.fxPlugins[slot];
      if (!isRecord(choice) || typeof choice.id !== "string" || !PLUGIN_ID.test(choice.id) || used.has(choice.id)) continue;
      used.add(choice.id);
      choices[slot] = { id: choice.id, version: typeof choice.version === "string" && PLUGIN_VERSION.test(choice.version) ? choice.version : "" };
    }
    if (Object.keys(choices).length) p.fxPlugins = choices;
  }
  if (isRecord(value.pluginValues)) {
    const all: Record<string, PluginValues> = {};
    for (const [id, entry] of Object.entries(value.pluginValues).slice(0, 64)) {
      if (!PLUGIN_ID.test(id) || !isRecord(entry) || !isRecord(entry.values)) continue;
      const values: Record<string, number> = {};
      for (const [key, v] of Object.entries(entry.values).slice(0, 128))
        if (PLUGIN_PARAMETER_KEY.test(key) && typeof v === "number" && Number.isFinite(v)) values[key] = v;
      all[id] = { version: typeof entry.version === "string" && PLUGIN_VERSION.test(entry.version) ? entry.version : "", values };
    }
    if (Object.keys(all).length) p.pluginValues = all;
  }
}
/** Trig conditions, Elektron style. `A:B`: plays on pass A of every B
 * passes of the pattern; `1st`: only on the first pass since the pattern
 * started; `pre`: when the most recently evaluated condition of this track
 * was true, `nei`: the same for the neighbour (the track before). A leading
 * `!` negates any of them except `always` ("is not" in the editors). */
export type BaseCondition = "always" | "fill" | "1st" | "pre" | "nei" | `${number}:${number}`;
export type Condition = BaseCondition | `!${Exclude<BaseCondition, "always">}`;
const RATIO_CONDITIONS: [BaseCondition, string][] = Array.from({ length: 7 }, (_, i) => i + 2)
  .flatMap((of) => Array.from({ length: of }, (_, i): [BaseCondition, string] => [`${i + 1}:${of}`, `${i + 1} : ${of}`]));
/** The conditions as the step and note editors group them; "is" / "is not"
 * is chosen beside them. */
export const CONDITION_GROUPS: { label: string; options: [BaseCondition, string][] }[] = [
  { label: "Immer / Fill", options: [["always", "Always"], ["fill", "Fill"]] },
  { label: "Erster Durchlauf", options: [["1st", "1ST"]] },
  { label: "Vorherige Bedingung", options: [["pre", "PRE"], ["nei", "NEI"]] },
  { label: "Durchlauf A : B", options: RATIO_CONDITIONS },
];
const BASE_CONDITIONS: readonly BaseCondition[] = CONDITION_GROUPS.flatMap((group) => group.options.map(([value]) => value));
export const conditionNegated = (condition: Condition) => condition.startsWith("!");
export const conditionBase = (condition: Condition) => (conditionNegated(condition) ? condition.slice(1) : condition) as BaseCondition;
/** A condition from its parts; `always` cannot be negated. */
export const makeCondition = (base: BaseCondition, negated: boolean): Condition => (negated && base !== "always" ? `!${base}` : base) as Condition;
export const isCondition = (value: unknown): value is Condition => {
  if (typeof value !== "string") return false;
  const negated = value.startsWith("!");
  const base = negated ? value.slice(1) : value;
  return BASE_CONDITIONS.includes(base as BaseCondition) && !(negated && base === "always");
};
export const conditionLabel = (condition: Condition) => {
  const base = conditionBase(condition);
  const label = CONDITION_GROUPS.flatMap((group) => group.options).find(([value]) => value === base)?.[1] ?? base;
  return conditionNegated(condition) ? `!${label}` : label;
};
/** Whether a trig's outcome counts for PRE and NEI: a condition or a chance
 * below 100 %, as on Elektron machines. PRE and NEI trigs only read it. */
export const conditionEvaluated = (condition: Condition, probability: number) =>
  !["pre", "nei"].includes(conditionBase(condition)) && (condition !== "always" || probability < 1);
/** What PRE and NEI read: the last counted outcome of this track and of the
 * track before it, at or before the trig's tick. */
export type ConditionContext = { previous: boolean; neighbor: boolean };
/** A further note of a step (the step's own note is Note 1), as in the
 * NOTE EDIT menu of the Digitone II: its pitch as semitones from Note 1 (a
 * new Note 1 transposes the chord), and optionally its own velocity, length
 * (gate) and micro timing; without them it follows the trig. */
export type ChordNote = { offset: number; velocity?: number; gate?: number; micro?: number };
export type Step = {
  on: boolean;
  note: number;
  /** The step's further notes, at most MAX_STEP_NOTES - 1. */
  chord: ChordNote[];
  velocity: number;
  gate: number;
  span: number;
  probability: number;
  micro: number;
  /** Retrig (as on Elektron machines): the step's notes repeat at
   * `retrigRate` over the step's length (to the next note trig for MAX ∞). */
  retrig: boolean;
  /** Retrig rate as the denominator of a note value: 32 is 1/32, two
   * retrigs per 1/16 step (see RETRIG_RATES; migrated values may lie
   * between them). */
  retrigRate: number;
  /** Length of the retrig velocity curve in steps, RETRIG_INF: over the
   * whole retrig. */
  retrigLength: number;
  /** Velocity curve, −128 (fades out completely over retrigLength) to 127
   * (fades in from silence); 0 is flat. */
  retrigVelocity: number;
  /** Older projects only: an ∞ step's ratchets, this many within its
   * position, the last one holding until the next note trig (see stepHits).
   * An edit of the retrig or the length drops it. */
  retrigCount?: number;
  condition: Condition;
  locks: Partial<Numbers>;
  /** Lock trig: an enabled step that plays no note. At its grid point its
   * locks apply to the track and to the voices still sounding, until the
   * next step. */
  trigless: boolean;
  /** Trigless only: the locked values glide there over the step. */
  slide: boolean;
  noteSlide: boolean;
  accent: boolean;
  /** Length ∞ (MAX): the note holds until the next note trig of the pattern
   * starts, in playback order; the only trig of a pattern holds for a whole
   * pass. The step itself takes one position; gate does not apply. */
  endless: boolean;
};
/** The chord choices of older projects, as further notes. */
const LEGACY_CHORDS: Record<string, number[]> = { single: [], major: [4, 7], minor: [3, 7], fifth: [7], seventh: [3, 7, 10] };
/** At most this many notes on one step (Note 1 and 15 more), as many as a
 * Digitone II MIDI track sends per step; a sound plays up to its voices. */
export const MAX_STEP_NOTES = 16;
/** Retrig rates as on Elektron machines (note values 1/1 to 1/80; 1/32 is
 * two retrigs per 1/16 step, 1/12 and 1/24 triplets). */
export const RETRIG_RATES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80] as const;
/** What a stored rate may be: migrated ratchets reach 1/512 (8 on a ½ step at 1/32). */
export const RETRIG_RATE_RANGE = [1, 512] as const;
/** Lengths of the retrig velocity curve in steps (0.125–128), and INF. */
export const RETRIG_LENGTHS = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8,
  10, 12, 14, 16, 20, 24, 28, 32, 48, 64, 96, 128] as const;
/** Velocity curve over the whole retrig (stored as 0: JSON has no Infinity). */
export const RETRIG_INF = 0;
/** At most this many retrigs per step, all its notes together (a MAX ∞
 * chord at 1/80 would otherwise plan thousands of voices at once). */
export const MAX_RETRIGS = 256;
/** At most this many piano-roll notes in one pattern (editing, tools, import). */
export const MAX_PIANO_NOTES = 4096;
export const CHORD_MEMORY_SLOTS = 16;
export type StepNote = { note: number; velocity: number; gate: number; micro: number; root: boolean };
/** Every note a step plays, Note 1 first, then the further notes in their
 * order; each with the values it plays with. Notes beyond 0–127 and doubled
 * pitches are left out. */
export function stepNotes(s: Step): StepNote[] {
  const notes: StepNote[] = [{ note: s.note, velocity: s.velocity, gate: s.gate, micro: s.micro, root: true }], seen = new Set([s.note]);
  for (const c of s.chord) {
    const note = s.note + c.offset;
    if (note < 0 || note > 127 || seen.has(note)) continue;
    seen.add(note);
    notes.push({ note, velocity: c.velocity ?? s.velocity, gate: c.gate ?? s.gate, micro: c.micro ?? s.micro, root: false });
  }
  return notes;
}
/** Whether a step note is silent on a monophonic track: it starts together
 * with Note 1 (same Time). A mono track plays one note at a time, and of
 * notes starting together Note 1 sounds, whatever order the others were
 * added in; notes with a Time of their own play one after another. */
export const monoSilenced = (s: Step, n: StepNote) => !n.root && n.micro === s.micro;
/** The notes a step plays; `mono`: on a monophonic track, see monoSilenced(). */
export function playedStepNotes(s: Step, mono: boolean): StepNote[] {
  const notes = stepNotes(s);
  return mono ? notes.filter((n) => !monoSilenced(s, n)) : notes;
}
function sanitizeChord(value: unknown, limit: number): ChordNote[] {
  if (typeof value === "string") return (LEGACY_CHORDS[value] ?? []).map((offset) => ({ offset }));
  if (!Array.isArray(value)) return [];
  const seen = new Set([0]), chord: ChordNote[] = [];
  for (const item of value) {
    if (!isRecord(item) || chord.length >= MAX_STEP_NOTES - 1) continue;
    const offset = Math.round(num(item.offset, -127, 127, 0));
    if (seen.has(offset)) continue;
    seen.add(offset);
    const c: ChordNote = { offset };
    if (typeof item.velocity === "number" && Number.isFinite(item.velocity)) c.velocity = clamp(item.velocity, .01, 1);
    if (typeof item.gate === "number" && Number.isFinite(item.gate)) c.gate = clamp(item.gate, .05, 4);
    if (typeof item.micro === "number" && Number.isFinite(item.micro)) c.micro = clamp(item.micro, -limit, limit);
    chord.push(c);
  }
  return chord;
}
/** Chord memory of a pattern: up to 16 chords (MIDI notes, ascending). */
function sanitizeChordMemory(value: unknown): number[][] | undefined {
  if (!Array.isArray(value)) return undefined;
  return Array.from({ length: CHORD_MEMORY_SLOTS }, (_, i) => Array.isArray(value[i])
    ? [...new Set((value[i] as unknown[]).filter((n): n is number => typeof n === "number" && Number.isFinite(n)).map((n) => clamp(Math.round(n), 0, 127)))]
      .sort((a, b) => a - b).slice(0, MAX_STEP_NOTES)
    : []);
}
export const MAX_STEPS = 128;
/** Step microtiming as on Elektron machines: in 1/24 of a grid position
 * (shown as 24ths, see microLabel), up to 23/24 early or late, whatever the
 * step's length. Stored as a fraction of the step's length (span), so the
 * editors convert: ticks = micro × span × 24. MICRO_LIMIT: in positions. */
export const MICRO_TICKS = 24;
export const MICRO_LIMIT = 23 / MICRO_TICKS;
export const microTicks = (micro: number, span: number) => micro * span * MICRO_TICKS;
export const microFromTicks = (ticks: number, span: number) =>
  clamp(Math.round(ticks), -(MICRO_TICKS - 1), MICRO_TICKS - 1) / (MICRO_TICKS * span);
/** The stored limit for a step of `span`; older projects allowed ±45 % of
 * any step, which stays. */
export const microLimit = (span: number) => Math.max(0.45, MICRO_LIMIT / span);
/** "+14/24", "−3/24", "0": the offset in 24ths of a grid position, whatever
 * the pattern's resolution; values set off that grid (older projects) in
 * percent of a grid position. */
export function microLabel(micro: number, span = 1) {
  const ticks = microTicks(micro, span), n = Math.round(ticks);
  if (Math.abs(ticks - n) > 1e-6) return `${micro > 0 ? "+" : "−"}${Math.round(Math.abs(micro * span) * 100)} %`;
  if (!n) return "0";
  return `${n > 0 ? "+" : "−"}${Math.abs(n)}/${MICRO_TICKS}`;
}
export const SCALES = {
  major: { label: "Major", intervals: [0, 2, 4, 5, 7, 9, 11] },
  minor: { label: "Natural minor", intervals: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { label: "Dorian", intervals: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { label: "Phrygian", intervals: [0, 1, 3, 5, 7, 8, 10] },
  lydian: { label: "Lydian", intervals: [0, 2, 4, 6, 7, 9, 11] },
  mixolydian: { label: "Mixolydian", intervals: [0, 2, 4, 5, 7, 9, 10] },
  locrian: { label: "Locrian", intervals: [0, 1, 3, 5, 6, 8, 10] },
  harmonicMinor: { label: "Harmonic minor", intervals: [0, 2, 3, 5, 7, 8, 11] },
  melodicMinor: { label: "Melodic minor", intervals: [0, 2, 3, 5, 7, 9, 11] },
  majorPentatonic: { label: "Major pentatonic", intervals: [0, 2, 4, 7, 9] },
  minorPentatonic: { label: "Minor pentatonic", intervals: [0, 3, 5, 7, 10] },
  blues: { label: "Blues", intervals: [0, 3, 5, 6, 7, 10] },
  chromatic: { label: "Chromatic", intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};
export type ScaleConfig = { enabled: boolean; root: number; name: keyof typeof SCALES };
export type EditorMode = "step" | "piano";
export type PianoNote = {
  accent?: boolean;
  endless?: true;
  id: string;
  start: number;
  duration: number;
  note: number;
  velocity: number;
  probability: number;
  condition: Condition;
  micro: number;
  locks: Partial<Numbers>;
  // Converted chords and ratchets share one probability decision per cycle.
  group?: string;
};

export function pianoEndlessDuration(start: number, next: number, patternLength: number) {
  return clamp(Math.min(next, patternLength) - start, .01, 256);
}

/** Stored durations of ∞ notes describe their bars in the editor. */
export function refreshEndlessLengths(notes: PianoNote[], length: number): PianoNote[] {
  if (!notes.some((note) => note.endless)) return notes;
  const starts = [...new Set(notes.map((note) => note.start))].sort((a, b) => a - b);
  const durations = new Map(starts.map((start, i) => [start, pianoEndlessDuration(start, starts[i + 1] ?? Infinity, length)]));
  let changed = false;
  const updated = notes.map((note) => {
    const duration = durations.get(note.start)!;
    if (!note.endless || note.duration === duration) return note;
    changed = true;
    return { ...note, duration };
  });
  return changed ? updated : notes;
}

export type Pattern = {
  swingMode: "global" | "custom" | "off";
  swing: number;
  swingResolution: 8 | 16;
  length: number;
  division: number;
  direction: "forward" | "reverse" | "pingpong" | "random";
  steps: Step[];
  notes: PianoNote[];
  scale: ScaleConfig;
  pianoPlayback?: { start: number; end: number; loop: boolean };
  /** CHORD MEMORY: chords to play from the keyboard and to put on steps. */
  chordMemory?: number[][];
  /** The Euclidean sequencer of this track's pattern (see Euclid). */
  euclid?: Euclid;
  pianoBackup?: { notes: PianoNote[]; steps: Step[]; length: number; division: number; direction: Pattern["direction"]; swingMode?:Pattern["swingMode"];swing?:number;swingResolution?:8|16 };
};
export function pianoRange(pattern: Pattern) {
  const start = clamp(Math.round(pattern.pianoPlayback?.start ?? 0), 0, pattern.length - 1);
  return { start, end: clamp(Math.round(pattern.pianoPlayback?.end ?? pattern.length), start + 1, pattern.length), loop: pattern.pianoPlayback?.loop ?? true };
}
export type Track = {
  id: number;
  name: string;
  color: string;
  patch: Patch;
  mute: boolean;
  solo: boolean;
  mode: EditorMode;
  patterns: Pattern[];
  relations: TrackRelations;
  /** Name given by the user; empty shows the preset name (`name`). */
  label: string;
  /** The sound was never edited since the slot was created empty. */
  pristine: boolean;
  /** Mixer fader after the track's effects and sends, in dB: 0 leaves the
   * track as it is, FADER_MIN is silent. Part of the mix, not of the sound,
   * so presets and sound edits keep it. */
  fader: number;
};
export const TRACK_LABEL_MAX = 40;
export const FADER_MIN = -60, FADER_MAX = 12;
/** Gain of a fader position: silent at FADER_MIN. */
export const faderGain = (db: number) => db <= FADER_MIN ? 0 : 10 ** (db / 20);
/** The name a track shows: the user's name, else its preset name. */
export const trackTitle = (track: Pick<Track, "label" | "name">) => track.label || track.name;
/** Track relations: a trig of a track can also play other tracks (layer),
 * cut the sound of other tracks at once (choke) or lower their level for a
 * moment (duck, sidechain style). All work for step and piano roll tracks,
 * live notes included. */
export type RelationKind = "layer" | "choke" | "duck";
/** `on` bypasses the relation without losing its target tracks. */
export type TrackRelation = { on: boolean; tracks: number[] };
/** Ducking lowers its targets by `depth` (0–1 of their level, 1 is silence)
 * with an inverted attack–hold–release envelope: the level falls within
 * `attack`, stays down for `hold` and returns within `release` seconds. */
export type DuckRelation = TrackRelation & { depth: number; attack: number; hold: number; release: number };
export type TrackRelations = { layer: TrackRelation; choke: TrackRelation; duck: DuckRelation };
export const RELATION_KINDS: RelationKind[] = ["layer", "choke", "duck"];
export const DUCK_DEPTH = [0, 1, 0.6] as const;
export const DUCK_ATTACK = [0.001, 0.5, 0.005] as const;
export const DUCK_HOLD = [0, 2, 0.05] as const;
export const DUCK_RELEASE = [0.03, 2, 0.25] as const;
export const makeRelations = (): TrackRelations => ({
  layer: { on: true, tracks: [] },
  choke: { on: true, tracks: [] },
  duck: { on: true, tracks: [], depth: DUCK_DEPTH[2], attack: DUCK_ATTACK[2], hold: DUCK_HOLD[2], release: DUCK_RELEASE[2] },
});
/** Target tracks of `track`'s relation; `active` leaves out a bypassed one. */
export function relationTargets(tracks: Track[], track: number, kind: RelationKind, active = true): number[] {
  const relation = tracks[track]?.relations?.[kind];
  if (!relation || (active && !relation.on)) return [];
  return relation.tracks.filter((target) => target !== track && target >= 0 && target < tracks.length);
}
/** Tracks whose relation of `kind` targets `track`. */
export function relationSources(tracks: Track[], track: number, kind: RelationKind, active = true): number[] {
  return tracks.flatMap((_, source) => relationTargets(tracks, source, kind, active).includes(track) ? [source] : []);
}
/** The tracks a trig of `track` plays: the track itself, then the tracks it
 * layers and theirs in turn, each once. A muted track neither sounds nor
 * passes its trigs on. */
export function layeredTracks(tracks: Track[], track: number): number[] {
  const order = [track];
  if (tracks[track]?.mute) return order;
  for (let i = 0; i < order.length; i++)
    for (const target of relationTargets(tracks, order[i], "layer"))
      if (!order.includes(target) && !tracks[target].mute) order.push(target);
  return order;
}
/** Which tracks sound. Solo (or the piano roll preview of one track) includes
 * the tracks the soloed track layers, so a stack is heard as one sound. */
export function audibleTracks(tracks: Track[], preview: number | null = null): boolean[] {
  const focus = preview !== null ? [preview] : tracks.flatMap((track, i) => track.solo ? [i] : []);
  const group = focus.length ? new Set(focus.flatMap((i) => layeredTracks(tracks, i))) : null;
  return tracks.map((track, i) => !track.mute && (!group || group.has(i)));
}
export const HEAT_MODES = [
  "Clean boost",
  "Saturation",
  "Enhancement",
  "Mid drive",
  "Rough crunch",
  "Classic distortion",
  "Round fuzz",
  "High gain",
];
export type MasterFx = {
  enabled: boolean;
  driveEnabled: boolean;
  driveMode: number;
  drive: number;
  bias: number;
  tone: number;
  lowCut: number;
  mix: number;
  output: number;
  eqEnabled: boolean;
  eqBands: 2 | 3 | 8;
  eq2: number[];
  eq3: number[];
  eq8: number[];
  compressorEnabled: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
  makeup: number;
  /** Sidechain of the compressor, as SCS on Elektron machines: −1 (Off) is
   * the mix itself, else the index of the track whose bus (after its
   * effects and fader) drives the gain reduction. */
  sidechainSource: number;
  /** Filter on the sidechain before detection (SCF): below 0 a low-pass
   * down to 80 Hz, above 0 a high-pass up to 2 kHz, 0 flat. */
  sidechainFilter: number;
  /** Dry/wet of the compressor: 1 only compressed, below 1 parallel. */
  compressorMix: number;
  width: number;
  /** The mix's send effects (PLG-07): Send 1 and Send 2, fed by the
   * tracks' Send 1/2 knobs, in parallel; `send1To2` feeds Send 1's return
   * into Send 2 as well (0 = parallel only). */
  sends: [MasterSend, MasterSend];
  send1To2: number;
  /** Below the crossover both channels carry their sum. */
  monoBassEnabled: boolean;
  monoBassFrequency: number;
  /** Output limiter: its own switch, input gain (dB), true-peak ceiling
   * (dBTP) and release (s). Bypassing all Master FX leaves it as it is. */
  limiterEnabled: boolean;
  /** The fixed resonator slot after Mono-Bass (PLG-08): the plugin
   * `da-resonator` and its whole state (the plugin's preset format). Absent
   * until it is used, so older projects keep their form. */
  resonatorEnabled?: boolean;
  resonator?: { version: string; state?: unknown };
  limiterGain: number;
  limiterCeiling: number;
  limiterRelease: number;
};
/** One send effect of the mix: a built-in effect variant (any Track FX
 * variant) or an effect plugin released for sends. */
export type MasterSend = {
  enabled: boolean;
  /** The built-in variant (an FX_SLOT_MODES id); kept while a plugin plays. */
  mode: string;
  /** Every control of every variant by key; a variant's Mix is the return
   * level (the effect itself plays wet only). */
  settings: FxSettings;
  /** An effect plugin instead of the variant: id, version, the values of its
   * manifest parameters and its own state. */
  plugin?: { id: string; version: string; values: Record<string, number>; state?: unknown };
  /** Return level while a plugin plays. */
  pluginReturn: number;
};
/** Every built-in variant a send can play. */
export const SEND_MODES = Object.values(FX_SLOT_MODES).flat() as string[];
export const sendSlotOf = (mode: string) => (Object.keys(FX_SLOT_MODES) as FxSlot[]).find((slot) => (FX_SLOT_MODES[slot] as readonly string[]).includes(mode)) ?? "delayMode";
/** All controls of all variants at their defaults, Mix (the return) at 100 %. */
function sendSettings(): FxSettings {
  return Object.fromEntries(SEND_MODES.map((mode) => [mode, Object.fromEntries(FX_CONTROLS[mode].map((c) => [c.key, c.key === "mix" ? 1 : c.default]))]));
}
/** Master FX · Space before PLG-07: one delay and one reverb. */
type LegacySpace = {
  delayEnabled: boolean; delayMode: string; delay: number; delayTime: number; feedback: number;
  reverbEnabled: boolean; reverbMode: string; reverb: number; reverbSize: number; reverbLowCut: number; reverbHighCut: number; reverbWidth: number;
  spaceSettings: FxSettings;
};
const makeLegacySpace = (): LegacySpace => ({
  delayEnabled: false, delayMode: "pingpong",
  // Return levels: the tracks' sends set how much reaches the effects.
  delay: 1, delayTime: 0.375, feedback: 0.3,
  reverbEnabled: false, reverbMode: "hall", reverb: 1, reverbSize: 2.5, reverbLowCut: 20, reverbHighCut: 20000, reverbWidth: 1,
  spaceSettings: defaultFxSettings(),
});
/** Send 1 from the former delay, Send 2 from the former reverb: the same
 * variant and values, so older projects sound as before. */
function sendsFromLegacy(l: LegacySpace): [MasterSend, MasterSend] {
  const send = (enabled: boolean, mode: string, slot: "delayMode" | "reverbMode"): MasterSend => {
    const settings = sendSettings();
    for (const variant of FX_SLOT_MODES[slot])
      for (const c of FX_CONTROLS[variant])
        settings[variant][c.key] = c.param ? (l as unknown as Record<string, number>)[c.param] ?? settings[variant][c.key] : l.spaceSettings[variant]?.[c.key] ?? settings[variant][c.key];
    return { enabled, mode, settings, pluginReturn: 1 };
  };
  return [send(l.delayEnabled, l.delayMode, "delayMode"), send(l.reverbEnabled, l.reverbMode, "reverbMode")];
}
export const makeMasterFx = (): MasterFx => ({
  enabled: true,
  driveEnabled: false,
  driveMode: 1,
  drive: 0.2,
  bias: 0,
  tone: 12000,
  lowCut: 20,
  mix: 1,
  output: 0,
  eqEnabled: true,
  eqBands: 3,
  eq2: [0, 0],
  eq3: [0, 0, 0],
  eq8: Array(8).fill(0),
  compressorEnabled: false,
  threshold: -18,
  ratio: 3,
  attack: 0.015,
  release: 0.2,
  makeup: 0,
  sidechainSource: -1,
  sidechainFilter: 0,
  compressorMix: 1,
  width: 1,
  sends: sendsFromLegacy(makeLegacySpace()),
  send1To2: 0,
  monoBassEnabled: false,
  monoBassFrequency: 120,
  limiterEnabled: true,
  // The former limiter added about 3.4 dB of automatic makeup gain.
  limiterGain: 3,
  limiterCeiling: -1,
  limiterRelease: 0.12,
});
let sendBase: Patch | undefined;
/** A send of a loaded project: variant and values checked, a plugin by its
 * id (values only finite; its state as it is, the plugin checks it). */
function sanitizeSend(raw: unknown, fallback: MasterSend, snap: (c: FxControl, v: number) => number): MasterSend {
  if (!isRecord(raw)) return fallback;
  const settings = sendSettings();
  if (isRecord(raw.settings))
    for (const mode of SEND_MODES) {
      const values = raw.settings[mode];
      if (isRecord(values)) for (const c of FX_CONTROLS[mode]) settings[mode][c.key] = snap(c, num(values[c.key], c.min, c.max, settings[mode][c.key]));
    }
  const send: MasterSend = {
    enabled: raw.enabled === true,
    mode: SEND_MODES.includes(String(raw.mode)) ? String(raw.mode) : fallback.mode,
    settings,
    pluginReturn: num(raw.pluginReturn, 0, 1, 1),
  };
  const plugin = raw.plugin;
  if (isRecord(plugin) && typeof plugin.id === "string" && PLUGIN_ID.test(plugin.id)) {
    const values: Record<string, number> = {};
    if (isRecord(plugin.values)) for (const [key, v] of Object.entries(plugin.values).slice(0, 128)) if (PLUGIN_PARAMETER_KEY.test(key) && typeof v === "number" && Number.isFinite(v)) values[key] = v;
    const state = plugin.state, size = state === undefined ? 0 : JSON.stringify(state)?.length ?? Infinity;
    send.plugin = { id: plugin.id, version: typeof plugin.version === "string" ? plugin.version.slice(0, 40) : "", values, ...(state !== undefined && size < 4_000_000 ? { state } : {}) };
  }
  return send;
}
/** A send as a patch of the track effects: its variant's slot on (Master
 * FX on and the send on), the variant's controls and every variant of the
 * slot at Mix 100 % (the effect plays wet; the Mix is the return level).
 * The send's effect stage and the export's tail read it. */
export function sendPatch(m: MasterFx, index: 0 | 1): Patch {
  sendBase ??= makePatch();
  const send = m.sends[index], slot = sendSlotOf(send.mode), canonical: Record<string, number> = {};
  const fxSettings = { ...sendBase.fxSettings };
  for (const variant of FX_SLOT_MODES[slot]) {
    const values = { ...fxSettings[variant] };
    for (const c of FX_CONTROLS[variant]) {
      const v = c.key === "mix" ? 1 : send.settings[variant]?.[c.key] ?? c.default;
      if (!c.param) values[c.key] = v;
      else if (variant === send.mode || c.key === "mix") canonical[c.param] = v;
    }
    fxSettings[variant] = values;
  }
  return {
    ...sendBase, ...canonical,
    fxEnabled: { saturationMode: false, modulationMode: false, delayMode: false, reverbMode: false, [slot]: m.enabled && send.enabled },
    [slot]: send.mode, fxSettings, mods: [],
  } as Patch;
}
/** Whether a send's effect output counts at all: beat repeat passes its
 * input through while Repeat is off, which as a send would only add a dry
 * copy of the sends (into the sum or into Send 2), so it sounds only while
 * it repeats. */
export function sendWet(send: MasterSend) {
  return !send.plugin && send.mode === "repeat" && (send.settings.repeat?.gate ?? 0) < 0.5 ? 0 : 1;
}
/** The return level of a send: its variant's Mix, or the plugin's return. */
export function sendReturn(send: MasterSend) {
  if (send.plugin) return send.pluginReturn;
  return sendWet(send) * (send.settings[send.mode]?.mix ?? 1);
}
/** Common step lengths, in steps: the choices for turning piano notes into steps. */
export const STEP_SPANS = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8];
/** Every step length LENGTH offers, in steps, as LEN on Elektron machines
 * (at 1/16: .125 … 1/32, 8 values to 1/16, 16 each to 1/8, 1/4, 1/2 and 16
 * steps, then whole steps up to 128; ∞ comes after): sixteenths of a step up
 * to 2, eighths up to 4, quarters up to 8, halves up to 16, then whole steps. */
export const STEP_LENGTHS: readonly number[] = [
  ...Array.from({ length: 31 }, (_, i) => (i + 2) / 16),
  ...Array.from({ length: 16 }, (_, i) => 2 + (i + 1) / 8),
  ...Array.from({ length: 16 }, (_, i) => 4 + (i + 1) / 4),
  ...Array.from({ length: 16 }, (_, i) => 8 + (i + 1) / 2),
  ...Array.from({ length: MAX_STEPS - 16 }, (_, i) => 17 + i),
];
/** The table entry nearest to a length in steps. */
export const nearestStepLength = (span: number) =>
  STEP_LENGTHS.reduce((best, v) => (Math.abs(v - span) < Math.abs(best - span) ? v : best), STEP_LENGTHS[0]);
/** Step resolutions in steps per bar, as Elektron's SCALE relative to 1/16
 * = 1X: 1/2 is 1/8X, 1/4 1/4X, 1/8 1/2X, 1/16 1X, 1/32 2X. All fall on the
 * transport's 1/32 ticks. */
export const STEP_DIVISIONS = [2, 4, 8, 16, 32] as const;
export const isStepDivision = (value: unknown) => (STEP_DIVISIONS as readonly number[]).includes(Number(value));
/** A note value from how many fit in a bar: 4 is 1/4, 0.5 is 2/1 (two bars). */
export const noteValueLabel = (perBar: number) => perBar >= 1 ? `1/${perBar}` : `${1 / perBar}/1`;
export function stepLengthLabel(span: number, division: number) {
  // Note values where they are exact, up to a bar; else the steps as a
  // number, as on Elektron machines (.188, 1.06, 2.25, 8.5, 17).
  const base = division / span;
  if (span >= .25 && base >= 1 && Number.isInteger(Math.log2(base))) return noteValueLabel(base);
  return stepNumberLabel(span);
}
/** Steps as Elektron shows them: three digits, no leading zero (.188, 1.06, 17). */
export const stepNumberLabel = (span: number) => {
  const text = String(span >= 100 ? Math.round(span) : +span.toPrecision(3));
  return text.startsWith("0.") ? text.slice(1) : text;
};
/** A length in steps for people: 3,5 Steps. */
export const stepCountLabel = (span: number) => `${String(+span.toFixed(4)).replace(".", ",")} ${span === 1 ? "Step" : "Steps"}`;
export type PatternStep = { index: number; span: number; slots: number };
/** Lengths occupy fixed grid positions. Covered steps stay stored but do not trigger. */
export function patternTimeline(pattern: Pattern, includeOutside = false): PatternStep[] {
  const end = includeOutside ? pattern.steps.length : pattern.length;
  const result: PatternStep[] = [];
  for (let index = 0; index < end;) {
    const boundary = index < pattern.length ? Math.min(end, pattern.length) : end;
    const span = Math.min(pattern.steps[index].span, boundary - index);
    const slots = Math.min(Math.max(1, Math.ceil(span)), boundary - index);
    result.push({ index, span, slots });
    index += slots;
  }
  return result;
}
/** Euclidean sequencer, as SEQUENCER MENU (EUCLIDEAN MODE) of the Digitone
 * II: two pulse generators spread their pulses as evenly as possible over
 * the pattern's length (Bjorklund), each with its own rotation, combined by
 * a Boolean operator and rotated together. While it is on, the generated
 * trigs replace the track's steps, which stay stored and come back when it
 * is switched off. Generated trigs play `note`, `velocity` and `gate`; a
 * generated trig that is edited (locks, note, …) becomes a stored step
 * ("pressed") and stays a regular trig when the mode is switched off.
 * Resetting it puts back the stored step it replaced (`originals`). */
export type EuclidOp = "or" | "xor" | "and" | "sub";
export const EUCLID_OPS: [EuclidOp, string, string][] = [
  ["or", "OR", "Alle Trigs beider Generatoren"],
  ["xor", "XOR", "Trigs beider Generatoren, außer wo beide auf denselben Step fallen"],
  ["and", "AND", "Nur Steps, auf die beide Generatoren fallen"],
  ["sub", "SUB", "Trigs von Generator 1, außer wo Generator 2 auf denselben Step fällt"],
];
export type Euclid = {
  enabled: boolean;
  pulses1: number; pulses2: number;
  /** Rotation of generator 1, 2 and of the result, in steps; positive is later. */
  rotate1: number; rotate2: number; rotate: number;
  op: EuclidOp;
  note: number; velocity: number; gate: number;
  /** Positions of generated trigs that were edited: their stored step plays. */
  pressed: number[];
  /** The stored steps those edits replaced, taken at the first edit, by
   * position (only pressed ones): resetting the trig puts its step back.
   * Projects saved before have none; such a trig is only switched off. */
  originals: { index: number; step: Step }[];
};
export const makeEuclid = (): Euclid => ({
  enabled: false, pulses1: 4, pulses2: 0, rotate1: 0, rotate2: 0, rotate: 0, op: "or",
  note: 48, velocity: .8, gate: .65, pressed: [], originals: [],
});
/** `pulses` pulses as evenly as possible on `steps` steps, the first on step
 * 1 (Bjorklund): E(3, 8) is x..x..x., E(5, 8) x.xx.xx. */
export function euclidRhythm(pulses: number, steps: number): boolean[] {
  const n = Math.max(0, Math.round(steps)), k = clamp(Math.round(pulses), 0, n);
  if (!n) return [];
  if (k === 0 || k === n) return Array(n).fill(k === n);
  let a: number[][] = Array.from({ length: k }, () => [1]), b: number[][] = Array.from({ length: n - k }, () => [0]);
  while (b.length > 1) {
    const m = Math.min(a.length, b.length), rest = a.length > m ? a.slice(m) : b.slice(m);
    a = a.slice(0, m).map((group, i) => [...group, ...b[i]]);
    b = rest;
  }
  return [...a.flat(), ...b.flat()].map((x) => x === 1);
}
/** Moves every hit `by` steps later (negative: earlier), around the length. */
const rotateRhythm = (hits: boolean[], by: number) => {
  const n = hits.length, shift = n ? ((Math.round(by) % n) + n) % n : 0;
  return hits.map((_, i) => hits[(i - shift + n) % n]);
};
/** Which of the pattern's `length` positions hold a generated trig. */
export function euclidMask(e: Euclid, length: number): boolean[] {
  const one = rotateRhythm(euclidRhythm(e.pulses1, length), e.rotate1);
  const two = rotateRhythm(euclidRhythm(e.pulses2, length), e.rotate2);
  const combined = one.map((a, i) => {
    const b = two[i];
    return e.op === "or" ? a || b : e.op === "xor" ? a !== b : e.op === "and" ? a && b : a && !b;
  });
  return rotateRhythm(combined, e.rotate);
}
/** What a generated trig that was never edited plays. */
export const euclidTemplate = (e: Euclid): Step =>
  ({ ...makeStep(), on: true, note: e.note, velocity: e.velocity, gate: e.gate });
const played = new WeakMap<Pattern, Pattern>();
/** The pattern as a step track plays and shows it: with the Euclidean
 * sequencer on, one position per step, the generated trigs on and every
 * other step silent (its data stays stored). The same object while the
 * pattern is unchanged. */
export function playedPattern(pattern: Pattern): Pattern {
  const e = pattern.euclid;
  if (!e?.enabled) return pattern;
  const cached = played.get(pattern);
  if (cached) return cached;
  const mask = euclidMask(e, pattern.length), pressed = new Set(e.pressed), template = euclidTemplate(e);
  const steps = pattern.steps.map((s, i) => {
    if (i >= pattern.length) return s;
    if (!mask[i]) return s.on || s.span !== 1 ? { ...s, on: false, trigless: false, slide: false, noteSlide: false, accent: false, span: 1 } : s;
    return pressed.has(i) ? { ...s, on: true, trigless: false, slide: false, span: 1 } : template;
  });
  const result = { ...pattern, steps };
  played.set(pattern, result);
  return result;
}
/** Whether position `index` of the pattern takes edits: always without the
 * Euclidean sequencer, with it only a generated trig. */
export const stepEditable = (pattern: Pattern, index: number) =>
  !pattern.euclid?.enabled || (index < pattern.length && euclidMask(pattern.euclid, pattern.length)[index]);
/** Edits one step. With the Euclidean sequencer on, only a generated trig
 * takes edits: it becomes a stored ("pressed") trig, starting from what it
 * played, and the step stored there is kept in `originals`; `on: false`
 * returns it to the generator's values and puts that step back. */
export function editStep(pattern: Pattern, index: number, partial: Partial<Step>): Pattern {
  const e = pattern.euclid;
  if (!e?.enabled) return { ...pattern, steps: pattern.steps.map((s, k) => (k === index ? changedStep(s, partial) : s)) };
  if (!stepEditable(pattern, index)) return pattern;
  const pressed = e.pressed.includes(index);
  if (partial.on === false) {
    if (!pressed) return pattern;
    const original = e.originals.find((o) => o.index === index)?.step;
    return { ...pattern, euclid: { ...e, pressed: e.pressed.filter((i) => i !== index), originals: e.originals.filter((o) => o.index !== index) },
      steps: pattern.steps.map((s, k) => (k === index ? original ?? changedStep(s, { on: false }) : s)) };
  }
  const base = pressed ? pattern.steps[index] : euclidTemplate(e), stored = pattern.steps[index];
  const next: Step = { ...base, ...partial, on: true, trigless: false, slide: false, span: 1 };
  const originals = e.originals.filter((o) => o.index !== index);
  return { ...pattern, euclid: pressed ? e : { ...e, pressed: [...e.pressed, index].sort((a, b) => a - b),
      originals: stored ? [...originals, { index, step: stored }].sort((a, b) => a.index - b.index) : originals },
    steps: pattern.steps.map((s, k) => (k === index ? next : s)) };
}
/** A step after an edit. Removing a trig clears the step (note, locks,
 * length, chance, …), and switching on an empty step alone starts from a
 * new one: a new trig never inherits the values of a removed one. */
function changedStep(s: Step, partial: Partial<Step>): Step {
  if (partial.on === false && s.on) return { ...makeStep(), ...partial, noteSlide: false, accent: false };
  if (partial.on === true && !s.on && Object.keys(partial).length === 1) return { ...makeStep(), on: true };
  const next = { ...s, ...partial };
  if (!next.on || next.trigless) { next.noteSlide = false; next.accent = false; }
  // An older ∞ step keeps its count of ratchets (Step.retrigCount) only
  // until its retrig or length is edited.
  if (next.retrigCount !== undefined && (["retrig", "retrigRate", "endless", "span"] as const).some((key) => key in partial)) delete next.retrigCount;
  return next;
}
/** Switches the Euclidean sequencer on or off. Off with `convert` makes the
 * generated sequence the track's steps and removes the earlier trigs (FUNC
 * while switching off). On without settings yet takes note, velocity and
 * length from the first note trig. */
export function setEuclid(pattern: Pattern, on: boolean, convert = false): Pattern {
  const e = pattern.euclid;
  if (on) {
    const first = pattern.steps.slice(0, pattern.length).find((s) => s.on && !s.trigless);
    const base = e ?? { ...makeEuclid(), ...(first ? { note: first.note, velocity: first.velocity, gate: first.gate } : {}) };
    return { ...pattern, euclid: { ...base, enabled: true, pressed: [], originals: [] } };
  }
  if (!e?.enabled) return pattern;
  const steps = convert ? playedPattern(pattern).steps.map((s, i) => (i < pattern.length ? s : pattern.steps[i])) : pattern.steps;
  return { ...pattern, steps, euclid: { ...e, enabled: false, pressed: [], originals: [] } };
}
/** The pattern with all its stored steps replaced (generate, clear). An
 * edited Euclid trig keeps playing its slot; reset, it leaves the new step. */
export function replaceSteps(pattern: Pattern, steps: Step[]): Pattern {
  const e = pattern.euclid;
  return { ...pattern, steps, ...(e ? { euclid: { ...e, originals: e.pressed.map((index) => ({ index, step: steps[index] })) } } : {}) };
}
function sanitizeEuclid(value: unknown, migrateLocks: (locks: unknown) => unknown, division: number, length: number): Euclid | undefined {
  if (!isRecord(value)) return undefined;
  const base = makeEuclid(), int = (v: unknown, min: number, max: number, fallback: number) => Math.round(num(v, min, max, fallback));
  const pressed = Array.isArray(value.pressed)
    ? [...new Set(value.pressed.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < MAX_STEPS))].sort((a, b) => a - b) : [];
  // Stored steps of pressed positions, checked like the pattern's own steps;
  // the first one per position counts.
  const slots: unknown[] = [];
  if (Array.isArray(value.originals))
    for (const o of value.originals)
      if (isRecord(o) && pressed.includes(o.index as number) && isRecord(o.step) && slots[o.index as number] === undefined) slots[o.index as number] = o.step;
  const stored = sanitizeSteps(slots, migrateLocks, division, length);
  return {
    enabled: value.enabled === true,
    pulses1: int(value.pulses1, 0, MAX_STEPS, base.pulses1), pulses2: int(value.pulses2, 0, MAX_STEPS, base.pulses2),
    rotate1: int(value.rotate1, 1 - MAX_STEPS, MAX_STEPS - 1, 0), rotate2: int(value.rotate2, 1 - MAX_STEPS, MAX_STEPS - 1, 0),
    rotate: int(value.rotate, 1 - MAX_STEPS, MAX_STEPS - 1, 0),
    op: EUCLID_OPS.some(([op]) => op === value.op) ? value.op as EuclidOp : "or",
    note: int(value.note, 0, 127, base.note), velocity: num(value.velocity, .01, 1, base.velocity), gate: num(value.gate, .05, 4, base.gate),
    pressed,
    originals: pressed.filter((index) => slots[index] !== undefined).map((index) => ({ index, step: stored[index] })),
  };
}
export function stepAtPosition(pattern: Pattern, position: number): PatternStep {
  const timeline = patternTimeline(pattern, true);
  return timeline.find((s) => position >= s.index && position < s.index + s.slots) ?? timeline[0];
}
export function patternCycleLength(pattern: Pattern): number {
  return pattern.direction === "pingpong" ? Math.max(1, pattern.length * 2 - 2) : pattern.length;
}
/** Shared clock-grid traversal for realtime audio, MIDI and offline rendering. */
export function playbackStep(pattern: Pattern, position: number, random = Math.random) {
  const timeline = patternTimeline(pattern);
  const cycleLength = patternCycleLength(pattern);
  const phase = position % cycleLength;
  const cycle = Math.floor(position / cycleLength);
  if (pattern.direction === "random") {
    const entry = timeline[Math.floor(random() * timeline.length)];
    return {
      index: entry.index,
      span: Math.min(entry.span, cycleLength - phase),
      advance: Math.min(entry.slots, cycleLength - phase),
      cycle,
      trigger: true,
    };
  }
  const owner = (slot: number) => timeline.find((s) => slot >= s.index && slot < s.index + s.slots)!;
  const entry = owner(stepIndex(position, pattern.length, pattern.direction));
  const previous = position > 0
    ? owner(stepIndex(position - 1, pattern.length, pattern.direction))
    : undefined;
  return {
    index: entry.index,
    span: entry.span,
    advance: 1,
    cycle,
    trigger: previous?.index !== entry.index ||
      (phase === 0 && (pattern.direction !== "pingpong" || timeline.length === 1)),
  };
}
export function possibleNoteTrig(step: Step, cycle: number, fill: boolean) {
  if (!step.on || step.trigless || step.probability <= 0) return false;
  const base = conditionBase(step.condition);
  return base === "pre" || base === "nei" || shouldTrigger({ ...step, probability: 1 }, cycle, fill, () => 0);
}

/** How far an ∞ step at `position` can reach, in grid positions: until the
 * next note trig starts in playback order. Trigs that cannot play there are
 * skipped: chance 0, or a Fill, 1ST or A : B condition (with "is not") that
 * fails on that pass. A trig with a chance or a PRE / NEI condition may play
 * and counts as a destination. Infinity means none was found in eight passes.
 * Random order has no known next step: undefined. */
export function endlessLength(pattern: Pattern, position: number, fill = false): number | undefined {
  if (pattern.direction === "random") return undefined;
  const length = pattern.length, pingpong = pattern.direction === "pingpong";
  const cycleLength = patternCycleLength(pattern);
  const timeline = patternTimeline(pattern), owner = new Array<number>(length);
  for (const entry of timeline) owner.fill(entry.index, entry.index, entry.index + entry.slots);
  let previous = owner[stepIndex(position, length, pattern.direction)];
  for (let k = 1; k <= 8 * cycleLength; k++) {
    const at = position + k, index = owner[stepIndex(at, length, pattern.direction)];
    // The same trigger rule as playbackStep.
    const trigger = index !== previous || (at % cycleLength === 0 && (!pingpong || timeline.length === 1));
    previous = index;
    if (trigger && possibleNoteTrig(pattern.steps[index], Math.floor(at / cycleLength), fill)) return k;
  }
  return Infinity;
}
/** Version 3 separates sample audio. Version 4 adds A09–A16 and per-slot settings. */
export const PROJECT_VERSIONS: readonly unknown[] = [1, 2, 3, 4];
const LEGACY_PATTERN_COUNT = 8;
export type PatternSettings = {
  mode: "pattern" | "track";
  masterLength: number | "inf";
  changeLength: number | "off" | "longest";
};
const DEFAULT_PATTERN_SETTINGS: PatternSettings = { mode: "pattern", masterLength: 16, changeLength: "off" };
const LEGACY_PATTERN_SETTINGS: PatternSettings = { mode: "track", masterLength: "inf", changeLength: "longest" };

export type TempSave = Readonly<{
  tracks: readonly Readonly<Pick<Track, "patch" | "mode" | "relations"> & { pattern: Pattern }>[];
  settings: PatternSettings;
  swing: number;
  swingResolution: 8 | 16;
  masterFx: MasterFx;
}>;

export type Project = {
  version: 4;
  name: string;
  tempo: number;
  swing: number;
  master: number;
  swingResolution: 8 | 16;
  masterFx: MasterFx;
  activePattern: number;
  patternSettings: PatternSettings[];
  /** A separate, immutable copy of the pattern and kit in each saved slot. */
  tempSaves?: readonly (TempSave | null)[];
  /** Pattern chain: pattern indices played one after another, repeating, while
   * `chainEnabled` is on. */
  chain: number[];
  chainEnabled: boolean;
  tracks: Track[];
  /** The own samples loaded into this project's engine menus. */
  samples: ProjectSample[];
  /** The own wavetables offered in the Wavetable engine's menu. */
  wavetables: ProjectWavetable[];
  /** Scenes, macros and punch settings of the Performance view; missing until
   * one of them is changed (see setupOf). */
  performance?: PerformanceSetup;
};
/** Most entries a pattern chain holds. */
export const CHAIN_MAX = 64;
/** The engine menu's groups, in menu order; each engine names its group. */
export const ENGINE_CATEGORY_ORDER = ["Basic", "MI", "Custom", "Syntakt", "DN II"] as const;
export type EngineCategory = (typeof ENGINE_CATEGORY_ORDER)[number];
export const ENGINE_CATEGORY: Record<Engine, EngineCategory> = {
  subtractive: "Basic", wavetable: "Basic", fm: "Basic", additive: "Basic", ring: "Basic", granular: "Basic", sampler: "Basic", physical: "Basic",
  plaits: "MI", braids: "MI", rings: "MI",
  techKick: "Custom", riser: "Custom", keys: "Custom", acoustic: "Custom", voice: "Custom",
  kicks: "Syntakt", snare: "Syntakt", hats: "Syntakt", tonal: "Syntakt", utility: "Syntakt",
  dnSwarmer: "DN II", dnWavetone: "DN II", dnDrum: "DN II", dnTone: "DN II",
};
export const ENGINES: {
  id: Engine;
  label: string;
  short: string;
  description: string;
}[] = [
  {
    id: "subtractive",
    label: "Subtractive",
    short: "ANALOG",
    description:
      "Zwei Oszillatoren, Sub und Noise. Der klassische Weg zu warmen Bässen und lebendigen Leads.",
  },
  {
    id: "wavetable",
    label: "Wavetable",
    short: "TABLE",
    description:
      "32 Wavetables aus acht Familien mit Morphing, Phase-Warp und Formanten, dazu eigene: aus dem Klang eines Tracks erzeugt oder als WAV geladen.",
  },
  {
    id: "fm",
    label: "FM",
    short: "FM",
    description:
      "Drei FM-Operatoren mit sechs Algorithmen, eigenen ADSRs, Fixed Hz und Feedback.",
  },
  {
    id: "additive",
    label: "Additive",
    short: "ADDITIVE",
    description: "Bis zu 32 einzeln gewichtete harmonische Teiltöne.",
  },
  {
    id: "ring",
    label: "Ring / AM",
    short: "RING / AM",
    description: "Amplitude- und Ringmodulation für inharmonische Texturen.",
  },
  {
    id: "granular",
    label: "Granular",
    short: "GRAIN",
    description:
      "Überlappende Sample-Grains mit einstellbarer Position, Dichte und Streuung.",
  },
  {
    id: "sampler",
    label: "Sampler",
    short: "SAMPLE",
    description:
      "Chromatisches Sampling mit Start- und Endpunkt, Root Note und Loop.",
  },
  {
    id: "physical",
    label: "Physical",
    short: "PHYSICAL",
    description:
      "Karplus-Strong-Saitenmodell mit einstellbarer Dämpfung und Anregung.",
  },
  { id: "plaits", label: "Plaits", short: "PLAITS", description: "Makro-Oszillator: Wave Terrain, Sprachsynthese, Modal-Resonator, Granular-Formant, Partikelrauschen, Granular-Wolke und Wavetable." },
  { id: "braids", label: "Braids", short: "BRAIDS", description: "Makro-Oszillator: Rohrblatt- und Flötenmodell, Circuit-Bending (TOY), QPSK-Datenklang und vier Wavetable-Machines." },
  { id: "rings", label: "Rings", short: "RINGS", description: "Resonator mit internem Exciter: Modal-Resonator, inharmonische und mitschwingende Saiten, Karplusverb." },
  { id: "techKick", label: "Tech Kick", short: "TECH KICK", description: "Kick aus vier Layern – Kick, Material, Sample und Noise – mit gemeinsamer Verzerrung und phasenstabilem Sub." },
  { id: "riser", label: "Siren & Riser", short: "RISER FX", description: "Riser, Fall, Sirenen und Alarme: ein gemeinsamer Verlauf in Takten steuert Tonhöhe, Lautstärke, Filter und Breite – mit Unison-Stack, Noise, Pulsieren und Verzerrung." },
  { id: "keys", label: "Keys", short: "KEYS", description: "Der aufgenommene Salamander-Konzertflügel und modellierte Tasteninstrumente: Tine-, Reed-E-Piano und Clavinet, Tonewheel-, Transistor-, Pfeifen- und Harmonium-Orgel, Cembalo, Celesta und Spieluhr sowie ein Klavier aus Saiten, Hämmern und Resonanzboden – mit Rotary-Speaker und Tremolo." },
  { id: "acoustic", label: "Acoustic Instruments", short: "ACOUSTIC", description: "Physikalisch modellierte Streicher und Bläser – Bogen, Rohrblatt, Luftstrahl und Lippen – dazu gestrichenes Metall und Glas sowie präparierte Saiten, mit Korpus, Vibrato und Ensemble." },
  { id: "voice", label: "DA_VOICE", short: "DA_VOICE", description: "Sprache als Instrument: Text mit Stimmen rendern, als Ansage spielen, Phrasen, Wörter und Silben als Slices auf die Tasten legen." },
  {
    id: "kicks",
    label: "LKTRN Kicks",
    short: "KICKS",
    description: "Acht Kick-Machines mit eigenem Pitch-Verlauf, Transienten und Overdrive.",
  },
  {
    id: "snare",
    label: "LKTRN Snare",
    short: "SNARE",
    description: "Zehn Machines für Snares, Rimshots und Clap mit FM, Resonanzmodellen und Rauschen.",
  },
  {
    id: "hats",
    label: "LKTRN Hats",
    short: "HATS",
    description: "Dreizehn Machines für Hi-Hats, Cymbals, Ride, Cowbells und metallische Percussion.",
  },
  { id: "tonal", label: "LKTRN Tonal", short: "TONAL", description: "Acht tonale Syntakt-Machines für FM, VCOs, Chiptune, Akkorde und Materialmodelle." },
  { id: "utility", label: "LKTRN Utility", short: "UTILITY", description: "Zwei Sample-Slots, ein Noise-Generator und ein Impulsgenerator." },
  { id: "dnSwarmer", label: "DN II Swarmer", short: "SWARM", description: "Hauptoszillator und sechs paarweise animierte Swarm-Stimmen." },
  { id: "dnWavetone", label: "DN II Wavetone", short: "WAVETONE", description: "Zwei morphbare Oszillatoren mit Phase Distortion und Machine-Noise." },
  { id: "dnDrum", label: "DN II FM Drum", short: "FM DRUM", description: "Drei FM-Operatoren mit separatem Body-, Noise- und Transientenpfad." },
  { id: "dnTone", label: "DN II FM Tone", short: "FM TONE", description: "Vier FM-Operatoren, acht Algorithmen und ein X/Y-Crossfade." },
];
export const NOTES = [
  "C",
  "C♯",
  "D",
  "D♯",
  "E",
  "F",
  "F♯",
  "G",
  "G♯",
  "A",
  "A♯",
  "B",
];
export const noteName = (note: number) =>
  `${NOTES[((Math.round(note) % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
export const midiHz = (note: number) => 440 * 2 ** ((note - 69) / 12);
export const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));
export const clone = <T>(value: T): T => structuredClone(value);

/** Lengthening a step pattern repeats its steps (trigs, notes, conditions,
 * locks) into the new ones: 1, 5, 9, 13 of 16 steps become also 17, 21, 25,
 * 29 at 32. If a trig is still stored there from an earlier, longer length,
 * those steps come back unchanged instead. */
function lengthenSteps(steps: Step[], from: number, to: number, before = steps): Step[] {
  // `before`: the steps behind `from` as they were when the length still was
  // `from`; a change in several moves (arrow keys) ends like a single one.
  if (from < 1 || before.slice(from, to).some((s) => s.on)) return steps.map((s, i) => (i < from ? s : before[i]));
  // A step reaching over the old end was cut there; it stays cut, or it
  // would cover the first repeat (only to a length a step can have).
  const source = steps.slice(0, from).map((s, i) => (s.span > from - i && STEP_LENGTHS.includes(from - i) ? { ...s, span: from - i } : s));
  return steps.map((_, i) => (i < from ? source[i] : i < to ? clone(source[i % from]) : before[i]));
}

export type PatternLengthEdit = Pick<Pattern, "length" | "steps">;
export function resizePattern(pattern: Pattern, mode: Track["mode"], length: number, before: PatternLengthEdit = pattern): Pattern {
  if (length === pattern.length) return pattern;
  // Euclidean trigs are regenerated for the new length. Piano notes and
  // their playback range keep their stored positions.
  if (mode !== "step" || pattern.euclid?.enabled) return { ...pattern, length, notes: refreshEndlessLengths(pattern.notes, length) };
  return { ...pattern, length, steps: lengthenSteps(pattern.steps, before.length, length, before.steps) };
}
export const makeStep = (): Step => ({
  on: false,
  note: 48,
  chord: [],
  velocity: 0.8,
  gate: 0.65,
  span: 1,
  probability: 1,
  micro: 0,
  retrig: false,
  retrigRate: 32,
  retrigLength: 1,
  retrigVelocity: 0,
  condition: "always",
  locks: {},
  trigless: false,
  slide: false,
  noteSlide: false,
  accent: false,
  endless: false,
});
export const makePattern = (): Pattern => ({
  swingMode: "global", swing: 0.12, swingResolution: 16,
  length: 16,
  division: 16,
  direction: "forward",
  steps: Array.from({ length: MAX_STEPS }, makeStep),
  notes: [],
  scale: { enabled: false, root: 0, name: "minor" },
});
export function makePatch(overrides: Partial<Patch> = {}): Patch {
  const numbers = Object.fromEntries(
    Object.entries(BASE_PARAMS).map(([key, range]) => [key, range[2]]),
  ) as Record<BaseParam,number>;
  const patch: Patch = {
    ...numbers,
    name: "Velvet circuit",
    engine: "subtractive",
    engineVersion: 2,
    modVersion: 2, fxVersion: 2, lfoVersion: 2, twinshotVersion: TWINSHOT_VERSION, miVersion: MI_VERSION,
    wave: "sawtooth",
    wave2: "triangle",
    filterType: "lowpass",
    filterVersion: 2,
    legacyPeakModulation: false,
    multimodeType: "lp4",
    combPolarity: "positive",
    voiceMode: "poly",
    glide: overrides.voiceMode === "mono" ? MONO_GLIDE_DEFAULT : 0,
    glideMode: overrides.voiceMode === "mono" ? "legato" : "always",
    legato: true,
    fxOrder: ["saturationMode", "modulationMode", "delayMode", "reverbMode"],
    fxEnabled: {
      saturationMode: false,
      modulationMode: false,
      delayMode: false,
      reverbMode: false,
    },
    fxSettings: defaultFxSettings(),
    sampleId: "sample-13-0",
    grainSampleId: "grain-2-0",
    fmAlgorithm: "serial",
    fmVersion: 2,
    excitation: "noise",
    saturationMode: "soft",
    modulationMode: "chorus",
    delayMode: "digital",
    reverbMode: "hall",
    lfos: [
      {
        shape: "sine",
        mode: "free",
        rate: 0.6,
        sync: false,
        division: 4,
        depth: 0.35,
      },
      {
        shape: "triangle",
        mode: "trig",
        rate: 2,
        sync: true,
        division: 2,
        depth: 0.25,
      },
      {
        shape: "sine",
        mode: "free",
        rate: 0.15,
        sync: false,
        division: 8,
        depth: 0.3,
      },
    ],
    mods: [{ source: "lfo1", target: "cutoff", amount: 0.2 }],
    sample: null,
    sampleName: "Built-in texture",
    sampleLoop: true,
    twinSample1: null,
    twinSample2: null,
    twinSampleName1: "",
    twinSampleName2: "",
    techSample: null,
    techSampleName: "",
    techSampleSeconds: 0,
    wtTable: null,
    wtTableName: "",
    voiceBank: null,
    strip: makeStrip(),
    ...overrides,
  };
  if (overrides.fmVersion !== 2 && !FM_KEYS.some((key) => key in overrides) && LEGACY_FM_KEYS.some((key) => key in overrides)) migrateFmPatch(patch);
  if (overrides.filterPeakGain === undefined && patch.filterType === "multimode" && patch.multimodeType === "peak") patch.filterPeakGain = patch.resonance;
  if (overrides.pulseWidth2 === undefined && overrides.pulseWidth !== undefined) patch.pulseWidth2 = overrides.pulseWidth;
  return normalizeModulationPatch(Object.assign(patch, sampleSliceSelection(patch.sampleSlices, patch.sampleSlice)));
}
// A recipe may still choose the continuous bow (bowMode 1) explicitly.
const makeLegacyPatch = (recipe: Partial<Patch> = {}) => makePatch({ ...recipe, engineVersion: 1, modVersion: 1, fxVersion: 1, ringBiasMode: 0, bowMode: recipe.bowMode ?? 0 });
const PROGRAMMED_PRESETS: Patch[] = [
  makeLegacyPatch(),
  makeLegacyPatch({
    name: "Deep architecture",
    cutoff: 600,
    resonance: 4,
    sub: 0.45,
    filterAmount: 3.5,
    sustain: 0.25,
    decay: 0.2,
    release: 0.15,
    chorus: 0,
    reverb: 0.08,
  }),
  makeLegacyPatch({
    name: "Soft focus",
    engine: "wavetable",
    shape: 0.64,
    attack: 0.6,
    decay: 1.2,
    sustain: 0.8,
    release: 2.1,
    cutoff: 4200,
    filterAmount: 1,
    chorus: 0.5,
    reverb: 0.5,
    level: 0.45,
  }),
  makeLegacyPatch({
    name: "Glass mathematics",
    engine: "fm",
    wave: "sine",
    wave2: "sine",
    fmRatio: 3.5,
    fmIndex: 5.8,
    attack: 0.003,
    decay: 1.1,
    sustain: 0.05,
    release: 1.5,
    cutoff: 10000,
    delay: 0.28,
    reverb: 0.35,
  }),
  makeLegacyPatch({
    name: "Harmonic garden",
    engine: "additive",
    harmonics: 16,
    brightness: 0.7,
    attack: 0.15,
    release: 1.2,
    cutoff: 7500,
    chorus: 0.35,
    reverb: 0.35,
  }),
  makeLegacyPatch({
    name: "Satellite radio",
    engine: "ring",
    fmRatio: 1.41,
    fmIndex: 7,
    shape: 0.7,
    cutoff: 6200,
    filterAmount: 0.6,
    delay: 0.25,
    reverb: 0.3,
  }),
  makeLegacyPatch({
    name: "Slow particles",
    engine: "granular",
    grainSize: 0.18,
    grainDensity: 20,
    spread: 0.5,
    attack: 0.3,
    sustain: 0.8,
    release: 1.6,
    cutoff: 8500,
    reverb: 0.5,
  }),
  makeLegacyPatch({
    name: "Tape fragments",
    engine: "sampler",
    sampleRoot: 60,
    attack: 0.005,
    cutoff: 7000,
    filterAmount: 0.5,
    chorus: 0.25,
    reverb: 0.2,
  }),
  makeLegacyPatch({
    name: "Copper strings",
    engine: "physical",
    damping: 0.994,
    brightness: 0.75,
    attack: 0.002,
    sustain: 0.2,
    decay: 0.9,
    release: 1,
    cutoff: 9000,
    filterAmount: 0,
    reverb: 0.3,
  }),
  makeLegacyPatch({
    name: "Voltage kick",
    wave: "sine",
    wave2: "sine",
    cutoff: 1400,
    filterAmount: 0,
    sub: 0,
    mix: 0,
    noise: 0.02,
    attack: 0.002,
    decay: 0.14,
    sustain: 0,
    release: 0.08,
    delay: 0,
    reverb: 0.03,
    chorus: 0,
    level: 0.85,
    mods: [{ source: "filterEnv", target: "pitch", amount: 0.5 }],
    filterDecay: 0.045,
    filterSustain: 0,
  }),
  makeLegacyPatch({
    name: "Air / closed hat",
    wave: "sine",
    mix: 0,
    noise: 1,
    filterType: "highpass",
    cutoff: 6500,
    filterAmount: 0,
    sub: 0,
    attack: 0.002,
    decay: 0.035,
    sustain: 0,
    release: 0.02,
    chorus: 0,
    delay: 0.07,
    reverb: 0.08,
    level: 0.25,
  }),
  makeLegacyPatch({
    name: "Acid afterhours",
    wave: "sawtooth",
    cutoff: 500,
    resonance: 12,
    filterAmount: 4.8,
    filterDecay: 0.19,
    filterSustain: 0,
    drive: 0.45,
    distortion: 0.25,
    sub: 0.2,
    attack: 0.002,
    decay: 0.15,
    sustain: 0.15,
    release: 0.08,
    delay: 0.25,
    reverb: 0.1,
    chorus: 0,
  }),
  ...makeSoundBank(makeLegacyPatch),
  // Additional expansion sounds leave every existing preset and index intact.
  makePatch({ name: "Sync / copper teeth", engine: "subtractive", wave: "sawtooth", wave2: "square", syncAmount: .43, pulseWidth: .36, pulseWidth2: .64, mix: .8, subWave: 1, subOctave: -2, noiseColor: -.3, cutoff: 3400, filterAmount: 2, mods: [] }),
  makePatch({ name: "Prismatic folds", engine: "wavetable", wavetable: 8, wtWarpMode: 1, wtWarp: .4, wtSpread: .6, wtMorphSkew: -.25, wtBlur: .2, wtRandomPhase: 1, unison: 3, unisonDetune: 8, attack: .3, release: 1.8, cutoff: 7400, mods: [] }),
  makePatch({ name: "Eight-band glass", engine: "additive", harmonics: 32, addBand2: .5, addBand4: .35, addBand6: .65, addBand8: .3, addSpectralDecay: 1.2, addPartialDetune: 3, addPartialDrift: 2, addBlur: .25, addRandomPhase: 1, decay: 1.4, sustain: .2, release: 1.4, cutoff: 13000, mods: [] }),
  makePatch({ name: "Biased orbit", engine: "ring", wave: "sine", wave2: "sine", fmRatio: 1.5, ringBias: .18, ringPitchDepth: 12, ringPitchDecay: .3, ringEnvEnabled: 1, ringEnvDecay: .7, ringEnvSustain: .4, ringSidebandTilt: -.25, cutoff: 11000, decay: .9, sustain: .25, release: .7, mods: [] }),
  makePatch({ name: "Clocked aurora", engine: "granular", grainSampleId: "grain-2-0", grainWindowShape: 1, grainAttack: .04, grainRelease: .08, grainSync: 1, grainSyncDivision: 1, grainQuantize: 4, grainPitch: 12, grainSize: .2, grainStereoMotion: .65, grainMotionRate: .12, grainDrift: .25, attack: .3, release: 1.8, cutoff: 9000, mods: [] }),
  makePatch({ name: "Stretched tape slice", engine: "sampler", sampleId: "sample-13-0", sampleRoot: 60, samplePlayback: 3, sampleLoop: true, sampleLoopCrossfade: .04, sampleStretchMode: 1, sampleStretch: 1.7, samplePingPong: 1, sampleSlices: 4, sampleSlice: 1, attack: .04, release: .6, cutoff: 9000, mods: [] }),
  makePatch({ name: "Coupled bow chamber", engine: "physical", excitation: "bow", bowPressure: .55, bowSpeed: .35, stringCoupling: .35, stringStiffness: .16, pickupPosition: .28, bodyFrequency: 360, bodyQ: 2.8, pickHardness: .35, damping: .998, attack: .1, sustain: .8, release: 1.1, cutoff: 7200, mods: [] }),
  ...makeKickSoundBank(makePatch),
  ...makeSnareSoundBank(makePatch),
  ...makeHatSoundBank(makePatch),
  ...makeElektronSoundBank(makePatch),
  ...makeTechKickSoundBank(makePatch),
  ...makeRiserSoundBank(makePatch),
  ...makeAcousticSoundBank(makePatch),
  ...makeKeysSoundBank(makePatch),
  ...makeMiSoundBank(makePatch),
];
const INIT_PRESET = makePatch({
  name: "Init preset",
  engine: "subtractive",
  engineVersion: 1,
  wave: "sawtooth",
  mix: 0,
  detune: 0,
  sub: 0,
  noise: 0,
  cutoff: BASE_PARAMS.cutoff[1],
  resonance: 0,
  filterAmount: 0,
  drive: 0,
  sustain: 1,
  release: 0.12,
  chorus: 0,
  delay: 0,
  reverb: 0,
  mods: [],
});
export const PRESETS: Patch[] = [INIT_PRESET, ...PROGRAMMED_PRESETS];
/** JSON with sorted keys: patches compare by content, not key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => isRecord(v) && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v);
}
let initSignatures: Set<string> | undefined;
const initPatches = new WeakMap<Patch, boolean>();
/** The unchanged init sound, as created or after a save and reload. */
export function isInitPatch(patch: Patch): boolean {
  let known = initPatches.get(patch);
  if (known === undefined) {
    initSignatures ??= new Set([canonical(INIT_PRESET), canonical(sanitizePatch(clone(INIT_PRESET)))]);
    known = initSignatures.has(canonical(patch));
    initPatches.set(patch, known);
  }
  return known;
}
export const patternHasContent = (pattern: Pattern) =>
  !!pattern.euclid?.enabled || pattern.steps.some((step) => step.on) || pattern.notes.length > 0 ||
  !!pattern.pianoBackup && (pattern.pianoBackup.steps.some((step) => step.on) || pattern.pianoBackup.notes.length > 0);
/** A track slot nobody has used yet: no name, no trigs or notes in any
 * pattern, the init sound (never edited, or loaded again unchanged) and no
 * track relation, as source or as target. */
export function isFreeTrack(tracks: Track[], index: number): boolean {
  const track = tracks[index];
  return !!track && !track.label && track.name === INIT_PRESET.name && (track.pristine || isInitPatch(track.patch)) &&
    !track.patterns.some(patternHasContent) &&
    !RELATION_KINDS.some((kind) => relationTargets(tracks, index, kind, false).length ||
      relationSources(tracks, index, kind, false).length);
}

export function makeProject(template: "demo" | "presets" | "empty" = "demo"): Project {
  const patches = [
    PROGRAMMED_PRESETS[0],
    PROGRAMMED_PRESETS[9],
    PROGRAMMED_PRESETS[10],
    PROGRAMMED_PRESETS[3],
    PROGRAMMED_PRESETS[1],
    PROGRAMMED_PRESETS[2],
    PROGRAMMED_PRESETS[4],
    PROGRAMMED_PRESETS[5],
    PROGRAMMED_PRESETS[6],
    PROGRAMMED_PRESETS[7],
    PROGRAMMED_PRESETS[8],
    PROGRAMMED_PRESETS[11],
  ];
  const tracks = patches.map(
    (patch, i): Track => {
      const preset = template === "empty" ? INIT_PRESET : patch;
      return {
        id: i,
        name: preset.name,
        color: [
          "#e5ac86",
          "#aabf9b",
          "#b0a3cf",
          "#8cb8bd",
          "#d4c18a",
          "#d58d9a",
          "#89afd9",
          "#b9c782",
          "#bb9fd5",
          "#83c4b0",
          "#d6a26f",
          "#99a1e0",
        ][i],
        patch: clone(preset),
        mute: false,
        solo: false,
        mode: "step",
        patterns: Array.from({ length: PATTERN_COUNT }, makePattern),
        relations: makeRelations(),
        label: "",
        pristine: template === "empty",
        fader: 0,
      };
    },
  );
  if (template === "demo") {
    [
      [0, 3, 6, 8, 10, 14],
      [0, 4, 8, 12],
      [2, 6, 10, 14],
      [0, 7, 12],
    ].forEach((steps, t) =>
      steps.forEach((s, i) => {
        tracks[t].patterns[0].steps[s] = {
          ...makeStep(),
          on: true,
          note:
            t === 0
              ? [48, 55, 58, 60, 55, 51][i]
              : t === 1
                ? 36
                : t === 2
                  ? 72
                  : [72, 79, 75][i],
          velocity: t === 2 ? 0.55 : 0.8,
          gate: t === 3 ? 1.5 : 0.6,
        };
      }),
    );
  }
  return {
    version: 4,
    name: template === "demo" ? "Midnight circuit" : "Untitled idea",
    tempo: 118,
    swing: 0.12,
    swingResolution: 16,
    master: 0.7,
    masterFx: makeMasterFx(),
    activePattern: 0,
    patternSettings: Array.from({ length: PATTERN_COUNT }, () => ({ ...DEFAULT_PATTERN_SETTINGS })),
    chain: [],
    chainEnabled: false,
    tracks,
    samples: [],
    wavetables: [],
  };
}
export function shouldTrigger(
  step: Step,
  cycle: number,
  fill: boolean,
  random = Math.random,
  context?: ConditionContext,
): boolean {
  if (!step.on || random() >= step.probability) return false;
  const base = conditionBase(step.condition);
  return conditionNegated(step.condition) !== conditionPasses(base, cycle, fill, context);
}
function conditionPasses(base: BaseCondition, cycle: number, fill: boolean, context?: ConditionContext) {
  switch (base) {
    case "always": return true;
    case "fill": return fill;
    case "1st": return cycle === 0;
    case "pre": return context?.previous ?? false;
    case "nei": return context?.neighbor ?? false;
  }
  const [a, b] = base.split(":").map(Number);
  return cycle % b === a - 1;
}
export function stepIndex(
  index: number,
  length: number,
  direction: Pattern["direction"],
  random = Math.random,
): number {
  if (direction === "random") return Math.floor(random() * length);
  if (direction === "reverse") return length - 1 - (index % length);
  if (direction === "pingpong") {
    const x = index % Math.max(1, length * 2 - 2);
    return x < length ? x : length * 2 - 2 - x;
  }
  return index % length;
}
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? clamp(v, min, max) : fallback;
const waves: Wave[] = ["sine", "sawtooth", "triangle", "square"];
export function sanitizePatch(value: unknown): Patch {
  if (!isRecord(value)) throw new Error("Ungültiges Preset.");
  value = migrateMiPatch(migrateTwinshotPatch(migrateLfoPatch(migrateSendKeys(value))));
  if (!isRecord(value)) throw new Error("Ungültiges Preset.");
  const p = makePatch();
  for (const key of Object.keys(BASE_PARAMS) as BaseParam[])
    p[key] = num(value[key], PARAMS[key][0], PARAMS[key][1], p[key]);
  p.modVersion = value.modVersion === 2 ? 2 : 1;
  p.fxVersion = value.fxVersion === 2 ? 2 : 1;
  p.engineVersion = value.engineVersion === 2 ? 2 : 1;
  if (value.pulseWidth2 === undefined) p.pulseWidth2 = p.pulseWidth;
  if (value.ringBiasMode === undefined) p.ringBiasMode = 0;
  if (value.bowMode === undefined) p.bowMode = 0;
  p.filterVersion = value.filterVersion === 1 ? 1 : value.filterVersion === 2 || FILTER_KEYS.some((key) => key in value) ? 2 : 1;
  p.legacyPeakModulation = value.legacyPeakModulation === true;
  p.name =
    typeof value.name === "string" ? value.name.slice(0, 80) : "Imported patch";
  if (ENGINES.some((e) => e.id === value.engine))
    p.engine = value.engine as Engine;
  if (["mono", "para", "poly"].includes(String(value.voiceMode)))
    p.voiceMode = value.voiceMode as Patch["voiceMode"];
  if (value.glideMode === "legato" || value.glideMode === "always") p.glideMode = value.glideMode;
  else {
    p.glideMode = p.voiceMode === "mono" ? "legato" : "always";
    p.glide = p.voiceMode === "mono" ? num(value.glide, 0, 2, MONO_GLIDE_DEFAULT) : 0;
  }
  p.legato = value.legato !== false;
  p.unison = Math.round(p.unison);
  p.wavetable = Math.round(p.wavetable);
  const slots = Object.keys(FX_OPTIONS) as FxSlot[];
  if (
    Array.isArray(value.fxOrder) &&
    value.fxOrder.length === 4 &&
    new Set(value.fxOrder).size === 4 &&
    value.fxOrder.every((k) => slots.includes(k as FxSlot))
  )
    p.fxOrder = [...value.fxOrder] as FxSlot[];
  if (isRecord(value.fxEnabled))
    for (const slot of slots)
      if (typeof value.fxEnabled[slot] === "boolean")
        p.fxEnabled[slot] = value.fxEnabled[slot];
  if (isRecord(value.fxSettings))
    for (const [id, controls] of Object.entries(FX_CONTROLS)) {
      const settings = value.fxSettings[id];
      if (isRecord(settings))
        for (const control of controls)
          if (!control.param)
            p.fxSettings[id][control.key] = num(
              settings[control.key],
              control.min,
              control.max,
              control.default,
            );
    }
  if(value.fxVersion===undefined&&isRecord(value.fxSettings))for(const [id,settings] of Object.entries(value.fxSettings))if(isRecord(settings)&&LEGACY_FX_KEYS[id]&&Object.keys(settings).some(key=>!LEGACY_FX_KEYS[id].has(key)))p.fxVersion=2;
  if(["saturationOutputTrim","reverbLowCut","reverbHighCut","reverbWidth"].some(key=>key in value))p.fxVersion=value.fxVersion===1?1:2;
  for(const [id,controls] of Object.entries(FX_CONTROLS))for(const c of controls)if(c.options&&!c.param){const v=p.fxSettings[id][c.key];p.fxSettings[id][c.key]=c.options.reduce((best,o)=>Math.abs(o.value-v)<Math.abs(best-v)?o.value:best,c.options[0].value);}
  if (
    typeof value.sampleId === "string" &&
    SAMPLER_SAMPLES.some((s) => s.id === value.sampleId)
  )
    p.sampleId = value.sampleId;
  if (
    typeof value.grainSampleId === "string" &&
    /^grain-[0-7]-[0-3]$/.test(value.grainSampleId)
  )
    p.grainSampleId = value.grainSampleId;
  if (FM_ALGORITHMS.some((a) => a.id === value.fmAlgorithm))
    p.fmAlgorithm = value.fmAlgorithm as Patch["fmAlgorithm"];
  if (["noise", "pick", "bow"].includes(String(value.excitation)))
    p.excitation = value.excitation as Patch["excitation"];
  for (const slot of Object.keys(FX_OPTIONS) as FxSlot[]) {
    const option = FX_OPTIONS[slot].find((item) => item.id === value[slot]);
    if (option) Object.assign(p, { [slot]: option.id });
  }
  for (const key of ["wave", "wave2"] as const)
    if (waves.includes(value[key] as Wave)) p[key] = value[key] as Wave;
  if (
    ["lowpass", "highpass", "bandpass", "notch", "multimode", "comb"].includes(
      String(value.filterType),
    )
  )
    p.filterType = value.filterType as FilterType;
  if (MULTIMODE_FILTERS.some((mode) => mode.id === value.multimodeType))
    p.multimodeType = value.multimodeType as MultimodeFilter;
  if (["positive", "negative"].includes(String(value.combPolarity)))
    p.combPolarity = value.combPolarity as Patch["combPolarity"];
  p.sample = isSamplePayload(value.sample) ? value.sample : null;
  p.sampleName =
    typeof value.sampleName === "string"
      ? value.sampleName.slice(0, 100)
      : p.sampleName;
  p.sampleLoop = value.sampleLoop !== false;
  for (const key of ["twinSample1", "twinSample2"] as const) {
    const data = value[key];
    if (isSamplePayload(data)) p[key] = data;
  }
  for (const key of ["twinSampleName1", "twinSampleName2"] as const) {
    const name = value[key];
    if (typeof name === "string") p[key] = name.slice(0, 100);
  }
  if (isSamplePayload(value.techSample)) p.techSample = value.techSample;
  if (typeof value.techSampleName === "string") p.techSampleName = value.techSampleName.slice(0, 100);
  if (typeof value.techSampleSeconds === "number" && Number.isFinite(value.techSampleSeconds))
    p.techSampleSeconds = Math.max(0, Math.min(60, value.techSampleSeconds));
  if (isSamplePayload(value.wtTable)) p.wtTable = value.wtTable;
  if (typeof value.wtTableName === "string") p.wtTableName = value.wtTableName.slice(0, 100);
  p.voiceBank = sanitizeVoiceBank(value.voiceBank);
  if (Array.isArray(value.lfos))
    p.lfos = p.lfos.map((l, i) => {
      const x = value.lfos as unknown[];
      const v = x[i];
      if (!isRecord(v)) return l;
      return {
        shape: (LFO_SHAPES as readonly string[]).includes(String(v.shape))
          ? (v.shape as LfoShape)
          : l.shape,
        mode: (LFO_MODES as readonly string[]).includes(String(v.mode))
          ? (v.mode as LfoMode)
          : "free",
        legacyTriggerMod:v.legacyTriggerMod===true,
        randomRepeat:Math.round(num(v.randomRepeat,0,1,0)),
        rate: num(v.rate, 0.02, 30, l.rate),
        sync: v.sync === true,
        division: num(v.division, 1/24, 16, 4),
        depth: num(v.depth, -1, 1, 0.3),
        phase:num(v.phase,0,360,0),delay:num(v.delay,0,8,0),fade:num(v.fade,0,8,0),fadeOut:num(v.fadeOut,0,8,0),skew:num(v.skew,-.95,.95,0),slew:num(v.slew,0,1,0),pulseWidth:num(v.pulseWidth,.01,.99,.5),polarity:Math.round(num(v.polarity,0,1,0)),
      };
    }) as [Lfo, Lfo, Lfo];
  if (Array.isArray(value.mods))
    p.mods = value.mods
      .slice(0, 24)
      .filter(isRecord)
      .filter(
        (m) =>
          Object.keys(MOD_SOURCES).includes(String(m.source)) &&
          typeof m.target === "string" && (Object.hasOwn(MOD_TARGETS, migrateSendId(m.target)) || ensurePluginParameter(m.target)),
      )
      .map((m) => ({
        source: m.source as ModSource,
        target: migrateSendId(m.target as string) as ModTarget,
        amount: num(m.amount, -1, 1, 0),
        curve: ["exponential","logarithmic"].includes(String(m.curve)) ? m.curve as "exponential"|"logarithmic" : "linear",
      }));
  // Portamento was inactive outside Mono, even when a patch had Glide routes.
  if (p.voiceMode !== "mono" && value.glideMode !== "always" && value.glideMode !== "legato")
    p.mods = p.mods.filter((route) => route.target !== "glide");
  // Old partial v2 imports also retain the former zero OP-3 indices. New
  // patches get musical defaults; serialized presets always carry their values.
  if (value.fmVersion === 2) {
    if (value.fmIndex32 === undefined) p.fmIndex32 = 0;
    if (value.fmIndex31 === undefined) p.fmIndex31 = 0;
  }
  p.strip = sanitizeStrip(value.strip);
  sanitizePlugins(value, p);
  if (value.fmVersion !== 2 && !FM_KEYS.some((key) => key in value)) migrateFmPatch(p);
  for (const key of Object.keys(FM_PARAMS) as (keyof typeof FM_PARAMS)[]) if (/(?:Wave|Mode)$/.test(key)) p[key] = Math.round(p[key]);
  for (const key of ENGINE_DISCRETE) p[key] = Math.round(p[key]);
  if (p.engineVersion === 1 && ENGINE_KEYS.some((key) => key in value) && value.engineVersion === undefined) p.engineVersion = 2;
  for (const key of FILTER_DISCRETE) p[key] = Math.round(p[key]);
  if (value.filterPeakGain === undefined && p.filterType === "multimode" && p.multimodeType === "peak") {
    p.filterPeakGain = p.resonance;
    p.legacyPeakModulation = true;
    p.mods = p.mods.map((m) => m.target === "resonance" ? { ...m, target: "filterPeakGain", amount: m.amount * 20 / 48 } : m);
  }
  return normalizeModulationPatch(Object.assign(p, sampleSliceSelection(p.sampleSlices, p.sampleSlice),Object.fromEntries(Object.entries(value).filter(([id,v])=>Object.hasOwn(DYNAMIC_META,id)&&!isPluginParameterId(id)&&typeof v==="number"&&Number.isFinite(v)))));
}
function sanitizeLockNumber(key: Param, value: unknown) {
  const result = num(value, PARAMS[key][0], PARAMS[key][1], PARAMS[key][2]);
  const options=DYNAMIC_META[key as DynamicParam]?.options;
  if(options)return options.reduce((best,o)=>Math.abs(o.value-result)<Math.abs(best-result)?o.value:best,options[0].value);
  return /^fm[123](Wave|Mode)$/.test(key) || (FILTER_DISCRETE as readonly string[]).includes(key) || (ENGINE_DISCRETE as readonly string[]).includes(key) ? Math.round(result) : result;
}
/** Steps of a pattern with `division` steps per bar and `length` steps
 * (both for older retrigs). */
function sanitizeSteps(value: unknown, migrateLocks: (locks: unknown) => unknown, division: number, length: number): Step[] {
  if (!Array.isArray(value)) return Array.from({ length: MAX_STEPS }, makeStep);
  return Array.from({ length: MAX_STEPS }, makeStep).map((s, k) => {
    const q = value[k];
    if (!isRecord(q)) return s;
    s.on = q.on === true;
    s.note = Math.round(num(q.note, 0, 127, 48));
    s.velocity = num(q.velocity, 0.01, 1, 0.8);
    s.gate = num(q.gate, 0.05, 4, 0.65);
    s.span = STEP_LENGTHS.includes(Number(q.span)) ? Number(q.span) : 1;
    s.probability = num(q.probability, 0, 1, 1);
    s.micro = num(q.micro, -microLimit(s.span), microLimit(s.span), 0);
    if (typeof q.retrig === "number") {
      // Older projects: 1–8 ratchets spread evenly over the step, each with
      // the step's gate. The same rate over the length the step plays with
      // (cut at the pattern end) plays them exactly; rates outside
      // RETRIG_RATES stay as they are. An ∞ step played them within its one
      // position, the last holding until the next note trig: it keeps that
      // count instead of repeating up to the next trig.
      const count = Math.round(num(q.retrig, 1, 8, 1));
      const played = q.endless === true ? 1 : k < length ? Math.min(s.span, length - k) : s.span;
      if (count > 1) Object.assign(s, { retrig: true, retrigRate: count * division / played, ...(q.endless === true ? { retrigCount: count } : {}) });
    } else {
      s.retrig = q.retrig === true;
      s.retrigRate = num(q.retrigRate, RETRIG_RATE_RANGE[0], RETRIG_RATE_RANGE[1], 32);
      s.retrigLength = Number(q.retrigLength) === RETRIG_INF ? RETRIG_INF : num(q.retrigLength, RETRIG_LENGTHS[0], RETRIG_LENGTHS[RETRIG_LENGTHS.length - 1], 1);
      s.retrigVelocity = Math.round(num(q.retrigVelocity, -128, 127, 0));
      if (q.endless === true && s.retrig && q.retrigCount !== undefined) s.retrigCount = Math.round(num(q.retrigCount, 2, 8, 2));
    }
    s.trigless = q.trigless === true;
    s.slide = s.trigless && q.slide === true;
    s.noteSlide = !s.trigless && q.noteSlide === true;
    s.accent = !s.trigless && q.accent === true;
    s.endless = q.endless === true;
    s.chord = sanitizeChord(q.chord, microLimit(s.span));
    if (isCondition(q.condition)) s.condition = q.condition;
    const stepLocks = migrateLocks(q.locks);
    if (isRecord(stepLocks))
      for (const key of Object.keys(stepLocks) as Param[])
        if (LOCK_PARAMS.includes(key) || ensurePluginParameter(key))
          s.locks[key] = sanitizeLockNumber(key, stepLocks[key]);
    return s;
  });
}
function sanitizeNotes(value: unknown, migrateLocks: (locks: unknown) => unknown): PianoNote[] {
  if (!Array.isArray(value)) return [];
  if (value.length > MAX_PIANO_NOTES) throw new Error(`Maximal ${MAX_PIANO_NOTES} Piano-Roll-Noten pro Pattern.`);
  const ids = new Set<string>();
  return value.filter(isRecord).map((n, k) => {
    let id = typeof n.id === "string" ? n.id.slice(0, 100) : `import-${k}`;
    while (ids.has(id)) id += `-${k}`;
    ids.add(id);
    const locks: Partial<Numbers> = {};
    const noteLocks = migrateLocks(n.locks);
    if (isRecord(noteLocks)) for (const key of Object.keys(noteLocks)) ensurePluginParameter(key);
    if (isRecord(noteLocks)) for (const key of LOCK_PARAMS)
      if (key in noteLocks) locks[key] = sanitizeLockNumber(key, noteLocks[key]);
    return {
      id,
      start: num(n.start, 0, MAX_STEPS - .001, 0),
      duration: num(n.duration, 0.001, 256, 1),
      note: Math.round(num(n.note, 0, 127, 60)),
      velocity: num(n.velocity, 0.01, 1, 0.8),
      ...(n.accent === true ? { accent: true as const } : {}),
      ...(n.endless === true ? { endless: true as const } : {}),
      probability: num(n.probability, 0, 1, 1),
      condition: isCondition(n.condition) ? n.condition : "always",
      micro: num(n.micro, -3.6, 3.6, 0),
      locks,
      ...(typeof n.group === "string" ? { group: n.group.slice(0, 100) } : {}),
    };
  });
}
export function normalizeTrackSampleLocks<T extends Pick<Track, "patch" | "patterns">>(
  track: T, previous?: Track, patternSlot?: number,
): T {
  const selection = sampleSliceSelection(track.patch.sampleSlices, track.patch.sampleSlice);
  const patch = track.patch.sampleSlices === selection.sampleSlices && track.patch.sampleSlice === selection.sampleSlice
    ? track.patch : { ...track.patch, ...selection };
  const normalize = <T extends { locks: Partial<Numbers> }>(items: T[]): T[] => {
    const next = items.map((item) => {
      const locks = normalizeSampleLocks(item.locks, patch);
      return locks === item.locks ? item : { ...item, locks };
    });
    return next.every((item, i) => item === items[i]) ? items : next;
  };
  const patterns = track.patterns.map((pattern, i) => {
    if (patternSlot !== undefined && i !== patternSlot) return pattern;
    if (patch.sampleSlices === previous?.patch.sampleSlices && pattern === previous?.patterns[i]) return pattern;
    const steps = normalize(pattern.steps), notes = normalize(pattern.notes);
    const saved = pattern.pianoBackup, euclid = pattern.euclid;
    const savedSteps = saved ? normalize(saved.steps) : undefined, savedNotes = saved ? normalize(saved.notes) : undefined;
    const originals = euclid ? normalize(euclid.originals.map((o) => o.step)) : undefined;
    const sameOriginals = !euclid || originals!.every((step, k) => step === euclid.originals[k].step);
    if (steps === pattern.steps && notes === pattern.notes && savedSteps === saved?.steps && savedNotes === saved?.notes && sameOriginals) return pattern;
    return { ...pattern, steps, notes, ...(saved ? { pianoBackup: { ...saved, steps: savedSteps!, notes: savedNotes! } } : {}),
      ...(euclid && !sameOriginals ? { euclid: { ...euclid, originals: euclid.originals.map((o, k) => ({ index: o.index, step: originals![k] })) } } : {}) };
  });
  return patch === track.patch && patterns.every((pattern, i) => pattern === track.patterns[i])
    ? track : { ...track, patch, patterns };
}
function sanitizeRelations(value: unknown, track: number, count: number): TrackRelations {
  const relations = makeRelations();
  if (!isRecord(value)) return relations;
  for (const kind of RELATION_KINDS) {
    const item = value[kind];
    if (!isRecord(item)) continue;
    relations[kind].on = item.on !== false;
    if (Array.isArray(item.tracks))
      relations[kind].tracks = [...new Set(item.tracks.filter((target): target is number =>
        Number.isInteger(target) && target !== track && target >= 0 && target < count))].sort((a, b) => a - b);
  }
  if (isRecord(value.duck)) {
    relations.duck.depth = num(value.duck.depth, DUCK_DEPTH[0], DUCK_DEPTH[1], DUCK_DEPTH[2]);
    relations.duck.attack = num(value.duck.attack, DUCK_ATTACK[0], DUCK_ATTACK[1], DUCK_ATTACK[2]);
    relations.duck.hold = num(value.duck.hold, DUCK_HOLD[0], DUCK_HOLD[1], DUCK_HOLD[2]);
    relations.duck.release = num(value.duck.release, DUCK_RELEASE[0], DUCK_RELEASE[1], DUCK_RELEASE[2]);
  }
  return relations;
}
const isMasterLengthValue = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MASTER_LENGTH_MAX;

function sanitizePatternSettings(value: unknown): PatternSettings {
  if (isRecord(value)) {
    const { mode, masterLength, changeLength } = value;
    if (
      (mode === "pattern" || mode === "track") &&
      (masterLength === "inf" || isMasterLengthValue(masterLength)) &&
      (changeLength === "off" || changeLength === "longest" || isMasterLengthValue(changeLength))
    ) return { mode, masterLength, changeLength };
  }
  return { ...LEGACY_PATTERN_SETTINGS };
}

function sanitizeMasterFx(value: unknown) {
  const masterFx = makeMasterFx();
  // Before the sends, echo and hall were inserts on the whole mix. Such a
  // project sends every track fully into a switched-on one, its Mix becoming
  // the return level, which keeps the effect on the mix.
  const sendAll = { delay: false, reverb: false };
  if (isRecord(value)) {
    const m = value;
    // Space before PLG-07 (one delay, one reverb): read as before, then
    // turned into Send 1 and Send 2.
    const legacy = makeLegacySpace();
    for (const key of ["delayEnabled", "reverbEnabled"] as const) if (typeof m[key] === "boolean") legacy[key] = m[key];
    for (const [key, [min, max]] of Object.entries({ delay: [0, 1], delayTime: [0.04, 1.5], feedback: [0, 0.85], reverb: [0, 1], reverbSize: [0.2, 5], reverbLowCut: [20, 2000], reverbHighCut: [500, 20000], reverbWidth: [0, 1] }))
      Object.assign(legacy, { [key]: num(m[key], min, max, legacy[key as keyof LegacySpace] as number) });
    for (const key of [
      "enabled",
      "driveEnabled",
      "eqEnabled",
      "compressorEnabled",
      "monoBassEnabled",
      "limiterEnabled",
      "resonatorEnabled",
    ] as const)
      if (typeof m[key] === "boolean") masterFx[key] = m[key];
    // The resonator's state is the plugin's own data: kept as it is (JSON
    // data up to 4 MB); the plugin migrates and checks it.
    if (isRecord(m.resonator)) {
      const state = m.resonator.state, size = state === undefined ? 0 : JSON.stringify(state)?.length ?? Infinity;
      masterFx.resonator = { version: typeof m.resonator.version === "string" ? m.resonator.version.slice(0, 40) : "", ...(state !== undefined && size < 4_000_000 ? { state } : {}) };
    }
    const ranges = {
      driveMode: [0, 7],
      drive: [0, 1],
      bias: [-0.5, 0.5],
      tone: [500, 20000],
      lowCut: [20, 1000],
      mix: [0, 1],
      output: [-18, 6],
      threshold: [-60, 0],
      ratio: [1, 12],
      attack: [0.001, 0.1],
      release: [0.02, 1],
      makeup: [-6, 12],
      sidechainSource: [-1, TRACK_COUNT - 1],
      sidechainFilter: [-1, 1],
      compressorMix: [0, 1],
      width: [0, 2],
      send1To2: [0, 1],
      monoBassFrequency: [40, 300],
      limiterGain: [0, 12],
      limiterCeiling: [-12, 0],
      limiterRelease: [0.01, 1],
    };
    for (const [key, range] of Object.entries(ranges))
      Object.assign(masterFx, {
        [key]: num(
          m[key],
          range[0],
          range[1],
          masterFx[key as keyof MasterFx] as number,
        ),
      });
    masterFx.driveMode = Math.round(masterFx.driveMode);
    masterFx.sidechainSource = Math.round(masterFx.sidechainSource);
    const snap = (c: FxControl, v: number) => c.options ? c.options.reduce((best, o) => Math.abs(o.value - v) < Math.abs(best - v) ? o.value : best, c.options[0].value) : v;
    if (Array.isArray(m.sends) && m.sends.length === 2) {
      masterFx.sends = m.sends.map((raw, i) => sanitizeSend(raw, masterFx.sends[i], snap)) as [MasterSend, MasterSend];
    } else {
      if ((FX_SLOT_MODES.delayMode as readonly unknown[]).includes(m.delayMode)) legacy.delayMode = m.delayMode as string;
      if ((FX_SLOT_MODES.reverbMode as readonly unknown[]).includes(m.reverbMode)) legacy.reverbMode = m.reverbMode as string;
      if (isRecord(m.spaceSettings))
        for (const mode of [...FX_SLOT_MODES.delayMode, ...FX_SLOT_MODES.reverbMode]) {
          const settings = m.spaceSettings[mode];
          if (isRecord(settings))
            for (const c of FX_CONTROLS[mode])
              if (!c.param) legacy.spaceSettings[mode][c.key] = snap(c, num(settings[c.key], c.min, c.max, c.default));
        }
      if (!("delayMode" in m)) {
        sendAll.delay = masterFx.enabled && legacy.delayEnabled && legacy.delay > 0;
        sendAll.reverb = masterFx.enabled && legacy.reverbEnabled && legacy.reverb > 0;
        // A Mix that never sounded is no return level: full, as for new projects.
        if (!sendAll.delay) legacy.delay = 1;
        if (!sendAll.reverb) legacy.reverb = 1;
      }
      masterFx.sends = sendsFromLegacy(legacy);
    }
    if ([2, 3, 8].includes(Number(m.eqBands)))
      masterFx.eqBands = Number(m.eqBands) as 2 | 3 | 8;
    for (const key of ["eq2", "eq3", "eq8"] as const)
      if (Array.isArray(m[key]))
        masterFx[key] = masterFx[key].map((v, i) =>
          num((m[key] as unknown[])[i], -18, 18, v),
        );
  }
  return { masterFx, sendAll };
}

/** A stored pattern's locks migrate with the patch that gives them meaning. */
function sanitizeTrackSound(value: unknown, swing: number) {
  const rawPatch = isRecord(value) ? value : undefined;
  const legacyLfos = rawPatch?.lfoVersion !== 2 ? rawPatch?.lfos : undefined;
  const legacyTwinPatch = rawPatch?.twinshotVersion !== TWINSHOT_VERSION ? rawPatch : undefined;
  const patch = sanitizePatch(value);
  const legacyPolyGlide = patch.voiceMode !== "mono" && rawPatch?.glideMode !== "always" && rawPatch?.glideMode !== "legato";
  const migrateLocks = (locks: unknown) => {
    const migrated = migrateSendKeys(migrateLfoLocks(migrateTwinshotLocks(locks, legacyTwinPatch), legacyLfos));
    if (!legacyPolyGlide || !isRecord(migrated) || !Object.hasOwn(migrated, "glide")) return migrated;
    const next = { ...migrated };
    delete next.glide;
    return next;
  };
  return {
    patch,
    pattern(item: unknown, pat = makePattern()) {
      if (!isRecord(item)) return pat;
      pat.swingMode = item.swingMode === "custom" || item.swingMode === "off" ? item.swingMode : "global";
      pat.swing = num(item.swing, 0, 1, swing);
      pat.swingResolution = item.swingResolution === 8 ? 8 : 16;
      pat.length = Math.round(num(item.length, 1, MAX_STEPS, 16));
      pat.division = isStepDivision(item.division)
        ? Number(item.division)
        : 16;
      if (
        ["forward", "reverse", "pingpong", "random"].includes(
          String(item.direction),
        )
      )
        pat.direction = item.direction as Pattern["direction"];
      pat.steps = sanitizeSteps(item.steps,migrateLocks,pat.division,pat.length);
      pat.notes = refreshEndlessLengths(sanitizeNotes(item.notes,migrateLocks), pat.length);
      if (isRecord(item.scale)) pat.scale = {
        enabled: item.scale.enabled === true,
        root: Math.round(num(item.scale.root, 0, 11, 0)),
        name: typeof item.scale.name === "string" && Object.hasOwn(SCALES, item.scale.name) ? item.scale.name as ScaleConfig["name"] : "minor",
      };
      const memory = sanitizeChordMemory(item.chordMemory);
      if (memory) pat.chordMemory = memory;
      const euclid = sanitizeEuclid(item.euclid,migrateLocks,pat.division,pat.length);
      if (euclid) pat.euclid = euclid;
      if (isRecord(item.pianoPlayback)) {
        const start = Math.round(num(item.pianoPlayback.start, 0, pat.length - 1, 0));
        pat.pianoPlayback = { start, end: Math.round(num(item.pianoPlayback.end, start + 1, pat.length, pat.length)), loop: item.pianoPlayback.loop !== false };
      }
      if (isRecord(item.pianoBackup)) {
        const saved = item.pianoBackup;
        const savedDivision = isStepDivision(saved.division) ? Number(saved.division) : pat.division;
        const savedLength = Math.round(num(saved.length, 1, MAX_STEPS, pat.length));
        pat.pianoBackup = {
          swingMode:saved.swingMode === "custom" || saved.swingMode === "off" || saved.swingMode === "global"?saved.swingMode:pat.swingMode,
          swing:num(saved.swing,0,1,pat.swing),swingResolution:saved.swingResolution === 8?8:saved.swingResolution === 16?16:pat.swingResolution,
          notes: refreshEndlessLengths(sanitizeNotes(saved.notes,migrateLocks), savedLength), steps: sanitizeSteps(saved.steps,migrateLocks,savedDivision,savedLength),
          length: savedLength,
          division: savedDivision,
          direction: ["forward", "reverse", "pingpong", "random"].includes(String(saved.direction)) ? saved.direction as Pattern["direction"] : pat.direction,
        };
      }
      if (patch.engine === "fm") {
        const migrateSteps = (steps: Step[]) => steps.map((s) => ({ ...s, locks: migrateFmLocks(s.locks, patch) }));
        const migrateNotes = (notes: PianoNote[]) => notes.map((n) => ({ ...n, locks: migrateFmLocks(n.locks, patch) }));
        pat.steps = migrateSteps(pat.steps); pat.notes = migrateNotes(pat.notes);
        if (pat.pianoBackup) { pat.pianoBackup.steps = migrateSteps(pat.pianoBackup.steps); pat.pianoBackup.notes = migrateNotes(pat.pianoBackup.notes); }
        if (pat.euclid) pat.euclid.originals = pat.euclid.originals.map((o) => ({ index: o.index, step: migrateSteps([o.step])[0] }));
      }
      if (rawPatch && rawPatch.filterPeakGain === undefined && patch.filterType === "multimode" && patch.multimodeType === "peak") {
        const migrate = <T extends { locks: Partial<Numbers> }>(items: T[]) => items.map((item) => {
          const locks = { ...item.locks };
          if (locks.resonance !== undefined) { locks.filterPeakGain = locks.resonance; delete locks.resonance; }
          return { ...item, locks };
        });
        pat.steps = migrate(pat.steps); pat.notes = migrate(pat.notes);
        if (pat.pianoBackup) { pat.pianoBackup.steps = migrate(pat.pianoBackup.steps); pat.pianoBackup.notes = migrate(pat.pianoBackup.notes); }
        if (pat.euclid) pat.euclid.originals = pat.euclid.originals.map((o) => ({ index: o.index, step: migrate([o.step])[0] }));
      }
      return pat;
    },
  };
}

function sanitizeTempSaves(value: unknown[], trackCount: number): Project["tempSaves"] {
  return Array.from({ length: PATTERN_COUNT }, (_, slot): TempSave | null => {
    const saved = value[slot];
    if (!isRecord(saved) || !isRecord(saved.settings) || !isRecord(saved.masterFx) ||
      !Array.isArray(saved.tracks) || saved.tracks.length !== trackCount) return null;
    const swing = num(saved.swing, 0, 1, 0);
    const settings = sanitizePatternSettings(saved.settings);
    try {
      const { masterFx, sendAll } = sanitizeMasterFx(saved.masterFx);
      const tracks: TempSave["tracks"][number][] = [];
      for (const [i, track] of saved.tracks.entries()) {
        if (!isRecord(track) || !isRecord(track.pattern) || !isRecord(track.patch)) return null;
        const sound = sanitizeTrackSound(track.patch, swing);
        const mode = track.mode === "piano" ? "piano" : "step";
        const basePatch = sound.patch;
        const patch = { ...basePatch, ...(sendAll.delay && { send1: 1 }), ...(sendAll.reverb && { send2: 1 }) };
        const normalized = normalizeTrackSampleLocks({ patch, patterns: [sound.pattern(track.pattern)] });
        tracks.push({ patch: normalized.patch, pattern: normalized.patterns[0], mode,
          relations: sanitizeRelations(track.relations, i, trackCount) });
      }
      const length = Math.max(...tracks.map(({ pattern }) => pattern.length));
      return {
        settings, swing, swingResolution: saved.swingResolution === 8 ? 8 : 16, masterFx,
        tracks: settings.mode === "pattern"
          ? tracks.map(track => ({ ...track, pattern: resizePattern(track.pattern, track.mode, length) }))
          : tracks,
      };
    } catch {
      return null;
    }
  });
}

export function sanitizeProject(value: unknown): Project {
  if (
    !isRecord(value) ||
    !PROJECT_VERSIONS.includes(Number(value.version)) ||
    !Array.isArray(value.tracks) ||
    ![4, 8, TRACK_COUNT].includes(value.tracks.length)
  )
    throw new Error(
      "Keine gültige PHASE-Projektdatei (Version 1 bis 4, vier, acht oder zwölf Tracks).",
    );
  const legacyPatterns = Number(value.version) < 4;
  const storedPatternCount = legacyPatterns ? LEGACY_PATTERN_COUNT : PATTERN_COUNT;
  const storedSettings = Array.isArray(value.patternSettings) ? value.patternSettings : [];
  const p = makeProject();
  p.name = typeof value.name === "string" ? value.name.slice(0, 80) : p.name;
  p.tempo = num(value.tempo, 40, 240, 118);
  p.swing = num(value.swing, 0, 1, 0);
  p.swingResolution = value.swingResolution === 8 ? 8 : 16;
  p.master = num(value.master, 0, 1, 0.7);
  const { masterFx, sendAll } = sanitizeMasterFx(value.masterFx);
  p.masterFx = masterFx;
  p.activePattern = Math.round(num(value.activePattern, 0, storedPatternCount - 1, 0));
  p.patternSettings = p.patternSettings.map((settings, i) => legacyPatterns
    ? (i < storedPatternCount ? { ...LEGACY_PATTERN_SETTINGS } : settings)
    : sanitizePatternSettings(storedSettings[i]));
  p.chain = Array.isArray(value.chain)
    ? value.chain.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < storedPatternCount).slice(0, CHAIN_MAX) : [];
  p.chainEnabled = value.chainEnabled === true;
  p.samples = sanitizeProjectSamples(value.samples);
  p.wavetables = sanitizeProjectWavetables(value.wavetables);
  p.tracks = p.tracks.map((base, i) => {
    const v = (value.tracks as unknown[])[i];
    if (v === undefined && i >= 4) return base;
    if (!isRecord(v)) throw new Error("Ungültiger Track.");
    const sound = sanitizeTrackSound(v.patch, p.swing);
    base.patch = sound.patch;
    base.name =
      typeof v.name === "string" ? v.name.slice(0, 80) : base.patch.name;
    base.mute = v.mute === true;
    base.solo = v.solo === true;
    base.mode = v.mode === "piano" ? "piano" : "step";
    base.relations = sanitizeRelations(v.relations, i, (value.tracks as unknown[]).length);
    base.label = typeof v.label === "string" ? v.label.trim().slice(0, TRACK_LABEL_MAX) : "";
    // Projects saved before the fader existed play at 0 dB, as before.
    base.fader = num(v.fader, FADER_MIN, FADER_MAX, 0);
    // Projects saved before `pristine` existed: an init track counts as
    // untouched; parameter defaults may have changed since it was saved.
    base.pristine = typeof v.pristine === "boolean" ? v.pristine
      : base.name === INIT_PRESET.name && base.patch.name === INIT_PRESET.name && base.patch.engine === INIT_PRESET.engine;
    if (Array.isArray(v.patterns))
      base.patterns = base.patterns.map((pat, j) => j < storedPatternCount
        ? sound.pattern((v.patterns as unknown[])[j], pat) : pat);
    return normalizeTrackSampleLocks(base);
  });
  p.patternSettings.forEach(({ mode }, i) => {
    if (mode !== "pattern") return;
    const length = Math.max(...p.tracks.map((track) => track.patterns[i].length));
    for (const track of p.tracks) track.patterns[i] = resizePattern(track.patterns[i], track.mode, length);
  });
  if (sendAll.delay || sendAll.reverb)
    for (const track of p.tracks)
      track.patch = { ...track.patch, ...(sendAll.delay && { send1: 1 }), ...(sendAll.reverb && { send2: 1 }) };
  if (Array.isArray(value.tempSaves)) p.tempSaves = sanitizeTempSaves(value.tempSaves, p.tracks.length);
  const performance = sanitizePerformance(value.performance, (id) => Object.hasOwn(PARAMS, id) || ensurePluginParameter(id));
  if (performance) p.performance = performance;
  return p;
}
/** The buffer from frame `start` on as a 16-bit WAV file. */
export function encodeWav(buffer: AudioBuffer, start = 0): Blob {
  const channels = buffer.numberOfChannels,
    length = (buffer.length - start) * channels * 2,
    array = new ArrayBuffer(WAV_HEADER_BYTES + length),
    view = new DataView(array);
  pcmWavHeader(view, buffer.sampleRate, channels, 16, length);
  const data = Array.from({ length: channels }, (_, c) =>
    buffer.getChannelData(c),
  );
  let offset = WAV_HEADER_BYTES;
  for (let i = start; i < buffer.length; i++)
    for (let c = 0; c < channels; c++) {
      const v = clamp(data[c][i], -1, 1);
      view.setInt16(offset, v < 0 ? v * 32768 : v * 32767, true);
      offset += 2;
    }
  return new Blob([array], { type: "audio/wav" });
}
