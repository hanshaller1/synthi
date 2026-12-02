import type { Patch } from "./model";

type SnareControl = {
  label: string;
  range: readonly [number, number, number];
  unit?: "time" | "st" | "hz" | "phase" | "number";
  options?: readonly string[];
};
const control = (label: string, range: SnareControl["range"], unit?: SnareControl["unit"]): SnareControl =>
  ({ label, range, unit });
const machineNames = [
  "SD BASIC", "SD VINTAGE", "SD FM", "SD NATURAL", "SD CLASSIC", "SD HARD", "SD ACOUSTIC",
  "RS HARD", "RS CLASSIC", "CP VINTAGE",
] as const;
const modulatorWaves = ["Sine", "Triangle", "Sawtooth", "Square"];

// Syntakt OS 1.42, Appendix A. The manual describes the controls and their
// couplings. These ranges are PHASE's calibration in musical/physical units.
export const SNARE_CONTROLS = {
  snareMachine: { ...control("Machine", [0, machineNames.length - 1, 0]), options: machineNames },
  snareTune: control("Tune", [-36, 36, 0], "st"),
  snareSweep: control("Pitch sweep", [0, 1, .34]),
  snarePunch: control("Punch", [0, 1, .34]),
  snareDecay: control("Decay", [.008, 1.5, .28], "time"),
  snareInharmonicity: control("Inharmonicity", [0, 1, .36]),
  snareModFeedback: control("Modulation & feedback", [0, 1, .56]),
  snareModEnvelope: control("Modulation envelope", [0, 1, .46]),
  snareOverdrive: control("Overdrive", [0, 1, 0]),
  snareComplexity: control("Frequency complexity", [0, 1, .45]),
  snareFmTune: control("FM tune", [-36, 36, 14], "st"),
  snareFmDecay: control("FM decay", [.002, .8, .075], "time"),
  snareFmAmount: control("FM amount", [0, 1, .44]),
  snareNoiseDecay: control("Noise decay", [.008, 1.5, .24], "time"),
  snareNoiseLevel: control("Noise level", [0, 1, .63]),
  snareNoiseBalance: control("Noise balance", [0, 1, .63]),
  snareNoiseHighpass: control("Noise highpass", [35, 9800, 620], "hz"),
  snareNoiseLowpass: control("Noise lowpass", [180, 18000, 5400], "hz"),
  snareResonance: control("Noise resonance", [0, 1, .17]),
  snareDetune: control("Oscillator detune", [-24, 36, 8], "st"),
  snareOscBalance: control("Oscillator balance", [0, 1, .42]),
  snareSnap: control("Snap level", [0, 1, .46]),
  snareSweepTime: control("Sweep time", [.001, .24, .017], "time"),
  snareSweepDepth: control("Sweep depth", [0, 48, 14], "st"),
  snareTick: control("Tick level", [0, 1, .42]),
  snareBodyDecay: control("Body decay", [.008, 1.5, .21], "time"),
  snareHold: control("Hold time", [0, .26, .008], "time"),
  snareImpact: control("Impact level", [0, 1, .62]),

  snareBasicFmAmount: control("FM amount offset", [-1, 1, 0]),
  snareBasicFeedback: control("FM feedback offset", [-1, 1, 0]),
  snareModWave: { ...control("Modulator waveform", [0, 3, 0]), options: modulatorWaves },
  snareNoiseColor: control("Noise color", [-1, 1, 0]),
  // Shorter than the body, the steep noise envelope would barely be heard.
  snareBasicNoiseDecay: control("Noise decay", [.008, 1.5, .21], "time"),
  snareDigitalSweepTime: control("Sweep time offset", [-1, 1, 0]),
  snareModeFrequency: control("Resonant mode frequency", [-24, 24, 0], "st"),
  snareModeDensity: control("Mode density", [0, 1, .4]),
  snarePartialDecay: control("Partial decay", [-1, 1, 0]),
  snareNoiseTexture: control("Noise texture", [-1, 1, 0]),
  snareFmNoiseHighpass: control("Noise highpass", [35, 9800, 850], "hz"),
  snareFmNoiseResonance: control("Noise resonance", [0, 1, 0]),
  snareNoiseAttack: control("Noise attack", [0, .16, 0], "time"),
  snareBodySweep: control("Body pitch sweep", [-24, 36, 0], "st"),
  snareMembraneResonance: control("Membrane resonance", [-1, 1, 0]),
  snareOsc1Decay: control("Oscillator 1 decay", [-1, 1, 0]),
  snareOsc2Decay: control("Oscillator 2 decay", [-1, 1, 0]),
  snareSnapDecay: control("Snap decay", [-1, 1, 0]),
  snareMembraneDamping: control("Membrane damping", [-1, 1, 0]),
  snareOscInterval: control("Oscillator interval", [-12, 36, 10], "st"),
  snareNoiseFilter: control("Noise filter", [180, 18000, 7400], "hz"),
  snareTickDuration: control("Tick duration", [.001, .06, .0065], "time"),
  snareSweepCurve: control("Sweep curve", [-1, 1, 0]),
  snareImpactMix: control("Impact PCM / noise mix", [0, 1, .32]),
  snareRattleDensity: control("Snare rattle density", [0, 1, .45]),
  snareBodyResonance: control("Body resonance", [-1, 1, 0]),
  snareRimTune1: control("Oscillator 1 tune", [-36, 36, 0], "st"),
  snareRimTune2: control("Oscillator 2 tune", [-36, 36, 14], "st"),
  snareRimWave1: { ...control("Oscillator 1 waveform", [0, 3, 0]), options: modulatorWaves },
  snareRimWave2: { ...control("Oscillator 2 waveform", [0, 3, 1]), options: modulatorWaves },
  snareRimNoiseDecay: control("Noise decay", [.003, .65, .041], "time"),
  snareRimPhaseStart: control("Phase start", [0, 1, 0], "phase"),
  snareRimPhaseOffset: control("Phase offset", [0, 1, 0], "phase"),
  snareClapSpacing: control("Spacing / crunch", [0, 127, 44], "number"),
  snareClapBalance: control("Noise / FM body balance", [0, 127, 22], "number"),
  snareClapBody: control("Body character", [0, 1, .3]),
  snareClapBodyEnv: control("Body envelope", [.004, 1.5, .08], "time"),
  snareClapHits: { ...control("Clap hit count", [0, 5, 2]), options: ["2", "3", "4", "5", "6", "7"] },
  snareClapHitSpacing: control("Hit spacing offset", [-1, 1, 0]),
  snareClapJitter: control("Timing jitter", [0, 1, 0]),
  snareClapBodyPitch: control("Body pitch", [-24, 24, 0], "st"),
  snareClapStereo: control("Stereo scatter", [0, 1, 0]),
  // Gate holds body and noise at half level while the note is held (as LKTRN Tonal).
  snareEnvelopeMode: { ...control("Envelope mode", [0, 1, 1]), options: ["Gate", "One shot"] },
} satisfies Record<string, SnareControl>;

