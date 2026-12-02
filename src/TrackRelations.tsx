import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { Layers, Network, Scissors } from "lucide-react";
import { PanelHelp } from "./HelpDialog";
import { ENGINES, RELATION_KINDS, isFreeTrack, relationSources, relationTargets, trackTitle } from "./model";
import type { Patch, RelationKind, Track, TrackRelation } from "./model";

type Props = {
  tracks: Track[];
  index: number;
  patch: Patch;
  onChange: (track: number, kind: RelationKind, relation: TrackRelation) => void;
  onSelect: (track: number) => void;
};

const number = (id: number) => String(id + 1).padStart(2, "0");
const COPY: Record<RelationKind, { title: string; lead: string; targets: string; sources: string; none: string; note: string }> = {
  layer: {
    title: "Layering",
    lead: "Jeder Trig dieses Tracks spielt die gewählten Tracks mit: gleiche Note, Velocity und Länge, jeder mit seinem eigenen Sound und seinen eigenen Effekten.",
    targets: "Spielt mit",
    sources: "Wird mitgespielt von",
    none: "Kein Track spielt diesen mit.",
    note: "Gilt für Step-Sequencer, Piano Roll und Live-Spiel. Gelayerte Tracks geben den Trig an ihre eigenen Layer weiter. Parameter-Locks bleiben beim auslösenden Track. Mute eines Masters stummt den ganzen Stack; Solo auf dem Master schließt seine Layer ein.",
  },
  choke: {
    title: "Choke",
    lead: "Jeder Trig dieses Tracks schneidet die gewählten Tracks sofort ab – etwa eine geschlossene Hi-Hat, die die offene beendet.",
    targets: "Schneidet ab",
    sources: "Wird abgeschnitten von",
    none: "Kein Track schneidet diesen ab.",
    note: "Gilt für Step-Sequencer, Piano Roll und Live-Spiel. Noten, die gleichzeitig mit dem Trig starten, klingen weiter; Hall- und Delay-Fahnen bleiben erhalten. Gemutete Tracks choken nicht.",
  },
};
const ICONS = { layer: Layers, choke: Scissors };

