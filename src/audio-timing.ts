export type AudioLatencyHint = AudioContextLatencyCategory | number;
const latencies = new WeakMap<AudioContext, { mode: string; hint: AudioLatencyHint; buffered: boolean }>();
const midiClocks = new WeakMap<AudioContext, { offset: number; observedAt: number }>();
const MIDI_CLOCK_SMOOTHING_MS = 5000;
const MIDI_CLOCK_MAX_SLEW = .002;

export function rememberAudioLatency(context: AudioContext, mode: string, hint: AudioLatencyHint, buffered: boolean) {
  latencies.set(context, { mode, hint, buffered });
  if (!buffered) return;
  context.addEventListener("statechange", () => {
    if (context.state !== "running") midiClocks.delete(context);
  });
}

export const audioLatency = (context: AudioContext) => latencies.get(context);

export function audioBaseLatency(context: AudioContext) {
  const latency = context.baseLatency;
  return Number.isFinite(latency) && latency > 0 ? latency : 0;
}

/** Buffered modes add the measured callback length, including after a
 * categorical fallback. Without a measurement, keep the base lookahead. */
export function audioBufferLead(context: BaseAudioContext) {
  const live = context as AudioContext;
  return audioLatency(live)?.buffered ? audioBaseLatency(live) : 0;
}

export function audioLookahead(context: BaseAudioContext) {
  return .12 + audioBufferLead(context);
}

/** Convert scheduled audio to Web MIDI timestamps on the performance clock. */
export function midiOutputTime(context: AudioContext, time: number) {
  const now = performance.now(), lead = audioBufferLead(context);
  if (!lead) return now + Math.max(0, time - context.currentTime) * 1000;

  // Large callbacks can break output timestamps and make currentTime jump.
  // Keep one running offset for notes and clock, correcting it by at most
  // 2 ms per second so a render callback cannot move a batch of MIDI events.
  const estimate = now + (lead + (context.outputLatency || 0) - context.currentTime) * 1000;
  let clock = midiClocks.get(context);
  if (!clock) {
    clock = { offset: estimate, observedAt: now };
    midiClocks.set(context, clock);
  } else {
    // A long gap between observations should not allow a large correction.
    const elapsed = Math.min(now - clock.observedAt, 250);
    const correction = (estimate - clock.offset) * elapsed / MIDI_CLOCK_SMOOTHING_MS;
    const limit = elapsed * MIDI_CLOCK_MAX_SLEW;
    clock.offset += Math.max(-limit, Math.min(limit, correction));
    clock.observedAt = now;
  }
  return Math.max(now, clock.offset + time * 1000);
}
