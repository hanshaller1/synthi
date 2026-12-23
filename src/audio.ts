import { NativeModulationMeter } from "./modulation-meter";
import type { ModulationReadings, FilterModulationReading, GrainModulationReading } from "./modulation-display";
import type { ModulationReading } from "./modulation-worklet";
import { Modulator, ControlPlanner } from "./modulation-worklet";
import { controlFrame } from "./lfo-phase";
import { lfoValue } from "./lfo";
import { effectiveSwing, triggerEventOrder } from "./swing";
import { FX_DELAY_LIMIT_SECONDS } from "./fx-timing";
import { ChannelStrip } from "./strip-audio";
import { STRIP_DYNAMICS, STRIP_MODULES, isStripDynamicsSwitch, isStripSwitch } from "./strip-spec";
import { PARAMETER_REGISTRY, setParameters } from "./parameters";
import { performedLocks } from "./performance-patch";
import { PerformanceFilter } from "./performance-filter";
import type { FilterPoint } from "./performance-filter";
import { DYNAMIC_META, modulationRouteKey, removedModulationRoutes } from "./parameter-spec";
import { getParameter } from "./parameters";
import { pluginParameterRevision } from "./plugin-parameters";
import { EngineSource } from "./engine-worklet";
import { DRUM_DISCRETE, ENGINE_DISCRETE, ENGINE_KEYS, drumGate, engineOwner, isDrumEngine, needsEngineWorklet, playsTables, sampleRegion, sampleSliceSelection, voiceUnison } from "./engine-config";
import { kickDuration } from "./kick-config";
import { snareDuration } from "./snare-config";
import { hatDuration } from "./hat-config";
import { ELEKTRON_DISCRETE, elektronLayerCost, elektronOneShot, hasElektronVoiceExtras, isElektronEngine, patchSamplePayloads, twinPayload, twinSelection } from "./elektron-config";
import { RINGS_POLYPHONY } from "./mi-config";
import { KEYS_MODELS, KEYS_VOICE, RECORDED_MODELS, recordedPiano } from "./keys";
import type { RecordedModel } from "./keys";
import { GRAND_FILTERED, GRAND_STRUCK, GRAND_TONE, GRAND_TRACK_VOICES, GRAND_VOICES, GrandVoice, grandRelease, reachedPianos } from "./grand";
import type { GrandStruck } from "./grand";
import { GrandStage, grandTail } from "./grand-stage";
import { filterKey, movesFilter, opensFilter } from "./grand-filter";
import { grandBank, loadGrand, releaseGrand } from "./grand-bank";
import type { GrandBank } from "./grand-bank";
import { EPS, holdParameter } from "./audio-param";
import { moduleTable } from "./mi-table";
import type { GrainControl } from "./grain-tools";
import { grainEnvelope, quantizeGrain, GRAIN_BEATS, GRAIN_CONTROL_SET, GRAIN_CLOCK_CONTROLS } from "./grain-tools";
import { FILTER_DISCRETE, FILTER_KEYS, FILTER_TARGETS, filterAdsrAt, filterAdsrReleaseAt, filterCurve, filterFrequencyAt, filterReleaseFrequencyAt, filterLevels, needsAdvancedFilter } from "./filter-config";
import { FmSource } from "./fm-worklet";
import { FM_KEYS, FM_TARGETS, migrateFmLocks } from "./fm-config";
import { activeChain, earlyLocks, nextCyclePosition, NOTE_SLIDE_OVERLAP, patternTiming, playbackSegments, sequenceFrame } from "./sequence";
import type { ChanceState, SequenceNote } from "./sequence";
import { ConditionState } from "./sequence";
import { SAMPLE_LIBRARY, sampleData, wavetableSpectrum } from "./catalog";
import { loadWavetable, pruneWavetables, readyWavetable, silentWavetable } from "./wavetable-store";
import type { Wavetable } from "./wavetable-file";
import { MissingAudioError, readAudio } from "./sample-store";
import { techFactorySample } from "./tech-kick";
import { techSampleData } from "./tech-kick-samples";
import { MasterProcessor } from "./master-audio";
import type { MasterPluginTarget } from "./master-audio";
import { MasterLimiter } from "./master-limiter";
import { MasterTaps } from "./master-taps";
import {
  TRACK_COUNT,
  LOCK_PARAMS,
  audibleTracks,
  clamp,
  layeredTracks,
  midiHz,
  relationSources,
  relationTargets,
  stepIndex,
} from "./model";
import { EffectRack, SharedFxPool, usesAdvancedEffects } from "./effects";
import { FX_CONTROLS, FX_PARAMETERS, FX_SLOT_MODES } from "./fx-spec";
import { VoiceFilter } from "./filters";
import { audioBufferLead, audioLookahead } from "./audio-timing";
import { prepareFilterWorklet } from "./filter-worklet";
import { loadedPlugin, preparePluginWorklets } from "./plugin-host";
import { MASTER_RESONATOR_ID } from "./plugin-api";
import { sendPluginClock } from "./plugin-clock";
import { SpectralSource, SPECTRAL_KEYS } from "./spectral-worklet";
import { modulatedNumber, modulationScale, triggerPatch, requiresModulationWorklet } from "./modulation";
import { ampEnvelope } from "./modulation-math";
import { PARAMS, MOD_TARGETS, SCALES, faderGain, playedPattern, sendPatch, sendReturn, sendWet } from "./model";
import type { Envelope, FxSlot, Lfo, MasterFx, Modulation, ModTarget, Numbers, Param, Patch, Pattern, Project, ScaleConfig, Track } from "./model";
import { resolveVoicePlay, voiceFitStretch, voiceLongestSeconds, voicePlaySeconds } from "./voice-model";
import { vocode } from "./voice-dsp";
import type { VoicePlay, VoiceRegion } from "./voice-model";
import { parkWorklet } from "./worklet-module";

type Context = AudioContext | OfflineAudioContext;
/** Decodes a sample payload: a reference into the sample store or a data URL. */
export async function decodeSample(context: Context, data: string): Promise<AudioBuffer> {
  const buffer=await context.decodeAudioData((await readAudio(data)).bytes);
  if(buffer.duration>60)throw new Error("Samples dürfen maximal 60 Sekunden lang sein.");
  return buffer;
}
/** A sample for playing. One whose audio is gone plays as a short silence: it
 * must not keep the rest of the project from playing. */
const playableSample = (context: Context, data: string) => decodeSample(context, data).catch((error: unknown) => {
  if (!(error instanceof MissingAudioError)) throw error;
  console.warn(error.message, data);
  return context.createBuffer(1, Math.ceil(context.sampleRate * .01), context.sampleRate);
});
type Source = OscillatorNode | AudioBufferSourceNode | ConstantSourceNode | SpectralSource | FmSource | EngineSource;
/** Filled in when a pattern pass is replaced, even if the new pattern is empty. */
type SequencePass = { end: number };
type SequenceStart = { source: number; at: number; mode: Track["mode"]; pass?: SequencePass };
/** `repeated`: a note that REPEAT plays again. */
type SequenceArticulation = { accent?: boolean; noteSlide?: "step" | "piano"; endless?: true; start?: SequenceStart; repeated?: boolean };
type LayerSound = { track: number; patch: Patch };
type TriggerOptions = {
  configure?: boolean;
  sequence?: SequenceArticulation;
  chord?: readonly number[];
  audition?: boolean;
  layers?: readonly LayerSound[];
  /** The grid point the note belongs to, if a launch may lie in between. */
  beat?: number;
};
type PitchAttack = { at: number; notes: readonly number[]; played: number[] };
type Voice = {
  track: number;
  note: number;
  velocity: number;
  accent: number;
  time: number;
  noteAt: number;
  retunable: boolean;
  paraGlide?: number;
  sequenced?: boolean;
  repeated?: boolean;
  endless?: SequenceStart;
  slideOut?: SequenceArticulation["noteSlide"];
  gateEnd?: number;
  endMidiSlide?: (at: number) => void;
  amp: GainNode;
  ampAt: (at: number) => number;
  volume: GainNode;
  updateLevel: (value: number, time: number) => void;
  updateFilter: (patch: Patch, previous: Patch | undefined, time: number) => void;
  continueFilterEnvelope: (next: Patch, at: number) => void;
  updateFm: (patch: Patch, previous: Patch | undefined, time: number) => void;
  /** Knob edits of noise, noise color and unison width on a held voice. */
  updateBases: (patch: Patch, previous: Patch | undefined, time: number) => void;
  updateRoutes: (routes: Modulation[], time: number) => void;
  filter: VoiceFilter;
  panner: StereoPannerNode;
  /** Voice pan spread: the stereo position this note took among the notes
   * held with it (PAN_SPREAD_SLOTS) and the offset it adds to the pan. */
  panSlot: number;
  panOffset: number;
  sources: Source[];
  nodes: AudioNode[];
  gates: AudioParam[];
  patch: Patch;
  basePatch: Patch;
  reglide?: (from: number) => void;
  retune: (note: number, time: number, glide?: number, tuneChange?: number) => void;
  triggerLfo: (time:number,seed?:number)=>void;
  released: boolean;
  stolen?: boolean;
  releaseAt: number;
  end: number;
  pitch: AudioParam[];
  pitchOffsets: Map<AudioParam, number>;
  modwheelParams: AudioParam[];
  modulator?: Modulator;
  control?: ControlPlanner;
  filterEnvelope: Patch;
  /** The cutoff a live edit or lock trig moved the held voice's filter to
   * (without its envelope): a later note-off releases from there. */
  liveCutoff?: number;
  modulationPatch: Patch;
  sampledModulation: ModulationReading;
  grainReadings: Map<AudioBufferSourceNode,GrainModulationReading>;
  nativeReading: () => ModulationReading | undefined;
  setModulationReporting: (enabled:boolean) => void;
  updateModulationMeter: (at:number) => void;
  effectId: number;
  grainTimers: number[];
  /** The recorded grand this voice plays, and what follows from a change of
   * its dampers: when the voice ends. */
  grand?: GrandVoice;
  /** Whether this key of the grand runs a filter of its own. */
  filtered?: () => boolean;
  settle?: () => void;
  cleanupTimer?: number;
  /** Follows live patch edits on the native modulation path, see noteOn. */
  updateNative?: (patch: Patch, time: number) => void;
  /** Adds control worklet outputs for targets routed while the note is held. */
  extendModulation?: (patch: Patch, time: number) => void;
  /** Released with the voice (shared native LFO taps). */
  disposers: (() => void)[];
  /** Paraphonic voices: gates of the modulation sent to the shared bus filter. */
  busGates: GainNode[];
  release: (time: number) => void;
};
type Bus = EffectRack & {
  strip: ChannelStrip;
  meter?: { splitter: ChannelSplitterNode; channels: [AnalyserNode, AnalyserNode] };
  input: GainNode;
  paraFilter: VoiceFilter;
  paraAmp: GainNode;
  level: GainNode;
  /** Mute/solo gain of the bus. It also gates the bus's shared FX sends. */
  levelControl: ConstantSourceNode;
  /** Ducking by other tracks: scales the mute/solo gain, so it acts after
   * the insert effects. A duck target never uses shared FX instances (see
   * SynthEngine.sharingPolicy), where it would only lower their input. */
  duck: GainNode;
  pan: StereoPannerNode;
  /** Post-fader sends into Send 1 and Send 2 of the mix (Master FX · Sends),
   * after the mute/solo, ducking and pan. */
  /** The track's Send 1 and Send 2 into the mix's send effects. */
  sends: [GainNode, GainNode];
  paraStart: number;
  paraPatch: Patch | null;
  paraVelocity:number;
  paraAmpScale: number;
};
type LockSlideStep = {
  time: number;
  patch: Patch;
  previous: Patch;
  voices?: { voice: Voice; patch: Patch; previous: Patch; keys: readonly string[] }[];
};
/** One planned duck of a track: down from `at` (within `attack`), held until
 * `end`, then back to full level within `release`. */
type DuckEvent = { at: number; end: number; floor: number; attack: number; release: number };
const NOISE_GAIN = 0.1;
/** The FX slot a lock belongs to ("fx.<slot>.…" or a common FX parameter). */
const FX_LOCK_SLOTS = new Map<string, FxSlot>(Object.entries(FX_SLOT_MODES).flatMap(([slot, modes]) =>
  modes.flatMap((mode) => FX_CONTROLS[mode].flatMap((c) => c.param ? [[c.param, slot as FxSlot] as const] : []))));
const sendPolicies = new WeakMap<Track["patterns"], Map<number, Partial<Record<FxSlot, boolean>>>>();
/** No reverb/delay of the track runs as a shared send. */
const NO_SHARING: Partial<Record<FxSlot, boolean>> = Object.freeze({});
/** Which of a track's reverb/delay may run as a shared send: a locked step
 * must never turn the insert into a send, so no lock may change the effect,
 * the switching of any effect, (matrix v1) the bus panning or a send level
 * into Master FX · Sends (the shared instance's output bypasses the bus). */
function sendPolicy(track: Track): Partial<Record<FxSlot, boolean>> {
  const { strip, modVersion: version } = track.patch, post = strip.enabled && strip.position === "post";
  const cacheKey = version + (post ? 2 : 0), byVersion = sendPolicies.get(track.patterns) ?? new Map();
  sendPolicies.set(track.patterns, byVersion);
  const cached = byVersion.get(cacheKey);
  if (cached) return cached;
  const policy: Partial<Record<FxSlot, boolean>> = { delayMode: true, reverbMode: true };
  for (const pattern of track.patterns)
    for (const locks of [...pattern.steps.map((step) => step.locks), ...pattern.notes.map((note) => note.locks)])
      for (const [key, value] of Object.entries(locks ?? {})) {
        if (post && isStripSwitch(key) && (value ?? 0) >= .5) {
          byVersion.set(cacheKey, NO_SHARING);
          return NO_SHARING;
        }
        if (key === "pan" && version !== 2 || key === "send1" || key === "send2" || /^fx\.[^.]+\.bypass$/.test(key)) { policy.delayMode = policy.reverbMode = false; continue; }
        const slot = key.startsWith("fx.") ? key.split(".")[1] as FxSlot : FX_LOCK_SLOTS.get(key);
        if (slot) policy[slot] = false;
      }
  byVersion.set(cacheKey, policy);
  return policy;
}
const lockedSwitches = new WeakMap<Track["patterns"], string>();
/** The FX slots that a step or note lock of the track switches on, as a list
 * ("delayMode,reverbMode"): the same list is the same string. */
function lockedSlots(track: Track) {
  const cached = lockedSwitches.get(track.patterns);
  if (cached !== undefined) return cached;
  const switched = (Object.keys(FX_SLOT_MODES) as FxSlot[]).filter((slot) => {
    const id = `fx.${slot}.bypass` as Param;
    return track.patterns.some((pattern) => [...pattern.steps, ...pattern.notes].some(({ locks }) => (locks?.[id] ?? 1) < .5));
  }).join();
  lockedSwitches.set(track.patterns, switched);
  return switched;
}
/** Parameters a slide moves gradually: continuous numbers, never choices,
 * whole-number settings or values sampled only when a note starts. */
const SLIDE_STEPPED = new Set<string>([...ENGINE_DISCRETE, ...FILTER_DISCRETE, ...DRUM_DISCRETE, ...ELEKTRON_DISCRETE]);
const slides = (id: string) => {
  const meta = PARAMETER_REGISTRY[id as Param];
  return !!meta && !meta.options && !meta.trigger && !SLIDE_STEPPED.has(id) && !/^fm\d(Wave|Mode)$/.test(id);
};
/** The parameters whose values differ between two patches. */
function patchDifferences(a: Patch, b: Patch) {
  const plugins = a.pluginValues !== b.pluginValues;
  return Object.keys(PARAMS).filter((id) => (plugins || !id.startsWith("plugin.")) && getParameter(a, id) !== getParameter(b, id));
}
function supportsSequenceLegato(p: Patch) {
  return p.voiceMode === "mono" && !isDrumEngine(p.engine) &&
    !["dnTone", "dnDrum", "utility", "techKick", "riser"].includes(p.engine) &&
    (!(p.engine === "sampler" || p.engine === "voice") || p.samplePlayback !== 1) &&
    (p.engine !== "voice" || p.voiceKeys !== 0 && p.voiceVocoder <= .001);
}
function sameVoiceGraph(a: Patch, b: Patch, keys: readonly string[]) {
  // Step locks clone patches. Continuous parameters can move the existing graph;
  // sampled voice parameters and changes to the source or routing need a new one.
  return a.engine === b.engine && recordedPiano(a) === recordedPiano(b) && a.engineVersion === b.engineVersion && a.voiceMode === b.voiceMode &&
    a.wave === b.wave && a.wave2 === b.wave2 && a.fmAlgorithm === b.fmAlgorithm &&
    a.excitation === b.excitation && a.sampleId === b.sampleId && a.sample === b.sample &&
    a.sampleLoop === b.sampleLoop && a.grainSampleId === b.grainSampleId && a.voiceBank === b.voiceBank &&
    (!playsTables(a) || a.wtTable === b.wtTable) &&
    a.modVersion === b.modVersion && a.mods === b.mods &&
    !keys.some((id) => id !== "glide" && id !== "accent" &&
      PARAMETER_REGISTRY[id as Param].scope === "voice" && PARAMETER_REGISTRY[id as Param].trigger);
}
/** `to`, with the sliding parameters at `x` (0…1) of the way from `from`;
 * log-scaled ones move evenly in octaves or decades. */
function slidePatch(from: Patch, to: Patch, keys: readonly string[], x: number): Patch {
  const values: Partial<Numbers> = {};
  for (const id of keys) {
    if (!slides(id)) continue;
    const a = getParameter(from, id), b = getParameter(to, id);
    values[id as Param] = PARAMETER_REGISTRY[id as Param].scale === "log" && a > 0 && b > 0 ? a * (b / a) ** x : a + (b - a) * x;
  }
  return setParameters(to, values);
}
/** Slide sub-steps: at least 12 ms apart, at most 16 per step. */
const slideSteps = (seconds: number) => Math.max(1, Math.min(16, Math.floor(seconds / .012)));

/** Longest scheduling gap, in seconds, the transport works off in time. */
const MAX_CATCH_UP = 10;
/** Two times on the beat that differ by less are the same one (rounding). */
const SAME_TIME = 1e-5;
/** Voice limits, including voices in their release phase. */
export const MAX_TRACK_VOICES = 8;
/** Decoded imports the project does not use that stay cached, in bytes. */
const SPARE_SAMPLE_BYTES = 64 * 1024 * 1024;
export const MAX_VOICES = 24;
/** How many repetitions of a note ring at once while REPEAT plays it. */
const MAX_REPETITIONS = 3;
/** Factory samples that stay in memory at least (about 0.5 MB each). Making
 * one takes up to 0.13 s on the main thread: never while notes are planned. */
const MIN_BUILTINS = 40;

/** Voice pan spread: positions of the notes held together, the first one in
 * the middle, the next ones alternately left and right. */
const PAN_SPREAD_SLOTS = [0, -1, 1, -.5, .5, -.75, .75, -.25, .25];
/** The amplifier envelope of a patch: ADSR with hold and curves. */
type AmpShape = Envelope & { hold: number; attackCurve: number; decayCurve: number; releaseCurve: number };
const ampShape = (p: Patch): AmpShape => ({
  attack: p.attack, decay: p.decay, sustain: p.sustain, release: p.release,
  hold: p.ampHold, attackCurve: p.ampAttackCurve, decayCurve: p.ampDecayCurve, releaseCurve: p.ampReleaseCurve,
});
/** Hold in seconds: its lowest setting is off (as in ampEnvelope). */
const holdTime = (e: AmpShape) => e.hold > .0011 ? e.hold : 0;
/** Held level `elapsed` seconds after the note start (ampEnvelope). */
function envelopeAt(e: AmpShape, elapsed: number) {
  return Math.max(EPS, ampEnvelope(e.attack, e.decay, e.sustain, e.release, Math.max(0, elapsed), Infinity,
    e.hold, e.attackCurve, e.decayCurve, e.releaseCurve));
}
const filterEnvelopeAt = filterFrequencyAt;
// Curve zero uses the original ramp endpoints exactly. Curved segments use
// scheduled ramps, which can safely be interrupted by note-off/legato.
function scheduleFilterAD(param: AudioParam, p: Patch, origin: number, now = origin, hz = true, scale = 1) {
  const elapsed = Math.max(0, now - origin), levels = filterLevels(p);
  if (now === origin) param.setValueAtTime(hz ? p.cutoff : EPS, now);
  const segment = (from: number, duration: number, curve: number, a: number, b: number) => {
    if (elapsed >= from + duration) return;
    const begin = Math.max(0, (elapsed - from) / duration), count = curve === 0 ? 1 : 48;
    for (let i = 1; i <= count; i++) {
      const x = begin + (1 - begin) * i / count, v = filterCurve(x, curve);
      const value = hz ? a * (b / a) ** v : Math.max(EPS, (a + (b - a) * v) * scale);
      if (hz) param.exponentialRampToValueAtTime(value, origin + from + x * duration);
      else param.linearRampToValueAtTime(value, origin + from + x * duration);
    }
  };
  segment(0, p.filterAttack, p.filterAttackCurve, hz ? levels.base : 0, hz ? levels.peak : 1);
  segment(p.filterAttack, p.filterDecay, p.filterDecayCurve, hz ? levels.peak : 1, hz ? levels.sustain : p.filterSustain);
}
function scheduleFilterRelease(param: AudioParam, p: Patch, at: number, held: number, hz = true) {
  holdParameter(param, at, held, hz, true);
  if (hz && p.filterReleaseCurve === 0) { param.setTargetAtTime(p.cutoff, at, Math.max(.005, p.filterRelease / 4)); return; }
  if (!hz && p.filterReleaseCurve === 0) { param.linearRampToValueAtTime(0, at + p.filterRelease); return; }
  for (let i = 1; i <= 64; i++) {
    const x = i / 64;
    const value = hz ? filterReleaseFrequencyAt(p, held, p.filterRelease * x) : filterAdsrReleaseAt(p, held, p.filterRelease * x);
    param.linearRampToValueAtTime(value, at + p.filterRelease * x);
  }
  if (hz) param.setTargetAtTime(p.cutoff, at + p.filterRelease, Math.max(.005, p.filterRelease / 4));
}
/** Attack, hold and decay of the amplifier from `now` on, for a note that
 * started at `origin` (later for a paraphonic key joining a held chord);
 * `fresh` starts the note from silence. Straight phases are single linear
 * ramps, exactly the original envelope; curved phases are 48 ramp points,
 * like the filter envelope's. */
function scheduleEnvelope(param: AudioParam, e: AmpShape, origin: number, scale = 1, now = origin, fresh = true) {
  const elapsed = Math.max(0, now - origin), hold = holdTime(e);
  if (fresh) param.setValueAtTime(EPS, origin);
  const segment = (from: number, duration: number, curve: number, a: number, b: number) => {
    if (duration <= 0 || elapsed >= from + duration) return;
    const begin = Math.max(0, (elapsed - from) / duration), count = curve === 0 ? 1 : 48;
    for (let i = 1; i <= count; i++) {
      const x = begin + (1 - begin) * i / count;
      param.linearRampToValueAtTime(Math.max(EPS, (a + (b - a) * ampEnvelopeBend(x, curve)) * scale), origin + from + x * duration);
    }
  };
  segment(0, e.attack, e.attackCurve, 0, 1);
  segment(e.attack, hold, 0, 1, 1);
  segment(e.attack + hold, e.decay, e.decayCurve, 1, e.sustain);
}
/** The curve of ampEnvelope (and of the filter envelope). */
const ampEnvelopeBend = (x: number, curve: number) => {
  const k = Math.max(-100, Math.min(100, curve)) * .06;
  return Math.abs(k) < .00001 ? x : Math.expm1(k * x) / Math.expm1(k);
};
/** Amp gain below which a releasing voice is inaudible (−80 dB). */
const RELEASE_FLOOR = 1e-4;
/** How long the amp release of scheduleAmpRelease stays above RELEASE_FLOOR:
 * a voice ends there instead of at EPS (−100 dB), so long releases hold
 * fewer voices. Exact for the exponential ramp; for a bent release the first
 * of its 64 points at or below the floor. */
function audibleRelease(from: number, length: number, curve: number) {
  const level = Math.max(EPS, from);
  if (level <= RELEASE_FLOOR) return 0;
  const share = Math.log(level / RELEASE_FLOOR) / Math.log(level / EPS);
  if (curve === 0) return length * share;
  for (let i = 1; i <= 64; i++) if (ampEnvelopeBend(i / 64, curve) >= share) return length * i / 64;
  return length;
}
/** Release from `from` (the held level) to silence over `length` seconds:
 * curve 0 is the original exponential ramp, other curves bend its decibel
 * course (ampEnvelope). */
function scheduleAmpRelease(param: AudioParam, at: number, from: number, length: number, curve: number) {
  if (curve === 0) { param.exponentialRampToValueAtTime(EPS, at + length); return; }
  const level = Math.max(EPS, from);
  for (let i = 1; i <= 64; i++) {
    const x = i / 64;
    param.linearRampToValueAtTime(Math.max(EPS, level * (EPS / level) ** ampEnvelopeBend(x, curve)), at + length * x);
  }
}
/** LFOs that native nodes reproduce: FREE LFOs read the track clock's phase
 * through a WaveShaper with the waveform, TRIG LFOs are oscillators started
 * at the note. Only continuous shapes (sine, triangle) qualify: the control
 * kernel smooths every modulation by 3 ms against clicks, which matters for
 * jumps only; an IIRFilterNode would cost milliseconds per note to create.
 * Delays, fades, slew, one-shot and hold modes, discontinuous or random
 * shapes and tempo-synced TRIG LFOs keep the control worklet. */
function nativeLfo(l: Lfo, clock: boolean) {
  if (l.delay || l.fade || l.fadeOut || l.slew || l.skew || (l.shape !== "sine" && l.shape !== "triangle")) return false;
  if (l.mode === "free") return clock;
  return l.mode === "trig" && !l.sync && !l.polarity;
}
const NATIVE_SOURCES = new Set<string>(["lfo1", "lfo2", "lfo3", "velocity", "accent", "keytrack", "modwheel", "filterEnv"]);
/** Matrix-v1 destinations that the control kernel clamps but the native path
 * does not (registry parameters use a clamping control in both paths).
 * Panning needs no entry: the StereoPannerNode clamps identically. */
const CLAMPED_TARGETS: Record<string, (p: Patch) => { base: number; min: number; max: number; scale: number }> = {
  cutoff: (p) => ({ base: p.cutoff, min: 20, max: 20000, scale: Math.min(6000, p.cutoff * 2) }),
  amplitude: () => ({ base: 1, min: 0, max: 2, scale: 0.66 }),
  pitch: () => ({ base: 0, min: -1200, max: 1200, scale: 1200 }),
};
/** Whether a voice can run its version-1 matrix on native nodes, i.e. with
 * exactly the result of the control worklet. LFO routes additionally require
 * that the clamped destinations can never reach their limits. */
function nativeMatrix(p: Patch, clock: boolean, velocity: number, accent: number) {
  if (p.modVersion !== 1) return false;
  const routes = p.mods.filter((r) => Math.abs(r.amount) >= 0.0001);
  if (!routes.some((r) => /^lfo[1-3]$/.test(r.source))) return true;
  if (p.engine === "granular") return false;
  const reach: Record<string, number> = {};
  for (const r of routes) {
    if (!NATIVE_SOURCES.has(r.source) || (r.curve && r.curve !== "linear") || /^lfo\.|^random|^modEnv|^macro/.test(r.target)) return false;
    const lfo = /^lfo([1-3])$/.exec(r.source);
    if (lfo && !nativeLfo(p.lfos[+lfo[1] - 1], clock)) return false;
    const peak = lfo ? Math.abs(p.lfos[+lfo[1] - 1].depth) : r.source === "velocity" ? velocity : r.source === "accent" ? accent : r.source === "keytrack" ? 67 / 36 : 1;
    reach[r.target] = (reach[r.target] ?? 0) + Math.abs(r.amount) * peak;
  }
  for (const [target, amount] of Object.entries(reach)) {
    const range = CLAMPED_TARGETS[target]?.(p);
    if (range && (range.base - amount * range.scale < range.min || range.base + amount * range.scale > range.max)) return false;
  }
  return true;
}
const NATIVE_V2_TARGETS: Record<string, { min: number; max: number; scale: number }> = {
  amplitude: { min: 0, max: 2, scale: 1 },
  pitch: { min: -1200, max: 1200, scale: 1200 },
  pan: { min: -1, max: 1, scale: 1 },
};
/** v2 adds the clamped delta around the patch base. Only use direct
 * AudioParam connections when that clamp is redundant or identical. */
function nativeVoiceMatrix(p: Patch, clock: boolean, velocity: number, accent: number, panOffset: number) {
  if (p.voiceMode === "para" || p.engine === "granular") return false;
  let pitchReach = 0, ampReach = 0;
  for (const { source, target, amount, curve } of p.mods) {
    const meta = PARAMETER_REGISTRY[target as Param];
    // FX routes have their own processor. The voice kernel still reads every
    // nonzero voice route, including amounts below the v1 graph's threshold.
    if (!amount || meta?.scope === "fx") continue;
    if (!NATIVE_SOURCES.has(source) || source === "filterEnv" || (curve && curve !== "linear") || meta?.scope === "generator") return false;
    const lfo = /^lfo([1-3])$/.exec(source);
    const lfoSettings = lfo ? p.lfos[+lfo[1] - 1] : undefined;
    if (lfoSettings && !nativeLfo(lfoSettings, clock)) return false;
    if (MOD_TARGETS[target].trigger) continue;
    if (target === "pan") {
      // Voice spread is added after the kernel clamps around patch pan.
      if (panOffset !== 0) return false;
    } else if (target === "pitch" || target === "amplitude") {
      const peak = lfoSettings ? Math.abs(lfoSettings.depth) : source === "velocity" ? velocity
        : source === "accent" ? accent : source === "keytrack" ? 67 / 36 : 1;
      if (target === "pitch") pitchReach += Math.abs(amount) * peak;
      else ampReach += Math.abs(amount) * peak;
    } else {
      if (!meta || meta.scale !== "linear" || meta.evaluation === "grain") return false;
      const base = getParameter(p, target);
      if (!(base >= meta.min && base <= meta.max && meta.max > meta.min)) return false;
    }
  }
  return pitchReach <= 1 && ampReach <= 1;
}
/** Waveform of a FREE LFO over the clock's phase fraction (WaveShaper input
 * 0…1; negative inputs do not occur). 4096 points per cycle. */
function lfoCurve(l: Lfo) {
  const size = 8193, curve = new Float32Array(size), offset = ((l.phase ?? 0) % 360) / 360;
  for (let i = 0; i < size; i++) {
    const v = (i * 2) / (size - 1) - 1;
    const bipolar = lfoValue(l.shape, (v < 0 ? v + 1 : v) + offset, 1, l.pulseWidth ?? 0.5, l.skew ?? 0, 0);
    curve[i] = l.polarity ? (bipolar + 1) / 2 : bipolar;
  }
  return curve;
}
const lfoCurveKey = (l: Lfo) => [l.shape, l.pulseWidth ?? 0.5, l.skew ?? 0, (l.phase ?? 0) % 360, l.polarity ?? 0].join("|");
/** Oscillator wave of a TRIG LFO, starting at `phase` (cycles). */
function lfoWave(c: Context, shape: Lfo["shape"], phase: number) {
  const harmonics = shape === "sine" ? 1 : 2047, real = new Float32Array(harmonics + 1), imag = new Float32Array(harmonics + 1);
  if (shape === "sine") {
    real[1] = Math.sin(2 * Math.PI * phase);
    imag[1] = Math.cos(2 * Math.PI * phase);
  } else
    // 1 - 4|x - 1/2| = -(8/pi^2) * sum over odd n of cos(2 pi n x) / n^2.
    for (let n = 1; n <= harmonics; n += 2) {
      const k = 8 / (Math.PI * Math.PI * n * n);
      real[n] = -k * Math.cos(2 * Math.PI * n * phase);
      imag[n] = k * Math.sin(2 * Math.PI * n * phase);
    }
  return c.createPeriodicWave(real, imag, { disableNormalization: true });
}
/** Drive curves are immutable and reused: a WaveShaper copies its curve. */
const distortionCurves = new Map<number, Float32Array<ArrayBuffer>>();
function distortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const cached = distortionCurves.get(amount);
  if (cached) return cached;
  const curve = makeDistortionCurve(amount);
  distortionCurves.set(amount, curve);
  if (distortionCurves.size > 64) distortionCurves.delete(distortionCurves.keys().next().value!);
  return curve;
}
function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(2048),
    k = amount * 70;
  for (let i = 0; i < curve.length; i++) {
    const x = (i * 2) / (curve.length - 1) - 1;
    curve[i] = amount < 0.001 ? x : Math.tanh(x * (1 + k)) / Math.tanh(1 + k);
  }
  return curve;
}
/** The layer budget a voice counts against when a new one starts (FM, drum
 * and machine voices as before; worklet voices whose unison layers each run
 * a processor of their own). Native voices have none. */
type LayerClass = "fm" | "drums" | "elektron" | "worklet" | undefined;
const layerClasses = new WeakMap<Patch, LayerClass>();
function layerClass(p: Patch): LayerClass {
  if (p.engine === "fm") return "fm";
  if (isDrumEngine(p.engine)) return "drums";
  // A recorded piano runs no machine: it has limits of its own.
  if (recordedPiano(p)) return undefined;
  if (isElektronEngine(p.engine)) return "elektron";
  if (p.engine === "sampler") return "worklet";
  if (!["subtractive", "wavetable", "additive", "ring", "physical"].includes(p.engine)) return undefined;
  if (!layerClasses.has(p)) layerClasses.set(p, needsEngineWorklet(p) ? "worklet" : undefined);
  return layerClasses.get(p);
}
/** How long the start of a live engine waits for the recordings of the pianos, ms. */
const GRAND_PATIENCE = 1500;
/** Frames a WaveShaperNode with oversample "2x" delays its signal (Chromium). */
const SHAPER_2X_LATENCY = 128;
/** The identity curve: clips at ±1 like every drive curve. */
const CLIP_CURVE = new Float32Array([-1, 1]);
/**
 * The native pre-filter drive of a voice (drive routes use the drive worklet
 * instead). The 2× oversampled WaveShaper delays the signal by 128 frames.
 * While its curve is the identity (Drive 0) a DelayNode of that length and a
 * WaveShaper without oversampling, which keeps the curve's clipping at ±1,
 * stand in for it: same timing for a fraction of the cost. Only the clipped
 * peaks differ (not band-limited). In the post position the path is muted, so
 * nothing runs on it until the position changes. A live edit or lock that
 * needs the shaper on a sounding voice fades it in once its latency is filled.
 */
class PreDrive {
  private shaper?: WaveShaperNode;
  private delay?: DelayNode;
  private delayGain?: GainNode;
  private clip?: WaveShaperNode;
  private readonly nodes: AudioNode[] = [];
  constructor(private readonly context: Context, private readonly input: AudioNode, private readonly output: AudioNode) {}
  set(sound: Patch, at: number, fresh: boolean) {
    const c = this.context, amount = sound.drive * .2, curve = distortionCurve(amount);
    if (this.shaper) { this.shaper.curve = curve; return; }
    if (sound.drivePosition >= .5) return;
    if (amount < .001) {
      if (this.delay) return;
      this.delay = c.createDelay(SHAPER_2X_LATENCY * 2 / c.sampleRate);
      this.delay.delayTime.value = SHAPER_2X_LATENCY / c.sampleRate;
      this.clip = c.createWaveShaper();
      this.clip.curve = CLIP_CURVE;
      this.delayGain = c.createGain();
      this.input.connect(this.delay).connect(this.clip).connect(this.delayGain).connect(this.output);
      this.nodes.push(this.delay, this.clip, this.delayGain);
      return;
    }
    const shaper = this.shaper = c.createWaveShaper();
    shaper.curve = curve;
    shaper.oversample = "2x";
    this.nodes.push(shaper);
    if (fresh || !this.delay) { this.input.connect(shaper).connect(this.output); return; }
    const gain = c.createGain(), from = Math.max(at, c.currentTime + .03);
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(1, from + .01);
    this.delayGain!.gain.setValueAtTime(1, from);
    this.delayGain!.gain.linearRampToValueAtTime(0, from + .01);
    this.input.connect(shaper).connect(gain).connect(this.output);
    this.nodes.push(gain);
  }
  dispose() { for (const node of this.nodes) node.disconnect(); this.nodes.length = 0; }
}
function builtInSample(ctx: Context) {
  const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate),
    d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) {
    const t = i / ctx.sampleRate;
    d[i] =
      (0.5 *
        Math.sin(
          2 * Math.PI * 261.6256 * t + 1.7 * Math.sin(2 * Math.PI * 0.7 * t),
        ) +
        0.2 * Math.sin(2 * Math.PI * 523.251 * t) +
        0.15 * Math.sin(2 * Math.PI * 785 * t)) *
      Math.min(1, t * 20) *
      Math.min(1, (2 - t) * 10);
  }
  return b;
}

