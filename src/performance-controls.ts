import type { SynthEngine, Transport } from "./audio";
import { audibleTracks, trackTitle } from "./model";
import type { Project, Track } from "./model";
import { MACRO_COUNT, PUNCHES, setupOf } from "./performance-model";
import type { JamScene, PerformanceSetup, Punch } from "./performance-model";
import { freeTracks, jam, launchedProject, launchedState, performed } from "./performance";
import type { Launch } from "./performance";
import { FILTER_DEAD } from "./performance-filter";
import type { FilterPoint } from "./performance-filter";

/** A pad held longer than this acts only while it is held. */
const HOLD_MS = 250;
/** Macro drags reach the engine at most this often: a macro can move every
 * parameter of all twelve tracks. */
const MOVE_MS = 30;

export type JamApp = {
  engine: () => SynthEngine | null;
  transport: () => Transport | null;
  /** The project as edited. */
  project: () => Project;
  /** The project as it plays without the Performance view. */
  base: () => Project;
  /** Changes the project as a pattern switch does: no undo step, no redo lost. */
  commit: (project: Project) => void;
  selectPattern: (pattern: number, immediate: boolean) => void;
  cued: () => number | null;
  fill: () => boolean;
  setFill: (on: boolean) => void;
  /** Hands what plays to the engine and plans on. */
  refresh: () => void;
};
type Release = (cancelled: boolean) => void;

/** What the pads and keys of the Performance view do. One for the app: held
 * keys and pads, waiting launches and latches outlive the page. */
class JamControls {
  app!: JamApp;
  private held = new Map<string, Release>();
  private moveTimer: number | undefined;
  private movedAt = 0;
  private stage?: { base: Project; state: ReturnType<typeof jam.get>; ids: string; result: Project };

  constructor() {
    jam.onChange = (moving) => {
      this.sync();
      if (!moving) { this.refresh(); return; }
      this.moveTimer ??= window.setTimeout(() => this.refresh(), Math.max(0, this.movedAt + MOVE_MS - performance.now()));
    };
    jam.clock = () => this.now();
  }
  private now() { return this.app.engine()?.context.currentTime ?? 0; }
  private get running() { return !!this.app.transport()?.running; }
  private get setup() { return setupOf(this.app.project()); }
  private refresh() {
    if (this.moveTimer !== undefined) window.clearTimeout(this.moveTimer);
    this.moveTimer = undefined;
    this.movedAt = performance.now();
    this.app.refresh();
  }
  /** What the transport itself plays: FILL and REPEAT. */
  sync() {
    const transport = this.app.transport(), { punches, filter } = jam.get(), { repeat } = this.setup;
    this.app.engine()?.setMixFilter(filter);
    if (!transport) return;
    transport.fill = this.app.fill() || punches.has("fill");
    transport.repeat = punches.has("repeat") ? { tracks: new Set(repeat.tracks), ticks: repeat.ticks } : null;
  }
  /** A new transport (audio started or restarted). */
  attach(transport: Transport) {
    transport.launched = (ids) => this.staged(ids);
    transport.onLaunch = (id, time) => {
      const launch = jam.get().launches.find((l) => l.id === id);
      if (launch) this.land(launch, time);
    };
    this.sync();
  }
  /** What plays once these launches are heard. The transport asks with every
   * plan until then and compares by identity. */
  private staged(ids: number[]) {
    const base = this.app.base(), state = jam.get(), key = ids.join();
    if (this.stage?.base !== base || this.stage.state !== state || this.stage.ids !== key) {
      const launches = ids.flatMap((id) => state.launches.find((launch) => launch.id === id) ?? []);
      this.stage = { base, state, ids: key, result: performed(launches.reduce(launchedProject, base), launches.reduce(launchedState, state)) };
    }
    return this.stage.result;
  }
  /** A launch is heard from `time` on: into the project and the macros. */
  private land(launch: Launch, time: number) {
    this.stage = undefined;
    const project = this.app.project(), next = launchedProject(project, launch);
    jam.set({ launches: jam.get().launches.filter((l) => l !== launch), ...(launch.scene !== undefined && { scene: launch.scene }) }, true);
    if (launch.macros) jam.move(launch.macros, time, this.running ? (launch.bars ?? 0) * 240 / project.tempo : 0, true);
    if (next !== project) this.app.commit(next);
  }
  private launch(...launches: Launch[]) {
    const transport = this.app.transport();
    if (!transport?.running || !launches.length) return;
    jam.set({ launches: [...jam.get().launches, ...launches] }, true);
    for (const { id, quantize, pattern } of launches) transport.launch({ id, quantize, pattern });
    // Only now: planned one by one, some could miss the bar line of the others.
    transport.plan();
  }
  /** Takes waiting launches back; one the transport has planned still plays. */
  private withdraw(which: (launch: Launch) => boolean) {
    const transport = this.app.transport();
    const launches = jam.get().launches.filter((launch) => !which(launch) || transport?.withdraw(launch.id) === false);
    if (launches.length !== jam.get().launches.length) jam.set({ launches }, true);
  }
  /** Another pattern was chosen: the one waiting here no longer comes. */
  withdrawPattern() {
    this.withdraw((launch) => launch.pattern !== undefined && launch.scene === undefined);
    // Of a waiting scene, everything but its pattern still comes.
    if (jam.get().launches.some(({ pattern }) => pattern !== undefined))
      jam.set({ launches: jam.get().launches.map((launch) => launch.pattern === undefined ? launch : { ...launch, pattern: undefined }) }, true);
  }

