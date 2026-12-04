import { choice, ctl, hz, pct, phase, signed, time } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";
import { TECH_SAMPLES } from "./tech-kick-samples";
import type { Patch } from "./model";

/* Tech Kick: four layers (kick oscillator, struck material, one-shot sample,
   noise) that start on the same audio frame and share one drive chain:
   pre-filter → drive → resonant focus EQ → second clip → post-filter, next
   to a clean, phase-stable bass path of the kick layer (Sub protect). */

export const TECH_LAYERS = ["Kick", "Material", "Sample", "Noise"] as const;
export type TechLayer = (typeof TECH_LAYERS)[number];
/** Choice index of the imported sample in the sample menu. */
export const TECH_IMPORTED_INDEX = TECH_SAMPLES.length;
const sampleChoices = [...TECH_SAMPLES.map(({ name }) => name), "Imported sample"];
const mute = (label: string) => choice(label, ["Active", "Muted"]);

/** Modal tables: base frequency, mode ratios, relative gains, T60 per mode
 * (seconds to −60 dB at size and damping 0) and the noise share of the strike. */
export const TECH_MATERIALS = [
  { name: "Holzblock", base: 540, ratios: [1, 2.42, 3.96, 5.84], gains: [1, .5, .26, .12], t60: [.11, .045, .024, .014], noise: .1 },
  { name: "Hohlplastik", base: 360, ratios: [1, 1.62, 2.91, 4.73, 7.1], gains: [1, .34, .3, .16, .1], t60: [.2, .09, .05, .03, .02], noise: .25 },
  { name: "Dunkles Metall", base: 215, ratios: [1, 1.47, 2.09, 2.83, 3.71, 5.24], gains: [1, .78, .6, .5, .36, .26], t60: [.95, .7, .5, .34, .22, .14], noise: .15 },
  { name: "Dünnes Blech", base: 980, ratios: [1, 1.034, 1.59, 1.655, 2.37, 2.49], gains: [.72, .7, .8, .72, .55, .5], t60: [.34, .32, .24, .22, .15, .14], noise: .8 },
] as const;
/** Size moves all modes together (octaves per unit) and lengthens them a
 * little; damping shortens them, the upper modes more than the lower ones. */
export const TECH_MATERIAL_SCALING = { sizePitch: -1.5, sizeDecay: .5, damping: -1.6, dampingTilt: -.25, hardnessTilt: 1.2 } as const;
export function techMaterialModes(material: number, size: number, damping: number, hardness: number) {
  const table = TECH_MATERIALS[Math.max(0, Math.min(TECH_MATERIALS.length - 1, Math.round(material)))];
  const s = TECH_MATERIAL_SCALING;
  return table.ratios.map((ratio, k) => ({
    hz: table.base * ratio * 2 ** (s.sizePitch * size),
    t60: table.t60[k] * 2 ** (s.damping * damping + s.dampingTilt * Math.max(0, damping) * k + s.sizeDecay * size),
    gain: table.gains[k] * ratio ** (s.hardnessTilt * (hardness - .5)),
  }));
}