function sameFieldsExcept<T extends object>(before: T, after: T, ...ignored: (keyof T)[]) {
  if (before === after) return true;
  const keys = (value: T) => (Object.keys(value) as (keyof T)[]).filter(key => !ignored.includes(key));
  const beforeKeys = keys(before), afterKeys = keys(after);
  return beforeKeys.length === afterKeys.length &&
    beforeKeys.every(key => Object.hasOwn(after, key) && Object.is(before[key], after[key]));
}

/** Match only state edits. Version metadata may follow a state edit in the
 * same slot, while a new plugin or changed manifest values need full sync. */
function onlyMasterPluginStateChanged(before: MasterFx, after: MasterFx) {
  if (!sameFieldsExcept(before, after, "resonator", "sends")) return false;
  let changed = !Object.is(before.resonator?.state, after.resonator?.state);
  if (!changed && before.resonator?.version !== after.resonator?.version) return false;
  for (const [index, send] of before.sends.entries()) {
    const next = after.sends[index];
    if (!sameFieldsExcept(send, next, "plugin")) return false;
    if (send.plugin === next.plugin) continue;
    if (!send.plugin || !next.plugin || !sameFieldsExcept(send.plugin, next.plugin, "state", "version")) return false;
    if (!Object.is(send.plugin.state, next.plugin.state)) changed = true;
    else if (send.plugin.version !== next.plugin.version) return false;
  }
  return changed;
}

