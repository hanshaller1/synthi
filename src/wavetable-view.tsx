import { useEffect, useRef, useState } from "react";
import type { Patch } from "./model";
import { warpPhase, waveAt, wavePlace } from "./wavetable-file";
import type { Wavetable } from "./wavetable-file";
import { loadWavetable, readyWavetable } from "./wavetable-store";

/** The played form of an own table, as soon as it is there. */
export function useWavetable(audio: string | null | undefined): Wavetable | undefined {
  const [, loaded] = useState<Wavetable>();
  const ready = audio ? readyWavetable(audio) : undefined;
  useEffect(() => {
    if (!audio || readyWavetable(audio)) return;
    let current = true;
    void loadWavetable(audio).then((table) => { if (current) loaded(table); });
    return () => { current = false; };
  }, [audio]);
  return ready;
}

/** `points` values over two periods of the wave a patch plays. */
export function ownWave(table: Wavetable, { shape, wtMorphSkew, wtWarp, wtWarpMode }: Patch, points: number) {
  const size = 1024, wave = waveAt(table, wavePlace(shape, wtMorphSkew, table.count), size);
  return Array.from({ length: points }, (_, i) => {
    const phase = i / (points - 1) * 2 / table.periods % 1, at = warpPhase(phase, wtWarp, wtWarpMode) * size, k = Math.floor(at);
    return wave[k % size] + (wave[(k + 1) % size] - wave[k % size]) * (at - k);
  });
}

const WIDTH = 900, HEIGHT = 200, LINES = 32;
/** All waves of a table one behind the other, the first in front. */
export function WavetableStack({ table, label }: { table: Wavetable | undefined; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current, context = element?.getContext("2d");
    if (!element || !context) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = WIDTH * ratio;
    element.height = HEIGHT * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (!table) return;
    const lines = Math.min(LINES, table.count), across = WIDTH * .72, scale = HEIGHT * .17;
    for (let line = lines - 1; line >= 0; line--) {
      const depth = lines > 1 ? line / (lines - 1) : 0, wave = waveAt(table, depth * (table.count - 1), 360);
      const left = 24 + depth * (WIDTH - across - 48), middle = HEIGHT - scale - 14 - depth * (HEIGHT - 2 * scale - 28);
      context.beginPath();
      wave.forEach((value, i) => context.lineTo(left + i / (wave.length - 1) * across, middle - value * scale));
      // Each wave hides what lies behind it.
      context.lineTo(left + across, middle + scale * 1.05);
      context.lineTo(left, middle + scale * 1.05);
      context.closePath();
      context.fillStyle = "#1f211fd0";
      context.fill();
      context.beginPath();
      wave.forEach((value, i) => context.lineTo(left + i / (wave.length - 1) * across, middle - value * scale));
      context.strokeStyle = line === 0 ? "#e5ac86" : "#c9cfc2";
      context.globalAlpha = 1 - depth * .72;
      context.lineWidth = line === 0 ? 1.6 : 1;
      context.stroke();
      context.globalAlpha = 1;
    }
  }, [table]);
  return <canvas ref={canvas} className="sample-wave" style={{ aspectRatio: `${WIDTH} / ${HEIGHT}` }} role="img" aria-label={label} />;
}
