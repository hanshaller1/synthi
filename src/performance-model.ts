import { TRACK_COUNT, PATTERN_COUNT } from "./track-layout";
import type { Param } from "./model";

/** What the Performance view keeps in the project: scenes, macros, the tracks
 * of the punch effects and when things switch. The state while playing (held
 * pads, macro positions, latches) is not part of it, see performance.ts. */
export const SCENE_COUNT = 8;
export const MACRO_COUNT = 4;
export const MACRO_TARGETS_MAX = 12;
export const PERFORMANCE_NAME_MAX = 14;
/** Bars a scene takes to move the macros; 0 sets them at once. */
export const SCENE_BARS = [0, 1, 2, 4, 8] as const;
/** REPEAT rasters in ticks (1/32 notes). */
export const REPEAT_TICKS = [4, 2, 1] as const;

export type LaunchTiming = "now" | "bar" | "pass";
/** `fader` is the track's level in the rack: down to silence, up to +12 dB. */
export type MacroParam = Param | "fader";
/** `amount` −1…1: how far the fully turned macro moves the parameter along its
 * control, from the value the sound, a lock or a scene gives it. */
export type MacroTarget = { track: number | "all"; param: MacroParam; amount: number };
export type JamMacro = { name: string; targets: MacroTarget[] };
/** null: the scene leaves this track or macro alone. */
export type JamScene = {
  name: string;
  mutes: (boolean | null)[];
  macros: (number | null)[];
  pattern: number | null;
  bars: number;
};
export const PUNCHES = ["fill", "repeat", "dub", "cut"] as const;
export type Punch = (typeof PUNCHES)[number];
export type PerformanceSetup = {
  scenes: (JamScene | null)[];
  macros: JamMacro[];
  repeat: { tracks: number[]; ticks: number };
  dub: { tracks: number[]; send: 0 | 1; amount: number };
  cut: { tracks: number[] };
  timing: { pattern: LaunchTiming; mute: "now" | "bar"; scene: LaunchTiming };
};

const allTracks = Array.from({ length: TRACK_COUNT }, (_, i) => i);
/** The factory macros reach every track and are heard without any setup:
 * the track macros 1–4 do nothing until a sound routes them. */
export const DEFAULT_SETUP: PerformanceSetup = {
  scenes: Array(SCENE_COUNT).fill(null),
  macros: [
    { name: "FILTER", targets: [{ track: "all", param: "cutoff", amount: -.6 }, { track: "all", param: "resonance", amount: .15 }] },
    { name: "SPACE", targets: [{ track: "all", param: "send2", amount: .6 }, { track: "all", param: "send1", amount: .25 }] },
    { name: "TENSION", targets: [{ track: "all", param: "drive", amount: .5 }, { track: "all", param: "resonance", amount: .35 }, { track: "all", param: "cutoff", amount: .15 }] },
    { name: "TIGHT", targets: [{ track: "all", param: "decay", amount: -.4 }, { track: "all", param: "release", amount: -.5 }] },
  ],
  repeat: { tracks: [0, 1, 2, 3], ticks: 2 },
  dub: { tracks: allTracks, send: 0, amount: .8 },
  cut: { tracks: [0, 1, 2, 3] },
  timing: { pattern: "pass", mute: "now", scene: "bar" },
};
export const setupOf = (project: { performance?: PerformanceSetup }) => project.performance ?? DEFAULT_SETUP;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const between = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const name = (value: unknown, fallback: string) => typeof value === "string" ? value.trim().slice(0, PERFORMANCE_NAME_MAX) || fallback : fallback;
const trackList = (value: unknown, fallback: number[]) => Array.isArray(value) ? allTracks.filter((i) => value.includes(i)) : [...fallback];
const oneOf = <T,>(value: unknown, options: readonly T[], fallback: T) => options.includes(value as T) ? value as T : fallback;

/** `valid`: whether a parameter id exists (also of an effect plugin). */
export function sanitizePerformance(value: unknown, valid: (id: string) => boolean): PerformanceSetup | undefined {
  if (!isRecord(value)) return undefined;
  const record = (key: string) => isRecord(value[key]) ? value[key] as Record<string, unknown> : {};
  const list = (key: string) => Array.isArray(value[key]) ? value[key] as unknown[] : [];
  const base = DEFAULT_SETUP, scenes = list("scenes"), macros = list("macros");
  const repeat = record("repeat"), dub = record("dub"), cut = record("cut"), timing = record("timing");
  return {
    scenes: base.scenes.map((_, i) => {
      const scene = scenes[i];
      if (!isRecord(scene)) return null;
      const mutes = Array.isArray(scene.mutes) ? scene.mutes : [], positions = Array.isArray(scene.macros) ? scene.macros : [];
      return {
        name: name(scene.name, `SZENE ${i + 1}`),
        mutes: allTracks.map((track) => typeof mutes[track] === "boolean" ? mutes[track] as boolean : null),
        macros: base.macros.map((_, m) => typeof positions[m] === "number" ? between(positions[m], 0, 1, 0) : null),
        pattern: Number.isInteger(scene.pattern) && (scene.pattern as number) >= 0 && (scene.pattern as number) < PATTERN_COUNT ? scene.pattern as number : null,
        bars: oneOf(scene.bars, SCENE_BARS as readonly number[], 0),
      };
    }),
    macros: base.macros.map((fallback, i) => {
      const macro = macros[i];
      if (!isRecord(macro)) return fallback;
      return {
        name: name(macro.name, fallback.name),
        targets: (Array.isArray(macro.targets) ? macro.targets : []).flatMap((target): MacroTarget[] => {
          if (!isRecord(target) || typeof target.param !== "string" || target.param !== "fader" && !valid(target.param)) return [];
          const track = target.track === "all" || Number.isInteger(target.track) && allTracks.includes(target.track as number)
            ? target.track as number | "all" : undefined;
          return track === undefined ? [] : [{ track, param: target.param as MacroParam, amount: between(target.amount, -1, 1, 0) }];
        }).slice(0, MACRO_TARGETS_MAX),
      };
    }),
    repeat: { tracks: trackList(repeat.tracks, base.repeat.tracks), ticks: oneOf(repeat.ticks, REPEAT_TICKS as readonly number[], base.repeat.ticks) },
    dub: { tracks: trackList(dub.tracks, base.dub.tracks), send: dub.send === 1 ? 1 : 0, amount: between(dub.amount, 0, 1, base.dub.amount) },
    cut: { tracks: trackList(cut.tracks, base.cut.tracks) },
    timing: {
      pattern: oneOf(timing.pattern, ["now", "bar", "pass"] as const, base.timing.pattern),
      mute: oneOf(timing.mute, ["now", "bar"] as const, base.timing.mute),
      scene: oneOf(timing.scene, ["now", "bar", "pass"] as const, base.timing.scene),
    },
  };
}
