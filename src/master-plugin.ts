import { MASTER_RESONATOR_ID } from "./plugin-api";
import type { PluginInstance, PluginMonitor } from "./plugin-api";
import { notifyPluginInstances, readyPlugin, subscribePlugins } from "./plugin-host";
import type { LoadedPlugin } from "./plugin-host";
import type { MasterFx } from "./model";

type Context = AudioContext | OfflineAudioContext;

/**
 * The fixed resonator slot of the master (PLG-08): after the sum with the
 * sends and Mono-Bass, before the limiter. It plays the plugin
 * `da-resonator` from the plugin folder; without it (or switched off) the
 * signal passes unchanged through `dry`, a plain unity path, so the master
 * sounds as before. The plugin's state lives in the project
 * (MasterFx.resonator) and reaches the instance with setState().
 *
 *   input → dry → output
 *   input → feed → plugin → back → output
 */
export class MasterPluginSlot {
  readonly input: GainNode;
  private dry: GainNode;
  private feed?: GainNode;
  private back?: GainNode;
  private running?: { plugin: LoadedPlugin; instance: PluginInstance; state: unknown };
  private releaseTimer?: number;
  private settings?: MasterFx;
  private tempo = 118;
  private unsubscribe?: () => void;
  private disposed = false;
  constructor(private c: Context, private output: AudioNode) {
    this.input = c.createGain();
    this.dry = c.createGain();
    this.input.connect(this.dry).connect(output);
    // A plugin loaded later (folder chosen, access granted) joins at once.
    if (c instanceof AudioContext) this.unsubscribe = subscribePlugins(() => { if (this.settings) this.update(this.settings, this.tempo); });
  }
  update(p: MasterFx, tempo: number, immediate = false) {
    if (this.disposed) return;
    this.settings = p;
    this.tempo = tempo;
    const wanted = p.enabled && !!p.resonatorEnabled;
    const plugin = wanted ? readyPlugin(this.c, MASTER_RESONATOR_ID) : undefined;
    if (this.running && plugin && this.running.plugin !== plugin) this.release();
    if (plugin && !this.running) this.create(plugin, p, tempo);
    const active = !!plugin && !!this.running;
    const time = this.c.currentTime;
    const set = (param: AudioParam, value: number) => immediate ? param.setValueAtTime(value, time) : param.setTargetAtTime(value, time, 0.02);
    set(this.dry.gain, active ? 0 : 1);
    if (this.feed && this.back) {
      set(this.feed.gain, active ? 1 : 0);
      set(this.back.gain, active ? 1 : 0);
    }
    if (this.running) {
      const state = p.resonator?.state;
      if (state !== this.running.state) {
        this.running.state = state;
        this.running.instance.setState?.(state);
      }
      this.running.instance.setTempo(tempo, time);
    }
    // Switched off: the instance goes once it has faded out; switching on
    // again creates it with the stored state.
    if (this.releaseTimer !== undefined) { window.clearTimeout(this.releaseTimer); this.releaseTimer = undefined; }
    if (this.running && !active && this.c instanceof AudioContext) this.releaseTimer = window.setTimeout(() => this.release(), 500);
  }
  private create(plugin: LoadedPlugin, p: MasterFx, tempo: number) {
    let instance: PluginInstance;
    try {
      instance = plugin.module.create(this.c, { wet: false, processor: plugin.processor, state: p.resonator?.state, tempo });
    } catch (error) {
      console.error(`Plugin ${plugin.manifest.id}: create() fehlgeschlagen`, error);
      return;
    }
    this.feed = this.c.createGain();
    this.back = this.c.createGain();
    this.feed.gain.value = this.back.gain.value = 0;
    this.input.connect(this.feed).connect(instance.input);
    instance.output.connect(this.back).connect(this.output);
    this.running = { plugin, instance, state: p.resonator?.state };
    notifyPluginInstances();
  }
  private release() {
    if (this.releaseTimer !== undefined) { window.clearTimeout(this.releaseTimer); this.releaseTimer = undefined; }
    const running = this.running;
    if (!running) return;
    this.running = undefined;
    try { running.instance.dispose(); } catch (error) { console.error(error); }
    this.feed?.disconnect();
    this.back?.disconnect();
    this.feed = this.back = undefined;
    notifyPluginInstances();
  }
  /** Transport start: the plugin's clock starts on beat 1. */
  align(at: number) { this.running?.instance.align(at); }
  /** Read-only data for the plugin's window while it plays. */
  monitor(): PluginMonitor | undefined { return this.running?.instance.monitor?.(); }
  /** A passing action of the plugin's window (panic …). */
  command(name: string, data?: unknown) { this.running?.instance.command?.(name, data); }
  /** The tail the export adds while the slot plays. */
  get tail() { return this.running ? this.running.plugin.manifest.tail : 0; }
  dispose() {
    this.disposed = true;
    this.unsubscribe?.();
    this.release();
    this.input.disconnect();
    this.dry.disconnect();
  }
}