export type SnareParam = keyof typeof SNARE_CONTROLS;
type MachineControl = Exclude<SnareParam, "snareMachine">;
const machine = (index: number, original: readonly MachineControl[], advanced: readonly MachineControl[]) =>
  ({ name: machineNames[index], original: index === 8 ? original : ["snareTune", ...original] as readonly MachineControl[],
    advanced: [...advanced, "snareEnvelopeMode"] as readonly MachineControl[] });

// Machine indices and control IDs are part of patch, project and MIDI data.
export const SNARE_MACHINES = [
  // TUNE, SWEP, PNCH, DEC, INHM, MDFB, MENV, OVER
  machine(0, ["snareSweep", "snarePunch", "snareDecay", "snareInharmonicity", "snareModFeedback", "snareModEnvelope", "snareOverdrive"],
    ["snareBasicFmAmount", "snareBasicFeedback", "snareModWave", "snareNoiseColor", "snareBasicNoiseDecay", "snareDigitalSweepTime"]),
  // TUNE, SWEP, PNCH, DEC, INHM, FCMP, MENV, OVER
  machine(1, ["snareSweep", "snarePunch", "snareDecay", "snareInharmonicity", "snareComplexity", "snareModEnvelope", "snareOverdrive"],
    ["snareModeFrequency", "snareModeDensity", "snarePartialDecay", "snareNoiseTexture", "snareDigitalSweepTime"]),
  // TUNE, FM T, FM D, DEC, FM A, NDEC, NLEV, OVER
  machine(2, ["snareFmTune", "snareFmDecay", "snareDecay", "snareFmAmount", "snareNoiseDecay", "snareNoiseLevel", "snareOverdrive"],
    ["snareModWave", "snareNoiseColor", "snareFmNoiseHighpass", "snareFmNoiseResonance", "snareNoiseAttack"]),
  // TUNE, NDEC, BAL, DEC, HPF, LPF, RESO, OVER
  machine(3, ["snareNoiseDecay", "snareNoiseBalance", "snareDecay", "snareNoiseHighpass", "snareNoiseLowpass", "snareResonance", "snareOverdrive"],
    ["snareBodySweep", "snareMembraneResonance", "snareNoiseTexture", "snareNoiseAttack"]),
  // TUNE, DET, BAL, DEC, SNAP, NDEC, NLEV, OVER
  machine(4, ["snareDetune", "snareOscBalance", "snareDecay", "snareSnap", "snareNoiseDecay", "snareNoiseLevel", "snareOverdrive"],
    ["snareOsc1Decay", "snareOsc2Decay", "snareSnapDecay", "snareNoiseColor", "snareMembraneDamping"]),
  // TUNE, STIM, SDEP, DEC, TICK, NDEC, NLEV, OVER
  machine(5, ["snareSweepTime", "snareSweepDepth", "snareDecay", "snareTick", "snareNoiseDecay", "snareNoiseLevel", "snareOverdrive"],
    ["snareOscInterval", "snareNoiseFilter", "snareTickDuration", "snareSweepCurve"]),
  // TUNE, NDEC, NLEV, BDEC, HOLD, IMP, SDEP, OVER
  machine(6, ["snareNoiseDecay", "snareNoiseLevel", "snareBodyDecay", "snareHold", "snareImpact", "snareSweepDepth", "snareOverdrive"],
    ["snareImpactMix", "snareRattleDensity", "snareNoiseAttack", "snareBodyResonance"]),
  // TUNE, STIM, SDEP, DEC, TICK, NLEV, OVER
  machine(7, ["snareSweepTime", "snareSweepDepth", "snareDecay", "snareTick", "snareNoiseLevel", "snareOverdrive"],
    ["snareRimNoiseDecay", "snareNoiseColor", "snareTickDuration", "snareRimPhaseStart"]),
  // TUN1, TUN2, BAL, DEC, TICK, NLEV, OVER
  machine(8, ["snareRimTune1", "snareRimTune2", "snareOscBalance", "snareDecay", "snareTick", "snareNoiseLevel", "snareOverdrive"],
    ["snareRimWave1", "snareRimWave2", "snareOsc1Decay", "snareOsc2Decay", "snareRimNoiseDecay", "snareRimPhaseOffset"]),
  // TUNE, SPCR, PNCH, DEC, BAL, BODY, BENV, OVER
  machine(9, ["snareClapSpacing", "snarePunch", "snareDecay", "snareClapBalance", "snareClapBody", "snareClapBodyEnv", "snareOverdrive"],
    ["snareClapHits", "snareClapHitSpacing", "snareClapJitter", "snareNoiseColor", "snareClapBodyPitch", "snareClapStereo"]),
] as const;

