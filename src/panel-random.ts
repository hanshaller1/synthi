import { isSourceColumnSection, modulationTargetCategories } from "./machine-modulation-targets";
import { ENGINE_DISCRETE, playsTables, sampleSliceSelection } from "./engine-config";
import { FILTER_DISCRETE } from "./filter-config";
import { recordedPiano } from "./keys";
import { decodeTwinChoice, encodeTwinChoice, isTwinLoop } from "./elektron-syntakt";
import { TARGET_CHOICES } from "./modulation";
import { PARAMETER_REGISTRY, getParameter, setParameters } from "./parameters";
import { makePatch, MONO_GLIDE_DEFAULT } from "./model";
import type { ModTarget, Numbers, Param, Patch } from "./model";

/** The panels with random and reset buttons. "source" is the machine or synth
 * column with the voice block below it (noise, unison, drift, glide);
 * "character" is the Character column beside it. */
export type RandomPanel = "source" | "character" | "filter" | "amp" | "lfo1" | "lfo2" | "lfo3" | "env1" | "env2";
export const RANDOM_PANEL_LABELS: Record<RandomPanel, string> = {
  source: "Synthese", character: "Character", filter: "Filter", amp: "Amplifier",
  lfo1: "LFO 1", lfo2: "LFO 2", lfo3: "LFO 3", env1: "Mod envelope 1", env2: "Mod envelope 2",
};
// Catalog categories (see machine-modulation-targets.ts) of the other panels.
const CATEGORIES: Record<Exclude<RandomPanel, "source" | "character">, string> = {
  filter: "Filter", amp: "Amplifier", lfo1: "LFO 1", lfo2: "LFO 2", lfo3: "LFO 3",
  env1: "Mod envelope 1", env2: "Mod envelope 2",
};
const NOT_SOURCE = new Set([...Object.values(CATEGORIES), "Macros / Random", "Mix"]);
/** The voice block's category: it sits in the source column. */
const VOICE = "Global";

/** Never drawn or reset: the engine and machine choice (an LKTRN machine, a
 * drum machine) stay as chosen, and so do the samples a sound plays and their
 * root note, which only tells at which pitch the recording sits. */
const KEPT = new Set<string>(["engine", "tonalMachine", "utilityMachine", "kickMachine", "snareMachine", "hatMachine",
  "sampleId", "grainSampleId", "twSample1", "twSample2", "sampleRoot",
  // DA_VOICE: what plays (slice, take, source and key mode) stays as chosen.
  "voiceSlice", "voiceTake", "voiceSource", "voiceKeys",
  // Tech Kick: the sample, the mixer's mute and solo and the retrigger mode.
  "tkSample", "tkKickMute", "tkMatMute", "tkSampleMute", "tkNoiseMute", "tkSolo", "tkChoke",
  // Siren & Riser: the retrigger mode.
  "rsRetrigger",
  // Acoustic Instruments: the instrument model.
  "acModel",
  // Keys: the instrument model and its variant.
  "kyModel", "kyPiano", "kyMallet", "kyRegister", "kyPedal", "kyPedalMode",
  // Plaits, Braids, Rings: the machine and the Rings polyphony (voice layout).
  "plMachine", "brMachine", "rgMachine", "rgPoly",
  // The sends into the mix's delay and reverb belong to the mix.
  "send1", "send2"]);
const WHOLE = new Set<string>([...ENGINE_DISCRETE, ...FILTER_DISCRETE, "unison", "wavetable", "harmonics", "spectralPeak",
  "grainDensity", "sampleReverse", "ddPhaseC"]);

const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const pick = <T,>(values: readonly T[]): T => values[Math.floor(Math.random() * values.length)];
/** Times that may be 0: mostly short, sometimes long, as on a log scale. */
const time = (max: number, low = .001) => Math.exp(between(Math.log(low), Math.log(max)));
const sometimes = (chance: number, value: () => number) => Math.random() < chance ? value() : 0;

/** Ranges that keep the result playable where the full range is not. */
const RANGES: Record<string, (p: Patch) => number> = {
  level: () => between(.45, .9),
  // Octave jumps keep the sequence in its key.
  tune: () => pick([-12, 0, 0, 12]),
  pan: () => between(-.7, .7),
  noise: () => sometimes(.4, () => between(.02, .45)),
  resonance: () => between(0, 14),
  glide: (p) => p.voiceMode === "mono" ? time(.6) : p.glide,
  accent: (p) => p.accent,
  // Amp envelope shape: mostly off or gentle, decays leaning to the natural
  // fast-then-slow curve; spread on some draws only.
  ampHold: () => Math.random() < .35 ? time(.3, .005) : .001,
  ampAttackCurve: () => between(-50, 30),
  ampDecayCurve: () => between(-70, 20),
  ampReleaseCurve: () => between(-40, 30),
  panSpread: () => sometimes(.4, () => between(.2, .8)),
  // The grand is mostly in tune, a neglected one now and then.
  kyDetune: (p) => recordedPiano(p) ? Math.random() < .15 ? between(5, 20) : between(0, 2.5) : between(0, 40),
  // Plaits Wavetable: an own wavetable stays the bank that plays.
  plHarmonics: (p) => p.wtTable && playsTables(p) ? between(.43, .57) : between(0, 1),
};
for (const i of [1, 2, 3]) {
  RANGES[`lfo.${i}.rate`] = () => time(12, .05);
  for (const key of ["delay", "fade", "fadeOut"]) RANGES[`lfo.${i}.${key}`] = () => sometimes(.4, () => time(2, .02));
}
for (const i of [1, 2]) RANGES[`modEnv${i}Attack`] = () => time(4);

