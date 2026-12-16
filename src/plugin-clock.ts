import type { PluginInstance } from "./plugin-api";

/** MIDI clock statuses PHASE hands to plugins (extension 1.4). */
export type PluginClockStatus = 0xf8 | 0xfa | 0xfb | 0xfc;

type Clock = {
  instances: Set<PluginInstance>;
  /** The last pulse sent while the transport runs: a plugin that joins later
   * continues on the next one. */
  last?: { at: number; beats: number };
};

const clocks = new WeakMap<BaseAudioContext, Clock>();
const PULSE = 1 / 24;

function clockOf(context: BaseAudioContext) {
  let clock = clocks.get(context);
  if (!clock) clocks.set(context, clock = { instances: new Set() });
  return clock;
}

function send(instance: PluginInstance, status: PluginClockStatus, at: number, beats?: number) {
  try { instance.clock?.(status, at, beats); } catch (error) { console.error(error); }
}

/**
 * Lets a live plugin instance follow the sequencer clock. An instance that
 * starts while the transport runs gets a Continue with the position of the
 * next pulse first, so its clock lands on the beat. Returns the detach.
 * An export calls no clock: there tempo (setTempo) and transport start
 * (align at 0) drive the plugin's own clock.
 */
export function attachPluginClock(context: BaseAudioContext, instance: PluginInstance): () => void {
  if (!(context instanceof AudioContext) || typeof instance.clock !== "function") return () => {};
  const clock = clockOf(context);
  clock.instances.add(instance);
  if (clock.last) send(instance, 0xfb, clock.last.at, clock.last.beats + PULSE);
  return () => { clock.instances.delete(instance); };
}

/** The sequencer's clock, live only: a pulse (24 per quarter) at `at` stands
 * on `beats`; Start and Continue name the beat of the next pulse. */
export function sendPluginClock(context: BaseAudioContext, status: PluginClockStatus, at: number, beats?: number) {
  const clock = clocks.get(context);
  if (status === 0xf8 && beats !== undefined) clockOf(context).last = { at, beats };
  else if (clock) clock.last = undefined;
  if (!clock) return;
  for (const instance of clock.instances) send(instance, status, at, status === 0xf8 ? undefined : beats);
}
