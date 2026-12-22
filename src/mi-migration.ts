import { MI_CONTROLS } from "./mi-config";

export const MI_VERSION = 2;
/** Highest machine index before Plaits Wavetable and the Braids wavetables. */
const OLD_MAX = { plMachine: 5, brMachine: 3 } as const;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** A modulation amount covers the full range of its target. The machine menus
 * of Plaits and Braids grew at the end, so older amounts are scaled down to
 * reach the same machines as before, and one that ran into the end of the menu
 * stops at the same machine. Selections and locks are absolute. */
export function migrateMiPatch(value: Record<string, unknown>) {
  if (value.miVersion === MI_VERSION) return value;
  const result: Record<string, unknown> = { ...value, miVersion: MI_VERSION };
  if (Array.isArray(value.mods)) result.mods = value.mods.map((route) => {
    if (!record(route) || route.target !== "plMachine" && route.target !== "brMachine"
      || typeof route.amount !== "number" || !Number.isFinite(route.amount)) return route;
    const selected = value[route.target], oldMax = OLD_MAX[route.target];
    const base = typeof selected === "number" && Number.isFinite(selected) ? Math.max(0, Math.min(oldMax, selected)) : 0;
    const machines = Math.min(Math.max(-1, Math.min(1, route.amount)) * oldMax, oldMax - base);
    return { ...route, amount: machines / MI_CONTROLS[route.target].range[1] };
  });
  return result;
}
