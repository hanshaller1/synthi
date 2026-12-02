import type { Patch } from "./model";

type KickUnit = "time" | "st" | "phase" | "ratio" | "percent";
type KickControl = {
  label: string;
  range: readonly [number, number, number];
  unit?: KickUnit;
  options?: readonly string[];
  trigger?: boolean;
};
const control = (
  label: string, range: KickControl["range"],
  settings: Omit<KickControl, "label" | "range"> = {},
): KickControl => ({ label, range, ...settings });

const machineNames = [
  "BD MODERN", "BD HARD", "BD CLASSIC", "BD FM",
  "BD PLASTIC", "BD SILKY", "BD SHARP", "BD ACOUSTIC",
] as const;
const waves = ["Sine", "Asymmetric sine", "Triangle", "Sinetooth", "Sawtooth", "Square"];
const phaseWaves = [...waves.map((wave) => wave + " · Reset"), ...waves.map((wave) => wave + " · Free")];

export const KICK_CONTROLS = {
  kickMachine: control("Machine", [0, 7, 0], { options: machineNames }),
  kickTune: control("Tune", [-36, 36, 0], { unit: "st" }),
  kickDecay: control("Decay", [.025, 2.4, .38], { unit: "time", trigger: true }),
  kickOverdrive: control("Overdrive", [0, 1, .12]),
  kickSweep: control("Pitch sweep", [0, 1, .52]),
  kickPunch: control("Punch", [0, 1, .38]),
  kickSquareMod: control("Square modulation", [0, 1, .10]),
  kickTriangleMod: control("Triangle modulation", [0, 1, .16]),
  kickModEnv: control("Modulation envelope", [0, 1, .42]),
  kickSweepTime: control("Sweep time", [.002, .32, .032], { unit: "time" }),
  kickSweepDepth: control("Sweep depth", [0, 72, 32], { unit: "st" }),
  kickSnap: control("Snap level", [0, 1, .48]),
  kickBasicWave: control("Waveform", [0, 2, 0], { options: waves.slice(0, 3) }),
  kickHold: control("Hold time", [0, .28, .009], { unit: "time", trigger: true }),
  kickTick: control("Tick level", [0, 1, .20]),
  kickTransient: control("Transient", [-1, 1, .18]),
  kickFmDecay: control("FM decay", [.002, 1.2, .085], { unit: "time" }),
  kickFmTune: control("FM tune", [-36, 36, 7], { unit: "st" }),
  kickFmSweepTime: control("FM sweep time", [.002, .32, .035], { unit: "time" }),
  kickFmAmount: control("FM amount", [0, 1, .28]),
  kickPlasticType: control("Modulation type", [0, 1, 0], { options: ["FM", "FM + Ring"] }),
  kickPlasticMod: control("Modulation depth", [0, 1, .38]),
  kickDust: control("Dust level", [0, 1, .16]),
  kickClick: control("Click level", [0, 1, .20]),
  kickPhaseWave: control("Waveform", [0, 11, 0], { options: phaseWaves }),
  kickImpact: control("Impact level", [0, 1, .44]),

  kickModernSweepTime: control("Sweep time", [-1, 1, 0]),
  kickModernSweepDepth: control("Sweep depth", [-48, 48, 0], { unit: "st" }),
  kickModernFeedback: control("Mod feedback", [0, .95, 0]),
  kickModAttack: control("Mod env attack", [0, .12, 0], { unit: "time" }),
  kickModDecay: control("Mod env decay", [-1, 1, 0]),
  kickModDepth: control("Mod env depth", [-1, 1, 0]),
  kickPhaseReset: control("Phase reset", [0, 1, 1], { options: ["Free", "Reset"] }),
  kickHardSweepDepth: control("Sweep depth", [-48, 48, 0], { unit: "st" }),
  kickSnapDecay: control("Snap decay", [-1, 1, 0]),
  kickTransientPitch: control("Transient pitch", [-24, 24, 0], { unit: "st" }),
  kickOscPhase: control("Oscillator phase", [0, 1, 0], { unit: "phase", trigger: true }),
  kickSweepCurve: control("Sweep curve", [-1, 1, 0]),
  kickTransientDecay: control("Transient decay", [-1, 1, 0]),
  kickTransientTone: control("Transient tone", [-1, 1, 0]),
  kickOscSaturation: control("Oscillator saturation", [0, 1, 0]),
  kickFmWave: control("Modulator waveform", [0, 3, 0], { options: ["Sine", "Triangle", "Sawtooth", "Square"] }),
  kickFmSweepDepth: control("FM sweep depth", [-36, 48, 0], { unit: "st" }),
  kickFmFeedback: control("FM feedback", [0, .95, 0]),
  kickFmPhase: control("Phase offset", [0, 1, 0], { unit: "phase", trigger: true }),
  kickPlasticRingMix: control("FM / ring mix", [-1, 1, 0]),
  kickModRatio: control("Modulator ratio", [.25, 8, 1.5], { unit: "ratio" }),
  kickTickDuration: control("Tick duration", [-1, 1, 0]),
  kickDustColor: control("Dust color", [-1, 1, 0]),
  kickDustDecay: control("Dust decay", [-1, 1, 0]),
  kickClickDuration: control("Click duration", [-1, 1, 0]),
  kickSaturationCharacter: control("Saturation character", [-1, 1, 0]),
  kickWaveSkew: control("Waveform skew", [-.75, .75, 0]),
  kickPhaseStart: control("Phase start", [0, 1, 0], { unit: "phase", trigger: true }),
  kickTickDecay: control("Tick decay", [-1, 1, 0]),
  kickImpactMix: control("Impact PCM / noise mix", [0, 1, .3]),
  kickImpactDuration: control("Impact duration", [-1, 1, 0]),
  kickBodyResonance: control("Body resonance", [-1, 1, 0]),
  // Gate holds the body at half level while the note is held (as LKTRN Tonal).
  kickEnvelopeMode: control("Envelope mode", [0, 1, 1], { options: ["Gate", "One shot"] }),
} satisfies Record<string, KickControl>;

