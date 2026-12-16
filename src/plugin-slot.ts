import type { FxSlot, Patch } from "./model";
import { getParameter } from "./parameters";
import { pluginParameterId } from "./plugin-parameters";
import { notifyPluginInstances, readyPlugin } from "./plugin-host";
import type { LoadedPlugin } from "./plugin-host";
import type { PluginInstance, PluginMonitor } from "./plugin-api";
import { IdleWatch } from "./fx-share";
import type { TransportBeat } from "./fx-worklet";
import { FX_SLOT_KEEP, fxSlotLead } from "./stage-slot";
import { attachPluginClock } from "./plugin-clock";

type Context = AudioContext | OfflineAudioContext;
export type ScaleKey = { root: number; intervals: readonly number[] } | null;
/** A track's scale over time (see SynthEngine.setTrackScale), for plugin
 * instances made later: a WAV export plans every scale change before the
 * first note, and an instance created then must start with the key of its
 * moment and still get the changes after it. */
export class KeyTimeline {
  private changes: { key: ScaleKey; at: number }[] = [{ key: null, at: -Infinity }];
  /** The change in effect at `now` (the first one is always in effect). */
  private current(now: number) {
    let index = 0;
    for (let i = 1; i < this.changes.length; i++) if (this.changes[i].at <= now) index = i;
    return index;
  }
  set(key: ScaleKey, at: number, now: number) {
    // A change replaces what was planned from its time on; of the past only
    // the key in effect now still matters.
    this.changes = this.changes.filter((change) => change.at < at);
    this.changes.push({ key, at });
    this.changes = this.changes.slice(this.current(now));
  }
  /** Gives an instance the key in effect `now` and every change after it. */
  apply(setKey: (key: ScaleKey, at: number) => void, now: number) {
    const index = this.current(now);
    setKey(this.changes[index].key, now);
    for (const change of this.changes.slice(index + 1)) setKey(change.key, change.at);
  }
}
export type RunningPlugin = {
  plugin: LoadedPlugin;
  instance: PluginInstance;
  /** Stops the sequencer clock for the instance. */
  detachClock?: () => void;
  input: GainNode;
  output: GainNode;
  /** Values last set by live edits (see WorkletFxStage.update). */
  live: Map<string, number>;
  ready: number;
  alignedAt?: number;
  cutAt?: number;
  timer?: number;
};

type SlotUpdate = {
  live: boolean;
  enabled: boolean;
  keep: boolean;
  beat?: TransportBeat;
  livePatch?: Patch;
  previous?: Patch;
};

/**
 * A Track FX slot that can play an effect plugin instead of its built-in
 * stage. Created on first use, so racks without plugins keep their graph.
 *
 *   entry → builtin → stage → exit
 *   entry → input → plugin → output → exit   (one pair per plugin instance)
 *
 * Switching between the built-in mode and a plugin crossfades the inputs; the
 * outputs stay summed, so the tail of the effect left behind rings out (the
 * instance is released after the plugin's tail). The slot's bypass closes
 * the plugin outputs, as the built-in bypass does. A chosen plugin that is
 * missing or not ready leaves the slot on bypass (the rack bypasses the
 * stage); the patch and its values stay as they are.
 */
