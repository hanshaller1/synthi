import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Layers, Scissors, TrendingDown } from "lucide-react";
import type { SynthEngine } from "./audio";
import { ENGINES, FADER_MAX, FADER_MIN, RELATION_KINDS, TRACK_COUNT, TRACK_LABEL_MAX, audibleTracks, isFreeTrack, patternLabel, relationSources, relationTargets, trackTitle, noteValueLabel } from "./model";
import { Slider } from "./components";
import type { RelationKind, Track } from "./model";

const trackList = (ids: number[]) => ids.map((id) => `T${String(id + 1).padStart(2, "0")}`).join(", ");
const RELATION_TEXT: Record<RelationKind, { out: string; in: string }> = {
  layer: { out: "Layer-Master: spielt {} mit", in: "Layer-Slave: wird von {} mitgespielt" },
  choke: { out: "Choke: schneidet {} ab", in: "Gechoked: wird von {} abgeschnitten" },
  duck: { out: "Ducking: senkt {} ab", in: "Geduckt: wird von {} abgesenkt" },
};
const RELATION_ICONS = { layer: Layers, choke: Scissors, duck: TrendingDown };
/** Mini icons for a track's relations: filled when the track drives the
 * relation (master, choker), outlined when it receives it (slave, choked). */
function RelationBadges({ tracks, index }: { tracks: Track[]; index: number }) {
  const badges = RELATION_KINDS.flatMap((kind) => {
    const Icon = RELATION_ICONS[kind];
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

type MenuItem = { label: string; detail?: string; title?: string; disabled?: boolean; run: () => void } | "separator";
/** The rack's context menu for one track, at the pointer. Keys stay in the
 * menu: arrows move, Escape and Tab close it. */
function TrackMenu({ title, x, y, items, onClose }: {
  title: string;
  x: number;
  y: number;
  items: MenuItem[];
  onClose: (refocus: boolean) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const element = panel.current!;
    element.style.left = `${Math.max(8, Math.min(innerWidth - element.offsetWidth - 8, x))}px`;
    element.style.top = `${Math.max(8, Math.min(innerHeight - element.offsetHeight - 8, y))}px`;
    element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!element.contains(event.target as Node)) closeRef.current(false);
    };
    const away = () => closeRef.current(false);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("blur", away);
    };
  }, [x, y]);
  const move = (offset: number) => {
    const buttons = [...panel.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + offset + buttons.length) % buttons.length]?.focus();
  };
  return createPortal(
    <div ref={panel} className="track-menu" role="menu" aria-label={title}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        // Space, note keys and Escape must not reach the studio's shortcuts.
        event.stopPropagation();
        if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); closeRef.current(true); }
        else if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
        else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
      }}>
      <strong>{title}</strong>
      {items.map((item, i) => item === "separator" ? <hr key={i} /> : (
        <button key={item.label} type="button" role="menuitem" disabled={item.disabled} title={item.title}
          onClick={() => { closeRef.current(true); item.run(); }}>
          <span>{item.label}</span>
          {item.detail && <small>{item.detail}</small>}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** A fader position for tooltips and screen readers. */
const faderText = (db: number) => db <= FADER_MIN ? "−∞ dB" : `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)} dB`;
/** The same in the rack's narrow value column, without the unit. */
const faderShort = (db: number) => db <= FADER_MIN ? "−∞" : `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db) >= 10 ? Math.round(Math.abs(db)) : Math.abs(db).toFixed(1)}`;
type Props = {
  tracks: Track[];
  /** The pattern whose length each chip shows. */
  activePattern: number;
  selected: number;
  engine?: SynthEngine | null;
  onSelect: (index: number) => void;
  onSwitch: (index: number, key: "mute" | "solo") => void;
  /** New fader position of a track in dB (see Track.fader). */
  onFader: (index: number, db: number) => void;
  /** New name of a track; empty restores the preset name. */
  onRename: (index: number, name: string) => void;
  /** What the track clipboards hold, for the context menu; null when empty. */
  clipboard: { sound: string | null; sequence: string | null };
  onCopySound: (index: number) => void;
  onPasteSound: (index: number) => void;
  onCopySequence: (index: number) => void;
  onPasteSequence: (index: number) => void;
};

export default function InstrumentRack({ tracks, activePattern, selected, engine, onSelect, onSwitch, onFader, onRename, clipboard,
  onCopySound, onPasteSound, onCopySequence, onPasteSequence }: Props) {
  // Right-click (or the context-menu key) on a track: copy and paste its
  // sound or sequence, rename it.
  const [menu, setMenu] = useState<{ index: number; x: number; y: number } | null>(null);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const selects = useRef<(HTMLButtonElement | null)[]>([]);
  // Inline renaming: double-click or F2. The ref guards against a second
  // commit from the blur that follows Enter or Escape.
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const editingRef = useRef<number | null>(null);
  const startRename = (index: number) => {
    editingRef.current = index;
    setDraft(trackTitle(tracks[index]));
    setEditing(index);
  };
  const finishRename = (commit: boolean, refocus: boolean) => {
    const index = editingRef.current;
    if (index === null) return;
    editingRef.current = null;
    setEditing(null);
    // An unchanged name keeps following the preset.
    if (commit && draft.trim() !== trackTitle(tracks[index])) onRename(index, draft);
    if (refocus) requestAnimationFrame(() => selects.current[index]?.focus());
  };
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

  const menuItems = (index: number): MenuItem[] => [
    { label: "Sound kopieren", title: "Klangerzeugung, Filter, Hüllkurven, Modulation und Track-Effekte dieses Tracks kopieren", run: () => onCopySound(index) },
    { label: "Sound einfügen", detail: clipboard.sound ? `aus ${clipboard.sound}` : "Zwischenablage leer", disabled: !clipboard.sound,
      title: "Ersetzt den Sound. Name, Track Relations, Mute/Solo und Patterns bleiben; Undo ist möglich.", run: () => onPasteSound(index) },
    "separator",
    { label: "Sequenz kopieren", detail: `Pattern ${patternLabel(activePattern)}`, title: "Steps bzw. Noten des aktiven Patterns samt Länge, Auflösung, Richtung, Swing und Skala kopieren", run: () => onCopySequence(index) },
    { label: "Sequenz einfügen", detail: clipboard.sequence ? `aus ${clipboard.sequence}` : "Zwischenablage leer", disabled: !clipboard.sequence,
      title: "Ersetzt das gewählte Pattern dieses Tracks; Piano-Roll-Noten werden für Step-Tracks in Steps umgewandelt. Undo ist möglich.", run: () => onPasteSequence(index) },
    "separator",
    { label: "Umbenennen", detail: "Doppelklick oder F2", run: () => startRename(index) },
  ];
  const audible = useMemo(() => audibleTracks(tracks), [tracks]);
  const free = useMemo(() => tracks.map((_, i) => isFreeTrack(tracks, i)), [tracks]);
  return <div className="rack-tracks" ref={root} onKeyDown={(event) => {
    if (event.code === "Space") event.stopPropagation();
  }}>
    {tracks.map((track, i) => {
      const title = trackTitle(track);
      const label = `Track ${i + 1} · ${title}${free[i] ? " · frei" : ""}`;
      const tip = `${label}${track.label ? ` · Preset: ${track.name}` : ""} · Doppelklick oder F2: umbenennen · Rechtsklick: Sound/Sequenz kopieren und einfügen`;
      const top = <span className="rack-track-top">
        <span className="rack-number">{String(i + 1).padStart(2, "0")}</span>
        <span>{ENGINES.find((entry) => entry.id === track.patch.engine)?.short}</span>
        <span className="rack-track-mode">{track.mode === "piano" ? "PIANO" : "STEP"}</span>
        {free[i] && <span className="rack-free-tag" title="Freier Track: kein Name, keine Trigs oder Noten, unverändertes Init-Preset, keine Track Relations">FREI</span>}
        <i ref={(node) => { lights.current[i] = node; }} title="Audioaktivität" aria-hidden="true" />
      </span>;
      const dimmed = !audible[i];
      const pattern = track.patterns[activePattern];
      const measures = pattern.length / pattern.division;
      const lengthTip = `Pattern ${patternLabel(activePattern)}: ${pattern.length} Steps · ${noteValueLabel(pattern.division)} · ${+measures.toFixed(2)} ${measures === 1 ? "Takt" : "Takte"}`;
      return <div key={track.id} className={`rack-track ${selected === i ? "selected" : ""} ${dimmed ? "is-muted" : ""} ${track.mute ? "has-mute" : ""} ${free[i] ? "is-free" : ""} ${menu?.index === i ? "has-menu" : ""}`}
        style={{ "--track-color": track.color } as CSSProperties}
        onContextMenu={(event) => {
          // The name field keeps the browser's own menu.
          if (editing === i) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          const keyboard = event.clientX === 0 && event.clientY === 0;
          setMenu({ index: i, x: keyboard ? box.left + 12 : event.clientX, y: keyboard ? box.bottom : event.clientY });
        }}>
        {editing === i ? <div className="rack-track-select is-renaming">
          {top}
          <input className="rack-track-name" value={draft} maxLength={TRACK_LABEL_MAX} autoFocus spellCheck={false}
            aria-label={`Name von Track ${i + 1}`} placeholder={track.name} title="Enter übernimmt, Esc bricht ab, leer = Preset-Name"
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => finishRename(true, false)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") { event.preventDefault(); finishRename(true, true); }
              else if (event.key === "Escape") { event.preventDefault(); finishRename(false, true); }
            }} />
        </div> : <button type="button" className="rack-track-select" aria-label={label}
          ref={(node) => { selects.current[i] = node; }}
          aria-pressed={selected === i} title={tip} onClick={() => onSelect(i)}
          onDoubleClick={() => startRename(i)}
          onKeyDown={(event) => { if (event.key === "F2") { event.preventDefault(); startRename(i); } }}>
          {top}
          <span className="rack-track-title">
            <strong className={track.label ? "has-label" : undefined}>{title}</strong>
            <span className="rack-track-length" title={lengthTip} aria-label={`Länge ${pattern.length} Steps`}>{pattern.length}</span>
          </span>
        </button>}
        <div className="rack-track-switches">
          <button type="button" aria-pressed={track.mute} aria-label={`Mute · ${label}`} title="Mute" onClick={() => onSwitch(i, "mute")}>M</button>
          <button type="button" aria-pressed={track.solo} aria-label={`Solo · ${label}`} title="Solo" onClick={() => onSwitch(i, "solo")}>S</button>
        </div>
        <div className="rack-track-level">
          <RelationBadges tracks={tracks} index={i} />
          <span className="rack-track-fader">
            <span className="rack-track-meter" aria-hidden="true">
              <span ref={(node) => { bars.current[i] = node; }} />
            </span>
            {/* A mixer control of the track, not of its sound: it stays out of
                the modulation matrix and step locks (see Track.fader). */}
            <Slider modulation={false} aria-label={`Fader · ${label}`} value={track.fader} min={FADER_MIN} max={FADER_MAX} step={.5}
              format={faderText} title={`Fader ${faderText(track.fader)} · nach den Track-Effekten, Doppelklick: 0 dB. Die Leiste zeigt den Live-Pegel.`}
              onChange={(db) => onFader(i, db)} onDoubleClick={() => onFader(i, 0)} />
          </span>
          <output aria-hidden="true">{faderShort(track.fader)}</output>
        </div>
      </div>;
    })}
    {menu && tracks[menu.index] && <TrackMenu
      key={`${menu.index}:${menu.x}:${menu.y}`}
      title={`T${String(menu.index + 1).padStart(2, "0")} · ${trackTitle(tracks[menu.index])}`}
      x={menu.x} y={menu.y} items={menuItems(menu.index)}
      onClose={(refocus) => {
        const index = menu.index;
        setMenu(null);
        if (refocus) selects.current[index]?.focus();
      }} />}
  </div>;
}
