import { choice, ctl, pct, time } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";
import type { Patch } from "./model";

/* Keys: keyboard instruments. The Salamander grand and the upright piano play
   recordings of real instruments (grand.ts); every other model computes its
   sound:

   - Electric pianos. Tine piano: a hammered tine (a clamped bar with a fast
     decaying "bell" mode) in front of an electromagnetic pickup whose
     nonlinear flux turns a hard stroke into bark. Reed piano: a hammered
     steel reed in an electrostatic pickup, which growls when played hard.
     Clavinet: a string struck by a tangent and read by two pickups whose
     positions comb the spectrum; the yarn damps it on release.
   - Organs. Tonewheel organ: nine drawbars of free-running sine wheels with
     key click, crosstalk, percussion (single trigger, as on the original),
     scanner vibrato and chorus. Transistor organ: divide-down square and
     saw ranks through voicing filters. Pipe organ: flue and reed pipes with
     their speech (chiff), wind and slow onset. Reed organ: free reeds on a
     bellows: harmonium, accordion with musette tuning, bandoneon.
   - Plucked and struck. Harpsichord: quills pluck one or two strings
     (8′, 8′ + 8′, 8′ + 4′, lute stop). Mallet keys: celesta, toy piano,
     glockenspiel and music box as struck or plucked modes.
   - Acoustic piano: one to three strings per key (detuned, so they beat),
     stiff (their partials stretch, allpass dispersion), struck by a felt
     hammer that gets harder the faster it moves, excited through a modelled
     soundboard (commuted synthesis), with dampers, una corda and a pedal
     resonance of the strings that share the note's partials.

   A rotary speaker (horn and drum, accelerating and braking), tremolo and
   auto-pan follow every model; their rotors and LFOs are shared by all
   voices of a track, as one speaker and one amplifier would be. Drawbars,
   rotor speed and tremolo are continuous and can be modulated while a
   chord is held (mod wheel to switch the rotor). */

export const KEYS_MODELS = ["Tine piano", "Reed piano", "Clavinet", "Tonewheel organ", "Transistor organ", "Pipe organ", "Reed organ",
  "Harpsichord", "Mallet keys", "Acoustic piano", "Salamander grand", "Upright piano"] as const;
/** The recorded pianos, see grand.ts. */
export const GRAND_MODEL = 10;
export const UPRIGHT_MODEL = 11;
export const RECORDED_MODELS = [GRAND_MODEL, UPRIGHT_MODEL] as const;
export type RecordedModel = (typeof RECORDED_MODELS)[number];
/** The recorded piano a model number stands for. */
export const recordedModel = (model: number) => RECORDED_MODELS.find((recorded) => recorded === Math.round(model));
/** The menu starts with the recorded pianos. Their places in KEYS_MODELS stay
 * the last ones: patches and locks store the position. */
