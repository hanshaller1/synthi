import type { Patch } from "./model";

type HatControl = {
  label: string;
  range: readonly [number, number, number];
  unit?: "time" | "st" | "hz" | "ratio";
  options?: readonly string[];
};
const control = (label: string, range: HatControl["range"] = [0, 1, .5], unit?: HatControl["unit"]): HatControl =>
  ({ label, range, unit });
const choice = (label: string, options: readonly string[], initial = 0): HatControl =>
  ({ label, options, range: [0, options.length - 1, initial] });
const signed = (label: string) => control(label, [-1, 1, 0]);
const tune = (label: string, value = 0) => control(label, [-36, 36, value], "st");
const time = (label: string, value: number, max = 1.5) => control(label, [.001, max, value], "time");
const freq = (label: string, value: number) => control(label, [80, 9800, value], "hz");
const names = ["CH CLASSIC", "CH METALLIC", "OH CLASSIC", "OH METALLIC", "HH BASIC", "HH LAB",
  "CY ALLOY", "CY CLASSIC", "CY METALLIC", "CY RIDE", "CB CLASSIC", "CB METALLIC", "PC CARBON"] as const;
const waves = ["Sine", "Triangle", "Sawtooth", "Square"];
const phase = ["Free", "Reset"];

// Syntakt OS 1.42, Appendix A. Continuous ranges and internal curves use
// PHASE calibration where the manual gives only the control's function.
export const HAT_CONTROLS = {
  hatMachine: choice("Machine", names),
  hatTune: tune("Tune"),
  hatDecay: control("Decay", [0, 1, .48]),
  hatNoiseColor: signed("Noise color"),
  hatOverdrive: control("Overdrive", [0, 1, 0]),
  hatTone: signed("Tone"),
  hatTransientDecay: time("Transient decay", .032, .8),
  hatReset: choice("Oscillator reset", phase, 1),
  hatOsc1: freq("Oscillator 1", 317),
  hatOsc2: freq("Oscillator 2", 421),
  hatOsc3: freq("Oscillator 3", 558),
  hatOsc4: freq("Oscillator 4", 733),
  hatOsc5: freq("Oscillator 5", 935),
  hatOsc6: freq("Oscillator 6", 1257),
  hatShimmer: tune("Shimmer", 14),
  hatPunch: control("Punch", [0, 1, .31]),
  hatRadio: tune("Radio", 4),
  hatMod: control("Modulation", [0, 1, .48]),
  hatModEnvelope: control("Modulation envelope", [0, 1, .43]),
  hatRideType: choice("Cymbal type", ["A", "B", "C", "D"]),
  hatHitDecay: time("Hit decay", .115, .9),
  hatHit: control("Hit level", [0, 1, .54]),
  hatTimbre: control("Timbre level", [0, 1, .56]),
  hatWash: control("Wash level", [0, 1, .65]),
  hatDetune: tune("Oscillator detune", 8),
  hatSweep: control("Pitch sweep", [0, 1, .34]),
  hatInharmonicity: control("Inharmonicity", [0, 1, .36]),

  hatSpread: signed("Oscillator spread"),
  hatMix: signed("Metal / noise mix"),
  hatTransientDuration: time("Transient duration", .008, .08),
  hatPhaseRandom: control("Phase randomization", [0, 1, 0]),
  hatRingDepth: signed("Ring modulation depth"),
  hatNoiseMix: signed("Noise mix"),
  hatTailDamping: signed("Tail damping"),
  hatRatios: signed("Oscillator ratios"),
  hatBeating: control("Beating rate", [0, 28, 0], "hz"),
  hatHighDamping: signed("High-frequency damping"),
  hatOscNoiseMix: signed("Oscillator / noise mix"),
  hatTransientBrightness: signed("Transient brightness"),
  hatDistribution: signed("Oscillator distribution"),
  hatLevel1: control("Oscillator 1 level", [0, 1, .64]),
  hatLevel2: control("Oscillator 2 level", [0, 1, .64]),
  hatLevel3: control("Oscillator 3 level", [0, 1, .64]),
  hatLevel4: control("Oscillator 4 level", [0, 1, .64]),
  hatLevel5: control("Oscillator 5 level", [0, 1, .64]),
  hatLevel6: control("Oscillator 6 level", [0, 1, .64]),
  hatPairBalance: signed("Pair balance"),
  hatLabTransient: time("Transient decay", .012, .2),
  hatLabReset: choice("Phase reset", phase, 1),
  hatNoiseLayer: control("Noise layer", [0, 1, 0]),
  hatOpAWave: choice("Operator A waveform", waves),
  hatOpBWave: choice("Operator B waveform", waves),
  hatOpADecay: signed("Operator A decay"),
  hatOpBDecay: signed("Operator B decay"),
  hatSpectralTilt: signed("Spectral tilt"),
  hatPartialDetune: tune("Partial detune"),
  hatPartialDamping: signed("Partial damping"),
  hatStrikeHardness: signed("Strike hardness"),
  hatMetalNoiseBalance: signed("Metal / noise balance"),
  hatPartialDecay: signed("Partial decay"),
  hatBellBody: signed("Bell / body balance"),
  hatWashMotion: control("Wash motion", [0, 1, 0]),
  hatTypeFineTune: tune("Type fine tune"),
  hatBellWave1: choice("Oscillator 1 waveform", waves, 3),
  hatBellWave2: choice("Oscillator 2 waveform", waves, 3),
  hatBellLevel1: control("Oscillator 1 level", [0, 1, .66]),
  hatBellLevel2: control("Oscillator 2 level", [0, 1, .52]),
  hatBellReset: choice("Phase reset", phase, 1),
  hatBellDecay1: signed("Oscillator 1 decay"),
  hatBellDecay2: signed("Oscillator 2 decay"),
  hatPartialTilt: signed("Partial tilt"),
  hatExcitationTick: control("Excitation tick", [0, 1, 0]),
  hatExcitationHardness: signed("Excitation hardness"),
  hatModulatorRatio: control("Modulator ratio", [.25, 4, 1], "ratio"),
  hatResonance: control("Resonance", [0, 1, 0]),
  hatSweepCurve: signed("Pitch sweep curve"),
  // Gate holds the decay at half level while the note is held (as LKTRN Tonal).
  hatEnvelopeMode: choice("Envelope mode", ["Gate", "One shot"], 1),
} satisfies Record<string, HatControl>;

