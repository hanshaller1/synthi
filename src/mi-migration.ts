import { KY_CONTROLS } from "./keys";
import { MI_CONTROLS } from "./mi-config";

export const MI_VERSION = 4;
/** Menus that grew: the present highest index, and the ones before with the
 * version that ended them. Version 2 added Plaits Wavetable and the Braids
 * wavetables, version 3 the Salamander grand of the Keys, version 4 their
 * upright piano. */
const GROWN = {
  plMachine: { max: MI_CONTROLS.plMachine.range[1], before: [{ until: 2, oldMax: 5 }] },
  brMachine: { max: MI_CONTROLS.brMachine.range[1], before: [{ until: 2, oldMax: 3 }] },
  kyModel: { max: KY_CONTROLS.kyModel.range[1], before: [{ until: 3, oldMax: 9 }, { until: 4, oldMax: 10 }] },
} as const;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** A modulation amount covers the full range of its target. The machine menus
 * of Plaits, Braids and Keys grew at the end, so older amounts are scaled down to
 * reach the same machines as before, and one that ran into the end of the menu
 * stops at the same machine. Selections and locks are absolute. */
export function migrateMiPatch(value: Record<string, unknown>) {
  if (value.miVersion === MI_VERSION) return value;
  const version = typeof value.miVersion === "number" ? value.miVersion : 1;
  const result: Record<string, unknown> = { ...value, miVersion: MI_VERSION };
  if (Array.isArray(value.mods)) result.mods = value.mods.map((route) => {
    if (!record(route) || route.target !== "plMachine" && route.target !== "brMachine" && route.target !== "kyModel"
      || typeof route.amount !== "number" || !Number.isFinite(route.amount)) return route;
    const selected = value[route.target], { max, before } = GROWN[route.target];
    const oldMax = before.find(({ until }) => version < until)?.oldMax;
    if (oldMax === undefined) return route;
    const base = typeof selected === "number" && Number.isFinite(selected) ? Math.max(0, Math.min(oldMax, selected)) : 0;
    const machines = Math.min(Math.max(-1, Math.min(1, route.amount)) * oldMax, oldMax - base);
    return { ...route, amount: machines / max };
  });
  return result;
}