export type KickParam = keyof typeof KICK_CONTROLS;
export const isKickParameter = (id: string): id is KickParam => Object.hasOwn(KICK_CONTROLS, id);
type MachineControl = Exclude<KickParam, "kickMachine">;
type KickMachine = { name: string; original: readonly MachineControl[]; advanced: readonly MachineControl[] };
const machine = (index: number, original: readonly MachineControl[], advanced: readonly MachineControl[]): KickMachine =>
  ({ name: machineNames[index], original: ["kickTune", ...original, "kickOverdrive"], advanced: [...advanced, "kickEnvelopeMode"] });

// Keep these IDs and their order stable for presets, locks and MIDI mappings.
export const KICK_MACHINES = [
  machine(0, ["kickSweep", "kickPunch", "kickDecay", "kickSquareMod", "kickTriangleMod", "kickModEnv"],
    ["kickModernSweepTime", "kickModernSweepDepth", "kickModernFeedback", "kickModAttack", "kickModDecay", "kickModDepth", "kickPhaseReset"]),
  machine(1, ["kickSweepTime", "kickSnap", "kickDecay", "kickBasicWave", "kickHold", "kickTick"],
    ["kickHardSweepDepth", "kickSnapDecay", "kickTransientPitch", "kickOscPhase"]),
  machine(2, ["kickSweepTime", "kickSweepDepth", "kickDecay", "kickBasicWave", "kickHold", "kickTransient"],
    ["kickSweepCurve", "kickTransientDecay", "kickTransientTone", "kickOscSaturation"]),
  machine(3, ["kickSweepTime", "kickFmDecay", "kickDecay", "kickFmTune", "kickFmSweepTime", "kickFmAmount"],
    ["kickFmWave", "kickFmSweepDepth", "kickFmFeedback", "kickFmPhase"]),
  machine(4, ["kickSweepTime", "kickSweepDepth", "kickDecay", "kickPlasticType", "kickPlasticMod", "kickTick"],
    ["kickPlasticRingMix", "kickModRatio", "kickSweepCurve", "kickTickDuration"]),
  machine(5, ["kickSweepTime", "kickSweepDepth", "kickDecay", "kickDust", "kickHold", "kickClick"],
    ["kickDustColor", "kickDustDecay", "kickClickDuration", "kickSaturationCharacter"]),
  machine(6, ["kickSweepTime", "kickSweepDepth", "kickDecay", "kickPhaseWave", "kickHold", "kickTick"],
    ["kickWaveSkew", "kickPhaseStart", "kickTickDecay", "kickSweepCurve"]),
  machine(7, ["kickSweepTime", "kickSweepDepth", "kickDecay", "kickHold", "kickImpact", "kickPhaseWave"],
    ["kickImpactMix", "kickImpactDuration", "kickBodyResonance", "kickSweepCurve"]),
] as const;

