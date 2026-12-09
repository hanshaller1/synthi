import { WorkletFxStage } from "./fx-worklet";
import { sendPatch, sendReturn, sendSlotOf } from "./model";
import type { FxSlot, MasterFx } from "./model";
import { PluginRunner } from "./master-plugin";
import type { PluginTarget } from "./master-plugin";
import { readyPlugin } from "./plugin-host";

type Context = AudioContext | OfflineAudioContext;
type Level = (param: AudioParam, value: number, time: number) => void;

/**
 * One send effect of the mix (PLG-07), Send 1 or Send 2. The tracks' send
 * knobs feed `bus`; the effect plays wet only and `level` (the return)
 * brings it to the sum. The effect is a built-in variant of any Track FX
 * type (a worklet stage per type, made when first needed) or an effect
 * plugin released for sends (played with `wet`).
 *
 *   bus → feed → in[type] → stage[type] → level → sum
 *   bus → feed → plugin → level
 *
 * Switching the send off closes feed and return at once, as before; a
 * change to another type lets the previous effect's tail ring out.
 */
export class SendReturn implements PluginTarget {
  readonly bus: GainNode;
  /** The return after its level (Send 1 → Send 2 taps it). */
  readonly level: GainNode;
  private feed: GainNode;
  private stages = new Map<FxSlot, { stage: WorkletFxStage; input: GainNode }>();
  private plugin: PluginRunner;
  private ready = false;
  constructor(private c: Context, sum: AudioNode, private nodes: AudioNode[]) {
    const gain = () => { const node = c.createGain(); nodes.push(node); return node; };
    this.bus = gain();
    this.feed = gain();
    this.level = gain();
    this.feed.gain.value = 0;
    this.level.gain.value = 0;
    this.bus.connect(this.feed);
    this.level.connect(sum);
    this.plugin = new PluginRunner(c, this.feed, this.level, true);
  }
  /** The worklets are loaded: built-in variants can play from now on. */
  upgrade() {
    const first = !this.ready;
    this.ready = true;
    return first;
  }
  private stage(slot: FxSlot) {
    let entry = this.stages.get(slot);
    if (!entry && this.ready) {
      try {
        const stage = new WorkletFxStage(this.c, slot, true), input = this.c.createGain();
        this.nodes.push(input);
        this.feed.connect(input).connect(stage.input);
        stage.output.connect(this.level);
        entry = { stage, input };
        this.stages.set(slot, entry);
      } catch { /* No AudioWorklet: the send stays silent. */ }
    }
    return entry;
  }
  update(m: MasterFx, index: 0 | 1, tempo: number, time: number, level: Level, immediate: boolean) {
    const send = m.sends[index], on = m.enabled && send.enabled;
    const plugin = send.plugin ? readyPlugin(this.c, send.plugin.id) : undefined;
    const pluginOn = this.plugin.update({ plugin, active: on && !!send.plugin && !!plugin, state: send.plugin?.state, values: send.plugin?.values, tempo, immediate });
    const slot = sendSlotOf(send.mode);
    const entry = send.plugin ? undefined : this.stage(slot);
    const stageOn = on && !send.plugin && !!entry;
    level(this.feed.gain, on && (stageOn || pluginOn) ? 1 : 0, time);
    for (const [type, { input }] of this.stages) level(input.gain, type === slot && stageOn ? 1 : 0, time);
    level(this.level.gain, stageOn || pluginOn ? sendReturn(send) : 0, time);
    if (entry && !send.plugin) {
      // The stage plays its variant always on; feed and return switch it.
      const patch = sendPatch(m, index);
      entry.stage.update({ ...patch, fxEnabled: { ...patch.fxEnabled, [slot]: true } }, time, tempo, true);
    }
  }
  align(at: number) {
    this.plugin.align(at);
    this.stages.get("modulationMode")?.stage.align(at);
  }
  monitor() { return this.plugin.monitor(); }
  command(name: string, data?: unknown) { this.plugin.command(name, data); }
  get pluginTail() { return this.plugin.tail; }
  dispose() {
    this.plugin.dispose();
    for (const { stage } of this.stages.values()) stage.dispose();
  }
}
