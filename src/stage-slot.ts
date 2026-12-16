import type { FxSlot, Patch } from "./model";
import { IdleWatch } from "./fx-share";
import { audioBaseLatency, audioBufferLead } from "./audio-timing";
import { WorkletFxStage } from "./fx-worklet";
import type { TransportBeat } from "./fx-worklet";

type Context = AudioContext | OfflineAudioContext;
type BuiltStage = { stage: WorkletFxStage; out: GainNode };
/** What a stage that is built now has to know. `live`: the patch of the last
 * live edit, `previous`: the one last planned, `beat`: the transport's
 * position, `silent`: the rack is new and nothing plays through it yet. */
type BuildState = { live?: Patch; previous?: Patch; beat?: TransportBeat; silent: boolean };

/** Seconds a new stage gets before the signal runs through it, at least: its
 * processor starts on the audio thread only after the current callback. With
 * less the signal has gaps under load. */
const LEAD = .03;
const FADE = .004;
/** A stage goes this long after it was switched off. A pattern that switches
 * it every few beats keeps it, instead of building it again each time. */
export const FX_SLOT_KEEP = 10;

export function fxSlotLead(context: Context) {
  if (!(context instanceof AudioContext)) return 0;
  const lead = audioBufferLead(context);
  return lead ? lead + LEAD : Math.max(LEAD, audioBaseLatency(context) * 2);
}

/**
 * The built-in effect of one Track FX slot, built when it is first needed and
 * released once it has been off for a while.
 *
 *   entry → thru → exit            (no stage)
 *   entry → stage → out → exit     (the stage passes the signal on bypass)
 *
 * A stage has an AudioParam for every control of every mode of its type, 32
 * to 57 in all. The browser hands each of them to the processor in every
 * render block, also on bypass, so four stages per track cost more than most
 * effects. `entry` and `exit` stay, whatever is built between them.
 */
export class StageSlot {
  readonly entry: GainNode;
  readonly exit: GainNode;
  private thru: GainNode;
  private built?: BuiltStage;
  private retired = new Map<BuiltStage, number>();
  private watch: IdleWatch;
  /** Whether the last live edit needed the stage. */
  private liveUse?: boolean;
  private reporting = false;

  constructor(
    private context: Context,
    readonly slot: FxSlot,
    private events: { created(stage: WorkletFxStage): void; released(stage: WorkletFxStage): void },
  ) {
    this.entry = context.createGain();
    this.thru = context.createGain();
    this.exit = context.createGain();
    this.entry.connect(this.thru).connect(this.exit);
    this.watch = new IdleWatch(context, () => FX_SLOT_KEEP, () => this.retire());
  }

  get stage() { return this.built?.stage; }

  /** `needed`: the effect is on, or a route or lock may switch it on. A step
   * can be planned later than a stage takes to build, so one that locks switch
   * on is there before its first step. `state` is only asked when a stage is
   * built: its patches are copies. */
  update(p: Patch, at: number, tempo: number, step: boolean, needed: boolean, state: () => BuildState) {
    if (needed && !this.built) this.build(at, tempo, step, state());
    if (!this.built) {
      if (!step) this.liveUse = needed;
      return;
    }
    this.built.stage.update(p, at, tempo, !step);
    // As the bypass value itself: a live edit that does not switch the effect
    // leaves what steps have planned.
    if (needed === (step ? this.watch.activity.last?.active : this.liveUse)) return;
    if (!step) this.liveUse = needed;
    this.watch.activity.record(at, needed, !step);
    this.watch.plan();
  }

  private build(at: number, tempo: number, step: boolean, { live, previous, beat, silent }: BuildState) {
    const { context } = this, now = context.currentTime;
    const stage = new WorkletFxStage(context, this.slot, false, beat), out = context.createGain();
    out.gain.value = 0;
    this.entry.connect(stage.input);
    stage.output.connect(out).connect(this.exit);
    this.built = { stage, out };
    this.watch.activity.clear();
    stage.setReporting(this.reporting);
    if (step) {
      // Until the step that builds it the stage holds the values in effect. The
      // next live edit then changes only what it edits and not the planned step.
      if (live) stage.update(live, now, tempo, true);
      else if (previous) stage.update(previous, now, tempo, false);
      // Off until then, also where only steps had switched the effect off.
      stage.input.parameters.get("bypass")!.setValueAtTime(1, now);
    }
    this.events.created(stage);

    // On bypass the stage passes the signal on unchanged. If it runs before its
    // first step, the signal changes over unheard, two blocks ahead of that step
    // (the bypass counts from the start of a block). Otherwise it fades over.
    const ready = silent ? now : now + fxSlotLead(context), before = at - 256 / context.sampleRate;
    const unheard = silent || step && before >= ready || !(context instanceof AudioContext);
    const from = silent ? now : unheard ? Math.max(now, before) : ready;
    this.thru.gain.cancelScheduledValues(from);
    if (unheard) {
      this.thru.gain.setValueAtTime(0, from);
      out.gain.setValueAtTime(1, from);
    } else for (const [param, value] of [[this.thru.gain, 0], [out.gain, 1]] as const) {
      param.setTargetAtTime(value, from, FADE);
      param.setValueAtTime(value, from + FADE * 10);
    }
  }

  /** Off for long enough: the signal passes by again, then the stage goes. */
  private retire() {
    const built = this.built;
    if (!built) return;
    this.built = undefined;
    const at = this.context.currentTime + fxSlotLead(this.context);
    this.thru.gain.setValueAtTime(1, at);
    built.out.gain.setValueAtTime(0, at);
    const check = () => {
      // Wall time can run ahead of a suspended audio clock.
      const remaining = at + .05 - this.context.currentTime;
      if (remaining > 0) this.retired.set(built, window.setTimeout(check, remaining * 1000 + 10));
      else this.release(built);
    };
    check();
  }

  private release(built: BuiltStage) {
    window.clearTimeout(this.retired.get(built));
    this.retired.delete(built);
    this.events.released(built.stage);
    this.entry.disconnect(built.stage.input);
    built.stage.dispose();
    built.out.disconnect();
  }

  setReporting(enabled: boolean) {
    this.reporting = enabled;
    this.stage?.setReporting(enabled);
  }

  /** The rack fell back to the native path: the stage goes on bypass. Steps
   * planned before that must not switch it on again. `keep`: later locks will. */
  suspend(at: number, keep: boolean) {
    this.liveUse = undefined;
    if (!this.built) return;
    const { stage } = this.built, bypass = stage.input.parameters.get("bypass")!;
    bypass.cancelScheduledValues(at);
    bypass.setValueAtTime(1, at);
    stage.forget();
    this.watch.activity.record(at, keep, true);
    this.watch.plan();
  }

  /** Panic: values queued from `at` on are dropped; the rack then plans the
   * base patch again. */
  cancel(at: number) {
    this.stage?.cancel(at);
    this.liveUse = undefined;
    this.watch.cancel();
    this.watch.activity.clear();
  }

  parameters(id: string) { return this.stage?.parameters(id) ?? []; }

  dispose() {
    this.watch.cancel();
    for (const built of [...this.retired.keys()]) this.release(built);
    if (this.built) this.release(this.built);
    this.built = undefined;
    for (const node of [this.entry, this.thru, this.exit]) node.disconnect();
  }
}