export class SynthEngine {
  private observedModulationTrack:number|null=null;
  private lfoClocks=new Map<number,Modulator>();
  private offlineGrains:(()=>void)[]=[];
  finishScheduling(){const plans=this.offlineGrains;this.offlineGrains=[];for(const plan of plans)plan();}
  private attackSerial=Array(TRACK_COUNT).fill(0) as number[];
  private clockSink?:GainNode;
  resetLfoClocks(at:number,track?:number){
    for(const [id,clock]of this.lfoClocks)if(track===undefined||id===track){clock.resetClock(at);this.attackSerial[id]=0;}
    this.voiceCounters.forEach((counts,id)=>{if(track===undefined||id===track)counts.clear();});
    this.buses.forEach((bus,id)=>{if(track===undefined||id===track)bus.alignModulation(at);});
    if(track===undefined)this.masterProcessor.align(at);
  }
  /** Export: the master compressor is open from `at` on. */
  openMaster(project:Project,at:number){this.masterProcessor.openCompressor(project.masterFx,at);}
  /** Tempo-related effects and plugins start on beat 1 at `at`. */
  alignEffects(at:number){for(const bus of this.buses)bus.alignModulation(at);this.masterProcessor.align(at);}
  /** The master's resonator slot (its plugin window reads and commands it). */
  get masterResonator(){return this.masterProcessor.resonator;}
  /** A plugin of the master (resonator slot, Send 1/2) for its window. */
  masterPlugin(target:MasterPluginTarget){return this.masterProcessor.pluginTarget(target);}
  /** The effect plugin of a track's Track FX slot, for its window. */
  trackPlugin(track:number,slot:FxSlot){return this.buses[track]?.pluginTarget(slot);}
  private trackKeys=new Map<number,string>();
  /** Root and scale of the pattern a track plays, for effect plugins. */
  setTrackScale(track:number,scale:ScaleConfig|undefined,at:number){
    const key=scale?.enabled?{root:scale.root,intervals:SCALES[scale.name].intervals}:null,signature=JSON.stringify(key);
    if(this.trackKeys.get(track)===signature)return;
    this.trackKeys.set(track,signature);this.buses[track]?.effectScale(key,at);
  }
  readonly context: Context;
  readonly analyser: AnalyserNode;
  readonly master: GainNode;
  private limiter: MasterLimiter;
  private mixInput: GainNode;
  private masterProcessor: MasterProcessor;
  private sharedFx: SharedFxPool;
  private builtins = new Map<string, AudioBuffer>();
  private builtinLimit = MIN_BUILTINS;
  /** DA_VOICE: the region buffers notes play (cut from decoded takes, keyed
   * by take and region), and the take-cycle counter of each track. */
  private voiceRegions = new Map<string, AudioBuffer>();
  /** Identity of each decoded take for the region keys (two takes may have
   * the same length and marks but different sound). */
  private voiceTakeIds = new WeakMap<AudioBuffer, number>();
  private voiceTakeSerial = 0;
  private voiceCounters = Array.from({ length: TRACK_COUNT }, () => new Map<string, number>());
  private regionPreview?: { source: AudioBufferSourceNode; gain: GainNode };
  /** Counts preview requests and stops: a decode that ends after a newer
   * request or a stop starts nothing. */
  private regionRequest = 0;
  /** Plugins whose worklet failed to load in this context (see prepare). */
  readonly failedPlugins = new Set<string>();
  /** Tech Kick factory one-shots: 24 short buffers (about 1.5 MB at 48 kHz if all are used), kept for the context. */
  private techBuiltins = new Map<string, AudioBuffer>();
  private reversed = new WeakMap<AudioBuffer, AudioBuffer>();
  readonly buses: Bus[] = [];
  private voices: Voice[] = [];
  private cleanupTimers = new Set<number>();
  private sampleCache = new Map<string, AudioBuffer>();
  private sampleLoads = new Map<string, Promise<AudioBuffer>>();
  private trackPatches: (Patch | undefined)[] = [];
  /** End of the last removed voice per track, see trackSignalEnd(). */
  private lastVoiceEnd: number[] = [];
  private trackTempos: (number | undefined)[] = [];
  /** Gain of each track's fader (see Track.fader). It scales the bus level
   * control, which also feeds the shared sends (see createBus), so the
   * shared delay and reverb follow the fader like mute. */
  private faders: (number | undefined)[] = [];
  /** When each bus level was first set, see updateTrack(). */
  private levelSince: (number | undefined)[] = [];
  private project?: Project;
  private preparation?: { project: Project; promise: Promise<void> };
  private filtersReady = false;
  combAvailable = false;
  private disposed = false;
  previewTrack: number | null = null;
  private audible = Array(TRACK_COUNT).fill(true) as boolean[];
  private defaultSample: AudioBuffer;
  private noise: AudioBuffer;
  private wheel = 0;
  get modwheel() {
    return this.wheel;
  }
  set modwheel(value: number) {
    this.wheel = clamp(value, 0, 1);
    for (const bus of this.buses) bus.effectExpression("wheel",this.wheel,this.context.currentTime);
    for(const voice of this.voices){if(voice.modulator)voice.modulator.expression("wheel",this.wheel);else voice.control?.expression("wheel",this.wheel,this.context.currentTime);}
    for(const clock of this.lfoClocks.values())clock.expression("wheel",this.wheel);
    for(const stage of this.grandStages.values())stage.filter.expression("wheel",this.wheel,this.context.currentTime);
    for (const voice of this.voices)
      for (const param of voice.modwheelParams)
        if (voice.basePatch.modVersion === 2) param.setValueAtTime(this.wheel, Math.max(voice.time, this.context.currentTime));
        else param.setTargetAtTime(this.wheel, this.context.currentTime, 0.015);
  }
  bends = Array(TRACK_COUNT).fill(0) as number[];
  private attacks: PitchAttack[][] = Array.from({ length: TRACK_COUNT }, () => []);
  /** Per track that has played it: the parts of the grand its keys share. */
  private grandStages = new Map<number, GrandStage>();
  /** The pedal of each track's grand as last planned. */
  private grandPedals = new Map<number, number>();
  private sustained?: number;
  /** Rings: the next voice's place in the track's round robin (odd / even output). */
  private ringsSlots = Array(TRACK_COUNT).fill(0) as number[];
  private monoHeld: { note: number; velocity: number; patch: Patch }[][] =
    Array.from({ length: TRACK_COUNT }, () => []);
  tempo = 118;
  private voiceSerial=0;
  pressures=Array(TRACK_COUNT).fill(0) as number[];
  constructor(context: Context, samples?: Map<string, AudioBuffer>) {
    this.context = context;
    if (samples) this.sampleCache = samples;
    this.master = context.createGain();
    this.master.gain.value = 0.7;
    this.mixInput = context.createGain();
    this.masterProcessor = new MasterProcessor(
      context,
      this.mixInput,
      this.master,
    );
    this.limiter = new MasterLimiter(context);
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    this.master.connect(this.limiter.input);
    this.limiter.output.connect(this.analyser);
    this.analyser.connect(context.destination);
    this.defaultSample = builtInSample(context);
    this.noise = context.createBuffer(
      1,
      context.sampleRate * 2,
      context.sampleRate,
    );
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.sharedFx = new SharedFxPool(context, this.mixInput);
    for (let i = 0; i < TRACK_COUNT; i++) this.buses.push(this.createBus(i));
  }
  /** From when the send of `track` into a shared instance at `slot` carries no
   * more signal: its voices have ended and the effects before that slot (the
   * shared effect is the last switched-on one) have rung out. The bound is
   * conservative, so another track's sound is never cut, see SharedFxPool. */
  private trackSignalEnd(track: number, slot: FxSlot) {
    let end = this.lastVoiceEnd[track] ?? -Infinity;
    for (const voice of this.voices) if (voice.track === track) end = Math.max(end, voice.end);
    if (end === -Infinity || end === Infinity) return end;
    const patch = this.trackPatches[track];
    if (!patch) return Infinity;
    return end + effectTail({ ...patch, fxEnabled: { ...patch.fxEnabled, [slot]: false } }, this.tempo);
  }
  private createBus(track: number): Bus {
    const c = this.context,
      input = c.createGain(),
      level = c.createGain(),
      levelControl = c.createConstantSource(),
      pan = c.createStereoPanner();
    level.gain.value = 0;
    const duck = c.createGain();
    levelControl.connect(duck).connect(level.gain);
    levelControl.start();
    const paraFilter = new VoiceFilter(c),
      paraAmp = c.createGain();
    paraFilter.connect(paraAmp).connect(input);
    paraAmp.gain.value = 0;
    level.connect(pan).connect(this.mixInput);
    let meter: Bus["meter"];
    if (!("startRendering" in c)) {
      const splitter = c.createChannelSplitter(2);
      const channels: [AnalyserNode, AnalyserNode] = [c.createAnalyser(), c.createAnalyser()];
      // Connected only while a visible display reads the meters, see acquireMeters().
      if (this.meterUsers > 0) pan.connect(splitter);
      channels.forEach((channel, index) => {
        channel.fftSize = 256;
        splitter.connect(channel, index);
      });
      meter = { splitter, channels };
    }
    const signalEnd = (slot: FxSlot) => this.trackSignalEnd(track, slot);
    const sends = this.masterProcessor.sends.map((bus) => {
      const send = c.createGain();
      send.gain.value = 0;
      pan.connect(send).connect(bus);
      return send;
    }) as [GainNode, GainNode];
    // Track modulation drives both sends and strip controls outside the rack.
    const rackInput = c.createGain(), rackOutput = c.createGain();
    const rack = new EffectRack(c, rackInput, rackOutput, { pool: this.sharedFx, level: duck, signalEnd },
      (id) => id === "send1" ? [sends[0].gain] : id === "send2" ? [sends[1].gain] : strip.targets(id));
    const strip = new ChannelStrip(c, input, rackInput, rackOutput, level,
      (id, param, connected) => rack.setExternalTarget(id, param, connected));
    return Object.assign(rack, {
      sends,
      strip,
      input,
      duck,
      meter,
      paraFilter,
      paraAmp,
      level,
      levelControl,
      pan,
      paraStart: 0,
      paraPatch: null as Patch | null,
      paraVelocity:1,
      paraAmpScale: 1,
    });
  }
  trackMeter(track: number) {
    return this.buses[track]?.meter?.channels;
  }
  trackStrip(track: number) {
    return this.buses[track]?.strip;
  }
  /** FREE LFO waveforms per track, read from the shared clock's phase. */
  private lfoTaps = new Map<string, { shaper: WaveShaperNode; users: number }>();
  private clockTaps = new Map<number, { clock: AudioWorkletNode; splitter: ChannelSplitterNode; users: number }>();
  private freeLfoTap(track: number, index: number, lfo: Lfo) {
    const c = this.context, key = `${track}|${index}|${lfoCurveKey(lfo)}`;
    let tap = this.lfoTaps.get(key);
    if (!tap) {
      let split = this.clockTaps.get(track);
      if (!split) {
        const clock = this.lfoClocks.get(track)!.acquire(), splitter = c.createChannelSplitter(7);
        clock.connect(splitter);
        split = { clock, splitter, users: 0 };
        this.clockTaps.set(track, split);
      }
      split.users++;
      const shaper = c.createWaveShaper();
      shaper.curve = lfoCurve(lfo);
      split.splitter.connect(shaper, index * 2);
      tap = { shaper, users: 0 };
      this.lfoTaps.set(key, tap);
    }
    tap.users++;
    const used = tap;
    let released = false;
    return {
      output: used.shaper as AudioNode,
      release: () => {
        if (released || --used.users > 0) { released = true; return; }
        released = true;
        this.lfoTaps.delete(key);
        used.shaper.disconnect();
        const split = this.clockTaps.get(track);
        if (!split) return;
        try { split.splitter.disconnect(used.shaper); } catch { /* Already detached. */ }
        if (--split.users > 0) return;
        this.clockTaps.delete(track);
        try { split.clock.disconnect(split.splitter); } catch { /* Clock already stopped. */ }
        split.splitter.disconnect();
        this.lfoClocks.get(track)?.releaseNode();
      },
    };
  }
  private lfoWaves = new Map<string, PeriodicWave>();
  /** Immutable oscillator waves, shared by all voices with the same setting
   * instead of being rebuilt on every note. */
  private waves = new Map<string, PeriodicWave>();
  private periodicWave(key: string, spectrum: () => { real: Float32Array<ArrayBuffer>; imag: Float32Array<ArrayBuffer> }) {
    let wave = this.waves.get(key);
    if (!wave) {
      const { real, imag } = spectrum();
      wave = this.context.createPeriodicWave(real, imag);
      this.waves.set(key, wave);
      if (this.waves.size > 64) this.waves.delete(this.waves.keys().next().value!);
    }
    return wave;
  }
  private cachedLfoWave(shape: Lfo["shape"], phase = 0) {
    const key = phase === 0 ? shape : `${shape}|${phase}`;
    let wave = this.lfoWaves.get(key);
    if (!wave) {
      wave = lfoWave(this.context, shape, phase);
      this.lfoWaves.set(key, wave);
      if (this.lfoWaves.size > 64) this.lfoWaves.delete(this.lfoWaves.keys().next().value!);
    }
    return wave;
  }
  private meterUsers = 0;
  /** Track meter analysers only run while a display uses them. Returns the
   * matching release function. */
  acquireMeters() {
    if (this.meterUsers++ === 0 && !this.disposed)
      for (const bus of this.buses) if (bus.meter) bus.pan.connect(bus.meter.splitter);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.meterUsers > 0 || this.disposed) return;
      for (const bus of this.buses) if (bus.meter) try { bus.pan.disconnect(bus.meter.splitter); } catch { /* Not connected. */ }
    };
  }
  private masterTaps?: MasterTaps;
  private masterTapUsers = 0;
  /** Master FX displays: analysers along the master chain, connected while
   * at least one display reads them. None during an offline render. */
  acquireMasterTaps(): { taps: MasterTaps; release: () => void } | undefined {
    if (this.disposed || "startRendering" in this.context) return undefined;
    const taps = this.masterTaps ??= new MasterTaps(this.context, {
      input: this.mixInput, output: this.limiter.output, limiter: this.limiter, ...this.masterProcessor.points,
    });
    if (this.masterTapUsers++ === 0) taps.connect();
    let released = false;
    return {
      taps,
      release: () => {
        if (released) return;
        released = true;
        if (--this.masterTapUsers > 0 || this.disposed) return;
        taps.disconnect();
      },
    };
  }
  /** Debug monitor (debug-monitor.ts): counters since the engine started and
   * a listener for single events. Both cost nothing while debug is off. */
  readonly debugCounters = { notes: 0, lateNotes: 0, maxLate: 0, cuts: 0 };
  debugListener?: (kind: "cut" | "late", detail: Record<string, unknown>) => void;
  /** Where the debug meters listen: the track mix before and after the master
   * chain, and every track's output. */
  debugTapPoints() {
    return { masterIn: this.mixInput as AudioNode, masterOut: this.limiter.output as AudioNode, tracks: this.buses.map((bus) => bus.pan as AudioNode) };
  }
  /** The engine's load right now, for the debug monitor. */
  debugStats() {
    const now = this.context.currentTime, perTrack = Array(TRACK_COUNT).fill(0) as number[];
    let held = 0, releasing = 0, layers = 0, sources = 0, nodes = 0;
    for (const voice of this.voices) {
      if (voice.end <= now) continue;
      perTrack[voice.track]++;
      if (voice.releaseAt > now) held++; else releasing++;
      if (isElektronEngine(voice.patch.engine) && !voice.grand) layers += elektronLayerCost(voice.patch);
      sources += voice.sources.length;
      nodes += voice.nodes.length;
    }
    let sampleBytes = 0;
    for (const buffer of [...this.sampleCache.values(), ...this.builtins.values(), ...this.techBuiltins.values()])
      sampleBytes += buffer.length * buffer.numberOfChannels * 4;
    return {
      voices: held + releasing, held, releasing, perTrack, machineLayers: layers, sources, voiceNodes: nodes,
      cleanupTimers: this.cleanupTimers.size, lfoClocks: this.lfoClocks.size,
      samples: this.sampleCache.size + this.builtins.size + this.techBuiltins.size, sampleMB: sampleBytes / 1048576,
      effects: this.effectStats,
      limiterReduction: this.limiter.reduction, compressorReduction: this.masterProcessor.points.compressor.reduction,
      ...this.debugCounters,
    };
  }
  /** Running effect graphs: per-track insert stages and shared send instances. */
  get effectStats() {
    return {
      insertStages: this.buses.reduce((sum, bus) => sum + bus.builtStages, 0),
      sharedInstances: this.sharedFx.size,
      stripNodes: this.buses.reduce((sum, bus) => sum + bus.strip.nodeCount, 0),
      stripAnalysers: this.buses.filter((bus) => bus.strip.spectrumAnalyser).length,
    };
  }
  /** The filter pad of the Performance view, on the whole mix before the
   * limiter. It exists only while the pad is away from its middle. */
  private mixFilter?: PerformanceFilter;
  setMixFilter(point: FilterPoint | null) {
    if (this.disposed || !point && !this.mixFilter) return;
    (this.mixFilter ??= new PerformanceFilter(this.context, this.master, this.limiter.input)).set(point);
  }
  /** Applies a state-only edit and keeps the latest project for later restores. */
  updateMasterPluginState(project: Project) {
    const previous = this.project;
    if (!previous || previous.masterFx === project.masterFx || !sameFieldsExcept(previous, project, "masterFx") ||
      !onlyMasterPluginStateChanged(previous.masterFx, project.masterFx)) return false;
    this.project = project;
    // Sample and worklet preparation depends on the same tracks and plugin IDs.
    if (this.preparation?.project === previous) this.preparation.project = project;
    this.masterProcessor.updatePluginStates(project.masterFx);
    return true;
  }
  update(project: Project) {
    const previous = this.project;
    this.project = project;
    if (this.tempo !== project.tempo) {
      // Voices that count in beats follow the new tempo: a Siren & Riser
      // still reaches its peak on the bar line it was started for, an
      // Acoustic Instruments tremolo keeps its note values.
      for (const voice of this.voices) if (voice.patch.engine === "tonal" && voice.patch.tonalMachine === 4 || voice.patch.engine === "riser" || voice.patch.engine === "acoustic") {
        for (const source of voice.sources) if (source instanceof EngineSource)
          source.setTempo(project.tempo, this.context.currentTime);
      }
    }
    this.tempo = project.tempo;
    // The compressor's sidechain hears a track's bus after its effects and fader.
    this.masterProcessor.setSidechain(this.buses[project.masterFx.sidechainSource]?.pan);
    this.masterProcessor.follow(project.masterFx, this.tempo);
    this.limiter.update(project.masterFx);
    this.master.gain.setTargetAtTime(
      project.master,
      this.context.currentTime,
      0.015,
    );
    // One time for all of it: the clock runs on meanwhile, and a switch passed
    // in between would find its bus closed for good.
    const now = this.context.currentTime, audible = this.heard(audibleTracks(project.tracks, this.previewTrack), now);
    for (const track of project.tracks) {
      const before = previous?.tracks[track.id];
      if (before && (track.mute && !before.mute || !audible[track.id] && this.audible[track.id] ||
        before.mode !== track.mode || before.patch.engine !== track.patch.engine || before.patch.engineVersion !== track.patch.engineVersion ||
        before.patch.voiceMode !== track.patch.voiceMode || before.patch.sample !== track.patch.sample || before.patch.sampleId !== track.patch.sampleId ||
        before.patch.grainSampleId !== track.patch.grainSampleId || before.patch.voiceBank !== track.patch.voiceBank ||
        playsTables(track.patch) && before.patch.wtTable !== track.patch.wtTable))
        this.releaseEndlessTrack(track.id);
    }
    project.tracks.forEach((t) => this.updateTrack(t, audible[t.id], now));
    if (this.context instanceof AudioContext) this.pruneSamples(project);
  }
  /** Decoded imports the project no longer uses (replaced samples, closed
   * projects) are dropped, except the latest up to SPARE_SAMPLE_BYTES: undo
   * or reloading a preset then finds them still decoded. Sounding voices
   * keep their own buffers. */
  private pruneSamples(project: Project) {
    const sounds = this.preparedTrackSounds(project);
    pruneWavetables(new Set(sounds.flatMap(({ patch }) => patch.wtTable ?? [])));
    const played = this.playedPianos(sounds);
    for (const model of RECORDED_MODELS) if (!played.includes(model)) releaseGrand(model);
    const used = new Set(sounds.flatMap(({ patch }) => patchSamplePayloads(patch)));
    let spare = 0;
    for (const [data, buffer] of [...this.sampleCache].reverse()) {
      if (used.has(data)) continue;
      spare += buffer.length * buffer.numberOfChannels * 4;
      if (spare > SPARE_SAMPLE_BYTES) this.sampleCache.delete(data);
    }
  }
  restore(project: Project) {
    this.trackPatches = [];
    this.update(project);
  }
  /** Mutes that change at a time ahead, on the beat (see Transport.launch):
   * the tracks heard from `at` on, in time order. The project follows once
   * that time is reached; until then these answer for it. */
  private switches: { at: number; audible: readonly boolean[] }[] = [];
  /** How far ahead of a switch its notes may start (microtiming). */
  private switchLead = 0;
  private heard(audible: boolean[], now: number) {
    const reached = this.switches.filter(({ at }) => at <= now).at(-1);
    return reached ? audible.map((on, i) => reached.audible[i] ?? on) : audible;
  }
  private audibleAt(track: number, when: number) {
    for (let i = this.switches.length - 1; i >= 0; i--)
      if (this.switches[i].at <= when + SAME_TIME) return this.switches[i].audible[track];
    return this.audible[track];
  }
  /** An opening bus is fully open before the first attack. */
  private opensAt(at: number) { return at - this.switchLead - .02; }
  private opening(track: number, when: number) {
    return this.switches.some(({ at, audible }) => audible[track] && when < at && when >= this.opensAt(at));
  }
  /** Set anew with every plan: an edit in between may change either side. */
  setSwitches(switches: { at: number; audible: readonly boolean[] }[], lead = 0) {
    const before = this.switches;
    if (!before.length && !switches.length) return;
    this.switches = switches;
    this.switchLead = lead;
    const course = (list: typeof switches, track: number) => list.map(({ at, audible }) => `${at}:${audible[track]}`).join();
    for (let track = 0; track < this.buses.length; track++)
      if (course(before, track) !== course(switches, track)) this.scheduleLevel(track, this.context.currentTime);
  }
  /** The switches heard by now become the state of their tracks, right before
   * the project follows. The buses are there already: nothing is written to
   * their levels, which would dent the attack that has just begun. */
  landSwitches() {
    const now = this.context.currentTime, audible = this.heard(this.audible, now);
    this.switches = this.switches.filter(({ at }) => at > now);
    audible.forEach((on, track) => {
      if (on === this.audible[track]) return;
      this.audible[track] = on;
      this.buses[track].setAudible(on, now);
      if (on) return;
      this.releaseEndlessTrack(track);
      this.cutSequenced(track, now);
    });
  }
  /** Ends the sequence's voices of a silent track, but for those already
   * planned for when it opens again. */
  private cutSequenced(track: number, at: number) {
    const opens = this.switches.find((next) => next.at > at && next.audible[track]);
    const until = opens ? this.opensAt(opens.at) : Infinity;
    for (const voice of this.voices)
      if (voice.track === track && voice.sequenced && voice.releaseAt > at && voice.time < until && !voice.stolen) this.cutVoice(voice, at);
  }
  /** The bus level from `t` on, with the switches still ahead. */
  private scheduleLevel(track: number, t: number, tau = .003) {
    const { offset } = this.buses[track].levelControl, fader = this.faders[track] ?? 1;
    offset.cancelScheduledValues(t);
    let audible = this.switches.filter(({ at }) => at <= t).at(-1)?.audible[track] ?? this.audible[track];
    offset.setTargetAtTime(audible ? fader : 0, t, tau);
    for (const next of this.switches) {
      if (next.at <= t || next.audible[track] === audible) continue;
      audible = next.audible[track];
      offset.setTargetAtTime(audible ? fader : 0, audible ? Math.max(t, this.opensAt(next.at)) : next.at, .003);
    }
  }
  /** The track being sampled: its reverb and delay run inside its bus, not
   * as shared sends, so the recording of the bus carries them. */
  private sampledTrack: number | null = null;
  /** Where sampling records: what is heard (after the master limiter) or a
   * track's bus after its effects and fader (a muted track records silence). */
  sampleTap(source: "master" | number): AudioNode {
    return source === "master" ? this.limiter.output : this.buses[source].pan;
  }
  /** Starts (track) or ends (null) sampling a track, see sampledTrack. The
   * effects switch between send and insert with their short crossfade. */
  setSampledTrack(track: number | null) {
    if (this.disposed || track === this.sampledTrack) return;
    const changed = [this.sampledTrack, track];
    this.sampledTrack = track;
    const t = this.context.currentTime;
    for (const id of changed) {
      if (id === null) continue;
      const current = this.project?.tracks[id];
      if (current) this.applySharing(current, t);
    }
  }
  /** The slots locks switch on, as last given to each bus (see lockedSlots). */
  private switchedSlots: (string | undefined)[] = [];
  /** The send policy last given to each bus, see applySharing(). */
  private sharing: (Partial<Record<FxSlot, boolean>> | undefined)[] = [];
  /** Which of the track's reverb/delay may run as a shared instance. The
   * output of a shared instance goes straight into the mix and its input is
   * taken behind the bus gain, so everything that has to hear or shape the
   * track's effect after its fader keeps the insert: sampling the track, the
   * Master FX sidechain listening to it, its sends into Master FX · Sends
   * (also those a lock opens, see sendPolicy) and ducking by another track,
   * which would otherwise lower only what enters a ringing tail. */
  private sharingPolicy(track: Track): Partial<Record<FxSlot, boolean>> {
    const project = this.project, p = track.patch;
    if (track.id === this.sampledTrack || p.send1 > 0 || p.send2 > 0) return NO_SHARING;
    if (p.strip.enabled && p.strip.position === "post" && (STRIP_MODULES.some(({ on }) => getParameter(p, on) >= .5) ||
      p.mods.some((route) => route.amount !== 0 && isStripSwitch(route.target)))) return NO_SHARING;
    if (project && (project.masterFx.sidechainSource === track.id || relationSources(project.tracks, track.id, "duck").length)) return NO_SHARING;
    return sendPolicy(track);
  }
  /** Sets the track's send policy. Returns whether it allows other slots
   * than before: the effects must then be updated to re-route, also when
   * the patch is unchanged (`reroute` does that with the current patch). */
  private applySharing(track: Track, at: number, reroute = true) {
    const policy = this.sharingPolicy(track), bus = this.buses[track.id], previous = this.sharing[track.id];
    if (!bus || previous === policy) return false;
    this.sharing[track.id] = policy;
    bus.setSendPolicy(policy);
    if (!!previous?.delayMode === !!policy.delayMode && !!previous?.reverbMode === !!policy.reverbMode) return false;
    const patch = this.trackPatches[track.id];
    if (reroute && patch) bus.updateEffects(patch, patch, at);
    return true;
  }
  private updateTrack(track: Track, audible: boolean, t: number) {
    const p = track.patch,
      b = this.buses[track.id],
      previous = this.trackPatches[track.id];
    const removedRoutes = previous && previous.mods !== p.mods ? removedModulationRoutes(previous.mods, p.mods) : undefined;
    const tempoChanged = this.trackTempos[track.id] !== this.tempo;
    // Locks, relations, the sidechain source or the send levels may change
    // the policy without a patch edit; a change re-routes the effects at once.
    // Slots that locks switch on changed: their stages must be there in time.
    const switched = lockedSlots(track), rebuilt = switched !== this.switchedSlots[track.id];
    if (rebuilt) { this.switchedSlots[track.id] = switched; b.setSwitchedSlots(switched ? switched.split(",") as FxSlot[] : []); }
    const rerouted = this.applySharing(track, t, false) || rebuilt;
    const fader = faderGain(track.fader);
    if (previous === p && this.audible[track.id] === audible && this.faders[track.id] === fader && !tempoChanged) {
      if (rerouted) b.updateEffects(p, p, t);
      return;
    }
    // Slide sub-steps not yet written carry the routes of their trig; they
    // take the edited matrix, or a deleted route would return with them.
    const slide = previous && previous.mods !== p.mods ? this.busSlides.get(track.id) : undefined;
    if (slide) for (const step of slide.steps) { step.patch = { ...step.patch, mods: p.mods }; step.previous = { ...step.previous, mods: p.mods }; }
    const levelled = previous?.level !== p.level || this.audible[track.id] !== audible || this.faders[track.id] !== fader;
    if (levelled) {
      b.levelControl.offset.cancelScheduledValues(t);
      // The first setting of a bus applies at once: an export starts its notes
      // right away and must not hear the default level glide away. A second
      // update at that instant (prepare() restores every track) cancelled
      // that value, so it sets it at once again.
      const since = this.levelSince[track.id];
      if (since === undefined || t <= since) {
        b.levelControl.offset.setValueAtTime(audible ? fader : 0, t);
        this.levelSince[track.id] = t;
      } else b.levelControl.offset.setTargetAtTime(audible ? fader : 0, t, 0.02);
    }
    b.setAudible(audible, t);
    this.audible[track.id] = audible;
    if (!audible) this.cutSequenced(track.id, t);
    this.faders[track.id] = fader;
    if (levelled && this.switches.length) this.scheduleLevel(track.id, t, .02);
    this.lfoClocks.get(track.id)?.update(p,t,false,removedRoutes);
    if (tempoChanged) this.lfoClocks.get(track.id)?.expression("tempo",this.tempo,t);
    if(previous?.pan!==p.pan||previous?.modVersion!==p.modVersion){b.pan.pan.cancelScheduledValues(t);b.pan.pan.setTargetAtTime(p.modVersion===2?0:p.pan,t,.02);}
    for (const [index, id] of [[0, "send1"], [1, "send2"]] as const)
      if (previous?.[id] !== p[id]) {
        const gain = b.sends[index].gain;
        gain.cancelScheduledValues(t);
        // The first setting applies at once, as the level above.
        if (previous === undefined) gain.setValueAtTime(p[id], t);
        else gain.setTargetAtTime(p[id], t, 0.02);
      }
    if (tempoChanged) b.effectExpression("tempo",this.tempo,t);
    const grand = this.grandStages.get(track.id);
    if (grand && p.engine === "keys") {
      grand.update(p, t, "edit", previous?.engine === "keys" ? previous : undefined);
      if (tempoChanged) grand.filter.expression("tempo", this.tempo, t);
      if (this.voices.some((v) => v.track === track.id && v.grand)) grand.filter.set(p, t, true);
      if (previous?.kyPedal !== p.kyPedal) this.moveGrandPedal(track.id, p.kyPedal, t);
    } else if (grand && !this.voices.some((v) => v.track === track.id && v.grand) && (this.lastVoiceEnd[track.id] ?? 0) + 4 < t) this.dropGrandStage(track.id);
    b.strip.update(p, t, t === 0 || previous === undefined);
    b.updateEffects(p, previous, t, removedRoutes);
    if (this.filtersReady && p.voiceMode === "para")
      b.paraFilter.update(p, previous, t);
    if (p.voiceMode === "para" && previous?.resonance !== p.resonance) {
      b.paraFilter.Q.cancelScheduledValues(t);
      b.paraFilter.Q.setTargetAtTime(p.resonance, t, 0.025);
    }
    if (p.voiceMode === "para" && previous?.cutoff !== p.cutoff) {
      b.paraFilter.frequency.cancelScheduledValues(t);
      b.paraFilter.frequency.setTargetAtTime(p.cutoff, t, 0.025);
    }
    for (const voice of this.voices.filter(
      (v) =>
        v.track === track.id &&
        v.time <= t &&
        v.releaseAt > t,
    )) {
      voice.updateFilter(p, previous, t);
      if (voice.patch.voiceMode !== "para" && previous?.cutoff !== p.cutoff) {
        voice.filter.frequency.cancelScheduledValues(t);
        voice.filter.frequency.setTargetAtTime(p.cutoff, t, 0.025);
        voice.liveCutoff = p.cutoff;
      }
      if (voice.patch.voiceMode !== "para" && previous?.resonance !== p.resonance) {
        voice.filter.Q.cancelScheduledValues(t);
        voice.filter.Q.setTargetAtTime(p.resonance, t, 0.025);
      }
    }
    let changed: string[] | undefined;
    for (const voice of this.voices.filter(
      (v) => v.track === track.id && v.end > t,
    )) {
      if (previous?.level !== p.level) voice.updateLevel(p.level, t);
      if(voice.patch.modVersion===2&&previous?.pan!==p.pan){voice.panner.pan.cancelScheduledValues(t);voice.panner.pan.setTargetAtTime(Math.max(-1,Math.min(1,p.pan+voice.panOffset)),t,.02);}
      if (voice.time <= t && voice.releaseAt > t) { voice.updateFm(p, previous, t); voice.updateBases(p, previous, t); }
      if(voice.modulator||voice.control||voice.modulationPatch.mods.length||p.mods.length){
        if (voice.modulationPatch.mods !== p.mods) voice.updateRoutes(p.mods, t);
        const differences = previous ? changed ??= patchDifferences(previous, p) : patchDifferences(voice.basePatch, p);
        const edits=Object.fromEntries(differences.filter(id=>!PARAMETER_REGISTRY[id as Param].trigger&&(voice.releaseAt>t||PARAMETER_REGISTRY[id as Param].scope!=="voice"||id==="level"||id==="pan")).map(id=>[id,getParameter(p,id)]));
        const base = setParameters({ ...voice.patch, lfos: p.lfos, mods: p.mods }, edits);
        if (!voice.modulator) voice.updateNative?.(base, t);
        // Configs already scheduled on the voice (lock trigs, slides) drop
        // the deleted routes too, as the track clock and effects do above.
        if (voice.modulator) { voice.extendModulation?.(base, t); voice.modulator.update(base, t, false, removedRoutes); }
        else voice.control?.update(base, t, false, removedRoutes);
        voice.patch = base;
        voice.modulationPatch = base;
        voice.updateModulationMeter(t);
      }
      if(voice.modulator)voice.modulator.expression("tempo",this.tempo,t);else voice.control?.expression("tempo",this.tempo,t);
      voice.patch.lfos = p.lfos;
    }
    this.trackPatches[track.id] = p;
    this.trackTempos[track.id] = this.tempo;
    // An ordinary parameter edit must leave slides started by a step lock alone.
    if (previous && previous !== p && (previous.voiceMode !== p.voiceMode ||
      !supportsSequenceLegato(p) && (previous.engine !== p.engine || supportsSequenceLegato(previous)))) {
      const slides = this.voices.filter(voice => voice.track === track.id && voice.sequenced &&
        voice.slideOut && !voice.released && !voice.stolen);
      // Future parameter slide steps still belong to the transport's look-ahead.
      if (slides.length) this.flushSlides(t, track.id);
      for (const voice of slides) voice.release(voice.endless ? t : Math.max(t, voice.gateEnd ?? t));
    }
  }
  /** `beat`: the grid point a note belongs to, which may lie after its start. */
  scheduleTrack(track: number, patch: Patch, when: number, beat = when) {
    this.busPatches.set(track, patch);
    this.scheduleLfoParameters(track,patch,when);
    const b = this.buses[track];
    const values: [AudioParam, number][] = [
      [b.levelControl.offset, this.audibleAt(track, beat) || this.opening(track, when) ? this.faders[track] ?? 1 : 0],
      [b.pan.pan, patch.modVersion===2?0:patch.pan],
      [b.sends[0].gain, patch.send1],
      [b.sends[1].gain, patch.send2],
    ];
    for (const [param, value] of values) param.setTargetAtTime(value, when, .003);
    if (patch.engine === "keys") {
      this.grandStages.get(track)?.update(patch, when, "step");
      if (this.grandStages.has(track)) this.moveGrandPedal(track, patch.kyPedal, when);
    }
    b.strip.schedule(patch, when);
    b.scheduleEffects(patch, when);
  }
  /** Voices a lock trig changed, per track, with the patch last applied. */
  private stepLocked = new Map<number, Map<Voice, Patch>>();
  private grandStage(track: number, bank: GrandBank, p: Patch, at: number) {
    let stage = this.grandStages.get(track);
    if (!stage) {
      this.grandStages.set(track, stage = new GrandStage(this.context, bank, p, at, () => this.combAvailable ? this.lfoClocks.get(track) : undefined,
        () => ({ tempo: this.tempo, wheel: this.modwheel, bend: this.bends[track] / 200 })));
      stage.filter.setReporting(this.observedModulationTrack === track, this.clockSink);
      this.grandPedals.set(track, p.kyPedal);
      if (this.sustained === track) stage.setFoot(1, at);
    }
    stage.use(bank, at);
    const bus = this.buses[track];
    stage.connect(p.voiceMode === "para" ? bus.paraFilter.input : bus.input);
    // The common filter follows the sound of the track, not the locks of a step.
    const sound = this.trackPatches[track];
    stage.filter.set(sound && recordedPiano(sound) ? sound : p, at, this.voices.some((v) => v.track === track && !!v.grand && v.end > at));
    return stage;
  }
  /** The pedal of a track's grand is where a step or an edit puts it: it
   * holds and drops every key of the instrument, also those struck before. */
  private moveGrandPedal(track: number, pedal: number, at: number) {
    if (this.grandPedals.get(track) === pedal) return;
    this.grandPedals.set(track, pedal);
    for (const voice of this.voices)
      if (voice.track === track && voice.grand && !voice.stolen && voice.end > at && voice.grand.setPedal(at, pedal)) voice.settle?.();
  }
  /** The sustain pedal of a MIDI keyboard, pressed for a track or released.
   * The app holds the keys itself; the grand's open strings ring along. */
  sustain(track?: number) {
    this.sustained = track;
    for (const [index, stage] of this.grandStages) stage.setFoot(index === track ? 1 : 0, this.context.currentTime);
  }
  private dropGrandStage(track: number) {
    this.grandStages.get(track)?.dispose();
    this.grandStages.delete(track);
    this.grandPedals.delete(track);
  }
  /** What was last written to each track's bus, by a grid point or a note
   * trig (both are scheduled in time order): where a slide starts. */
  private busPatches = new Map<number, Patch>();
  /** The bus part of a running slide: its sub-steps not yet scheduled. They
   * are written only as time reaches them (flushSlides), so a note that
   * configures the track earlier, e.g. one pulled ahead by microtiming, ends
   * the slide instead of being overwritten by its later values (cutSlide). */
  private busSlides = new Map<number, { steps: LockSlideStep[]; para: boolean }>();
  /** Writes one bus sub-step of a slide: track values and effects, and the
   * shared paraphonic filter. */
  private applySlideStep(track: number, step: LockSlideStep, para: boolean) {
    this.scheduleTrack(track, step.patch, step.time);
    for (const edit of step.voices ?? []) {
      if (edit.voice.end <= step.time) continue;
      this.lockVoice(edit.voice, edit.patch, edit.previous, edit.keys, step.time);
      this.stepLocked.get(track)?.set(edit.voice, edit.patch);
    }
    if (!para) return;
    const bus = this.buses[track];
    bus.paraFilter.update(step.patch, step.previous, step.time);
    bus.paraFilter.frequency.cancelScheduledValues(step.time);
    bus.paraFilter.frequency.setTargetAtTime(step.patch.cutoff, step.time, .025);
    bus.paraFilter.Q.cancelScheduledValues(step.time);
    bus.paraFilter.Q.setTargetAtTime(step.patch.resonance, step.time, .025);
  }
  /** Schedules the slide sub-steps before `until` (all tracks, or `track`).
   * The sequencer calls this before each event it plans and up to its
   * look-ahead; the WAV export before each event and once at the end. */
  flushSlides(until: number, track?: number) {
    for (const [id, slide] of this.busSlides) {
      if (track !== undefined && id !== track) continue;
      while (slide.steps.length && slide.steps[0].time < until) this.applySlideStep(id, slide.steps.shift()!, slide.para);
      if (!slide.steps.length) this.busSlides.delete(id);
    }
  }
  /** A note configures `track` at `at`: the slide's bus values stop there. */
  cutSlide(track: number, at: number) {
    this.flushSlides(at, track);
    this.busSlides.delete(track);
  }
  /** A grid point of a track: until the next one, the track (effects, pan,
   * track LFOs) takes `patch`, the base patch or the locks of a lock trig or
   * of a note pulled ahead. A lock trig (`lockTrig`) also moves the voices
   * still sounding, each to its own trig patch with these locks, so a voice
   * keeps the locks it was triggered with; the next grid point returns them.
   * With `slideUntil` the values glide there over the step instead. The
   * sequencer and the WAV export both call this. */
  scheduleHead(track: number, patch: Patch, at: number, lockTrig?: { locks: Partial<Numbers>; slideUntil?: number }) {
    // A slide still running on this track ends here (its sub-steps all lie before `at`).
    this.cutSlide(track, at);
    const from = this.busPatches.get(track) ?? patch, until = lockTrig?.slideUntil;
    const count = until !== undefined && until > at ? slideSteps(until - at) : 0;
    const locked = this.stepLocked.get(track) ?? new Map<Voice, Patch>();
    // Voices that ended before this grid point have nothing left to return.
    for (const voice of [...locked.keys()]) if (voice.end <= at) locked.delete(voice);
    // A slide comes only with a lock trig, so it never meets the early return below.
    const para = this.filtersReady && patch.voiceMode === "para" && (!!lockTrig || locked.size > 0);
    const steps: LockSlideStep[] = [];
    if (count) {
      const keys = patchDifferences(from, patch);
      for (let i = 1, previous = from; i <= count; i++) {
        const next = slidePatch(from, patch, keys, i / count);
        steps.push({ time: at + (until! - at) * (i - 1) / count, patch: next, previous, voices: [] });
        previous = next;
      }
    } else this.applySlideStep(track, { time: at, patch, previous: from }, para);
    if (!lockTrig && !locked.size) return;
    this.stepLocked.set(track, locked);
    for (const voice of this.voices) {
      if (voice.track !== track || voice.time > at || voice.end <= at || !lockTrig && !locked.has(voice)) continue;
      const current = locked.get(voice) ?? voice.basePatch;
      const target = lockTrig ? lockedPatch(voice.basePatch, lockTrig.locks) : voice.basePatch;
      const keys = patchDifferences(current, target);
      if (count && keys.length) {
        for (let i = 1, previous = current; i <= count; i++) {
          const next = slidePatch(current, target, keys, i / count);
          steps[i - 1].voices!.push({ voice, patch: next, previous, keys });
          previous = next;
        }
        continue;
      }
      if (keys.length) this.lockVoice(voice, target, current, keys, at);
      if (lockTrig) locked.set(voice, target); else locked.delete(voice);
    }
    if (steps.length) {
      this.applySlideStep(track, steps.shift()!, para);
      if (steps.length) this.busSlides.set(track, { steps, para });
    }
  }
  /** Applies a lock trig's values to one sounding voice at `t`, like a live
   * edit (see updateTrack), without changing the track or the voice's own
   * trig patch. `keys`: the parameters that may differ. */
  private lockVoice(voice: Voice, next: Patch, previous: Patch, keys: readonly string[], t: number, legato = false) {
    const held = voice.time <= t && voice.releaseAt > t;
    if (held) {
      voice.updateFilter(next, previous, t);
      if (legato && (previous.cutoff !== next.cutoff || previous.filterAmount !== next.filterAmount || voice.liveCutoff !== undefined)) {
        voice.continueFilterEnvelope(next, t);
      } else if (voice.patch.voiceMode !== "para" && previous.cutoff !== next.cutoff) {
        voice.filter.frequency.cancelScheduledValues(t);
        voice.filter.frequency.setTargetAtTime(next.cutoff, t, 0.025);
        voice.liveCutoff = next.cutoff;
      }
      if (voice.patch.voiceMode !== "para" && previous.resonance !== next.resonance) {
        voice.filter.Q.cancelScheduledValues(t);
        voice.filter.Q.setTargetAtTime(next.resonance, t, 0.025);
      }
    }
    if (previous.level !== next.level) voice.updateLevel(next.level, t);
    if (voice.patch.modVersion === 2 && previous.pan !== next.pan) { voice.panner.pan.cancelScheduledValues(t); voice.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, next.pan + voice.panOffset)), t, .02); }
    if (held) { voice.updateFm(next, previous, t); voice.updateBases(next, previous, t); }
    if (voice.modulator || voice.control || voice.modulationPatch.mods.length) {
      const edits = Object.fromEntries(keys.filter((id) => !PARAMETER_REGISTRY[id as Param].trigger && (voice.releaseAt > t || PARAMETER_REGISTRY[id as Param].scope !== "voice" || id === "level" || id === "pan"))
        .map((id) => [id, getParameter(next, id)]));
      if (!Object.keys(edits).length) return;
      const base = setParameters(voice.modulationPatch, edits);
      if (!voice.modulator) voice.updateNative?.(base, t);
      if (voice.modulator) { voice.extendModulation?.(base, t); voice.modulator.update(base, t); }
      else voice.control?.update(base, t);
      voice.modulationPatch = base;
      if (base.modVersion === 2) voice.updateModulationMeter(t);
    }
  }
  scheduleLfoParameters(track:number,patch:Patch,when:number){this.lfoClocks.get(track)?.update(patch,when,true);}
  private builtin(id: string) {
    const cached = this.builtins.get(id);
    if (cached) {
      // The least recently used one leaves first.
      this.builtins.delete(id);
      this.builtins.set(id, cached);
      return cached;
    }
    const descriptor = SAMPLE_LIBRARY.find((s) => s.id === id);
    if (!descriptor) return this.defaultSample;
    const data = sampleData(descriptor, this.context.sampleRate);
    const buffer = this.context.createBuffer(
      1,
      data.length,
      this.context.sampleRate,
    );
    buffer.copyToChannel(data, 0);
    this.builtins.set(id, buffer);
    while (this.builtins.size > this.builtinLimit)
      this.builtins.delete(this.builtins.keys().next().value!);
    return buffer;
  }
  private techBuiltin(id: string) {
    const cached = this.techBuiltins.get(id);
    if (cached) return cached;
    const data = techSampleData(id, this.context.sampleRate);
    if (!data.length) return undefined;
    const buffer = this.context.createBuffer(1, data.length, this.context.sampleRate);
    buffer.copyToChannel(data, 0);
    this.techBuiltins.set(id, buffer);
    return buffer;
  }
  /** The sample layer of a Tech Kick: a factory one-shot or the imported file. */
  private techSampleBuffer(p: Patch) {
    const factory = techFactorySample(p.tkSample);
    if (factory) return this.techBuiltin(factory.id);
    return p.techSample ? this.sampleCache.get(p.techSample) : undefined;
  }
  private reverse(buffer: AudioBuffer) {
    const cached = this.reversed.get(buffer);
    if (cached) return cached;
    const result = this.context.createBuffer(
      buffer.numberOfChannels,
      buffer.length,
      buffer.sampleRate,
    );
    for (let channel = 0; channel < buffer.numberOfChannels; channel++)
      result.copyToChannel(
        buffer.getChannelData(channel).slice().reverse(),
        channel,
      );
    this.reversed.set(buffer, result);
    return result;
  }
  /** DA_VOICE plays through the sampler: the slice (or the whole
   * announcement) a note resolves to becomes a buffer of its own, and the
   * note a sampler patch on it. Slice mode keeps the original pitch; a take
   * that is not decoded yet, or a deleted slice, plays a short silence. */
  private voiceSampler(p: Patch, track: number, note: number): Patch {
    if (p.engine !== "voice") return p;
    const counts = this.voiceCounters[track];
    const next = (key: string) => { const n = counts.get(key) ?? 0; counts.set(key, n + 1); return n; };
    const play = resolveVoicePlay(p.voiceBank, p, note, next, this.tempo);
    // The vocoder's carrier plays the note (chromatic) or Vocoder note; the
    // vocoded buffer then plays at its own speed, so it is not transposed again.
    const vocoder = p.voiceVocoder > .001 ? { mix: p.voiceVocoder, carrier: Math.round(p.voiceVocoderCarrier),
      hz: midiHz(Math.round(p.voiceKeys) === 1 ? note : Math.round(p.voiceVocoderNote)) } : undefined;
    const original = Math.round(p.voiceKeys) === 0 || !!vocoder;
    const fit = voiceFitStretch(p.voiceFit, voicePlaySeconds(play), this.tempo);
    const loop = play.kind === "slice" ? play.region.loop : undefined;
    return {
      ...p, engine: Math.round(p.voiceSource) === 2 ? "granular" : "sampler", sample: this.voiceBuffer(play, vocoder),
      sampleName: play.kind === "slice" ? play.region.name : "DA_VOICE",
      sampleStart: 0, sampleEnd: 1, sampleSlices: 1, sampleSlice: 0,
      sampleLoop: p.samplePlayback === 3 || p.samplePlayback === 0 && p.sampleLoop,
      // Slice per key keeps the spoken pitch; chromatic plays it from the root note.
      sampleRoot: original ? note : p.sampleRoot,
      ...(fit ? { sampleStretchMode: 1, sampleStretch: fit } : {}),
      // Fit to steps and the whole announcement ask for their own length:
      // they play as one-shots, also when the trig length is shorter.
      ...(fit || Math.round(p.voiceSource) === 1 ? { samplePlayback: 1, sampleLoop: false } : {}),
      ...(loop ? { sampleLoopStart: loop[0], sampleLoopEnd: loop[1] } : {}),
    };
  }
  private voiceBuffer(play: VoicePlay, vocoder?: { mix: number; carrier: number; hz: number }): string {
    const cut = (region: VoiceRegion) => {
      const take = this.sampleCache.get(region.audio);
      return take && { take, from: Math.floor(region.start * take.sampleRate), to: Math.ceil(region.end * take.sampleRate), region };
    };
    const parts = play.kind === "slice" ? [{ part: cut(play.region), pause: 0 }]
      : play.kind === "announcement" ? play.parts.map(({ region, pause }) => ({ part: cut(region), pause })) : [];
    const usable = parts.filter((x): x is { part: NonNullable<ReturnType<typeof cut>>; pause: number } => !!x.part);
    const rate = usable[0]?.part.take.sampleRate ?? this.context.sampleRate;
    const takeId = (buffer: AudioBuffer) => {
      let id = this.voiceTakeIds.get(buffer);
      if (id === undefined) this.voiceTakeIds.set(buffer, id = ++this.voiceTakeSerial);
      return id;
    };
    const key = "voice:" + (usable.length ? usable.map(({ part, pause }) =>
      `${takeId(part.take)}/${part.from}/${part.to}/${part.region.fadeIn}/${part.region.fadeOut}/${pause}`).join("|") : "silent")
      + (vocoder && usable.length ? `/voc:${vocoder.mix.toFixed(3)}:${vocoder.carrier}:${vocoder.hz.toFixed(2)}` : "");
    if (this.voiceRegions.has(key)) return key;
    const sizes = usable.map(({ part }) => Math.max(1, Math.round((part.to - part.from) * rate / part.take.sampleRate)));
    const length = usable.length ? usable.reduce((n, { pause }, i) => n + sizes[i] + (i < usable.length - 1 ? Math.round(pause * rate) : 0), 0) : Math.round(rate * .01);
    const buffer = this.context.createBuffer(1, Math.max(1, length), rate), out = buffer.getChannelData(0);
    let at = 0;
    usable.forEach(({ part, pause }, k) => {
      const { take, from, region } = part, ratio = take.sampleRate / rate, n = sizes[k];
      const fadeIn = Math.max(1, Math.round(region.fadeIn * rate)), fadeOut = Math.max(1, Math.round(region.fadeOut * rate));
      const channels = Array.from({ length: take.numberOfChannels }, (_, c) => take.getChannelData(c));
      for (let i = 0; i < n && at + i < out.length; i++) {
        const x = from + i * ratio, i0 = Math.floor(x), f = x - i0;
        let sum = 0;
        for (const d of channels) sum += (d[i0] ?? 0) * (1 - f) + (d[i0 + 1] ?? 0) * f;
        out[at + i] = sum / channels.length * Math.min(1, (i + 1) / fadeIn, (n - i) / fadeOut);
      }
      at += n + (k < usable.length - 1 ? Math.round(pause * rate) : 0);
    });
    if (vocoder && usable.length) out.set(vocode(out, rate, vocoder.hz, vocoder.carrier, vocoder.mix));
    // Notes keep their own buffer; the cache only saves rebuilding.
    if (this.voiceRegions.size > 256) this.voiceRegions.clear();
    this.voiceRegions.set(key, buffer);
    return key;
  }
  /** Plays seconds start–end of a sample payload dry, after the limiter
   * (heard, not recorded): the DA_VOICE editor's slice and take preview. */
  async previewRegion(audio: string, start: number, end: number) {
    const request = ++this.regionRequest;
    const buffer = await this.loadSample(audio);
    if (request !== this.regionRequest || this.disposed) return;
    this.playPreviewBuffer(buffer, start, end);
  }
  previewBuffer(buffer: AudioBuffer, onEnded?: () => void) {
    this.regionRequest++;
    if (!this.disposed) this.playPreviewBuffer(buffer, 0, buffer.duration, onEnded);
  }
  private playPreviewBuffer(buffer: AudioBuffer, start: number, end: number, onEnded?: () => void) {
    this.stopPlayingRegion();
    const c = this.context, source = c.createBufferSource(), gain = c.createGain();
    source.buffer = buffer;
    gain.gain.value = .9;
    source.connect(gain).connect(this.analyser);
    const playing = { source, gain };
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.regionPreview === playing) {
        this.regionPreview = undefined;
        onEnded?.();
      }
    };
    const from = Math.max(0, Math.min(buffer.duration, start));
    source.start(c.currentTime + .005 + audioBufferLead(c), from, Math.max(.005, Math.min(buffer.duration, end) - from));
    this.regionPreview = playing;
  }
  stopRegionPreview() {
    this.regionRequest++;
    this.stopPlayingRegion();
  }
  private stopPlayingRegion() {
    const playing = this.regionPreview;
    if (!playing) return;
    this.regionPreview = undefined;
    try { playing.source.stop(); } catch { /* not started */ }
  }
  async loadSample(data: string): Promise<AudioBuffer> {
    const cached = this.sampleCache.get(data);
    if (cached) return cached;
    const pending = this.sampleLoads.get(data);
    if (pending) return pending;
    const load = playableSample(this.context,data).then((buffer)=>{this.sampleCache.set(data,buffer);return buffer;})
      .finally(() => this.sampleLoads.delete(data));
    this.sampleLoads.set(data, load);
    return load;
  }
  private grandPatience?: Promise<void>;
  prepare(project: Project): Promise<void> {
    if (this.preparation?.project === project) return this.preparation.promise;
    const promise = this.prepareProject(project);
    this.preparation = { project, promise };
    const clear = () => {
      if (this.preparation?.promise === promise) this.preparation = undefined;
    };
    void promise.then(() => {
      if (!this.combAvailable && this.context.audioWorklet) clear();
    }, clear);
    return promise;
  }
  private activeTempSave(project?: Project) {
    // Reload is immediate in the live engine. An offline render plays the current patches.
    return project && this.context instanceof AudioContext ? project.tempSaves?.[project.activePattern] : undefined;
  }
  private preparedTrackSounds(project: Project) {
    return [...project.tracks, ...(this.activeTempSave(project)?.tracks ?? [])];
  }
  /** The recorded pianos these sounds can play. */
  private playedPianos(sounds: ReturnType<SynthEngine["preparedTrackSounds"]>): RecordedModel[] {
    return [...new Set(sounds.flatMap((sound) => reachedPianos(sound.patch, "patterns" in sound ? sound.patterns : [sound.pattern])))];
  }
  /** The recorded pianos a project plays whose recordings are not there. */
  missingPianos(project: Project) { return this.playedPianos(this.preparedTrackSounds(project)).filter((model) => !grandBank(model)); }
  /** The recordings are 13 and 22 MB. The other tracks do not wait for a slow
   * line: past GRAND_PATIENCE the pianos join them once they are loaded. */
  private preparePianos(models: readonly RecordedModel[]) {
    const loaded = Promise.all(models.map((model) => loadGrand(model, this.context.sampleRate)));
    if (!models.length || !(this.context instanceof AudioContext)) return loaded;
    this.grandPatience ??= new Promise<void>((resolve) => window.setTimeout(resolve, GRAND_PATIENCE));
    return Promise.race([loaded, this.grandPatience]);
  }
  private async prepareProject(project: Project) {
    const sounds = this.preparedTrackSounds(project);
    let workletError: unknown;
    try {
      await prepareFilterWorklet(this.context);
      this.combAvailable = Boolean(this.context.audioWorklet);
      // Effect plugins of the project, as far as they are loaded (a missing
      // one leaves its slot on bypass); also in an export's offline context.
      // The sends' plugins too: an export's master never hears of a worklet
      // that is ready only after its last update (see MasterChain).
      const failed = await preparePluginWorklets(this.context, new Set([...sounds.flatMap(({ patch }) => Object.values(patch.fxPlugins ?? {}).map((choice) => choice!.id)),
        ...project.masterFx.sends.flatMap((send) => send.plugin ? [send.plugin.id] : []), ...(project.masterFx.resonatorEnabled ? [MASTER_RESONATOR_ID] : [])]));
      for (const id of failed) this.failedPlugins.add(id);
    } catch (error) {
      this.combAvailable = false;
      workletError = error;
    }
    if (this.disposed) return;
    if (
      !this.combAvailable &&
      project.tracks.some((t) => t.patch.filterType === "comb")
    )
      throw new Error(
        "Der Combfilter konnte nicht geladen werden. Bitte einen aktuellen Browser über HTTPS oder localhost verwenden oder einen anderen Filter wählen.",
        { cause: workletError },
      );
    if (!this.combAvailable && project.tracks.some((t) => needsAdvancedFilter(t.patch)))
      throw new Error("Diese Filterfunktionen benötigen AudioWorklet. Bitte einen aktuellen Browser über HTTPS oder localhost verwenden.", { cause: workletError });
    if (!this.combAvailable && project.tracks.some((t) => t.patch.engine === "fm" || needsEngineWorklet(t.patch)))
      throw new Error("Diese Synthese benötigt AudioWorklet. Bitte einen aktuellen Browser über HTTPS oder localhost verwenden.", { cause: workletError });
    if (!this.combAvailable && project.tracks.some((t) => requiresModulationWorklet(t.patch)))
      throw new Error("Laufende Spektral- und Drive-Modulation benötigt AudioWorklet. Bitte einen aktuellen Browser über HTTPS oder localhost verwenden.", { cause: workletError });
    if (!this.combAvailable && project.tracks.some(({ patch, patterns }) => patch.strip.enabled && (
      STRIP_DYNAMICS.some(({ on }) => getParameter(patch, on) >= .5) ||
      patch.mods.some(({ target, amount }) => isStripDynamicsSwitch(target) && amount !== 0) ||
      patterns.some((pattern) => [...pattern.steps, ...pattern.notes].some(({ locks }) =>
        STRIP_DYNAMICS.some(({ on }) => (locks?.[on] ?? 0) >= .5)))),
    )) throw new Error("Die Dynamik-Module im Mix-Register benötigen AudioWorklet über HTTPS oder localhost.", { cause: workletError });
    if(!this.combAvailable&&project.tracks.some(t=>usesAdvancedEffects(t.patch)))throw new Error("Erweiterte Effects benötigen AudioWorklet über HTTPS oder localhost.");
    if(this.combAvailable){
      this.limiter.upgrade();
      this.masterProcessor.upgrade();
      if(!this.clockSink){this.clockSink=this.context.createGain();this.clockSink.gain.value=0;this.clockSink.channelCount=1;this.clockSink.channelCountMode="explicit";this.clockSink.channelInterpretation="discrete";this.clockSink.connect(this.mixInput);}
      for(const t of project.tracks){
        if(!this.lfoClocks.has(t.id)){
          const patch = this.trackPatches[t.id] ?? t.patch;
          const clock=new Modulator(this.context,patch,[],0,60,0,true,t.id+1,undefined,true);
          clock.setSink(this.clockSink);clock.setReporting(this.observedModulationTrack===t.id);clock.expression("tempo",this.tempo);this.lfoClocks.set(t.id,clock);
          this.buses[t.id].setLfoClock(clock);
          this.buses[t.id].strip.prepareDynamics(patch, this.context.currentTime);
          this.buses[t.id].prepareEffects(patch, this.tempo);
          this.buses[t.id].paraFilter.setReporting(this.observedModulationTrack===t.id,this.clockSink);
        }
      }
    }
    if (!this.filtersReady) {
      this.filtersReady = true;
      this.restore(this.project ?? project);
    }
    for (const { patch } of sounds)
      if (patch.engine === "techKick") this.techSampleBuffer(patch);
    const factory = new Set(sounds.flatMap((sound) => factorySamples(sound.patch, "patterns" in sound ? sound.patterns : [sound.pattern])));
    this.builtinLimit = Math.max(MIN_BUILTINS, factory.size);
    for (const id of factory) {
      if (this.builtins.has(id)) continue;
      this.builtin(id);
      // Let the running transport plan its notes between two samples.
      if (this.context instanceof AudioContext) await new Promise((resolve) => window.setTimeout(resolve));
      if (this.disposed) return;
    }
    await Promise.all([
      ...[...new Set(sounds.flatMap(({ patch }) => patchSamplePayloads(patch)))].map((data) => this.loadSample(data)),
      ...[...new Set(sounds.flatMap(({ patch }) => patch.wtTable ?? []))].map(loadWavetable),
      this.preparePianos(this.playedPianos(sounds)),
    ]);
  }
  /** The priority voice of a paraphonic track modulates the shared filter:
   * the latest started voice that is still held, otherwise the latest one
   * still sounding. Ownership is (re)scheduled from `from` on, at every start,
   * release and end; a finished voice never modulates the filter again. */
  private renderParaOwnership(track: number, from = this.context.currentTime) {
    from = Math.max(from, this.context.currentTime);
    const voices = this.voices.filter((v) => v.track === track && v.busGates.length && v.end > from);
    const owner = (at: number) => {
      const sounding = voices.filter((v) => v.time <= at && !v.stolen && v.end > at);
      const held = sounding.filter((v) => v.releaseAt > at);
      return (held.length ? held : sounding).reduce<Voice | undefined>((best, v) => !best || v.time >= best.time ? v : best, undefined);
    };
    const times = [...new Set([from, ...voices.flatMap((v) => [v.time, v.releaseAt, v.end]).filter((t) => Number.isFinite(t) && t > from)])].sort((a, b) => a - b);
    for (const v of voices) for (const gate of v.busGates) gate.gain.cancelScheduledValues(from);
    for (const at of times) {
      const current = owner(at);
      for (const v of voices) for (const gate of v.busGates) gate.gain.setValueAtTime(v === current ? 1 : 0, at);
    }
  }
  private renderParaKeytrack(track: number, from: number) {
    const voices = this.voices.filter((v) => v.track === track && v.patch.voiceMode === "para" && !v.stolen && v.end > from);
    if (!voices.some((v) => v.patch.glide > .001)) return false;
    const times = [...new Set([from, ...voices.flatMap((v) => [v.time, v.releaseAt])
      .filter((time) => Number.isFinite(time) && time > from)])].sort((a, b) => a - b);
    let previous: Voice | undefined;
    const targets = times.flatMap((at) => {
      const current = voices.reduce<Voice | undefined>((latest, v) =>
        v.time <= at && v.releaseAt > at && (!latest || v.time >= latest.time) ? v : latest, undefined);
      if (!current || current === previous) return [];
      previous = current;
      return [{ at, note: current.note, glide: current.time === at ? current.paraGlide ?? 0 : current.patch.glide }];
    });
    this.buses[track].paraFilter.scheduleNoteTargets(targets);
    return true;
  }
  private cleanupVoice(voice: Voice) {
    const index = this.voices.indexOf(voice);
    if (index < 0) return;
    this.voices.splice(index, 1);
    this.stepLocked.get(voice.track)?.delete(voice);
    this.lastVoiceEnd[voice.track] = Math.max(this.lastVoiceEnd[voice.track] ?? -Infinity, Math.min(voice.end, this.context.currentTime));
    if (voice.busGates.length && !this.disposed) this.renderParaOwnership(voice.track);
    if (voice.cleanupTimer !== undefined) {
      window.clearTimeout(voice.cleanupTimer);
      this.cleanupTimers.delete(voice.cleanupTimer);
      voice.cleanupTimer = undefined;
    }
    for(const timer of voice.grainTimers)window.clearInterval(timer);voice.grainTimers.length=0;
    for(const dispose of voice.disposers.splice(0))dispose();
    voice.setModulationReporting(false);voice.grainReadings.clear();voice.modulator?.dispose();voice.control?.dispose();
    voice.filter.dispose();
    voice.grand?.dispose();
    if (voice.grand && !this.voices.some((v) => v.track === voice.track && v.grand)) this.grandStages.get(voice.track)?.filter.rest();
    for (const source of voice.sources) {
      try {
        source.stop();
      } catch {
        /* Already ended. */
      }
      source.disconnect();
    }
    for (const node of voice.nodes) {
      node.disconnect();
      if (typeof AudioWorkletNode === "undefined" || !(node instanceof AudioWorkletNode)) continue;
      node.port.postMessage("dispose");
      node.port.close();
      parkWorklet(node);
    }
  }
  private queueCleanup(voice: Voice) {
    if (!(this.context instanceof AudioContext) || this.disposed) return;
    if (voice.cleanupTimer !== undefined) {
      window.clearTimeout(voice.cleanupTimer);
      this.cleanupTimers.delete(voice.cleanupTimer);
    }
    const timer = window.setTimeout(() => {
      this.cleanupTimers.delete(timer);
      voice.cleanupTimer = undefined;
      // Wall time can advance while the audio context is suspended.
      if (this.context.currentTime < voice.end) this.queueCleanup(voice);
      else this.cleanupVoice(voice);
    }, Math.max(25, (voice.end - this.context.currentTime) * 1000 + 25));
    voice.cleanupTimer = timer;
    this.cleanupTimers.add(timer);
  }
  /** Ends a voice within a few milliseconds from `at` (voice limit, choke). */
  private cutVoice(victim: Voice, at: number) {
    this.debugCounters.cuts++;
    this.debugListener?.("cut", { track: victim.track, engine: victim.patch.engine, note: victim.note, released: victim.releaseAt <= at, at });
    victim.release(at);
    victim.stolen = true;
    holdParameter(victim.amp.gain, at, victim.ampAt(at));
    // A Tech Kick's long, low tail fades a little slower, so a new hit with
    // a soft start (reversed sample, delayed layers) does not reveal a click.
    // The ring of a grand's string is longer still, and mostly low, too.
    const soft = victim.patch.engine === "techKick" || victim.patch.engine === "riser" || victim.patch.engine === "keys";
    victim.amp.gain.setTargetAtTime(EPS, at, victim.grand ? .015 : soft ? .005 : .002);
    victim.end = at + (victim.grand ? .1 : soft ? .035 : .015);
    victim.grand?.hush(at, .1);
    for (const source of victim.sources) {
      try { source.stop(victim.end); } catch { /* Already finished. */ }
    }
    for (const gate of victim.gates) {
      gate.cancelScheduledValues(at);
      gate.setValueAtTime(0, victim.end);
    }
    if (victim.busGates.length) this.renderParaOwnership(victim.track, at);
    if (victim.patch.voiceMode === "para") this.renderParaKeytrack(victim.track, at);
    this.queueCleanup(victim);
  }
  /** Upcoming choke instants per track, for voices planned after the choke. */
  private chokeTimes = new Map<number, number[]>();
  /** Live notes: the voices a held note started on the tracks it layers, for
   * its release; a note played on such a track itself keeps sounding. */
  private heldLayers = new Map<string, Voice[]>();
  private startTime(when: number) {
    const c = this.context;
    return controlFrame(Math.max(when, c.currentTime), c.sampleRate) / c.sampleRate;
  }
  /** A trig of `track` at `at` cuts the voices of the tracks it chokes that
   * started before it. Voices starting together with the trig keep playing, so
   * tracks choking each other do not silence a common step. */
  private choke(track: number, at: number, layers?: readonly LayerSound[]) {
    const tracks = this.project?.tracks;
    if (!tracks) return;
    const now = this.context.currentTime, edge = at - .5 / this.context.sampleRate;
    for (const target of relationTargets(tracks, track, "choke")) {
      const times = (this.chokeTimes.get(target) ?? []).filter((time) => time > now - .05);
      if (!times.includes(at)) times.push(at);
      this.chokeTimes.set(target, times.sort((a, b) => a - b));
      this.monoHeld[target] = [];
      const layer = layers?.find((sound) => sound.track === target);
      // The layer is part of this same trig. A voice the layer will retune is
      // its own articulation, even when the source track also chokes it.
      const carry = layer && this.sequenceCarry(layer.track, layer.patch, at)?.voice;
      for (const voice of [...this.voices])
        if (voice.track === target && voice !== carry && !voice.stolen && voice.noteAt < edge && voice.end > at)
          this.cutVoice(voice, at);
    }
  }
  /** Planned ducks per target track, kept to rebuild the gain curve when a
   * trig arrives out of time order or falls into an earlier duck. */
  private duckTimes = new Map<number, DuckEvent[]>();
  /** A sounding trig of `track` lowers the tracks it ducks with the
   * relation's inverted attack–hold–release envelope. */
  private duck(track: number, at: number) {
    const tracks = this.project?.tracks, relation = tracks?.[track]?.relations?.duck;
    if (!tracks || !relation || relation.depth <= 0) return;
    // Ducks that are over can go. An export plans every trig ahead with the
    // clock at 0 and in time order (see renderProject), so there it is the
    // ducks over before this trig, with a margin: a rebuild from `at` reads
    // none of them, and the list stays short on a long ducking track.
    const horizon = this.context instanceof AudioContext ? this.context.currentTime : at - 1;
    const event: DuckEvent = { at, end: at + relation.attack + relation.hold, floor: 1 - relation.depth, attack: relation.attack, release: relation.release };
    for (const target of relationTargets(tracks, track, "duck")) {
      const list = (this.duckTimes.get(target) ?? []).filter((d) => d.end + d.release > horizon);
      // A chord repeats the same duck at the same instant: nothing changes.
      if (list.some((d) => Math.abs(d.at - at) < 1e-6 && d.end >= event.end && d.floor <= event.floor && d.attack <= event.attack && d.release >= event.release)) continue;
      list.push(event);
      list.sort((a, b) => a.at - b.at);
      this.duckTimes.set(target, list);
      this.scheduleDuck(target, list, at);
    }
  }
  /** Rebuilds the duck gain of `target` from `from` on. At each start or end
   * of a duck the level heads for the deepest floor still held: down with the
   * attack of a duck starting there, up with the release of one ending there.
   * So overlapping ducks combine, and a later trig never cuts a long hold. */
  private scheduleDuck(target: number, list: DuckEvent[], from: number) {
    const gain = this.buses[target].duck.gain;
    gain.cancelScheduledValues(from);
    // Ducks over before `from` shape nothing from there on.
    const active = list.filter((d) => d.end >= from);
    const times = [...new Set(active.flatMap((d) => [d.at, d.end]))].filter((time) => time >= from).sort((a, b) => a - b);
    // The curve before `from` stays and heads for the floor held there, with
    // the attack of the duck that set it: a later, shallower duck must not
    // take that floor over with its own (shorter) attack.
    const before = active.filter((d) => d.at < from);
    let level = before.length ? Math.min(...before.map((d) => d.floor)) : 1;
    for (const time of times) {
      const held = active.filter((d) => d.at <= time && time < d.end);
      const floor = held.length ? Math.min(...held.map((d) => d.floor)) : 1;
      if (floor === level) continue;
      const down = floor < level;
      // Down: a duck starting here set the deeper floor. Up: ducks ended here.
      const starting = held.filter((d) => d.at === time && d.floor === floor), ending = active.filter((d) => d.end === time);
      const span = down
        ? starting.length ? Math.min(...starting.map((d) => d.attack)) : .008
        : ending.length ? Math.max(...ending.map((d) => d.release)) : .05;
      // setTargetAtTime gets within 2 % of its target after four time constants.
      gain.setTargetAtTime(floor, time, Math.max(span / 4, .0005));
      level = floor;
    }
  }
  /** A voice planned before an already known choke of its track ends there. */
  private applyChoke(voice: Voice) {
    if (voice.stolen) return;
    const edge = voice.noteAt + .5 / this.context.sampleRate;
    const at = this.chokeTimes.get(voice.track)?.find((time) => time > edge);
    if (at !== undefined && at < voice.end) this.cutVoice(voice, at);
  }
  /** One trig of one track: chokes what it chokes, then sounds if the track is
   * audible. `configure` also applies the trig's track-level values. */
  trigger(track: number, note: number, velocity: number, patch: Patch, when = this.context.currentTime, duration?: number, options: TriggerOptions = {}) {
    const start = this.startTime(when);
    const origin = options.sequence?.endless && options.sequence.start, beat = Math.max(start, options.beat ?? start);
    if (origin && (!this.audibleAt(origin.source, beat) || start >= (origin.pass?.end ?? Infinity))) return undefined;
    this.choke(track, start, options.sequence && !options.audition ? options.layers : undefined);
    if (!this.audibleAt(track, beat)) return undefined;
    this.duck(track, start);
    if (options.configure) {
      this.cutSlide(track, when);
      this.scheduleTrack(track, patch, when, beat);
    }
    const voice = this.noteOn(track, note, velocity, patch, start, duration, options);
    this.applyChoke(voice);
    return voice;
  }
  /** Plays a trig of `track` with its track relations: the tracks it layers
   * play the same note with their own sound, and each playing track chokes
   * its choke targets. Without `duration` the note is held until release().
   * `played` reports every track that sounded. */
  play(track: number, note: number, velocity: number, patch: Patch, when = this.context.currentTime, duration?: number,
    options: TriggerOptions & { chords?: ReadonlyMap<number, readonly number[]>; played?: (track: number, held: boolean) => void | ((at: number) => void); scheduledAt?: number;
      /** The tracks as they are at that time, where a launch lies ahead. */
      tracks?: Track[] } = {}) {
    if (options.scheduledAt !== undefined && audioBufferLead(this.context))
      this.reportLateNote(track, note, options.scheduledAt);
    const tracks = options.tracks ?? this.project?.tracks;
    const ids = tracks?.[track] ? layeredTracks(tracks, track) : [track];
    const layers = ids.flatMap((id) => {
      const sound = id === track ? patch : options.tracks?.[id].patch ?? this.trackPatches[id];
      return sound ? [{ track: id, patch: sound }] : [];
    });
    let failure: unknown;
    const held: Voice[] = [];
    for (const { track: id, patch: sound } of layers) {
      try {
        const voice = this.trigger(id, note, velocity, sound, when, duration, { ...options, layers, chord: options.chords?.get(id) ?? options.chord });
        if (voice) {
          if (id !== track) held.push(voice);
          const endGate = options.played?.(id, !!(voice.slideOut || voice.endless) && !voice.stolen);
          if (endGate) voice.endMidiSlide = endGate;
        }
      } catch (error) {
        // A layer that cannot play must not silence the others.
        failure ??= error;
      }
    }
    // A second press of a held note adds its layer voices: one release ends all.
    const key = `${track}:${note}`;
    if (duration === undefined) this.heldLayers.set(key, [...(this.heldLayers.get(key) ?? []), ...held]);
    if (failure !== undefined) throw failure;
  }
  /** Releases a held note of `track`, with the layers it was played on. */
  release(track: number, note: number, when = this.context.currentTime) {
    const key = `${track}:${note}`, layers = this.heldLayers.get(key) ?? [];
    this.heldLayers.delete(key);
    this.noteOff(track, note, when);
    // A mono track has one voice and its held-note fallback: released by pitch.
    for (const voice of layers)
      if (voice.patch.voiceMode === "mono") this.noteOff(voice.track, note, when);
      else if (!voice.released) voice.release(when);
  }
  private glideFrom(track: number, note: number, at: number, patch: Patch, held: boolean, chord?: readonly number[]) {
    const attacks = this.attacks[track];
    let index = attacks.length;
    while (index > 0 && attacks[index - 1].at >= at) index--;
    const last = attacks[index - 1], previous = last?.notes ?? [];
    const same = attacks[index]?.at === at, played = same ? [...attacks[index].played, note] : [note];
    const tones = chord?.includes(note) ? chord : [...played].sort((a, b) => a - b);
    if (same) attacks[index] = { at, notes: tones, played };
    else attacks.splice(index, 0, { at, notes: tones, played });
    // The transport can have written attacks later than a live key press.
    // Keep the most recent past attack and those still ahead of the clock.
    if (index > 1) {
      let keep = index - 1;
      if (this.context instanceof AudioContext) {
        let low = 0, high = keep;
        const now = this.context.currentTime;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (attacks[middle].at <= now) low = middle;
          else high = middle - 1;
        }
        keep = low;
      }
      if (keep > 0) attacks.splice(0, keep);
    }
    if (!previous.length || patch.glide <= .001 || patch.glideMode === "legato" && !held) return undefined;
    if (patch.voiceMode === "mono") return last.played.at(-1);
    // Chords map low to low and high to high, with proportional indices
    // between them. A single note after a chord uses the closest pitch.
    if (tones.length === 1) return previous.reduce((a, b) => Math.abs(b - note) < Math.abs(a - note) ? b : a);
    const from = (tone: number, duplicate = 0) => {
      const position = Math.min(tones.lastIndexOf(tone), tones.indexOf(tone) + duplicate);
      return previous[Math.round(position * (previous.length - 1) / (tones.length - 1))];
    };
    // Chord keys and sequencers supply the full group. Separate live MIDI
    // messages can arrive one by one while still starting on the same frame.
    if (same && !chord) {
      const duplicates = new Map<number, number>();
      for (const voice of this.voices)
        if (voice.track === track && voice.time === at && voice.noteAt === at && !voice.stolen) {
          const index = duplicates.get(voice.note) ?? 0;
          voice.reglide?.(from(voice.note, index));
          duplicates.set(voice.note, index + 1);
        }
    }
    return from(note, played.filter((tone) => tone === note).length - 1);
  }
  /** Commit each gate once the transport has processed all earlier trigs.
   * Until then it is only a deadline: no release automation, worklet message
   * or cleanup is sent, so a later trig can move the whole release atomically. */
  flushNoteReleases(until: number, endSlides = false) {
    const ready: { voice: Voice; deadline: number }[] = [];
    for (const voice of this.voices) {
      if (!voice.sequenced || voice.released) continue;
      const deadline = voice.endless
        ? Math.min(voice.endless.pass?.end ?? Infinity, endSlides ? until : Infinity)
        : endSlides && voice.slideOut ? Math.max(until, voice.gateEnd ?? until) : voice.releaseAt;
      if (Number.isFinite(deadline) && (deadline <= until || endSlides && voice.slideOut))
        ready.push({ voice, deadline });
    }
    for (const { voice, deadline } of ready.sort((a, b) => a.deadline - b.deadline)) {
      const at = Math.max(this.context.currentTime, deadline);
      this.flushSlides(at, voice.track);
      voice.release(at);
    }
  }
  /** A failed Chance or PRE/NEI Step still counts as a possible INF destination. */
  releasePossibleEndless(source: number, at: number, pass: SequencePass) {
    const time = this.startTime(at);
    for (const voice of this.voices)
      if (voice.endless?.mode === "step" && voice.endless.source === source && voice.endless.pass === pass &&
        voice.endless.at < at - 1e-9 && voice.releaseAt > time)
        voice.release(time);
  }
  /** Sound and mode changes can also invalidate attacks already handed to Web Audio. */
  releaseEndlessTrack(track?: number) {
    const now = this.context.currentTime;
    for (const voice of [...this.voices]) {
      if (!voice.endless || track !== undefined && voice.track !== track && voice.endless.source !== track || voice.releaseAt <= now) continue;
      if (voice.time > now) {
        voice.release(voice.time);
        this.cleanupVoice(voice);
      } else voice.release(now);
    }
  }
  private sequenceCarry(track: number, patch: Patch, at: number, incoming?: SequenceStart) {
    if (!this.audibleAt(track, at) || !supportsSequenceLegato(patch)) return undefined;
    const voice = this.voices.filter((v) =>
      v.track === track && v.time <= at && v.noteAt < at && v.end > at && v.releaseAt > at &&
      !v.stolen && !v.released && v.retunable && (v.sequenced || v.releaseAt === Infinity) &&
      (!v.endless || !incoming || v.endless.source !== incoming.source || v.endless.at < incoming.at - 1e-9)).at(-1);
    // Every key of the grand strikes its own string; only a slide bends one.
    if (!voice || !(patch.legato && !recordedPiano(patch)) && voice.slideOut !== "step") return undefined;
    const keys = patchDifferences(voice.basePatch, patch);
    if (sameVoiceGraph(voice.basePatch, patch, keys)) return { voice, keys };
    return undefined;
  }
  noteOn(
    track: number,
    note: number,
    velocity: number,
    patch: Patch,
    when = this.context.currentTime,
    duration?: number,
    options: TriggerOptions & { triggerLfo?: boolean } = {},
  ): Voice {
    const c=this.context,start=controlFrame(Math.max(when,c.currentTime),c.sampleRate)/c.sampleRate;
    const { sequence, triggerLfo = true } = options;
    const accent = Number(!!sequence?.accent);
    this.debugCounters.notes++;
    if (!audioBufferLead(c)) this.reportLateNote(track, note, when);
    this.buses[track].strip.resume(this.trackPatches[track] ?? patch, start);
    this.flushNoteReleases(start);
    // Background tabs may delay cleanup timers beyond the next note.
    for (const voice of [...this.voices])
      if (voice.end <= c.currentTime) this.cleanupVoice(voice);
    const sounding = this.voices.filter((v) => v.time <= start && v.end > start && !v.stolen);
    const held = sounding.filter((v) => v.track === track && v.releaseAt > start);
    const attackSeed = triggerLfo ? ++this.attackSerial[track] : this.attackSerial[track];
    const incoming = !options.audition ? sequence?.start : undefined;
    const endless = sequence?.endless ? incoming : undefined;
    if (endless) duration = Infinity;
    const carry = sequence && !options.audition && duration !== undefined ? this.sequenceCarry(track, patch, start, incoming) : undefined;
    const glideHeld = held.some((voice) => voice.noteAt < start);
    if (incoming) {
      for (let i = held.length - 1; i >= 0; i--) {
        const voice = held[i];
        if (voice === carry?.voice || !voice.endless || voice.released ||
          (voice.endless.source === incoming.source ? voice.endless.at >= incoming.at - 1e-9 : voice.noteAt >= start)) continue;
        // Mono's existing retrigger path fades the old voice. Poly and para
        // commit the gate here, before the next note writes its automation.
        if (patch.voiceMode === "mono") continue;
        voice.release(start);
        held.splice(i, 1);
      }
    }
    if (carry && duration !== undefined) {
      const { voice: previousVoice, keys } = carry;
      let glide = patch.glide;
      if (patch.mods.some((route) => route.target === "glide" && route.amount)) {
        const accent = previousVoice.accent, velocity = previousVoice.velocity;
        const planner = new ControlPlanner(c, patch, start, note, velocity, attackSeed, this.lfoClocks.get(track)?.control, track + 1, false, false, accent);
        try {
          for (const [key, value] of Object.entries({ tempo: this.tempo, wheel: this.modwheel, pressure: this.pressures[track], bend: this.bends[track] / 200 }))
            planner.expression(key, value, start);
          glide = modulatedNumber(patch, "glide", start, start, note, velocity, this.modwheel, this.tempo, Infinity,
            { accent, seed: attackSeed, control: (at) => planner.snapshot(at) });
        } finally { planner.dispose(); }
      }
      const locked = this.stepLocked.get(track), from = locked?.get(previousVoice) ?? previousVoice.basePatch;
      this.lockVoice(previousVoice, patch, from, from === previousVoice.basePatch ? keys : patchDifferences(from, patch), start, true);
      locked?.delete(previousVoice);
      previousVoice.basePatch = patch;
      previousVoice.sequenced = true;
      previousVoice.retune(note, start, glide, patch.tune - from.tune);
      previousVoice.endMidiSlide?.(start + NOTE_SLIDE_OVERLAP);
      previousVoice.endMidiSlide = undefined;
      previousVoice.slideOut = sequence?.noteSlide;
      previousVoice.endless = endless;
      previousVoice.gateEnd = endless ? undefined : start + Math.max(1 / c.sampleRate, duration);
      previousVoice.releaseAt = previousVoice.slideOut || endless ? Infinity : previousVoice.gateEnd!;
      this.glideFrom(track, note, start, patch, true, options.chord);
      return previousVoice;
    }
    const effectId = ++this.voiceSerial;
    // Granular voices always keep a planner: the grain scheduler samples it for
    // every new grain, including routes added while the note is held.
    const strikes = reachedPianos(patch).length > 0, struckRoutes = strikes ? GRAND_STRUCK.filter((key) => !MOD_TARGETS[key].trigger && patch.mods.some((r) => r.target === key && r.amount)) : [];
    let control=patch.engine==='granular'||patch.engine==='voice'&&Math.round(patch.voiceSource)===2||struckRoutes.length>0||patch.mods.some(r=>MOD_TARGETS[r.target].trigger)
      ?new ControlPlanner(c,patch,start,note,velocity,attackSeed,this.lfoClocks.get(track)?.control,track+1,false,false,accent):undefined;
    for(const [key,value]of Object.entries({tempo:this.tempo,wheel:this.modwheel,pressure:this.pressures[track],bend:this.bends[track]/200}))control?.expression(key,value,start);
    const p=this.voiceSampler(triggerPatch(patch,start,note,velocity,this.modwheel,this.tempo,this.combAvailable,{accent,pressure:this.pressures[track],pitchbend:this.bends[track]/200,seed:attackSeed,control:control?.snapshot.bind(control)}),track,note),frequency=midiHz(note+p.tune);
    const recorded = strikes ? recordedPiano(p) : undefined, recordings = recorded && grandBank(recorded);
    // Without its recordings the piano is silent. They may just be loading.
    if (recorded && !recordings) void loadGrand(recorded, c.sampleRate);
    const struck = recorded ? Object.fromEntries(GRAND_STRUCK.map((key) => [key, struckRoutes.includes(key)
      ? modulatedNumber(patch, key, start, start, note, velocity, this.modwheel, this.tempo, Infinity,
        { accent, pressure: this.pressures[track], pitchbend: this.bends[track] / 200, seed: attackSeed, control: control?.snapshot.bind(control) })
      : p[key]])) as GrandStruck : undefined;
    // Only grains need further CPU snapshots after the attack. Other voices
    // release their temporary planner instead of retaining a parent history.
    if(p.engine!=="granular"){control?.dispose();control=undefined;}
    const isPara = p.voiceMode === "para";
    const deferRelease = !!sequence && !options.audition && duration !== undefined && supportsSequenceLegato(patch);
    const emphasis = accent && (!isPara || !held.length) ? p.accent : 0;
    const ampScale = velocity * .24 * (isPara ? 1 : 1 + emphasis);
    p.filterDecay *= 1 - .6 * emphasis;
    control?.initial(p);
    const filterVelocityScale = 1 - p.filterVelocity * (1 - velocity);
    const envelopePatch = { ...p, filterAmount: p.filterAmount * filterVelocityScale + Math.sign(p.filterAmount || 1) * emphasis * 2 };
    if (!this.combAvailable && needsAdvancedFilter(p)) throw new Error("Diese Filterfunktionen benötigen AudioWorklet über HTTPS oder localhost.");
    if (!this.combAvailable && (p.engine === "fm" || needsEngineWorklet(p))) throw new Error("Diese Synthese benötigt AudioWorklet über HTTPS oder localhost.");
    if (!this.combAvailable && requiresModulationWorklet(p))
      throw new Error("Diese Modulationsziele benötigen AudioWorklet über HTTPS oder localhost.");
    if (!this.combAvailable && usesAdvancedEffects(p))
      throw new Error("Erweiterte Effects benötigen AudioWorklet über HTTPS oder localhost.");
    const drums = isDrumEngine(p.engine);
    const elektron = isElektronEngine(p.engine);
    const voiceExtras = hasElektronVoiceExtras(p);
    const oneShotEngine = p.engine === "dnDrum" || p.engine === "utility" || p.engine === "techKick" || p.engine === "riser";
    // Tech Kick and Siren & Riser retrigger: Choke ends the track's previous
    // sound of the same engine with a short fade (cutVoice) instead of
    // letting it run into the new one.
    if (p.engine === "techKick" && p.tkChoke < .5 || p.engine === "riser" && p.rsRetrigger < .5)
      for (const victim of sounding)
        if (victim.track === track && victim.time < start && !victim.stolen && victim.patch.engine === p.engine) this.cutVoice(victim, start);
    if (p.voiceMode === "mono" && duration === undefined && !drums && !oneShotEngine) {
      this.monoHeld[track] = this.monoHeld[track].filter(
        (v) => v.note !== note,
      );
      this.monoHeld[track].push({ note, velocity, patch });
    }
    const legato = !drums && !oneShotEngine && !recorded && p.engine !== "dnTone" && p.voiceMode === "mono" && p.legato && held.length > 0;
    const livePrevious = held.at(-1);
    const previousNote = this.glideFrom(track, note, start, p, glideHeld, options.chord);
    // A held voice has followed the edits since its trig (see updateTrack).
    if (legato && duration === undefined && livePrevious?.releaseAt === Infinity && livePrevious.noteAt < start && !livePrevious.sequenced &&
      (livePrevious.basePatch === patch || sameVoiceGraph(livePrevious.basePatch, patch, patchDifferences(livePrevious.basePatch, patch)))) {
      const glide = livePrevious.basePatch.glide === patch.glide ? undefined : patch.glide;
      livePrevious.basePatch = patch;
      livePrevious.retune(note, start, glide);
      if(triggerLfo)livePrevious.triggerLfo(start,attackSeed);
      control?.dispose();
      return livePrevious;
    }
    this.buses[track].effectNote(effectId,note,velocity,p,start,attackSeed,accent);
    this.lfoClocks.get(track)?.update(p,start,true);this.lfoClocks.get(track)?.note(effectId,note,velocity,start,attackSeed,accent);
    const filter = new VoiceFilter(c, p.voiceMode === "para"),
      amp = c.createGain(),
      volume = c.createGain(),
      tremolo = c.createGain(),
      panner = c.createStereoPanner(),
      drive = c.createGain(), preDriveGain = c.createGain(), driveBypass = c.createGain(),
      driveWorklet = this.combAvailable && p.mods.some((m) => m.target === "drive" && m.amount !== 0)
        ? new AudioWorkletNode(c, "phase-voice-drive", { outputChannelCount: [2] })
        : undefined;
    if (p.voiceMode === "mono")
      for (const old of held) {
        old.endMidiSlide?.(start + NOTE_SLIDE_OVERLAP);
        old.endMidiSlide = undefined;
        old.release(start);
        holdParameter(old.amp.gain, start, old.ampAt(start));
        // Low strings of a grand swing slowly and need a longer fade.
        const fade = old.grand ? .1 : .035;
        old.amp.gain.setTargetAtTime(EPS, start, fade / 6);
        old.grand?.hush(start, fade);
        for (const source of old.sources)
          try {
            source.stop(start + fade);
          } catch {
            /* already stopped */
          }
        old.end = start + fade;
        old.stolen = true;
        for (const gate of old.gates) {
          gate.cancelScheduledValues(start);
          gate.setValueAtTime(0, old.end);
        }
        old.releaseAt = start;
        old.released = true;
        this.queueCleanup(old);
      }
    if (recorded) for (const old of sounding) {
      if (old.track !== track || !old.grand || old.stolen || old.time >= start) continue;
      // A hammer lands on the string that still rings: the new sound takes its
      // place. A renewed pedal lets go of the keys no finger holds.
      if (old.note === note) {
        old.grand.replace(start);
        if (old.releaseAt > start) old.release(start); else old.settle?.();
      } else if (Math.round(p.kyPedalMode) === 1 && p.kyPedal > .01 && old.releaseAt <= start + 1e-4 && old.grand.renew(start)) old.settle?.();
    }
    const stealVoice = (victim: Voice) => this.cutVoice(victim, start);
    // Steal order: voices already in their release first (the one furthest
    // into it first), then held voices from the oldest.
    sounding.sort((a, b) => {
      const releasedA = a.releaseAt <= start, releasedB = b.releaseAt <= start;
      if (releasedA !== releasedB) return releasedA ? -1 : 1;
      return releasedA ? a.releaseAt - b.releaseAt || a.time - b.time : a.time - b.time;
    });
    // Layer budgets per class. Every unison layer of a worklet voice is a
    // processor of its own (unison 8 costs about eight voices), so these
    // voices share a budget too, like the machine layers.
    const voiceClass = layerClass(p);
    if (voiceClass) {
      const candidates = sounding.filter((v) => !v.stolen && layerClass(v.patch) === voiceClass);
      const layerCount = (patch: Patch) => isElektronEngine(patch.engine) ? elektronLayerCost(patch)
        : voiceClass === "worklet" ? voiceUnison(patch) : hasElektronVoiceExtras(patch) ? Math.round(patch.unison) : 1;
      let layers = candidates.reduce((sum, v) => sum + layerCount(v.patch), 0);
      const layerLimit = voiceClass === "elektron" || voiceClass === "worklet" ? 48 : voiceClass === "drums" ? 64 : 128;
      while (candidates.length >= MAX_VOICES || layers + layerCount(p) > layerLimit) {
        const victim = candidates.shift(); if (!victim) break;
        layers -= layerCount(victim.patch);
        stealVoice(victim);
      }
    }
    // REPEAT restarts a note up to twenty times a second. Its long tails would
    // fill the limits below with copies of one sound, more than the browser
    // can compute in time; the newest ones cover the older.
    if (sequence?.repeated) {
      const copies = sounding.filter((v) => v.track === track && v.note === note && v.repeated && !v.stolen).sort((a, b) => a.time - b.time);
      for (const victim of copies.slice(0, Math.max(0, copies.length - MAX_REPETITIONS + 1))) stealVoice(victim);
    }
    // A key of the grand goes past filter and drive as long as they would pass
    // it as it is, or do what the common filter of its track does.
    const stage = recordings && this.grandStage(track, recordings, p, start), key = stage && filterKey(p);
    let past = !stage || !key ? undefined : key === stage.filter.key && (!emphasis || opensFilter(p)) ? { gain: c.createGain(), common: true }
      : opensFilter(p) ? { gain: c.createGain(), common: false } : undefined, pastFrom: AudioNode | undefined;
    // Bounded worst-case load: per track and for the whole engine. Such keys
    // cost little and count among themselves.
    const light = (v: Voice) => !!v.grand && !v.filtered?.(), alike = sounding.filter((v) => light(v) === !!past),
      trackLimit = past ? GRAND_TRACK_VOICES : recorded ? GRAND_FILTERED : MAX_TRACK_VOICES, limit = past ? GRAND_VOICES : MAX_VOICES;
    const sameTrack = alike.filter((v) => v.track === track && !v.stolen);
    if (sameTrack.length >= trackLimit)
      for (const victim of sameTrack.slice(0, sameTrack.length - trackLimit + 1)) stealVoice(victim);
    // Rings: polyphony 1, 2 or 4 voices per track, as on the module; the
    // oldest (released first) voice makes room.
    if (p.engine === "rings") {
      const limit = RINGS_POLYPHONY[Math.round(p.rgPoly)] ?? 1;
      const ringing = sounding.filter((v) => v.track === track && !v.stolen && v.patch.engine === "rings");
      if (ringing.length >= limit) for (const victim of ringing.slice(0, ringing.length - limit + 1)) stealVoice(victim);
    }
    const remaining = alike.filter((v) => !v.stolen);
    if (remaining.length >= limit)
      for (const victim of remaining.slice(0, remaining.length - limit + 1)) stealVoice(victim);
    filter.schedule(p, start);
    // A paraphonic voice bypasses its own filter; the bus filter is shared.
    if (p.voiceMode !== "para") filter.Q.value = p.resonance;
    const preDrive = driveWorklet ? undefined : new PreDrive(c, drive, preDriveGain);
    if (driveWorklet) driveWorklet.parameters.forEach((param, key) => {
      if (key === "amount") param.value = p.drive;
      else if (key === "active") param.setValueAtTime(1, start);
    });
    const bus = this.buses[track];
    preDriveGain.gain.value = p.drivePosition >= .5 ? 0 : 1;
    driveBypass.gain.value = p.drivePosition >= .5 ? 1 : 0;
    if (driveWorklet) drive.connect(driveWorklet).connect(preDriveGain);
    else preDrive!.set(p, start, true);
    preDriveGain.connect(filter.input);
    drive.connect(driveBypass).connect(filter.input);
    filter.setNote(note, start);
    (past?.gain ?? filter).connect(amp);
    /** The first setting that asks for a filter of its own fades it in, also on a held key. */
    const passFilter = (next: Patch, at: number) => {
      if (!past || (past.common ? filterKey(next) === stage!.filter.key : opensFilter(next))) return;
      const from = Math.max(at, c.currentTime), fade = (up: boolean) => {
        const gate = c.createGain();
        gate.gain.value = up ? 0 : 1;
        gate.gain.setValueAtTime(up ? 0 : 1, from);
        gate.gain.linearRampToValueAtTime(up ? 1 : 0, from + .012);
        nodes.push(gate);
        return gate;
      };
      past.gain.gain.setValueAtTime(1, from);
      past.gain.gain.linearRampToValueAtTime(0, from + .012);
      filter.connect(fade(true)).connect(amp);
      pastFrom?.connect(drive);
      if (past.common) {
        panner.disconnect();
        panner.connect(fade(false)).connect(stage!.filter.input);
        panner.connect(fade(true)).connect(stage!.input);
      }
      past = undefined;
      targets.cutoff.params = [filter.frequency];
    };
    /** The sound without the routes the common filter follows. */
    const own = (config: Patch) => past ? { ...config, mods: config.mods.filter((route) => !movesFilter(route)) } : config;
    volume.gain.value = p.level;
    // Voice pan spread: a note takes the first free position among the notes
    // still held on this track (not their release tails), so a single line
    // stays in the middle and a chord fans out. Monophonic voices stay put.
    // Only the slots go into the closure: a callback that names `held` puts the
    // list into the scope this voice's methods live in. Every voice would then
    // keep the voices it overlapped alive, and through them all earlier ones.
    const takenSlots = held.map((v) => v.panSlot);
    const panSlot = p.voiceMode === "mono" ? 0
      : PAN_SPREAD_SLOTS.findIndex((_, slot) => !takenSlots.includes(slot));
    const panOffset = p.panSpread * (PAN_SPREAD_SLOTS[panSlot] ?? 0);
    // With modulation version 1 the track bus carries the pan; the voice
    // panner only adds the spread.
    if (p.modVersion === 2 || panOffset !== 0) panner.pan.setValueAtTime(Math.max(-1, Math.min(1, (p.modVersion === 2 ? p.pan : 0) + panOffset)), start);
    // Modulation multiplies the envelope: it cannot reopen a silent/released note.
    amp.connect(tremolo).connect(volume).connect(panner);
    panner.connect(stage ? past?.common ? stage.filter.input : stage.input : isPara ? bus.paraFilter.input : bus.input);
    const env = ampShape(p);
    const sustainAttack = legato && !accent;
    const heldAmp = (at: number) => Math.max(EPS, (isPara ? 1 : sustainAttack ? p.sustain : envelopeAt(env, at - start)) * ampScale);
    let ampRelease: { at: number; level: number; length: number; curve: number } | undefined;
    const ampAt = (at: number) => {
      if (at < start) return EPS;
      if (!ampRelease || at <= ampRelease.at) return heldAmp(at);
      const { at: begin, level, length, curve } = ampRelease;
      return level * (EPS / level) ** ampEnvelopeBend(clamp((at - begin) / length, 0, 1), curve);
    };
    let filterTransition: { at: number; end: number; from: number; to: number } | undefined;
    const filterAt = (at: number) => {
      if (voice.liveCutoff !== undefined) return voice.liveCutoff;
      if (filterTransition && at < filterTransition.end) {
        const { from, to, end, at: begin } = filterTransition;
        return from * (to / from) ** clamp((at - begin) / (end - begin), 0, 1);
      }
      return filterEnvelopeAt(voice.filterEnvelope, at - start);
    };
    if (isPara) amp.gain.setValueAtTime(ampScale, start);
    else if (sustainAttack)
      amp.gain.setValueAtTime(
        Math.max(EPS, ampScale * p.sustain),
        start,
      );
    else scheduleEnvelope(amp.gain, env, start, ampScale);
    if (!isPara) scheduleFilterAD(filter.frequency, envelopePatch, start);
    if (isPara) {
      bus.paraFilter.schedule(p, start);
      bus.paraFilter.Q.setValueAtTime(p.resonance, start);
      if (!held.length) {
        bus.paraStart = start;
        bus.paraPatch = envelopePatch;bus.paraVelocity=velocity;
        bus.paraAmpScale = 1 + emphasis;
        bus.paraAmp.gain.cancelScheduledValues(start);
        scheduleEnvelope(bus.paraAmp.gain, env, start, bus.paraAmpScale);
        bus.paraFilter.frequency.cancelScheduledValues(start);
        scheduleFilterAD(bus.paraFilter.frequency, envelopePatch, start);
      } else {
        // A newly held key extends the common articulation, including a release
        // previously scheduled by an earlier sequencer voice.
        const shared = bus.paraPatch ?? p,
          origin = bus.paraStart,
          elapsed = start - origin;
        const sharedEnv = ampShape(shared);
        holdParameter(bus.paraAmp.gain, start, envelopeAt(sharedEnv, elapsed) * bus.paraAmpScale, false, true);
        scheduleEnvelope(bus.paraAmp.gain, sharedEnv, origin, bus.paraAmpScale, start, false);
        holdParameter(bus.paraFilter.frequency, start, filterEnvelopeAt(shared, elapsed), true, true);
        scheduleFilterAD(bus.paraFilter.frequency, shared, origin, start);
        if (duration === undefined)
          for (const old of held)
            if (Number.isFinite(old.releaseAt)) {
              old.amp.gain.cancelScheduledValues(old.releaseAt);
              old.amp.gain.setValueAtTime(old.velocity * 0.24, old.releaseAt);
              old.amp.gain.linearRampToValueAtTime(EPS, old.releaseAt + 0.025);
            }
      }
    }
    const gates: AudioParam[] = [];
    if (driveWorklet)
      driveWorklet.parameters.forEach((param, key) => { if (key === "active") gates.push(param); });
    const sources: Source[] = [],
      nodes: AudioNode[] = [drive, ...driveWorklet ? [driveWorklet] : [], ...past ? [past.gain] : [], preDriveGain, driveBypass, amp, tremolo, volume, panner],
      pitch: AudioParam[] = [];
    const pitchOffsets = new Map<AudioParam, number>(),
      modwheelParams: AudioParam[] = [],
      keytrackParams: AudioParam[] = [],
      filterEnvParams: { param: AudioParam; scale: number }[] = [],
      pitchModNodes: GainNode[] = [];
    const fixedEnds = new Map<Source, number>();
    let modulationRelease = duration===undefined?Infinity:start+Math.max(1/c.sampleRate,duration);
    // Modulation destinations: AudioParams, or the ownership gates of a
    // paraphonic voice in front of the shared bus filter's AudioParams.
    type Destination = AudioParam | AudioNode;
    const link = (from: AudioNode, to: Destination) => { if (to instanceof AudioParam) from.connect(to); else from.connect(to); };
    const bindings: Record<string, { param: Destination; weight: number }[]> = {};
    const routeOutputs: Record<string, GainNode[]> = {};
    const weightedOutputs = new Map<GainNode, Map<number, GainNode>>();
    // Paraphonic voices share one filter. Only the priority voice may
    // modulate it, see renderParaOwnership(); otherwise every held note
    // would add its own modulation to the shared filter.
    const busGates: GainNode[] = [], gatedParams = new Map<AudioParam, GainNode>();
    // The parts a grand's keys share are such parameters in every voice mode.
    const busParam = (param: AudioParam, shared = p.voiceMode === "para"): Destination => {
      if (!shared) return param;
      let gate = gatedParams.get(param);
      if (!gate) {
        gate = c.createGain();
        gate.gain.value = 0;
        gate.connect(param);
        gatedParams.set(param, gate);
        busGates.push(gate);
        nodes.push(gate);
      }
      return gate;
    };
    const connectBinding = (output: GainNode, param: Destination, weight: number) => {
      if (weight === 1) { link(output, param); return; }
      const cache = weightedOutputs.get(output) ?? new Map<number, GainNode>();
      weightedOutputs.set(output, cache);
      let scaled = cache.get(weight);
      if (!scaled) {
        scaled = c.createGain();
        scaled.gain.value = weight;
        output.connect(scaled);
        cache.set(weight, scaled);
        nodes.push(scaled);
      }
      link(scaled, param);
    };
    const bind = (key: string, param: Destination, weight = 1) => {
      (bindings[key] ??= []).push({ param, weight });
      for (const output of routeOutputs[key] ?? []) connectBinding(output, param, weight);
    };
    const routed = (key: string) => p.mods.some((m) => m.target === key && m.amount !== 0);
    // Linear base values (param = value × weight) that knob edits update on a
    // held voice; modulation adds its offset to them (see boundedControl).
    const liveBases: { key: Param; param: AudioParam; weight: number; offset: number }[] = [];
    const bindLive = (key: Param, param: AudioParam, weight = 1, offset = 0) => { liveBases.push({ key, param, weight, offset }); bind(key, param, weight); };
    const grainReadings=new Map<AudioBufferSourceNode,GrainModulationReading>();
    const grainTargets=new Set(p.mods.filter(r=>r.amount&&GRAIN_CONTROL_SET.has(r.target)).map(r=>r.target));
    const captureGrains=c instanceof AudioContext&&grainTargets.size>0;
    let grainSerial=0;
    let grainReading:ModulationReading|undefined;
    const numberAt = (key: GrainControl, at: number) => {
      const value=modulatedNumber(p,key,at,start,note,velocity,this.modwheel,this.tempo,modulationRelease,{accent,pressure:this.pressures[track],pitchbend:this.bends[track]/200,seed:attackSeed,control:control?.snapshot.bind(control)});
      if(grainReading&&grainTargets.has(key)){grainReading.values[key]=value;grainReading.bases![key]=getParameter(p,key);}
      return value;
    };
    if (driveWorklet)
      driveWorklet.parameters.forEach((param, key) => { if (key === "amount") bind("drive", param); });
    let physicalBuffer: AudioBuffer | undefined;
    let physicalRate = 1;
    const grainTimers: number[] = [];
    const grainSchedulers: ((until: number) => void)[] = [];
    let grainVoiceEnd=Infinity;
    const initialNote = note;
    const pitchMoves = [{ at: start, end: start + (previousNote === undefined ? 0 : p.glide), from: previousNote ?? note, to: note }];
    const pitchMoveIndex = (at: number) => {
      let low = 0, high = pitchMoves.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (pitchMoves[mid].at <= at) low = mid + 1; else high = mid;
      }
      return Math.max(0, low - 1);
    };
    const pitchAt = (at: number, move = pitchMoves[pitchMoveIndex(at)]) =>
      at >= move.end ? move.to : move.from + (move.to - move.from) * Math.max(0, (at - move.at) / (move.end - move.at));
    let pitchShift = 0;
    const applyPitch = (param: AudioParam, offset = 0, grain?: { at: number; end: number }) => {
      offset += pitchShift;
      pitch.push(param);
      bind("tune", param, 100);
      pitchOffsets.set(param, offset);
      for (const mod of pitchModNodes) mod.connect(param);
      const target = offset + this.bends[track];
      if (grain) {
        const base = target - (note - initialNote) * 100;
        const index = pitchMoveIndex(grain.at), move = pitchMoves[index];
        param.setValueAtTime(base + (pitchAt(grain.at, move) - initialNote) * 100, grain.at);
        for (let i = index; i < pitchMoves.length; i++) {
          const movement = pitchMoves[i];
          if (movement.at >= grain.end) break;
          const edge = Math.min(movement.end, pitchMoves[i + 1]?.at ?? Infinity, grain.end);
          if (i > index) param.setValueAtTime(base + (movement.from - initialNote) * 100, movement.at);
          if (edge > Math.max(grain.at, movement.at))
            param.linearRampToValueAtTime(base + (pitchAt(edge, movement) - initialNote) * 100, edge);
        }
        return;
      }
      param.setValueAtTime(target, start);
      if (previousNote !== undefined) {
        param.setValueAtTime(target + (previousNote - note) * 100, start);
        param.linearRampToValueAtTime(target, start + p.glide);
      }
    };
    // The sub oscillator is built when the note starts with it, or later when
    // its level is raised or routed on the held voice (updateBases,
    // prepareTargets). Its level follows knob edits and lock trigs.
    const subAllowed = p.engine !== "granular" && p.engine !== "sampler" && p.engine !== "physical" && !drums && !elektron;
    let subBuilt = false;
    const buildSub = (sound: Patch, at: number, fade: boolean) => {
      subBuilt = true;
      const osc = c.createOscillator(), level = c.createGain();
      osc.type = (["sine", "triangle", "sawtooth", "square"] as const)[Math.round(sound.subWave)];
      osc.frequency.value = frequency * 2 ** sound.subOctave;
      applyPitch(osc.detune);
      level.gain.value = fade ? 0 : sound.sub;
      if (fade) level.gain.setTargetAtTime(sound.sub, at, .015);
      osc.connect(level).connect(drive);
      sources.push(osc);
      nodes.push(level);
      bindLive("sub", level.gain);
      osc.start(start);
    };
    const layers = voiceExtras ? voiceUnison(p) : 1;
    // A single layer sits in the middle. There its panner passes stereo as it
    // is and turns mono into stereo at -3 dB, which doubles the work of the
    // whole chain after it. A mono layer gets that level from its gain instead
    // and stays mono up to the voice panner, which always takes two channels,
    // so that it pans as before.
    const centred = layers === 1 && !routed("unisonWidth");
    panner.channelCount = 2;
    panner.channelCountMode = "explicit";
    let fmSource: FmSource | undefined;
    const engineSources: EngineSource[] = [];
    let grand: GrandVoice | undefined;
    const enhanced = !recorded && needsEngineWorklet(p);
    // Drums in envelope mode Gate follow the note like any other voice.
    let oneShotDuration = drums && drumGate(p) ? undefined : p.engine === "kicks" ? kickDuration(p)
      : p.engine === "snare" ? snareDuration(p, c instanceof AudioContext)
      : p.engine === "hats" ? hatDuration(p, c instanceof AudioContext)
      : elektron ? elektronOneShot(p, c instanceof AudioContext, this.tempo) : undefined;
    let twin = p.engine === "utility" && p.utilityMachine === 0 ? ([1, 2] as const).map((slot) => {
      const choice = slot === 1 ? p.twSample1 : p.twSample2;
      const selected = twinSelection(choice);
      const data = twinPayload(p, slot);
      const buffer = selected.id ? this.builtin(selected.id) : data ? this.sampleCache.get(data) : undefined;
      return buffer ? { buffer, rootHz: midiHz(selected.root) } : undefined;
    }) : undefined;
    if (p.engine === "techKick") {
      const buffer = this.techSampleBuffer(p);
      twin = buffer ? [{ buffer, rootHz: 261.63 }] : [undefined];
    }
    const previousTone = p.engine === "dnTone" ? sounding.filter((v) => v.track === track && v.patch.engine === "dnTone")
      .reduce<Voice | undefined>((latest, candidate) => !latest || candidate.time > latest.time ? candidate : latest, undefined) : undefined;
    let slot: number | undefined;
    if (p.engine === "rings") {
      const polyphony = RINGS_POLYPHONY[Math.round(p.rgPoly)] ?? 1;
      slot = this.ringsSlots[track] % polyphony;
      this.ringsSlots[track] = (slot + 1) % polyphony;
    }
    // prepare() waits for the own tables. One that is not there yet stays
    // silent: the built-in waves in its place are another sound.
    const ownTable = p.wtTable && playsTables(p) ? readyWavetable(p.wtTable) ?? silentWavetable(p.wtTable) : undefined;
    const elektronPlayback = elektron ? { tempo: this.tempo, twin, slot, track, previous: previousTone ? {
      age: start - previousTone.time,
      release: previousTone.releaseAt <= start ? previousTone.releaseAt - previousTone.time : -1,
    } : undefined, table: ownTable && (p.engine === "plaits" || p.engine === "braids") ? moduleTable(ownTable, p.engine) : undefined } : undefined;
    if (p.engine === "fm") {
      const fm = new FmSource(c, p);
      fmSource = fm;
      fm.frequency.value = frequency;
      applyPitch(fm.detune);
      // Note tracking / glide belongs to the ratio reference. Fixed-Hz operators
      // still receive transpose, pitch bend and deliberate pitch modulation.
      fm.detune.cancelScheduledValues(start);
      fm.detune.setValueAtTime(this.bends[track], start);
      if (previousNote !== undefined) {
        fm.frequency.setValueAtTime(midiHz(previousNote + p.tune), start);
        fm.frequency.exponentialRampToValueAtTime(frequency, start + p.glide);
      }
      bind("unisonDetune", fm.param("unisonDetune"));
      bind("unisonWidth", fm.param("unisonWidth"));
      for (const key of FM_KEYS) if (!FM_TARGETS[key].trigger) bind(key, fm.param(key));
      fm.connect(drive); fm.start(start); sources.push(fm);
    }
    for (let layer = 0; layer < (p.engine === "fm" ? 0 : layers); layer++) {
      const position = layers === 1 ? 0 : (layer / (layers - 1)) * 2 - 1;
      const layerDetune =
        position * p.unisonDetune + (Math.random() - 0.5) * p.drift;
      // Every gain counts while many keys of the grand ring: its own is the sink.
      if (recordings) grand = new GrandVoice(c, recordings, struck!, note + p.tune, velocity, start);
      const layerSink = grand?.output ?? c.createGain();
      if (!grand) {
        layerSink.gain.value = 1 / layers;
        nodes.push(layerSink);
      }
      // What the layer's sources deliver. "steady" is a processor's stereo; the
      // channels of recordings come and go with them, and a filter restarts
      // when its channel count changes.
      let channels: "mono" | "steady" | "stereo" = "mono";
      const applyLayerPitch = (param: AudioParam, offset = 0, grain?: { at: number; end: number }) => {
        applyPitch(param, offset + layerDetune, grain);
        bind("unisonDetune", param, position);
      };
      const makeSpectral = (engine: string, freq = frequency, detune = 0, table?: Wavetable) => {
        const osc = new SpectralSource(c, p, engine, Math.max(8, Math.floor(96 / layers)), position, table);
        osc.frequency.value = freq;
        applyLayerPitch(osc.detune, detune);
        for (const key of osc.keys) if (!MOD_TARGETS[key].trigger) bind(key, osc.param(key));
        sources.push(osc);
        osc.start(start);
        return osc;
      };
      const addSpectral = (gain: number, detune = 0, engine: string = p.engine, freq = frequency, table?: Wavetable) => {
        const osc = makeSpectral(engine, freq, detune, table), level = c.createGain();
        level.gain.value = gain;
        osc.connect(level).connect(layerSink);
        nodes.push(level);
        return { osc, level };
      };
      const addLayerOsc = (
        wave: OscillatorType,
        freq: number,
        gain: number,
        detune = 0,
      ) => {
        const osc = c.createOscillator(),
          level = c.createGain();
        osc.type = wave;
        osc.frequency.value = freq;
        applyLayerPitch(osc.detune, detune);
        level.gain.value = gain;
        if (wave === "square" && Math.abs(p.pulseWidth - 0.5) > 0.001) {
          osc.setPeriodicWave(this.periodicWave(`pulse|${p.pulseWidth}`, () => {
            const real = new Float32Array(65),
              imag = new Float32Array(65);
            for (let n = 1; n < 65; n++) {
              real[n] = Math.sin(n * 2 * Math.PI * p.pulseWidth) / (n * Math.PI);
              imag[n] =
                (1 - Math.cos(n * 2 * Math.PI * p.pulseWidth)) / (n * Math.PI);
            }
            return { real, imag };
          }));
        }
        osc.connect(level).connect(layerSink);
        nodes.push(level);
        sources.push(osc);
        osc.start(start);
        return osc;
      };
      const makeEngine = (sample?: AudioBuffer) => {
        const source = new EngineSource(c, p, sample, velocity, elektronPlayback, centred);
        // The sampler counts as stereo: a mono recording keeps its full level.
        if (source.stereo || sample) channels = "steady";
        source.frequency.value = frequency;
        applyLayerPitch(source.detune);
        // Ratio references glide; fixed-Hz modulators retain their independent pitch.
        source.detune.cancelScheduledValues(start);
        source.detune.setValueAtTime(layerDetune + this.bends[track], start);
        if (previousNote !== undefined) {
          source.frequency.setValueAtTime(midiHz(previousNote + p.tune), start);
          source.frequency.exponentialRampToValueAtTime(frequency, start + p.glide);
        }
        for (const key of source.keys) if (!(key in MOD_TARGETS) || !MOD_TARGETS[key as keyof typeof MOD_TARGETS].trigger) bind(key, source.param(key));
        source.connect(layerSink); source.start(start); sources.push(source); engineSources.push(source);
        return source;
      };
      if (enhanced && (drums || elektron || ["subtractive", "ring", "physical"].includes(p.engine))) makeEngine();
      if (grand) {
        channels = "steady";
        for (const { param, cents } of grand.pitch) applyLayerPitch(param, cents);
        sources.push(...grand.sources);
        nodes.push(...grand.nodes);
        grand.tail.connect(volume);
        const neutral = grand.shelfBase - GRAND_TONE / 2;
        grand.shelf.value = neutral + GRAND_TONE * p.kyTone;
        bindLive("kyTone", grand.shelf, GRAND_TONE, neutral);
      }
      if (p.engine === "subtractive" && !enhanced) {
        const add = (wave: Patch["wave"], second: boolean) => {
          const gain = second ? p.mix * .7 : 1 - p.mix * .5;
          const detune = (second ? .5 : -.5) * p.detune + (second ? p.osc2Tune * 100 : 0);
          let osc: OscillatorNode | SpectralSource;
          if (wave === "square" && routed("pulseWidth") && this.combAvailable) {
            const result = addSpectral(gain, detune, "pulse");
            osc = result.osc;
            bind("mix", result.level.gain, second ? .7 : -.5);
          } else {
            osc = addLayerOsc(wave, frequency, gain, detune);
            const level = nodes[nodes.length - 1] as GainNode;
            bind("mix", level.gain, second ? .7 : -.5);
          }
          bind("detune", osc.detune, second ? .5 : -.5);
          if (second) bind("osc2Tune", osc.detune, 100);
        };
        add(p.wave, false);
        add(p.wave2, true);
      }
      if (p.engine === "wavetable") {
        // Warp needs the worklet: it bends the waveform in time.
        if (this.combAvailable && (enhanced || SPECTRAL_KEYS.some(routed) || Math.abs(p.wtWarp) > 0)) {
          const first = addSpectral(.8, -p.detune / 2, p.engine, frequency, ownTable);
          bind("detune", first.osc.detune, -.5);
          if (p.detune > .05 || routed("detune")) {
            const second = addSpectral(.5, p.detune / 2, p.engine, frequency, ownTable);
            bind("detune", second.osc.detune, .5);
          }
        } else {
        const wave = this.periodicWave(`wavetable|${p.wavetable}|${p.shape}|${p.wtWarp}|${p.wtFormant}|${p.brightness}`, () => wavetableSpectrum(
          p.wavetable,
          p.shape,
          p.wtWarp,
          p.wtFormant,
          p.brightness,
        ));
        const first = addLayerOsc("sine", frequency, .8, -p.detune / 2);
        first.setPeriodicWave(wave);
        bind("detune", first.detune, -.5);
        if (p.detune > 0.05 || routed("detune")) {
          const second = addLayerOsc("sine", frequency, .5, p.detune / 2);
          second.setPeriodicWave(wave);
          bind("detune", second.detune, .5);
        }
        }
      }
      if (p.engine === "additive") {
        if (this.combAvailable && (enhanced || SPECTRAL_KEYS.some(routed))) addSpectral(.85);
        else {
        const real = new Float32Array(65),
          imag = new Float32Array(65);
        for (let n = 1; n <= Math.round(p.harmonics); n++) {
          const peak = Math.exp(-(((n - p.spectralPeak) / 2) ** 2));
          imag[n] =
            Math.pow(n, -(2.5 - p.brightness * 2 - p.spectralTilt)) *
            (1 - p.shape * 0.8 + (n % 2 ? p.shape * 0.8 : 0)) *
            (1 + peak * p.spectralResonance * 5);
        }
        if (p.inharmonicity < 0.0001)
          addLayerOsc("sine", frequency, 0.85).setPeriodicWave(
            this.periodicWave(`additive|${Math.round(p.harmonics)}|${p.spectralPeak}|${p.brightness}|${p.spectralTilt}|${p.shape}|${p.spectralResonance}`, () => ({ real, imag })),
          );
        else {
          let energy = 0;
          for (const amplitude of imag) energy += Math.abs(amplitude);
          const count = Math.min(
            Math.round(p.harmonics),
            Math.max(8, Math.floor(96 / layers)),
          );
          for (let n = 1; n <= count; n++)
            addLayerOsc(
              "sine",
              frequency * n * Math.sqrt(1 + p.inharmonicity * n * n),
              imag[n] / Math.max(1, energy),
            );
        }
        }
      }
      if (p.engine === "ring" && !enhanced) {
        const carrier = c.createOscillator(),
          mod = c.createOscillator();
        const ringGain = c.createGain(), depth = c.createGain(),
          wet = c.createGain(), dry = c.createGain();
        carrier.type = p.wave;
        carrier.frequency.value = frequency;
        applyLayerPitch(carrier.detune);
        mod.type = p.wave2;
        mod.frequency.value = Math.max(
          0.01,
          frequency * p.fmRatio + (p.engine === "ring" ? p.ringOffset : 0),
        );
        bind("fmRatio", mod.frequency, frequency);
        bind("ringOffset", mod.frequency);
        applyLayerPitch(mod.detune);
        ringGain.gain.value = (1 - p.shape) * .5 + (p.ringBiasMode >= .5 ? p.ringBias : 0);
        depth.gain.value = .5 + p.shape * .5;
        wet.gain.value = p.ringDepth;
        dry.gain.value = 1 - p.ringDepth + p.ringDry + (p.ringBiasMode < .5 ? p.ringBias : 0);
        bind("shape", ringGain.gain, -.5);
        bind("shape", depth.gain, .5);
        bind("ringDepth", wet.gain);
        bind("ringDepth", dry.gain, -1);
        bind("ringDry", dry.gain);
        bind("ringBias", p.ringBiasMode < .5 ? dry.gain : ringGain.gain);
        carrier.connect(dry).connect(layerSink);
        mod.connect(depth);
        depth.connect(ringGain.gain);
        carrier.connect(ringGain);
        ringGain.connect(wet).connect(layerSink);
        sources.push(carrier, mod);
        nodes.push(ringGain, depth, wet, dry);
        carrier.start(start);
        mod.start(start);
      }
      if (p.engine === "physical" && !enhanced) {
        if (!physicalBuffer) {
          const count = Math.ceil(
              c.sampleRate * Math.min(12, p.stringDecay * 1.5),
            ),
            buffer = c.createBuffer(1, count, c.sampleRate),
            d = buffer.getChannelData(0),
            period = Math.max(2, Math.round(c.sampleRate / frequency + .5 - p.dispersion * .2)),
            line = new Float32Array(period);
          for (let i = 0; i < period; i++)
            line[i] =
              (p.excitation === "bow"
                ? Math.sin((i / period) * Math.PI * 2) * 0.6 +
                  (Math.random() * 2 - 1) * 0.4
                : Math.random() * 2 - 1) *
              (0.3 + p.brightness * 0.7);
          {
            const original = line.slice(),
              offset = Math.max(1, Math.floor(period * p.pluckPosition));
            for (let i = 0; i < period; i++)
              line[i] -=
                original[(i + offset) % period] *
                (p.excitation === "pick" ? 0.9 : 0.4);
          }
          const loss = Math.exp(-4 / (frequency * p.stringDecay));
          for (let i = 0; i < count; i++) {
            const index = i % period,
              next = (index + 1) % period;
            const val =
              (line[index] * (0.5 + p.dispersion * 0.2) +
                line[next] * (0.5 - p.dispersion * 0.2)) *
              p.damping * loss;
            d[i] = line[index];
            line[index] = val;
          }
          const neighbor = .5 - p.dispersion * .2;
          let lo = 0, hi = Math.min(Math.PI * 2, Math.PI * 2 / (period - 1));
          for (let iteration = 0; iteration < 32; iteration++) {
            const w = (lo + hi) / 2;
            const phase = Math.atan2(neighbor * Math.sin(w), 1 - neighbor + neighbor * Math.cos(w));
            if (period * w - phase < Math.PI * 2) lo = w; else hi = w;
          }
          physicalRate = frequency / (((lo + hi) / 2) * c.sampleRate / (Math.PI * 2));
          physicalBuffer = buffer;
        }
        const source = c.createBufferSource();
        source.buffer = physicalBuffer;
        source.playbackRate.value = physicalRate;
        applyLayerPitch(source.detune);
        const body = c.createBiquadFilter();
        body.type = "peaking";
        body.frequency.value = 180 + p.bodySize * 650;
        body.Q.value = 0.7 + p.bodySize * 3;
        body.gain.value = p.bodySize * 12;
        bind("bodySize", body.frequency, 650);
        bind("bodySize", body.Q, 3);
        bind("bodySize", body.gain, 12);
        source.connect(body).connect(layerSink);
        if (routed("brightness")) {
          const tone = c.createBiquadFilter();
          tone.type = "lowpass";
          tone.frequency.value = 500 + p.brightness * 17500;
          body.disconnect(layerSink);
          body.connect(tone).connect(layerSink);
          bind("brightness", tone.frequency, 17500);
          nodes.push(tone);
        }
        nodes.push(body);
        sources.push(source);
        source.start(start);
      }
      if (p.engine === "sampler" || p.engine === "granular") {
        const sample =
            (p.sample && (this.voiceRegions.get(p.sample) ?? this.sampleCache.get(p.sample))) ||
            this.builtin(
              p.engine === "granular" ? p.grainSampleId : p.sampleId,
            ),
          rate = 2 ** ((note + p.tune - p.sampleRoot) / 12);
        // Reverse plays the reversed buffer; the trimmed region is mirrored so
        // the chosen part of the recording plays backwards (see sample-worklet).
        const reversed = p.engine === "sampler" && p.sampleReverse >= .5;
        const trimStart = Math.min(p.sampleStart, p.sampleEnd - 0.01), trimEnd = Math.max(p.sampleEnd, p.sampleStart + 0.01);
        const sampleStart = (reversed ? 1 - trimEnd : trimStart) * sample.duration,
          sampleEnd = (reversed ? 1 - trimStart : trimEnd) * sample.duration;
        const loopStartFraction = Math.min(p.sampleLoopStart, p.sampleLoopEnd - 0.01), loopEndFraction = Math.max(p.sampleLoopEnd, p.sampleLoopStart + 0.01);
        if (p.engine === "sampler" && enhanced) {
          makeEngine(p.sampleReverse >= .5 ? this.reverse(sample) : sample);
          if (p.samplePlayback === 1) {
            const region = sampleRegion(p, sample.duration, velocity);
            oneShotDuration = Math.max(oneShotDuration ?? 0, (region.end-region.start) * (p.sampleStretchMode >= .5 ? p.sampleStretch : 1 / (rate * 2 ** ((p.sampleFine+layerDetune+this.bends[track])/1200))));
          }
        } else if (p.engine === "sampler") {
          const source = c.createBufferSource();
          if (sample.numberOfChannels > 1) channels = "stereo";
          source.buffer =
            p.sampleReverse >= 0.5 ? this.reverse(sample) : sample;
          source.playbackRate.value = rate * 2 ** (p.sampleFine / 1200);
          applyLayerPitch(source.detune);
          bind("sampleRoot", source.detune, -100);
          bind("sampleFine", source.detune);
          source.loop = p.sampleLoop;
          source.loopStart =
            sampleStart + (reversed ? 1 - loopEndFraction : loopStartFraction) * (sampleEnd - sampleStart);
          source.loopEnd =
            sampleStart + (reversed ? 1 - loopStartFraction : loopEndFraction) * (sampleEnd - sampleStart);
          const fade = c.createGain();
          const clipDuration =
            (sampleEnd - sampleStart) /
            (source.playbackRate.value *
              2 ** ((layerDetune + this.bends[track]) / 1200));
          const edge = p.sampleLoop
            ? p.sampleFade
            : Math.min(p.sampleFade, clipDuration * 0.45);
          fade.gain.setValueAtTime(edge > 0 ? 0 : 1, start);
          if (edge > 0) fade.gain.linearRampToValueAtTime(1, start + edge);
          if (!p.sampleLoop && edge > 0) {
            const end = start + clipDuration;
            fade.gain.setValueAtTime(1, end - edge);
            fade.gain.linearRampToValueAtTime(0, end);
          }
          source.connect(fade).connect(layerSink);
          nodes.push(fade);
          sources.push(source);
          source.start(
            start,
            sampleStart,
            p.sampleLoop ? undefined : sampleEnd - sampleStart,
          );
        } else {
          channels = "stereo";
          // Live clouds are replenished with a short lookahead, without accumulating ended grains.
          let cursor = start, scanOffset = 0, scanAt = start;
          let deadline=duration===undefined || deferRelease
            ? Infinity : start+Math.max(1/c.sampleRate,duration)+p.release;
          type GrainPlan = { offset: number; length: number; rate: number; reverse: boolean; pan: number; shape: number; attack: number; release: number; window: number; amplitude: number; end: number; controls?:ModulationReading };
          let recent: GrainPlan[] = [], frozen: GrainPlan[] = [], freezeIndex = 0, wasFrozen = false;
          const motionPhase = Math.random() * Math.PI * 2;
          const scheduleGrains = (until: number) => {
            if (c instanceof AudioContext && cursor < c.currentTime - 0.1)
              cursor = c.currentTime;
            while (cursor < until) {
              const at = cursor,
                source = c.createBufferSource(),
                window = c.createGain();
              grainReading=captureGrains?{values:{},bases:{},sources:{},time:at}:undefined;
              const sync = numberAt("grainSync", at) >= .5;
              const density = sync ? Math.min(128, this.tempo / 60 / GRAIN_BEATS[Math.round(numberAt("grainSyncDivision", at))]) : numberAt("grainDensity", at);
              const freeze = numberAt("grainFreeze", at) >= .5;
              if (freeze && !wasFrozen) { frozen = recent.filter((g) => g.end > at); if (!frozen.length) frozen = recent.slice(-1); freezeIndex = 0; }
              if (!freeze) frozen = [];
              wasFrozen = freeze;
              if (!freeze) scanOffset += (at - scanAt) * numberAt("grainScan", at) * .15;
              scanAt = at;
              cursor += 1 / density;
              const scatter = (Math.random() - .5) * numberAt("grainPitch", at);
              const pitchNote = pitchMoves[pitchMoveIndex(at)].to;
              const quantized = quantizeGrain(pitchNote + p.tune + scatter, numberAt("grainQuantize", at), numberAt("grainScaleRoot", at));
              const pitchRate = 2 ** ((quantized - p.sampleRoot - (pitchNote - initialNote)) / 12);
              const actualRate = pitchRate * 2 ** ((pitchAt(at) - initialNote) / 12 + (layerDetune + this.bends[track]) / 1200);
              const proposedLength = Math.min(numberAt("grainSize", at), sample.duration / actualRate);
              const proposedOffset = clamp(((((numberAt("position", at) + scanOffset) % 1) + 1) % 1) * sample.duration + (Math.random() - .5) * numberAt("spread", at) * sample.duration, 0, Math.max(0, sample.duration - proposedLength * actualRate));
              const plan: GrainPlan = frozen.length ? { ...frozen[freezeIndex++ % frozen.length], end: at + frozen[(freezeIndex-1)%frozen.length].length } : {
                offset: proposedOffset, length: proposedLength, rate: pitchRate, reverse: Math.random() < numberAt("grainReverse", at),
                pan: clamp((Math.random() * 2 - 1) * numberAt("grainPan", at) + Math.sin((at-start)*Math.PI*2*numberAt("grainMotionRate",at)+motionPhase)*numberAt("grainStereoMotion",at) + Math.sin((at-start)*.37+motionPhase*1.7)*numberAt("grainDrift",at), -1, 1),
                shape: Math.round(numberAt("grainWindowShape",at)), attack: numberAt("grainAttack",at), release: numberAt("grainRelease",at), window: numberAt("grainWindow",at),
                amplitude: .75 / Math.sqrt(Math.max(1, density * proposedLength)), end: at + proposedLength,
              };
              if(captureGrains){
                // Freeze reuses the audible grain's controls, rather than the
                // freshly calculated proposal that was discarded by the planner.
                const selected=frozen.length?plan.controls:grainReading;
                const values={...selected?.values},bases={...selected?.bases};
                for(const key of GRAIN_CLOCK_CONTROLS){
                  delete values[key];delete bases[key];
                  if(grainReading?.values[key]!==undefined){values[key]=grainReading.values[key];bases[key]=grainReading.bases![key];}
                }
                plan.controls={values,bases,sources:{},time:at};
              }
              if (!freeze || !frozen.length) { recent = recent.filter((g) => g.end > at); recent.push(plan); if (freeze) frozen = [plan]; }
              const { length, offset } = plan;
              source.buffer = plan.reverse ? this.reverse(sample) : sample;
              source.playbackRate.value = plan.rate;
              applyLayerPitch(source.detune, 0, { at, end: at + length });
              bind("sampleRoot", source.detune, -100);
              if (plan.shape === 0 && plan.attack === 0 && plan.release === 0) {
                window.gain.setValueAtTime(0, at);
                window.gain.linearRampToValueAtTime(plan.amplitude, at + length * plan.window);
                window.gain.linearRampToValueAtTime(0, at + length);
              } else window.gain.setValueCurveAtTime(grainEnvelope(plan.shape, length, plan.attack, plan.release, plan.window, plan.amplitude), at, Math.max(1/c.sampleRate,length));
              source.connect(window);
              const grainPan = c.createStereoPanner();
              grainPan.pan.value = plan.pan;
              window.connect(grainPan).connect(layerSink);
              nodes.push(grainPan);
              sources.push(source);
              nodes.push(window);
              source.start(at, offset);
              const stop=Math.min(at+length,c instanceof OfflineAudioContext?voice.end:grainVoiceEnd);
              source.stop(stop);
              fixedEnds.set(source,stop);
              if(plan.controls)grainReadings.set(source,{id:++grainSerial,start:at,end:stop,frozen:freeze,reading:plan.controls});
              source.onended = () => {
                grainReadings.delete(source);
                source.disconnect();
                fixedEnds.delete(source);
                window.disconnect();
                grainPan.disconnect();
                const gi = nodes.indexOf(grainPan);
                if (gi >= 0) nodes.splice(gi, 1);
                const si = sources.indexOf(source);
                if (si >= 0) sources.splice(si, 1);
                const ni = nodes.indexOf(window);
                if (ni >= 0) nodes.splice(ni, 1);
                const pi = pitch.indexOf(source.detune);
                if (pi >= 0) pitch.splice(pi, 1);
                pitchOffsets.delete(source.detune);
                for (const key of Object.keys(bindings))
                  bindings[key] = bindings[key].filter((b) => b.param !== source.detune);
                for (const mod of [...pitchModNodes, ...Object.values(routeOutputs).flat(), ...[...weightedOutputs.values()].flatMap((cache) => [...cache.values()])])
                  try {
                    mod.disconnect(source.detune);
                  } catch {
                    /* The voice may already have been disconnected. */
                  }
              };
            }
          };
          const grainLookahead = .15 + audioBufferLead(c);
          grainSchedulers.push(until=>{
            deadline=until;
            if(c instanceof AudioContext)scheduleGrains(Math.min(deadline,c.currentTime+grainLookahead));
          });
          if(c instanceof OfflineAudioContext){
            // All shared clock note/config events must exist before looking
            // through the whole note. Later voices can modulate its FREE rate.
            this.offlineGrains.push(()=>scheduleGrains(Math.min(deadline,voice.end)));
          }else{
            const until = audioBufferLead(c) ? Math.max(start + .15, c.currentTime + grainLookahead) : start + .15;
            const firstGate = duration !== undefined && !(deferRelease && sequence?.noteSlide)
              ? start + Math.max(1 / c.sampleRate, duration) : Infinity;
            scheduleGrains(Math.min(deadline, until, firstGate));
            const timer=window.setInterval(()=>{
              const gate = voice.sequenced && !voice.released ? voice.releaseAt : Infinity;
              const until=Math.min(deadline,voice.end,gate,c.currentTime+grainLookahead);
              scheduleGrains(until);
              if(until>=Math.min(deadline,voice.end)){
                window.clearInterval(timer);
                const index=grainTimers.indexOf(timer);if(index>=0)grainTimers.splice(index,1);
              }
            },25);
            grainTimers.push(timer);
          }
        }
      }
      if (centred && channels !== "stereo") {
        if (channels === "mono") layerSink.gain.value = Math.SQRT1_2;
        layerSink.connect(past?.gain ?? drive);
        pastFrom = layerSink;
      } else {
        const layerPan = c.createStereoPanner();
        layerPan.pan.value = position * p.unisonWidth;
        layerSink.connect(layerPan).connect(drive);
        nodes.push(layerPan);
        bindLive("unisonWidth", layerPan.pan, position);
      }
    }
    if (subAllowed && (p.sub > 0.001 || routed("sub"))) buildSub(p, start, false);
    // Noise is built when the note starts with it, or later when its knob is
    // turned up on the held voice (updateBases).
    const noiseAllowed = !drums && voiceExtras;
    let noiseBuilt = false;
    const buildNoise = (level: number, color: number, at: number, fade: boolean) => {
      noiseBuilt = true;
      const source = c.createBufferSource(), gain = c.createGain(), shelf = c.createBiquadFilter();
      source.buffer = this.noise;
      source.loop = true;
      gain.gain.value = fade ? 0 : level * NOISE_GAIN;
      if (fade) gain.gain.setTargetAtTime(level * NOISE_GAIN, at, .015);
      bindLive("noise", gain.gain, NOISE_GAIN);
      // A 0 dB shelf passes the noise unchanged.
      shelf.type = "lowshelf"; shelf.frequency.value = 1000; shelf.gain.value = -color * 24;
      bindLive("noiseColor", shelf.gain, -24);
      source.connect(gain).connect(shelf).connect(drive);
      sources.push(source);
      nodes.push(gain, shelf);
      source.start(at);
    };
    if (noiseAllowed && (p.noise > 0.001 || routed("noise"))) buildNoise(p.noise, p.noiseColor, start, false);
    // Modulation is connected at audio rate, including each LFO's own depth and tempo sync.
    const activeFilter = isPara ? bus.paraFilter : filter;
    // Filter controls are only bound when routed: an unused control then
    // needs no running source in the filter (see VoiceFilter).
    const bindFilter = (wanted: (key: string) => boolean) => {
      if (past) return;
      if (wanted("resonance")) bind("resonance", busParam(activeFilter.Q));
      if (wanted("drive")) bind("drive", busParam(activeFilter.parameter("drive")!));
      for (const key of FILTER_KEYS) {
        if (FILTER_TARGETS[key].trigger || !wanted(key)) continue;
        const param = activeFilter.parameter(key); if (param) bind(key, busParam(param));
      }
      for (const key of ["combFeedback", "combDamping", "combMix"] as const) if (wanted(key)) bind(key, busParam(activeFilter[key]));
    };
    bindFilter(routed);
    bind("level", volume.gain);
    const bindStage = (wanted: (key: string) => boolean) => {
      for (const [key, params] of Object.entries(stage?.routes ?? {}))
        if (wanted(key) && !bindings[key]) for (const { param, weight } of params) bind(key, busParam(param, true), weight);
    };
    bindStage(routed);
    /** The filter envelope in cents for an Env depth route, which scales it
     * onto the filter detune: built at the note start, or at `at` when the
     * route is added on the held voice (prepareTargets), then continuing from
     * where the envelope stands, released or not. */
    const buildEnvDepth = (at: number) => {
      const source = c.createConstantSource(), amount = c.createGain(), scale = 1200 * filterVelocityScale, offset = source.offset;
      amount.gain.value = 0;
      if (at <= start) scheduleFilterAD(offset, p, start, start, false, scale);
      else {
        const releaseAt = voice.releaseAt;
        if (at < releaseAt) {
          offset.setValueAtTime(Math.max(EPS, filterAdsrAt(p, at - start)) * scale, at);
          scheduleFilterAD(offset, p, start, at, false, scale);
          // A release already planned (a sequencer note) has passed filterEnvParams.
          if (voice.released) scheduleFilterRelease(offset, p, releaseAt, Math.max(EPS, filterAdsrAt(p, releaseAt - start)) * scale, false);
        } else {
          const held = Math.max(EPS, filterAdsrAt(p, releaseAt - start)) * scale, gone = at - releaseAt;
          offset.setValueAtTime(gone < p.filterRelease ? filterAdsrReleaseAt(p, held, gone) : 0, at);
          if (gone < p.filterRelease) for (let i = 1; i <= 32; i++) {
            const elapsed = gone + (p.filterRelease - gone) * i / 32;
            offset.linearRampToValueAtTime(filterAdsrReleaseAt(p, held, elapsed), releaseAt + elapsed);
          }
        }
      }
      link(source.connect(amount), busParam(activeFilter.detune));
      source.start(Math.max(at, start));
      sources.push(source);
      nodes.push(amount);
      filterEnvParams.push({ param: offset, scale });
      bind("filterAmount", amount.gain);
    };
    if (routed("filterAmount")) buildEnvDepth(start);
    // Deferred grains attach their pitch parameters after the control graph.
    if(p.engine==="granular"){bindings.tune??=[];bindings.sampleRoot??=[];}
    const futureGrainTarget=(id:string)=>p.engine==="granular"&&["pitch","tune","sampleRoot"].includes(id);
    const clockReady = this.combAvailable && this.lfoClocks.has(track);
    const nativeV2 = p.modVersion === 2 && this.combAvailable && nativeVoiceMatrix(own(p), clockReady, velocity, accent, panOffset);
    const targets: Record<string, { params: Destination[]; scale: number }> = {
      ...Object.fromEntries(Object.entries(bindings).map(([key, values]) => [
        key, { params: values.map((value) => value.param), scale: modulationScale(key as ModTarget) },
      ])),
      cutoff: {
        params: past ? [] : [isPara ? busParam(bus.paraFilter.frequency) : filter.frequency],
        scale: Math.min(6000, p.cutoff * 2),
      },
      pitch: { params: pitch, scale: NATIVE_V2_TARGETS.pitch.scale },
      amplitude: { params: [tremolo.gain], scale: nativeV2 ? NATIVE_V2_TARGETS.amplitude.scale : 0.66 },
      pan: { params: [panner.pan], scale: NATIVE_V2_TARGETS.pan.scale },
    };
    const controls = new Map<string, { input: AudioParam; bias: AudioParam; output: GainNode; clamp: WaveShaperNode; meterSource: GainNode; base: number }>();
    const legacyControl = (key: string) => nativeV2 ? undefined : controls.get(key);
    const boundedControl = (key: Param) => {
      const existing = controls.get(key);
      if (existing) return existing;
      const [min, max] = PARAMS[key], half = (max - min) / 2;
      const signal = c.createConstantSource(), bias = c.createConstantSource(),
        clamp = c.createWaveShaper(), range = c.createGain(), output = c.createGain();
      const base = getParameter(p, key);
      signal.offset.value = (base - min) / half - 1;
      bias.offset.value = min + half - base;
      // WaveShaper holds its endpoints outside [-1, 1], clipping the sum of
      // all routes once, before it is mapped back to the parameter's range.
      clamp.curve = !nativeV2 && p.legacyPeakModulation && key === "filterPeakGain"
        ? Float32Array.from({ length: 193 }, (_, i) => Math.max(0, Math.min(5 / 6, i / 96 - 1)))
        : new Float32Array([-1, 1]);
      range.gain.value = half;
      signal.connect(clamp).connect(range).connect(output);
      bias.connect(output);
      signal.start(start); bias.start(start);
      sources.push(signal, bias);
      nodes.push(clamp, range, output);
      const control = { input: signal.offset, bias: bias.offset, output, clamp, meterSource:range, base };
      controls.set(key, control);
      for (const binding of bindings[key]) connectBinding(output, binding.param, binding.weight);
      routeOutputs[key] = [output];
      return control;
    };
    let modulator: Modulator | undefined;
    const nativeRoutes: { key: string; node: GainNode; gain: AudioParam; scale: number; amount: number }[] = [];
    const modulationIds = (config: Patch) => [...new Set(config.mods.filter(r=>(targets[r.target]?.params.length||futureGrainTarget(r.target)) && !MOD_TARGETS[r.target].trigger).map(r=>r.target))];
    // The control worklet computes the matrix for this voice.
    const startModulator = (config: Patch, ids: string[], audibleAt = start) => {
      modulator = new Modulator(c,config,ids,start,note,velocity,false,attackSeed,this.lfoClocks.get(track),false,control,accent);
      modulator.expression("tempo",this.tempo,start);modulator.expression("wheel",this.modwheel,start);modulator.expression("pressure",this.pressures[track],start);modulator.expression("bend",this.bends[track]/200,start);
      for (const id of ids) attachModulation(id, audibleAt);
    };
    /** Connects the control worklet's output for one target to the voice. */
    const attachModulation = (id: string, audibleAt = start) => {
      const output=c.createGain();modulator!.connect(id,output);nodes.push(output);
      if (audibleAt > start) {
        output.gain.value = 0;
        output.gain.setValueAtTime(1, audibleAt);
      }
      if(bindings[id])for(const binding of bindings[id])connectBinding(output,binding.param,binding.weight);
      else for(const param of targets[id].params)link(output,param);
      routeOutputs[id]=[output];if(id==="pitch")pitchModNodes.push(output);
    };
    // Native LFO sources of this voice (see nativeLfo). TRIG oscillators keep
    // their phase bookkeeping for live waveform and rate edits.
    type NativeLfo = { input: GainNode; depth: GainNode; settings: Lfo; source?: AudioNode; osc?: OscillatorNode; release?: () => void; phase: number; at: number; rate: number };
    const nativeLfos = new Map<number, NativeLfo>();
    const setLfoSource = (index: number, entry: NativeLfo, lfo: Lfo, at: number, phase = 0, end = Infinity) => {
      if (entry.osc) try { entry.osc.stop(at); } catch { /* Already stopped. */ }
      if (entry.release) { try { entry.source?.disconnect(entry.input); } catch { /* Detached. */ } entry.release(); }
      entry.osc = entry.release = undefined;
      if (lfo.mode === "free") {
        const tap = this.freeLfoTap(track, index, lfo);
        tap.output.connect(entry.input);
        entry.source = tap.output;
        entry.release = tap.release;
      } else {
        const osc = c.createOscillator();
        const wavePhase = nativeV2 ? (phase + (lfo.phase ?? 0) / 360) % 1 : phase;
        if (lfo.shape === "sine" && wavePhase === 0) osc.type = "sine";
        else osc.setPeriodicWave(phase === 0 ? this.cachedLfoWave(lfo.shape, wavePhase) : lfoWave(c, lfo.shape, wavePhase));
        osc.frequency.value = lfo.rate;
        osc.connect(entry.input);
        osc.start(at);
        if (end < Infinity) osc.stop(end);
        sources.push(osc);
        Object.assign(entry, { osc, source: osc, phase, at, rate: lfo.rate });
      }
      entry.settings = lfo;
    };
    const lfoSource = (index: number) => {
      let entry = nativeLfos.get(index);
      if (!entry) {
        const lfo = p.lfos[index], input = c.createGain(), depth = c.createGain();
        // Like the control kernel, the voice's LFO is silent before the note.
        input.gain.value = 0;
        input.gain.setValueAtTime(1, start);
        depth.gain.value = lfo.depth;
        input.connect(depth);
        nodes.push(input, depth);
        entry = { input, depth, settings: lfo, phase: 0, at: start, rate: lfo.rate };
        setLfoSource(index, entry, lfo, start);
        nativeLfos.set(index, entry);
      }
      return entry.depth;
    };
    const disposeNativeLfos = (at: number) => {
      for (const entry of nativeLfos.values()) {
        if (entry.osc) try { entry.osc.stop(at); } catch { /* Already stopped. */ }
        if (nativeV2 && entry.release) entry.source?.disconnect(entry.input);
        entry.release?.();
      }
      nativeLfos.clear();
    };
    const usesWorklet = (p.modVersion === 2 || p.mods.some(r=>r.source.startsWith("lfo"))) && p.mods.length > 0 && this.combAvailable && !(nativeV2 || nativeMatrix(own(p), clockReady, velocity, accent));
    const ids = usesWorklet ? modulationIds(p) : [];
    if (usesWorklet) {
      if (ids.length) startModulator(p, ids);
    } else {
    for (const mod of p.mods) {
      const target = targets[mod.target];
      if ((!target?.params.length&&!futureGrainTarget(mod.target)) || (nativeV2
        ? !mod.amount || MOD_TARGETS[mod.target].trigger || PARAMETER_REGISTRY[mod.target as Param]?.scope === "fx"
        : Math.abs(mod.amount) < 0.0001)) continue;
      const control = bindings[mod.target] && Object.hasOwn(PARAMS, mod.target)
        ? boundedControl(mod.target as Param) : undefined;
      const gain = c.createGain();
      const scale = control ? 1 : target.scale;
      gain.gain.value = mod.amount * scale;
      nativeRoutes.push({ key: modulationRouteKey(mod), node: gain, gain: gain.gain, scale, amount: mod.amount });
      nodes.push(gain);
      const lfo = /^lfo([1-3])$/.exec(mod.source);
      if (lfo && nativeLfo(p.lfos[+lfo[1] - 1], clockReady)) lfoSource(+lfo[1] - 1).connect(gain);
      else {
        const source = c.createConstantSource();
        const value = mod.source === "velocity" ? velocity
          : mod.source === "accent" ? accent
          : mod.source === "keytrack" ? (note - 60) / 36
          : mod.source === "modwheel" ? this.modwheel : 0;
        source.offset.setValueAtTime(value, start);
        if (mod.source === "modwheel") modwheelParams.push(source.offset);
        if (mod.source === "keytrack") keytrackParams.push(source.offset);
        if (mod.source === "filterEnv") {
          filterEnvParams.push({ param: source.offset, scale: 1 });
          scheduleFilterAD(source.offset, p, start, start, false);
        }
        source.connect(gain);
        sources.push(source);
        source.start(start);
      }
      if (control) gain.connect(control.input);
      else if (bindings[mod.target]) {
        for (const binding of bindings[mod.target]) connectBinding(gain, binding.param, binding.weight);
        (routeOutputs[mod.target] ??= []).push(gain);
      } else {for (const param of target.params) link(gain, param);(routeOutputs[mod.target]??=[]).push(gain);}
      if (mod.target === "pitch") pitchModNodes.push(gain);
    }
    }
    /** Prepares what a route added on the held voice needs, as the note start
     * would have: the routed filter controls, the Env depth envelope, and the
     * noise or sub source of a note that started without it. Every bound
     * control becomes a target. */
    const prepareTargets = (next: Patch, at: number) => {
      const wanted = new Set<string>(next.mods.filter((m) => m.amount !== 0 && !MOD_TARGETS[m.target].trigger).map((m) => m.target));
      const gates = busGates.length, built = sources.length;
      bindStage((key) => wanted.has(key));
      bindFilter((key) => wanted.has(key) && !bindings[key]);
      if (!past && wanted.has("filterAmount") && !bindings.filterAmount) buildEnvDepth(at);
      if (at < voice.releaseAt) {
        if (wanted.has("noise") && !noiseBuilt && noiseAllowed) buildNoise(next.noise, next.noiseColor, at, true);
        if (wanted.has("sub") && !subBuilt && subAllowed) buildSub(next, at, true);
      }
      // A planned release (sequencer notes) already stopped the voice's
      // sources; the ones built now end with it too.
      if (voice.released) for (const source of sources.slice(built)) {
        try { source.stop(voice.end); } catch { /* Already stopped. */ }
      }
      for (const key of wanted) if (!targets[key] && bindings[key]?.length)
        targets[key] = { params: bindings[key].map((binding) => binding.param), scale: modulationScale(key as ModTarget) };
      // A new gate of the shared paraphonic filter follows the current owner.
      if (busGates.length > gates) this.renderParaOwnership(track, at);
    };
    /** Live edits on the native path. When the edited matrix needs the
     * control worklet (e.g. an LFO mode or a new route), the voice switches to it. */
    const updateNative = (next: Patch, at: number) => {
      if (modulator) return;
      const canSwitch = this.combAvailable && !this.disposed;
      if (canSwitch) prepareTargets(next, at);
      const routed = new Map<string, number>();
      for (const { key } of nativeRoutes) routed.set(key, (routed.get(key) ?? 0) + 1);
      const added = next.mods.some((r) => {
        if (!(targets[r.target]?.params.length || futureGrainTarget(r.target)) || MOD_TARGETS[r.target].trigger) return false;
        const key = modulationRouteKey(r), available = routed.get(key) ?? 0;
        if (!nativeV2) return Math.abs(r.amount) >= 0.0001 && !available;
        if (!r.amount || PARAMETER_REGISTRY[r.target as Param]?.scope === "fx") return false;
        routed.set(key, available - 1);
        return available <= 0;
      });
      // The panner's intrinsic base ramps after a knob edit. A direct route
      // would then clamp around that ramp instead of the kernel's new base.
      const needsWorklet = nativeV2
        ? !nativeVoiceMatrix(own(next), clockReady, velocity, accent, panOffset) ||
          (next.pan !== voice.modulationPatch.pan && next.mods.some((r) => r.target === "pan" && r.amount !== 0)) ||
          // A shared FREE tap cannot be disconnected or attached at a future frame.
          (at > c.currentTime && [...nativeLfos].some(([index, { settings }]) => {
            const lfo = next.lfos[index];
            return (settings.mode === "free" || lfo.mode === "free") &&
              (settings.mode !== lfo.mode || lfoCurveKey(settings) !== lfoCurveKey(lfo));
          }))
        : next.modVersion === 2 || next.mods.some((r) => r.source.startsWith("lfo")) && !nativeMatrix(own(next), clockReady, velocity, accent);
      if (canSwitch && (added || needsWorklet)) {
        const nextIds = modulationIds(next);
        if (!nextIds.length) return;
        if (nativeV2) {
          // Locks and offline rendering can schedule the handover ahead of
          // playback. Keep the native signal connected up to that frame.
          for (const route of nativeRoutes) {
            route.gain.cancelScheduledValues(at);
            route.gain.setValueAtTime(0, at);
          }
          for (const key of Object.keys(routeOutputs)) delete routeOutputs[key];
          pitchModNodes.length = 0;
          controls.clear();
          if (at <= c.currentTime) disposeNativeLfos(at);
          startModulator(voice.modulationPatch, nextIds, at);
        } else {
          for (const route of nativeRoutes) route.node.disconnect();
          const disconnected = new Set<AudioNode>(nativeRoutes.map((route) => route.node));
          for (let i = pitchModNodes.length - 1; i >= 0; i--) if (disconnected.has(pitchModNodes[i])) pitchModNodes.splice(i, 1);
          for (const [key, outputs] of Object.entries(routeOutputs)) if (outputs.some((node) => disconnected.has(node))) delete routeOutputs[key];
          disposeNativeLfos(at);
          startModulator(next, nextIds);
        }
        nativeRoutes.length = 0;
        voice.modulator = modulator;
        if (voice.released) modulator!.release(voice.releaseAt);
        voice.setModulationReporting(false);
        voice.setModulationReporting(this.observedModulationTrack === track);
        return;
      }
      if (nativeV2) for (const [key, control] of controls) {
        const base = getParameter(next, key);
        if (base === control.base) continue;
        const { min, max } = PARAMETER_REGISTRY[key as Param], half = (max - min) / 2;
        control.base = base;
        control.input.cancelScheduledValues(at);
        control.bias.cancelScheduledValues(at);
        control.input.setValueAtTime((base - min) / half - 1, at);
        control.bias.setValueAtTime(min + half - base, at);
      }
      for (const [index, entry] of nativeLfos) {
        const lfo = next.lfos[index];
        if (!nativeLfo(lfo, clockReady)) continue;
        if (lfo.depth !== entry.settings.depth) {
          entry.depth.gain.cancelScheduledValues(at);
          // Changing v2 gains on the same frame keeps the checked reach valid
          // when a route amount and its LFO depth change together.
          if (nativeV2) entry.depth.gain.setValueAtTime(lfo.depth, at);
          else entry.depth.gain.setTargetAtTime(lfo.depth, at, .003);
        }
        const end = nativeV2 ? voice.end : Infinity;
        if (lfo.mode !== entry.settings.mode) setLfoSource(index, entry, lfo, at, 0, end);
        else if (lfo.mode === "free") { if (lfoCurveKey(lfo) !== lfoCurveKey(entry.settings)) setLfoSource(index, entry, lfo, at); }
        else {
          const phase = entry.phase + Math.max(0, at - entry.at) * entry.rate;
          if (lfo.shape !== entry.settings.shape || nativeV2 && lfo.phase !== entry.settings.phase) setLfoSource(index, entry, lfo, at, phase % 1, end);
          else if (lfo.rate !== entry.rate && entry.osc) {
            entry.osc.frequency.setValueAtTime(lfo.rate, at);
            Object.assign(entry, { phase, at, rate: lfo.rate });
          }
        }
        entry.settings = lfo;
      }
    };
    let nativeMeter:NativeModulationMeter|undefined;
    const meterConfig=()=>Object.keys(routeOutputs).flatMap(id=>{
      const meta=(nativeV2 ? NATIVE_V2_TARGETS[id] : undefined) ?? PARAMETER_REGISTRY[id as Param];
      if (!meta) return [];
      const bounded=controls.get(id),half=(meta.max-meta.min)/2;
      // Bounded native controls are tapped before their subtract-base bias.
      // Their signal includes the exact sum/clamp and their intrinsic base
      // automation, even when a patch edit only takes effect on the next note.
      const base = nativeV2
        ? bounded?.base ?? (id === "amplitude" ? 1 : id === "pitch" ? 0 : getParameter(voice.modulationPatch, id))
        : bounded ? meta.min + (bounded.input.value + 1) * half : getParameter(voice.patch, id);
      return [{id,base,offset:bounded?meta.min+half:base,min:meta.min,max:meta.max}];
    });
    const meterOutputs=()=>Object.fromEntries(Object.entries(routeOutputs).map(([id,outputs])=>[id,controls.has(id)?[controls.get(id)!.meterSource]:outputs]));
    const triggerIds=[...new Set(patch.mods.filter(r=>r.amount&&PARAMETER_REGISTRY[r.target as Param]?.trigger&&!Object.hasOwn(DYNAMIC_META,r.target)).map(r=>r.target))];
    const sampledModulation:ModulationReading={values:Object.fromEntries(triggerIds.map(id=>[id,getParameter(p,id)])),bases:Object.fromEntries(triggerIds.map(id=>[id,getParameter(patch,id)])),sources:{},time:start};
    const voice: Voice = { effectId, modulator, control, panSlot: Math.max(0, panSlot), panOffset, repeated: sequence?.repeated,
      extendModulation: (next, at) => {
        if (!modulator) return;
        prepareTargets(next, at);
        // Without a free output the new target waits for the next note.
        for (const id of modulator.extend(modulationIds(next)) ?? []) attachModulation(id);
      },
      filterEnvelope:envelopePatch,modulationPatch:p,sampledModulation,grainReadings,
      updateRoutes: (routes, at) => {
        // The granular scheduler reads the original voice closure while it
        // plans new grains. Already rendered grains finish their own windows.
        if (p.engine === "granular") p.mods = routes;
        if (!nativeRoutes.length) return;
        const amounts = new Map<string, number[]>();
        for (const route of routes) {
          if (nativeV2 && !route.amount) continue;
          const key = modulationRouteKey(route);
          const list = amounts.get(key) ?? [];
          list.push(route.amount);
          amounts.set(key, list);
        }
        for (const route of nativeRoutes) {
          const amount = amounts.get(route.key)?.shift() ?? 0;
          if (amount === route.amount) continue;
          route.amount = amount;
          route.gain.cancelScheduledValues(at);
          if (nativeV2) route.gain.setValueAtTime(amount * route.scale, at);
          else route.gain.setTargetAtTime(amount * route.scale, at, .004);
        }
      },
      nativeReading:()=>nativeMeter?.reading,
      updateModulationMeter:at=>nativeMeter?.update(meterConfig(),at),
      setModulationReporting:enabled=>{
        modulator?.setReporting(enabled);filter.setReporting(enabled&&!past,this.clockSink);
        if(!enabled){nativeMeter?.dispose();nativeMeter=undefined;}
        else if(!modulator&&!nativeMeter&&c instanceof AudioContext&&this.combAvailable&&this.clockSink){
          const config=meterConfig();if(config.length)nativeMeter=new NativeModulationMeter(c,config,meterOutputs(),this.clockSink);
        }
      },
      track,
      note,
      velocity,
      accent,
      time: start,
      noteAt: start,
      retunable: pitch.length > 0 || grainSchedulers.length > 0,
      paraGlide: isPara && previousNote !== undefined ? p.glide : undefined,
      amp,
      ampAt,
      volume,
      updateLevel: (value, time) => {
        volume.gain.cancelScheduledValues(time);
        volume.gain.setTargetAtTime(value, time, .015);
        const control = legacyControl("level");
        if (control) {
          control.input.cancelScheduledValues(time);
          control.bias.cancelScheduledValues(time);
          control.input.setTargetAtTime(value * 2 - 1, time, .015);
          control.bias.setTargetAtTime(.5 - value, time, .015);
        }
      },
      updateFilter: (next, previous, time) => {
        if (!previous || filterKey(previous) !== filterKey(next)) passFilter(next, time);
        const peakControl = legacyControl("filterPeakGain");
        if (peakControl && previous?.legacyPeakModulation !== next.legacyPeakModulation)
          peakControl.clamp.curve = next.legacyPeakModulation
            ? Float32Array.from({ length: 193 }, (_, i) => Math.max(0, Math.min(5 / 6, i / 96 - 1))) : new Float32Array([-1, 1]);
        filter.update(next, previous, time);
        if (previous?.drivePosition !== next.drivePosition) {
          preDriveGain.gain.cancelScheduledValues(time); driveBypass.gain.cancelScheduledValues(time);
          preDriveGain.gain.setTargetAtTime(next.drivePosition >= .5 ? 0 : 1, time, .004);
          driveBypass.gain.setTargetAtTime(next.drivePosition >= .5 ? 1 : 0, time, .004);
        }
        if (previous?.drive !== next.drive || previous?.drivePosition !== next.drivePosition) {
          if (preDrive) preDrive.set(next, time, false);
          else if (previous?.drive !== next.drive) driveWorklet!.parameters.forEach((param, key) => { if (key === "amount") param.setTargetAtTime(next.drive, time, .015); });
        }
        for (const key of [...FILTER_KEYS, "drive"] as Param[]) {
          if (previous?.[key] === next[key]) continue;
          const control = legacyControl(key);
          if (!control) continue;
          const [min, max] = PARAMS[key], half = (max - min) / 2;
          control.input.cancelScheduledValues(time); control.bias.cancelScheduledValues(time);
          control.input.setTargetAtTime((getParameter(next,key) - min) / half - 1, time, .015);
          control.bias.setTargetAtTime(min + half - getParameter(next,key), time, .015);
        }
      },
      continueFilterEnvelope: (next, at) => {
        const from = filterAt(at), end = at + .008;
        const shape = voice.filterEnvelope;
        voice.liveCutoff = undefined;
        voice.filterEnvelope = { ...shape, cutoff: next.cutoff,
          filterAmount: next.filterAmount * filterVelocityScale + Math.sign(p.filterAmount || 1) * emphasis * 2 };
        const to = filterEnvelopeAt(voice.filterEnvelope, end - start);
        filterTransition = { at, end, from, to };
        holdParameter(filter.frequency, at, from, true, true);
        filter.frequency.exponentialRampToValueAtTime(to, end);
        scheduleFilterAD(filter.frequency, voice.filterEnvelope, start, end);
      },
      updateBases: (next, previous, time) => {
        // Only a change of the noise level itself builds it, never another edit.
        if (!noiseBuilt && noiseAllowed && previous && previous.noise !== next.noise && next.noise > 0.001 && time < voice.releaseAt) buildNoise(next.noise, next.noiseColor, time, true);
        if (!subBuilt && subAllowed && previous && previous.sub !== next.sub && next.sub > 0.001 && time < voice.releaseAt) buildSub(next, time, true);
        for (const { key, param, weight, offset } of liveBases) {
          const value = getParameter(next, key);
          if (previous && getParameter(previous, key) === value) continue;
          param.cancelScheduledValues(time); param.setTargetAtTime(value * weight + offset, time, .015);
          const control = legacyControl(key);
          if (control) {
            const [min, max] = PARAMS[key], half = (max - min) / 2;
            control.input.cancelScheduledValues(time); control.bias.cancelScheduledValues(time);
            control.input.setTargetAtTime((value - min) / half - 1, time, .015);
            control.bias.setTargetAtTime(min + half - value, time, .015);
          }
        }
        // Transpose and unison detune of a held voice, as FM and the engine
        // worklets follow them (updateFm): the native, spectral and sample
        // sources shift their pitch offsets like a legato retune. Granular
        // reads the transpose for each new grain (updateFm).
        const shift = (param: AudioParam, cents: number) => {
          const offset = (pitchOffsets.get(param) ?? 0) + cents;
          pitchOffsets.set(param, offset);
          param.cancelScheduledValues(time); param.setTargetAtTime(offset + this.bends[track], time, .015);
        };
        if (previous && previous.tune !== next.tune && p.engine !== "granular") {
          const delta = (next.tune - previous.tune) * 100;
          pitchShift += delta;
          for (const param of pitch)
            if (param !== fmSource?.detune && !engineSources.some((source) => source.detune === param)) shift(param, delta);
        }
        if (previous && previous.unisonDetune !== next.unisonDetune && p.engine !== "fm")
          for (const { param, weight } of bindings.unisonDetune ?? [])
            if (weight && param instanceof AudioParam && pitchOffsets.has(param)) shift(param, (next.unisonDetune - previous.unisonDetune) * weight);
      },
      updateFm: (next, previous, time) => {
        if (next.engine !== p.engine) return;
        const changed = new Set<Param>();
        for (const source of sources) {
          if (!(source instanceof EngineSource || source instanceof SpectralSource)) continue;
          for (const key of source.keys) {
            if (previous?.[key] === next[key] || (key in MOD_TARGETS && MOD_TARGETS[key as keyof typeof MOD_TARGETS].trigger)) continue;
            const param = source.param(key); param.cancelScheduledValues(time); param.setTargetAtTime(getParameter(next,key), time, .015); changed.add(key);
          }
        }
        if (p.engine === "granular") for (const key of [...ENGINE_KEYS.filter((key) => engineOwner(key) === "granular"), "grainSize", "grainDensity", "grainScan", "grainReverse", "grainPitch", "position", "spread", "grainWindow", "grainPan", "tune", "sampleRoot"] as Param[]) {
          if (previous?.[key] !== next[key]) { p[key] = getParameter(next,key); changed.add(key); }
        }
        if (engineSources.length && previous?.tune !== next.tune) {
          for (const source of engineSources) { source.frequency.setTargetAtTime(midiHz(note+next.tune),time,.015); source.param("transpose").setTargetAtTime(next.tune,time,.015); }
          p.tune=next.tune; changed.add("tune");
        }
        for (const key of changed) {
          const control=legacyControl(key); if(!control) continue;
          const [min,max]=PARAMS[key],half=(max-min)/2;
          control.input.cancelScheduledValues(time);control.bias.cancelScheduledValues(time);
          control.input.setTargetAtTime((getParameter(next,key)-min)/half-1,time,.015);control.bias.setTargetAtTime(min+half-getParameter(next,key),time,.015);
        }
        if (!fmSource || next.engine !== "fm") return;
        if (previous?.tune !== next.tune) {
          fmSource.frequency.cancelScheduledValues(time);
          fmSource.frequency.setTargetAtTime(midiHz(note + next.tune), time, .015);
          fmSource.param("transpose").setTargetAtTime(next.tune, time, .015);
          p.tune = next.tune;
          const control = legacyControl("tune");
          if (control) {
            control.input.setTargetAtTime(next.tune / 24, time, .015);
            control.bias.setTargetAtTime(-next.tune, time, .015);
          }
        }
        for (const key of [...FM_KEYS.filter((key) => !FM_TARGETS[key].trigger), "unisonDetune", "unisonWidth"] as Param[]) {
          if (previous?.[key] === next[key]) continue;
          const param = fmSource.param(key), value = getParameter(next,key);
          param.cancelScheduledValues(time); param.setTargetAtTime(value, time, .015);
          const control = legacyControl(key);
          if (control) {
            const [min, max] = PARAMS[key], half = (max-min)/2;
            control.input.cancelScheduledValues(time); control.bias.cancelScheduledValues(time);
            control.input.setTargetAtTime((value-min)/half-1, time, .015);
            control.bias.setTargetAtTime(min+half-value, time, .015);
          }
        }
      },
      filter,
      panner,
      sources,
      nodes,
      gates,
      grainTimers,
      grand,
      filtered: grand && (() => !past),
      patch: p,
      basePatch: patch,
      reglide: previousNote === undefined ? undefined : (from) => {
        pitchMoves[0].from = from;
        const glide = (param: AudioParam, first: number, last: number, hz = false) => {
          param.cancelScheduledValues(start);
          param.setValueAtTime(first, start);
          if (hz) param.exponentialRampToValueAtTime(last, start + p.glide);
          else param.linearRampToValueAtTime(last, start + p.glide);
        };
        for (const source of [...(fmSource ? [fmSource] : []), ...engineSources])
          glide(source.frequency, midiHz(from + p.tune), frequency, true);
        for (const param of pitch) {
          if (param === fmSource?.detune || engineSources.some((source) => source.detune === param)) continue;
          const target = (pitchOffsets.get(param) ?? 0) + this.bends[track];
          glide(param, target + (from - initialNote) * 100, target);
        }
      },
      updateNative,
      disposers: [() => disposeNativeLfos(this.context.currentTime), () => preDrive?.dispose()],
      busGates,
      triggerLfo:(at,seed)=>{if(modulator)modulator.triggerLfo(at,seed);else{control?.event({type:"lfoTrigger",at,seed});for(const [index,entry] of nativeLfos)if(entry.settings.mode==="trig")setLfoSource(index,entry,entry.settings,at,0,nativeV2?voice.end:Infinity);}this.buses[track].effectLfoTrigger(at,seed);this.lfoClocks.get(track)?.triggerLfo(at,seed);},
      retune: (next, at, glide = p.glide, tuneChange = 0) => {
        const from = pitchAt(at), end = at + Math.max(.003, glide);
        const correction = (from - note) * 100;
        if (c instanceof AudioContext) pitchMoves.splice(0, pitchMoveIndex(c.currentTime - .15));
        pitchMoves.push({ at, end, from, to: next });
        const delta = (next - note) * 100;
        pitchShift += delta;
        note = next;
        voice.noteAt = at;
        voice.note = next;if(modulator)modulator.retune(next,at);else control?.event({type:"retune",note:next,at});this.buses[track].effectRetune(effectId,next,at);this.lfoClocks.get(track)?.retune(next,at,effectId);
        if (voice.sequenced) activeFilter.setNote(next, at, from, end - at);
        else activeFilter.setNote(next, at);
        if (fmSource) {
          holdParameter(fmSource.frequency, at, midiHz(from + p.tune - tuneChange), true, true);
          fmSource.frequency.exponentialRampToValueAtTime(midiHz(next + p.tune), end);
        }
        for (const source of engineSources) {
          holdParameter(source.frequency, at, midiHz(from + p.tune - tuneChange), true, true);
          source.frequency.exponentialRampToValueAtTime(midiHz(next+p.tune),end);
        }
        for (const param of pitch) {
          if (param === fmSource?.detune || engineSources.some((source) => source.detune === param)) continue;
          const offset = (pitchOffsets.get(param) ?? 0) + delta;
          pitchOffsets.set(param, offset);
          const transpose = p.engine === "granular" ? 0 : tuneChange * 100;
          holdParameter(param, at, offset - delta + this.bends[track] + correction - transpose, false, true);
          param.linearRampToValueAtTime(offset + this.bends[track], end);
        }
        for (const param of keytrackParams)
          if (nativeV2) param.setValueAtTime((next - 60) / 36, at);
          else param.setTargetAtTime((next - 60) / 36, at, .01);
      },
      released: false,
      releaseAt: Infinity,
      end: Infinity,
      pitch,
      pitchOffsets,
      modwheelParams,
      release: () => {},
    };
    voice.release = (at: number) => {
      if (voice.released && at >= voice.releaseAt) return;
      const firstRelease = !voice.released;
      voice.released = true;
      const releaseAt = Math.max(at, start), value = heldAmp(releaseAt);
      voice.slideOut = undefined;
      const endMidiSlide = voice.endMidiSlide;
      voice.endMidiSlide = undefined;
      voice.releaseAt = releaseAt;
      modulationRelease = releaseAt;
      if(modulator)modulator.release(releaseAt);else control?.event({type:"release",at:releaseAt});this.buses[track].effectRelease(effectId,releaseAt);this.lfoClocks.get(track)?.release(releaseAt,effectId);
      for (const source of sources) if (source instanceof FmSource || source instanceof EngineSource) source.release(releaseAt);
      const others = this.voices.filter(
        (v) =>
          v !== voice &&
          v.track === track &&
          v.time <= releaseAt &&
          v.releaseAt > releaseAt,
      );
      const releaseLength = isPara && others.length ? 0.025 : p.release;
      // The dampers and the pedal end a key of the grand. A shorter release of
      // the track does so earlier; the one the Keys come with leaves it to them.
      const damped = !!grand && !isPara && p.release >= KEYS_VOICE.release - .001;
      holdParameter(amp.gain, releaseAt, Math.max(EPS, value), false, true);
      // The final paraphonic voice is released by the shared bus envelope.
      // Releasing both gains would square the envelope and shorten its decay.
      if (!isPara || others.length) {
        ampRelease = { at: releaseAt, level: value, length: damped ? Infinity : releaseLength, curve: isPara ? 0 : p.ampReleaseCurve };
        // A paraphonic key handing over to the held chord fades in 25 ms.
        if (damped) { /* Held at its level, see above. */ }
        else if (isPara) amp.gain.exponentialRampToValueAtTime(EPS, releaseAt + releaseLength);
        else scheduleAmpRelease(amp.gain, releaseAt, value, releaseLength, p.ampReleaseCurve);
      }
      if (isPara) {
        const priority = others.at(-1);
        if (!this.renderParaKeytrack(track, releaseAt) && priority) bus.paraFilter.setNote(priority.note, releaseAt);
        const latest = Math.max(releaseAt, ...others.map((v) => v.releaseAt));
        for (const sibling of this.voices.filter(
          (v) =>
            v.track === track &&
            v.patch.voiceMode === "para" &&
            v.time <= releaseAt &&
            v.releaseAt >= start &&
            Number.isFinite(v.releaseAt),
        )) {
          sibling.amp.gain.cancelScheduledValues(sibling.releaseAt);
          sibling.amp.gain.setValueAtTime(
            sibling.velocity * 0.24,
            sibling.releaseAt,
          );
          if (sibling.releaseAt < latest)
            sibling.amp.gain.linearRampToValueAtTime(
              EPS,
              sibling.releaseAt + 0.025,
            );
        }
        if (Number.isFinite(latest)) {
          const shared = bus.paraPatch ?? p;
          const level = Math.max(EPS, envelopeAt(ampShape(shared), latest - bus.paraStart) * bus.paraAmpScale);
          holdParameter(bus.paraAmp.gain, latest, level, false, true);
          scheduleAmpRelease(bus.paraAmp.gain, latest, level, shared.release, shared.ampReleaseCurve);
          scheduleFilterRelease(bus.paraFilter.frequency, shared, latest, filterEnvelopeAt(shared, latest - bus.paraStart));
        }
      }
      // After a live cutoff edit the filter sits at that cutoff without its
      // envelope; releasing from the trig's envelope would jump back.
      const releaseFilter = voice.liveCutoff === undefined ? voice.filterEnvelope : { ...voice.filterEnvelope, cutoff: voice.liveCutoff, filterAmount: 0 };
      if (!isPara) scheduleFilterRelease(filter.frequency, releaseFilter, releaseAt, filterAt(releaseAt));
      for (const { param, scale } of filterEnvParams)
        scheduleFilterRelease(param, p, releaseAt, Math.max(EPS, filterAdsrAt(p, releaseAt - start)) * scale, false);
      // A paraphonic voice keeps its full release: the shared bus envelope may still carry it.
      const ampEnd = damped ? Infinity : releaseAt + (isPara ? releaseLength : audibleRelease(value, releaseLength, p.ampReleaseCurve)) + 0.05;
      grand?.release(releaseAt);
      const end = grand ? grand.stop(ampEnd) : ampEnd;
      if (grand) voice.settle = () => {
        voice.end = grand!.stop(ampEnd);
        for (const gate of gates) { gate.cancelScheduledValues(releaseAt); gate.setValueAtTime(0, voice.end); }
        for (const source of sources) if (!grand!.plays(source)) try { source.stop(voice.end); } catch { /* Already ended. */ }
        if (isPara || busGates.length) this.renderParaOwnership(track);
        this.queueCleanup(voice);
      };
      voice.end = end;grainVoiceEnd=end;
      for (const schedule of grainSchedulers) schedule(Math.min(end, releaseAt + p.release));
      if (isPara || busGates.length) this.renderParaOwnership(track, releaseAt);
      for (const gate of gates) {
        gate.cancelScheduledValues(end);
        gate.setValueAtTime(0, end);
      }
      for (const source of sources) {
        if (grand?.plays(source)) continue;
        try {
          source.stop(Math.min(end, fixedEnds.get(source) ?? end));
        } catch {
          /* A short grain may already have ended. */
        }
      }
      const cleanup = sources[0];
      if (cleanup && firstRelease)
        cleanup.addEventListener(
          "ended",
          () => {
            // The first granular source is shorter than the entire voice; disconnect only at voice end.
            if (c.currentTime >= voice.end) this.cleanupVoice(voice);
          },
          { once: true },
        );
      this.queueCleanup(voice);
      endMidiSlide?.(releaseAt);
    };
    this.voices.push(voice);voice.setModulationReporting(this.observedModulationTrack===track);
    if (isPara && !this.renderParaKeytrack(track, start)) bus.paraFilter.setNote(note, start);
    if (busGates.length) this.renderParaOwnership(track, start);
    if ((p.engine === "snare" || p.engine === "hats" || elektron) && c instanceof AudioContext) {
      const finite = grand?.sources ?? engineSources;
      let activeLayers = finite.length;
      for (const source of finite) source.addEventListener("ended", () => {
        if (--activeLayers === 0 && !voice.stolen && this.voices.includes(voice)) voice.release(c.currentTime);
      }, { once: true });
    }
    const releaseAfter = oneShotDuration ?? duration;
    if (endless && oneShotDuration === undefined) {
      voice.sequenced = true;
      voice.endless = endless;
      if (deferRelease && voice.retunable) voice.slideOut = sequence?.noteSlide;
    } else if (releaseAfter !== undefined) {
      const end = start + Math.max(1 / c.sampleRate, releaseAfter);
      if (deferRelease && oneShotDuration === undefined && voice.retunable) {
        voice.sequenced = true;
        voice.slideOut = sequence?.noteSlide;
        voice.gateEnd = end;
        voice.releaseAt = voice.slideOut ? Infinity : end;
      } else voice.release(end);
    }
    return voice;
  }
  private reportLateNote(track: number, note: number, when: number) {
    const late = this.context.currentTime - when;
    if (late <= .002) return;
    this.debugCounters.lateNotes++;
    this.debugCounters.maxLate = Math.max(this.debugCounters.maxLate, late);
    this.debugListener?.("late", { track, note, late });
  }
  noteOff(track: number, note: number, when = this.context.currentTime) {
    const wasLast = this.monoHeld[track].at(-1)?.note === note;
    this.monoHeld[track] = this.monoHeld[track].filter((v) => v.note !== note);
    const fallback = this.monoHeld[track].at(-1);
    if (wasLast && fallback) {
      // The held note returns with the edits made since it was pressed. With
      // Legato the sounding voice has them already and goes on.
      const live = this.trackPatches[track] ?? fallback.patch;
      const sounding = this.voices.filter((v) => v.track === track && v.releaseAt === Infinity && !v.stolen).at(-1);
      const patch = live.legato && fallback.patch.legato && sounding?.basePatch === fallback.patch ? fallback.patch : live;
      this.noteOn(
        track,
        fallback.note,
        fallback.velocity,
        patch,
        when,
        undefined,
        { triggerLfo: false },
      );
    }
    for (const v of this.voices)
      if (v.track === track && v.note === note && !v.released && !v.sequenced) v.release(when);
  }
  pitchBend(track: number, value: number) {
    this.bends[track] = clamp(value, -1, 1) * 200;
    this.buses[track].effectExpression("bend",value,this.context.currentTime);
    this.lfoClocks.get(track)?.expression("bend",value,this.context.currentTime);
    this.grandStages.get(track)?.filter.expression("bend",value,this.context.currentTime);
    for(const voice of this.voices)if(voice.track===track){if(voice.modulator)voice.modulator.expression("bend",value);else voice.control?.expression("bend",value,this.context.currentTime);}
    for (const voice of this.voices)
      if (voice.track === track)
        for (const param of voice.pitch) {
          param.cancelScheduledValues(this.context.currentTime);
          param.setTargetAtTime(
            this.bends[track] + (voice.pitchOffsets.get(param) ?? 0),
            this.context.currentTime,
            0.015,
          );
        }
  }
  pressure(track:number,value:number,note?:number){
    const pressure=clamp(value,0,1),at=this.context.currentTime;
    if(note===undefined)this.pressures[track]=pressure;
    this.buses[track].effectPressure(pressure,at,note);
    this.lfoClocks.get(track)?.pressure(pressure,at,note);
    if(note===undefined)this.lfoClocks.get(track)?.expression("pressure",pressure,at);
    if(note===undefined)this.buses[track].effectExpression("pressure",pressure,at);
    for(const voice of this.voices)if(voice.track===track&&(note===undefined||voice.note===note)){if(voice.modulator)voice.modulator.pressure(pressure,at,note);else voice.control?.event({type:"pressure",value:pressure,at,note});}
  }
  private observeModulation(track:number|null){
    if(this.observedModulationTrack===track||this.disposed&&track!==null)return;
    this.observedModulationTrack=track;
    for(const [id,clock]of this.lfoClocks)clock.setReporting(id===track);
    for(let id=0;id<this.buses.length;id++){this.buses[id].setModulationReporting(id===track);this.buses[id].paraFilter.setReporting(id===track,this.clockSink);this.grandStages.get(id)?.filter.setReporting(id===track,this.clockSink);}
    for(const voice of this.voices)voice.setModulationReporting(voice.track===track);
  }
  releaseModulationReading(track:number){if(this.observedModulationTrack===track)this.observeModulation(null);}
  modulationReading(track:number):ModulationReadings{
    this.observeModulation(track);
    const now=this.context.currentTime;
    if(this.disposed||this.context.state==="closed")return {time:now,running:false,voices:[],filters:[],sampleRate:this.context.sampleRate};
    const active=this.voices.filter(v=>v.track===track&&v.time<=now&&v.end>now);
    const filters:FilterModulationReading[]=[];
    const appendFilter=(filter:VoiceFilter,patch:Patch,env:Patch,velocity:number,at:number,voice?:number,note?:number)=>{
      const levels=filterLevels(env);
      for(const {branch,reading}of filter.readings)if(reading.time>=at)
        filters.push({reading,branch,voice,note:reading.note??note,patch,velocity,velocityScale:1-env.filterVelocity*(1-velocity),base:env.cutoff,depth:env.filterAmount,low:Math.min(levels.base,levels.peak,levels.sustain),high:Math.max(levels.base,levels.peak,levels.sustain)});
    };
    for(const v of active)if(v.patch.voiceMode!=="para")appendFilter(v.filter,v.modulationPatch,v.filterEnvelope,v.velocity,v.time,v.effectId,v.note);
    const para=active.filter(v=>v.patch.voiceMode==="para"),bus=this.buses[track];
    if(para.length)appendFilter(bus.paraFilter,para.at(-1)!.modulationPatch,bus.paraPatch??para[0].filterEnvelope,bus.paraVelocity,bus.paraStart);
    // The keys of a grand that share its filter show what that one does.
    const common=this.grandStages.get(track)?.filter,follows=(v:Voice)=>!!v.grand&&!v.filtered?.();
    if(common?.filter&&common.patch&&active.some(follows))appendFilter(common.filter,common.patch,common.patch,1,common.since);
    const voices=active.map(v=>{
      v.updateModulationMeter(now);
      const grains:GrainModulationReading[]=[];
      for(const [source,grain]of v.grainReadings){
        const end=Math.min(grain.end,v.end);
        if(end<=now){v.grainReadings.delete(source);continue;}
        if(grain.start<=now)grains.push({...grain,end});
      }
      const alone=v.modulator?.reading??v.nativeReading(),moved=follows(v)?common?.reading:undefined;
      const actual=moved&&moved.time>=v.time?{...moved,...alone,values:{...moved.values,...alone?.values},time:Math.max(moved.time,alone?.time??0)}:alone;
      return {id:v.effectId,note:v.note,released:v.releaseAt<=now,patch:v.modulationPatch,sampledPatch:v.basePatch,reading:actual&&actual.time>=v.time?actual:undefined,sampled:v.sampledModulation,grains};
    });
    return {time:now,running:this.context.state==="running",voices,filters,sampleRate:this.context.sampleRate,clock:this.lfoClocks.get(track)?.reading,fx:this.buses[track].effectReading};
  }
  panic(track?: number) {
    if (track === undefined) for (const attacks of this.attacks) attacks.length = 0;
    else this.attacks[track].length = 0;
    for(const [id,clock]of this.lfoClocks)if(track===undefined||id===track){clock.panic(this.context.currentTime);}
    const now = this.context.currentTime;
    if (track === undefined) { this.chokeTimes.clear(); this.heldLayers.clear(); this.stepLocked.clear(); this.busPatches.clear(); this.busSlides.clear(); }
    else { this.chokeTimes.delete(track); for (const key of [...this.heldLayers.keys()]) if (key.startsWith(`${track}:`)) this.heldLayers.delete(key); this.stepLocked.delete(track); this.busPatches.delete(track); this.busSlides.delete(track); }
    // Planned ducking of the stopped tracks ends; they return to full level.
    for (const [target] of this.duckTimes) {
      if (track !== undefined && target !== track) continue;
      this.duckTimes.delete(target);
      const gain = this.buses[target].duck.gain;
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(1, now, .01);
    }
    this.monoHeld = this.monoHeld.map((notes, i) =>
      track === undefined || i === track ? [] : notes,
    );
    for (const v of [...this.voices])
      if (track === undefined || v.track === track || v.endless?.source === track) {
        if (v.time > now || v.end <= now) {
          if (v.endless && v.time > now) v.release(v.time);
          else v.endMidiSlide?.(v.time);
          this.cleanupVoice(v);
          continue;
        }
        v.release(now);
        for(const timer of v.grainTimers)window.clearInterval(timer);v.grainTimers.length=0;
        if (v.endless && !v.stolen) continue;
        holdParameter(v.amp.gain, now, v.ampAt(now));
        v.amp.gain.setTargetAtTime(EPS, now, 0.005);
        for (const s of v.sources)
          try {
            s.stop(now + 0.025);
          } catch {
            /* Already stopped. */
          }
        v.end = now + 0.025;
        v.grand?.hush(now, .025);
        for (const gate of v.gates) {
          gate.cancelScheduledValues(now);
          gate.setValueAtTime(0, v.end);
        }
        this.queueCleanup(v);
      }
    this.buses.forEach((bus, index) => {
      if (track !== undefined && index !== track) return;
      bus.paraAmp.gain.cancelScheduledValues(now);
      bus.paraAmp.gain.setTargetAtTime(0, now, 0.005);
      // Room and strings of the grand end like the effects: the next note
      // builds them anew.
      const stage = this.grandStages.get(index);
      if (stage) {
        this.grandStages.delete(index);
        this.grandPedals.delete(index);
        stage.silence(now);
        if (this.disposed || !(this.context instanceof AudioContext)) stage.dispose();
        else window.setTimeout(() => stage.dispose(), 80);
      }
      bus.effectPanic(now);
      bus.strip.stop(now);
      bus.paraFilter.reset();
    });
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.observeModulation(null);
    this.offlineGrains=[];
    this.panic();
    for (const timer of this.cleanupTimers) window.clearTimeout(timer);
    this.cleanupTimers.clear();
    for (const voice of [...this.voices]) this.cleanupVoice(voice);
    this.voices = [];
    for (const b of this.buses) {
      b.strip.dispose();
      b.disposeEffects();
      b.paraFilter.dispose();
      b.paraAmp.disconnect();
      b.input.disconnect();
      b.level.disconnect();
      b.levelControl.stop();
      b.levelControl.disconnect();
      b.duck.disconnect();
      b.pan.disconnect();
      for (const send of Object.values(b.sends)) send.disconnect();
      b.meter?.splitter.disconnect();
      b.meter?.channels.forEach((channel) => channel.disconnect());
    }
    this.sharedFx.dispose();
    this.masterTaps?.dispose();
    this.masterProcessor.dispose();
    for(const clock of this.lfoClocks.values())clock.dispose();this.lfoClocks.clear();this.clockSink?.disconnect();
    this.mixInput.disconnect();
    this.mixFilter?.dispose();
    this.master.disconnect();
    this.limiter.dispose();
    this.analyser.disconnect();
  }
}

