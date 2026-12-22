import type { Engine, Numbers, Patch } from "./model";
import { KICK_DISCRETE, KICK_MACHINES, isKickParameter, kickGate } from "./kick-config";
import type { KickParam } from "./kick-config";
import { SNARE_DISCRETE, SNARE_MACHINES, isSnareParameter, snareGate } from "./snare-config";
import type { SnareParam } from "./snare-config";
import { HAT_DISCRETE, HAT_MACHINES, hatGate, isHatParameter } from "./hat-config";
import type { HatParam } from "./hat-config";
import { ELEKTRON_DISCRETE, hasElektronVoiceExtras, isElektronEngine, maxElektronUnison } from "./elektron-config";
import type { ElektronEngine, ElektronParam } from "./elektron-config";

export const ENGINE_PARAMS = {
  syncAmount: [0, 1, 0], pulseWidth2: [.05, .95, .5],
  subWave: [0, 3, 0], subOctave: [-3, 0, -1],
  osc1Phase: [0, 1, 0], osc2Phase: [0, 1, 0], oscPhaseReset: [0, 1, 1], noiseColor: [-1, 1, 0],
  wtWarpMode: [0, 3, 0], wtSpread: [0, 1, 0], wtMorphSkew: [-1, 1, 0],
  wtPhase: [0, 1, 0], wtPhaseReset: [0, 1, 1], wtRandomPhase: [0, 1, 0], wtBlur: [0, 1, 0],
  addBand1: [0, 1, 1], addBand2: [0, 1, 1], addBand3: [0, 1, 1], addBand4: [0, 1, 1],
  addBand5: [0, 1, 1], addBand6: [0, 1, 1], addBand7: [0, 1, 1], addBand8: [0, 1, 1],
  addSpectralDecay: [0, 8, 0], addPartialDetune: [0, 30, 0], addPartialDrift: [0, 20, 0], addBlur: [0, 1, 0], addRandomPhase: [0, 1, 0],
  ringModMode: [0, 1, 0], ringModHz: [.1, 16000, 440], ringModPhase: [0, 1, 0], ringPhaseReset: [0, 1, 1], ringBiasMode: [0, 1, 1],
  ringPitchDepth: [-48, 48, 0], ringPitchAttack: [0, 4, 0], ringPitchDecay: [.001, 8, .2], ringPitchSustain: [0, 1, 0], ringPitchRelease: [.001, 8, .2],
  ringEnvEnabled: [0, 1, 0], ringEnvAttack: [0, 4, 0], ringEnvDecay: [.001, 8, .4], ringEnvSustain: [0, 1, 1], ringEnvRelease: [.001, 8, .4],
  ringSidebandTilt: [-1, 1, 0], ringSidebandCutoff: [100, 18000, 18000],
  grainWindowShape: [0, 4, 0], grainQuantize: [0, 4, 0], grainScaleRoot: [0, 11, 0],
  grainSync: [0, 1, 0], grainSyncDivision: [0, 7, 3], grainAttack: [0, .4, 0], grainRelease: [0, .4, 0],
  grainFreeze: [0, 1, 0], grainStereoMotion: [0, 1, 0], grainMotionRate: [.01, 4, .15], grainDrift: [0, 1, 0],
  sampleLoopCrossfade: [0, .25, 0], samplePlayback: [0, 3, 0], sampleSlices: [1, 32, 1], sampleSlice: [0, 31, 0],
  sampleVelocityStart: [-1, 1, 0], sampleStretchMode: [0, 1, 0], sampleStretch: [.25, 4, 1], samplePingPong: [0, 1, 0],
  pickHardness: [0, 1, .5], pickupPosition: [0, 1, 0], excitationDuration: [0, 1, 0],
  bodyFrequency: [0, 6000, 0], bodyQ: [0, 20, 0], stringStiffness: [0, 1, 0],
  bowMode: [0, 1, 1], bowPressure: [0, 1, .3], bowSpeed: [0, 1, .2], stringCoupling: [0, 1, 0],
  // DA_VOICE. voiceSlice and voiceTake hold ids (0 = by key / the phrase's take).
  voiceSource: [0, 2, 0], voiceKeys: [0, 1, 0], voiceSlice: [0, 999999, 0], voiceTake: [0, 999999, 0], voiceTakeMode: [0, 2, 0],
  voiceSliceMode: [0, 2, 0], voiceStutter: [0, .5, 0], voiceStutterStart: [0, 1, 0], voiceFit: [0, 64, 0],
  voiceVocoder: [0, 1, 0], voiceVocoderCarrier: [0, 2, 0], voiceVocoderNote: [24, 96, 48],
} as const;
export type EngineParam = keyof typeof ENGINE_PARAMS;
export const ENGINE_KEYS = Object.keys(ENGINE_PARAMS) as EngineParam[];
export const DRUM_DISCRETE = [...KICK_DISCRETE, ...SNARE_DISCRETE, ...HAT_DISCRETE];
export const ENGINE_DISCRETE: readonly (EngineParam | KickParam | SnareParam | HatParam | ElektronParam)[] = ["subWave", "subOctave", "oscPhaseReset", "wtWarpMode", "wtPhaseReset", "wtRandomPhase", "addRandomPhase", "ringModMode", "ringPhaseReset", "ringBiasMode", "ringEnvEnabled", "grainWindowShape", "grainQuantize", "grainScaleRoot", "grainSync", "grainSyncDivision", "grainFreeze", "samplePlayback", "sampleSlices", "sampleSlice", "sampleStretchMode", "samplePingPong", "bowMode", "voiceSource", "voiceKeys", "voiceSlice", "voiceTake", "voiceTakeMode", "voiceSliceMode", "voiceFit", "voiceVocoderCarrier", "voiceVocoderNote", ...DRUM_DISCRETE, ...ELEKTRON_DISCRETE];
export const ENGINE_OPTIONS: Partial<Record<EngineParam, readonly string[]>> = {
  subWave: ["Sine", "Triangle", "Saw", "Square"], oscPhaseReset: ["Free phase", "Phase reset"],
  wtWarpMode: ["Bend", "Fold", "Sync", "Mirror"], wtPhaseReset: ["Free phase", "Phase reset"], wtRandomPhase: ["Fixed phase", "Random phase"],
  addRandomPhase: ["Aligned partials", "Random phase"], ringModMode: ["Ratio", "Fixed Hz"], ringPhaseReset: ["Free phase", "Phase reset"], ringBiasMode: ["Legacy dry bias", "DC modulator bias"], ringEnvEnabled: ["Envelope bypass", "Depth envelope on"],
  grainWindowShape: ["Legacy ramp", "Hann", "Triangle", "Gaussian", "Tukey"], grainQuantize: ["Off", "Semitones", "Major", "Minor", "Pentatonic"],
  grainScaleRoot: ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"], grainSync: ["Free density", "Tempo sync"], grainSyncDivision: ["1/64", "1/32", "1/16", "1/8", "1/4", "1/2", "1 bar", "2 bars"], grainFreeze: ["Cloud live", "Cloud freeze"],
  samplePlayback: ["Legacy · Loop flag", "One-shot", "Gate", "Loop"], sampleStretchMode: ["Tape / resample", "Time stretch"], samplePingPong: ["Forward loop", "Ping-pong loop"], bowMode: ["Initial excitation", "Continuous bow"],
  voiceSource: ["Slice", "Ganze Ansage", "Grain (Drone)"], voiceKeys: ["Slice pro Taste", "Chromatisch"], voiceTakeMode: ["Gewählter Take", "Takes zyklisch", "Zufällig aus ★"],
  voiceSliceMode: ["Slice fest", "Cycle in Gruppe", "Random in Gruppe"], voiceVocoderCarrier: ["Sägezahn", "Rauschen", "Sägezahn + Rauschen"],
};
export const ENGINE_LABELS: Record<EngineParam, string> = {
  syncAmount: "Hard sync", pulseWidth2: "OSC 2 pulse width", subWave: "Sub waveform", subOctave: "Sub octave", osc1Phase: "OSC 1 phase", osc2Phase: "OSC 2 phase", oscPhaseReset: "Oscillator phase", noiseColor: "Noise color",
  wtWarpMode: "Warp mode", wtSpread: "Table spread", wtMorphSkew: "Morph skew", wtPhase: "Start phase", wtPhaseReset: "Phase reset", wtRandomPhase: "Random phase", wtBlur: "Spectral blur",
  addBand1: "Partials 1–4", addBand2: "Partials 5–8", addBand3: "Partials 9–12", addBand4: "Partials 13–16", addBand5: "Partials 17–20", addBand6: "Partials 21–24", addBand7: "Partials 25–28", addBand8: "Partials 29–32",
  addSpectralDecay: "Spectral decay", addPartialDetune: "Partial detune", addPartialDrift: "Partial drift", addBlur: "Spectral blur", addRandomPhase: "Random phase",
  ringModMode: "Frequency mode", ringModHz: "Modulator Hz", ringModPhase: "Modulator phase", ringPhaseReset: "Phase reset", ringBiasMode: "Bias routing", ringPitchDepth: "Pitch env depth", ringPitchAttack: "Pitch attack", ringPitchDecay: "Pitch decay", ringPitchSustain: "Pitch sustain", ringPitchRelease: "Pitch release", ringEnvEnabled: "Modulation envelope", ringEnvAttack: "Depth attack", ringEnvDecay: "Depth decay", ringEnvSustain: "Depth sustain", ringEnvRelease: "Depth release", ringSidebandTilt: "Sideband tilt", ringSidebandCutoff: "Sideband LP",
  grainWindowShape: "Window shape", grainQuantize: "Pitch quantize", grainScaleRoot: "Scale root", grainSync: "Grain sync", grainSyncDivision: "Grain division", grainAttack: "Grain attack", grainRelease: "Grain release", grainFreeze: "Cloud freeze", grainStereoMotion: "Stereo motion", grainMotionRate: "Motion rate", grainDrift: "Stereo drift",
  sampleLoopCrossfade: "Loop crossfade", samplePlayback: "Playback mode", sampleSlices: "Slices", sampleSlice: "Slice", sampleVelocityStart: "Velocity → start", sampleStretchMode: "Time stretch mode", sampleStretch: "Duration", samplePingPong: "Loop direction",
  voiceSource: "Source", voiceKeys: "Key mode", voiceSlice: "Slice", voiceTake: "Take", voiceTakeMode: "Take mode",
  voiceSliceMode: "Slice mode", voiceStutter: "Stutter window", voiceStutterStart: "Stutter start", voiceFit: "Fit to steps",
  voiceVocoder: "Vocoder", voiceVocoderCarrier: "Vocoder carrier", voiceVocoderNote: "Vocoder note",
  pickHardness: "Pick hardness", pickupPosition: "Pickup position", excitationDuration: "Excitation length", bodyFrequency: "Body frequency", bodyQ: "Body Q", stringStiffness: "String stiffness", bowMode: "Bow mode", bowPressure: "Bow pressure", bowSpeed: "Bow speed", stringCoupling: "String coupling",
};
type ExtendedEngine = Exclude<Engine, "fm" | DrumEngine | ElektronEngine>;
export const ENGINE_GROUPS: Record<ExtendedEngine, readonly { title: string; keys: readonly EngineParam[] }[]> = {
  // noiseColor stays listed for ownership; it acts on the noise layer of every engine and sits in the voice block.
  subtractive: [{ title: "Sync / Pulse", keys: ["syncAmount", "pulseWidth2"] }, { title: "Phase / Sub", keys: ["osc1Phase", "osc2Phase", "oscPhaseReset", "subWave", "subOctave", "noiseColor"] }],
  wavetable: [{ title: "Warp / Spectrum", keys: ["wtWarpMode", "wtSpread", "wtMorphSkew", "wtBlur"] }, { title: "Phase", keys: ["wtPhase", "wtPhaseReset", "wtRandomPhase"] }],
  additive: [{ title: "Bands", keys: ["addBand1", "addBand2", "addBand3", "addBand4", "addBand5", "addBand6", "addBand7", "addBand8"] }, { title: "Partials", keys: ["addSpectralDecay", "addPartialDetune", "addPartialDrift", "addBlur", "addRandomPhase"] }],
  ring: [{ title: "Mod Osc", keys: ["ringModMode", "ringModHz", "ringModPhase", "ringPhaseReset", "ringBiasMode", "ringSidebandTilt", "ringSidebandCutoff"] }, { title: "Pitch", keys: ["ringPitchDepth", "ringPitchAttack", "ringPitchDecay", "ringPitchSustain", "ringPitchRelease"] }, { title: "Depth", keys: ["ringEnvEnabled", "ringEnvAttack", "ringEnvDecay", "ringEnvSustain", "ringEnvRelease"] }],
  granular: [{ title: "Window", keys: ["grainWindowShape", "grainAttack", "grainRelease"] }, { title: "Pitch", keys: ["grainQuantize", "grainScaleRoot", "grainSync", "grainSyncDivision"] }, { title: "Cloud", keys: ["grainFreeze", "grainStereoMotion", "grainMotionRate", "grainDrift"] }],
  sampler: [{ title: "Playback / Slices", keys: ["samplePlayback", "sampleSlices", "sampleSlice", "sampleVelocityStart"] }, { title: "Loop / Stretch", keys: ["sampleLoopCrossfade", "samplePingPong", "sampleStretchMode", "sampleStretch"] }],
  voice: [{ title: "Wiedergabe", keys: ["voiceSource", "voiceKeys", "voiceTakeMode", "voiceSliceMode", "samplePlayback", "sampleVelocityStart", "voiceSlice", "voiceTake"] },
    { title: "Rhythmus", keys: ["voiceStutter", "voiceStutterStart", "voiceFit"] },
    { title: "Vocoder", keys: ["voiceVocoderCarrier", "voiceVocoder", "voiceVocoderNote"] },
    { title: "Loop / Stretch", keys: ["sampleLoopCrossfade", "samplePingPong", "sampleStretchMode", "sampleStretch"] }],
  physical: [{ title: "Pick / String", keys: ["pickHardness", "pickupPosition", "excitationDuration", "stringStiffness", "stringCoupling"] }, { title: "Body / Bow", keys: ["bodyFrequency", "bodyQ", "bowMode", "bowPressure", "bowSpeed"] }],
};
const owner = (key: EngineParam): ExtendedEngine => Object.entries(ENGINE_GROUPS).find(([, groups]) => groups.some((g) => (g.keys as readonly string[]).includes(key)))![0] as ExtendedEngine;
export const engineOwner = owner;
export const ENGINE_TRIGGER = new Set<EngineParam>(["subWave", "subOctave", "osc1Phase", "osc2Phase", "oscPhaseReset", "wtWarpMode", "wtPhase", "wtPhaseReset", "wtRandomPhase", "addRandomPhase", "ringModMode", "ringModPhase", "ringPhaseReset", "ringBiasMode", "ringPitchAttack", "ringPitchDecay", "ringPitchSustain", "ringPitchRelease", "ringEnvEnabled", "ringEnvAttack", "ringEnvDecay", "ringEnvSustain", "ringEnvRelease", "samplePlayback", "sampleSlices", "sampleSlice", "sampleVelocityStart", "sampleStretchMode", "samplePingPong", "bowMode", "voiceSource", "voiceKeys", "voiceSlice", "voiceTake", "voiceTakeMode", "voiceSliceMode", "voiceStutter", "voiceStutterStart", "voiceFit", "voiceVocoder", "voiceVocoderCarrier", "voiceVocoderNote"]);
const ENGINE_NAMES: Record<ExtendedEngine, string> = {
  subtractive: "Subtractive", wavetable: "Wavetable", additive: "Additive", ring: "Ring / AM", granular: "Granular", sampler: "Sampler", physical: "Physical", voice: "DA_VOICE",
};
const groupTitle = (key: EngineParam) => ENGINE_GROUPS[owner(key)].find((g) => (g.keys as readonly string[]).includes(key))!.title;
/** Stand-alone names (MIDI bindings, routes outside the current machine). The
 * pickers use the panel catalog in machine-modulation-targets.ts. */
