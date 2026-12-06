import { useEffect, useRef, useState } from "react";
import { NumberInput, Select } from "./components";
import { EUCLID_OPS, euclidMask, makeEuclid, noteName } from "./model";
import type { Euclid, EuclidOp, Pattern } from "./model";

/** The Euclidean sequencer of the selected track's pattern, as the
 * SEQUENCER MENU (EUCLIDEAN MODE) of the Digitone II: PL1/PL2 pulses,
 * RO1/RO2 rotations, TRO track rotation and the Boolean operator, plus the
 * note, velocity and gate the generated trigs play. The ring shows
 * generator 1 (outside), generator 2 and the result (inside). */
export function EuclidPanel({ track, pattern, onChange, onSwitch }: {
  track: number;
  pattern: Pattern;
  onChange: (patch: Partial<Euclid>) => void;
  /** `convert`: off and the generated trigs become the track's steps. */
  onSwitch: (on: boolean, convert?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const e = pattern.euclid ?? makeEuclid(), n = pattern.length, on = e.enabled;
  const one = euclidMask({ ...e, pulses2: 0, op: "or", rotate: 0 }, n);
  const two = euclidMask({ ...e, pulses1: e.pulses2, rotate1: e.rotate2, pulses2: 0, op: "or", rotate: 0 }, n);
  const result = euclidMask(e, n);
  const count = result.filter(Boolean).length;
  const ring = (hits: boolean[], radius: number, kind: string) => hits.map((hit, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    return <circle key={`${kind}${i}`} className={`${kind} ${hit ? "hit" : ""}`} cx={70 + Math.cos(a) * radius} cy={70 + Math.sin(a) * radius}
      r={hit ? Math.min(4.2, 120 / n) : Math.min(2, 60 / n)} />;
  });
  const rotation = (label: string, key: "rotate1" | "rotate2" | "rotate", title: string) => <label title={title}>{label}
    <NumberInput drag aria-label={title} min={1 - Math.max(1, n)} max={Math.max(1, n) - 1} value={e[key]} onChange={(v) => onChange({ [key]: v })} />
  </label>;
  return <div className="euclid" ref={root}>
    <button type="button" className={`small-button ${on ? "on" : ""}`} aria-expanded={open}
      title={on ? `Euklid-Modus an: ${count} Trigs auf ${n} Steps` : "Euklid-Sequencer (wie Digitone II)"}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setPlace({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 400)), top: rect.bottom + 6 });
        setOpen(!open);
      }}>EUCLID{on ? ` ${count}` : ""}</button>
    {open && <div className="euclid-panel" role="group" aria-label={`Euklid-Sequencer Track ${track + 1}`} style={{ left: place.left, top: place.top }}>
      <header>
        <strong>EUCLID · Track {String(track + 1).padStart(2, "0")}</strong>
        <button type="button" className={`small-button ${on ? "on" : ""}`} aria-pressed={on}
          title={on ? "Euklid-Modus aus: die bisherigen Steps kommen zurück, bearbeitete generierte Trigs bleiben als normale Trigs" : "Euklid-Modus an: die Steps des Tracks werden versteckt (nicht gelöscht)"}
          onClick={() => onSwitch(!on)}>EUC {on ? "ON" : "OFF"}</button>
      </header>
      <div className="euclid-body">
        <svg viewBox="0 0 140 140" className="euclid-ring" role="img" aria-label={`${count} von ${n} Steps`}>
          {ring(one, 62, "one")}
          {ring(two, 50, "two")}
          {ring(result, 37, "result")}
          <text x="70" y="74" textAnchor="middle">{count}/{n}</text>
        </svg>
        <div className="euclid-controls">
          <label title="Pulse generator 1: Anzahl Trigs">PL1
            <NumberInput drag aria-label="Pulse generator 1" min={0} max={n} value={Math.min(e.pulses1, n)} onChange={(v) => onChange({ pulses1: v })} />
          </label>
          <label title="Pulse generator 2: Anzahl Trigs">PL2
            <NumberInput drag aria-label="Pulse generator 2" min={0} max={n} value={Math.min(e.pulses2, n)} onChange={(v) => onChange({ pulses2: v })} />
          </label>
          {rotation("RO1", "rotate1", "Rotation generator 1: positiv später, negativ früher")}
          {rotation("RO2", "rotate2", "Rotation generator 2: positiv später, negativ früher")}
          {rotation("TRO", "rotate", "Track rotation: beide Generatoren zusammen")}
          <label title={EUCLID_OPS.find(([op]) => op === e.op)?.[2]}>OP
            <Select label="Boolescher Operator" value={e.op} onChange={(v) => onChange({ op: v as EuclidOp })}>
              {EUCLID_OPS.map(([op, label, text]) => <option key={op} value={op} title={text}>{label}</option>)}
            </Select>
          </label>
          <label title="Note der generierten Trigs">NOTE
            <Select label="Note der Euklid-Trigs" value={e.note} onChange={(v) => onChange({ note: +v })}>
              {Array.from({ length: 128 }, (_, x) => <option key={x} value={x}>{noteName(x)}</option>)}
            </Select>
          </label>
          <label title="Velocity der generierten Trigs in %">VEL
            <NumberInput drag aria-label="Velocity der Euklid-Trigs" min={1} max={100} value={Math.round(e.velocity * 100)} onChange={(v) => onChange({ velocity: v / 100 })} />
          </label>
          <label title="Gate der generierten Trigs in % des Steps">GATE
            <NumberInput drag aria-label="Gate der Euklid-Trigs" min={5} max={400} value={Math.round(e.gate * 100)} onChange={(v) => onChange({ gate: v / 100 })} />
          </label>
        </div>
      </div>
      <p>{EUCLID_OPS.find(([op]) => op === e.op)?.[2]}. Zahlenfelder: gedrückt halten und nach oben oder unten ziehen (Shift: fein), Klick zum Eintippen. Länge über LENGTH ({n} Steps). Generierte Trigs lassen sich im Step-Dialog bearbeiten und locken; bearbeitete bleiben beim Ausschalten als normale Trigs.</p>
      <footer>
        <button type="button" className="small-button" disabled={!on}
          title="Die Euklid-Folge als normale Trigs übernehmen und den Euklid-Modus ausschalten. Die vorherigen Trigs des Patterns werden dabei entfernt (Undo möglich)."
          onClick={() => onSwitch(false, true)}>In Trigs umwandeln</button>
      </footer>
    </div>}
  </div>;
}