export type StepEvent = {
  track: number;
  step: number;
  cycle: number;
  time: number;
};
/** The pattern that plays from `time` on, and its entry in the pattern chain
 * (-1 without chain). */
export type PatternEvent = { pattern: number; chainPosition: number; time: number };
/** `song`: set by a Song Position Pointer, which may lie in another chain entry. */
type PlaybackPass = { patternStart: number; phaseStart: number; pattern: number; chainPosition: number; phaseOffsets: number[] };
type ResumePoint = PlaybackPass & { tick: number; song: boolean };
/** A change that waits for the next bar line or the end of the pattern's pass
 * (Performance view). The transport only knows when, and which pattern. */
type Waiting = { id: number; quantize: "bar" | "pass"; pattern?: number };
/** What plays from `at` on. */
type Stage = { at: number; project: Project; audible: boolean[] };
/** The slice of the last bar REPEAT plays over and over: `at` is where the
 * first repetition starts, `notes` lie `offset` ticks into the slice. They are
 * those of all tracks, as the ones REPEAT plays may change while it runs. */
type RepeatSlice = { at: number; ticks: number; notes: { track: number; offset: number; note: SequenceNote; division: number }[] };
type UiEvent = { kind: "step"; event: StepEvent } | { kind: "pattern"; event: PatternEvent; tick: number };
/** First boundary at or after tick, at least one full interval after start. */
function nextBoundary(start: number, interval: number, tick: number) {
  return start + interval * Math.max(1, Math.ceil((tick - start) / interval - 1e-9));
}
type ScheduledNote = SequenceArticulation & {
  track: number; note: number; velocity: number; patch: Patch;
  at: number; gate: number;
  /** Live transport: the step's locks, applied to the track's patch as it is
   * when the note is played, so edits made during the look-ahead (e.g.
   * switching an effect off) are not undone by notes planned before them. */
  locks?: Partial<Numbers>;
  layers?: readonly LayerSound[];
};
/** `lockTrig`: the grid point's locks belong to a lock trig, `slide`: they
 * glide until this time. `grid`: a grid point in the WAV export. */