export const ENGINE_TARGETS = Object.fromEntries(ENGINE_KEYS.map((key) => {
  const sub = key === "subWave" || key === "subOctave", global = key === "noiseColor";
  return [key, {
    label: global || sub ? ENGINE_LABELS[key] : `${ENGINE_NAMES[owner(key)]} · ${ENGINE_LABELS[key]}`,
    group: global ? "Global" : sub ? "Sub oscillator" : `${ENGINE_NAMES[owner(key)]} · ${groupTitle(key)}`,
    trigger: ENGINE_TRIGGER.has(key),
  }];
})) as Record<EngineParam, { label: string; group: string; trigger: boolean }>;
/** Shared invariant for patch state, note locks, the UI and render helpers. */
export function sampleSliceSelection(sampleSlices: number, sampleSlice: number) {
  const count = Math.max(1, Math.min(32, Math.round(Number.isFinite(sampleSlices) ? sampleSlices : 1)));
  const slice = Math.max(0, Math.min(count - 1, Math.round(Number.isFinite(sampleSlice) ? sampleSlice : 0)));
  return { sampleSlices: count, sampleSlice: slice };
}
export function normalizeSampleLocks(locks: Partial<Numbers>, patch: Pick<Patch, "sampleSlices" | "sampleSlice">): Partial<Numbers> {
  const selection = sampleSliceSelection(locks.sampleSlices ?? patch.sampleSlices, locks.sampleSlice ?? patch.sampleSlice);
  if ((locks.sampleSlices === undefined || locks.sampleSlices === selection.sampleSlices) &&
      (locks.sampleSlice === undefined || locks.sampleSlice === selection.sampleSlice)) return locks;
  return { ...locks, ...(locks.sampleSlices !== undefined ? { sampleSlices: selection.sampleSlices } : {}),
    ...(locks.sampleSlice !== undefined ? { sampleSlice: selection.sampleSlice } : {}) };
}
export function enginePatchEdits(values: Partial<Patch>, previous: Patch): Partial<Patch> {
  const result = { ...values };
  for (const key of ENGINE_DISCRETE) if (result[key] !== undefined) result[key] = Math.round(result[key]!);
  if (values.engine || ENGINE_KEYS.some((key) => key in values)) result.engineVersion = 2;
  if (values.engine) { result.ringBiasMode = 1; result.bowMode = 1; }
  if (values.ringBias !== undefined && values.ringBiasMode === undefined) result.ringBiasMode = 1;
  if (values.sampleSlices !== undefined || values.sampleSlice !== undefined) {
    const selection = sampleSliceSelection(values.sampleSlices ?? previous.sampleSlices, values.sampleSlice ?? previous.sampleSlice);
    if (values.sampleSlices !== undefined) result.sampleSlices = selection.sampleSlices;
    result.sampleSlice = selection.sampleSlice;
  }
  if (values.samplePlayback !== undefined && values.samplePlayback !== 0) result.sampleLoop = values.samplePlayback === 3;
  // DA_VOICE: in slice-per-key mode the key picks the slice; only a step
  // lock fixes one, so the sound itself keeps none.
  if ((values.voiceKeys !== undefined || values.voiceSlice !== undefined) && Math.round(values.voiceKeys ?? previous.voiceKeys) === 0) result.voiceSlice = 0;
  return result;
}
export type DrumEngine = "kicks" | "snare" | "hats";
export const isDrumEngine = (engine: Engine): engine is DrumEngine =>
  engine === "kicks" || engine === "snare" || engine === "hats";