  /** A pad or key goes down (`press`) and up. Every press is released once,
   * also by a lost pointer, a window that loses focus or another view
   * (`cancelled`): then a pad does not switch, it only returns. */
  press(key: string, press: () => Release | void) {
    if (this.held.has(key)) return;
    this.held.set(key, () => {});
    const release = press();
    if (release) this.held.set(key, release);
  }
  release(key: string, cancelled = false) {
    const release = this.held.get(key);
    this.held.delete(key);
    release?.(cancelled);
  }
  releaseAll() { for (const key of [...this.held.keys()]) this.release(key, true); }

  /** Track pads: a tap switches the mute (now or on the next bar), a longer
   * press reverses it only while it lasts. With Shift it is only marked, see
   * switchMarked. */
  track(index: number, shift = false): Release | void {
    const track = this.app.project().tracks[index];
    if (!track || freeTracks(this.app.project().tracks)[index]) return;
    if (shift) {
      const marked = new Set(jam.get().marked);
      if (!marked.delete(index)) marked.add(index);
      jam.set({ marked }, true);
      return;
    }
    this.switchMarked(index);
    const mute = !track.mute, at = performance.now();
    if (this.setup.timing.mute === "now" || !this.running) {
      jam.flip(index, mute);
      return (cancelled) => {
        if (cancelled || performance.now() - at >= HOLD_MS) { jam.flip(index, null); return; }
        this.withdrawMute(index);
        jam.flip(index, null, true);
        this.app.commit(launchedProject(this.app.project(), { id: 0, quantize: "bar", mutes: { [index]: mute } }));
        this.refresh();
      };
    }
    let momentary = false;
    const timer = window.setTimeout(() => { momentary = true; jam.flip(index, mute); }, HOLD_MS);
    return (cancelled) => {
      window.clearTimeout(timer);
      if (momentary) { jam.flip(index, null); return; }
      // A second tap takes the waiting switch back.
      if (cancelled || this.withdrawMute(index)) return;
      this.launch({ id: jam.nextId(), quantize: "bar", mutes: { [index]: mute } });
    };
  }
  /** Shift is released: every marked track switches, all at the same time (now
   * or on the next bar), as with M and S in the step sequencer. `except`: a pad
   * pressed without Shift, which acts for itself. */
  switchMarked(except?: number) {
    const { marked } = jam.get();
    if (!marked.size) return;
    jam.set({ marked: new Set() }, true);
    const { tracks } = this.app.project(), unused = freeTracks(tracks);
    const mutes = [...marked].filter((i) => i !== except && tracks[i] && !unused[i])
      .map((i) => ({ track: i, mute: !tracks[i].mute, waited: this.withdrawMute(i) }));
    if (this.setup.timing.mute === "now" || !this.running) {
      this.app.commit(launchedProject(this.app.project(), { id: 0, quantize: "bar", mutes: Object.fromEntries(mutes.map(({ track, mute }) => [track, mute])) }));
      this.refresh();
      return;
    }
    // One launch each, so that every one can be taken back by itself. One that
    // was waiting already is taken back, as with a tap.
    this.launch(...mutes.filter(({ waited }) => !waited).map(({ track, mute }): Launch => ({ id: jam.nextId(), quantize: "bar", mutes: { [track]: mute } })));
  }
  private withdrawMute(index: number) {
    const count = jam.get().launches.length;
    this.withdraw((launch) => launch.scene === undefined && launch.mutes?.[index] !== undefined);
    return jam.get().launches.length < count;
  }

  pattern(index: number) {
    const { pattern: timing } = this.setup.timing, active = this.app.project().activePattern;
    const waiting = jam.get().launches.find(({ pattern }) => pattern !== undefined)?.pattern ?? this.app.cued();
    this.withdrawPattern();
    if (!this.running || timing === "now") { this.app.selectPattern(index, true); return; }
    // The playing or the waiting pattern again: it stays as it is.
    if (index === active || index === waiting) { this.app.selectPattern(active, false); return; }
    if (timing === "pass") { this.app.selectPattern(index, false); return; }
    this.app.selectPattern(active, false);
    this.launch({ id: jam.nextId(), quantize: "bar", pattern: index });
  }

