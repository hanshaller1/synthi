import { choice, ctl, hz, pct, phase, signed, time } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";
import { TECH_LEGACY_SAMPLE_COUNT, TECH_SAMPLES, TECH_SAMPLE_KINDS } from "./tech-kick-samples";
import type { TechSampleDescriptor } from "./tech-kick-samples";
import type { Patch } from "./model";

/* Tech Kick: four layers (kick oscillator, struck material, one-shot sample,
   noise) that start on the same audio frame and share one drive chain:
   pre-filter → drive → resonant focus EQ → second clip → post-filter, next
   to a clean, phase-stable bass path of the kick layer (Sub protect). */

export const TECH_LAYERS = ["Kick", "Material", "Sample", "Noise"] as const;
export type TechLayer = (typeof TECH_LAYERS)[number];
/** Choice index of the imported sample in the sample menu. It stays fixed:
 * later factory samples follow it, so saved patches keep their choice. */
export const TECH_IMPORTED_INDEX = TECH_LEGACY_SAMPLE_COUNT;
const sampleChoices = [...TECH_SAMPLES.slice(0, TECH_IMPORTED_INDEX).map(({ name }) => name), "Imported sample",
  ...TECH_SAMPLES.slice(TECH_IMPORTED_INDEX).map(({ name }) => name)];
/** The factory sample of a menu choice, or undefined for the imported one. */
export function techFactorySample(choice: number): TechSampleDescriptor | undefined {
  const index = Math.round(choice);
  if (index === TECH_IMPORTED_INDEX) return undefined;
  return TECH_SAMPLES[index < TECH_IMPORTED_INDEX ? index : index - 1];
}
/** Menu choice of a factory sample. */
export const techSampleChoice = (sample: TechSampleDescriptor) => {
  const index = TECH_SAMPLES.indexOf(sample);
  return index < TECH_IMPORTED_INDEX ? index : index + 1;
};
/** The sample menu grouped by kind: [kind, choices] in display order. */
export const TECH_SAMPLE_GROUPS = TECH_SAMPLE_KINDS.map((kind) =>
  [kind, TECH_SAMPLES.filter((sample) => sample.kind === kind).map(techSampleChoice)] as const);
const mute = (label: string) => choice(label, ["Active", "Muted"]);

/** Modal tables: base frequency, mode ratios, relative gains, T60 per mode
 * (seconds to −60 dB at size and damping 0) and the noise share of the
 * strike. The bases sit in the register of a kick body (75–430 Hz), so the
 * material thickens the kick instead of clicking above it. At most six modes. */
export const TECH_MATERIALS = [
  { name: "Holzblock", base: 255, ratios: [1, 2.42, 3.96, 5.84], gains: [1, .5, .26, .12], t60: [.16, .07, .036, .02], noise: .1 },
  { name: "Hohlplastik", base: 170, ratios: [1, 1.62, 2.91, 4.73, 7.1], gains: [1, .34, .3, .16, .1], t60: [.26, .12, .065, .04, .026], noise: .25 },
  { name: "Dunkles Metall", base: 108, ratios: [1, 1.47, 2.09, 2.83, 3.71, 5.24], gains: [1, .78, .6, .5, .36, .26], t60: [1.1, .8, .58, .4, .26, .17], noise: .15 },
  { name: "Dünnes Blech", base: 430, ratios: [1, 1.034, 1.59, 1.655, 2.37, 2.49], gains: [.72, .7, .8, .72, .55, .5], t60: [.4, .38, .28, .26, .18, .16], noise: .8 },
  // Membrane of a large drum: the Bessel ratios of a circular membrane.
  { name: "Kessel", base: 74, ratios: [1, 1.59, 2.14, 2.3, 2.65, 2.92], gains: [1, .55, .4, .3, .22, .18], t60: [.5, .28, .2, .15, .12, .1], noise: .2 },
  // Steel drum: a low shell mode with dense, long inharmonic partials.
  { name: "Ölfass", base: 86, ratios: [1, 1.52, 2.37, 2.96, 3.84, 5.1], gains: [1, .72, .58, .46, .36, .3], t60: [.85, .6, .48, .38, .3, .22], noise: .3 },
  // Concrete: a dense, heavily damped low knock with a dusty strike.
  { name: "Beton", base: 118, ratios: [1, 1.7, 2.6, 3.4, 4.9], gains: [1, .62, .42, .26, .16], t60: [.09, .05, .034, .024, .017], noise: .45 },
] as const;
/** Most modes per material: sizes the resonator state of the voice. */
export const TECH_MAX_MODES = 6;
/** Material pitch relative to this kick frequency when it follows the kick. */
export const TECH_MATERIAL_REFERENCE_HZ = 52;
/** Unison voices beyond the center one, in pairs: detune as a share of the
 * Detune control (signed), stereo position and time offset in seconds. */
