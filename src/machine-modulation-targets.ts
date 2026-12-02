import { ELEKTRON_CONTROLS, elektronMachine, isElektronEngine, visibleElektronTarget } from "./elektron-config";
import { visibleDrumTarget } from "./engine-config";
import { visibleFmTarget } from "./fm-config";
import { HAT_CONTROLS, HAT_MACHINES } from "./hat-config";
import { KICK_CONTROLS, KICK_MACHINES } from "./kick-config";
import { SNARE_CONTROLS, SNARE_MACHINES } from "./snare-config";
import { MOD_TARGETS } from "./model";
import type { ModTarget, Patch } from "./model";

type Target = { id: ModTarget; label: string; trigger: boolean };
type TargetSection = { label?: string; targets: Target[] };
export type TargetCategory = { label: string; sections: TargetSection[] };
type Controls<K extends ModTarget> = Readonly<Record<K, { label: string }>>;
const globalTargets = Object.entries(MOD_TARGETS) as [ModTarget, (typeof MOD_TARGETS)[ModTarget]][];
const stockEngineGroups: Readonly<Record<string, string>> = {
  subtractive: "Subtractive", wavetable: "Wavetable", fm: "FM", "fm routing": "FM", additive: "Additive",
  ring: "Ring / AM", "ring / am": "Ring / AM", granular: "Granular", sampler: "Sampler", physical: "Physical",
};
const filterGroups = new Set(["filter", "main filter", "filter envelope", "base-width filter", "comb filter"]);

function machineSection<K extends ModTarget>(ids: readonly K[], controls: Controls<K>, label?: string): TargetSection {
  return {
    label,
    targets: ids.map((id) => ({ id, label: controls[id].label, trigger: MOD_TARGETS[id].trigger })),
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

/** The effective patch includes the selected step's machine lock, if any. */
export function modulationTargetCategories(patch: Patch) {
  const machine = activeMachineCategory(patch);
  const visible = new Set(machine?.sections.flatMap(({ targets }) => targets.map(({ id }) => id)));
  const generic = new Map<string, Map<string | undefined, Target[]>>();
  for (const [id, meta] of globalTargets) {
    if (visible.has(id) || !visibleFmTarget(id) || !visibleDrumTarget(id, patch) || !visibleElektronTarget(id, patch)) continue;
    const [baseGroup, subgroup] = meta.group.split(" · ", 2);
    const root = baseGroup.toLowerCase();
    const shared = id === "noiseColor" || id === "drift";
    const stockGroup = stockEngineGroups[root];
    if (machine && (id === "sub" || !shared && (stockGroup || root === "engine"))) continue;
    const filter = filterGroups.has(root);
    const group = shared ? "Global" : filter ? "Filter" : root === "amp envelope" ? "Amplifier" : stockGroup ?? meta.group;
    const section = shared ? undefined : filter ? (root === "filter" ? "Main filter" : meta.group)
      : root === "amp envelope" ? "Envelope" : root === "fm routing" ? "Routing" : stockGroup ? subgroup : undefined;
    let sections = generic.get(group);
    if (!sections) generic.set(group, sections = new Map());
    let targets = sections.get(section);
    if (!targets) sections.set(section, targets = []);
    targets.push({ id, label: meta.label, trigger: meta.trigger });
  }
  const categories: TargetCategory[] = Array.from(generic, ([label, sections]) => ({
    label,
    sections: Array.from(sections, ([section, targets]) => ({ label: section, targets })),
  }));
  if (machine) categories.unshift(machine);
  const byTarget = new Map<ModTarget, TargetCategory>();
  for (const category of categories) {
    for (const { targets } of category.sections) {
      for (const { id } of targets) byTarget.set(id, category);
    }
  }
  return { categories, byTarget };
}
