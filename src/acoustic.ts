import { choice, ctl, pct, signed, time } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";
import { TECH_MATERIALS } from "./tech-kick-materials";
import type { Patch } from "./model";

/* Acoustic Instruments: physical models of bowed strings, reed, flute and
   brass instruments, bowed metal and glass, and prepared strings. Each model
   pairs an exciter with the resonator it belongs to:

   - Bowed string: a waveguide string driven by bow friction (stick-slip,
     after Smith and the STK bowed string). Bow force, speed and position
     shape the tone from flautando to a raucous scratch.
   - Reed: a single reed on a cylindrical (clarinet) or conical (saxophone)
     bore; the reed's pressure table closes the reed as the pressure
     difference rises.
   - Flute: an air jet over the embouchure hole drives an open pipe; the
     jet's travel time picks the register (overblowing).
   - Brass: the lips, a resonant mass-spring valve, buzz into a bore whose
     resonances they lock to; the lip tension chooses the partial.
   - Bowed metal: banded waveguides (after Essl and Cook): one loop per
     mode of a bowl, glass, plate, bar or saw, all driven by one bow.
   - Prepared string: a hammered, plucked or e-bowed string with an object
     on it: a bolt, a rubber wedge, a rattling nut or paper.

   A body of resonant modes (violin to double bass, guitar, soundboard,
   or one of the Tech Kick materials) colors the instruments; an ensemble
   of up to four players spreads them in stereo. Pressure, speed, vibrato
   and the other continuous controls are a-rate and can be modulated by the
   track matrix (mod wheel, aftertouch), the expression of a real player. */

export const ACOUSTIC_MODELS = ["Bowed string", "Reed", "Flute", "Brass", "Bowed metal", "Prepared string"] as const;
export const ACOUSTIC_ARTICULATIONS = ["Legato", "Tremolo", "Staccato", "Pluck / Strike", "Knock"] as const;
/** Bow strokes or breath pulses per beat of the tremolo (straight and triplet notes). */
export const ACOUSTIC_TREMOLO = [2, 3, 4, 6, 8, 12] as const;
export const ACOUSTIC_BODIES = ["None", "Violin", "Viola", "Cello", "Double bass", "Guitar", "Soundboard", "Oil drum", "Steel pipe", "Wood crate"] as const;
export const ACOUSTIC_MATERIALS = ["Singing bowl", "Wine glass", "Glass harmonica", "Steel plate", "Cymbal", "Vibraphone bar", "Girder", "Saw blade", "Waterphone"] as const;
export const ACOUSTIC_PREPARATIONS = ["Bolt", "Rubber", "Rattle", "Paper"] as const;

export const AC_CONTROLS = {
  // Model and playing
  acModel: choice("Model", ACOUSTIC_MODELS),
  acArtic: choice("Articulation", ACOUSTIC_ARTICULATIONS),
  acTremRate: choice("Tremolo rate", ["1/8", "1/8T", "1/16", "1/16T", "1/32", "1/32T"], 2),
  acPressure: pct("Pressure", .55),
  acSpeed: pct("Bow speed", .5),
  acPosition: pct("Position", .14),
  acBright: pct("Brightness", .5),
  acDecay: pct("Decay", .5),
  acNoise: pct("Noise", .25),
  acVelocity: pct("Velocity", .6),
  acAttack: time("Attack", .08, 4),
  acRelease: time("Release", .15, 4, .005),
  // Model-specific
  acReed: pct("Reed stiffness", .5),
  acBore: choice("Bore", ["Cylindrical", "Conical"]),
  acJet: pct("Jet", .5),
  acLip: signed("Lip tension", 0),
  acMute: pct("Mute", 0),
  acGrowl: pct("Growl", 0),
  acMaterial: choice("Material", ACOUSTIC_MATERIALS),
  acPrep: choice("Preparation", ACOUSTIC_PREPARATIONS),
  acPrepAmount: pct("Preparation amount", .5),
  acPrepPos: pct("Preparation position", .3),
  // Vibrato
  acVibrato: ctl("Vibrato", [0, 100, 14], "cents"),
  acVibRate: ctl("Vibrato rate", [2, 9, 5.3], "number"),
  acVibDelay: time("Vibrato delay", .3, 2),
  // Body and ensemble
  acBody: choice("Body", ACOUSTIC_BODIES, 3),
  acBodyMix: pct("Body mix", .8),
  acBodySize: signed("Body size", 0),
  acEnsemble: choice("Ensemble", ["Solo", "Duo", "Trio", "Quartet"]),
  acDetune: ctl("Ensemble detune", [0, 40, 9], "cents"),
  acWidth: pct("Width", .7),
  // Output
  acDrive: pct("Drive", 0),
  acDriveType: choice("Drive type", ["Soft", "Hard", "Fold"]),
  acLevel: ctl("Level", [-24, 12, 0], "db"),
} satisfies Record<string, ElektronControl>;
export type AcousticParam = keyof typeof AC_CONTROLS;
const KEYS = Object.keys(AC_CONTROLS) as AcousticParam[];

