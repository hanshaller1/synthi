import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import type { SynthEngine } from "./audio";
import { ENGINES, TRACK_COUNT } from "./model";
import type { Track } from "./model";

type Props = {
  tracks: Track[];
  selected: number;
  engine?: SynthEngine | null;
  onSelect: (index: number) => void;
  onSwitch: (index: number, key: "mute" | "solo") => void;
};

export default function InstrumentRack({ tracks, selected, engine, onSelect, onSwitch }: Props) {
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const lights = useRef<(HTMLElement | null)[]>([]);
  const root = useRef<HTMLDivElement | null>(null);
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
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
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
        const bar = bars.current[index];
        if (bar) bar.style.transform = `scaleX(${shown[index] < .01 ? 0 : shown[index]})`;
        lights.current[index]?.classList.toggle("lit", now - activeAt[index] < 120);
      });
    };
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", demand);
      release?.();
    };
  }, [engine]);

  const anySolo = tracks.some((track) => track.solo);
  return <div className="rack-tracks" ref={root} onKeyDown={(event) => {
    if (event.code === "Space") event.stopPropagation();
  }}>
    {tracks.map((track, i) => {
      const label = `Track ${i + 1} · ${track.name}`;
      const dimmed = track.mute || anySolo && !track.solo;
      return <div key={track.id} className={`rack-track ${selected === i ? "selected" : ""} ${dimmed ? "is-muted" : ""}`}
        style={{ "--track-color": track.color } as CSSProperties}>
        <button type="button" className="rack-track-select" aria-label={label}
          aria-pressed={selected === i} title={label} onClick={() => onSelect(i)}>
          <span className="rack-track-top">
            <span className="rack-number">{String(i + 1).padStart(2, "0")}</span>
            <span>{ENGINES.find((entry) => entry.id === track.patch.engine)?.short}</span>
            <span className="rack-track-mode">{track.mode === "piano" ? "PIANO" : "STEP"}</span>
            <i ref={(node) => { lights.current[i] = node; }} title="Audioaktivität" aria-hidden="true" />
          </span>
          <strong>{track.name}</strong>
        </button>
        <div className="rack-track-switches">
          <button type="button" aria-pressed={track.mute} aria-label={`Mute · ${label}`} title="Mute" onClick={() => onSwitch(i, "mute")}>M</button>
          <button type="button" aria-pressed={track.solo} aria-label={`Solo · ${label}`} title="Solo" onClick={() => onSwitch(i, "solo")}>S</button>
        </div>
        <div className="rack-track-level">
          <span className="rack-track-meter" title="Live-Pegel nach Track-Effekten" aria-hidden="true">
            <span ref={(node) => { bars.current[i] = node; }} />
          </span>
          <output aria-label={`Level · ${label}`} title="Eingestellter Level">{Math.round(track.patch.level * 100)}%</output>
        </div>
      </div>;
    })}
  </div>;
}
