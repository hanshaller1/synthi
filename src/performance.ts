import { useSyncExternalStore } from "react";
import { isFreeTrack } from "./model";
import type { Project, Track } from "./model";
import { MACRO_COUNT, setupOf } from "./performance-model";
import type { MacroParam, PerformanceSetup, Punch } from "./performance-model";
import { keep, movedFader, movedPatch, movesKey } from "./performance-patch";
import type { Move, Moves } from "./performance-patch";
import type { FilterPoint } from "./performance-filter";

/** Something that waits for the next bar or the end of the pattern: a
 * pattern, mutes ("set to", not "toggle") and, from a scene, macros. */
export type Launch = {
  id: number;
  quantize: "bar" | "pass";
  pattern?: number;
  mutes?: Readonly<Record<number, boolean>>;
  /** A scene sets the whole mix: tracks left on solo would override it. */
  clearSolo?: boolean;
  macros?: readonly (number | null)[];
  /** Bars the macros take to get there. */
  bars?: number;
  scene?: number;
};
/** What the Performance view does to the sound while it is played. None of it
 * is in the project, its undo history or a file. */
export type JamState = {
  latch: boolean;
  /** Punch effects that act, held or latched. */
  punches: ReadonlySet<Punch>;
  /** Mutes that hold only as long as their pad is held. */
  flips: ReadonlyMap<number, boolean>;
  /** Tracks marked with Shift: their mutes switch when Shift is released. */
  marked: ReadonlySet<number>;
  /** Macro positions, 0 (no effect) to 1. */
  macros: readonly number[];
  /** The filter pad; null in its middle. */
  filter: FilterPoint | null;
  /** The scene launched last. */
  scene: number | null;
  launches: readonly Launch[];
};
const still: readonly number[] = Array(MACRO_COUNT).fill(0);
export const IDLE: JamState = { latch: false, punches: new Set(), flips: new Map(), marked: new Set(), macros: still, filter: null, scene: null, launches: [] };

type Glide = { from: readonly number[]; to: readonly number[]; start: number; end: number };

class JamStore {
  private state: JamState = IDLE;
  private readonly listeners = new Set<() => void>();
  private glide: Glide | null = null;
  private timer: number | undefined;
  private serial = 0;
  /** The app: hands the changed sound to the engine. `moving`: a control is
   * being dragged, the next change follows at once. */
  onChange: (moving: boolean) => void = () => {};
  /** The audio clock, for macros that move over several bars. */
  clock: () => number = () => 0;
  readonly get = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  /** `quiet`: the caller brings the engine up to date itself. */
  set(partial: Partial<JamState>, quiet = false, moving = false) {
    this.state = { ...this.state, ...partial };
    if (!quiet) this.onChange(moving);
    for (const listener of this.listeners) listener();
  }
  nextId() { return ++this.serial; }
  punch(punch: Punch, on: boolean) {
    if (this.state.punches.has(punch) === on) return;
    const punches = new Set(this.state.punches);
    if (on) punches.add(punch); else punches.delete(punch);
    this.set({ punches });
  }
  /** `mute` null: the project's own mute again. */
  flip(track: number, mute: boolean | null, quiet = false) {
    if (this.state.flips.get(track) === (mute ?? undefined)) return;
    const flips = new Map(this.state.flips);
    if (mute === null) flips.delete(track); else flips.set(track, mute);
    this.set({ flips }, quiet);
  }
  /** Where the macros are going: their positions, unless a scene moves them. */
  get target() { return this.glide?.to ?? this.state.macros; }
  turn(macro: number, value: number) {
    // A hand on one macro takes it out of the scene's movement.
    if (this.glide) this.glide = { ...this.glide, from: this.glide.from.map((v, i) => i === macro ? value : v), to: this.glide.to.map((v, i) => i === macro ? value : v) };
    this.set({ macros: this.state.macros.map((v, i) => i === macro ? value : v) }, false, true);
  }
  /** Moves the macros to `to` (null: stay) within `seconds` from `start` on. */
  move(to: readonly (number | null)[], start: number, seconds: number, quiet = false) {
    const target = this.target.map((v, i) => to[i] ?? v);
    this.endGlide();
    if (seconds <= 0) { this.set({ macros: target }, quiet); return; }
    this.glide = { from: this.state.macros, to: target, start, end: start + seconds };
    this.timer = window.setInterval(() => this.advance(), 40);
  }
  private advance() {
    const glide = this.glide;
    if (!glide) return;
    const now = this.clock(), t = Math.max(0, Math.min(1, (now - glide.start) / (glide.end - glide.start)));
    if (t >= 1) this.endGlide();
    // Steps of 1/500: finer ones are not heard and would only cost updates.
    const macros = glide.from.map((from, i) => t >= 1 ? glide.to[i] : Math.round((from + (glide.to[i] - from) * t) * 500) / 500);
    if (macros.some((v, i) => v !== this.state.macros[i])) this.set({ macros });
  }
  private endGlide() {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
    this.glide = null;
  }
  /** Playback ended: nothing waits, and macros on their way arrive. Held pads,
   * latches and macro positions stay, as they are seen on the page. */
  halt() {
    const macros = this.target;
    this.endGlide();
    if (this.state.launches.length || macros !== this.state.macros) this.set({ launches: [], macros }, true);
  }
  /** Back to the sound as it is in the project. */
  reset(quiet = false) {
    this.endGlide();
    // The copies below would keep a closed project's samples in memory.
    applied.length = listMemo.length = 0;
    this.set({ ...IDLE, latch: this.state.latch }, quiet);
  }
}
export const jam = new JamStore();
export const useJam = () => useSyncExternalStore(jam.subscribe, jam.get);
/** Whether the tracks play other than in the project. */
const changesTracks = (state: JamState) =>
  state.punches.size > 0 || state.flips.size > 0 || state.macros.some((v) => v > 0);