export class PluginSlot {
  readonly entry: GainNode;
  readonly exit: GainNode;
  private builtin: GainNode;
  private current?: RunningPlugin;
  private retired = new Set<RunningPlugin>();
  private levels = new Map<AudioParam, { value: number; at: number }>();
  private watch: IdleWatch;
  private liveUse?: boolean;
  private liveEnabled?: boolean;
  private keep = false;
  private beat?: TransportBeat;
  private tempo?: number;
  constructor(
    private context: Context,
    readonly slot: FxSlot,
    stageHead: AudioNode,
    stageTail: AudioNode,
    private events: { created(running: RunningPlugin): void; released(running: RunningPlugin): void },
    /** The track's scale over time, shared with its rack (see KeyTimeline). */
    private keys: KeyTimeline,
    silent: boolean,
  ) {
    this.entry = context.createGain();
    this.exit = context.createGain();
    this.builtin = context.createGain();
    // A new offline rack has no signal in this path before its first update.
    // Set its initial gain exactly at the export start or first enabling step.
    // Live racks and existing offline paths can already carry dry signal.
    if (context instanceof AudioContext || !silent)
      this.levels.set(this.builtin.gain, { value: 1, at: context.currentTime });
    this.entry.connect(this.builtin).connect(stageHead);
    stageTail.connect(this.exit);
    this.watch = new IdleWatch(context, () => FX_SLOT_KEEP, () => {
      if (this.current) this.release(this.current);
    });
  }
  /** The plugin instance that plays, if any. */
  get running() { return this.current; }
  update(p: Patch, at: number, tempo: number, { live, enabled, keep, beat, livePatch, previous }: SlotUpdate) {
    const choice = p.fxPlugins?.[this.slot];
    const needed = enabled || keep;
    const plugin = choice && (needed || this.current) ? readyPlugin(this.context, choice.id) : undefined;
    const old = this.current;
    if (old?.plugin !== plugin) {
      this.watch.cancel();
      this.watch.activity.clear();
      this.current = undefined;
      if (plugin && needed) {
        const base = livePatch ?? previous ?? p;
        this.current = this.revive(plugin, base, !!livePatch) ?? this.create(plugin, base, tempo, !!livePatch);
      }
    }
    const running = this.current;
    const changed = old !== running;
    const active = !!running && enabled;
    const switchAt = active ? Math.max(at, running.ready) : at;
    if (changed || !live || enabled !== this.liveEnabled) {
      const replaceAt = live || changed ? at : undefined;
      if (switchAt > at && !(old && changed && old.ready <= at ||
        [...this.retired].some(tail => tail.cutAt !== undefined && tail.cutAt > at))) {
        // Panic can cut the outgoing plugin while its replacement still
        // warms up. Open the dry path before scheduling the new handoff.
        this.level(this.builtin.gain, 1, at, replaceAt);
        this.level(this.builtin.gain, 0, switchAt);
      } else this.level(this.builtin.gain, active ? 0 : 1, switchAt, replaceAt);
      if (running) {
        this.level(running.input.gain, active ? 1 : 0, switchAt, replaceAt);
        this.level(running.output.gain, active ? 1 : 0, switchAt, replaceAt);
      }
      for (const tail of this.retired) {
        // Another edit during the lead moves the cut of the still-fed effect
        // to the new handoff, or closes it now if the slot was switched off.
        if (tail.cutAt !== undefined && tail.cutAt > at && (changed || !enabled))
          this.retire(tail, switchAt, at);
        this.level(tail.output.gain, enabled ? 1 : 0, switchAt, replaceAt);
      }
    }
    if (old && changed) {
      // If the outgoing plugin was itself still warming up, drop its queued
      // opening. An already audible one keeps its input until the handoff.
      this.retire(old, old.ready > at ? at : switchAt, at);
      this.level(old.output.gain, enabled && old.ready <= at ? 1 : 0, switchAt, at);
    }
    if (live) this.liveEnabled = enabled;
    if (running) {
      this.values(running, p, at, live);
      if (changed || this.tempo !== tempo || !live) running.instance.setTempo(tempo, at);
      if (changed || this.beat !== beat) this.sync(beat);
      const last = this.watch.activity.last;
      const activityChanged = !last || enabled !== (live ? this.liveUse : last.active);
      if (activityChanged) this.watch.activity.record(at, enabled, live);
      if (activityChanged || keep !== this.keep) this.planRelease(keep);
    }
    if (live) this.liveUse = enabled;
    this.keep = keep;
    this.beat = beat;
    this.tempo = tempo;
    if (changed) notifyPluginInstances();
  }
  private planRelease(keep: boolean) {
    // Keep tracking steps even while a lock holds the instance, so removing
    // the lock does not discard activity already planned for the audio clock.
    if (keep) {
      this.watch.cancel();
      this.watch.activity.prune(this.context.currentTime);
    } else this.watch.plan();
  }
  private values(running: RunningPlugin, p: Patch, at: number, live: boolean) {
    const { manifest } = running.plugin;
    for (const { key } of manifest.parameters) {
      const param = running.instance.parameters.get(key);
      if (!param) continue;
      const value = getParameter(p, pluginParameterId(manifest.id, key));
      if (live) {
        if (running.live.get(key) === value) continue;
        running.live.set(key, value);
        param.cancelScheduledValues(at);
      }
      param.setValueAtTime(value, at);
    }
  }
  private create(plugin: LoadedPlugin, p: Patch, tempo: number, live: boolean): RunningPlugin | undefined {
    let instance: PluginInstance;
    try {
      instance = plugin.module.create(this.context, { wet: false, processor: plugin.processor });
    } catch (error) {
      console.error(`Plugin ${plugin.manifest.id}: create() fehlgeschlagen`, error);
      return undefined;
    }
    const now = this.context.currentTime;
    const input = this.context.createGain(), output = this.context.createGain();
    input.gain.value = output.gain.value = 0;
    this.levels.set(input.gain, { value: 0, at: now });
    this.levels.set(output.gain, { value: 0, at: now });
    this.entry.connect(input).connect(instance.input);
    instance.output.connect(output).connect(this.exit);
    const running: RunningPlugin = { plugin, instance, input, output, live: new Map(), ready: now + fxSlotLead(this.context) };
    // Seed live values before the first step so a later unrelated edit leaves
    // its locks in place.
    this.values(running, p, now, live);
    instance.setTempo(tempo, now);
    this.keys.apply((key, at) => instance.setKey?.(key, at), now);
    running.detachClock = attachPluginClock(this.context, instance);
    this.events.created(running);
    return running;
  }
  private revive(plugin: LoadedPlugin, p: Patch, live: boolean) {
    for (const old of this.retired) {
      if (old.plugin !== plugin) continue;
      this.retired.delete(old);
      if (old.timer !== undefined) window.clearTimeout(old.timer);
      old.timer = undefined;
      old.cutAt = undefined;
      old.live.clear();
      const now = this.context.currentTime;
      this.values(old, p, now, live);
      // A retired instance missed the scale changes since.
      this.keys.apply((key, at) => old.instance.setKey?.(key, at), now);
      return old;
    }
    return undefined;
  }
  private retire(running: RunningPlugin, at: number, replaceAt?: number) {
    this.level(running.input.gain, 0, at, replaceAt);
    running.cutAt = at;
    this.retired.add(running);
    // An export never switches plugins; a live context frees the instance
    // once its tail has rung out.
    if (!(this.context instanceof AudioContext)) return;
    window.clearTimeout(running.timer);
    const end = at + running.plugin.manifest.tail + .25;
    const check = () => {
      const remaining = end - this.context.currentTime;
      if (remaining > 0) running.timer = window.setTimeout(check, remaining * 1000 + 10);
      else this.release(running);
    };
    check();
  }
  private release(running: RunningPlugin) {
    if (running === this.current) {
      this.current = undefined;
      this.watch.cancel();
      this.watch.activity.clear();
    }
    if (running.timer !== undefined) window.clearTimeout(running.timer);
    running.timer = undefined;
    this.retired.delete(running);
    this.events.released(running);
    running.detachClock?.();
    try { running.instance.dispose(); } catch (error) { console.error(error); }
    try { this.entry.disconnect(running.input); } catch { /* Already detached. */ }
    running.input.disconnect();
    running.output.disconnect();
    this.levels.delete(running.input.gain);
    this.levels.delete(running.output.gain);
    notifyPluginInstances();
  }
  // As WorkletRack.level: the first value applies at once; a closed path
  // lands on exactly 0. From `at` on a change replaces what was planned, so
  // a lock that reopens the path within the 40 ms drops the planned 0.
  private level(param: AudioParam, value: number, at: number, replaceAt?: number) {
    const previous = this.levels.get(param);
    if (replaceAt === undefined && previous?.value === value && previous.at <= at) return;
    if (previous === undefined) param.setValueAtTime(value, at);
    else {
      param.cancelScheduledValues(replaceAt ?? at);
      param.setTargetAtTime(value, at, .004);
      if (value === 0) param.setValueAtTime(0, at + .04);
    }
    this.levels.set(param, { value, at });
  }
  /** The AudioParam of a plugin parameter id, for Track-Matrix routes. */
  parameters(id: string): AudioParam[] {
    const running = this.current;
    if (!running) return [];
    const prefix = `plugin.${running.plugin.manifest.id}.`;
    if (!id.startsWith(prefix)) return [];
    const param = running.instance.parameters.get(id.slice(prefix.length));
    return param ? [param] : [];
  }
  /** Queue the first downbeat immediately so the audio thread can hit it
   * even when a main-thread callback would run late. Tempo changes can
   * send a revised downbeat while the first one is still pending. */
  private sync(beat: TransportBeat | undefined) {
    const running = this.current;
    if (!running || !beat) return;
    const now = this.context.currentTime;
    if (running.alignedAt !== undefined && running.alignedAt <= now) return;
    // Tempo changes before the start cannot move its downbeat.
    if (beat.beats === 0 && beat.at >= now) {
      if (running.alignedAt !== beat.at) this.align(beat.at);
      return;
    }
    const ready = Math.max(now, running.ready, beat.at);
    const beats = beat.beats + (ready - beat.at) * beat.tempo / 60;
    // A sub-sample rounding error at a bar line must not skip a whole bar.
    const downbeat = Math.ceil(beats / 4 - 1e-9) * 4;
    const at = Math.max(ready, beat.at + (downbeat - beat.beats) * 60 / beat.tempo);
    if (at !== running.alignedAt) this.align(at);
  }
  /** Restart on the transport's downbeat, including after a late build. */
  align(at: number) {
    if (!this.current) return;
    this.current.instance.align(at);
    this.current.alignedAt = at;
  }
  /** Read-only data of the playing instance for the plugin's window. */
  monitor(): PluginMonitor | undefined { return this.current?.instance.monitor?.(); }
  /** A passing action of the plugin's window (panic …). */
  command(name: string, data?: unknown) { this.current?.instance.command?.(name, data); }
  /** A scale change for the playing instance (the timeline has it already). */
  setKey(key: ScaleKey, at: number) {
    this.current?.instance.setKey?.(key, at);
  }
  /** The rack fell back to the native path: everything closes; update()
   * restores it. */
  suspend(at: number, keep: boolean) {
    this.liveEnabled = undefined;
    this.liveUse = false;
    this.keep = keep;
    for (const running of [this.current, ...this.retired]) {
      if (!running) continue;
      if (running.cutAt !== undefined && running.cutAt > at) this.retire(running, at, at);
      else this.level(running.input.gain, 0, at, at);
      this.level(running.output.gain, 0, at, at);
      for (const param of running.instance.parameters.values()) param.cancelScheduledValues(at);
      running.live.clear();
    }
    this.level(this.builtin.gain, 1, at, at);
    if (this.current) {
      const last = this.watch.activity.last;
      if (!last || last.active || last.at > at) this.watch.activity.record(at, false, true);
      this.planRelease(keep);
    }
  }
  /** Panic: values queued from `at` on are dropped. */
  cancel(at: number) {
    this.suspend(at, this.keep);
  }
  dispose() {
    this.watch.cancel();
    if (this.current) this.retired.add(this.current);
    this.current = undefined;
    for (const running of [...this.retired]) this.release(running);
    this.entry.disconnect();
    this.builtin.disconnect();
    this.exit.disconnect();
  }
}