export type HatParam = keyof typeof HAT_CONTROLS;
type MachineControl = Exclude<HatParam, "hatMachine">;
const machine = (index: number, original: readonly MachineControl[], advanced: readonly MachineControl[],
  floor: number, ceiling: number) => ({
  name: names[index], original: [...original, "hatOverdrive"] as readonly MachineControl[],
  advanced: [...advanced, "hatEnvelopeMode"] as readonly MachineControl[], floor, ceiling,
});
export const HAT_MACHINES = [
  machine(0, ["hatTune", "hatDecay", "hatNoiseColor"], ["hatSpread", "hatMix", "hatTransientDuration", "hatPhaseRandom"], .025, .48),
  machine(1, ["hatTune", "hatDecay"], ["hatInharmonicity", "hatRingDepth", "hatReset", "hatNoiseMix"], .019, .40),
  machine(2, ["hatTune", "hatDecay", "hatNoiseColor"], ["hatSpread", "hatMix", "hatTailDamping", "hatPhaseRandom"], .11, 3.2),
  machine(3, ["hatTune", "hatDecay"], ["hatRatios", "hatRingDepth", "hatBeating", "hatHighDamping"], .10, 3.1),
  machine(4, ["hatTune", "hatTone", "hatTransientDecay", "hatDecay", "hatReset"],
    ["hatSpread", "hatOscNoiseMix", "hatTransientBrightness", "hatDistribution"], .038, 1.7),
  machine(5, ["hatOsc1", "hatOsc2", "hatOsc3", "hatOsc4", "hatOsc5", "hatOsc6", "hatDecay"],
    ["hatLevel1", "hatLevel2", "hatLevel3", "hatLevel4", "hatLevel5", "hatLevel6", "hatPairBalance", "hatLabTransient", "hatLabReset", "hatNoiseLayer"], .045, 2.8),
  machine(6, ["hatTune", "hatShimmer", "hatPunch", "hatDecay", "hatRadio", "hatMod", "hatModEnvelope"],
    ["hatOpAWave", "hatOpBWave", "hatOpADecay", "hatOpBDecay", "hatSpectralTilt", "hatPartialDetune"], .14, 4.1),
  machine(7, ["hatTune", "hatTone", "hatDecay", "hatNoiseColor"],
    ["hatRatios", "hatPartialDamping", "hatStrikeHardness", "hatMetalNoiseBalance"], .14, 4.6),
  machine(8, ["hatTune", "hatTone", "hatTransientDecay", "hatDecay"],
    ["hatRingDepth", "hatRatios", "hatNoiseMix", "hatPartialDecay"], .105, 3.8),
  machine(9, ["hatTune", "hatRideType", "hatHitDecay", "hatDecay", "hatHit", "hatTimbre", "hatWash"],
    ["hatStrikeHardness", "hatBellBody", "hatPartialDamping", "hatWashMotion", "hatTypeFineTune"], .24, 5.2),
  machine(10, ["hatTune", "hatDecay", "hatDetune"], ["hatBellWave1", "hatBellWave2", "hatBellLevel1", "hatBellLevel2", "hatBellReset", "hatBellDecay1", "hatBellDecay2"], .045, 1.35),
  machine(11, ["hatTune", "hatDecay", "hatDetune"], ["hatRingDepth", "hatPartialTilt", "hatBellDecay1", "hatBellDecay2", "hatExcitationTick"], .038, 1.5),
  machine(12, ["hatTune", "hatSweep", "hatPunch", "hatDecay", "hatInharmonicity", "hatMod", "hatModEnvelope"],
    ["hatExcitationHardness", "hatPartialDamping", "hatModulatorRatio", "hatResonance", "hatSweepCurve"], .024, 1.8),
] as const;

