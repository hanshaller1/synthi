import { modulationTargetCategories } from "./machine-modulation-targets";
import { ENGINE_DISCRETE, sampleSliceSelection } from "./engine-config";
import { FILTER_DISCRETE } from "./filter-config";
import { TARGET_CHOICES } from "./modulation";
import { PARAMETER_REGISTRY, setParameters } from "./parameters";
import type { ModTarget, Numbers, Param, Patch } from "./model";

/** The panels with a random button. "source" is the machine or synth column
 * together with its Character column and the voice block (noise, unison). */
export type RandomPanel = "source" | "filter" | "amp" | "lfo1" | "lfo2" | "lfo3" | "env1" | "env2";
export const RANDOM_PANEL_LABELS: Record<RandomPanel, string> = {
  source: "Synthese", filter: "Filter", amp: "Amplifier",
  lfo1: "LFO 1", lfo2: "LFO 2", lfo3: "LFO 3", env1: "Mod envelope 1", env2: "Mod envelope 2",
};
// Catalog categories (see machine-modulation-targets.ts) of the other panels.
const CATEGORIES: Record<Exclude<RandomPanel, "source">, string> = {
  filter: "Filter", amp: "Amplifier", lfo1: "LFO 1", lfo2: "LFO 2", lfo3: "LFO 3",
  env1: "Mod envelope 1", env2: "Mod envelope 2",
};
const NOT_SOURCE = new Set([...Object.values(CATEGORIES), "Macros / Random"]);

/** Never drawn: the engine and machine choice (an LKTRN machine, a drum
 * machine) stay as chosen, and so do the samples a sound plays and their
 * root note, which only tells at which pitch the recording sits. */
const KEPT = new Set<string>(["engine", "tonalMachine", "utilityMachine", "kickMachine", "snareMachine", "hatMachine",
  "sampleId", "grainSampleId", "twSample1", "twSample2", "sampleRoot"]);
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
  glide: () => time(.6),
};
for (const i of [1, 2, 3]) {
  RANGES[`lfo.${i}.rate`] = () => time(12, .05);
  for (const key of ["delay", "fade", "fadeOut"]) RANGES[`lfo.${i}.${key}`] = () => sometimes(.4, () => time(2, .02));
}
for (const i of [1, 2]) RANGES[`modEnv${i}Attack`] = () => time(4);

function panelTargets(p: Patch, panel: RandomPanel): ModTarget[] {
  const { categories } = modulationTargetCategories(p);
  const chosen = panel === "source"
    ? categories.filter((c) => !NOT_SOURCE.has(c.label) && !c.label.startsWith("Track FX"))
    : categories.filter((c) => c.label === CATEGORIES[panel]);
  return chosen.flatMap((c) => c.sections.flatMap((s) => s.targets.map((t) => t.id)));
}

type Value = number | string | boolean;
function randomValue(id: string, p: Patch, comb: boolean): Value | undefined {
  if (RANGES[id]) return RANGES[id](p);
  if (Object.hasOwn(TARGET_CHOICES, id)) {
    const options = TARGET_CHOICES[id as keyof typeof TARGET_CHOICES] as readonly (string | boolean)[];
    return pick(id === "filterType" && !comb ? options.filter((o) => o !== "comb") : options);
  }
  const meta = PARAMETER_REGISTRY[id as Param];
  if (!meta) return undefined;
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

/** New values for every parameter the panel shows. A drawn mode can show
 * other controls (comb filter, tempo sync, unison voices): those are drawn
 * on the next pass, so every control in the finished panel gets a value. */
export function randomPanelValues(patch: Patch, panel: RandomPanel, { comb }: { comb: boolean }): Record<string, Value> {
  const values: Record<string, Value> = {};
  let current = patch;
  for (let pass = 0; pass < 4; pass++) {
    const fresh = panelTargets(current, panel).filter((id) => !Object.hasOwn(values, id) && !KEPT.has(id));
    if (!fresh.length) break;
    for (const id of fresh) {
      const value = randomValue(id, current, comb);
      if (value !== undefined) values[id] = value;
    }
    current = applied(patch, values);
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
  if (values.multimodeType !== undefined) values.filterVersion = 2;
  if (values.excitation === "bow") values.engineVersion = 2;
  return values;
}
