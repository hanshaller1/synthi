import { useState } from "react";
import { Play, RotateCcw, X } from "lucide-react";
import { NumberInput, Select } from "./components";
import { CHORD_MEMORY_SLOTS, MAX_STEP_NOTES, clamp, microFromTicks, microTicks, monoSilenced, noteName, stepNotes } from "./model";
import type { ChordNote, Pattern, ScaleConfig, Step } from "./model";
import { scaleKeyClass } from "./piano-tools";
import { ScaleControls } from "./ScaleControls";
import { CHORD_SHAPES, CHORD_TYPES, chordName, chordNotes, scaleLabel, voicings } from "./chords";

/** The notes of one step, as the NOTE EDIT menu of the Digitone II: every
 * note with its own NOTE, TIME (micro timing in 24ths of a grid position), LEN and VEL, plus
 * chords from types or the pattern's scale, voicings, strum and the
 * pattern's chord memory. Note 1 is the step's own note. */
type Item = { note: number; root: boolean; c?: ChordNote };
const STRUM_TICKS = [1, 2, 3, 4, 6, 8, 12];
const BLACK = [1, 3, 6, 8, 10];

export function StepNotes({ step, span, pattern, mono = false, onChange, onMemory, onScale, onPreview }: {
  step: Step;
  /** The track plays monophonically: notes starting with Note 1 are silent. */
  mono?: boolean;
  /** The length the step plays with: TIME is in 24ths of a grid position. */
  span: number;
  pattern: Pattern;
  onChange: (patch: Partial<Step>) => void;
  onMemory: (memory: number[][]) => void;
  /** Changes the pattern's scale; without it the keys are no pitches and no
   * scale limits them (see slicePerKey). */
  onScale?: (scale: ScaleConfig) => void;
  onPreview: () => void;
}) {
  const [message, setMessage] = useState("");
  const [strum, setStrum] = useState(2);
  const [slot, setSlot] = useState(0);
  const [low, setLow] = useState(() => clamp(Math.floor(step.note / 12) * 12 - 12, 0, 91));
  const notes = stepNotes(step);
  const name = chordName(notes.map((n) => n.note));
  const memory = pattern.chordMemory ?? Array.from({ length: CHORD_MEMORY_SLOTS }, () => []);
  const items = (): Item[] => [{ note: step.note, root: true }, ...step.chord.map((c) => ({ note: step.note + c.offset, root: false, c }))];
  /** Writes voiced notes back: Note 1 stays Note 1, the others keep their own
   * values; doubled pitches are merged. */
  const commit = (list: Item[] | undefined, what: string) => {
    if (!list) { setMessage(`${what}: Eine Note läge außerhalb von C-1 bis G9.`); return; }
    const root = list.find((i) => i.root)!, seen = new Set([root.note]);
    const chord = list.filter((i) => !i.root && !seen.has(i.note) && !!seen.add(i.note))
      .map((i) => ({ ...(i.c ?? { offset: 0 }), offset: i.note - root.note }));
    setMessage("");
    onChange({ note: root.note, chord });
  };
  const setChord = (offsets: number[]) => onChange({ chord: offsets.filter((o) => o !== 0).slice(0, MAX_STEP_NOTES - 1).map((offset) => ({ offset })) });
  const editNote = (offset: number, patch: Partial<ChordNote>) =>
    onChange({ chord: step.chord.map((c) => (c.offset === offset ? { ...c, ...patch } : c)) });
  const toggle = (note: number) => {
    if (note === step.note) { setMessage("Note 1 bleibt auf dem Step. Eine andere Note 1 wählst du in der Liste oder mit NOTE."); return; }
    const offset = note - step.note;
    if (step.chord.some((c) => c.offset === offset)) { setMessage(""); onChange({ chord: step.chord.filter((c) => c.offset !== offset) }); return; }
    if (notes.length >= MAX_STEP_NOTES) { setMessage(`Ein Step trägt höchstens ${MAX_STEP_NOTES} Noten.`); return; }
    setMessage("");
    onChange({ chord: [...step.chord, { offset }] });
  };
  const changePitch = (from: number, to: number) => {
    if (from === to) return;
    if (notes.some((n) => n.note === to)) { setMessage(`${noteName(to)} liegt schon auf diesem Step.`); return; }
    setMessage("");
    if (from === step.note) {
      // A new Note 1 keeps the other notes where they sound.
      onChange({ note: to, chord: step.chord.map((c) => ({ ...c, offset: c.offset + step.note - to })) });
    } else editNote(from - step.note, { offset: to - step.note });
  };
  const applyStrum = (up: boolean) => {
    const sorted = items().sort((a, b) => a.note - b.note), base = Math.round(microTicks(step.micro, span));
    const at = (i: number) => microFromTicks(base + (up ? i : sorted.length - 1 - i) * strum, span);
    const rootIndex = sorted.findIndex((i) => i.root);
    onChange({ micro: at(rootIndex), chord: step.chord.map((c) => ({ ...c, micro: at(sorted.findIndex((i) => !i.root && i.c === c)) })) });
  };
  const bass = (octaves: number) => {
    const list = items(), root = list.find((i) => i.root)!;
    if (root.note - 12 * octaves < 0) { setMessage("Der Bass läge unter C-1."); return; }
    if (list.length > 3) commit(list.map((i) => (i.root ? { ...i, note: i.note - 12 * octaves } : i)), "Bass");
    else commit([...list, { note: root.note - 12 * octaves, root: false, c: { offset: 0 } }], "Bass");
  };
  const chooseChord = (id: string) => {
    const shape = CHORD_SHAPES.some((s) => s.id === id);
    const list = chordNotes(step.note, id, shape ? pattern.scale : undefined);
    if (!list) { setMessage(`${noteName(step.note)} liegt nicht in der Skala ${scaleLabel(pattern.scale)}.`); return; }
    setMessage("");
    setChord(list.map((n) => n - step.note));
  };
  const loadSlot = (i: number) => {
    const chord = memory[i];
    if (!chord?.length) return;
    setMessage("");
    onChange({ note: chord[0], chord: chord.slice(1).map((n) => ({ offset: n - chord[0] })) });
  };
  const storeSlot = () => {
    const next = memory.map((c) => [...c]);
    next[slot] = notes.map((n) => n.note).sort((a, b) => a - b);
    onMemory(next);
    setMessage(`Akkord in Slot ${slot + 1} gemerkt.`);
  };
  const clearSlot = () => {
    const next = memory.map((c) => [...c]);
    next[slot] = [];
    onMemory(next);
    setMessage(`Slot ${slot + 1} geleert.`);
  };
  const silenced = mono ? notes.filter((n) => monoSilenced(step, n)).length : 0;
  const overridden = step.chord.some((c) => c.velocity !== undefined || c.gate !== undefined || c.micro !== undefined);
  const keys = Array.from({ length: 37 }, (_, i) => low + i).filter((n) => n <= 127);
  const whiteCount = keys.filter((n) => !BLACK.includes(n % 12)).length;
  const ticks = (micro: number) => clamp(Math.round(microTicks(micro, span)), -23, 23);
  return <section className="step-notes" aria-label="Noten des Steps">
    <header>
      <strong>NOTEN <span>{notes.length}{name ? ` · ${name}` : ""}</span></strong>
      {onScale && <ScaleControls scale={pattern.scale} onChange={onScale} choosing
        title="Skala des Patterns: Auf der Tastatur sind nur ihre Noten wählbar. Gilt auch für Keyboard und Piano Roll" />}
      <button type="button" className="small-button" onClick={onPreview} title="Step vorhören: alle Noten mit Velocity, Länge, Timing und Locks">
        <Play size={11} /> Vorhören
      </button>
    </header>
    <div className="step-note-keys" role="group" aria-label="Noten an- und abwählen">
      <button type="button" className="small-button" aria-label="Tastatur eine Oktave tiefer" disabled={low <= 0} onClick={() => setLow(Math.max(0, low - 12))}>‹</button>
      <div className="step-note-keyboard">
        {keys.map((n) => {
          const on = notes.some((x) => x.note === n), black = BLACK.includes(n % 12);
          const mark = scaleKeyClass(n, onScale && pattern.scale);
          const whitesBefore = keys.filter((k) => k < n && !BLACK.includes(k % 12)).length;
          // Notes outside the scale that are already on the step can still be removed.
          return <button key={n} type="button" aria-pressed={on} disabled={mark === "off-scale" && !on}
            className={`${black ? "black" : "white"} ${mark} ${on ? "on" : ""} ${n === step.note ? "root" : ""}`}
            style={black ? { left: `calc(${(whitesBefore / whiteCount) * 100}% - ${35 / whiteCount}%)`, width: `${70 / whiteCount}%` } : undefined}
            aria-label={`${noteName(n)}${n === step.note ? ", Note 1" : on ? ", entfernen" : ", hinzufügen"}`}
            title={`${noteName(n)}${n === step.note ? " · Note 1" : on ? " · entfernen" : " · hinzufügen"}`}
            onClick={() => toggle(n)}>{!black && n % 12 === 0 ? noteName(n) : ""}</button>;
        })}
      </div>
      <button type="button" className="small-button" aria-label="Tastatur eine Oktave höher" disabled={low >= 91} onClick={() => setLow(Math.min(91, low + 12))}>›</button>
    </div>
    <table className="step-note-list">
      <thead><tr><th>Note</th><th title="Micro timing in 24steln einer Rasterposition, −23 bis +23">Time</th><th title="Länge in Prozent des Steps">Len %</th><th>Vel %</th><th /></tr></thead>
      <tbody>
        {[...notes].sort((a, b) => b.note - a.note).map((n) => {
          const c = n.root ? undefined : step.chord.find((x) => x.offset === n.note - step.note);
          const follows = (key: "velocity" | "gate" | "micro") => !n.root && c?.[key] === undefined ? "follows" : "";
          const silent = mono && monoSilenced(step, n);
          return <tr key={n.note} className={`${n.root ? "root" : ""} ${silent ? "mono-silent" : ""}`}
            title={silent ? "Monophonic: startet zugleich mit Note 1 und spielt nicht. Mit eigener Time (oder Strum) spielt sie nach bzw. vor Note 1." : undefined}>
            <td>
              <Select label={n.root ? "Note 1" : `Note ${noteName(n.note)}`} value={n.note} onChange={(v) => changePitch(n.note, +v)}>
                {Array.from({ length: 128 }, (_, x) => <option key={x} value={x}>{noteName(x)}</option>)}
              </Select>
              {n.root && <small>1</small>}
            </td>
            <td className={follows("micro")}><NumberInput aria-label={`Time ${noteName(n.note)}`} min={-23} max={23} value={ticks(n.micro)}
              onChange={(t) => (n.root ? onChange({ micro: microFromTicks(t, span) }) : editNote(c!.offset, { micro: microFromTicks(t, span) }))} /></td>
            <td className={follows("gate")}><NumberInput aria-label={`Länge ${noteName(n.note)}`} min={5} max={400} value={Math.round(n.gate * 100)}
              onChange={(v) => (n.root ? onChange({ gate: v / 100 }) : editNote(c!.offset, { gate: v / 100 }))} /></td>
            <td className={follows("velocity")}><NumberInput aria-label={`Velocity ${noteName(n.note)}`} min={1} max={100} value={Math.round(n.velocity * 100)}
              onChange={(v) => (n.root ? onChange({ velocity: v / 100 }) : editNote(c!.offset, { velocity: v / 100 }))} /></td>
            <td>
              {!n.root && c && <span className="step-note-actions">
                {(c.velocity !== undefined || c.gate !== undefined || c.micro !== undefined) &&
                  <button type="button" aria-label={`${noteName(n.note)} folgt wieder dem Trig`} title="Eigene Werte entfernen: folgt wieder Velocity, Länge und Micro des Trigs"
                    onClick={() => onChange({ chord: step.chord.map((x) => (x === c ? { offset: x.offset } : x)) })}><RotateCcw size={11} /></button>}
                <button type="button" aria-label={`${noteName(n.note)} entfernen`} onClick={() => toggle(n.note)}><X size={11} /></button>
              </span>}
            </td>
          </tr>;
        })}
      </tbody>
    </table>
    <div className="step-note-tools">
      <Select label="Akkord setzen" value="" onChange={chooseChord}>
        <option value="" disabled>Akkord …</option>
        <optgroup label="Chromatisch">
          {CHORD_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </optgroup>
        {pattern.scale.enabled && <optgroup label={`Skala ${scaleLabel(pattern.scale)}`}>
          {CHORD_SHAPES.map((s) => <option key={s.id} value={s.id}>{s.id}</option>)}
        </optgroup>}
      </Select>
      <span className="step-note-group" role="group" aria-label="Voicing">
        <button type="button" className="small-button" title="Umkehrung: die tiefste Note eine Oktave höher" onClick={() => commit(voicings.invertUp(items()), "Umkehrung")}>Inv ↑</button>
        <button type="button" className="small-button" title="Umkehrung: die höchste Note eine Oktave tiefer" onClick={() => commit(voicings.invertDown(items()), "Umkehrung")}>Inv ↓</button>
        <button type="button" className="small-button" title="Enge Lage: alle Noten in die Oktave über der tiefsten" onClick={() => commit(voicings.close(items()), "Enge Lage")}>Close</button>
        <button type="button" className="small-button" title="Spread: jede zweite Note (von unten) eine Oktave höher" onClick={() => commit(voicings.spread(items()), "Spread")}>Spread</button>
        <button type="button" className="small-button" title="Drop 2: die zweithöchste Note eine Oktave tiefer" disabled={notes.length < 3} onClick={() => commit(voicings.drop2(items()), "Drop 2")}>Drop 2</button>
      </span>
      <span className="step-note-group" role="group" aria-label="Bass Oct">
        {[1, 2, 3].map((o) => <button key={o} type="button" className="small-button" title={`Bass Oct −${o}: Note 1 ${o} Oktave${o > 1 ? "n" : ""} tiefer dazu (ab vier Noten wird Note 1 versetzt)`} onClick={() => bass(o)}>Bass −{o}</button>)}
      </span>
      <span className="step-note-group" role="group" aria-label="Strum">
        <Select label="Strum-Abstand je Note in 24steln einer Rasterposition" value={strum} onChange={(v) => setStrum(+v)}>
          {STRUM_TICKS.map((t) => <option key={t} value={t}>{t}/24</option>)}
        </Select>
        <button type="button" className="small-button" disabled={notes.length < 2} title="Strum aufwärts: die Noten nacheinander von unten, über TIME" onClick={() => applyStrum(true)}>Strum ↑</button>
        <button type="button" className="small-button" disabled={notes.length < 2} title="Strum abwärts: die Noten nacheinander von oben, über TIME" onClick={() => applyStrum(false)}>Strum ↓</button>
        <button type="button" className="small-button" disabled={!overridden} title="Alle Noten folgen wieder Velocity, Länge und Micro des Trigs" onClick={() => onChange({ chord: step.chord.map((c) => ({ offset: c.offset })) })}>Angleichen</button>
      </span>
    </div>
    <div className="step-note-memory" role="group" aria-label="Chord memory">
      <span>MEMORY</span>
      {memory.map((chord, i) => <button key={i} type="button" className={`small-button ${chord.length ? "filled" : ""} ${slot === i ? "selected" : ""}`}
        aria-pressed={slot === i}
        title={chord.length ? `Slot ${i + 1}: ${chord.map(noteName).join(" ")} · Klick: auf den Step legen` : `Slot ${i + 1}: leer · Klick: auswählen`}
        onClick={() => { setSlot(i); loadSlot(i); }}>{chord.length ? chordName(chord) ?? chord.length : i + 1}</button>)}
      <button type="button" className="small-button" onClick={storeSlot} title="Die Noten dieses Steps im gewählten Slot merken">In Slot {slot + 1} merken</button>
      <button type="button" className="small-button" disabled={!memory[slot]?.length} onClick={clearSlot}>Leeren</button>
    </div>
    {mono && silenced > 0 && <p className="step-note-message mono-hint">
      Mono: Bei gleichzeitig beginnenden Noten spielt nur Note 1. Time und Strum versetzen die Anschläge. Mit SLIDE gleitet die letzte Note in den nächsten gespielten Noten-Trig. ACCENT betont den Anschlag und verkürzt das Filter-Decay.
    </p>}
    {(message || notes.length > 8) && <p className="step-note-message" role="status">
      {message || "Ein Track spielt höchstens so viele Noten zugleich, wie er Stimmen hat (bis 8); weitere Noten gehen über MIDI-Out hinaus."}
    </p>}
  </section>;
}