const keys = Object.keys(SNARE_CONTROLS) as SnareParam[];
export const isSnareParameter = (id: string): id is SnareParam => Object.hasOwn(SNARE_CONTROLS, id);
export const SNARE_PARAMS = Object.fromEntries(keys.map((key) => [key, SNARE_CONTROLS[key].range])) as Record<SnareParam, SnareControl["range"]>;
export const SNARE_DISCRETE = keys.filter((key) => SNARE_CONTROLS[key].options);
export const SNARE_TARGETS = Object.fromEntries(keys.map((key) => {
  const { label, options } = SNARE_CONTROLS[key];
  const machines = key === "snareMachine" ? [] : SNARE_MACHINES.filter(({ original, advanced }) =>
    original.includes(key) || advanced.includes(key));
  return [key, { label: (machines.length === 1 ? machines[0].name : "Snare") + " · " + label,
    group: "LKTRN Snare", trigger: options !== undefined || key === "snareRimPhaseStart" || key === "snareRimPhaseOffset" }];
})) as Record<SnareParam, { label: string; group: string; trigger: boolean }>;

export const snareTail = .012;
export const snareImpactDuration = .038;
export const snareDecayFactor = (offset: number) => 2 ** (1.5 * offset);
export const snareSnapDuration = .023;
export const snareClapMaxGap = .046;

