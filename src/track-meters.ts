import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { SynthEngine } from "./audio";
import { TRACK_COUNT } from "./model";

/** Live level of every track after its effects and fader, for views that
 * paint it themselves. `paint` gets the level (0–1, falling slowly) and
 * whether the track sounds right now. The analysers only run while `root` is
 * on screen. */
export function useTrackMeters(engine: SynthEngine | null | undefined, root: RefObject<HTMLElement | null>, paint: (track: number, level: number, lit: boolean) => void) {
  const painter = useRef(paint);
  painter.current = paint;
  useEffect(() => {
    if (!engine) return;
    const meters = Array.from({ length: TRACK_COUNT }, (_, index) => engine.trackMeter(index));
    const samples = new Float32Array(256);
    const shown = meters.map(() => 0);
    const activeAt = meters.map(() => -Infinity);
    let frame = 0, last = 0, visible = true, release: (() => void) | undefined;
    // The analysers only run while the meters are on screen.
    const demand = () => {
      const wanted = visible && !document.hidden;
      if (wanted && !release) release = engine.acquireMeters();
      else if (!wanted && release) { release(); release = undefined; }
    };
    const observer = typeof IntersectionObserver === "undefined" || !root.current ? undefined
      : new IntersectionObserver((entries) => { visible = entries.some((entry) => entry.isIntersecting); demand(); });
    if (root.current) observer?.observe(root.current);
    document.addEventListener("visibilitychange", demand);
    demand();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      // 15 frames per second are enough for level meters.
      if (!release || now - last < 1000 / 15) return;
      const decay = Math.exp(-(now - last) / 180);
      last = now;
      meters.forEach((channels, index) => {
        let peak = 0;
        if (engine.context.state === "running") {
          for (const channel of channels ?? []) {
            channel.getFloatTimeDomainData(samples);
            for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
          }
        }
        const level = Math.max(0, Math.min(1, 1 + 20 * Math.log10(peak) / 54));
        shown[index] = Math.max(level, shown[index] * decay);
        if (level > 0) activeAt[index] = now;
        painter.current(index, shown[index] < .01 ? 0 : shown[index], now - activeAt[index] < 120);
      });
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", demand);
      release?.();
    };
  }, [engine, root]);
}
