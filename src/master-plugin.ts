import { MASTER_RESONATOR_ID } from "./plugin-api";
import type { PluginCreateOptions, PluginInstance, PluginMonitor } from "./plugin-api";
import { notifyPluginInstances, readyPlugin } from "./plugin-host";
import { attachPluginClock } from "./plugin-clock";
import type { LoadedPlugin } from "./plugin-host";
import { clone } from "./model";
import type { MasterFx } from "./model";

type Context = AudioContext | OfflineAudioContext;

/** What a plugin window reads and commands: the playing instance. */
export type PluginTarget = { monitor(): PluginMonitor | undefined; command(name: string, data?: unknown): void };

/**
 * One effect plugin instance between `input` and `output`, as the master
 * uses it (resonator slot, sends): created while active, released once it
 * has faded out after switching off, state and parameter values applied on
 * every update.
 *
 *   input → feed → plugin → back → output
 */
export class PluginRunner implements PluginTarget {
  private running?: { plugin: LoadedPlugin; instance: PluginInstance; active: boolean; state: unknown; values: Record<string, number>; feed: GainNode; back: GainNode; detachClock: () => void };
  private releaseTimer?: number;
  /** Why the last create() failed. */
  failure?: unknown;
  constructor(private c: Context, private input: AudioNode, private output: AudioNode, private wet: boolean) {}
  /** Returns whether the plugin plays. */
  update(o: {
    plugin?: LoadedPlugin; active: boolean; state?: unknown; values?: Record<string, number>; tempo: number; immediate: boolean;
    /** Initial source only. Subsequent trim changes use command("source"). */
    source?: PluginCreateOptions["source"];
  }) {
    if (this.running && o.plugin && this.running.plugin !== o.plugin) this.release();
    if (o.plugin && o.active && !this.running) this.create(o.plugin, o.state, o.tempo, o.source);
    const running = this.running, active = o.active && !!o.plugin && !!running;
    const time = this.c.currentTime;
    if (running) {
      const wasActive = running.active;
      running.active = active;
      if (active) this.cancelRelease();
      // Start the fade-out deadline once, even if updates keep coming in.
      else if (wasActive && this.c instanceof AudioContext) {
        const timer = window.setTimeout(() => {
          if (this.releaseTimer === timer && this.running === running && !running.active) this.release();
        }, 500);
        this.releaseTimer = timer;
      }
      const set = (param: AudioParam, value: number) => o.immediate ? param.setValueAtTime(value, time) : param.setTargetAtTime(value, time, 0.02);
      set(running.feed.gain, active ? 1 : 0);
      set(running.back.gain, active ? 1 : 0);
      this.setState(o.state);
      // Manifest parameters (AudioParams) at their stored values. A send
      // stores only the values set so far: a missing one is the manifest's
      // default, as its panel shows (also when a project or undo drops it
      // while the instance plays on).
      for (const { key, default: fallback } of running.plugin.manifest.parameters) {
        const value = o.values ? o.values[key] ?? fallback : undefined;
        const param = running.instance.parameters.get(key);
        if (param && typeof value === "number" && running.values[key] !== value) {
          running.values[key] = value;
          param.cancelScheduledValues(time);
          param.setValueAtTime(value, time);
        }
      }
      running.instance.setTempo(o.tempo, time);
    }
    return active;
  }
  setState(state: unknown) {
    const running = this.running;
    if (running && !Object.is(state, running.state)) {
      running.state = state;
      running.instance.setState?.(clone(state));
    }
  }
  private create(plugin: LoadedPlugin, state: unknown, tempo: number, source?: PluginCreateOptions["source"]) {
    let instance: PluginInstance;
    try {
      instance = plugin.module.create(this.c, {
        // Plugin code can retain or mutate its input. The project keeps its own state.
        wet: this.wet, processor: plugin.processor, state: clone(state), tempo, ...(source && { source, playing: false }),
      });
    } catch (error) {
      console.error(`Plugin ${plugin.manifest.id}: create() fehlgeschlagen`, error);
      this.failure = error;
      return;
    }
    const feed = this.c.createGain(), back = this.c.createGain();
    feed.gain.value = back.gain.value = 0;
    this.running = { plugin, instance, active: false, state, values: {}, feed, back, detachClock: attachPluginClock(this.c, instance) };
    try {
      this.input.connect(feed).connect(instance.input);
      instance.output.connect(back).connect(this.output);
    } catch (error) {
      this.release();
      throw error;
    }
    notifyPluginInstances();
  }
  private cancelRelease() {
    if (this.releaseTimer !== undefined) { window.clearTimeout(this.releaseTimer); this.releaseTimer = undefined; }
  }
  private release() {
    this.cancelRelease();
    const running = this.running;
    if (!running) return;
    this.running = undefined;
    running.detachClock();
    try { running.instance.dispose(); } catch (error) { console.error(error); }
    // The input stays: only its edge to this instance goes.
    try { this.input.disconnect(running.feed); } catch { /* Already detached. */ }
    running.feed.disconnect();
    running.back.disconnect();
    notifyPluginInstances();
  }
  /** Transport start: the plugin's clocks start on beat 1. */
  align(at: number) { this.running?.instance.align(at); }
  /** Read-only data for the plugin's window while it plays. */
  monitor(): PluginMonitor | undefined { return this.running?.instance.monitor?.(); }
  /** A passing action of the plugin's window (panic …). */
  command(name: string, data?: unknown) { this.running?.instance.command?.(name, data); }
  /** The tail the export adds while the plugin plays. */
  get tail() { return this.running ? this.running.plugin.manifest.tail : 0; }
  dispose() { this.release(); }
}

/**
 * The fixed resonator slot of the master (PLG-08): after the sum with the
 * sends and Mono-Bass, before the limiter. It plays the plugin
 * `da-resonator` from the plugin folder; without it (or switched off) the
 * signal passes unchanged through `dry`, a plain unity path, so the master
 * sounds as before. The plugin's state lives in the project
 * (MasterFx.resonator).
 *
 *   input → dry → output
 *   input → plugin → output
 */
export class MasterPluginSlot implements PluginTarget {
  readonly input: GainNode;
  private dry: GainNode;
  private runner: PluginRunner;
  constructor(private c: Context, output: AudioNode) {
    this.input = c.createGain();
    this.dry = c.createGain();
    this.input.connect(this.dry).connect(output);
    this.runner = new PluginRunner(c, this.input, output, false);
  }
  update(p: MasterFx, tempo: number, immediate = false) {
    const wanted = p.enabled && !!p.resonatorEnabled;
    const plugin = wanted ? readyPlugin(this.c, MASTER_RESONATOR_ID) : undefined;
    const active = this.runner.update({ plugin, active: wanted && !!plugin, state: p.resonator?.state, tempo, immediate });
    const time = this.c.currentTime;
    if (immediate) this.dry.gain.setValueAtTime(active ? 0 : 1, time);
    else this.dry.gain.setTargetAtTime(active ? 0 : 1, time, 0.02);
  }
  setState(state: unknown) { this.runner.setState(state); }
  align(at: number) { this.runner.align(at); }
  monitor() { return this.runner.monitor(); }
  command(name: string, data?: unknown) { this.runner.command(name, data); }
  get tail() { return this.runner.tail; }
  dispose() {
    this.runner.dispose();
    this.input.disconnect();
    this.dry.disconnect();
  }
}
