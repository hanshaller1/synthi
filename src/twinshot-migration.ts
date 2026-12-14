import { SY_CONTROLS, decodeTwinChoice, encodeTwinChoice, isTwinLoop } from "./elektron-syntakt";

export const TWINSHOT_VERSION = 2;
const SLOTS = [["twSample1", "twLoop1", 0], ["twSample2", "twLoop2", 24]] as const;
const OLD_SAMPLE_MAX = 129, OLD_MODE_MAX = 2;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const legacyIndex = (value: unknown, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : fallback;

export function migrateTwinshotPatch(value: Record<string, unknown>) {
  if (value.twinshotVersion === TWINSHOT_VERSION) return value;
  const result: Record<string, unknown> = { ...value, twinshotVersion: TWINSHOT_VERSION };
  for (const [sampleKey, loopKey, defaultSample] of SLOTS) {
    const sample = decodeTwinChoice(legacyIndex(value[sampleKey], OLD_SAMPLE_MAX, defaultSample));
    result[sampleKey] = sample.mode;
    result[loopKey] = encodeTwinChoice(legacyIndex(value[loopKey], OLD_MODE_MAX, 0), sample.reverse);
  }
  // Event options use the full range per unit of amount in both modulation paths.
  // A sample now takes one step instead of two, and a loop mode two instead of one.
  if (Array.isArray(value.mods)) result.mods = value.mods.map((route) => {
    if (!record(route) || typeof route.target !== "string" || typeof route.amount !== "number" || !Number.isFinite(route.amount)) return route;
    const factor = route.target === "twSample1" || route.target === "twSample2" ? OLD_SAMPLE_MAX / (2 * SY_CONTROLS[route.target].range[1])
      : isTwinLoop(route.target) ? (2 * OLD_MODE_MAX) / SY_CONTROLS[route.target].range[1] : undefined;
    if (factor === undefined) return route;
    const amount = Math.max(-1, Math.min(1, route.amount));
    return { ...route, amount: Math.max(-1, Math.min(1, amount * factor)) };
  });
  return result;
}

export function migrateTwinshotLocks(value: unknown, legacyPatch?: Record<string, unknown>) {
  if (!legacyPatch || !record(value)) return value;
  const result = { ...value };
  for (const [sampleKey, loopKey, defaultSample] of SLOTS) {
    const sampleLocked = Object.hasOwn(value, sampleKey), loopLocked = Object.hasOwn(value, loopKey);
    if (!sampleLocked && !loopLocked) continue;
    const baseSample = decodeTwinChoice(legacyIndex(legacyPatch[sampleKey], OLD_SAMPLE_MAX, defaultSample));
    const sample = sampleLocked ? decodeTwinChoice(legacyIndex(value[sampleKey], OLD_SAMPLE_MAX, defaultSample)) : baseSample;
    if (sampleLocked) result[sampleKey] = sample.mode;
    if (loopLocked || sample.reverse !== baseSample.reverse) {
      const mode = legacyIndex(loopLocked ? value[loopKey] : legacyPatch[loopKey], OLD_MODE_MAX, 0);
      result[loopKey] = encodeTwinChoice(mode, sample.reverse);
    }
  }
  return result;
}