export const TK_CONTROLS = {
  // Mixer
  tkKickLevel: pct("Kick level", .9), tkMatLevel: pct("Material level", 0),
  tkSampleLevel: pct("Sample level", 0), tkNoiseLevel: pct("Noise level", .45),
  tkKickMute: mute("Kick mute"), tkMatMute: mute("Material mute"),
  tkSampleMute: mute("Sample mute"), tkNoiseMute: mute("Noise mute"),
  tkSolo: choice("Layer solo", ["Off", ...TECH_LAYERS]),
  // Kick layer: bass, punch and tonal tail
  tkPitchMode: choice("Kick pitch mode", ["Keytrack", "Fixed Hz"], 1),
  tkFreq: ctl("Kick base frequency", [30, 120, 52], "hz"),
  tkTune: ctl("Kick tune", [-24, 24, 0], "st"),
  tkWave: choice("Kick waveform", ["Sine", "Asymmetric sine", "Triangle"]),
  tkPhase: phase("Kick start phase"),
  tkPunchDepth: ctl("Punch pitch depth", [0, 72, 40], "st"),
  tkPunchTime: time("Punch pitch decay", .01, .08, .001),
  tkDropDepth: ctl("Tail pitch depth", [0, 36, 6], "st"),
  tkDropTime: time("Tail pitch decay", .07, 1.2, .01),
  tkKickHold: time("Kick hold", .004, .3),
  tkKickDecay: time("Kick decay", .17, 2.4, .02),
  tkKickSend: pct("Kick → drive", .55),
  // Material layer: a short strike into damped resonators
  tkMaterial: choice("Material", TECH_MATERIALS.map(({ name }) => name)),
  tkSize: signed("Material size"),
  tkDamping: signed("Material damping"),
  tkHardness: pct("Strike hardness", .55),
  tkMatSend: pct("Material → drive", .4),
  // Sample layer: a local one-shot
  tkSample: choice("Sample", sampleChoices, 3),
  tkSampleStart: pct("Sample start", 0),
  tkSampleEnd: pct("Sample end", 1),
  tkSampleTune: ctl("Sample tune", [-24, 24, 0], "st"),
  tkSampleFadeIn: time("Sample fade in", .0005, .05),
  tkSampleFadeOut: time("Sample fade out", .004, .25),
  tkSampleHp: ctl("Sample highpass", [20, 2000, 20], "hz"),
  tkSamplePolarity: choice("Sample polarity", ["Normal", "Inverted"]),
  tkSampleOffset: time("Sample offset", 0, .05),
  tkSampleSend: pct("Sample → drive", .3),
  // Noise layer: from the first click to a rough tail
  tkNoiseDelay: time("Noise delay", 0, .25),
  tkNoiseAttack: time("Noise attack", .0004, .2),
  tkNoiseDecay: time("Noise decay", .008, 1.5, .002),
  tkNoiseFilter: choice("Noise filter", ["Lowpass", "Bandpass", "Highpass"], 2),
  tkNoiseColor: hz("Noise color", 5200),
  tkNoiseReso: pct("Noise resonance", .1),
  tkNoiseSeed: choice("Noise seed", ["Fixed", "Per trig"]),
  tkNoiseSend: pct("Noise → drive", .4),
  // Shared drive chain
  tkDrive: pct("Drive", .25),
  tkTailDrive: pct("Tail drive", .2),
  tkTailTime: time("Tail drive onset", .04, .4, .005),
  tkPreFilter: signed("Drive pre-filter"),
  tkFocus: ctl("Focus frequency", [60, 8000, 1800], "hz"),
  tkFocusGain: pct("Focus resonance", .2),
  tkClip: pct("Second clip", .15),
  tkPostFilter: ctl("Drive post lowpass", [150, 20000, 16000], "hz"),
  tkSubProtect: pct("Sub protect", .75),
  tkOutput: ctl("Drive output", [-24, 12, 0], "db"),
  tkChoke: choice("Retrigger", ["Choke", "Overlap"]),
} satisfies Record<string, ElektronControl>;
export type TechKickParam = keyof typeof TK_CONTROLS;
const KEYS = Object.keys(TK_CONTROLS) as TechKickParam[];

/** Mixer controls stay out of designs, randomization and design matching. */
export const TECH_MIXER_STATE: readonly TechKickParam[] = ["tkKickMute", "tkMatMute", "tkSampleMute", "tkNoiseMute", "tkSolo"];
export const TECH_LAYER_KEYS = {
  Kick: { level: "tkKickLevel", mute: "tkKickMute", send: "tkKickSend" },
  Material: { level: "tkMatLevel", mute: "tkMatMute", send: "tkMatSend" },
  Sample: { level: "tkSampleLevel", mute: "tkSampleMute", send: "tkSampleSend" },
  Noise: { level: "tkNoiseLevel", mute: "tkNoiseMute", send: "tkNoiseSend" },
} as const satisfies Record<TechLayer, { level: TechKickParam; mute: TechKickParam; send: TechKickParam }>;