/** A drum voice in envelope mode Gate is held like a note, not a one-shot. */
export const drumGate = (p: Patch) => p.engine === "kicks" ? kickGate(p)
  : p.engine === "snare" ? snareGate(p) : p.engine === "hats" ? hatGate(p) : false;
/** Sounds that choose between the trig length and their own length, as
 * Elektron's amp envelope: Gate (ADSR / HOLD = NOTE: the length decides) or
 * One-shot (AHD with a fixed HOLD: the sample or machine plays its own
 * length). `decides`: the length decides now; `gate` and `own` switch. */
export function lengthChoice(p: Patch): { decides: boolean; what: string; gate: Partial<Patch>; own: Partial<Patch> } | undefined {
  if (p.engine === "sampler" || p.engine === "voice" && p.voiceFit < .5 && Math.round(p.voiceSource) !== 1) {
    const mode = Math.round(p.samplePlayback);
    if (mode !== 1 && mode !== 2) return undefined;
    return { decides: mode === 2, what: "Playback mode", gate: { samplePlayback: 2, sampleLoop: false }, own: { samplePlayback: 1, sampleLoop: false } };
  }
  const envelope = (decides: boolean, key: "kickEnvelopeMode" | "snareEnvelopeMode" | "hatEnvelopeMode" | "syEnvelopeMode") =>
    ({ decides, what: "Envelope mode", gate: { [key]: 0 }, own: { [key]: 1 } });
  if (p.engine === "kicks") return envelope(kickGate(p), "kickEnvelopeMode");
  if (p.engine === "snare") return envelope(snareGate(p), "snareEnvelopeMode");
  if (p.engine === "hats") return envelope(hatGate(p), "hatEnvelopeMode");
  if (p.engine === "tonal") return envelope(p.syEnvelopeMode < .5, "syEnvelopeMode");
  return undefined;
}
export function visibleDrumTarget(id: string, patch: Patch, locks?: Partial<Numbers>) {
  if (isKickParameter(id)) {
    if (patch.engine !== "kicks") return false;
    if (id === "kickMachine") return true;
    const machine = KICK_MACHINES[locks?.kickMachine ?? patch.kickMachine];
    return !!machine && (machine.original.includes(id) || machine.advanced.includes(id));
  }
  if (isSnareParameter(id)) {
    if (patch.engine !== "snare") return false;
    if (id === "snareMachine") return true;
    const machine = SNARE_MACHINES[locks?.snareMachine ?? patch.snareMachine];
    return !!machine && (machine.original.includes(id) || machine.advanced.includes(id));
  }
  if (isHatParameter(id)) {
    if (patch.engine !== "hats") return false;
    if (id === "hatMachine") return true;
    const machine = HAT_MACHINES[locks?.hatMachine ?? patch.hatMachine];
    return !!machine && (machine.original.includes(id) || machine.advanced.includes(id));
  }
  return true;
}