function TrackChip({ track, index, className = "", ...rest }: { track: Track; index: number; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const engine = ENGINES.find((entry) => entry.id === track.patch.engine)?.short;
  return <button type="button" className={`relation-track ${className}`} style={{ "--track-color": track.color } as CSSProperties}
    title={`Track ${index + 1} · ${trackTitle(track)}`} {...rest}>
    <b>{number(index)}</b>
    <span>{trackTitle(track)}</span>
    <small>{engine}</small>
  </button>;
}

function RelationModule({ kind, tracks, index, patch, free, onChange, onSelect }: Props & { kind: RelationKind; free: boolean[] }) {
  const relation = tracks[index].relations[kind], copy = COPY[kind], Icon = ICONS[kind];
  const sources = relationSources(tracks, index, kind, false);
  const toggle = (target: number) => onChange(index, kind, {
    ...relation,
    tracks: relation.tracks.includes(target) ? relation.tracks.filter((id) => id !== target) : [...relation.tracks, target].sort((a, b) => a - b),
  });
  return <section className={`module relation-module ${kind} ${relation.on ? "" : "is-off"}`}>
    <div className="module-title">
      <h3><Icon size={14} /> {copy.title}</h3>
      <div className="relation-title-actions">
        <button type="button" className="relation-switch" aria-pressed={relation.on}
          aria-label={`${copy.title} ${relation.on ? "ausschalten" : "einschalten"}`}
          title={relation.on ? "Relation aktiv – klicken zum Umgehen (Ziele bleiben erhalten)" : "Relation umgangen – klicken zum Aktivieren"}
          onClick={() => onChange(index, kind, { ...relation, on: !relation.on })}>
          <i aria-hidden="true" />{relation.on ? "AN" : "AUS"}
        </button>
        {kind === "layer" && <PanelHelp panel="relations" patch={patch} />}
      </div>
    </div>
    <p className="relation-lead">{copy.lead}</p>
    <div className="relation-label"><span>{copy.targets}</span><output>{relation.tracks.length ? `${relation.tracks.length} Track${relation.tracks.length > 1 ? "s" : ""}` : "–"}</output></div>
    <div className="relation-targets" role="group" aria-label={`${copy.title}: ${copy.targets}`}>
      {tracks.map((track, target) => target === index
        ? <div key={target} className="relation-track is-self" style={{ "--track-color": track.color } as CSSProperties}>
            <b>{number(target)}</b><span>Dieser Track</span>
          </div>
        : <TrackChip key={target} track={track} index={target} aria-pressed={relation.tracks.includes(target)}
            className={free[target] ? "is-free" : ""} onClick={() => toggle(target)} />)}
    </div>
    <div className="relation-label"><span>{copy.sources}</span></div>
    <div className="relation-sources">
      {sources.length ? sources.map((source) => {
        const active = tracks[source].relations[kind].on;
        return <TrackChip key={source} track={tracks[source]} index={source} className={`compact ${active ? "" : "off"}`}
          title={`Track ${source + 1} auswählen${active ? "" : " (Relation dort ausgeschaltet)"}`} onClick={() => onSelect(source)} />;
      }) : <span className="relation-empty">{copy.none}</span>}
    </div>
    <p className="relation-note">{copy.note}</p>
  </section>;
}

/** All relations of the project as a source × target matrix. */
function RelationMatrix({ tracks, index, onChange, onSelect }: Props) {
  const [kind, setKind] = useState<RelationKind>("layer");
  const toggle = (source: number, target: number) => {
    const relation = tracks[source].relations[kind];
    onChange(source, kind, {
      ...relation,
      tracks: relation.tracks.includes(target) ? relation.tracks.filter((id) => id !== target) : [...relation.tracks, target].sort((a, b) => a - b),
    });
  };
  return <section className="module relation-overview">
    <div className="module-title">
      <h3><Network size={14} /> Übersicht</h3>
      <div className="relation-kind" role="group" aria-label="Matrix bearbeitet">
        {RELATION_KINDS.map((option) => {
          const Icon = ICONS[option];
          return <button key={option} type="button" aria-pressed={kind === option} className={option} onClick={() => setKind(option)}>
            <Icon size={11} /> {COPY[option].title}
          </button>;
        })}
      </div>
    </div>
    <p className="relation-lead">Zeilen lösen aus, Spalten sind die Ziele. Ein Klick in eine Zelle schaltet {kind === "layer" ? "Layering" : "Choke"} zwischen den beiden Tracks um; ein Klick auf eine Zeilennummer wählt den Track.</p>
    <div className="relation-matrix" data-kind={kind} role="group" aria-label="Track Relations Matrix" style={{ "--tracks": tracks.length } as CSSProperties}>
      <span className="matrix-corner" aria-hidden="true" />
      {tracks.map((track, target) => <span key={target} className={`matrix-head ${target === index ? "current" : ""}`}
        style={{ "--track-color": track.color } as CSSProperties}>{number(target)}</span>)}
      {tracks.map((track, source) => <div key={source} className={`matrix-row ${source === index ? "current" : ""}`}>
        <button type="button" className="matrix-head" style={{ "--track-color": track.color } as CSSProperties}
          title={`Track ${source + 1} · ${trackTitle(track)} auswählen`} onClick={() => onSelect(source)}>{number(source)}</button>
        {tracks.map((_, target) => {
          if (target === source) return <span key={target} className="matrix-cell self" aria-hidden="true" />;
          const marks = RELATION_KINDS.filter((option) => tracks[source].relations[option].tracks.includes(target));
          const off = marks.filter((option) => !relationTargets(tracks, source, option).includes(target));
          const label = `T${number(source)} → T${number(target)}: ${marks.length ? marks.map((option) => COPY[option].title + (off.includes(option) ? " (aus)" : "")).join(", ") : "keine Relation"}`;
          return <button key={target} type="button" aria-label={label} title={label}
            aria-pressed={marks.includes(kind)} className={`matrix-cell ${target === index ? "current" : ""}`}
            onClick={() => toggle(source, target)}>
            {marks.map((option) => <i key={option} className={`${option} ${off.includes(option) ? "off" : ""}`} aria-hidden="true" />)}
          </button>;
        })}
      </div>)}
    </div>
    <div className="relation-legend" aria-hidden="true">
      <span><i className="layer" /> Layer</span><span><i className="choke" /> Choke</span><span><i className="layer off" /> ausgeschaltet</span>
    </div>
  </section>;
}

export default function TrackRelations(props: Props) {
  const free = useMemo(() => props.tracks.map((_, i) => isFreeTrack(props.tracks, i)), [props.tracks]);
  return <div className="module-grid relations-grid">
    {RELATION_KINDS.map((kind) => <RelationModule key={kind} kind={kind} free={free} {...props} />)}
    <RelationMatrix {...props} />
  </div>;
}