type PendingEvent = { at: number; nominalAt?:number; track: number; patch: Patch; configure?: boolean; locks?: Partial<Numbers>; lockTrig?: boolean; slide?: number; grid?: boolean; note?: ScheduledNote; head?: StepEvent; possibleEndlessCut?: SequencePass };
/** Pitch-sorted attacks per destination, including notes from layer trigs. */
function addChordTone(chords: Map<number, number[]>, track: number, note: number) {
  const tones = chords.get(track) ?? [];
  tones.push(note);
  chords.set(track, tones);
}
export class Transport {
  private timer: number | undefined;
  private planning = false;
  private tick = 0;
  private next = 0;
  private clockNext = 0;
  private epoch = 0;
  private pending: PendingEvent[] = [];
  private uiQueue: UiEvent[] = [];
  private positions = new Map<number, { step: number; index: number; pattern: number; absolute: number; time: number; duration: number; advance: number; reverse: boolean; masterPhase?: number }[]>();
  fill = false;
  external = false;
  private clockPulses = 0;
  /** Clock pulses for plugins since the song start (24 per quarter note). */
  private pluginPulses = 0;
  private clockAnchor?: { wall: number; audio: number };
  private cursors = Array.from({ length: TRACK_COUNT }, () => ({ next: 0, position: 0, phaseOffset: 0 }));
  private chances: ChanceState[] = Array.from({ length: TRACK_COUNT }, () => new Map());
  /** Condition outcomes for PRE and NEI; they carry over pattern changes. */
  private conditions = new ConditionState(64);
  /** Until when every event is pending: the first unplanned tick, less the
   * furthest a note may be pulled ahead of it. Slide sub-steps are written
   * only up to here, so such a note can still end the slide (cutSlide). */
  private knownUntil = -Infinity;
  /** The pattern being planned. A switch is planned ahead of the audio. */
  private patternIndex = -1;
  private sequencePass: SequencePass = { end: Infinity };
  /** The pattern announced to the App (`onPattern`), which follows the audio:
   * a project whose active pattern differs from it was switched by the user. */
  private shown = -1;
  /** The pattern to play after the current pass, chosen while running. */
  private cued: number | null = null;
  /** The playing entry of the pattern chain. */
  private chainPosition = -1;
  /** Tick (1/32 note) at which the current pattern started. */
  private patternStart = 0;
  /** Tick at which the current pattern's pass ends: the next switch point. */
  private boundary = 0;
  private changeTicks = Infinity;
  /** Tick at which the last common restart or pattern start occurred. */
  private phaseStart = 0;
  private masterBoundary = Infinity;
  private masterTicks = Infinity;
  /** External clock: the next tick not yet planned ahead of the clock. */
  private plannedTick = 0;
  /** Where a paused transport, MIDI Continue or a Song Position Pointer resumes. */
  private resumePoint: ResumePoint | null = null;
  /** The point the transport started at (null: from the top). */
  private origin: ResumePoint | null = null;
  /** Phases ended by a switch or restart in planning, but still audible. */
  private previousPasses: { pass: PlaybackPass; until: number }[] = [];
  /** Launches in the order they were made; `at` once their time is planned. */
  private launches: { launch: Waiting; at?: number }[] = [];
  /** The project as it plays after these launches (the first one first). */
  launched: (ids: number[]) => Project = () => this.getProject();
  /** A launch is heard now: the project follows, see launch(). */
  onLaunch: (id: number, time: number) => void = () => {};
  /** REPEAT: these tracks play the last notes again and again, every `ticks`
   * 1/32 notes. Their own sequence runs on silently and is back at its place
   * the moment this ends. */
  repeat: { tracks: ReadonlySet<number>; ticks: number } | null = null;
  private slice: RepeatSlice | null = null;
  /** The notes of the last bar, for REPEAT. */
  private recent: { tick: number; track: number; note: SequenceNote; division: number }[] = [];
  /** The last planned tick and its time: where the audio is, see progress(). */
  private planned = { tick: 0, time: 0 };
  onStep: (event: StepEvent) => void = () => {};
  /** A pattern switch, when it becomes audible; at start, the first pattern. */
  onPattern: (event: PatternEvent) => void = () => {};
  onPlaybackStart?: (time: number) => void;
  onPlaybackStop?: (time: number) => void;
  onClock: (status: number, time: number) => void = () => {};
  /** Song Position Pointer for MIDI clock out, in 16th notes. */
  onSongPosition: (sixteenths: number, time: number) => void = () => {};
  onNote: (track: number, note: number, velocity: number, time: number, duration: number) => void | ((at: number) => void) = () => {};
  constructor(readonly engine: SynthEngine, readonly getProject: () => Project) {}
  get running() { return this.timer !== undefined || this.external; }
  /** External clock mode before the first clock pulse: started, not playing. */
  private get waiting() { return this.external && this.clockPulses === 0; }
  position(track: number, now = this.engine.context.currentTime) {
    const frames = this.positions.get(track);
    const p = frames ? [...frames].reverse().find((frame) => frame.time <= now) : undefined;
    if (!p || !this.running) return null;
    const progress = clamp((now - p.time) / p.duration, 0, p.advance);
    return { step: Math.max(0, p.reverse ? p.step + 1 - progress : p.step + progress), absolute: p.absolute + progress,
      index: p.index, pattern: p.pattern, masterPhase: p.masterPhase };
  }
  get paused() { return this.resumePoint !== null; }
  /** `resume` continues from the paused position if the same pattern is
   * still selected, or at a received Song Position Pointer. With the pattern
   * chain on, playback starts at the selected pattern's entry (else at the
   * first); MIDI Start plays the chain from its first entry. */
  start(external = false, resume = false) {
    if (this.running) return;
    const project = this.getProject(), chain = activeChain(project), saved = this.resumePoint;
    const point = resume && saved && (saved.pattern === project.activePattern || (saved.song && chain)) ? saved : null;
    this.resumePoint = null;
    this.origin = point;
    this.tick = point?.tick ?? 0;
    this.plannedTick = this.tick;
    let pattern = point?.pattern ?? project.activePattern, position = point?.chainPosition ?? -1;
    if (chain && !point) {
      position = external ? 0 : chain.indexOf(pattern);
      if (position < 0) position = 0;
      pattern = chain[position];
    }
    this.patternIndex = pattern;
    this.chainPosition = position;
    this.cued = null;
    this.sequencePass = { end: Infinity };
    this.resetCursors(this.tick, point?.patternStart, point?.phaseStart, point?.phaseOffsets);
    const context = this.engine.context;
    this.next = context.currentTime + 0.07 + audioBufferLead(context);
    this.clockNext = this.next;
    this.epoch = this.next;
    this.knownUntil = -Infinity;
    this.external = external;
    // An external clock takes its start time from its first pulse (see clock()).
    if (!external) {
      this.onPlaybackStart?.(this.epoch);
      this.engine.resetLfoClocks(this.epoch);
    }
    this.clockPulses = 0;
    this.clockAnchor = undefined;
    this.announce({ pattern, chainPosition: chain ? position : -1, time: this.next });
    if (!external && point) { this.onSongPosition(this.tick / 2, this.next); this.onClock(0xfb, this.next); }
    else if (!external) this.onClock(0xfa, this.next);
    // Plugins follow the sequencer clock; an external clock starts it with its first pulse.
    this.pluginPulses = this.tick * 3;
    if (!external) sendPluginClock(context, point ? 0xfb : 0xfa, this.next, this.pluginPulses / 24);
    this.timer = window.setInterval(() => this.plan(), 20);
    if (!external) this.schedule();
  }
  /** Plans the next notes, every 20 ms by the timer. The app also calls this
   * with every edit: while a control is dragged, drawing can hold the timer
   * back for longer than the look-ahead. */
  plan() {
    if (this.timer === undefined || this.planning) return;
    this.planning = true;
    try {
      if (!this.external) this.schedule();
      else this.flush();
    } finally { this.planning = false; }
  }
  /** Places every track at its first step boundary at or after `tick`,
   * counted from the last common restart. */
  private resetCursors(tick: number, patternStart = tick, phaseStart = patternStart, phaseOffsets?: readonly number[]) {
    const project = this.getProject(), index = this.patternIndex < 0 ? project.activePattern : this.patternIndex;
    const { changeTicks, masterTicks } = patternTiming(project, index);
    this.patternStart = patternStart;
    this.phaseStart = phaseStart;
    this.changeTicks = changeTicks;
    this.masterTicks = masterTicks;
    this.boundary = nextBoundary(patternStart, changeTicks, tick);
    this.masterBoundary = nextBoundary(phaseStart, masterTicks, tick);
    this.cursors = Array.from({ length: TRACK_COUNT }, (_, i) => {
      const pattern = project.tracks[i]?.patterns[index], every = 32 / (pattern?.division ?? 16);
      const step = Math.max(0, Math.ceil((tick - phaseStart) / every - 1e-9));
      const phaseOffset = phaseOffsets?.[i] ?? 0;
      return { next: phaseStart + step * every, position: phaseOffset + step, phaseOffset };
    });
    this.chances = Array.from({ length: TRACK_COUNT }, () => new Map());
    this.conditions = new ConditionState(64);
    this.pending = [];
    this.positions.clear();
    this.uiQueue = [];
    this.previousPasses = [];
    this.recent = [];
    this.slice = null;
  }
  private currentPass(): PlaybackPass {
    return { patternStart: this.patternStart, phaseStart: this.phaseStart, pattern: this.patternIndex,
      chainPosition: this.chainPosition, phaseOffsets: this.cursors.map(({ phaseOffset }) => phaseOffset) };
  }
  /** Keep already planned events and PRE/NEI. A master restart advances
   * each track to a cycle boundary; a pattern switch starts at cycle zero. */
  private restartPhase(tick: number, project: Project, resetPosition = false) {
    this.phaseStart = tick;
    this.cursors = project.tracks.map((track) => {
      const position = resetPosition ? 0 : nextCyclePosition(track.patterns[this.patternIndex], this.cursors[track.id].position);
      return { next: tick, position, phaseOffset: position };
    });
    this.chances = Array.from({ length: TRACK_COUNT }, () => new Map());
  }
  private announce(event: PatternEvent) {
    this.shown = event.pattern;
    this.onPattern(event);
  }
  /** Announces switches planned but not yet heard, before the queue is cleared. */
  private announcePlanned() {
    for (const item of this.uiQueue) if (item.kind === "pattern") this.announce(item.event);
  }
  /** A pattern selected without cue (outside the transport): it replaces the
   * current one at once, as before the chain. */
  private jump(project: Project, tick: number) {
    this.engine.panic();
    this.sequencePass = { end: Infinity };
    this.patternIndex = this.shown = project.activePattern;
    this.chainPosition = activeChain(project)?.indexOf(this.patternIndex) ?? -1;
    this.cue(null);
    this.resetCursors(tick);
  }
  /** Plays `pattern` once the current pattern's pass ends; null withdraws it.
   * A pattern from the chain continues the chain from its entry. */
  cue(pattern: number | null) {
    this.dropLaunchedPattern();
    this.cued = pattern;
  }
  /** Only one pattern can come next: the one chosen last. */
  private dropLaunchedPattern() {
    for (const item of this.launches) if (item.at === undefined && item.launch.pattern !== undefined) item.launch = { ...item.launch, pattern: undefined };
  }
  /** Plays a change from the next bar line, or the end of the pattern's pass,
   * on. Without a transport running nothing waits: the app applies it at once. */
  launch(waiting: Waiting) {
    if (waiting.pattern !== undefined) this.cue(null);
    this.launches.push({ launch: waiting });
  }
  /** Withdraws a launch. One that is already planned plays: false. */
  withdraw(id: number) {
    const item = this.launches.find(({ launch }) => launch.id === id);
    if (item?.at !== undefined) return false;
    this.launches = this.launches.filter((other) => other !== item);
    return true;
  }
  /** Gives the launches due at `tick` their time. A switch of the pattern is
   * a downbeat too, wherever the bars of the pattern before would lie. */
  private placeLaunches(tick: number, time: number, quantum: number, project: Project) {
    if (this.launches.every(({ at }) => at !== undefined)) return;
    const line = this.patternStart + 32 * Math.floor((tick - this.patternStart) / 32 + 1e-9);
    const passEnd = tick >= this.boundary, onLine = line > tick - 1 + 1e-9;
    const switching = passEnd && !!this.upcoming(project);
    for (const item of this.launches) {
      if (item.at !== undefined) continue;
      const pass = item.launch.quantize === "pass" && Number.isFinite(this.boundary);
      if (!(pass ? passEnd : onLine || switching)) continue;
      const due = passEnd && (pass || switching) ? this.boundary : line;
      item.at = time + (due - tick) * quantum;
      // The pattern that plays already plays on, unless the chain leaves it.
      if (item.launch.pattern === undefined || item.launch.pattern === this.patternIndex && !switching) continue;
      this.cued = item.launch.pattern;
      this.boundary = due;
    }
  }
  /** What plays now and after each launch that has its time. */
  private stages(): Stage[] {
    const project = this.getProject(), stages: Stage[] = [{ at: -Infinity, project, audible: audibleTracks(project.tracks) }];
    const ahead = this.launches.filter((item): item is { launch: Waiting; at: number } => item.at !== undefined).sort((a, b) => a.at - b.at);
    ahead.forEach(({ at }, i) => {
      if (ahead[i + 1]?.at === at) return;
      const next = this.launched(ahead.slice(0, i + 1).map(({ launch }) => launch.id));
      stages.push({ at, project: next, audible: audibleTracks(next.tracks) });
    });
    return stages;
  }
  /** Hands launches that are heard by now to the app, before anything else is
   * planned with its project. */
  private commitLaunches(now: number) {
    const heard = this.launches.filter(({ at }) => at !== undefined && at <= now).sort((a, b) => a.at! - b.at!);
    if (!heard.length) return;
    this.launches = this.launches.filter((item) => !heard.includes(item));
    for (const { launch, at } of heard) this.onLaunch(launch.id, at!);
    this.engine.landSwitches();
    this.engine.update(this.getProject());
  }
  /** Starts, ends or changes REPEAT from the first tick not planned yet. */
  private updateSlice(tick: number) {
    const repeat = this.repeat;
    if (!repeat) { this.slice = null; return; }
    if (this.slice?.ticks === repeat.ticks) return;
    // From a raster line on, so that the repetitions stay on the beat.
    const at = this.slice?.at ?? this.patternStart + repeat.ticks * Math.floor((tick - this.patternStart) / repeat.ticks + 1e-9);
    if (!this.slice && at <= tick - 1 + 1e-9) return;
    for (let from = at - repeat.ticks; from >= at - 32; from -= repeat.ticks) {
      const notes = this.recent.filter((n) => n.tick >= from - 1e-6 && n.tick < from + repeat.ticks - 1e-6);
      if (!notes.some((n) => repeat.tracks.has(n.track))) continue;
      this.slice = { at, ticks: repeat.ticks, notes: notes.map(({ tick, track, note, division }) => ({ track, division, offset: tick - from,
        // Cut to the raster: a held or sliding note would run into the next one.
        note: { ...note, endless: undefined, noteSlide: undefined, duration: Math.min(Number.isFinite(note.duration) ? note.duration : 1, repeat.ticks * division / 32 * .95) } })) };
      return;
    }
  }
  /** Where the audio is: ticks (1/32 notes) since the pattern started and
   * the length of its pass (Infinity: it plays on). */
  progress(now = this.engine.context.currentTime) {
    if (!this.running || this.waiting) return null;
    const project = this.getProject(), heard = this.planned.tick - (this.planned.time - now) / (60 / project.tempo / 8);
    const pass = this.previousPasses.find(({ until }) => until > now)?.pass ?? this.currentPass();
    return { ticks: Math.max(0, heard - pass.patternStart), pass: patternTiming(project, pass.pattern).changeTicks };
  }
  /** T.Reload replaces the sound and notes while the transport keeps its count. */
  reloadEndless() {
    this.sequencePass.end = this.engine.context.currentTime;
    this.sequencePass = { end: Infinity };
    this.engine.releaseEndlessTrack();
  }
  /** The pattern after the current pass, if it changes or the chain moves on. */
  private upcoming(project: Project): { pattern: number; chainPosition: number } | undefined {
    const chain = activeChain(project);
    let current = this.chainPosition;
    // Locate the playing pattern in the chain; a pattern from outside the
    // chain (cued) keeps the entry after which the chain goes on.
    if (chain && (current < 0 || current >= chain.length || (chain[current] !== this.patternIndex && chain.includes(this.patternIndex))))
      current = chain.indexOf(this.patternIndex);
    if (this.cued !== null) {
      if (!chain) return { pattern: this.cued, chainPosition: -1 };
      for (let i = 1; i <= chain.length; i++) {
        const position = (Math.max(-1, current) + i) % chain.length;
        if (chain[position] === this.cued) return { pattern: this.cued, chainPosition: position };
      }
      return { pattern: this.cued, chainPosition: current };
    }
    if (!chain) return undefined;
    const position = (current + 1) % chain.length;
    return { pattern: chain[position], chainPosition: position };
  }
  /** At the end of a pattern pass: switch to the cued pattern or the next
   * chain entry from the boundary on, with every track at its first step.
   * Pending notes and heads of the pass before keep playing. */
  private passEnds(project: Project, tick: number, time: number, quantum: number) {
    const next = this.upcoming(project);
    if (!next) {
      this.boundary += this.changeTicks;
      return false;
    }
    const at = this.boundary, switchTime = time + (at - tick) * quantum;
    this.sequencePass.end = controlFrame(switchTime, this.engine.context.sampleRate) / this.engine.context.sampleRate;
    this.sequencePass = { end: Infinity };
    this.previousPasses.push({ pass: this.currentPass(), until: switchTime });
    this.patternIndex = next.pattern;
    this.chainPosition = next.chainPosition;
    this.cued = null;
    this.patternStart = at;
    this.restartPhase(at, project, true);
    this.uiQueue.push({ kind: "pattern", event: { ...next, time: switchTime }, tick: at });
    const { changeTicks, masterTicks } = patternTiming(project, this.patternIndex);
    this.changeTicks = changeTicks;
    this.masterTicks = masterTicks;
    this.boundary = at + changeTicks;
    this.masterBoundary = at + masterTicks;
    return true;
  }
  private schedule() {
    const c = this.engine.context, project = this.getProject();
    const restartLead = .04 + audioBufferLead(c), lookahead = audioLookahead(c);
    if (this.shown !== project.activePattern) {
      this.jump(project, this.tick);
      this.next = Math.max(c.currentTime + restartLead, this.clockNext);
      this.epoch = this.next;
    }
    // After a short stall the loop below catches up: the pattern goes on in
    // time and flush() leaves out the notes that are too old. Skip a long
    // interruption (suspended/background tab) at once.
    if (this.next < c.currentTime - MAX_CATCH_UP) {
      const skipped = Math.ceil((c.currentTime - this.next) / (60 / project.tempo / 8));
      this.tick += skipped;
      this.next = c.currentTime + restartLead;
      this.clockNext = this.next;
      this.epoch = this.next;
      this.announcePlanned();
      this.resetCursors(this.tick);
      this.pluginPulses = this.tick * 3;
    }
    const early = this.earliest(project);
    while (this.next < c.currentTime + lookahead + early + 1/c.sampleRate) {
      this.scheduleTick(this.tick++, this.next);
      this.next += 60 / project.tempo / 8;
    }
    this.knownUntil = this.next - early;
    while (this.clockNext < c.currentTime + lookahead) {
      if (this.clockNext >= c.currentTime - 0.03) {
        this.onClock(0xf8, this.clockNext);
        sendPluginClock(c, 0xf8, this.clockNext, this.pluginPulses / 24);
      }
      this.pluginPulses++;
      this.clockNext += 60 / project.tempo / 24;
    }
    this.flush();
  }
  /** How far notes may be pulled ahead of their grid point, in seconds. */
  private earliest(project: Project) {
    const current = this.patternIndex < 0 ? project.activePattern : this.patternIndex;
    const canSwitch = Number.isFinite(this.boundary) || Number.isFinite(patternTiming(project, current).changeTicks);
    const patterns = [...new Set([current, (canSwitch ? this.upcoming(project)?.pattern : undefined) ?? current,
      ...this.launches.flatMap(({ launch }) => launch.pattern ?? [])])];
    return Math.max(0, ...project.tracks.flatMap((track) => patterns.map((index) => {
      const pat = track.patterns[index];
      const units = track.mode === "piano"
        ? Math.max(0, ...pat.notes.map((n) => -n.micro))
        : Math.max(0, ...playedPattern(pat).steps.slice(0, pat.length).filter((s) => s.on).map((s) => -Math.min(s.micro, ...s.chord.map((c) => c.micro ?? s.micro)) * s.span));
      return units * 240 / project.tempo / pat.division;
    })));
  }
  /** One external clock pulse. Ticks are planned ahead from the measured
   * tempo, far enough that notes pulled ahead of the clock keep their timing. */
  clock() {
    if (!this.external) return;
    const first = this.clockPulses === 0;
    if (this.clockPulses++ % 3 === 0) {
      const project = this.getProject(), quantum = 60 / project.tempo / 8, tick = this.tick++;
      const context = this.engine.context, lead = audioBufferLead(context), earliest = this.earliest(project);
      let at = context.currentTime + .025;
      if (lead) {
        // Keep the cadence of the received pulses even between render callbacks.
        // Re-anchor if a stall has used up the buffer reserved at the first pulse.
        const wall = performance.now(), anchor = this.clockAnchor;
        const projected = anchor ? anchor.audio + (wall - anchor.wall) / 1000 : -Infinity;
        if (projected < at) {
          at += lead;
          this.clockAnchor = { wall, audio: at };
        } else at = projected;
      }
      const last = tick + Math.ceil(earliest / quantum);
      if (first) {
        // The first pulse is the downbeat: notes pulled ahead of it start with it.
        this.epoch = at;
        this.onPlaybackStart?.(at);
        this.engine.resetLfoClocks(at);
        sendPluginClock(context, this.origin ? 0xfb : 0xfa, at, this.pluginPulses / 24);
      }
      // Three plugin pulses per tick, spread at the planned tempo.
      for (let pulse = 0; pulse < 3; pulse++)
        sendPluginClock(context, 0xf8, at + pulse * quantum / 3, this.pluginPulses++ / 24);
      for (let planned = Math.max(tick, this.plannedTick); planned <= last; planned++)
        this.scheduleTick(planned, at + (planned - tick) * quantum);
      this.plannedTick = Math.max(this.plannedTick, last + 1);
      this.knownUntil = at + (this.plannedTick - tick) * quantum - this.earliest(project);
      this.flush();
    }
  }
  /** Song Position Pointer (16th notes) of an external clock; MIDI Continue
   * resumes there. MIDI sends it only while stopped: a transport that still
   * waits for the first clock pulse has not started either and moves there. */
  songPosition(sixteenths: number) {
    const waiting = this.waiting;
    if (this.running && !waiting) return;
    const project = this.getProject(), chain = activeChain(project), tick = sixteenths * 2;
    let patternStart = 0, pattern = project.activePattern, chainPosition = -1;
    if (chain) {
      const lengths = chain.map((entry) => patternTiming(project, entry).changeTicks);
      const total = lengths.reduce((sum, length) => sum + length, 0);
      // Only a fully finite chain loops. An infinite entry holds the rest
      // of the song, and an exact boundary belongs to the following entry.
      if (Number.isFinite(total)) patternStart = Math.floor(tick / total) * total;
      chainPosition = 0;
      while (patternStart + lengths[chainPosition] <= tick) patternStart += lengths[chainPosition++];
      pattern = chain[chainPosition];
    }
    const { masterTicks } = patternTiming(project, pattern);
    const phases = Number.isFinite(masterTicks) ? Math.floor((tick - patternStart) / masterTicks) : 0;
    const phaseStart = phases ? patternStart + phases * masterTicks : patternStart;
    const phaseOffsets = project.tracks.map(track => {
      if (!phases) return 0;
      const pat = track.patterns[pattern], every = 32 / pat.division;
      // A restart rounds up to the next cycle. Ignore spans that cross the phase boundary.
      const steps = Math.ceil(masterTicks / every - 1e-9);
      return phases * nextCyclePosition(pat, steps);
    });
    this.resumePoint = { tick, patternStart, phaseStart, pattern, chainPosition, phaseOffsets, song: !!chain };
    if (waiting) {
      // Nothing has been planned yet: start over at the new position.
      window.clearInterval(this.timer);
      this.timer = undefined;
      this.external = false;
      this.start(true, true);
    }
  }
  private scheduleTick(tick: number, time: number) {
    const project = this.getProject(), quantum = 60 / project.tempo / 8;
    if (this.shown !== project.activePattern) this.jump(project, tick);
    const { changeTicks, masterTicks } = patternTiming(project, this.patternIndex);
    if (this.changeTicks !== changeTicks) {
      this.changeTicks = changeTicks;
      this.boundary = nextBoundary(this.patternStart, changeTicks, tick);
    }
    if (this.masterTicks !== masterTicks) {
      this.masterTicks = masterTicks;
      this.masterBoundary = nextBoundary(this.phaseStart, masterTicks, tick);
    }
    this.planned = { tick, time };
    this.placeLaunches(tick, time, quantum, project);
    const switched = tick >= this.boundary && this.passEnds(project, tick, time, quantum);
    if (!switched && tick >= this.masterBoundary) {
      const at = this.masterBoundary;
      this.previousPasses.push({ pass: this.currentPass(), until: time + (at - tick) * quantum });
      this.restartPhase(at, project);
      this.masterBoundary = at + this.masterTicks;
    }
    this.updateSlice(tick);
    const slice = this.slice, repeated = slice && this.repeat;
    for (const track of project.tracks) {
      const pattern = track.patterns[this.patternIndex], cursor = this.cursors[track.id];
      this.engine.setTrackScale(track.id, pattern?.scale, time);
      while (cursor.next < tick + 1 - 0.00001) {
        const { next: frameTick, position, phaseOffset } = cursor;
        const frame = sequenceFrame(track, pattern, position, effectiveSwing(pattern, project), this.fill, this.chances[track.id],
          { state: this.conditions, tick: frameTick }, position - phaseOffset);
        const duration = quantum * 32 / pattern.division;
        const baseTime = time + (frameTick - tick) * quantum;
        cursor.position += frame.advance;
        cursor.next += 32 / pattern.division * frame.advance;
        // The playhead follows the grid; microtiming belongs to notes, not the clock.
        const silent = !!repeated?.tracks.has(track.id);
        this.pending.push({ at: baseTime, track: track.id, patch: track.patch, configure: frame.trigger, locks: frame.locks ?? (silent ? undefined : earlyLocks(frame.notes)),
          possibleEndlessCut: frame.possibleEndlessCut ? this.sequencePass : undefined,
          lockTrig: !!frame.locks, slide: frame.slide ? baseTime + duration * frame.advance : undefined,
          head: { track: track.id, step: frame.index, cycle: frame.cycle, time: baseTime } });
        const frames = this.positions.get(track.id) ?? [];
        frames.push({ step: track.mode === "piano" && pattern.direction !== "random" ? stepIndex(position, pattern.length, pattern.direction) : frame.index,
          index: frame.index, pattern: this.patternIndex,
          // Recording a held piano note measures across master restarts.
          absolute: (frameTick - this.patternStart) * pattern.division / 32,
          masterPhase: this.phaseStart !== this.patternStart ? this.phaseStart : undefined,
          time: baseTime, duration, advance: frame.advance,
          reverse: pattern.length > 1 && (pattern.direction === "reverse" || (pattern.direction === "pingpong" && position % Math.max(1, pattern.length * 2 - 2) >= pattern.length - 1)) });
        while (frames.length > 1 && frames[1].time <= this.engine.context.currentTime) frames.shift();
        this.positions.set(track.id, frames);
        for (const n of frame.notes) {
          this.recent.push({ tick: frameTick, track: track.id, note: n, division: pattern.division });
          if (!silent) this.planNote(track, n, baseTime, duration);
        }
      }
    }
    if (!slice) {
      const old = this.recent.findIndex((n) => n.tick > tick - 40);
      this.recent.splice(0, old < 0 ? this.recent.length : old);
      return;
    }
    const into = (tick - slice.at) % slice.ticks;
    for (const { track, offset, note, division } of slice.notes)
      if (offset >= into - 1e-6 && offset < into + 1 - 1e-6 && repeated?.tracks.has(track))
        this.planNote(project.tracks[track], note, time + (offset - into) * quantum, quantum * 32 / division, true);
  }
  /** `duration`: seconds per grid position. */
  private planNote(track: Track, n: SequenceNote, baseTime: number, duration: number, repeated = false) {
    const at = Math.max(this.epoch, baseTime + n.offset * duration);
    this.pending.push({ at, nominalAt:baseTime+n.nominalOffset*duration, track: track.id, patch: track.patch,
      note: { track: track.id, note: n.note, velocity: n.velocity, patch: track.patch, locks: n.locks, at,
        gate: (Number.isFinite(n.duration) ? n.duration : 1) * duration, accent: n.accent, noteSlide: n.noteSlide, endless: n.endless, repeated,
        start: { source: track.id, at: baseTime + (n.startOffset ?? 0) * duration, mode: track.mode, pass: this.sequencePass } } });
  }
  /** All notes of a track were exchanged, and its voices ended: drops the
   * planned ones and strikes those of the new notes that would sound by now. */
  exchangeNotes(id: number) {
    this.pending = this.pending.filter(({ track, note }) => track !== id || !note);
    if (this.external) return;
    const project = this.getProject(), track = project.tracks[id], pattern = track.patterns[this.patternIndex];
    const { next, position, phaseOffset } = this.cursors[id], now = this.engine.context.currentTime;
    const duration = 240 / project.tempo / pattern.division, time = this.next + (next - this.tick) * 60 / project.tempo / 8;
    for (let back = Math.min(pattern.length, position - phaseOffset); back > 0; back--) {
      const { notes } = sequenceFrame(track, pattern, position - back, effectiveSwing(pattern, project), this.fill, new Map(), undefined, position - back - phaseOffset);
      for (const n of notes) {
        const start = (n.offset - back) * duration, left = time + start + n.duration * duration - now;
        if (time + start >= now) this.planNote(track, n, time - back * duration, duration);
        else if (left > .05) this.planNote(track, { ...n, offset: 0, nominalOffset: 0, duration: left / duration }, now, duration);
      }
    }
    this.plan();
  }
  private flush() {
    const context = this.engine.context, now = context.currentTime, until = now + audioLookahead(context);
    this.commitLaunches(now);
    this.pending.sort((a,b)=>triggerEventOrder(a,b,this.engine.context.sampleRate));
    const rate = context.sampleRate, stages = this.stages();
    this.engine.setSwitches(stages.slice(1), stages.length > 1 ? this.earliest(stages[0].project) : 0);
    // A note belongs to its grid point: one pulled ahead of a launch plays as
    // after it. A retrig running over it plays as after it as well.
    const beat = (event: PendingEvent) => Math.max(event.at, event.note?.start?.at ?? event.at);
    const stageOf = (event: PendingEvent) => {
      let i = stages.length - 1;
      if (i) { const at = beat(event); while (i && stages[i].at > at + SAME_TIME) i--; }
      return stages[i];
    };
    const chords = new Map<number, Map<number, number[]>>();
    for (const event of this.pending) {
      if (event.at >= until + 1 / rate) break;
      const { project, audible } = stageOf(event);
      if (!event.note || event.at < now - .1 || project.tracks[event.track].mute) continue;
      const frame = controlFrame(Math.max(now, event.at), rate);
      const { endless, start } = event.note;
      const current = project.tracks[event.track];
      if (endless && (!audible[event.track] || start?.mode !== current.mode || frame / rate >= (start.pass?.end ?? Infinity) ||
        event.note.patch.engine !== current.patch.engine || event.note.patch.voiceMode !== current.patch.voiceMode)) continue;
      const group = chords.get(frame) ?? new Map<number, number[]>();
      for (const id of layeredTracks(project.tracks, event.track))
        if (audible[id]) addChordTone(group, id, event.note.note);
      chords.set(frame, group);
    }
    for (const group of chords.values()) for (const tones of group.values()) tones.sort((a, b) => a - b);
    const untilFrame = controlFrame(until, rate);
    while (this.pending.length && controlFrame(this.pending[0].at, rate) < untilFrame) {
      const event = this.pending.shift()!, stage = stageOf(event), { project, audible } = stage, track = project.tracks[event.track];
      if (event.at < now - 0.1) continue;
      const at = Math.max(now, event.at);
      this.engine.flushNoteReleases(controlFrame(at, rate) / rate);
      this.engine.flushSlides(Math.min(at, this.knownUntil));
      if (event.possibleEndlessCut && !track.mute) this.engine.releasePossibleEndless(track.id, at, event.possibleEndlessCut);
      if (event.head) {
        this.uiQueue.push({ kind: "step", event: event.head });
        if (event.configure) this.engine.scheduleHead(track.id, playedPatch(track.patch, event.locks), at,
          event.lockTrig ? { locks: performedLocks(track.patch, event.locks!), slideUntil: event.slide } : undefined);
      }
      // Mute stops a track's trigs. A track that is silent only because another
      // track is soloed still plays its layers and chokes, see play().
      if (!event.note || track.mute) continue;
      const n = event.note, patch = playedPatch(track.patch, n.locks);
      if (n.endless && (!audible[track.id] || n.start?.mode !== track.mode || n.patch.engine !== track.patch.engine || n.patch.voiceMode !== track.patch.voiceMode)) continue;
      this.engine.play(track.id, n.note, n.velocity, patch, at, n.gate, {
        configure: true, scheduledAt: event.at, sequence: n, chords: chords.get(controlFrame(at, rate)),
        beat: beat(event), tracks: stage === stages[0] ? undefined : project.tracks,
        played: (id, slideOut) => this.onNote(id, n.note, n.accent ? 1 : n.velocity, at, slideOut ? Infinity : n.gate) });
    }
    // Slide sub-steps up to the look-ahead, as far as every note is planned.
    this.engine.flushNoteReleases(Math.max(now, Math.min((untilFrame - 1) / rate, this.knownUntil)));
    this.engine.flushSlides(Math.min(until, this.knownUntil));
    while (this.previousPasses.length && this.previousPasses[0].until <= now) this.previousPasses.shift();
    this.uiQueue.sort((a, b) => a.event.time - b.event.time);
    while (this.uiQueue.length && this.uiQueue[0].event.time <= now) {
      const item = this.uiQueue.shift()!;
      if (item.kind === "pattern") this.announce(item.event);
      else this.onStep(item.event);
    }
  }
  /** Stops and keeps the position: the next resuming start continues on the
   * following 16th note of the same pattern. */
  pause() {
    if (!this.running) return;
    // Still waiting for the external clock: keep the point it would start at.
    if (this.waiting) { const origin = this.origin; this.halt(); this.resumePoint = origin; return; }
    const project = this.getProject(), quantum = 60 / project.tempo / 8;
    const playing = this.external ? this.tick : this.tick - (this.next - this.engine.context.currentTime) / quantum;
    const tick = 2 * Math.ceil(playing / 2 - 1e-6);
    // Look-ahead can already have crossed several switches or restarts.
    // Use the phase that contains the next 16th where playback will resume.
    const target = tick < this.phaseStart
      ? [...this.previousPasses].reverse().find(({ pass }) => pass.phaseStart <= tick) ?? this.previousPasses[0]
      : undefined;
    const pass = target?.pass ?? this.currentPass();
    const point: ResumePoint = { tick: Math.max(pass.patternStart, tick), ...pass, song: false };
    for (const item of this.uiQueue) if (item.kind === "pattern" && item.tick <= point.tick) this.announce(item.event);
    this.halt();
    this.resumePoint = point;
  }
  stop() {
    this.halt();
    this.resumePoint = null;
  }
  private halt() {
    if (this.running) {
      this.onPlaybackStop?.(this.engine.context.currentTime);
      sendPluginClock(this.engine.context, 0xfc, this.engine.context.currentTime);
    }
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
    this.external = false;
    this.cued = null;
    this.launches = [];
    this.engine.setSwitches([]);
    this.tick = 0;
    this.resetCursors(0);
    this.onClock(0xfc, this.engine.context.currentTime);
    this.engine.panic();
  }
}
export function lockedPatch(patch: Patch, locks: Partial<Numbers>): Patch {
  let p = { ...patch };
  const migrated = migrateFmLocks(locks, patch);
  for (const key of Object.keys(migrated) as Param[])
    if (LOCK_PARAMS.includes(key) && !Object.hasOwn(DYNAMIC_META,key))
      p[key] = clamp(migrated[key]!, PARAMS[key][0], PARAMS[key][1]);
  for (const key of [...DRUM_DISCRETE, ...ELEKTRON_DISCRETE]) if (migrated[key] !== undefined) p[key] = Math.round(p[key]);
  const dynamic=Object.fromEntries(Object.entries(migrated).filter(([id])=>Object.hasOwn(DYNAMIC_META,id)));
  p=setParameters(p,dynamic);
  if(Object.keys(migrated).some(id=>id.startsWith("fx.")||FX_PARAMETERS.has(id as Param)&&!["chorus","delay","delayTime","feedback","reverb"].includes(id)))p.fxVersion=2;
  if (patch.engineVersion === 1 && locks.pulseWidth !== undefined && locks.pulseWidth2 === undefined) p.pulseWidth2 = p.pulseWidth;
  // A locked built-in wavetable plays instead of the sound's own one.
  if (migrated.wavetable !== undefined && p.engine === "wavetable") p.wtTable = null;
  return Object.assign(p, sampleSliceSelection(p.sampleSlices, p.sampleSlice));
}
/** The factory samples a sound plays, including those its steps lock. */
function factorySamples(p: Patch, patterns: readonly Pattern[]): string[] {
  if (p.engine === "sampler" || p.engine === "granular") return p.sample ? [] : [p.engine === "granular" ? p.grainSampleId : p.sampleId];
  if (p.engine !== "utility" || p.utilityMachine !== 0) return [];
  const slots = [p, ...patterns.flatMap(({ steps, notes }) => [...steps, ...notes].map(({ locks }) => locks))];
  return slots.flatMap(({ twSample1, twSample2 }) => [twSample1, twSample2].flatMap((slot) => (slot === undefined ? undefined : twinSelection(slot)?.id) ?? []));
}
const NO_LOCKS: Partial<Numbers> = {};
const playedPatches = new WeakMap<Patch, { revision: number; plain?: Patch; byLocks: WeakMap<object, Patch> }>();
/** The patch a trig with `locks` plays. Trigs with the same locks object (one
 * step's, a note's) share one copy, and those without locks one more: the
 * patch is not copied for every note, and the track's modulation sees that
 * its settings are unchanged (Modulator.update). Nothing writes to them (the
 * engine copies a patch before it changes anything, see triggerPatch). */