/** Machine pages: the first holds mixer and drive macros, the rest one layer each. */
export const TECH_KICK_MACHINE = {
  name: "Tech Kick",
  pages: [
    ["tkKickLevel", "tkMatLevel", "tkSampleLevel", "tkNoiseLevel", "tkDrive", "tkFocus", "tkTailDrive", "tkSubProtect", "tkOutput"],
    ["tkPitchMode", "tkFreq", "tkTune", "tkWave", "tkPunchDepth", "tkPunchTime", "tkDropDepth", "tkDropTime", "tkKickHold", "tkKickDecay", "tkKickSend"],
    ["tkMaterial", "tkSize", "tkDamping", "tkHardness", "tkMatSend"],
    ["tkSample", "tkSampleStart", "tkSampleEnd", "tkSampleTune", "tkSampleFadeIn", "tkSampleFadeOut", "tkSampleHp", "tkSampleOffset", "tkSampleSend"],
    ["tkNoiseDelay", "tkNoiseAttack", "tkNoiseDecay", "tkNoiseFilter", "tkNoiseColor", "tkNoiseReso", "tkNoiseSend"],
  ],
  advanced: ["tkKickMute", "tkMatMute", "tkSampleMute", "tkNoiseMute", "tkSolo", "tkPhase", "tkSamplePolarity", "tkNoiseSeed",
    "tkTailTime", "tkPreFilter", "tkFocusGain", "tkClip", "tkPostFilter", "tkChoke"],
  stereo: false,
} as const satisfies { name: string; pages: readonly (readonly TechKickParam[])[]; advanced: readonly TechKickParam[]; stereo: boolean };

/** Whether a layer can sound: not muted and not silenced by another layer's solo. */
export function techLayerAudible(p: Patch, layer: TechLayer) {
  const solo = Math.round(p.tkSolo);
  return Math.round(p[TECH_LAYER_KEYS[layer].mute]) === 0 && (solo === 0 || TECH_LAYERS[solo - 1] === layer);
}
/** Seconds of the selected sample: factory length or the imported file's. */
export function techSampleSeconds(p: Patch, choiceIndex = Math.round(p.tkSample)) {
  if (choiceIndex >= TECH_IMPORTED_INDEX) return p.techSample ? Math.max(0, p.techSampleSeconds) : 0;
  return TECH_SAMPLES[choiceIndex]?.duration ?? 0;
}
/** Longest playback of the sample layer, as the voice plays it. */
export const TECH_SAMPLE_MAX_SECONDS = 4;

/** How much longer the decays stay audible behind the drive: its gain lifts
 * the quiet end of every decay. Self-contained, the DSP embeds its source. */
export const techDriveHeadroom = (drive: number, tailDrive: number, output: number) =>
  1 + (42 * Math.max(drive, tailDrive) + Math.max(0, output)) / 60;

/** Upper bound of the sound's length: the longest audible layer. With
 * `varies`, modulated or locked controls count with their extreme value. */
export function techKickLength(p: Patch, varies: (key: TechKickParam) => boolean = () => false) {
  const high = (key: TechKickParam) => varies(key) ? TK_CONTROLS[key].range[1] : p[key];
  const low = (key: TechKickParam) => varies(key) ? TK_CONTROLS[key].range[0] : p[key];
  const sounds = (layer: TechLayer) => {
    const keys = TECH_LAYER_KEYS[layer];
    const selectable = varies(keys.mute) || varies("tkSolo") || techLayerAudible(p, layer);
    return selectable && high(keys.level) > 0;
  };
  const stretch = techDriveHeadroom(high("tkDrive"), high("tkTailDrive"), high("tkOutput"));
  let length = 0;
  if (sounds("Kick")) length = Math.max(length, high("tkKickHold") + high("tkKickDecay") * stretch);
  if (sounds("Material")) {
    const materials = varies("tkMaterial") ? TECH_MATERIALS.map((_, i) => i) : [Math.round(p.tkMaterial)];
    for (const material of materials)
      for (const { t60 } of techMaterialModes(material, high("tkSize"), low("tkDamping"), .5)) length = Math.max(length, .004 + t60 * stretch);
  }
  if (sounds("Sample")) {
    const seconds = varies("tkSample")
      ? Math.max(techSampleSeconds(p, TECH_IMPORTED_INDEX), ...TECH_SAMPLES.map(({ duration }) => duration))
      : techSampleSeconds(p);
    const region = Math.max(0, high("tkSampleEnd") - low("tkSampleStart"));
    const play = Math.min(TECH_SAMPLE_MAX_SECONDS, seconds * region / 2 ** (low("tkSampleTune") / 12));
    if (play > 0) length = Math.max(length, high("tkSampleOffset") + play);
  }
  if (sounds("Noise")) length = Math.max(length, high("tkNoiseDelay") + high("tkNoiseAttack") + high("tkNoiseDecay") * stretch);
  // The drive chain's focus resonance and filters ring briefly after the layers.
  return length + .03;
}

