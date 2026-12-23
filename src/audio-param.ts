/** Silence for exponential ramps, which cannot reach zero (−100 dB). */
export const EPS = 0.00001;
// Removing a future ramp endpoint also removes the ramp before that endpoint.
// Hold it first so releasing during attack/decay does not rewrite the attack.
export function holdParameter(
  param: AudioParam,
  time: number,
  fallback: number,
  exponential = false,
  anchor = false,
) {
  if (typeof param.cancelAndHoldAtTime === "function") {
    param.cancelAndHoldAtTime(time);
    // Without a later event, cancelAndHoldAtTime inserts no point at `time`.
    // A following ramp would then start at the end of the attack/decay and
    // already fade the held sustain. Anchor the known held value explicitly.
    if (anchor) param.setValueAtTime(exponential ? Math.max(EPS, fallback) : fallback, time);
  } else {
    param.cancelScheduledValues(time);
    if (exponential)
      param.exponentialRampToValueAtTime(Math.max(EPS, fallback), time);
    else param.linearRampToValueAtTime(fallback, time);
  }
}