/** Whether the sound reads a wavetable an own one can take the place of: the
 * Wavetable engine, Plaits Wavetable and Braids WLIN. */
export const playsTables = (p: Patch) => p.engine === "wavetable" ||
  p.engine === "plaits" && Math.round(p.plMachine) === 6 || p.engine === "braids" && Math.round(p.brMachine) === 6;

/** Subtractive keys the native voice renders itself (sub oscillator, noise
 * color): they never need the engine worklet. */
const NATIVE_SUBTRACTIVE_KEYS: readonly string[] = ["subWave", "subOctave", "noiseColor"];
export function needsEngineWorklet(p: Patch) {
  if (isDrumEngine(p.engine) || isElektronEngine(p.engine)) return true;
  if (p.engine === "fm" || p.engine === "granular") return false;
  if (p.engine === "wavetable" && p.wtTable) return true;
  // Subtractive plays native oscillators unless a worklet-only feature is set
  // (hard sync, its own pulse width on a square OSC 2, oscillator phases): engine version
  // 2 only separates the OSC 2 pulse width, which the key test covers. Every
  // unison layer of a worklet voice is a processor of its own, so a needless
  // worklet costs several times the audio thread time.
  const subtractive = p.engine === "subtractive";
  // OSC 2's pulse width only shapes a square wave.
  const native = (key: string) => key === "ringBiasMode" || key === "bowMode" || subtractive && (NATIVE_SUBTRACTIVE_KEYS.includes(key) || key === "pulseWidth2" && p.wave2 !== "square");
  return !subtractive && p.engineVersion === 2 || p.engine === "physical" && p.excitation === "bow" && p.bowMode >= .5 || ENGINE_KEYS.some((key) => owner(key) === p.engine && !native(key) && p[key] !== (key === "pulseWidth2" ? p.pulseWidth : ENGINE_PARAMS[key][2])) || p.mods.some((m) => ENGINE_KEYS.includes(m.target as EngineParam) && owner(m.target as EngineParam) === p.engine && !native(m.target) && m.amount !== 0);
}
/** Unison layers of a Subtractive voice on the engine worklet (hard sync,
 * OSC 2 pulse width, oscillator phases): each layer is a processor of its
 * own, so it plays up to four, like the heavy Plaits and Rings models. */