export const ACOUSTIC_MACHINE = {
  name: "Acoustic Instruments",
  pages: [
    ["acModel", "acPressure", "acSpeed", "acPosition", "acBright", "acDecay", "acNoise", "acVelocity"],
    ["acArtic", "acTremRate", "acAttack", "acRelease", "acVibrato", "acVibRate", "acVibDelay", "acGrowl"],
    ["acReed", "acBore", "acJet", "acLip", "acMute", "acMaterial", "acPrep", "acPrepAmount"],
    ["acPrepPos", "acBody", "acBodyMix", "acBodySize", "acEnsemble", "acDetune", "acWidth", "acDrive"],
  ],
  advanced: ["acDriveType", "acLevel"],
  stereo: true,
} as const satisfies { name: string; pages: readonly (readonly AcousticParam[])[]; advanced: readonly AcousticParam[]; stereo: boolean };

/* Bodies: resonant modes as frequency (Hz at body size 0), Q and level.
   The string bodies follow measured violin family responses: the air mode
   A0, the main wood modes around B1, a dense middle and the bridge hill of
   the upper range. The others take the modes of Tech Kick materials. */
type BodyMode = readonly [number, number, number];
const VIOLIN: readonly BodyMode[] = [
  [275, 15, 1], [405, 18, .5], [460, 20, .9], [530, 20, .9], [650, 18, .45], [780, 16, .4], [950, 16, .45], [1100, 15, .35],
  [1300, 14, .4], [1550, 13, .35], [1800, 12, .4], [2100, 10, .55], [2450, 10, .65], [2800, 10, .6], [3200, 10, .45],
  [3700, 10, .35], [4400, 9, .25], [5300, 8, .18], [6500, 7, .12], [8000, 6, .08],
];
const CELLO: readonly BodyMode[] = [
  [100, 12, 1], [175, 15, .7], [205, 15, .9], [240, 15, .8], [290, 14, .5], [360, 14, .45], [440, 13, .45], [540, 13, .4],
  [650, 12, .4], [800, 12, .38], [980, 11, .4], [1200, 10, .45], [1450, 10, .5], [1700, 9, .45], [2000, 9, .35],
  [2400, 9, .28], [2900, 8, .2], [3500, 8, .14], [4300, 7, .1], [5300, 6, .07],
];
const GUITAR: readonly BodyMode[] = [
  [98, 14, 1], [200, 16, .85], [228, 18, .6], [385, 14, .5], [440, 14, .45], [550, 13, .4], [650, 12, .35], [780, 12, .35],
  [920, 11, .3], [1080, 11, .3], [1300, 10, .28], [1550, 10, .25], [1850, 9, .22], [2200, 9, .2], [2650, 8, .16],
  [3200, 8, .12], [3900, 7, .09], [4800, 6, .07],
];
/** Scales a body: low modes by `low`, the bridge hill (from 2 kHz) by `high`. */
const scaled = (modes: readonly BodyMode[], low: number, high: number): BodyMode[] => modes.map(([hz, q, gain]) => {
  const x = Math.min(1, Math.max(0, Math.log2(hz / 500) / 2));
  return [+(hz * low ** (1 - x) * high ** x).toFixed(1), q, gain];
});
/** A piano soundboard: dense modes from 70 Hz, evenly spread on a log scale. */
const SOUNDBOARD: BodyMode[] = Array.from({ length: 20 }, (_, i) => {
  const jitter = [.13, .71, .42, .9, .05, .58, .33, .81, .24, .66, .47, .12, .95, .38, .74, .2, .55, .87, .3, .62][i];
  return [+(70 * 2 ** ((i + .5 * jitter) * 6.2 / 20)).toFixed(1), 6 + 4 * jitter, +(.55 + .45 * jitter).toFixed(2)];
});
/** The first 20 modes of a Tech Kick material, Q from their T60 (capped). */
const material = (name: string): BodyMode[] => {
  const m = TECH_MATERIALS.find((entry) => entry.name === name)!;
  return m.ratios.slice(0, 20).map((ratio, i) => {
    const hz = m.base * ratio;
    return [+hz.toFixed(1), +Math.min(25, Math.max(4, Math.PI * hz * m.t60[i] / 6.91)).toFixed(1), +Math.abs(m.gains[i]).toFixed(3)];
  });
};
export const ACOUSTIC_BODY_MODES: readonly (readonly BodyMode[])[] = [
  [], VIOLIN, scaled(VIOLIN, .8, .9), CELLO, scaled(CELLO, .62, .75), GUITAR, SOUNDBOARD,
  material("Ölfass"), material("Stahlrohr"), material("Holzkiste"),
];
export const ACOUSTIC_BODY_COUNT = 20;