/** Whether something of the view is heard that the project does not show. */
export const jamActive = (state: JamState) => changesTracks(state) || state.filter !== null;

const free = new WeakMap<Track[], boolean[]>();
export function freeTracks(tracks: Track[]) {
  let list = free.get(tracks);
  if (!list) free.set(tracks, (list = tracks.map((_, i) => isFreeTrack(tracks, i))));
  return list;
}

/** The moves the macros and DUB make on each track. */
function movesOf(setup: PerformanceSetup, state: JamState, count: number) {
  const tracks: (Map<MacroParam, Move> | undefined)[] = Array(count).fill(undefined);
  const move = (track: number, param: MacroParam, change: (before: Move) => Move) => {
    if (track >= count) return;
    const moves = tracks[track] ??= new Map();
    moves.set(param, change(moves.get(param) ?? { shift: 0 }));
  };
  setup.macros.forEach(({ targets }, i) => {
    const position = state.macros[i] ?? 0;
    if (!position) return;
    for (const { track, param, amount } of targets) if (amount)
      for (const id of track === "all" ? tracks.keys() : [track]) move(id, param, (m) => ({ ...m, shift: m.shift + amount * position }));
  });
  if (state.punches.has("dub")) for (const track of setup.dub.tracks)
    move(track, setup.dub.send ? "send2" : "send1", (m) => ({ ...m, floor: setup.dub.amount }));
  return tracks as readonly (Moves | undefined)[];
}

const trackMemo = new WeakMap<Track, { key: string; track: Track }[]>();
const listMemo: Track[][] = [];
const projectMemo = new WeakMap<Project, { tracks: Track[]; project: Project }[]>();
const applied: { project: Project; state: JamState; result: Project }[] = [];
/** `project` as it sounds with everything the Performance view does to it. It
 * is only for playback: never edited, stored or shown. The project itself
 * while nothing acts, and the same object until something changes. */
export function performed(project: Project, state: JamState): Project {
  if (!changesTracks(state)) return project;
  const known = applied.find((entry) => entry.project === project && entry.state === state);
  if (known) return known.result;
  const setup = setupOf(project), unused = freeTracks(project.tracks), moves = movesOf(setup, state, project.tracks.length);
  const cut = state.punches.has("cut") ? setup.cut.tracks : [];
  const tracks = project.tracks.map((track, i) => {
    if (unused[i]) return track;
    const mute = cut.includes(i) || (state.flips.get(i) ?? track.mute), change = moves[i];
    if (mute === track.mute && !change) return track;
    const key = `${mute}|${change ? movesKey(change) : ""}`, kept = trackMemo.get(track) ?? [];
    trackMemo.set(track, kept);
    const before = kept.find((entry) => entry.key === key);
    if (before) return before.track;
    const fader = change?.get("fader");
    return keep(kept, { key, track: { ...track, mute, ...(change && { patch: movedPatch(track.patch, change) }),
      ...(fader && { fader: movedFader(track.fader, fader.shift) }) } }).track;
  });
  let result = project;
  if (tracks.some((track, i) => track !== project.tracks[i])) {
    const list = listMemo.find((l) => l.length === tracks.length && l.every((track, i) => track === tracks[i])) ?? keep(listMemo, tracks);
    const kept = projectMemo.get(project) ?? [];
    projectMemo.set(project, kept);
    result = (kept.find((entry) => entry.tracks === list) ?? keep(kept, { tracks: list, project: { ...project, tracks: list } })).project;
  }
  return keep(applied, { project, state, result }).result;
}

/** The project after `launch`; its pattern follows from the transport. */
export function launchedProject(project: Project, { mutes, clearSolo }: Launch): Project {
  if (!mutes && !clearSolo) return project;
  const tracks = project.tracks.map((track) => {
    const mute = mutes?.[track.id] ?? track.mute, solo = clearSolo ? false : track.solo;
    return mute === track.mute && solo === track.solo ? track : { ...track, mute, solo };
  });
  return tracks.every((track, i) => track === project.tracks[i]) ? project : { ...project, tracks };
}
/** The macros once `launch` is heard; those that take their time start then. */
export const launchedState = (state: JamState, { macros, bars }: Launch): JamState =>
  macros && !bars && macros.some((v, i) => v !== null && v !== state.macros[i])
    ? { ...state, macros: state.macros.map((v, i) => macros[i] ?? v) } : state;