/** Envelope mode Gate: the voice follows the note instead of the decay. */
export const snareGate = (p: Patch) => p.snareEnvelopeMode < .5;
/** Upper bound for scheduling. The worklet can finish sooner in live audio. */
export function snareDuration(p: Patch, live = false) {
  const upper = (key: SnareParam) => live || p.mods.some((route) => route.target === key && route.amount !== 0)
    ? SNARE_PARAMS[key][1] : p[key];
  const body = upper("snareDecay");
  const noise = upper("snareNoiseDecay");
  switch (p.snareMachine) {
    case 0: return Math.max(body, upper("snareBasicNoiseDecay")) + snareTail;
    case 1: return Math.max(body, body * .8 * snareDecayFactor(upper("snarePartialDecay"))) + snareTail;
    case 4: return Math.max(noise, body * snareDecayFactor(Math.max(upper("snareOsc1Decay"), upper("snareOsc2Decay"))),
      snareSnapDuration * snareDecayFactor(upper("snareSnapDecay"))) + snareTail;
    case 5: return Math.max(body, noise, upper("snareTickDuration")) + snareTail;
    case 6: return Math.max(upper("snareHold") + upper("snareBodyDecay"), noise, snareImpactDuration) + snareTail;
    case 7: return Math.max(body, upper("snareRimNoiseDecay"), upper("snareTickDuration")) + snareTail;
    case 8: return Math.max(upper("snareRimNoiseDecay"), .011,
      body * snareDecayFactor(Math.max(upper("snareOsc1Decay"), upper("snareOsc2Decay")))) + snareTail;
    case 9: return Math.max(upper("snareClapBodyEnv"), body) + (p.snareClapHits + 1) * snareClapMaxGap + snareTail;
    default: return Math.max(body, noise) + snareTail;
  }
}

export function randomizeSnarePatch(patch: Patch): Partial<Patch> {
  const { original, advanced } = SNARE_MACHINES[patch.snareMachine];
  const result: Partial<Patch> = {};
  for (const key of [...original, ...advanced]) {
    if (key === "snareEnvelopeMode") continue;
    const { range: [min, max, initial], options, unit } = SNARE_CONTROLS[key];
    const isOriginal = original.includes(key);
    if (options) result[key] = Math.random() < .18 ? Math.floor(Math.random() * options.length) : initial;
    else if (key === "snareTune") result[key] = Math.min(max, Math.max(min, patch[key] + Math.round(8 * Math.random() - 4)));
    else if (min > 0 && (unit === "time" || unit === "hz"))
      result[key] = Math.min(max, Math.max(min, initial * 2 ** ((Math.random() * 2 - 1) * (isOriginal ? 1.1 : .6))));
    else result[key] = initial + (min + Math.random() * (max - min) - initial) * (isOriginal ? .58 : .3);
  }
  return result;
}

export const SNARE_VOICE_DEFAULTS = {
  cutoff: 18000, resonance: .707, drive: 0, noise: 0,
  attack: .001, decay: .45, sustain: 1, release: .08,
} satisfies Partial<Patch>;