export const TECH_KICK_DEFAULTS = Object.fromEntries(KEYS.map((key) => [key, TK_CONTROLS[key].range[2]])) as Record<TechKickParam, number>;
/** Amplifier and filter settings of a Tech Kick sound: the kick shapes itself. */
export const TECH_KICK_VOICE = {
  cutoff: 18000, resonance: .707, drive: 0, filterAmount: 0, noise: 0, sub: 0, unison: 1,
  attack: .001, decay: .45, sustain: 1, release: .06,
} satisfies Partial<Patch>;

type Design = { name: string; description: string; values: Partial<Record<TechKickParam, number>> };
const design = (name: string, description: string, values: Design["values"]): Design => ({ name, description, values });
/** Sound designs (Klangentwürfe). Each is complete: unlisted controls take their defaults. */
export const TECH_DESIGNS: readonly Design[] = [
  design("Clean und hart", "Kurzer Basskörper, kleiner Anschlag aus Noise.", {}),
  design("Holzhammer", "Kurzer Holzklopf unmittelbar auf dem Basskörper.", {
    tkKickDecay: .21, tkPunchDepth: 36, tkMatLevel: .7, tkMaterial: 0, tkHardness: .72, tkMatSend: .7,
    tkNoiseLevel: .3, tkNoiseDecay: .006, tkDrive: .32, tkTailDrive: .22, tkSubProtect: .9, tkFocus: 1400, tkFocusGain: .25,
  }),
  design("Hohlplastik", "Hohler Resonanzkörper, ergänzt durch einen kurzen Sample-Anschlag.", {
    tkKickDecay: .215, tkMatLevel: .62, tkMaterial: 1, tkHardness: .55, tkDamping: -.1, tkMatSend: .45,
    tkSampleLevel: .55, tkSample: 3, tkSampleOffset: .002, tkSampleEnd: .9, tkSampleFadeOut: .012, tkSampleHp: 180, tkSampleSend: .35,
    tkNoiseLevel: 0, tkDrive: .28, tkSubProtect: .8,
  }),
  design("Dunkles Metall", "Tiefer Basskörper und etwas länger ausklingendes Metall.", {
    tkFreq: 48, tkKickDecay: .2, tkMatLevel: .4, tkMaterial: 2, tkSize: .2, tkDamping: .3, tkHardness: .45, tkMatSend: .5,
    tkNoiseLevel: .3, tkNoiseDecay: .014, tkNoiseColor: 3800, tkDrive: .36, tkTailDrive: .3, tkFocus: 700, tkFocusGain: .3,
  }),
  design("Dünnes Blech", "Kurzer Blechklang mit kräftigem Anschlag aus dem Sample-Layer.", {
    tkKickDecay: .18, tkMatLevel: .45, tkMaterial: 3, tkHardness: .8, tkDamping: .55, tkMatSend: .55,
    tkSampleLevel: .7, tkSample: 7, tkSampleSend: .4, tkSampleHp: 400,
    tkNoiseLevel: .3, tkNoiseFilter: 1, tkNoiseColor: 6500, tkNoiseReso: .25, tkNoiseDelay: .004, tkNoiseAttack: .002, tkNoiseDecay: .04,
    tkDrive: .34, tkFocus: 2600, tkFocusGain: .3, tkClip: .25,
  }),
  design("Schranz", "Ein später einsetzender Rauschausklang füllt den Raum nach dem Punch.", {
    tkKickDecay: .215, tkPunchDepth: 44, tkSampleLevel: .6, tkSample: 4, tkSampleEnd: .7, tkSampleFadeOut: .03, tkSampleHp: 120, tkSampleSend: .5,
    tkNoiseLevel: .55, tkNoiseFilter: 1, tkNoiseColor: 2400, tkNoiseReso: .35, tkNoiseDelay: .025, tkNoiseAttack: .02, tkNoiseDecay: .33,
    tkNoiseSend: .8, tkNoiseSeed: 1, tkDrive: .45, tkTailDrive: .7, tkTailTime: .05, tkFocus: 1200, tkFocusGain: .35, tkClip: .35, tkPostFilter: 11000,
  }),
  design("Hardcore mit verzerrtem Tail", "Verzerrter tonaler Tail im Kick-Layer. Der Sample-Anschlag bleibt kurz.", {
    tkPitchMode: 0, tkWave: 1, tkKickHold: .01, tkKickDecay: .37, tkPunchDepth: 48, tkPunchTime: .008, tkDropDepth: 3, tkDropTime: .35,
    tkKickSend: 1, tkSampleLevel: .5, tkSample: 3, tkSampleEnd: .8, tkSampleFadeOut: .006, tkSampleSend: .2,
    tkNoiseLevel: .3, tkNoiseDecay: .01, tkDrive: .55, tkTailDrive: .95, tkTailTime: .03, tkSubProtect: .1,
    tkFocus: 420, tkFocusGain: .75, tkClip: .6, tkPostFilter: 9000, tkOutput: -3,
  }),
];
/** Mixer state and the retrigger mode belong to the track, not to a design. */
const DESIGN_KEYS = KEYS.filter((key) => !TECH_MIXER_STATE.includes(key) && key !== "tkChoke");
/** The complete values of a design: defaults, then the design's own. */
export const techDesignValues = (index: number): Partial<Record<TechKickParam, number>> => {
  const values: Partial<Record<TechKickParam, number>> = {};
  for (const key of DESIGN_KEYS) values[key] = TECH_DESIGNS[index].values[key] ?? TECH_KICK_DEFAULTS[key];
  return values;
};
/** The design the patch currently matches, or -1 after edits. */
export function matchingTechDesign(p: Patch) {
  return TECH_DESIGNS.findIndex((_, index) => {
    const values = techDesignValues(index);
    return DESIGN_KEYS.every((key) => Math.abs(p[key] - values[key]!) < 1e-6);
  });
}