export function playedPatch(patch: Patch, locks: Partial<Numbers> = NO_LOCKS): Patch {
  // Locks of plugin parameters depend on the plugins loaded so far.
  const revision = pluginParameterRevision();
  let cache = playedPatches.get(patch);
  if (cache?.revision !== revision) playedPatches.set(patch, (cache = { revision, byLocks: new WeakMap() }));
  if (!Object.keys(locks).length) return (cache.plain ??= lockedPatch(patch, NO_LOCKS));
  let played = cache.byLocks.get(locks);
  if (!played) cache.byLocks.set(locks, (played = lockedPatch(patch, performedLocks(patch, locks))));
  return played;
}
function delayTail(time: number, feedback: number) {
  // Include repeats until their amplitude falls below -60 dB.
  const repeats =
    feedback > 0 ? Math.ceil(Math.log(0.001) / Math.log(feedback)) : 1;
  return time * Math.max(1, repeats);
}
/** Conservative bounds include switched algorithms, sync divisions and modulated feedback. */
function effectTail(patch: Patch,tempo:number) {
  const canonical=(id:string)=>DYNAMIC_META[id as keyof typeof DYNAMIC_META]?.canonical??id;
  const routed=(id:string)=>patch.mods.some(r=>r.amount!==0&&canonical(r.target)===canonical(id));
  const upper=(id:string)=>routed(id)?PARAMETER_REGISTRY[id as Param].max:getParameter(patch,id);
  const enabled=(slot:"delayMode"|"reverbMode")=>patch.fxEnabled[slot]||routed(`fx.${slot}.bypass`);
  const modes=(slot:"delayMode"|"reverbMode")=>routed(`fx.${slot}.mode`)?FX_SLOT_MODES[slot]:[patch[slot]];
  let delay=0,reverb=0;
  if(enabled("delayMode"))for(const mode of modes("delayMode")){
    const id=(key:string)=>`fx.delayMode.${mode}.${key}`;
    if(upper(id("mix"))<=0)continue;
    // A modulated sync switch may play either time: the longer one is reserved.
    const either=(division:string,time:string)=>{
      const synced=60/tempo*upper(id(division)),free=upper(id(time));
      return routed(id("sync"))?Math.max(synced,free):getParameter(patch,id("sync"))>=.5?synced:free;
    };
    const seconds=either("division","time");
    // A held repeat loops for as long as its gate: the tail renders one more slice.
    if(mode==="repeat"){delay=Math.max(delay,Math.min(FX_DELAY_LIMIT_SECONDS,seconds)+upper(id("fade"))+.01);continue;}
    const right=mode==="pingpong"?either("rightDivision","rightTime"):mode==="digital"?Math.abs(upper(id("stereoOffset"))):0;
    const time=Math.min(FX_DELAY_LIMIT_SECONDS,Math.max(seconds+(mode==="digital"?right:0),right)+.006);
    delay=Math.max(delay,delayTail(time,Math.min(.92,upper(id("feedback"))))+(mode==="multitap"?Math.min(FX_DELAY_LIMIT_SECONDS,time*upper(id("spacing"))*2):0));
  }
  if(enabled("reverbMode"))for(const mode of modes("reverbMode")){
    const id=(key:string)=>`fx.reverbMode.${mode}.${key}`;
    if(upper(id("mix"))<=0)continue;
    const decay=upper(id("decay")),pre=Object.hasOwn(PARAMETER_REGISTRY,id("predelay"))?upper(id("predelay")):0;
    reverb=Math.max(reverb,decay+pre+.2+(mode==="gated"?upper(id("hold"))+upper(id("gate"))*decay*.5+upper(id("release"))*7:0));
  }
  // Effect plugins: the tail their manifest states. The slots play one after
  // the other, so each rings out after the ones before it (a reverb after
  // the last echo of a delay): the tails add up, as delay and reverb do.
  const plugins=Object.entries(patch.fxPlugins??{}).reduce((sum,[slot,choice])=>patch.fxEnabled[slot as keyof Patch["fxEnabled"]]||routed(`fx.${slot}.bypass`)?sum+(loadedPlugin(choice!.id)?.manifest.tail??0)+.05:sum,0);
  // The modulation delay itself also retains a short signal tail.
  // Room and open strings of the grand come before them.
  return delay+reverb+plugins+(patch.fxEnabled.modulationMode?.12:0)+(reachedPianos(patch).length?grandTail(patch):0);
}
/** Longest WAV export. Its float render buffer and the 16-bit file take
 * about 12 bytes per stereo frame: 30 minutes are close to 1 GB. */