export const TECH_UNISON = [
  [1, 1, .00019], [-1, -1, .00031], [-.5, 1, .00043], [.5, -1, .00057], [.75, .5, .00071], [-.75, -.5, .00083],
] as const;
/** Detune share and position of voice `v` (1 …) with `pairs` pairs: the
 * outer pair spreads widest. */
export function techUnisonVoice(v: number, pairs: number) {
  const pair = Math.ceil(v / 2), share = pair / pairs;
  const [detune, pan, delay] = TECH_UNISON[v - 1];
  return { detune: Math.sign(detune) * share, pan: Math.sign(pan) * share, delay };
}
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
  tkMatTune: ctl("Material tune", [-36, 24, 0], "st"),
  tkMatTrack: choice("Material pitch", ["Fixed", "Follows kick"]),
  tkMatGrit: pct("Material grit", 0),
  tkMatVoices: choice("Material unison", ["Off", "3 voices", "5 voices"]),
  tkMatDetune: ctl("Material detune", [0, 50, 14], "cents"),
  tkMatWidth: pct("Material width", .6),
  tkMatSend: pct("Material → drive", .4),
  // Sample layer: a local one-shot
  tkSample: choice("Sample", sampleChoices, 3),
  tkSampleStart: pct("Sample start", 0),
  tkSampleEnd: pct("Sample end", 1),
  tkSampleTune: ctl("Sample tune", [-36, 24, 0], "st"),
  tkSampleReverse: choice("Sample direction", ["Forward", "Reverse"]),
  tkSampleFadeIn: time("Sample fade in", .0005, .05),
  tkSampleFadeOut: time("Sample fade out", .004, .25),
  tkSampleHp: ctl("Sample highpass", [20, 2000, 20], "hz"),
  tkSamplePolarity: choice("Sample polarity", ["Normal", "Inverted"]),
  tkSampleOffset: time("Sample offset", 0, .05),
  tkSampleVoices: choice("Sample unison", ["Off", "3 voices", "5 voices", "7 voices"]),
  tkSampleDetune: ctl("Sample detune", [0, 50, 12], "cents"),
  tkSampleWidth: pct("Sample width", .6),
  tkSampleSend: pct("Sample → drive", .3),
  // Noise layer: from the first click to a rough tail
  tkNoiseDelay: time("Noise delay", 0, .25),
  tkNoiseAttack: time("Noise attack", .0004, .2),
  tkNoiseDecay: time("Noise decay", .008, 1.5, .002),
  tkNoiseFilter: choice("Noise filter", ["Lowpass", "Bandpass", "Highpass"], 1),
  tkNoiseColor: hz("Noise color", 2600),
  tkNoiseReso: pct("Noise resonance", .2),
  tkNoiseSeed: choice("Noise seed", ["Fixed", "Per trig"]),
  tkNoiseSend: pct("Noise → drive", .4),
  // Shared drive chain
  tkDriveType: choice("Drive type", ["Soft", "Tube", "Fold", "Gabber"]),
  tkDrive: pct("Drive", .35),
  tkTailDrive: pct("Tail drive", .3),
  tkTailTime: time("Tail drive onset", .04, .4, .005),
  tkPreFilter: signed("Drive pre-filter"),
  tkFocus: ctl("Focus frequency", [60, 8000, 700], "hz"),
  tkFocusGain: pct("Focus resonance", .3),
  tkClip: pct("Second clip", .2),
  tkCrush: pct("Bit crush", 0),
  tkDownsample: pct("Downsample", 0),
  tkPostFilter: ctl("Drive post lowpass", [150, 20000, 11000], "hz"),
  tkSubProtect: pct("Sub protect", .75),
  tkOutput: ctl("Drive output", [-24, 12, 0], "db"),
  // Rumble: a dense, dark reverb of the finished kick, low-passed and
  // driven, ducked by the kick layer's envelope.
  tkRumble: pct("Rumble level", 0),
  tkRumbleDecay: time("Rumble decay", 1.2, 4, .2),
  tkRumbleTone: ctl("Rumble tone", [40, 1000, 170], "hz"),
  tkRumbleDrive: pct("Rumble drive", .5),
  tkRumbleDuck: pct("Rumble duck", .85),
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
    ["tkMaterial", "tkSize", "tkDamping", "tkHardness", "tkMatTune", "tkMatGrit", "tkMatSend"],
    ["tkSample", "tkSampleStart", "tkSampleEnd", "tkSampleTune", "tkSampleFadeIn", "tkSampleFadeOut", "tkSampleHp", "tkSampleOffset", "tkSampleSend"],
    ["tkNoiseDelay", "tkNoiseAttack", "tkNoiseDecay", "tkNoiseFilter", "tkNoiseColor", "tkNoiseReso", "tkNoiseSend"],
    ["tkDriveType", "tkCrush", "tkDownsample", "tkRumble", "tkRumbleDecay", "tkRumbleTone", "tkRumbleDrive", "tkRumbleDuck"],
  ],
  advanced: ["tkKickMute", "tkMatMute", "tkSampleMute", "tkNoiseMute", "tkSolo", "tkPhase", "tkSamplePolarity", "tkNoiseSeed",
    "tkMatTrack", "tkMatVoices", "tkMatDetune", "tkMatWidth", "tkSampleReverse", "tkSampleVoices", "tkSampleDetune", "tkSampleWidth",
    "tkTailTime", "tkPreFilter", "tkFocusGain", "tkClip", "tkPostFilter", "tkChoke"],
  // Only the unison voices of material and sample spread in stereo; the
  // drive chain, the bass and the rumble stay mono.
  stereo: true,
} as const satisfies { name: string; pages: readonly (readonly TechKickParam[])[]; advanced: readonly TechKickParam[]; stereo: boolean };

