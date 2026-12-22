import { FADER_MAX, FADER_MIN } from "./model";
import type { Numbers, Param, Patch } from "./model";
import type { MacroParam } from "./performance-model";
import { PARAMETER_REGISTRY, getParameter, modulationValue, setParameters } from "./parameters";

/** How the Performance view moves one parameter for as long as it acts:
 * `shift` along its control (−1…1 is the whole travel), `floor` a least value. */
export type Move = { shift: number; floor?: number };
export type Moves = ReadonlyMap<MacroParam, Move>;

const moved = new WeakMap<Patch, Moves>();
const patches = new WeakMap<Patch, { key: string; patch: Patch }[]>();
const locksOf = new WeakMap<Patch, WeakMap<object, Partial<Numbers>>>();
/** Entries kept per patch, track or project: what plays now, what a launch
 * brings, and the one before each. */
export const KEPT = 4;
export function keep<T>(list: T[], item: T) {
  list.unshift(item);
  if (list.length > KEPT) list.pop();
  return item;
}

function movedValue(id: Param, value: number, { shift, floor }: Move) {
  const meta = PARAMETER_REGISTRY[id];
  if (!meta) return value;
  // An amount of 1 in the matrix is half the control's travel.
  const next = shift ? modulationValue(value, shift * 2, meta) : value;
  return floor === undefined ? next : Math.max(next, floor);
}
export function movedFader(db: number, shift: number) {
  const x = Math.max(-1, Math.min(1, shift));
  return x < 0 ? db + (db - FADER_MIN) * x : db + (FADER_MAX - db) * x;
}
export const movesKey = (moves: Moves) => [...moves].map(([id, { shift, floor }]) => `${id}:${shift.toFixed(4)}:${floor ?? ""}`).join("|");

/** `patch` with its parameters moved. The same moves give the same object, so
 * playback sees that nothing changed. The patch itself stays as it is. */
export function movedPatch(patch: Patch, moves: Moves): Patch {
  const ids = [...moves.keys()].filter((id): id is Param => id !== "fader" && !!PARAMETER_REGISTRY[id as Param]);
  if (!ids.length) return patch;
  const key = movesKey(moves), kept = patches.get(patch) ?? [];
  const known = kept.find((entry) => entry.key === key);
  if (known) return known.patch;
  const next = setParameters(patch, Object.fromEntries(ids.map((id) => [id, movedValue(id, getParameter(patch, id), moves.get(id)!)])) as Partial<Numbers>);
  if (!ids.some((id) => id.startsWith("lfo."))) next.lfos = patch.lfos;
  if (!ids.some((id) => id.startsWith("fx."))) { next.fxSettings = patch.fxSettings; next.fxEnabled = patch.fxEnabled; }
  moved.set(next, moves);
  patches.set(patch, kept);
  return keep(kept, { key, patch: next }).patch;
}
/** The locks of a step as `patch` plays them: a lock is a fixed value, which
 * the moves of a derived patch shift like the sound's own. */
export function performedLocks(patch: Patch, locks: Partial<Numbers>): Partial<Numbers> {
  const moves = moved.get(patch);
  if (!moves || !Object.keys(locks).some((id) => moves.has(id as Param))) return locks;
  const known = locksOf.get(patch) ?? new WeakMap<object, Partial<Numbers>>();
  locksOf.set(patch, known);
  let next = known.get(locks);
  if (!next) known.set(locks, (next = Object.fromEntries(Object.entries(locks).map(([id, value]) => {
    const move = moves.get(id as Param);
    return [id, move && value !== undefined ? movedValue(id as Param, value, move) : value];
  })) as Partial<Numbers>));
  return next;
}