const keys = Object.keys(HAT_CONTROLS) as HatParam[];
export const isHatParameter = (id: string): id is HatParam => Object.hasOwn(HAT_CONTROLS, id);
export const HAT_PARAMS = Object.fromEntries(keys.map((key) => [key, HAT_CONTROLS[key].range])) as Record<HatParam, HatControl["range"]>;
export const HAT_DISCRETE = keys.filter((key) => HAT_CONTROLS[key].options);
export const HAT_TARGETS = Object.fromEntries(keys.map((key) => {
  const { label, options } = HAT_CONTROLS[key];
  const machines = key === "hatMachine" ? [] : HAT_MACHINES.filter(({ original, advanced }) =>
    original.includes(key) || advanced.includes(key));
  return [key, { label: (machines.length === 1 ? machines[0].name : "Hats") + " · " + label,
    group: "LKTRN Hats", trigger: options !== undefined || key === "hatPhaseRandom" }];
})) as Record<HatParam, { label: string; group: string; trigger: boolean }>;

export const hatDecaySeconds = (floor: number, ceiling: number, value: number) => floor * (ceiling / floor) ** value;
export const hatDecayScale = (offset: number) => 2 ** offset;
export const hatTail = .012;
/** Envelope mode Gate: the voice follows the note instead of the decay. */
export const hatGate = (p: Patch) => p.hatEnvelopeMode < .5;
export function hatDuration(p: Patch, live = false) {
  const { floor, ceiling } = HAT_MACHINES[p.hatMachine];
  const upper = (key: HatParam) => live || p.mods.some((route) => route.target === key && route.amount)
    ? HAT_PARAMS[key][1] : p[key];
  let length = hatDecaySeconds(floor, ceiling, upper("hatDecay"));
  switch (p.hatMachine) {
    case 0: length = Math.max(length, upper("hatTransientDuration")); break;
    case 4: length = Math.max(length, upper("hatTransientDecay")); break;
    case 5: length = Math.max(length, upper("hatLabTransient")); break;
    case 6: length *= Math.max(1, hatDecayScale(Math.max(upper("hatOpADecay"), upper("hatOpBDecay")))); break;
    case 8: length = Math.max(length, upper("hatTransientDecay"), length * hatDecayScale(upper("hatPartialDecay"))); break;
    case 9: length = Math.max(length, upper("hatHitDecay")); break;
    case 10:
    case 11: length *= Math.max(1, hatDecayScale(Math.max(upper("hatBellDecay1"), upper("hatBellDecay2")))); break;
  }
  return length + hatTail;
}

export function randomizeHatPatch(p: Patch): Partial<Patch> {
  const { original, advanced } = HAT_MACHINES[p.hatMachine];
  const result: Partial<Patch> = {};
  for (const key of [...original, ...advanced]) {
    if (key === "hatEnvelopeMode") continue;
    const { range: [min, max, initial], options, unit } = HAT_CONTROLS[key];
    const spread = original.includes(key) ? .55 : .25;
    if (options) result[key] = Math.random() < spread / 2 ? Math.floor(Math.random() * options.length) : initial;
    else if (min > 0 && (unit === "time" || unit === "hz"))
      result[key] = Math.max(min, Math.min(max, initial * 2 ** ((Math.random() * 2 - 1) * spread * 2.7)));
    else result[key] = initial + (min + Math.random() * (max - min) - initial) * spread;
  }
  return result;
}