/** Whether a layer can sound: not muted and not silenced by another layer's solo. */
export function techLayerAudible(p: Patch, layer: TechLayer) {
  const solo = Math.round(p.tkSolo);
  return Math.round(p[TECH_LAYER_KEYS[layer].mute]) === 0 && (solo === 0 || TECH_LAYERS[solo - 1] === layer);
}
/** Seconds of the selected sample: factory length or the imported file's. */
export function techSampleSeconds(p: Patch, choiceIndex = Math.round(p.tkSample)) {
  const factory = techFactorySample(choiceIndex);
  if (factory) return factory.duration;
  return p.techSample ? Math.max(0, p.techSampleSeconds) : 0;
}
/** Longest playback of the sample layer, as the voice plays it. */
export const TECH_SAMPLE_MAX_SECONDS = 4;

/** How much longer the decays stay audible behind the drive: its gain lifts
 * the quiet end of every decay (up to +48 dB for the Gabber type).
 * Self-contained, the DSP embeds its source. */
export const techDriveHeadroom = (drive: number, tailDrive: number, output: number) =>
  1 + (48 * Math.max(drive, tailDrive) + Math.max(0, output)) / 60;
/** Length of the rumble behind its input: the reverb decay, lifted by its
 * drive (up to +30 dB). Self-contained, the DSP embeds its source. */