/* Bowed metal: modes as frequency ratio, T60 in seconds at decay 0.5 and
   level at the contact. Beating pairs (bowl, glass) come from the slightly
   different frequencies of the two orientations of each shell mode. */
type MetalMode = readonly [number, number, number];
export const ACOUSTIC_METAL: readonly (readonly MetalMode[])[] = [
  // Singing bowl: shell modes n(n² − 1)/√(n² + 1) as beating doublets.
  [[.9961, 9, 1], [1.0039, 9, .9], [2.979, 6, .8], [2.9933, 6, .7], [5.7045, 4, .55], [5.72, 4, .5], [8.998, 3, .35], [9.0155, 3, .3], [12.833, 2, .22], [12.807, 2, .2]],
  // Wine glass: the n = 2 mode dominates, faint upper modes.
  [[1, 5, 1], [1.0015, 5, .8], [2.83, 3, .35], [2.835, 3, .3], [5.42, 2, .2], [8.77, 1.5, .12], [12.86, 1.2, .08]],
  // Glass harmonica (STK): rubbed glass bowls.
  [[1, 4, 1], [2.32, 3, .6], [4.25, 2.4, .4], [6.63, 2, .3], [9.38, 1.6, .2]],
  // Steel plate: simply supported plate, aspect 1.3.
  [[1, 5, 1], [1.63, 4.5, .8], [2.58, 4, .75], [3.04, 3.6, .65], [3.47, 3.4, .6], [4.42, 3, .5], [5.26, 2.6, .45], [6.02, 2.4, .4], [6.87, 2.2, .35], [8.21, 2, .3], [9.45, 1.8, .26], [11.2, 1.5, .2]],
  // Cymbal: dense, irregular modes.
  [[1, 4, .8], [1.37, 4, .9], [1.83, 3.6, 1], [2.41, 3.4, .9], [2.97, 3.1, .85], [3.62, 2.9, .8], [4.4, 2.7, .75], [5.31, 2.4, .7], [6.42, 2.2, .62], [7.7, 2, .55], [9.3, 1.8, .48], [11.4, 1.6, .4]],
  // Vibraphone bar: tuned to 1 : 4 : 10.
  [[1, 7, 1], [4.0198, 4, .45], [10.7185, 2, .2], [18.0697, 1.2, .1]],
  // Girder: free beam ((2n + 1)/3)² with torsion modes between.
  [[1, 5, 1], [1.62, 4, .5], [2.756, 4, .8], [3.25, 3.5, .4], [5.404, 3, .6], [4.86, 3, .3], [8.933, 2.2, .45], [13.344, 1.8, .32]],
  // Saw blade: an almost pure tone, as on a bent musical saw.
  [[1, 6, 1], [2.01, 3, .15], [3.03, 2, .06]],
  // Waterphone: rods of different lengths; the water lets them wobble.
  [[1, 7, 1], [1.27, 6, .7], [1.51, 6, .75], [1.86, 5, .6], [2.21, 5, .5], [2.76, 4, .55], [3.43, 3.5, .45], [4.17, 3, .35], [5.4, 2.5, .25], [6.9, 2, .18]],
];
export const ACOUSTIC_METAL_MODES = 12;