const keys = Object.keys(KICK_CONTROLS) as KickParam[];
export const KICK_PARAMS = Object.fromEntries(keys.map((key) => [key, KICK_CONTROLS[key].range])) as Record<KickParam, KickControl["range"]>;
export const KICK_DISCRETE = keys.filter((key) => KICK_CONTROLS[key].options);
export const KICK_TARGETS = Object.fromEntries(keys.map((key) => {
  const { label, trigger, options } = KICK_CONTROLS[key];
  const unique = KICK_MACHINES.filter(({ original, advanced }) =>
    key !== "kickMachine" && (original.includes(key) || advanced.includes(key)));
  const wave = key === "kickBasicWave" ? "Waveform (Hard / Classic)" : key === "kickPhaseWave" ? "Waveform (Sharp / Acoustic)" : label;
  return [key, { label: unique.length === 1 ? unique[0].name + " · " + label : "Kicks · " + wave,
    group: "LKTRN Kicks", trigger: trigger === true || options !== undefined }];
})) as Record<KickParam, { label: string; group: string; trigger: boolean }>;

/** Envelope mode Gate: the voice follows the note instead of the decay. */
export const kickGate = (patch: Patch) => patch.kickEnvelopeMode < .5;
/** Length of the one-shot envelope (hold + decay). */
export function kickDuration(patch: Patch) {
  const machine = KICK_MACHINES[patch.kickMachine];
  return patch.kickDecay + (machine.original.includes("kickHold") ? patch.kickHold : 0);
}

export function randomizeKickPatch(p: Patch): Partial<Patch> {
  const { original, advanced } = KICK_MACHINES[p.kickMachine];
  const result: Partial<Patch> = {};
  for (const key of original) {
    const { range: [min, max, initial], options } = KICK_CONTROLS[key];
    if (options) result[key] = Math.floor(Math.random() * options.length);
    else if (key === "kickTune") result[key] = Math.round(p[key] + (Math.random() * 8 - 4));
    else if (KICK_CONTROLS[key].unit === "time") result[key] = Math.max(min, Math.min(max, initial * 2 ** (Math.random() * 3 - 1.5)));
    else result[key] = initial + (min + Math.random() * (max - min) - initial) * .55;
    result[key] = Math.min(max, Math.max(min, result[key]!));
  }
  for (const key of advanced) {
    if (key === "kickEnvelopeMode") continue;
    const { range: [min, max, initial], options } = KICK_CONTROLS[key];
    if (options) result[key] = Math.random() < .18 ? Math.floor(Math.random() * options.length) : initial;
    else result[key] = initial + (min + Math.random() * (max - min) - initial) * .28;
  }
  return result;
}

export const KICK_VOICE_DEFAULTS = {
  cutoff: 18000, resonance: .707, drive: 0, noise: 0,
  attack: .002, sustain: 1, release: .08, decay: .45,
} satisfies Partial<Patch>;