const MAX_RENDER_SECONDS = 30 * 60;
/** An export plays its first beat this many seconds into the render, and the
 * file begins there. At the very start gains, effects and voices still settle,
 * and a native compressor begins at full reduction and first has to open, also
 * with ratio 1. Whole render quanta: 100 of 128 frames. */
const EXPORT_LEAD = 12800 / 44100;
const renderTooLong = (seconds: number) =>
  new Error(`Der Export wäre ${Math.ceil(seconds / 60)} Minuten lang, möglich sind höchstens ${MAX_RENDER_SECONDS / 60}. Weniger Takte oder eine kürzere Kette wählen.`);
/** At most this many grid and note events in one export: the plan holds all
 * of them on the main thread before rendering, as the render then holds a
 * voice for every note. Dense long chains reach millions within 30 minutes. */
const MAX_RENDER_EVENTS = 1_000_000;
const renderTooDense = () =>
  new Error(`Der Export enthielte mehr als ${MAX_RENDER_EVENTS.toLocaleString("de-DE")} Noten- und Rasterereignisse. Weniger Takte, eine kürzere Kette oder weniger dichte Patterns wählen.`);
/** The effect plugins an export of `project` plays: in a Track FX slot that
 * is on in the patch or switched by a route or lock, in a send that is on,
 * or the master's resonator. */
