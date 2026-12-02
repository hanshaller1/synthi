import { ELEKTRON_CONTROLS, elektronMachine, isElektronEngine, visibleElektronTarget } from "./elektron-config";
import { visibleDrumTarget } from "./engine-config";
import { visibleFmTarget } from "./fm-config";
import { FX_CONTROLS, FX_PARAMETERS } from "./fx-spec";
import { HAT_CONTROLS, HAT_MACHINES } from "./hat-config";
import { KICK_CONTROLS, KICK_MACHINES } from "./kick-config";
import { SNARE_CONTROLS, SNARE_MACHINES } from "./snare-config";
import { ENGINES, MOD_TARGETS } from "./model";
import type { Engine, FxSlot, ModTarget, Param, Patch } from "./model";

type Target = { id: ModTarget; label: string; trigger: boolean };
type TargetSection = { label?: string; targets: Target[] };
export type TargetCategory = { label: string; sections: TargetSection[] };
type Controls<K extends ModTarget> = Readonly<Record<K, { label: string }>>;
const globalTargets = Object.entries(MOD_TARGETS) as [ModTarget, (typeof MOD_TARGETS)[ModTarget]][];
const stockEngineGroups: Readonly<Partial<Record<string, Engine>>> = {
  subtractive: "subtractive", wavetable: "wavetable", fm: "fm", "fm routing": "fm", additive: "additive",
  ring: "ring", "ring / am": "ring", granular: "granular", sampler: "sampler", physical: "physical",
};
const subEngines = ["subtractive", "wavetable", "fm", "additive", "ring"] as const;
const stockTargetEngines: Partial<Record<ModTarget, readonly Engine[]>> = {
  brightness: ["wavetable", "additive", "physical"],
  shape: ["wavetable", "additive", "ring"],
  detune: ["subtractive", "wavetable"],
  wave: ["subtractive", "ring"],
  wave2: ["subtractive", "ring"],
  sampleRoot: ["sampler", "granular"],
  sub: subEngines,
  subWave: subEngines,
  subOctave: subEngines,
};
const filterGroups = new Set(["filter", "main filter", "filter envelope", "base-width filter", "comb filter"]);
const sharedCategoryOrder = ["Global", "Filter", "Amplifier", "LFO 1", "LFO 2", "LFO 3", "MOD 1", "MOD 2", "Macros"];
const fxCategories = [
  ["saturationMode", "Track FX Saturation"],
  ["modulationMode", "Track FX Modulation"],
  ["delayMode", "Track FX Delay"],
  ["reverbMode", "Track FX Reverb"],
] as const satisfies readonly (readonly [FxSlot, string])[];

function target(id: ModTarget, label = MOD_TARGETS[id].label): Target {
  return { id, label, trigger: MOD_TARGETS[id].trigger };
}

function machineSection<K extends ModTarget>(ids: readonly K[], controls: Controls<K>, label?: string): TargetSection {
  return {
    label,
    targets: ids.map((id) => target(id, controls[id].label)),
  };
}

function activeMachineCategory(patch: Patch): TargetCategory | undefined {
  switch (patch.engine) {
    case "kicks": {
      const { name, original, advanced } = KICK_MACHINES[patch.kickMachine];
      return { label: "LKTRN Kicks · " + name, sections: [machineSection(["kickMachine", ...original, ...advanced], KICK_CONTROLS)] };
    }
    case "snare": {
      const { name, original, advanced } = SNARE_MACHINES[patch.snareMachine];
      return { label: "LKTRN Snare · " + name, sections: [machineSection(["snareMachine", ...original, ...advanced], SNARE_CONTROLS)] };
    }
    case "hats": {
      const { name, original, advanced } = HAT_MACHINES[patch.hatMachine];
      return { label: "LKTRN Hats · " + name, sections: [machineSection(["hatMachine", ...original, ...advanced], HAT_CONTROLS)] };
    }
    default: {
      if (!isElektronEngine(patch.engine)) return undefined;
      const { name, pages, advanced } = elektronMachine(patch);
      if (patch.engine === "tonal" || patch.engine === "utility") {
        const select = patch.engine === "tonal" ? "tonalMachine" : "utilityMachine";
        const label = (patch.engine === "tonal" ? "LKTRN Tonal · " : "LKTRN Utility · ") + name;
        return { label, sections: [machineSection([select, ...pages.flat(), ...advanced], ELEKTRON_CONTROLS)] };
      }
      return { label: name, sections: [
        ...pages.map((ids, page) => machineSection(ids, ELEKTRON_CONTROLS, "SYN " + (page + 1))),
        machineSection(advanced, ELEKTRON_CONTROLS, "Character"),
      ] };
    }
  }
}