const MODEL_ORDER = [...RECORDED_MODELS, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
export const KEYS_PIANOS = ["Grand", "Upright", "Honky-tonk", "Felt"] as const;
export const KEYS_MALLETS = ["Celesta", "Toy piano", "Glockenspiel", "Music box"] as const;
export const KEYS_REGISTERS = ["8′", "8′ + 8′", "8′ + 4′", "Lute"] as const;
export const KEYS_STOPS = ["Flute", "Principal", "String", "Reed"] as const;
export const KEYS_PICKUPS = ["Neck", "Bridge", "Both", "Both inverted"] as const;
export const KEYS_SCANNER = ["Off", "V1", "V2", "V3", "C1", "C2", "C3"] as const;
/** Drawbar footages and their frequency ratio to the played note. */
export const KEYS_FOOTAGES = ["16′", "5⅓′", "8′", "4′", "2⅔′", "2′", "1⅗′", "1⅓′", "1′"] as const;
export const KEYS_RATIOS = [.5, 1.5, 1, 2, 3, 4, 5, 6, 8] as const;
export const KEYS_ROTOR = ["Stop", "Slow", "Fast"] as const;

const drawbar = (index: number, initial: number) => ctl(`Drawbar ${KEYS_FOOTAGES[index]}`, [0, 8, initial], "number");

export const KY_CONTROLS = {
  // Model and playing
  kyModel: { ...choice("Model", KEYS_MODELS), order: MODEL_ORDER },
  kyTone: pct("Tone", .5),
  kyHardness: pct("Hardness", .5),
  // Read only when a key is struck: sampled at the trig like a choice, so a
  // route such as Velocity → Bell acts on the attack it shapes.
  kyVelocity: ctl("Velocity", [0, 1, .7], undefined, true),
  kyDecay: pct("Decay", .5),
  kyRelease: time("Release", .1, 4, .005),
  kyNoise: pct("Mechanics", .3),
  // Electric pianos and clavinet
  kyPickup: pct("Pickup", .5),
  kyBell: ctl("Bell", [0, 1, .5], undefined, true),
  kyPickups: choice("Pickups", KEYS_PICKUPS, 2),
  kyMute: pct("Mute", 0),
  // Harpsichord, mallets, piano
  kyRegister: choice("Register", KEYS_REGISTERS),
  kyMallet: choice("Instrument", KEYS_MALLETS),
  kyPiano: choice("Piano", KEYS_PIANOS),
  kyResonance: pct("Resonance", .3),
  kyUnaCorda: pct("Una corda", 0),
  // Organs: drawbars (footages), percussion, click, vibrato
  kyDb1: drawbar(0, 8), kyDb2: drawbar(1, 8), kyDb3: drawbar(2, 8), kyDb4: drawbar(3, 0), kyDb5: drawbar(4, 0),
  kyDb6: drawbar(5, 0), kyDb7: drawbar(6, 0), kyDb8: drawbar(7, 0), kyDb9: drawbar(8, 0),
  kyPerc: choice("Percussion", ["Off", "2nd", "3rd"]),
  kyPercDecay: choice("Percussion decay", ["Fast", "Slow"]),
  kyPercVolume: choice("Percussion volume", ["Normal", "Soft"]),
  kyClick: pct("Key click", .4),
  kyLeak: pct("Leakage", .15),
  kyScanner: choice("Vibrato / chorus", KEYS_SCANNER),
  kyStop: choice("Stop", KEYS_STOPS, 1),
  kyChiff: pct("Chiff", .3),
  kyPressure: pct("Wind", .6),
  kyDetune: ctl("Detune", [0, 40, 2], "cents"),
  // Recorded pianos. Size, felt, stretch and pedal are read when a key is struck.
  kyColor: ctl("Size", [-1, 1, 0], undefined, true),
  kyFelt: ctl("Felt", [0, 1, 0], undefined, true),
  kyLid: pct("Lid", 1),
  kyDistance: pct("Distance", 0),
  kyStretch: ctl("Stretch", [0, 1, .5], undefined, true),
  kyPedal: ctl("Pedal", [0, 1, 0], undefined, true),
  kyPedalMode: choice("Pedal mode", ["Hold", "Renew"]),
  // Tremolo and rotary speaker
  kyTrem: pct("Tremolo", 0),
  kyTremRate: ctl("Tremolo rate", [.5, 12, 5], "number"),
  kyTremMode: choice("Tremolo mode", ["Tremolo", "Auto-pan"]),
  kyRotary: choice("Rotary speaker", ["Off", "On"]),
  kyRotor: ctl("Rotor speed", [0, 2, 1], "number"),
  kyRotorMix: pct("Horn / drum", .5),
  // Output
  kyWidth: pct("Width", .5),
  kyDrive: pct("Drive", 0),
  kyDriveType: choice("Drive type", ["Soft", "Hard", "Fold"]),
  kyLevel: ctl("Level", [-24, 12, 0], "db"),
} satisfies Record<string, ElektronControl>;
export type KeysParam = keyof typeof KY_CONTROLS;
const KEYS = Object.keys(KY_CONTROLS) as KeysParam[];

export const KEYS_MACHINE = {
  name: "Keys",
  pages: [
    ["kyModel", "kyTone", "kyHardness", "kyVelocity", "kyDecay", "kyRelease", "kyNoise", "kyPickup"],
    ["kyBell", "kyPickups", "kyMute", "kyRegister", "kyMallet", "kyPiano", "kyResonance", "kyUnaCorda"],
    ["kyDb1", "kyDb2", "kyDb3", "kyDb4", "kyDb5", "kyDb6", "kyDb7", "kyDb8"],
    ["kyDb9", "kyPerc", "kyPercDecay", "kyPercVolume", "kyClick", "kyLeak", "kyScanner", "kyStop"],
    ["kyChiff", "kyPressure", "kyDetune", "kyTrem", "kyTremRate", "kyTremMode", "kyRotary", "kyRotor"],
  ],
  advanced: ["kyRotorMix", "kyWidth", "kyDrive", "kyDriveType", "kyLevel"],
  // The recorded pianos have no worklet: these are not parameters of the Keys processor.
  native: ["kyColor", "kyFelt", "kyLid", "kyDistance", "kyStretch", "kyPedal", "kyPedalMode"],
  stereo: true,
} as const satisfies { name: string; pages: readonly (readonly KeysParam[])[]; advanced: readonly KeysParam[]; native: readonly KeysParam[]; stereo: boolean };
/** The controls the recorded pianos answer to. */
export const GRAND_CONTROLS: ReadonlySet<string> = new Set<KeysParam>(["kyModel", "kyTone", "kyHardness", "kyVelocity", "kyDecay", "kyRelease", "kyNoise",
  "kyResonance", "kyUnaCorda", "kyDetune", "kyColor", "kyFelt", "kyLid", "kyDistance", "kyStretch", "kyPedal", "kyPedalMode", "kyWidth", "kyDrive", "kyDriveType", "kyLevel"]);
const GRAND_ONLY: ReadonlySet<string> = new Set<KeysParam>(KEYS_MACHINE.native);
/** Whether a Keys model answers to a control: the recorded pianos to their own
 * ones, the others to everything but those. */
export const keysControl = (model: number, id: string) => recordedModel(model) ? GRAND_CONTROLS.has(id) : !GRAND_ONLY.has(id);
/** The recorded piano a sound plays. */
export const recordedPiano = (p: Patch) => p.engine === "keys" ? recordedModel(p.kyModel) : undefined;

/* Mallet keys: modes as frequency ratio, T60 in seconds at A4 and decay 0.5,
   and level at the hammer. Bars and tines follow the free and the clamped
   bar (1 : 2.76 : 5.40, 1 : 6.27 : 17.55); the glockenspiel's bars are
   tuned closer, the celesta's resonator box carries its fundamental. */
type Mode = readonly [number, number, number];
export const KEYS_MALLET_MODES: readonly (readonly Mode[])[] = [
  [[1, 1.8, 1], [2.756, .45, .16], [5.404, .2, .06], [8.933, .1, .025]],
  [[1, 1.1, 1], [6.267, .32, .45], [17.55, .1, .2], [3.42, .25, .12]],
  [[1, 3.2, 1], [2.71, 1.1, .32], [5.15, .55, .16], [8.43, .3, .08]],
  [[1, 1.9, 1], [6.267, .45, .3], [17.55, .14, .1]],
];
export const KEYS_MALLET_COUNT = 4;

/** Lowest pitch the models play; delay lines are sized for it. */
export const KEYS_LOWEST_HZ = 20;

export const KEYS_DEFAULTS = Object.fromEntries(KEYS.map((key) => [key, KY_CONTROLS[key].range[2]])) as Record<KeysParam, number>;
/** The track's voice: the instruments shape their own onset and tail (the
 * dampers, a ringing glockenspiel), so the track's envelope stays open. So
 * does its filter: a highpass left from the sound before would mute them. */
export const KEYS_VOICE = {
  filterType: "lowpass", baseWidthEnabled: 0, cutoff: 20000, resonance: .707, drive: 0, filterAmount: 0, noise: 0, sub: 0, unison: 1,
  attack: .001, decay: .3, sustain: 1, release: 4,
  ampHold: .001, ampAttackCurve: 0, ampDecayCurve: 0, ampReleaseCurve: 0,
} satisfies Partial<Patch>;

type Design = { name: string; group: string; description: string; values: Partial<Record<KeysParam, number>> };
const design = (group: string, name: string, description: string, values: Design["values"]): Design => ({ name, group, description, values });
const model = (name: (typeof KEYS_MODELS)[number]) => KEYS_MODELS.indexOf(name);
/** Drawbars as written on the organ, "88 8000 000". */
const bars = (setting: string): Partial<Record<KeysParam, number>> => {
  const digits = setting.replace(/\s/g, "");
  return Object.fromEntries([...digits].map((digit, i) => [`kyDb${i + 1}`, +digit]));
};
const GRAND = "Salamander-Flügel", UPRIGHT = "Klavier, aufgenommen", EP = "E-Pianos", ORGAN = "Orgeln", STRUCK = "Cembalo & Glocken", PIANO = "Klavier, berechnet", TECHNO = "Techno / House";
/** Sound designs (Klangentwürfe). Each is complete: unlisted controls take their defaults. */
export const KEYS_DESIGNS: readonly Design[] = [
  design(GRAND, "Konzertflügel natur", "Die Aufnahme, wie sie ist: offener Deckel, nah mikrofoniert, natürlich gestimmt.", {
    kyModel: GRAND_MODEL, kyVelocity: 1, kyRelease: .16, kyNoise: .5, kyResonance: .5, kyDetune: 0, kyStretch: 1, kyDistance: 0, kyLevel: -1, kyWidth: .67,
  }),
  design(GRAND, "Studio nah", "Trocken und direkt über den Saiten: für dichte Mixe, gestimmt wie die Synths.", {
    kyModel: GRAND_MODEL, kyTone: .54, kyVelocity: .9, kyRelease: .12, kyNoise: .45, kyResonance: .35, kyDetune: 0, kyStretch: .3, kyDistance: 0, kyWidth: .55,
  }),
  design(GRAND, "Konzertsaal", "Aus dem Publikum gehört: Abstand, Raum, lange Töne.", {
    kyModel: GRAND_MODEL, kyVelocity: 1, kyDecay: .55, kyRelease: .2, kyNoise: .25, kyResonance: .55, kyDetune: 0, kyStretch: 1, kyDistance: .65, kyWidth: .5, kyLevel: 1,
  }),
  design(GRAND, "Pop-Flügel hell", "Harte Hämmer, viel Glanz und breites Bild.", {
    kyModel: GRAND_MODEL, kyTone: .64, kyHardness: .72, kyVelocity: .75, kyRelease: .12, kyNoise: .35, kyResonance: .3, kyDetune: 0, kyStretch: .5, kyDistance: 0, kyWidth: .85, kyDrive: .1, kyLevel: -4,
  }),
  design(GRAND, "Jazz-Club", "Halb geschlossener Deckel, weicher Anschlag, kleiner Raum.", {
    kyModel: GRAND_MODEL, kyTone: .46, kyHardness: .42, kyVelocity: 1, kyRelease: .14, kyNoise: .6, kyResonance: .45, kyDetune: 1.5, kyStretch: .8, kyLid: .45, kyDistance: .3, kyWidth: .4, kyLevel: 2.5,
  }),
  design(GRAND, "Nocturne", "Una corda und Pedal, das mit jeder Harmonie neu greift: weich und singend.", {
    kyModel: GRAND_MODEL, kyTone: .45, kyHardness: .4, kyVelocity: 1, kyDecay: .55, kyRelease: .2, kyNoise: .4, kyResonance: .6, kyUnaCorda: .8, kyDetune: 0, kyStretch: 1,
    kyLid: .8, kyDistance: .3, kyPedal: 1, kyPedalMode: 1, kyLevel: 4,
  }),
  design(GRAND, "Offenes Pedal", "Alle Dämpfer gehoben: die Töne fließen ineinander, die Saiten singen mit.", {
    kyModel: GRAND_MODEL, kyTone: .48, kyVelocity: 1, kyRelease: .2, kyNoise: .4, kyResonance: .85, kyDetune: 0, kyStretch: 1, kyDistance: .3, kyPedal: 1, kyLevel: 1, kyWidth: .67,
  }),
  design(GRAND, "Filz-Flügel", "Filzstreifen zwischen Hammer und Saiten, nah aufgenommen, mit hörbarer Mechanik.", {
    kyModel: GRAND_MODEL, kyTone: .48, kyHardness: .35, kyVelocity: .8, kyRelease: .22, kyNoise: .9, kyResonance: .5, kyFelt: .65, kyDetune: 1, kyStretch: .8,
    kyLid: .9, kyDistance: 0, kyWidth: .55, kyLevel: 0,
  }),
  design(GRAND, "Großer dunkler Flügel", "Längere Saiten, größerer Resonanzboden: tief, rund, lang ausklingend.", {
    kyModel: GRAND_MODEL, kyColor: .7, kyTone: .46, kyHardness: .48, kyVelocity: 1, kyDecay: .6, kyRelease: .24, kyNoise: .4, kyResonance: .6, kyDetune: 0, kyStretch: .8,
    kyDistance: .2, kyWidth: .55, kyLevel: -1,
  }),
  design(GRAND, "Stutzflügel", "Kleiner Flügel mit zugeklapptem Deckel: kerniger, kürzer, etwas nasal.", {
    kyModel: GRAND_MODEL, kyColor: -.75, kyTone: .56, kyHardness: .55, kyVelocity: .9, kyDecay: .4, kyRelease: .12, kyNoise: .6, kyResonance: .3, kyDetune: 2.5, kyStretch: .7,
    kyLid: .3, kyDistance: .2, kyWidth: .35, kyLevel: 1.5,
  }),
  design(GRAND, "Saloon", "Lange nicht gestimmt, harte Hämmer: Ragtime und Honky-Tonk.", {
    kyModel: GRAND_MODEL, kyColor: -.45, kyTone: .56, kyHardness: .7, kyVelocity: .7, kyDecay: .42, kyRelease: .12, kyNoise: .7, kyResonance: .25, kyDetune: 16, kyStretch: .5,
    kyLid: .5, kyDistance: .2, kyWidth: .4, kyLevel: -.5,
  }),
  design(GRAND, "House-Piano", "Hart, hell, knapp und fast mono: Akkorde für die Tanzfläche.", {
    kyModel: GRAND_MODEL, kyTone: .68, kyHardness: .85, kyVelocity: .45, kyDecay: .4, kyRelease: .06, kyNoise: .15, kyResonance: .1, kyDetune: 0, kyStretch: 0,
    kyDistance: 0, kyWidth: .25, kyDrive: .3, kyLevel: -3,
  }),
  design(GRAND, "Lo-Fi-Kassette", "Dunkel, leicht verstimmt und gesättigt, mit Filz und Mechanik.", {
    kyModel: GRAND_MODEL, kyTone: .34, kyHardness: .4, kyVelocity: .7, kyDecay: .45, kyRelease: .18, kyNoise: .8, kyResonance: .4, kyFelt: .3, kyDetune: 7, kyStretch: .5,
    kyLid: .5, kyDistance: 0, kyWidth: .3, kyDrive: .4, kyLevel: -1,
  }),
  design(UPRIGHT, "Klavier natur", "Das aufgenommene Klavier, wie es ist: nah, holzig, natürlich gestimmt.", {
    kyModel: UPRIGHT_MODEL, kyVelocity: 1, kyRelease: .2, kyNoise: .5, kyResonance: .5, kyDetune: 0, kyStretch: 1, kyDistance: 0, kyWidth: .67, kyLevel: -2,
  }),
  design(UPRIGHT, "Studio-Klavier", "Trocken, aufgeräumt und gestimmt wie die Synths: sitzt sofort im Mix.", {
    kyModel: UPRIGHT_MODEL, kyTone: .62, kyVelocity: .85, kyRelease: .13, kyNoise: .3, kyResonance: .3, kyDetune: 0, kyStretch: .3, kyDistance: 0, kyWidth: .5, kyHardness: .58, kyLevel: -1,
  }),
  design(UPRIGHT, "Wohnzimmer", "Deckel zu, ein paar Schritte entfernt, ein bisschen Mechanik: wie zu Hause.", {
    kyModel: UPRIGHT_MODEL, kyTone: .52, kyVelocity: 1, kyRelease: .22, kyNoise: .7, kyResonance: .5, kyDetune: 1.5, kyStretch: .9, kyLid: .35, kyDistance: .5, kyWidth: .5, kyLevel: 1,
  }),
  design(UPRIGHT, "Moderator-Filz", "Das mittlere Pedal: Filz vor den Saiten, ganz nah, man hört die Tasten.", {
    kyModel: UPRIGHT_MODEL, kyTone: .5, kyHardness: .4, kyVelocity: .8, kyRelease: .26, kyNoise: .95, kyResonance: .55, kyFelt: .7, kyDetune: 1.2, kyStretch: .8, kyDistance: 0, kyWidth: .6, kyLevel: -1.5,
  }),
  design(UPRIGHT, "Balladen-Klavier", "Weich gespielt, das Pedal greift mit jeder Harmonie neu.", {
    kyModel: UPRIGHT_MODEL, kyTone: .47, kyHardness: .42, kyVelocity: 1, kyDecay: .56, kyRelease: .22, kyNoise: .4, kyResonance: .65, kyUnaCorda: .5, kyDetune: 0, kyStretch: 1,
    kyLid: .85, kyDistance: .25, kyPedal: 1, kyPedalMode: 1, kyWidth: .67, kyLevel: 2,
  }),
  design(UPRIGHT, "Schwebende Saiten", "Pedal unten, etwas Abstand: Töne laufen ineinander, das ganze Klavier klingt mit.", {
    kyModel: UPRIGHT_MODEL, kyTone: .46, kyHardness: .42, kyVelocity: 1, kyDecay: .6, kyRelease: .25, kyNoise: .4, kyResonance: .9, kyFelt: .2, kyDetune: 0, kyStretch: 1,
    kyDistance: .45, kyPedal: 1, kyWidth: .75, kyLevel: 0,
  }),
  design(UPRIGHT, "Kneipenklavier", "Seit Jahren kein Stimmer im Haus: harte Hämmer, schwebende Saiten.", {
    kyModel: UPRIGHT_MODEL, kyColor: -.2, kyTone: .64, kyHardness: .75, kyVelocity: .7, kyDecay: .45, kyRelease: .16, kyNoise: .75, kyResonance: .3, kyDetune: 14, kyStretch: .7,
    kyLid: .7, kyDistance: .2, kyWidth: .45, kyLevel: -1.5,
  }),
  design(UPRIGHT, "Indie-Klavier", "Kräftig angeschlagen, etwas gesättigt, vorn im Bild.", {
    kyModel: UPRIGHT_MODEL, kyTone: .67, kyHardness: .7, kyVelocity: .7, kyRelease: .15, kyNoise: .45, kyResonance: .35, kyDetune: 3.5, kyStretch: .6, kyDistance: 0, kyWidth: .7, kyDrive: .22, kyLevel: -5,
  }),
  design(UPRIGHT, "Rave-Klavier", "Hart, hell, kurz und schmal: Akkordstiche für House und Breaks.", {
    kyModel: UPRIGHT_MODEL, kyTone: .8, kyHardness: .95, kyVelocity: .35, kyDecay: .38, kyRelease: .06, kyNoise: .1, kyResonance: .1, kyDetune: 0, kyStretch: 0, kyDistance: 0, kyWidth: .2, kyDrive: .32, kyLevel: -4,
  }),
  design(UPRIGHT, "Altes Tonband", "Dunkel, eiernd verstimmt und gesättigt, mit Filz und Klappern.", {
    kyModel: UPRIGHT_MODEL, kyTone: .36, kyHardness: .42, kyVelocity: .7, kyDecay: .46, kyRelease: .2, kyNoise: .85, kyResonance: .4, kyFelt: .35, kyDetune: 8, kyStretch: .6,
    kyLid: .5, kyDistance: .1, kyWidth: .25, kyDrive: .42, kyLevel: 0,
  }),
  design(EP, "Tine Classic", "Warmes Tine-E-Piano: runder Ton, bellt erst bei hartem Anschlag.", {
    kyModel: model("Tine piano"), kyTone: .45, kyHardness: .45, kyVelocity: .8, kyPickup: .45, kyBell: .45, kyDecay: .5, kyRelease: .12, kyNoise: .25,
  }),
  design(EP, "Tine Bark", "Nah am Tonabnehmer: knurrt und bellt schon bei mittlerem Anschlag.", {
    kyModel: model("Tine piano"), kyTone: .6, kyHardness: .7, kyVelocity: .9, kyPickup: .85, kyBell: .5, kyDecay: .45, kyRelease: .1, kyNoise: .3,
  }),
  design(EP, "Tine Bell", "Glockiger, heller Anschlag, weicher Körper: für Balladen.", {
    kyModel: model("Tine piano"), kyTone: .65, kyHardness: .6, kyVelocity: .7, kyPickup: .3, kyBell: .9, kyDecay: .6, kyRelease: .15, kyNoise: .2,
  }),
  design(EP, "Tine Stereo-Pan", "Suitcase-Art: das Signal wandert im Tempo des Tremolos zwischen links und rechts.", {
    kyModel: model("Tine piano"), kyTone: .5, kyHardness: .5, kyVelocity: .8, kyPickup: .5, kyBell: .5, kyRelease: .12,
    kyTrem: .65, kyTremRate: 4.2, kyTremMode: 1, kyWidth: .9,
  }),
  design(EP, "Tine Leslie", "Tine-E-Piano durch den Rotary-Speaker, langsam drehend.", {
    kyModel: model("Tine piano"), kyTone: .5, kyHardness: .55, kyPickup: .55, kyBell: .45, kyRelease: .12, kyRotary: 1, kyRotor: 1, kyWidth: .8,
  }),
  design(EP, "Reed Classic", "Reed-E-Piano: hölzern und nasal, knurrt bei hartem Anschlag.", {
    kyModel: model("Reed piano"), kyTone: .5, kyHardness: .5, kyVelocity: .8, kyPickup: .5, kyBell: .45, kyDecay: .45, kyRelease: .08, kyNoise: .3,
  }),
  design(EP, "Reed Tremolo", "Mit dem typischen Amp-Tremolo.", {
    kyModel: model("Reed piano"), kyTone: .5, kyHardness: .5, kyVelocity: .8, kyPickup: .5, kyBell: .45, kyRelease: .08, kyTrem: .55, kyTremRate: 5.6,
  }),
  design(EP, "Reed Growl", "Hart angeschlagen und angezerrt: rau für Soul und Rock.", {
    kyModel: model("Reed piano"), kyTone: .6, kyHardness: .7, kyVelocity: .9, kyPickup: .9, kyBell: .55, kyRelease: .08, kyDrive: .35, kyLevel: -5,
  }),
  design(EP, "Clav Funk", "Beide Tonabnehmer gegenphasig: dünn, schnalzend, funky.", {
    kyModel: model("Clavinet"), kyPickups: 3, kyTone: .65, kyHardness: .6, kyVelocity: .8, kyDecay: .45, kyRelease: .05, kyNoise: .35, kyLevel: -2,
  }),
  design(EP, "Clav Muted", "Mit Dämpferschieber: kurzer, plockender Ton.", {
    kyModel: model("Clavinet"), kyPickups: 0, kyMute: .7, kyTone: .55, kyHardness: .55, kyVelocity: .8, kyRelease: .05, kyNoise: .3,
  }),
  design(EP, "Clav Bridge", "Steg-Tonabnehmer, leicht verzerrt: bissig und hell.", {
    kyModel: model("Clavinet"), kyPickups: 1, kyTone: .7, kyHardness: .7, kyVelocity: .8, kyRelease: .05, kyNoise: .35, kyDrive: .25, kyLevel: -5,
  }),
  design(ORGAN, "Jazz-Orgel", "88 8000 000 mit Percussion 3rd, Key-Click und langsamem Rotary.", {
    kyModel: model("Tonewheel organ"), ...bars("888000000"), kyPerc: 2, kyPercDecay: 0, kyClick: .5, kyLeak: .2, kyScanner: 6,
    kyVelocity: 0, kyRelease: .01, kyRotary: 1, kyRotor: 1, kyWidth: .8,
  }),
  design(ORGAN, "Gospel-Orgel", "Alle Zugriegel offen, schneller Rotary, leicht angezerrt.", {
    kyModel: model("Tonewheel organ"), ...bars("888888888"), kyClick: .55, kyLeak: .25, kyScanner: 6, kyVelocity: 0, kyRelease: .01,
    kyRotary: 1, kyRotor: 2, kyDrive: .25, kyWidth: .8, kyLevel: -6,
  }),
  design(ORGAN, "Rock-Orgel", "88 8800 000 durch einen übersteuerten Verstärker, schneller Rotary.", {
    kyModel: model("Tonewheel organ"), ...bars("888800000"), kyClick: .6, kyLeak: .3, kyScanner: 0, kyVelocity: 0, kyRelease: .01,
    kyRotary: 1, kyRotor: 2, kyDrive: .6, kyDriveType: 0, kyWidth: .8, kyLevel: -4,
  }),
  design(ORGAN, "Ballade", "Weiche Register 00 8600 000 mit Chorus C3 und stehendem Rotor.", {
    kyModel: model("Tonewheel organ"), ...bars("008600000"), kyClick: .2, kyLeak: .15, kyScanner: 6, kyVelocity: 0, kyRelease: .02,
    kyRotary: 1, kyRotor: 0, kyWidth: .6, kyLevel: 2,
  }),
  design(ORGAN, "Percussion-Orgel", "88 0000 000 mit schneller, lauter Percussion 2nd: perlend.", {
    kyModel: model("Tonewheel organ"), ...bars("880000000"), kyPerc: 1, kyPercDecay: 0, kyClick: .45, kyLeak: .2, kyScanner: 0, kyVelocity: 0,
    kyRelease: .01, kyRotary: 1, kyRotor: 1, kyWidth: .7,
  }),
  design(ORGAN, "Combo-Orgel", "Transistororgel der 60er: schneidende Register mit Vibrato.", {
    kyModel: model("Transistor organ"), ...bars("808800000"), kyStop: 2, kyScanner: 2, kyTone: .6, kyClick: .3, kyVelocity: 0, kyRelease: .01, kyLevel: -2,
  }),
  design(ORGAN, "Combo-Flöte", "Weiche Flötenregister der Transistororgel.", {
    kyModel: model("Transistor organ"), ...bars("808080000"), kyStop: 0, kyScanner: 1, kyTone: .45, kyClick: .2, kyVelocity: 0, kyRelease: .01, kyLevel: -2,
  }),
  design(ORGAN, "Kirchenorgel Plenum", "Prinzipale 8′, 4′, 2′ und Mixtur: das volle Plenum.", {
    kyModel: model("Pipe organ"), ...bars("008080088"), kyStop: 1, kyChiff: .35, kyNoise: .25, kyDetune: 3, kyTone: .55, kyVelocity: 0, kyRelease: .08,
    kyWidth: .7, kyLevel: -3,
  }),
  design(ORGAN, "Flöte 8′ Tremulant", "Gedackte Flöte mit Tremulant: zart und schwebend.", {
    kyModel: model("Pipe organ"), ...bars("008000000"), kyStop: 0, kyChiff: .5, kyNoise: .3, kyDetune: 2, kyTone: .45, kyVelocity: 0, kyRelease: .06,
    kyTrem: .35, kyTremRate: 5.5, kyWidth: .5, kyLevel: 3,
  }),
  design(ORGAN, "Volles Werk", "Bourdon 16′, Prinzipal und Zungen: mächtig.", {
    kyModel: model("Pipe organ"), ...bars("808880888"), kyStop: 3, kyChiff: .3, kyNoise: .2, kyDetune: 4, kyTone: .6, kyVelocity: 0, kyRelease: .1,
    kyWidth: .8, kyLevel: -6,
  }),
  design(ORGAN, "Harmonium", "Durchschlagzungen 16′ und 8′ auf dem Tretbalg.", {
    kyModel: model("Reed organ"), ...bars("008000000"), kyDb1: 6, kyDetune: 0, kyPressure: .55, kyHardness: .4, kyTone: .45, kyNoise: .25, kyVelocity: .3,
    kyRelease: .06, kyLevel: 1,
  }),
  design(ORGAN, "Akkordeon Musette", "Drei 8′-Zungen gegeneinander verstimmt: das französische Musette.", {
    kyModel: model("Reed organ"), ...bars("008000000"), kyDetune: 16, kyPressure: .65, kyHardness: .6, kyTone: .6, kyNoise: .2, kyVelocity: .4,
    kyRelease: .04, kyLevel: -1,
  }),
  design(ORGAN, "Bandoneon", "8′ und 4′ trocken gestimmt, dunkel und melancholisch.", {
    kyModel: model("Reed organ"), ...bars("008800000"), kyDetune: 0, kyPressure: .6, kyHardness: .5, kyTone: .35, kyNoise: .3, kyVelocity: .5,
    kyRelease: .05, kyLevel: 0,
  }),
  design(STRUCK, "Cembalo 8′", "Ein Register: hell gezupft, klar.", {
    kyModel: model("Harpsichord"), kyRegister: 0, kyTone: .6, kyHardness: .6, kyDecay: .55, kyVelocity: .15, kyNoise: .35, kyRelease: .06, kyWidth: .5,
  }),
  design(STRUCK, "Cembalo 8′ + 4′", "Mit Oktavregister: glänzend und voll.", {
    kyModel: model("Harpsichord"), kyRegister: 2, kyTone: .6, kyHardness: .6, kyDecay: .55, kyVelocity: .15, kyNoise: .35, kyRelease: .06, kyWidth: .6, kyLevel: -2,
  }),
  design(STRUCK, "Lautenzug", "Filz an den Saiten: kurz und lautenhaft.", {
    kyModel: model("Harpsichord"), kyRegister: 3, kyTone: .5, kyHardness: .5, kyDecay: .4, kyVelocity: .2, kyNoise: .3, kyRelease: .05, kyWidth: .5, kyLevel: 2,
  }),
  design(STRUCK, "Celesta", "Filzhämmer auf Stahlplatten über Resonatoren: zart und glockig.", {
    kyModel: model("Mallet keys"), kyMallet: 0, kyTone: .5, kyHardness: .35, kyDecay: .5, kyVelocity: .7, kyNoise: .2, kyRelease: .25, kyWidth: .5,
  }),
  design(STRUCK, "Toy Piano", "Angeschlagene Metallstäbe: schief, blechern, bezaubernd.", {
    kyModel: model("Mallet keys"), kyMallet: 1, kyTone: .55, kyHardness: .6, kyDecay: .5, kyVelocity: .6, kyNoise: .4, kyWidth: .4,
  }),
  design(STRUCK, "Glockenspiel", "Harte Schlägel auf Stahlplatten, lang ausklingend.", {
    kyModel: model("Mallet keys"), kyMallet: 2, kyTone: .65, kyHardness: .8, kyDecay: .55, kyVelocity: .7, kyNoise: .15, kyWidth: .5,
  }),
  design(STRUCK, "Spieluhr", "Gezupfte Stahlzungen einer Spieluhr.", {
    kyModel: model("Mallet keys"), kyMallet: 3, kyTone: .6, kyHardness: .75, kyDecay: .5, kyVelocity: .5, kyNoise: .3, kyWidth: .4,
  }),
  design(PIANO, "Konzertflügel", "Großer Flügel: drei Saiten pro Taste, Resonanz, voller Bass.", {
    kyModel: model("Acoustic piano"), kyPiano: 0, kyTone: .5, kyHardness: .5, kyVelocity: .85, kyDecay: .55, kyRelease: .2, kyNoise: .3,
    kyResonance: .35, kyDetune: 1.5, kyWidth: .6,
  }),
  design(PIANO, "Pop-Flügel", "Härtere Hämmer und mehr Glanz für den Mix.", {
    kyModel: model("Acoustic piano"), kyPiano: 0, kyTone: .7, kyHardness: .7, kyVelocity: .8, kyDecay: .5, kyRelease: .15, kyNoise: .3,
    kyResonance: .25, kyDetune: 1.2, kyWidth: .7,
  }),
  design(PIANO, "Pedal-Flügel", "Viel Saitenresonanz, lang ausklingend: wie mit gehaltenem Pedal.", {
    kyModel: model("Acoustic piano"), kyPiano: 0, kyTone: .45, kyHardness: .45, kyVelocity: .85, kyDecay: .7, kyRelease: .6, kyNoise: .25,
    kyResonance: .8, kyDetune: 1.5, kyWidth: .7,
  }),
  design(PIANO, "Upright", "Klavier mit kürzeren Saiten: kerniger, holziger.", {
    kyModel: model("Acoustic piano"), kyPiano: 1, kyTone: .55, kyHardness: .55, kyVelocity: .8, kyDecay: .45, kyRelease: .15, kyNoise: .4,
    kyResonance: .25, kyDetune: 2.2, kyWidth: .45,
  }),
  design(PIANO, "Honky-Tonk", "Verstimmtes Saloon-Klavier: die Saiten schweben deutlich.", {
    kyModel: model("Acoustic piano"), kyPiano: 2, kyTone: .6, kyHardness: .6, kyVelocity: .75, kyDecay: .45, kyRelease: .12, kyNoise: .45,
    kyResonance: .2, kyDetune: 14, kyWidth: .5,
  }),
  design(PIANO, "Felt Piano", "Filz zwischen Hammer und Saiten: weich, intim, mit Mechanikgeräusch.", {
    kyModel: model("Acoustic piano"), kyPiano: 3, kyTone: .35, kyHardness: .3, kyVelocity: .8, kyDecay: .5, kyRelease: .25, kyNoise: .6,
    kyResonance: .45, kyDetune: 1.8, kyWidth: .5, kyLevel: 1,
  }),
  design(TECHNO, "House-Orgel", "Kurze, perkussive Orgel für Offbeat-Akkorde im House.", {
    kyModel: model("Tonewheel organ"), ...bars("008000400"), kyPerc: 1, kyPercDecay: 0, kyClick: .7, kyLeak: .1, kyVelocity: .6, kyRelease: .02,
    kyDrive: .2, kyLevel: 0,
  }),
  design(TECHNO, "Dub-Tine", "Tine-E-Piano mit Tremolo und Sättigung für Dub-Techno-Akkorde.", {
    kyModel: model("Tine piano"), kyTone: .4, kyHardness: .5, kyVelocity: .6, kyPickup: .7, kyBell: .35, kyDecay: .45, kyRelease: .15,
    kyTrem: .35, kyTremRate: 3, kyDrive: .3, kyWidth: .8,
  }),
];
/** The design a Keys sound that was never set up starts with. */
export const GRAND_START = 0;
export const keysDesignValues = (index: number): Partial<Record<KeysParam, number>> => {
  const values: Partial<Record<KeysParam, number>> = {};
  for (const key of KEYS) values[key] = KEYS_DESIGNS[index].values[key] ?? KEYS_DEFAULTS[key];
  return values;
};
export function matchingKeysDesign(p: Patch) {
  return KEYS_DESIGNS.findIndex((_, index) => {
    const values = keysDesignValues(index);
    return KEYS.every((key) => Math.abs(p[key] - values[key]!) < 1e-6);
  });
}

/** Whether the Keys of a sound were never touched. */
export const freshKeys = (p: Patch) => KEYS.every((key) => p[key] === KY_CONTROLS[key].range[2]);

/** Random variation around the current sound; the model and its variant
 * (piano, mallet, register, stop) stay, so the instrument keeps its identity. */
export function randomizeKeys(p: Patch): Partial<Patch> {
  const result: Partial<Patch> = {};
  const recorded = recordedPiano(p);
  // Of a recorded piano the pedal stays too: it is a way to play, not a sound.
  const keep: readonly KeysParam[] = ["kyModel", "kyPiano", "kyMallet", "kyRegister", "kyStop", "kyRotary", "kyLevel", "kyPedal", "kyPedalMode"];
  for (const key of KEYS) {
    if (keep.includes(key) || !keysControl(p.kyModel, key)) continue;
    // Honky-tonk is a rare find, not the result of a few rolls.
    if (recorded && key === "kyDetune") { result[key] = Math.random() < .12 ? 5 + Math.random() * 14 : Math.random() * 2; continue; }
    const { range: [min, max, initial], options, unit } = KY_CONTROLS[key] as ElektronControl;
    const spread = .35;
    if (options) result[key] = Math.random() < spread / 2 ? Math.floor(Math.random() * options.length) : p[key];
    else if (min > 0 && unit === "time")
      result[key] = Math.max(min, Math.min(max, p[key] * 2 ** ((Math.random() * 2 - 1) * spread * 1.6)));
    else result[key] = Math.max(min, Math.min(max, p[key] + (min + Math.random() * (max - min) - initial) * spread * .6));
  }
  return result;
}

/** What a Keys voice costs against the shared machine layer budget, by the
 * measured load of its model against an Acoustic Instruments player (2): a
 * tine or reed piano, clavinet, reed organ, harpsichord or mallet voice
 * about as much, the drawbar organs 3, the acoustic piano with its five
 * strings 4. The rotary speaker adds one. */
export function keysLayerCost(p: Patch) {
  const model = Math.round(p.kyModel);
  const cost = [2, 2, 2, 3, 3, 3, 2, 2, 2, 4][model] ?? 2;
  return cost + (Math.round(p.kyRotary) >= 1 ? 1 : 0);
}

/** One factory preset per sound design. */
export function makeKeysSoundBank(make: (recipe: Partial<Patch>) => Patch): Patch[] {
  return KEYS_DESIGNS.map(({ name }, index) => make({
    name: "KEYS · " + name, engine: "keys", level: .7, mods: [],
    ...KEYS_VOICE,
    ...keysDesignValues(index),
  }));
}
