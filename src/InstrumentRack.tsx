import { useEffect, useMemo, useRef } from "react";
import type { CSSProperties } from "react";
import { ChevronRight, Layers, Scissors } from "lucide-react";
import type { SynthEngine } from "./audio";
import { ENGINES, TRACK_COUNT, audibleTracks, isFreeTrack, relationSources, relationTargets } from "./model";
import type { RelationKind, Track } from "./model";

const trackList = (ids: number[]) => ids.map((id) => `T${String(id + 1).padStart(2, "0")}`).join(", ");
const RELATION_TEXT: Record<RelationKind, { out: string; in: string }> = {
  layer: { out: "Layer-Master: spielt {} mit", in: "Layer-Slave: wird von {} mitgespielt" },
  choke: { out: "Choke: schneidet {} ab", in: "Gechoked: wird von {} abgeschnitten" },
};
/** Mini icons for a track's relations: filled when the track drives the
 * relation (master, choker), outlined when it receives it (slave, choked). */
function RelationBadges({ tracks, index }: { tracks: Track[]; index: number }) {
  const badges = (["layer", "choke"] as const).flatMap((kind) => {
    const Icon = kind === "layer" ? Layers : Scissors;
    const targets = relationTargets(tracks, index, kind, false);
    const sources = relationSources(tracks, index, kind, false);
    const activeSources = relationSources(tracks, index, kind);
    return [
      targets.length > 0 && { kind, direction: "out" as const, ids: targets, on: tracks[index].relations[kind].on, Icon },
      sources.length > 0 && { kind, direction: "in" as const, ids: sources, on: activeSources.length > 0, Icon },
    ].filter((badge) => !!badge);
  });
  if (!badges.length) return null;
  return <span className="rack-relations">
    {badges.map(({ kind, direction, ids, on, Icon }) => {
      const text = RELATION_TEXT[kind][direction].replace("{}", trackList(ids)) + (on ? "" : " · aus");
      return <span key={kind + direction} role="img" aria-label={text} title={text}
        className={`rack-relation ${kind} ${direction} ${on ? "" : "off"}`}>
        {direction === "in" && <ChevronRight size={7} strokeWidth={3} aria-hidden="true" />}
        <Icon size={9} strokeWidth={2.4} aria-hidden="true" />
        {direction === "out" && <ChevronRight size={7} strokeWidth={3} aria-hidden="true" />}
      </span>;
    })}
  </span>;
}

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

  const audible = useMemo(() => audibleTracks(tracks), [tracks]);
  const free = useMemo(() => tracks.map((_, i) => isFreeTrack(tracks, i)), [tracks]);
  return <div className="rack-tracks" ref={root} onKeyDown={(event) => {
    if (event.code === "Space") event.stopPropagation();
  }}>
    {tracks.map((track, i) => {
      const label = `Track ${i + 1} · ${track.name}${free[i] ? " · frei" : ""}`;
      const dimmed = !audible[i];
      return <div key={track.id} className={`rack-track ${selected === i ? "selected" : ""} ${dimmed ? "is-muted" : ""} ${track.mute ? "has-mute" : ""} ${free[i] ? "is-free" : ""}`}
        style={{ "--track-color": track.color } as CSSProperties}>
        <button type="button" className="rack-track-select" aria-label={label}
          aria-pressed={selected === i} title={label} onClick={() => onSelect(i)}>
          <span className="rack-track-top">
            <span className="rack-number">{String(i + 1).padStart(2, "0")}</span>
            <span>{ENGINES.find((entry) => entry.id === track.patch.engine)?.short}</span>
            <span className="rack-track-mode">{track.mode === "piano" ? "PIANO" : "STEP"}</span>
            {free[i] && <span className="rack-free-tag" title="Freier Track: keine Trigs oder Noten, unverändertes Init-Preset, keine Track Relations">FREI</span>}
            <i ref={(node) => { lights.current[i] = node; }} title="Audioaktivität" aria-hidden="true" />
          </span>
          <strong>{track.name}</strong>
        </button>
        <div className="rack-track-switches">
          <button type="button" aria-pressed={track.mute} aria-label={`Mute · ${label}`} title="Mute" onClick={() => onSwitch(i, "mute")}>M</button>
          <button type="button" aria-pressed={track.solo} aria-label={`Solo · ${label}`} title="Solo" onClick={() => onSwitch(i, "solo")}>S</button>
        </div>
        <div className="rack-track-level">
          <RelationBadges tracks={tracks} index={i} />
          <span className="rack-track-meter" title="Live-Pegel nach Track-Effekten" aria-hidden="true">
            <span ref={(node) => { bars.current[i] = node; }} />
          </span>
          <output aria-label={`Level · ${label}`} title="Eingestellter Level">{Math.round(track.patch.level * 100)}%</output>
        </div>
      </div>;
    })}
  </div>;
}
