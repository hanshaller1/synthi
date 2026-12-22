import { makePatch } from "./model";
import type { Patch } from "./model";
import type { TablePath } from "./wavetable-generator";

/** Wavetables that come with PHASE as instructions: a sound of one of its
 * engines and a way through it. Picking one computes it; from then on the
 * project holds the finished table like any own one, so a later change here
 * or in the engine does not alter it. Chosen by measurement: at least 99 % of
 * each sound repeats with every wave. */
export type WavetableRecipe = { id: string; name: string; patch: Partial<Patch>; path: TablePath; filter?: boolean };
/** The note and moment they are taken at. */
export const RECIPE_NOTE = 36, RECIPE_MOMENT = .25;

const along = (key: Extract<TablePath, { kind: "parameter" }>["key"], from: number, to: number): TablePath => ({ kind: "parameter", key, from, to });
/** FM operators that hold their level. */
const HELD = { fmVersion: 2, fm1Attack: 0, fm1Sustain: 1, fm2Attack: 0, fm2Sustain: 1, fm3Attack: 0, fm3Sustain: 1 } satisfies Partial<Patch>;

export const WAVETABLE_RECIPES: readonly WavetableRecipe[] = [
  { id: "pulse-width", name: "Pulse width", patch: { engine: "subtractive", wave: "square", mix: 0, sub: 0 }, path: along("pulseWidth", .5, .96) },
  { id: "sync-saw", name: "Hard sync saw", patch: { engine: "subtractive", wave: "sawtooth", wave2: "sawtooth", mix: 1, sub: 0 }, path: along("syncAmount", 0, .45) },
  { id: "sync-sine", name: "Hard sync sine", patch: { engine: "subtractive", wave: "sine", wave2: "sine", mix: 1, sub: 0 }, path: along("syncAmount", 0, .6) },
  { id: "resonant-saw", name: "Resonant saw", filter: true, path: along("cutoff", 90, 9000),
    patch: { engine: "subtractive", wave: "sawtooth", mix: 0, sub: 0, filterType: "lowpass", resonance: 9, filterAmount: 0, drive: 0 } },
  { id: "fm-1-1", name: "FM 1:1", patch: { engine: "fm", ...HELD, fmAlgorithm: "serial", fm2Ratio: 1, fmIndex32: 0, sub: 0 }, path: along("fmIndex21", 0, 8) },
  { id: "fm-1-2", name: "FM 1:2", patch: { engine: "fm", ...HELD, fmAlgorithm: "serial", fm2Ratio: 2, fmIndex32: 0, sub: 0 }, path: along("fmIndex21", 0, 8) },
  { id: "fm-chain", name: "FM chain", patch: { engine: "fm", ...HELD, fmAlgorithm: "serial", fm2Ratio: 1, fm3Ratio: 3, fmIndex32: 2, sub: 0 }, path: along("fmIndex21", 0, 5) },
  { id: "sy-tone", name: "SY Tone 1:3", patch: { engine: "tonal", tonalMachine: 0, syPunch: 0, syEnvelopeMode: 1, syRatio: 3 }, path: along("syMod", 0, 1) },
  { id: "wavetone-fold", name: "Wavetone fold", patch: { engine: "dnWavetone", wtLevel2: 0, wtWave1: 0, wtLevel1: .8 }, path: along("wtFold1", 0, 1) },
  { id: "terrain-harmonics", name: "Terrain shape", patch: { engine: "plaits", plMachine: 0 }, path: along("plHarmonics", 0, 1) },
  { id: "terrain-timbre", name: "Terrain radius", patch: { engine: "plaits", plMachine: 0, plHarmonics: .3 }, path: along("plTimbre", 0, 1) },
  { id: "vowels", name: "Speech vowels", patch: { engine: "plaits", plMachine: 1, plHarmonics: 0 }, path: along("plMorph", 0, 1) },
  { id: "granular-formant", name: "Granular formant", patch: { engine: "plaits", plMachine: 3, plTimbre: .4 }, path: along("plHarmonics", 0, 1) },
  { id: "tine-pickup", name: "Tine pickup", patch: { engine: "keys", kyModel: 0, kyNoise: 0 }, path: along("kyPickup", 0, 1) },
  { id: "drawbar", name: "Organ drawbar", path: along("kyDb9", 0, 8),
    patch: { engine: "keys", kyModel: 3, kyClick: 0, kyLeak: 0, kyRotorMix: 0, kyScanner: 0, kyPerc: 0 } },
  { id: "bowed-string", name: "Bow position", path: along("acPosition", .02, .5),
    patch: { engine: "acoustic", acModel: 0, acNoise: 0, acVibrato: 0, acEnsemble: 0, acAttack: 0 } },
  { id: "plucked-string", name: "Plucked string", patch: { engine: "physical" }, path: { kind: "time", from: .01, to: 2.5 } },
];
export const recipePatch = ({ patch }: WavetableRecipe) => makePatch({ ...patch, unison: 1 });