/** Random variation around the current sound. Sample, mixer and retrigger stay. */
export function randomizeTechKick(p: Patch): Partial<Patch> {
  const result: Partial<Patch> = {};
  const advanced = TECH_KICK_MACHINE.advanced as readonly TechKickParam[];
  for (const key of DESIGN_KEYS) {
    if (key === "tkSample") continue;
    const { range: [min, max, initial], options, unit } = TK_CONTROLS[key] as ElektronControl;
    const spread = advanced.includes(key) ? .25 : .5;
    if (options) result[key] = Math.random() < spread / 2 ? Math.floor(Math.random() * options.length) : p[key];
    else if (min > 0 && (unit === "time" || unit === "hz"))
      result[key] = Math.max(min, Math.min(max, p[key] * 2 ** ((Math.random() * 2 - 1) * spread * 1.6)));
    else result[key] = Math.max(min, Math.min(max, p[key] + (min + Math.random() * (max - min) - initial) * spread * .6));
  }
  return result;
}

/** One factory preset per sound design. */
export function makeTechKickSoundBank(make: (recipe: Partial<Patch>) => Patch): Patch[] {
  return TECH_DESIGNS.map(({ name }, index) => make({
    name: "TECH KICK · " + name, engine: "techKick", level: .7, mods: [],
    ...TECH_KICK_VOICE,
    ...techDesignValues(index),
  }));
}