  /** Launches a scene; launched again while it waits, it is taken back. */
  scene(index: number) {
    const scene = this.setup.scenes[index];
    if (!scene) return;
    const waiting = jam.get().launches.find((launch) => launch.scene !== undefined);
    this.withdraw((launch) => launch.scene !== undefined);
    if (waiting?.scene === index) return;
    const { scene: timing } = this.setup.timing, now = timing === "now" || !this.running;
    const launch: Launch = {
      id: jam.nextId(), quantize: timing === "pass" ? "pass" : "bar", scene: index, clearSolo: true, bars: scene.bars, macros: scene.macros,
      mutes: Object.fromEntries(scene.mutes.flatMap((mute, track) => mute === null ? [] : [[track, mute]])),
      ...(scene.pattern !== null && { pattern: scene.pattern }),
    };
    if (scene.pattern !== null) this.withdrawPattern();
    if (!now) {
      if (scene.pattern !== null) this.app.selectPattern(this.app.project().activePattern, false);
      this.launch(launch);
      return;
    }
    this.withdraw((l) => l.mutes !== undefined);
    this.land(launch, this.now());
    if (scene.pattern !== null && scene.pattern !== this.app.project().activePattern) this.app.selectPattern(scene.pattern, true);
    this.refresh();
  }
  /** A scene of what is heard now: mutes with solo and held pads, macros. */
  capture(name: string): JamScene {
    const project = performed(this.app.project(), jam.get()), free = freeTracks(this.app.project().tracks), audible = audibleTracks(project.tracks);
    return { name, mutes: audible.map((on, i) => free[i] ? null : !on), macros: [...jam.target], pattern: null, bars: 0 };
  }

  /** The filter pad: back to the middle on release, unless LATCH holds it. */
  filter(point: FilterPoint | null) {
    const next = point && Math.abs(point.x) > FILTER_DEAD ? point : null;
    if (!next && !jam.get().filter) return;
    // Only the mix changes: the tracks need no update.
    jam.set({ filter: next }, true);
    this.sync();
  }
  punch(punch: Punch): Release {
    if (jam.get().latch && jam.get().punches.has(punch)) {
      jam.punch(punch, false);
      return () => {};
    }
    jam.punch(punch, true);
    return () => { if (!jam.get().latch) jam.punch(punch, false); };
  }
  /** Turning LATCH off ends what it holds, except pads held right now. */
  latch() {
    const latch = !jam.get().latch;
    jam.set({ latch }, true);
    if (latch) return;
    if (!this.held.has("pad:filter")) this.filter(null);
    for (const punch of PUNCHES) if (!this.held.has(`pad:${punch}`) && !this.held.has(`key:${punch}`)) jam.punch(punch, false);
  }
  /** Everything of this view back to the project's own sound. */
  reset() {
    // Released, not only forgotten: a mute pad may still wait to be held.
    this.releaseAll();
    this.withdraw(() => true);
    const { launches } = jam.get();
    if (this.app.cued() !== null) this.app.selectPattern(this.app.project().activePattern, false);
    if (this.app.fill()) this.app.setFill(false);
    jam.reset(true);
    if (launches.length) jam.set({ launches }, true);
    this.sync();
    this.refresh();
  }
  /** Another project opens: nothing of the one before may act on it. */
  forget() {
    this.releaseAll();
    this.stage = undefined;
    this.withdraw(() => true);
    jam.reset(true);
    this.sync();
  }
}
export const jamControls = new JamControls();

/** Whether the project and the macros still are as `scene` set them. */
export function sceneHolds(scene: JamScene, project: Project, macros: readonly number[]) {
  return scene.mutes.every((mute, i) => mute === null || !project.tracks[i] || project.tracks[i].mute === mute) &&
    scene.macros.every((value, i) => value === null || Math.abs(value - (macros[i] ?? 0)) < .005) &&
    (scene.pattern === null || scene.pattern === project.activePattern);
}
/** What a track is, by its machine or its name. */
const plays = (track: Track, what: RegExp) => what.test(track.patch.engine) || what.test(trackTitle(track));
/** Scenes to start from, made from the tracks of the project. */
export function exampleScenes(project: Project): PerformanceSetup["scenes"] {
  const free = freeTracks(project.tracks), drum = project.tracks.map((track) => plays(track, /kick|snare|hat|clap|cymbal|drum|perc|tom\b|rim/i));
  const kick = Math.max(0, project.tracks.findIndex((track) => plays(track, /kick/i)));
  const scene = (name: string, muted: (track: number) => boolean, macros: number[] = [], bars = 0): JamScene => ({
    name, bars, pattern: null, mutes: free.map((unused, i) => unused ? null : muted(i)),
    macros: Array.from({ length: MACRO_COUNT }, (_, i) => macros[i] ?? 0),
  });
  return [
    scene("ALLES", () => false),
    scene("OHNE KICK", (i) => i === kick),
    scene("NUR DRUMS", (i) => !drum[i]),
    scene("OHNE DRUMS", (i) => drum[i], [0, .3]),
    scene("BREAK", (i) => drum[i], [.45, .6], 2),
    scene("BUILD", (i) => i === kick, [0, .3, .8, .5], 4),
    scene("DROP", () => false),
    null,
  ];
}