/** The effective patch includes any machine or FX type locked on the selected step. */
export function modulationTargetCategories(patch: Patch) {
  const machine = activeMachineCategory(patch);
  const engineLabel = ENGINES.find(({ id }) => id === patch.engine)!.label;
  const categoryOrder = machine ? sharedCategoryOrder : [engineLabel, ...sharedCategoryOrder];
  const grouped = new Map(categoryOrder.map((label) => [label, new Map<string | undefined, Target[]>()]));
  for (const [id, meta] of globalTargets) {
    if (id.startsWith("fx.") || FX_PARAMETERS.has(id as Param)
      || !visibleFmTarget(id) || !visibleDrumTarget(id, patch) || !visibleElektronTarget(id, patch)) continue;
    const [baseGroup, subgroup] = meta.group.split(" · ", 2);
    const root = baseGroup.toLowerCase();
    const shared = id === "noiseColor" || id === "drift";
    const stockOwner = stockEngineGroups[root];
    const owners = stockTargetEngines[id] ?? (stockOwner ? [stockOwner] : undefined);
    if (!shared && owners && !owners.includes(patch.engine)) continue;
    const filter = filterGroups.has(root);
    const modEnvelope = /^modEnv([12])/.exec(id);
    const group = shared ? "Global" : owners ? engineLabel : filter ? "Filter"
      : root === "amp envelope" ? "Amplifier" : modEnvelope ? `MOD ${modEnvelope[1]}`
      : root === "random" ? "Macros" : meta.group;
    const section = shared ? undefined : filter ? (root === "filter" ? "Main filter" : meta.group)
      : root === "amp envelope" ? "Envelope" : root === "fm routing" ? "Routing" : owners ? subgroup : undefined;
    const sections = grouped.get(group);
    if (!sections) continue;
    let targets = sections.get(section);
    if (!targets) sections.set(section, targets = []);
    targets.push(target(id));
  }
  const categories: TargetCategory[] = Array.from(grouped, ([label, sections]) => ({
    label,
    sections: Array.from(sections, ([section, targets]) => ({ label: section, targets })),
  })).filter(({ sections }) => sections.length > 0);
  if (machine) categories.unshift(machine);

  const fxAliases = new Map<ModTarget, TargetCategory>();
  for (const [slot, label] of fxCategories) {
    const mode = patch[slot];
    const controls = FX_CONTROLS[mode];
    const category: TargetCategory = {
      label,
      sections: [{ targets: [
        target(`fx.${slot}.mode`, "Algorithm"),
        target(`fx.${slot}.bypass`, "Bypass"),
        ...controls.map(({ key, label }) => target(`fx.${slot}.${mode}.${key}`, label)),
      ] }],
    };
    categories.push(category);
    // Older routes can use a parameter shared across several variants of the slot.
    for (const { param } of controls) if (param) fxAliases.set(param, category);
  }

  const byTarget = new Map(fxAliases);
  for (const category of categories) {
    for (const { targets } of category.sections) {
      for (const { id } of targets) byTarget.set(id, category);
    }
  }
  return { categories, byTarget, fxAliases };
}