function panelTargets(p: Patch, panel: RandomPanel): ModTarget[] {
  const { categories } = modulationTargetCategories(p);
  const ids = (sections: { targets: { id: ModTarget }[] }[]) => sections.flatMap((s) => s.targets.map((t) => t.id));
  if (panel !== "source" && panel !== "character")
    return ids(categories.filter((c) => c.label === CATEGORIES[panel]).flatMap((c) => c.sections));
  // The engine's own category: its first section (FM: the operators) is the
  // source column, the others the Character column.
  const engine = categories.filter((c) => !NOT_SOURCE.has(c.label) && c.label !== VOICE && !c.label.startsWith("Track FX"));
  const sections = engine.flatMap((c) => c.sections.filter((s, i) => isSourceColumnSection(p, s.label, i) === (panel === "source")));
  return ids(panel === "source" ? [...sections, ...categories.filter((c) => c.label === VOICE).flatMap((c) => c.sections)] : sections);
}
/** Whether the panel shows a control that random and reset change. */
export const panelHasControls = (patch: Patch, panel: RandomPanel) => panelTargets(patch, panel).some((id) => !KEPT.has(id));

type Value = number | string | boolean;
function randomValue(id: string, p: Patch, comb: boolean): Value | undefined {
  if (RANGES[id]) return RANGES[id](p);
  if (Object.hasOwn(TARGET_CHOICES, id)) {
    const options = TARGET_CHOICES[id as keyof typeof TARGET_CHOICES] as readonly (string | boolean)[];
    return pick(id === "filterType" && !comb ? options.filter((o) => o !== "comb") : options);
  }
  const meta = PARAMETER_REGISTRY[id as Param];
  if (!meta) return undefined;
  if (isTwinLoop(id)) return encodeTwinChoice(Math.floor(Math.random() * 3), decodeTwinChoice(p[id]).reverse);
  if (meta.options) return pick(meta.options).value;
  const value = meta.scale === "log" && meta.min > 0 ? time(meta.max, meta.min) : between(meta.min, meta.max);
  return WHOLE.has(id) || /^fm\d(Wave|Mode)$/.test(id) ? Math.round(value) : value;
}

function applied(p: Patch, values: Record<string, Value>): Patch {
  const numbers: Partial<Numbers> = {}, others: Partial<Patch> = {};
  for (const [id, value] of Object.entries(values))
    if (typeof value === "number") numbers[id as Param] = value;
    else Object.assign(others, { [id]: value });
  return setParameters({ ...p, ...others }, numbers);
}

/** A value for every parameter the panels show. A new mode can show other
 * controls (comb filter, tempo sync, unison voices): those get theirs on the
 * next pass, so every control in the finished panels has one. */
function panelValues(patch: Patch, panels: readonly RandomPanel[], value: (id: string, current: Patch) => Value | undefined) {
  const values: Record<string, Value> = {};
  let current = patch;
  for (let pass = 0; pass < 4; pass++) {
    const fresh = [...new Set(panels.flatMap((panel) => panelTargets(current, panel)))]
      .filter((id) => !Object.hasOwn(values, id) && !KEPT.has(id));
    if (!fresh.length) break;
    for (const id of fresh) {
      const next = value(id, current);
      if (next !== undefined) values[id] = next;
    }
    current = applied(patch, values);
  }
  if (values.multimodeType !== undefined) values.filterVersion = 2;
  if (values.excitation === "bow") values.engineVersion = 2;
  return { values, current };
}

/** New random values for every parameter the panels show. */
export function randomPanelValues(patch: Patch, panels: readonly RandomPanel[], { comb }: { comb: boolean }): Record<string, Value> {
  const { values, current } = panelValues(patch, panels, (id, p) => randomValue(id, p, comb));
  // A knob a later choice hid again keeps its value, so random (and reset,
  // which sees the same controls) only changes what the finished panels show.
  const shown = new Set<string>(panels.flatMap((panel) => panelTargets(current, panel)));
  for (const id of Object.keys(values)) {
    const meta = PARAMETER_REGISTRY[id as Param];
    if (meta && !meta.options && !shown.has(id)) delete values[id];
  }
  // Playback regions keep their start before their end.
  for (const [start, end] of [["sampleStart", "sampleEnd"], ["sampleLoopStart", "sampleLoopEnd"]] as const)
    if (typeof values[start] === "number" && typeof values[end] === "number") {
      const a = values[start] as number, b = values[end] as number;
      values[start] = Math.min(a, b) * .8;
      values[end] = Math.max(Math.max(a, b), values[start] as number + .1);
    }
  if ("sampleSlices" in values || "sampleSlice" in values)
    Object.assign(values, sampleSliceSelection(current.sampleSlices, Math.floor(Math.random() * current.sampleSlices)));
  return values;
}

const DEFAULT_PATCH = makePatch();
/** The default of every parameter the panels show, as a double click on a
 * control sets it; choices (waveform, filter model, LFO shape, mode and sync)
 * as a new sound has them, which differ per LFO. */
export function defaultPanelValues(patch: Patch, panels: readonly RandomPanel[]): Record<string, Value> {
  const { values, current } = panelValues(patch, panels, (id) => {
    if (id === "glide" && patch.voiceMode === "mono") return MONO_GLIDE_DEFAULT;
    if (Object.hasOwn(TARGET_CHOICES, id)) return DEFAULT_PATCH[id as keyof Patch] as Value;
    const meta = PARAMETER_REGISTRY[id as Param];
    return meta?.options ? getParameter(DEFAULT_PATCH, id) : meta?.default;
  });
  if ("sampleSlices" in values || "sampleSlice" in values)
    Object.assign(values, sampleSliceSelection(current.sampleSlices, current.sampleSlice));
  return values;
}