export const techRumbleLength = (decay: number, drive: number) => .15 + decay * (1 + 30 * drive / 60);
/** Slowest playback rate of the sample's unison voices against the center. */
export const techSampleSlowest = (detune: number, voices: number) => voices >= 1 ? 2 ** (-detune / 1200) : 1;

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
    // Grit lifts the quiet end of the material decay like the drive does (+30 dB).
    const grit = 1 + 30 * high("tkMatGrit") / 60;
    for (const material of materials)
      for (const { t60 } of techMaterialModes(material, high("tkSize"), low("tkDamping"), .5)) length = Math.max(length, .005 + t60 * stretch * grit);
  }
  if (sounds("Sample")) {
    const seconds = varies("tkSample")
      ? Math.max(techSampleSeconds(p, TECH_IMPORTED_INDEX), ...TECH_SAMPLES.map(({ duration }) => duration))
      : techSampleSeconds(p);
    const region = Math.max(0, high("tkSampleEnd") - low("tkSampleStart"));
    const slowest = techSampleSlowest(high("tkSampleDetune"), high("tkSampleVoices"));
    const play = Math.min(TECH_SAMPLE_MAX_SECONDS, seconds * region / 2 ** (low("tkSampleTune") / 12) / slowest);
    if (play > 0) length = Math.max(length, high("tkSampleOffset") + .001 + play);
  }
  if (sounds("Noise")) length = Math.max(length, high("tkNoiseDelay") + high("tkNoiseAttack") + high("tkNoiseDecay") * stretch);
  // The rumble reverberates the finished sound.
  if (high("tkRumble") > 0) length += techRumbleLength(high("tkRumbleDecay"), high("tkRumbleDrive"));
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
/** Menu choice of a factory sample by its id. */
const sampleChoice = (id: string) => techSampleChoice(TECH_SAMPLES.find((sample) => sample.id === id)!);
/** Sound designs (Klangentwürfe). Each is complete: unlisted controls take their defaults. */
export const TECH_DESIGNS: readonly Design[] = [
  design("Clean und hart", "Kurzer Basskörper, kleiner Anschlag aus Noise, wenig Verzerrung.", {
    tkNoiseLevel: .45, tkNoiseFilter: 2, tkNoiseColor: 5200, tkNoiseReso: .1,
    tkDrive: .25, tkTailDrive: .2, tkFocus: 1800, tkFocusGain: .2, tkClip: .15, tkPostFilter: 16000,
  }),
  design("Holzhammer", "Kurzer Holzklopf unmittelbar auf dem Basskörper.", {
    tkKickDecay: .21, tkPunchDepth: 36, tkMatLevel: .6, tkMaterial: 0, tkHardness: .72, tkMatSend: .7,
    tkNoiseLevel: .3, tkNoiseDecay: .006, tkDrive: .32, tkTailDrive: .22, tkSubProtect: .9, tkFocus: 1400, tkFocusGain: .25,
  }),
  design("Hohlplastik", "Hohler Resonanzkörper, ergänzt durch einen kurzen Sample-Anschlag.", {
    tkKickDecay: .215, tkMatLevel: .5, tkMaterial: 1, tkHardness: .55, tkDamping: -.1, tkMatSend: .45,
    tkSampleLevel: .55, tkSample: 3, tkSampleOffset: .002, tkSampleEnd: .9, tkSampleFadeOut: .012, tkSampleHp: 180, tkSampleSend: .35,
    tkNoiseLevel: 0, tkDrive: .28, tkSubProtect: .8,
  }),
  design("Dunkles Metall", "Tiefer Basskörper und etwas länger ausklingendes Metall.", {
    tkFreq: 48, tkKickDecay: .2, tkMatLevel: .3, tkMaterial: 2, tkSize: .2, tkDamping: .3, tkHardness: .45, tkMatSend: .5,
    tkNoiseLevel: .3, tkNoiseDecay: .014, tkNoiseColor: 3800, tkDrive: .36, tkTailDrive: .3, tkFocus: 700, tkFocusGain: .3,
  }),
  design("Dünnes Blech", "Kurzer Blechklang mit kräftigem Anschlag aus dem Sample-Layer.", {
    tkKickDecay: .18, tkMatLevel: .4, tkMaterial: 3, tkHardness: .8, tkDamping: .55, tkMatSend: .55,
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
    tkFocus: 420, tkFocusGain: .75, tkClip: .6, tkPostFilter: 9000, tkOutput: 2,
  }),
  design("Warehouse Rumble", "Dunkler Kick mit verzerrtem Hallteppich, der nach dem Schlag aufsteigt.", {
    tkFreq: 47, tkKickDecay: .28, tkPunchDepth: 40, tkPunchTime: .012, tkDropDepth: 5, tkDropTime: .09, tkKickSend: .6,
    tkSampleLevel: .35, tkSample: sampleChoice("tk-1-0"), tkSampleHp: 300, tkSampleSend: .4,
    tkNoiseLevel: .25, tkNoiseColor: 1400, tkNoiseDecay: .02,
    tkDrive: .45, tkTailDrive: .55, tkFocus: 280, tkFocusGain: .45, tkClip: .3, tkPostFilter: 6500, tkSubProtect: .7,
    tkRumble: .75, tkRumbleDecay: 1.4, tkRumbleTone: 150, tkRumbleDrive: .65, tkRumbleDuck: .9,
  }),
  design("Industrial Ölfass", "Ölfass mit Grit und Unison über einem Container-Schlag, Röhrenverzerrung und etwas Bitcrush.", {
    tkFreq: 50, tkKickDecay: .24, tkPunchDepth: 38, tkKickSend: .6,
    tkMatLevel: .45, tkMaterial: 5, tkHardness: .6, tkDamping: .35, tkMatGrit: .45, tkMatVoices: 1, tkMatDetune: 22, tkMatWidth: .7, tkMatSend: .6,
    tkSampleLevel: .5, tkSample: sampleChoice("tk-7-5"), tkSampleEnd: .5, tkSampleFadeOut: .05, tkSampleHp: 90, tkSampleSend: .5,
    tkNoiseLevel: .2, tkNoiseDecay: .015,
    tkDriveType: 1, tkDrive: .5, tkTailDrive: .6, tkFocus: 850, tkFocusGain: .4, tkClip: .3, tkCrush: .25, tkPostFilter: 8000,
  }),
  design("Gabber", "Fast rechteckig verzerrter Kick mit langem tonalen Tail und hartem Mittenfokus.", {
    tkFreq: 56, tkWave: 1, tkKickHold: .015, tkKickDecay: .5, tkPunchDepth: 50, tkPunchTime: .007, tkDropDepth: 4, tkDropTime: .3, tkKickSend: 1,
    tkNoiseLevel: .3, tkNoiseFilter: 2, tkNoiseColor: 4500, tkNoiseDecay: .008,
    tkDriveType: 3, tkDrive: .65, tkTailDrive: .9, tkTailTime: .03, tkSubProtect: .15,
    tkFocus: 1100, tkFocusGain: .6, tkClip: .5, tkPostFilter: 8500, tkOutput: 3,
  }),
  design("Schranz-Falter", "Wavefolder, verbreitertes Verzerrter-Tail-Sample und grober Downsample-Dreck.", {
    tkFreq: 60, tkKickDecay: .2, tkPunchDepth: 46, tkKickSend: .7,
    tkSampleLevel: .55, tkSample: sampleChoice("tk-3-5"), tkSampleVoices: 2, tkSampleDetune: 18, tkSampleWidth: .8, tkSampleHp: 110, tkSampleSend: .5,
    tkNoiseLevel: .4, tkNoiseColor: 1800, tkNoiseReso: .4, tkNoiseDelay: .02, tkNoiseAttack: .015, tkNoiseDecay: .25, tkNoiseSend: .8,
    tkDriveType: 2, tkDrive: .5, tkTailDrive: .7, tkFocus: 1500, tkFocusGain: .35, tkClip: .4, tkDownsample: .3, tkCrush: .3, tkPostFilter: 9500, tkOutput: -2.5,
  }),
  design("Kessel", "Große Membran, die dem Kick folgt, mit Grit und kurzem Rumble.", {
    tkFreq: 50, tkKickDecay: .24, tkPunchDepth: 36, tkKickSend: .5,
    tkMatLevel: .55, tkMaterial: 4, tkMatTrack: 1, tkMatTune: 12, tkHardness: .5, tkDamping: .1, tkMatGrit: .3, tkMatSend: .5,
    tkNoiseLevel: .2, tkNoiseDecay: .012,
    tkDrive: .4, tkTailDrive: .45, tkFocus: 500, tkFocusGain: .35, tkPostFilter: 9000,
    tkRumble: .45, tkRumbleDecay: .8, tkRumbleTone: 200, tkRumbleDrive: .5, tkRumbleDuck: .8,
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
