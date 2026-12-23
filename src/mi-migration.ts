import { KY_CONTROLS } from "./keys";
import { MI_CONTROLS } from "./mi-config";

export const MI_VERSION = 3;
/** Menus that grew: their highest index before, the present one and the
 * version that has it. Version 2 added Plaits Wavetable and the Braids
 * wavetables, version 3 the Salamander grand of the Keys. */
const GROWN = {
  plMachine: { oldMax: 5, max: MI_CONTROLS.plMachine.range[1], since: 2 },
  brMachine: { oldMax: 3, max: MI_CONTROLS.brMachine.range[1], since: 2 },
  kyModel: { oldMax: 9, max: KY_CONTROLS.kyModel.range[1], since: 3 },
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
    const selected = value[route.target], { oldMax, max, since } = GROWN[route.target];
    if (version >= since) return route;
    const base = typeof selected === "number" && Number.isFinite(selected) ? Math.max(0, Math.min(oldMax, selected)) : 0;
    const machines = Math.min(Math.max(-1, Math.min(1, route.amount)) * oldMax, oldMax - base);
    return { ...route, amount: machines / max };
  });
  return result;
}
