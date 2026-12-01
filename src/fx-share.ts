// Lifecycle helpers of the effect graphs and the pool of shared send
// effects (see effects.ts and worklet-rack.ts).
import type { FxSlot } from "./model";
type Context = AudioContext | OfflineAudioContext;
type Activity = { at: number; active: boolean };
/** Wet activity over time, mirroring the wet gain's automation timeline:
 * scheduled updates append, live changes cancel later events. */
export class ActivityTimeline {
  private events: Activity[] = [];
  record(at: number, active: boolean, cancelLater: boolean) {
    if (cancelLater) this.events = this.events.filter((e) => e.at < at);
    this.events.push({ at, active });
    this.events.sort((a, b) => a.at - b.at);
  }
  /** Drop history before `now`, keeping the state that is still in effect. */
  prune(now: number) {
    let current = -1;
    for (let i = 0; i < this.events.length && this.events[i].at <= now; i++) current = i;
    if (current > 0) this.events = this.events.slice(current);
  }
  /** The last event of the timeline, i.e. the state that remains afterwards. */
  get last() { return this.events.at(-1); }
  clear() { this.events = []; }
}
/** Calls `onIdle` once a timeline has ended inactive for `delay` seconds.
 * Offline rendering schedules everything up front and never releases. */
export class IdleWatch {
  private timer?: number;
  readonly activity = new ActivityTimeline();
  constructor(private c: Context, private delay: () => number, private onIdle: () => void) {}
  plan() {
    this.cancel();
    const c = this.c;
    if (!(c instanceof AudioContext)) return;
    this.activity.prune(c.currentTime);
    const last = this.activity.last;
    if (!last || last.active) return;
    const fire = () => {
      this.timer = undefined;
      if (this.activity.last !== last) return;
      // Wall time can run ahead of a suspended audio clock.
      const remaining = last.at + this.delay() - c.currentTime;
      if (remaining > 0) { this.timer = window.setTimeout(fire, remaining * 1000 + 10); return; }
      this.onIdle();
    };
    this.timer = window.setTimeout(fire, Math.max(0, last.at + this.delay() - c.currentTime) * 1000 + 10);
  }
  cancel() {
    if (this.timer !== undefined) window.clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/** A shared effect instance: one per distinct setting, fed by track sends. */
export interface SharedEngine {
  key: string;
  readonly slot: FxSlot;
  readonly mode: string;
  readonly input: AudioNode;
  users: number;
  lastUse: number;
  /** Seconds the instance keeps sounding after its last input. */
  tail: number;
  dispose(): void;
}
/** Shared send effects: one instance per distinct reverb/delay setting
 * instead of one per track. Instances live while used plus their tail. */
export class SharedFxPool {
  private engines = new Map<string, SharedEngine>();
  private timers = new Map<SharedEngine, number>();
  constructor(private c: Context, readonly output: AudioNode) {}
  /** Number of running instances (diagnostics/benchmarks). */
  get size() { return this.engines.size; }
  has(key: string) { return this.engines.has(key); }
  acquire<T extends SharedEngine>(key: string, create: () => T): T {
    let engine = this.engines.get(key) as T | undefined;
    if (!engine) {
      engine = create();
      this.engines.set(key, engine);
    }
    engine.users++;
    const timer = this.timers.get(engine);
    if (timer !== undefined) { window.clearTimeout(timer); this.timers.delete(engine); }
    return engine;
  }
  /** Re-registers a privately used instance whose settings changed. */
  rekey(engine: SharedEngine, key: string) {
    if (this.engines.get(engine.key) === engine) this.engines.delete(engine.key);
    engine.key = key;
    this.engines.set(key, engine);
  }
  /** `until` is the time of the user's last signal; its tail must finish. */
  release(engine: SharedEngine, until: number) {
    engine.users = Math.max(0, engine.users - 1);
    engine.lastUse = Math.max(engine.lastUse, until);
    const c = this.c;
    if (engine.users > 0 || !(c instanceof AudioContext)) return;
    const check = () => {
      this.timers.delete(engine);
      if (engine.users > 0) return;
      const remaining = engine.lastUse + engine.tail - c.currentTime;
      if (remaining > 0) { this.timers.set(engine, window.setTimeout(check, remaining * 1000 + 10)); return; }
      if (this.engines.get(engine.key) === engine) this.engines.delete(engine.key);
      engine.dispose();
    };
    check();
  }
  dispose() {
    for (const timer of this.timers.values()) window.clearTimeout(timer);
    this.timers.clear();
    for (const engine of this.engines.values()) engine.dispose();
    this.engines.clear();
  }
}
/** Tracks share reverb/delay instances through these, see SharedFxPool. */
export type FxSharing = { pool: SharedFxPool; level: AudioNode };