/** Lowest pitch the models play; delay lines are sized for it. */
export const ACOUSTIC_LOWEST_HZ = 20;

export const ACOUSTIC_DEFAULTS = Object.fromEntries(KEYS.map((key) => [key, AC_CONTROLS[key].range[2]])) as Record<AcousticParam, number>;
/** The track's voice: the engine shapes its own onset and tail, so the
 * track's envelope stays open and its release lets the body ring out. */
export const ACOUSTIC_VOICE = {
  filterType: "lowpass", baseWidthEnabled: 0, cutoff: 20000, resonance: .707, drive: 0, filterAmount: 0, noise: 0, sub: 0, unison: 1,
  attack: .002, decay: .3, sustain: 1, release: 2.5,
  ampHold: .001, ampAttackCurve: 0, ampDecayCurve: 0, ampReleaseCurve: 0,
} satisfies Partial<Patch>;

type Design = { name: string; group: string; description: string; values: Partial<Record<AcousticParam, number>> };
const design = (group: string, name: string, description: string, values: Design["values"]): Design => ({ name, group, description, values });
const model = (name: (typeof ACOUSTIC_MODELS)[number]) => ACOUSTIC_MODELS.indexOf(name);
const artic = (name: (typeof ACOUSTIC_ARTICULATIONS)[number]) => ACOUSTIC_ARTICULATIONS.indexOf(name);
const body = (name: (typeof ACOUSTIC_BODIES)[number]) => ACOUSTIC_BODIES.indexOf(name);
const metal = (name: (typeof ACOUSTIC_MATERIALS)[number]) => ACOUSTIC_MATERIALS.indexOf(name);
const prep = (name: (typeof ACOUSTIC_PREPARATIONS)[number]) => ACOUSTIC_PREPARATIONS.indexOf(name);
const STRINGS = "Streicher", WINDS = "Bläser", ODD = "Außergewöhnlich", TECHNO = "Techno / Industrial";
/** Sound designs (Klangentwürfe). Each is complete: unlisted controls take their defaults. */
export const ACOUSTIC_DESIGNS: readonly Design[] = [
  design(STRINGS, "Violine", "Solovioline: mittlerer Bogendruck, Vibrato nach kurzer Verzögerung.", {
    acLevel: .5, acModel: model("Bowed string"), acBody: body("Violin"), acPressure: .5, acSpeed: .55, acPosition: .12, acBright: .6, acNoise: .2,
    acVibrato: 16, acVibRate: 5.6, acVibDelay: .25, acAttack: .07, acRelease: .12,
  }),
  design(STRINGS, "Viola", "Bratsche: dunkler und weicher als die Violine.", {
    acLevel: .5, acModel: model("Bowed string"), acBody: body("Viola"), acPressure: .5, acSpeed: .5, acPosition: .13, acBright: .5, acNoise: .2,
    acVibrato: 15, acVibRate: 5.3, acVibDelay: .28, acAttack: .08, acRelease: .14,
  }),
  design(STRINGS, "Cello", "Solocello mit vollem Korpus und breitem Vibrato.", {
    acLevel: 0, acModel: model("Bowed string"), acBody: body("Cello"), acPressure: .55, acSpeed: .5, acPosition: .14, acBright: .45, acNoise: .22,
    acVibrato: 18, acVibRate: 5.1, acVibDelay: .3, acAttack: .09, acRelease: .18,
  }),
  design(STRINGS, "Kontrabass", "Kontrabass: tiefer Korpus, langsamer Bogen.", {
    acLevel: -.5, acModel: model("Bowed string"), acBody: body("Double bass"), acPressure: .6, acSpeed: .45, acPosition: .16, acBright: .4, acNoise: .25,
    acVibrato: 12, acVibRate: 4.8, acVibDelay: .4, acAttack: .12, acRelease: .25,
  }),
  design(STRINGS, "Streichersektion", "Vier Celli im Stereobild, leicht verstimmt und versetzt.", {
    acLevel: -1.5, acModel: model("Bowed string"), acBody: body("Cello"), acPressure: .5, acSpeed: .5, acPosition: .15, acBright: .45, acNoise: .2,
    acVibrato: 14, acVibRate: 5.2, acVibDelay: .35, acAttack: .25, acRelease: .4, acEnsemble: 3, acDetune: 10, acWidth: .9,
  }),
  design(STRINGS, "Tremolo-Streicher", "Bogentremolo in Sechzehnteln zum Tempo, vier Spieler.", {
    acLevel: 3.5, acModel: model("Bowed string"), acBody: body("Viola"), acArtic: artic("Tremolo"), acTremRate: 4, acPressure: .55, acSpeed: .6, acPosition: .1,
    acBright: .55, acNoise: .3, acVibrato: 6, acAttack: .05, acRelease: .15, acEnsemble: 3, acDetune: 12, acWidth: .9,
  }),
  design(STRINGS, "Pizzicato", "Gezupftes Cello.", {
    acLevel: 3.5, acModel: model("Bowed string"), acBody: body("Cello"), acArtic: artic("Pluck / Strike"), acPosition: .2, acBright: .45, acDecay: .45, acVibrato: 0,
  }),
  design(STRINGS, "Col legno", "Mit dem Holz des Bogens geschlagen: trocken und perkussiv.", {
    acLevel: 5, acModel: model("Bowed string"), acBody: body("Violin"), acArtic: artic("Knock"), acPosition: .1, acBright: .7, acDecay: .35, acVibrato: 0,
  }),
  design(WINDS, "Klarinette", "Zylindrische Bohrung: hohl, ungerade Obertöne.", {
    acLevel: 0, acModel: model("Reed"), acBore: 0, acBody: body("None"), acPressure: .55, acReed: .5, acBright: .5, acNoise: .2,
    acVibrato: 4, acVibRate: 5, acVibDelay: .5, acAttack: .05, acRelease: .06,
  }),
  design(WINDS, "Bassklarinette", "Dunkel und holzig, eine Oktave tiefer gedacht.", {
    acLevel: 0, acModel: model("Reed"), acBore: 0, acBody: body("None"), acPressure: .6, acReed: .4, acBright: .35, acNoise: .25,
    acVibrato: 3, acAttack: .06, acRelease: .08,
  }),
  design(WINDS, "Saxophon", "Konische Bohrung: alle Obertöne, kräftiges Vibrato.", {
    acLevel: -1.5, acModel: model("Reed"), acBore: 1, acPosition: .2, acBody: body("None"), acPressure: .6, acReed: .55, acBright: .6, acNoise: .25,
    acVibrato: 20, acVibRate: 5.5, acVibDelay: .35, acAttack: .04, acRelease: .06,
  }),
  design(WINDS, "Bariton-Growl", "Baritonsax mit Growl und Verzerrung.", {
    acLevel: -9.5, acModel: model("Reed"), acBore: 1, acPosition: .25, acBody: body("None"), acPressure: .75, acReed: .6, acBright: .55, acNoise: .3,
    acGrowl: .55, acVibrato: 8, acAttack: .03, acRelease: .05, acDrive: .35,
  }),
  design(WINDS, "Querflöte", "Luftstrahl über offener Röhre, hauchig.", {
    acLevel: -.5, acModel: model("Flute"), acBody: body("None"), acPressure: .5, acJet: .5, acBright: .5, acNoise: .3,
    acVibrato: 14, acVibRate: 5.2, acVibDelay: .3, acAttack: .06, acRelease: .06,
  }),
  design(WINDS, "Bambusflöte", "Viel Atem, weiches Überblasen, langsames Vibrato.", {
    acLevel: .5, acModel: model("Flute"), acBody: body("None"), acPressure: .45, acJet: .42, acBright: .35, acNoise: .6,
    acVibrato: 22, acVibRate: 4.2, acVibDelay: .5, acAttack: .12, acRelease: .1,
  }),
  design(WINDS, "Trompete", "Offene Trompete: Lippenspannung auf dem Ton.", {
    acLevel: 0, acModel: model("Brass"), acBody: body("None"), acPressure: .6, acLip: 0, acBright: .55, acNoise: .1,
    acVibrato: 6, acVibRate: 5.5, acVibDelay: .4, acAttack: .03, acRelease: .05,
  }),
  design(WINDS, "Gedämpfte Trompete", "Mit Straight-Dämpfer: nasal und schmal.", {
    acLevel: 2.5, acModel: model("Brass"), acBody: body("None"), acPressure: .6, acLip: 0, acMute: .7, acBright: .5, acNoise: .1,
    acVibrato: 5, acAttack: .03, acRelease: .05,
  }),
  design(WINDS, "Posaune", "Weites, warmes Blech.", {
    acLevel: 1.5, acModel: model("Brass"), acBody: body("None"), acPressure: .55, acLip: 0, acBright: .4, acNoise: .08,
    acVibrato: 4, acAttack: .05, acRelease: .08,
  }),
  design(WINDS, "Bläsersatz", "Drei Blechbläser, breit gestellt.", {
    acLevel: -1.5, acModel: model("Brass"), acBody: body("None"), acPressure: .62, acLip: 0, acBright: .5, acNoise: .1,
    acVibrato: 5, acAttack: .04, acRelease: .08, acEnsemble: 2, acDetune: 8, acWidth: .85,
  }),
  design(ODD, "Klangschale", "Gestrichene Klangschale mit schwebenden Doppelmoden.", {
    acLevel: 1, acModel: model("Bowed metal"), acMaterial: metal("Singing bowl"), acBody: body("None"), acPressure: .45, acSpeed: .45, acPosition: .3,
    acBright: .5, acDecay: .7, acNoise: .1, acVibrato: 0, acAttack: .6, acRelease: .5,
  }),
  design(ODD, "Weinglas", "Mit nassem Finger gerieben: reiner, schwebender Ton.", {
    acLevel: 1.5, acModel: model("Bowed metal"), acMaterial: metal("Wine glass"), acBody: body("None"), acPressure: .3, acSpeed: .4, acPosition: .2,
    acBright: .6, acDecay: .6, acNoise: .15, acVibrato: 0, acAttack: .8, acRelease: .4,
  }),
  design(ODD, "Glasharmonika", "Rotierende Glasschalen.", {
    acLevel: -1, acModel: model("Bowed metal"), acMaterial: metal("Glass harmonica"), acBody: body("None"), acPressure: .35, acSpeed: .5, acPosition: .25,
    acBright: .55, acDecay: .55, acNoise: .08, acVibrato: 4, acAttack: .3, acRelease: .4,
  }),
  design(ODD, "Gestrichenes Becken", "Bogen am Beckenrand: kreischend und schwebend.", {
    acLevel: -2, acModel: model("Bowed metal"), acMaterial: metal("Cymbal"), acBody: body("None"), acPressure: .65, acSpeed: .6, acPosition: .45,
    acBright: .7, acDecay: .6, acNoise: .2, acVibrato: 0, acAttack: .4, acRelease: .6,
  }),
  design(ODD, "Gestrichenes Vibraphon", "Bogen am Klangstab: fast reiner Sinus mit Oberton.", {
    acLevel: .5, acModel: model("Bowed metal"), acMaterial: metal("Vibraphone bar"), acBody: body("None"), acPressure: .45, acSpeed: .5, acPosition: .3,
    acBright: .5, acDecay: .6, acNoise: .08, acVibrato: 0, acAttack: .25, acRelease: .5,
  }),
  design(ODD, "Singende Säge", "Fast reiner Ton mit weitem, langsamen Vibrato.", {
    acLevel: -.5, acModel: model("Bowed metal"), acMaterial: metal("Saw blade"), acBody: body("None"), acPressure: .4, acSpeed: .5, acPosition: .2,
    acBright: .45, acDecay: .5, acNoise: .1, acVibrato: 35, acVibRate: 5.8, acVibDelay: .2, acAttack: .3, acRelease: .3,
  }),
  design(ODD, "Waterphone", "Gestrichene Stäbe über Wasser: der Ton schwankt.", {
    acLevel: 1, acModel: model("Bowed metal"), acMaterial: metal("Waterphone"), acBody: body("None"), acPressure: .55, acSpeed: .55, acPosition: .35,
    acBright: .6, acDecay: .7, acNoise: .15, acVibrato: 40, acVibRate: 2.2, acVibDelay: 0, acAttack: .5, acRelease: .8,
  }),
  design(ODD, "Präpariertes Piano", "Gehämmerte Saite mit Schraube: gongartig, nach John Cage.", {
    acLevel: -1.5, acModel: model("Prepared string"), acArtic: artic("Pluck / Strike"), acPrep: prep("Bolt"), acPrepAmount: .6, acPrepPos: .27,
    acBody: body("Soundboard"), acBodyMix: .6, acPressure: .6, acPosition: .12, acBright: .55, acDecay: .6, acVibrato: 0,
  }),
  design(ODD, "Gummikeil", "Mit Radiergummi gedämpft: dumpf und trotzdem tonal.", {
    acLevel: -.5, acModel: model("Prepared string"), acArtic: artic("Pluck / Strike"), acPrep: prep("Rubber"), acPrepAmount: .6, acPrepPos: .2,
    acBody: body("Soundboard"), acBodyMix: .6, acPressure: .65, acPosition: .12, acBright: .45, acDecay: .5, acVibrato: 0,
  }),
  design(ODD, "Schnarrsaite", "Lose Mutter auf der Saite: scheppert, solange sie laut ist.", {
    acLevel: .5, acModel: model("Prepared string"), acArtic: artic("Pluck / Strike"), acPrep: prep("Rattle"), acPrepAmount: .6, acPrepPos: .35,
    acBody: body("Guitar"), acBodyMix: .6, acPressure: .7, acPosition: .15, acBright: .6, acDecay: .55, acVibrato: 0,
  }),
  design(ODD, "Papier-Sitar", "Papier auf der Saite: summender Sitar-Klang.", {
    acLevel: 0, acModel: model("Prepared string"), acArtic: artic("Knock"), acPrep: prep("Paper"), acPrepAmount: .55, acPrepPos: .1,
    acBody: body("Guitar"), acBodyMix: .5, acPressure: .6, acPosition: .18, acBright: .65, acDecay: .65, acVibrato: 0,
  }),
  design(ODD, "E-Bow-Drone", "Magnetisch angeregte Saite mit Schraube: endloser, metallischer Ton.", {
    acLevel: -1, acModel: model("Prepared string"), acArtic: artic("Legato"), acPrep: prep("Bolt"), acPrepAmount: .35, acPrepPos: .3,
    acBody: body("Steel pipe"), acBodyMix: .4, acPressure: .55, acPosition: .2, acBright: .5, acDecay: .7, acVibrato: 0, acAttack: .8, acRelease: .6,
  }),
  design(TECHNO, "Industrie-Cello", "Sul ponticello mit hohem Bogendruck, verzerrt im Ölfass.", {
    acLevel: -11.5, acModel: model("Bowed string"), acBody: body("Oil drum"), acBodyMix: .7, acPressure: .8, acSpeed: .65, acPosition: .05, acBright: .75, acNoise: .45,
    acVibrato: 6, acAttack: .04, acRelease: .2, acEnsemble: 1, acDetune: 14, acWidth: .9, acDrive: .55, acDriveType: 0,
  }),
  design(TECHNO, "Kratzbass", "Kontrabass mit zu viel Druck und zu wenig Tempo: raues Kratzen.", {
    acLevel: -6.5, acModel: model("Bowed string"), acBody: body("Double bass"), acPressure: .95, acSpeed: .3, acPosition: .08, acBright: .6, acNoise: .6,
    acVibrato: 0, acAttack: .02, acRelease: .1, acDrive: .45, acDriveType: 1,
  }),
  design(TECHNO, "Tremolo-Säge", "Sechzehntel-Tremolo auf Metall, hart verzerrt.", {
    acLevel: 6.5, acModel: model("Bowed metal"), acMaterial: metal("Girder"), acArtic: artic("Tremolo"), acTremRate: 2, acBody: body("Steel pipe"), acBodyMix: .5,
    acPressure: .7, acSpeed: .7, acPosition: .35, acBright: .7, acDecay: .4, acNoise: .2, acVibrato: 0, acAttack: .02, acRelease: .2,
    acDrive: .6, acDriveType: 1,
  }),
  design(TECHNO, "Blech-Stab", "Kurzer, verzerrter Bläserstoß für Offbeats.", {
    acLevel: -1.5, acModel: model("Brass"), acArtic: artic("Staccato"), acBody: body("None"), acPressure: .85, acLip: 0, acBright: .7, acNoise: .15,
    acGrowl: .3, acVibrato: 0, acAttack: .01, acRelease: .05, acEnsemble: 2, acDetune: 12, acWidth: .9, acDrive: .5, acDriveType: 1,
  }),
  design(TECHNO, "Schreiflöte", "Überblasene Flöte mit Flatterzunge und Fold-Verzerrung.", {
    acLevel: -12.5, acModel: model("Flute"), acBody: body("None"), acPressure: .85, acJet: .9, acBright: .7, acNoise: .5, acGrowl: .5,
    acVibrato: 0, acAttack: .02, acRelease: .05, acDrive: .5, acDriveType: 2,
  }),
  design(TECHNO, "Gong-Drone", "E-Bow-Saite mit Schraube im Stahlrohr, breit und dunkel.", {
    acLevel: -7, acModel: model("Prepared string"), acArtic: artic("Legato"), acPrep: prep("Bolt"), acPrepAmount: .7, acPrepPos: .23,
    acBody: body("Steel pipe"), acBodyMix: .6, acPressure: .7, acPosition: .2, acBright: .4, acDecay: .8, acVibrato: 0, acAttack: 1.2, acRelease: 1,
    acEnsemble: 1, acDetune: 8, acWidth: 1, acDrive: .3,
  }),
];
export const acousticDesignValues = (index: number): Partial<Record<AcousticParam, number>> => {
  const values: Partial<Record<AcousticParam, number>> = {};
  for (const key of KEYS) values[key] = ACOUSTIC_DESIGNS[index].values[key] ?? ACOUSTIC_DEFAULTS[key];
  return values;
};
export function matchingAcousticDesign(p: Patch) {
  return ACOUSTIC_DESIGNS.findIndex((_, index) => {
    const values = acousticDesignValues(index);
    return KEYS.every((key) => Math.abs(p[key] - values[key]!) < 1e-6);
  });
}