export const SUBTRACTIVE_WORKLET_UNISON = 4;
/** Most unison layers a voice of this patch plays. */
export const maxUnison = (p: Patch) => p.engine === "subtractive" && needsEngineWorklet(p)
  ? Math.min(SUBTRACTIVE_WORKLET_UNISON, maxElektronUnison(p)) : maxElektronUnison(p);
/** Unison layers a voice plays. */
export const voiceUnison = (p: Patch) => hasElektronVoiceExtras(p) ? Math.min(Math.round(p.unison), maxUnison(p)) : 1;
export const isSampleLoop = (p: Patch) => p.samplePlayback === 3 || p.samplePlayback === 0 && p.sampleLoop;
export function sampleRegion(p: Patch, seconds: number, velocity: number) {
  const trimStart = Math.min(p.sampleStart, p.sampleEnd - .01) * seconds, trimEnd = Math.max(p.sampleEnd, p.sampleStart + .01) * seconds;
  const { sampleSlices: count, sampleSlice: slice } = sampleSliceSelection(p.sampleSlices, p.sampleSlice);
  const start = trimStart + (trimEnd - trimStart) * slice / count, end = trimStart + (trimEnd - trimStart) * (slice + 1) / count;
  const shift = p.sampleVelocityStart >= 0 ? velocity * p.sampleVelocityStart : (1 - velocity) * -p.sampleVelocityStart;
  return { start: Math.min(end - 1e-5, start + (end - start) * shift * .95), end };
}