export function exportPlugins(project: Project) {
  const ids = new Set<string>(), mf = project.masterFx;
  for (const track of project.tracks)
    for (const [slot, choice] of Object.entries(track.patch.fxPlugins ?? {})) {
      const bypass = `fx.${slot}.bypass`;
      if (choice && (track.patch.fxEnabled[slot as keyof Patch["fxEnabled"]] || track.patch.mods.some((r) => r.amount !== 0 && r.target === bypass) ||
        track.patterns.some((p) => p.steps.some((s) => bypass in s.locks) || p.notes.some((n) => bypass in n.locks)))) ids.add(choice.id);
    }
  if (mf.enabled) for (const send of mf.sends) if (send.enabled && send.plugin) ids.add(send.plugin.id);
  if (mf.enabled && mf.resonatorEnabled) ids.add(MASTER_RESONATOR_ID);
  return ids;
}
/** Renders the active pattern for `bars` bars, or with `chain` the pattern
 * chain from its first entry: for `bars` bars or, with `bars` 0, one finite pass.
 * The sound begins at frame `start` of the buffer (see EXPORT_LEAD).
 * `missing` receives the names of plugins the mix plays that are missing or
 * failed to load: their slots stay on bypass, as live. */
export async function renderProject(
  project: Project,
  bars = 4,
  fill = false,
  chain = false,
  missing?: string[],
): Promise<{ buffer: AudioBuffer; start: number }> {
  const quarter = 60 / project.tempo,
    segments = playbackSegments(project, bars * 32, chain),
    seconds = segments[segments.length - 1].end * quarter / 8,
    timeOf = (tick: number) => EXPORT_LEAD + tick * quarter / 8;
  // Checked before any decoding, planning or allocation.
  if (seconds > MAX_RENDER_SECONDS) throw renderTooLong(seconds);
  const masterTicksByPattern = project.patternSettings.map((_, index) => patternTiming(project, index).masterTicks);
  const samples = new Map<string,AudioBuffer>();
  const imported = [...new Set(project.tracks.flatMap(({patch})=>patchSamplePayloads(patch)))];
  if(imported.length){
    const decoder=new OfflineAudioContext(1,1,44100);
    await Promise.all(imported.map(async(data)=>samples.set(data,await playableSample(decoder,data))));
  }
  const events: PendingEvent[] = [];
  const scales: { track: number; scale: ScaleConfig | undefined; at: number }[] = [];
  const audible = audibleTracks(project.tracks);
  let end = EXPORT_LEAD + seconds;
  // Tracks one after the other: NEI reads the track before as of each tick.
  const conditions = new ConditionState();
  for (const track of project.tracks) {
    // Muted tracks have no trigs; tracks silenced by solo still layer and
    // choke. Their conditions are still evaluated, as in the live sequencer.
    const muted = track.mute;
    for (const segment of segments) {
      const pat = track.patterns[segment.pattern], masterTicks = masterTicksByPattern[segment.pattern];
      const ticksPerStep = 32 / pat.division, unit = quarter * 4 / pat.division;
      const pass: SequencePass = { end: controlFrame(timeOf(segment.end), 44100) / 44100 };
      scales.push({ track: track.id, scale: pat.scale, at: timeOf(segment.start) });
      // Start a new count for each segment. Master restarts preserve the
      // count but clear grouped chances, and earlier frames keep their duration.
      let position = 0;
      for (let phaseStart = segment.start; phaseStart < segment.end; phaseStart += masterTicks) {
        const phaseEnd = Math.min(segment.end, phaseStart + masterTicks);
        const chance: ChanceState = new Map();
        position = nextCyclePosition(pat, position);
        const phaseOffset = position;
        let tick = phaseStart;
        while (tick < phaseEnd) {
          const frame = sequenceFrame(track, pat, position, effectiveSwing(pat, project), fill, chance,
            { state: conditions, tick }, position - phaseOffset);
          const baseTime = timeOf(tick);
          position += frame.advance;
          tick += ticksPerStep * frame.advance;
          if (muted) continue;
          if (frame.trigger) {
            const locks = frame.locks ?? earlyLocks(frame.notes);
            events.push({ at: baseTime, track: track.id, patch: playedPatch(track.patch, locks), grid: true, locks,
              possibleEndlessCut: frame.possibleEndlessCut ? pass : undefined,
              lockTrig: !!frame.locks, slide: frame.slide ? baseTime + unit * frame.advance : undefined });
          }
          for (const n of frame.notes) {
            const sound = playedPatch(track.patch, n.locks), at = Math.max(EXPORT_LEAD, baseTime + n.offset * unit), gate = (Number.isFinite(n.duration) ? n.duration : 1) * unit;
            if (n.endless && (!audible[track.id] || controlFrame(at, 44100) / 44100 >= pass.end)) continue;
            // The trig also plays the tracks it layers, each with its own sound.
            const layers = layeredTracks(project.tracks, track.id).map((id) => ({ track: id, patch: id === track.id ? sound : project.tracks[id].patch }));
            for (const { track: id, patch } of layers) {
              events.push({ at, nominalAt:baseTime+n.nominalOffset*unit, track: id, patch,
                note: { track: id, note: n.note, velocity: n.velocity, patch, at, gate, accent: n.accent, noteSlide: n.noteSlide, layers, endless: n.endless,
                  start: { source: track.id, at: baseTime + (n.startOffset ?? 0) * unit, mode: track.mode, pass } } });
            }
          }
          if (events.length > MAX_RENDER_EVENTS) throw renderTooDense();
        }
      }
    }
  }
  // Tail sizing also samples articulation with the shared control kernel. Build
  // the same ordered clock event history before querying any future snapshot.
  const planningContext={sampleRate:44100,currentTime:0},clocks=new Map<number,ControlPlanner>();
  const attacks=Array<number>(TRACK_COUNT).fill(0);
  for(const track of project.tracks){
    const clock=new ControlPlanner(planningContext,track.patch,0,60,0,track.id+1,undefined,track.id+1,true,true);
    clock.expression("tempo",project.tempo,0);clock.event({type:"clockReset",at:EXPORT_LEAD});clocks.set(track.id,clock);
  }
  events.sort((a,b)=>triggerEventOrder(a,b,planningContext.sampleRate));
  const sounding=events.filter(event=>audible[event.track]);
  const endOfTrigs = Math.max(EXPORT_LEAD + seconds, sounding.at(-1)?.at ?? 0);
  // Size the export conservatively for slides through rests and across passes.
  // The engine still decides whether the destination can continue the voice.
  const slideGates = new Map<ScheduledNote, number>();
  const nextAttack = new Map<number, { at: number; frame: number; next: number }>();
  for (let i = sounding.length - 1; i >= 0; i--) {
    const { note, track, patch, at } = sounding[i];
    if (!note) continue;
    const frame = controlFrame(at, planningContext.sampleRate), last = nextAttack.get(track);
    const next = last?.frame === frame ? last.next : last?.at ?? Math.max(endOfTrigs, at + note.gate);
    if (note.noteSlide && supportsSequenceLegato(patch)) slideGates.set(note, Math.max(note.gate, next - at + NOTE_SLIDE_OVERLAP));
    nextAttack.set(track, { at, frame, next });
  }
  for(const event of sounding)clocks.get(event.track)!.update(event.patch,event.at,true);
  let planningId=0;
  // Grid points and lock trigs rewrite a track's bus while it may still ring:
  // notes still sounding feed that patch's effects, a lock trig also edits the
  // notes it holds (see lockVoice), and what already rings lasts longer only
  // if the new patch rings longer. `tail`: the effect tail of the bus patch.
  const releaseTime=(p:Patch)=>{
    const release=p.mods.some(m=>m.target==="release"&&m.amount!==0)?PARAMS.release[1]:p.release;
    return reachedPianos(p).length?release>=KEYS_VOICE.release?grandRelease(p):Math.max(2,Math.min(release,grandRelease(p))):release;
  };
  const ringing=new Map<number,{voices:{gateEnd:number;release:number}[];ring:number;tail:number}>();
  try {
    for(const event of sounding){
      const clock=clocks.get(event.track)!;
      clock.update(event.patch,event.at,true);
      const n=event.note;
      if(!n){
        const state=ringing.get(event.track);
        if(!state)continue;
        // Silent since the last note: the next note sets the tail again.
        if(state.ring<=event.at){state.voices.length=0;continue;}
        state.voices=state.voices.filter(v=>v.gateEnd+v.release>event.at);
        const tail=effectTail(event.patch,project.tempo);
        let sound=tail>state.tail?event.at:-Infinity;
        for(const v of state.voices){
          if(event.lockTrig&&v.gateEnd>event.at)v.release=Math.max(v.release,releaseTime(event.patch));
          sound=Math.max(sound,v.gateEnd+v.release);
        }
        state.tail=tail;
        state.ring=Math.max(state.ring,sound+tail);
        end=Math.max(end,state.ring);
        continue;
      }
      const at=controlFrame(event.at,44100)/44100,seed=++attacks[event.track],id=++planningId,patch=event.patch;
      const accent = Number(!!n.accent);
      const control=new ControlPlanner(planningContext,patch,at,n.note,n.velocity,seed,clock,event.track+1,false,false,accent);
      control.expression("tempo",project.tempo,at);
      let articulation:Patch;
      try {articulation=triggerPatch(patch,at,n.note,n.velocity,0,project.tempo,true,{accent,seed,control:time=>control.snapshot(time)});}
      finally {control.dispose();}
      clock.update(articulation,at,true);clock.event({type:"note",at,id,note:n.note,velocity:n.velocity,accent,seed});
      // INF cannot extend beyond the pass, even when it has no next attack.
      // Reserve its release and effect tails from that upper bound.
      let audibleGate = n.endless && n.start?.pass ? n.start.pass.end - at : slideGates.get(n) ?? n.gate;
      if (!drumGate(articulation)) {
        if (articulation.engine === "kicks") audibleGate = kickDuration(articulation);
        if (articulation.engine === "snare") audibleGate = snareDuration(articulation);
        if (articulation.engine === "hats") audibleGate = hatDuration(articulation);
      }
      if (isElektronEngine(articulation.engine)) audibleGate = elektronOneShot(articulation, false, project.tempo) ?? audibleGate;
      if(articulation.engine === "voice" && (articulation.samplePlayback === 1 || articulation.voiceFit >= .5 || Math.round(articulation.voiceSource) === 1)){
        // One-shot words: the slice (or announcement) at the note's speed.
        // The engine counts Cycle and draws Random only when it plays: reserve
        // the longest take or group member the note can pick.
        const seconds=voiceLongestSeconds(articulation.voiceBank,articulation,n.note,project.tempo);
        const fit=voiceFitStretch(articulation.voiceFit,seconds,project.tempo);
        const slowest=articulation.unison>1?-articulation.unisonDetune:0;
        const semitones=Math.round(articulation.voiceKeys)===0||articulation.voiceVocoder>.001?articulation.tune:n.note+articulation.tune-articulation.sampleRoot;
        audibleGate=seconds*(fit??(articulation.sampleStretchMode>=.5?articulation.sampleStretch:1/(2**(semitones/12)*2**((articulation.sampleFine+slowest-articulation.drift*.5)/1200))));
      }
      if(articulation.engine === "sampler" && articulation.samplePlayback === 1){
        const sampleSeconds=articulation.sample ? samples.get(articulation.sample)?.duration ?? 1 : SAMPLE_LIBRARY.find((s)=>s.id===articulation.sampleId)?.duration ?? 1;
        const region=sampleRegion(articulation,sampleSeconds,n.velocity);
        // Reserve the slowest unison layer, including analog drift.
        const slowest=articulation.unison>1?-articulation.unisonDetune:0;
        audibleGate=(region.end-region.start)*(articulation.sampleStretchMode>=.5?articulation.sampleStretch:1/(2**((n.note+articulation.tune-articulation.sampleRoot)/12)*2**((articulation.sampleFine+slowest-articulation.drift*.5)/1200)));
      }
      clock.event({type:"release",at:at+Math.max(1/44100,audibleGate),id});
      const tail=effectTail(patch,project.tempo),voice={gateEnd:at+Math.max(.01,audibleGate),release:releaseTime(patch)};
      // The note writes its patch to the bus: older notes still sounding feed
      // these effects too, so a longer tail set by a short note also rings
      // after them.
      const previous=ringing.get(event.track),state=previous&&previous.ring>at?previous:{voices:[],ring:0,tail};
      state.voices=state.voices.filter(v=>v.gateEnd+v.release>at);
      let sound=voice.gateEnd+voice.release;
      for(const v of state.voices)sound=Math.max(sound,v.gateEnd+v.release);
      const ring=sound+tail;
      end=Math.max(end,ring);
      state.voices.push(voice);state.ring=Math.max(state.ring,ring);state.tail=tail;ringing.set(event.track,state);
    }
  } finally {for(const clock of clocks.values())clock.dispose();}
  // The send effects of the mix ring out after the tracks: the same bound as
  // a track's delay and reverb (their Mix is the return level), for an effect
  // that a played patch (with its locks) sends to or routes its send to.
  // A plugin in a send adds the tail its manifest states; Send 1 → Send 2
  // lets Send 2 ring out after Send 1.
  const mf = project.masterFx;
  const sent = (id: "send1" | "send2") => events.some(({ patch }) => patch[id] > 0 || patch.mods.some((r) => r.amount !== 0 && r.target === id));
  const playing = (index: 0 | 1) => mf.enabled && mf.sends[index].enabled && sendWet(mf.sends[index]) > 0;
  const sendTail = (index: 0 | 1) => {
    const send = mf.sends[index];
    if (!playing(index)) return 0;
    if (send.plugin) return (loadedPlugin(send.plugin.id)?.manifest.tail ?? 0) + 0.05;
    return effectTail(sendPatch(mf, index), project.tempo);
  };
  // Send 1 counts when it returns or feeds Send 2 (taken before its return).
  // It feeds Send 2 whenever it plays, also without a tail of its own (a
  // saturation): the signal path decides, not the duration.
  const fed1 = sent("send1") && playing(0), ring1 = fed1 ? sendTail(0) : 0, fed2 = sent("send2") || fed1 && mf.send1To2 > 0;
  const tail2 = fed2 && sendReturn(mf.sends[1]) > 0 ? sendTail(1) : 0;
  const tail1 = sendReturn(mf.sends[0]) > 0 || tail2 > 0 ? ring1 : 0;
  end += tail1 + tail2;
  // The resonator slot of the master rings out after everything else.
  if (project.masterFx.enabled && project.masterFx.resonatorEnabled) end += loadedPlugin(MASTER_RESONATOR_ID)?.manifest.tail ?? 0;
  const length = end - EXPORT_LEAD + 0.1;
  if (length > MAX_RENDER_SECONDS) throw renderTooLong(length);
  const start = controlFrame(EXPORT_LEAD, 44100),
    ctx = new OfflineAudioContext(2, start + Math.ceil(length * 44100), 44100),
    engine = new SynthEngine(ctx, samples);
  try {
    engine.update(project);
    await engine.prepare(project);
    if (missing) for (const id of exportPlugins(project)) if (!loadedPlugin(id) || engine.failedPlugins.has(id)) missing.push(loadedPlugin(id)?.manifest.name ?? id);
    if (missing) for (const model of engine.missingPianos(project)) missing.push(KEYS_MODELS[model]);
    engine.openMaster(project,EXPORT_LEAD/2);
    engine.resetLfoClocks(EXPORT_LEAD);
    // Voice limits and shared paraphonic articulation depend on note order.
    // A full track or a long ratchet must not be scheduled ahead of earlier notes.
    events.sort((a,b)=>triggerEventOrder(a,b,ctx.sampleRate));
    // Grain/trigger snapshots must also see base-rate and tempo events belonging
    // to later notes before any offline voice generates its future grain plan.
    for(const event of events)engine.scheduleLfoParameters(event.track,event.patch,event.at);
    for(const { track, scale, at } of scales.sort((a, b) => a.at - b.at)) engine.setTrackScale(track, scale, at);
    let chordFrame = -1;
    const chords = new Map<number, number[]>();
    for (let i = 0; i < events.length; i++) {
      const event = events[i], frame = controlFrame(event.at, ctx.sampleRate);
      if (frame !== chordFrame) {
        chordFrame = frame;
        chords.clear();
        for (let j = i; j < events.length && controlFrame(events[j].at, ctx.sampleRate) === frame; j++) {
          const n = events[j].note;
          if (n && audible[n.track]) addChordTone(chords, n.track, n.note);
        }
        for (const tones of chords.values()) tones.sort((a, b) => a - b);
      }
      engine.flushNoteReleases(frame / ctx.sampleRate);
      engine.flushSlides(event.at);
      if (event.possibleEndlessCut) engine.releasePossibleEndless(event.track, event.at, event.possibleEndlessCut);
      if (event.grid) engine.scheduleHead(event.track, event.patch, event.at, event.lockTrig ? { locks: event.locks!, slideUntil: event.slide } : undefined);
      else { engine.cutSlide(event.track, event.at); engine.scheduleTrack(event.track, event.patch, event.at); }
      const n = event.note;
      if (n) engine.trigger(n.track, n.note, n.velocity, n.patch, n.at, n.gate, { sequence: n, layers: n.layers, chord: chords.get(n.track) });
    }
    engine.flushNoteReleases(endOfTrigs, true);
    engine.flushNoteReleases(Infinity);
    engine.flushSlides(Infinity);
    engine.finishScheduling();
    // A plugin may restart its clock when align() is called instead of at the
    // given time (da_resonator offline): call it once more as the first beat
    // is due. Firefox cannot halt a render, there such a clock runs EXPORT_LEAD early.
    if ("suspend" in ctx) ctx.suspend(EXPORT_LEAD).then(() => {
      try { engine.alignEffects(EXPORT_LEAD); } finally { void ctx.resume(); }
    }).catch((error) => console.error(error));
    return { buffer: await ctx.startRendering(), start };
  } finally {
    engine.dispose();
  }
}
