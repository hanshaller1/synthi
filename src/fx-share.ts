// Lifecycle helpers of the effect graphs and the pool of shared send
// effects (see effects.ts and worklet-rack.ts).
import type { FxSlot } from "./model";
import { insertByTime } from "./time-order";
type Context = AudioContext | OfflineAudioContext;
type Activity = { at: number; active: boolean };
/** Wet activity over time, mirroring the wet gain's automation timeline:
 * scheduled updates append, live changes cancel later events. */
export class ActivityTimeline {
  private events: Activity[] = [];
  record(at: number, active: boolean, cancelLater: boolean) {
    if (cancelLater) this.events = this.events.filter((e) => e.at < at);
    insertByTime(this.events, { at, active });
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

/** A track's send into a shared instance. */
export interface ShareSender {
  /** Sends a level above 0 and is audible (not muted), see SharedFxPool.sending(). */
  sending: boolean;
  /** When it last stopped sending. */
  stoppedAt: number;
  /** From when the track's send input stays silent: its voices have ended and
   * the effects before the send have rung out (Infinity while it plays). */
  signalEnd(): number;
  /** Moves this send from `previous` to the `fresh` instance. */
  rebind(previous: SharedEngine, fresh: SharedEngine): void;
}
/** A shared effect instance: one per distinct setting, fed by track sends. */
export interface SharedEngine {
  key: string;
  readonly slot: FxSlot;
  readonly mode: string;
  readonly input: AudioNode;
  /** The sends connected to this instance. */
  readonly senders: Set<ShareSender>;
  lastUse: number;
  /** Seconds the instance keeps sounding after its last input. */
  tail: number;
  /** Mutes (`true`) or restores the instance's output from `at`. */
  silence(at: number, silent: boolean): void;
  /** Whether silence(…, true) muted the output. */
  readonly silent: boolean;
  /** A new, empty instance with the same settings. */
  clone(): SharedEngine;
  dispose(): void;
}
/** Output switch of a shared instance, see SharedEngine.silence(). */
export function silenceOutput(gain: AudioParam, at: number, silent: boolean) {
  gain.cancelScheduledValues(at);
  gain.setTargetAtTime(silent ? 0 : 1, at, 0.015);
  // setTargetAtTime only approaches 0; land on it so the output is silent.
  if (silent) gain.setValueAtTime(0, at + 0.15);
}
/** Tracks share reverb/delay instances through these, see SharedFxPool.
 * `level`: the bus mute/solo gain, `signalEnd`: ShareSender.signalEnd() of
 * the track's send at `slot`. */
export type FxSharing = { pool: SharedFxPool; level: AudioNode; signalEnd: (slot: FxSlot) => number };
/** Shared send effects: one instance per distinct reverb/delay setting
 * instead of one per track. Instances live while used plus their tail.
 *
 * Switching an insert off or muting its track stops it at once, tail
 * included. A shared instance does the same: when a track stops sending
 * because of that (`cut`) and no other send has signal left in the instance,
 * the instance is muted, or, while other tracks still send, replaced by an
 * empty one for them. Only while another track's tail is mixed into the same
 * instance does the stopped track's tail ring out, as it cannot be removed
 * separately. A track moving its effect to the insert lets its tail ring out
 * here, as the insert's would. */
export class SharedFxPool {
  private engines = new Map<string, SharedEngine>();
  private timers = new Map<SharedEngine, number>();
  /** The send whose stop muted an instance. */
  private silencedBy = new Map<SharedEngine, ShareSender>();
  /** Instances waiting for their release (also after a renewal). */
  private retiring = new Set<SharedEngine>();
  constructor(private c: Context, readonly output: AudioNode) {}
  /** Number of running instances (diagnostics/benchmarks). */
  get size() { return this.engines.size; }
  has(key: string) { return this.engines.has(key); }
  acquire<T extends SharedEngine>(key: string, create: () => T, sender: ShareSender): T {
    let engine = this.engines.get(key) as T | undefined;
    if (!engine) {
      engine = create();
      this.engines.set(key, engine);
    }
    engine.senders.add(sender);
    this.retiring.delete(engine);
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
  /** A track starts or stops sending, see the class comment. */
  sending(engine: SharedEngine, sender: ShareSender, sending: boolean, at: number, cut: boolean) {
    if (sender.sending === sending) return;
    sender.sending = sending;
    if (sending) {
      if (!engine.silent) return;
      // The same track resumes (e.g. unmuted): like an insert behind its
      // mute, what is still ringing comes back. Another track starts empty.
      if (this.silencedBy.get(engine) === sender) { engine.silence(at, false); this.silencedBy.delete(engine); }
      else this.renew(engine, at);
      return;
    }
    sender.stoppedAt = at;
    if (!cut || engine.silent) return;
    const others = [...engine.senders].filter((other) => other !== sender);
    // Signal of another send that is still in the instance at `at`.
    const ringing = others.some((other) => Math.min(other.sending ? Infinity : other.stoppedAt, other.signalEnd()) + engine.tail > at);
    if (ringing) return;
    if (others.some((other) => other.sending)) this.renew(engine, at);
    else { engine.silence(at, true); this.silencedBy.set(engine, sender); }
  }
  /** Replaces an instance by an empty one with the same settings; the old one
   * fades out with what it holds. */
  private renew(engine: SharedEngine, at: number) {
    const fresh = engine.clone();
    fresh.lastUse = engine.lastUse;
    if (this.engines.get(engine.key) === engine) this.engines.set(engine.key, fresh);
    for (const sender of [...engine.senders]) { fresh.senders.add(sender); sender.rebind(engine, fresh); }
    engine.senders.clear();
    this.silencedBy.delete(engine);
    engine.silence(at, true);
    this.retire(engine, at + 0.2);
  }
  /** `until` is the time of the sender's last signal; its tail must finish. */
  release(engine: SharedEngine, until: number, sender: ShareSender) {
    engine.senders.delete(sender);
    engine.lastUse = Math.max(engine.lastUse, until);
    if (engine.senders.size > 0) return;
    // A muted instance has no audible tail left once its fade is over.
    this.retire(engine, engine.lastUse + (engine.silent ? 0.2 : engine.tail));
  }
  private retire(engine: SharedEngine, end: number) {
    const c = this.c;
    this.retiring.add(engine);
    // Offline graphs are built before rendering and keep every instance.
    if (!(c instanceof AudioContext)) return;
    const check = () => {
      this.timers.delete(engine);
      if (engine.senders.size > 0) { this.retiring.delete(engine); return; }
      const remaining = end - c.currentTime;
      if (remaining > 0) { this.timers.set(engine, window.setTimeout(check, remaining * 1000 + 10)); return; }
      if (this.engines.get(engine.key) === engine) this.engines.delete(engine.key);
      this.silencedBy.delete(engine);
      this.retiring.delete(engine);
      engine.dispose();
    };
    const timer = this.timers.get(engine);
    if (timer !== undefined) window.clearTimeout(timer);
    check();
  }
  dispose() {
    for (const timer of this.timers.values()) window.clearTimeout(timer);
    this.timers.clear();
    const engines = new Set([...this.engines.values(), ...this.retiring]);
    for (const engine of engines) engine.dispose();
    this.engines.clear();
    this.retiring.clear();
    this.silencedBy.clear();
  }
}
