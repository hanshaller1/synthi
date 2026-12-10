import type { FxSlot, Patch } from "./model";
import { getParameter } from "./parameters";
import { pluginParameterId } from "./plugin-parameters";
import { notifyPluginInstances, readyPlugin } from "./plugin-host";
import type { LoadedPlugin } from "./plugin-host";
import type { PluginInstance, PluginMonitor } from "./plugin-api";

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
  input: GainNode;
  output: GainNode;
  /** Values last set by live edits (see WorkletFxStage.update). */
  live: Map<string, number>;
  timer?: number;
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
  private levels = new Map<AudioParam, number>();
  private tempo?: number;
  constructor(
    private context: Context,
    readonly slot: FxSlot,
    stageHead: AudioNode,
    stageTail: AudioNode,
    private events: { created(running: RunningPlugin): void; released(running: RunningPlugin): void },
    /** The track's scale over time, shared with its rack (see KeyTimeline). */
    private keys: KeyTimeline,
  ) {
    this.entry = context.createGain();
    this.exit = context.createGain();
    this.builtin = context.createGain();
    this.entry.connect(this.builtin).connect(stageHead);
    stageTail.connect(this.exit);
  }
  /** The plugin instance that plays, if any. */
  get running() { return this.current; }
  update(p: Patch, at: number, tempo: number, live: boolean) {
    const choice = p.fxPlugins?.[this.slot];
    const plugin = choice ? readyPlugin(this.context, choice.id) : undefined;
    if (this.current && this.current.plugin !== plugin) this.retire(this.current, at);
    if (plugin && !this.current) this.current = this.revive(plugin) ?? this.create(plugin, p, tempo);
    const enabled = p.fxEnabled[this.slot], active = !!this.current && enabled;
    this.level(this.builtin.gain, active ? 0 : 1, at);
    const running = this.current;
    if (running) {
      this.level(running.input.gain, active ? 1 : 0, at);
      this.level(running.output.gain, enabled ? 1 : 0, at);
      this.values(running, p, at, live);
    }
    for (const old of this.retired) this.level(old.output.gain, enabled ? 1 : 0, at);
    if (running && (this.tempo !== tempo || !live)) running.instance.setTempo(tempo, at);
    this.tempo = tempo;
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
  private create(plugin: LoadedPlugin, p: Patch, tempo: number): RunningPlugin | undefined {
    let instance: PluginInstance;
    try {
      instance = plugin.module.create(this.context, { wet: false, processor: plugin.processor });
    } catch (error) {
      console.error(`Plugin ${plugin.manifest.id}: create() fehlgeschlagen`, error);
      return undefined;
    }
    const input = this.context.createGain(), output = this.context.createGain();
    input.gain.value = output.gain.value = 0;
    this.levels.set(input.gain, 0);
    this.levels.set(output.gain, 0);
    this.entry.connect(input).connect(instance.input);
    instance.output.connect(output).connect(this.exit);
    // The first values hold from now, not only from `at`.
    for (const { key } of plugin.manifest.parameters) {
      const param = instance.parameters.get(key);
      if (param) param.value = getParameter(p, pluginParameterId(plugin.manifest.id, key));
    }
    instance.setTempo(tempo, this.context.currentTime);
    this.keys.apply((key, at) => instance.setKey?.(key, at), this.context.currentTime);
    const running: RunningPlugin = { plugin, instance, input, output, live: new Map() };
    this.events.created(running);
    notifyPluginInstances();
    return running;
  }
  private revive(plugin: LoadedPlugin) {
    for (const old of this.retired) {
      if (old.plugin !== plugin) continue;
      this.retired.delete(old);
      if (old.timer !== undefined) window.clearTimeout(old.timer);
      old.timer = undefined;
      old.live.clear();
      // A retired instance missed the scale changes since.
      this.keys.apply((key, at) => old.instance.setKey?.(key, at), this.context.currentTime);
      notifyPluginInstances();
      return old;
    }
    return undefined;
  }
  private retire(running: RunningPlugin, at: number) {
    this.current = undefined;
    notifyPluginInstances();
    this.level(running.input.gain, 0, at);
    this.retired.add(running);
    // An export never switches plugins; a live context frees the instance
    // once its tail has rung out.
    if (this.context instanceof AudioContext)
      running.timer = window.setTimeout(() => this.release(running), (Math.max(0, at - this.context.currentTime) + running.plugin.manifest.tail + .25) * 1000);
  }
  private release(running: RunningPlugin) {
    if (running.timer !== undefined) window.clearTimeout(running.timer);
    running.timer = undefined;
    this.retired.delete(running);
    this.events.released(running);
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
  private level(param: AudioParam, value: number, at: number) {
    const previous = this.levels.get(param);
    if (previous === value) return;
    if (previous === undefined) param.setValueAtTime(value, at);
    else {
      param.cancelScheduledValues(at);
      param.setTargetAtTime(value, at, .004);
      if (value === 0) param.setValueAtTime(0, at + .04);
    }
    this.levels.set(param, value);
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
  align(at: number) { this.current?.instance.align(at); }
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
  suspend(at: number) {
    for (const running of [this.current, ...this.retired]) {
      if (!running) continue;
      this.level(running.input.gain, 0, at);
      this.level(running.output.gain, 0, at);
      running.live.clear();
    }
    this.level(this.builtin.gain, 1, at);
  }
  /** Panic: values queued from `at` on are dropped. */
  cancel(at: number) {
    if (!this.current) return;
    for (const param of this.current.instance.parameters.values()) param.cancelScheduledValues(at);
    this.current.live.clear();
  }
  forget() { this.current?.live.clear(); }
  dispose() {
    if (this.current) this.retired.add(this.current);
    this.current = undefined;
    for (const running of [...this.retired]) this.release(running);
    this.entry.disconnect();
    this.builtin.disconnect();
    this.exit.disconnect();
  }
}