/** Random variation around the current sound; the model, its material,
 * preparation and bore stay, so the instrument keeps its identity. */
export function randomizeAcoustic(p: Patch): Partial<Patch> {
  const result: Partial<Patch> = {};
  const keep: readonly AcousticParam[] = ["acModel", "acMaterial", "acPrep", "acBore", "acLevel"];
  for (const key of KEYS) {
    if (keep.includes(key)) continue;
    const { range: [min, max, initial], options, unit } = AC_CONTROLS[key] as ElektronControl;
    const spread = .35;
    if (options) result[key] = Math.random() < spread / 2 ? Math.floor(Math.random() * options.length) : p[key];
    else if (min > 0 && unit === "time")
      result[key] = Math.max(min, Math.min(max, p[key] * 2 ** ((Math.random() * 2 - 1) * spread * 1.6)));
    else result[key] = Math.max(min, Math.min(max, p[key] + (min + Math.random() * (max - min) - initial) * spread * .6));
  }
  return result;
}

/** Ensemble players of a patch. */
export const acousticPlayers = (p: Patch) => 1 + Math.max(0, Math.min(3, Math.round(p.acEnsemble)));

/** One factory preset per sound design. */
export function makeAcousticSoundBank(make: (recipe: Partial<Patch>) => Patch): Patch[] {
  return ACOUSTIC_DESIGNS.map(({ name }, index) => make({
    name: "ACOUSTIC · " + name, engine: "acoustic", level: .7, mods: [],
    ...ACOUSTIC_VOICE,
    ...acousticDesignValues(index),
  }));
}
