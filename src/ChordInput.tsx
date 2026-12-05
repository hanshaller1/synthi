import { useEffect, useRef, useState } from "react";
import { Select } from "./components";
import { CHORD_MEMORY_SLOTS, noteName } from "./model";
import type { ScaleConfig } from "./model";
import { CHORD_INPUT_MODES, CHORD_SHAPES, CHORD_TYPES, chordName, chordShape, scaleLabel } from "./chords";
import type { ChordInput } from "./chords";

/** The keyboard's chord mode, as KEYBOARD SETUP of the Digitone II: Chord
 * root, center and spread play a chord per key (a chord type, or with the
 * pattern's scale a diatonic shape), Chord memory plays one of 16 chords
 * learnt per pattern. Applies to the on-screen keyboard, the computer keys
 * and MIDI input, and to recording. */
export function ChordInputControls({ value, onChange, scale, memory, held, onMemory }: {
  value: ChordInput;
  onChange: (value: ChordInput) => void;
  scale: ScaleConfig;
  memory: number[][] | undefined;
  /** The notes held right now: what LEARN stores. */
  held: number[];
  onMemory: (memory: number[][]) => void;
}) {
  const [open, setOpen] = useState(false);
  // Fixed above the button: the keyboard bar clips what overflows it.
  const [place, setPlace] = useState<{ left: number; bottom: number }>({ left: 0, bottom: 0 });
  const [slot, setSlot] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const set = (patch: Partial<ChordInput>) => onChange({ ...value, ...patch });
  const slots = memory ?? Array.from({ length: CHORD_MEMORY_SLOTS }, () => []);
  const shape = !!chordShape(value.type);
  const learn = () => {
    const next = slots.map((c) => [...c]);
    next[slot] = [...new Set(held)].sort((a, b) => a - b);
    onMemory(next);
  };
  const label = CHORD_INPUT_MODES.find(([mode]) => mode === value.mode)?.[1] ?? "Normal";
  return <div className="chord-input" ref={root}>
    <button type="button" className={`small-button ${value.mode !== "off" ? "on" : ""}`} aria-expanded={open}
      title={`Akkordmodus: ${label}`} onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        setPlace({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 320)), bottom: window.innerHeight - rect.top + 6 });
        setOpen(!open);
      }}>CHORD</button>
    {open && <div className="chord-input-panel" role="group" aria-label="Akkordmodus des Keyboards" style={{ left: place.left, bottom: place.bottom }}>
      <label>Mode
        <Select label="Akkordmodus" value={value.mode} onChange={(v) => set({ mode: v as ChordInput["mode"] })}>
          {CHORD_INPUT_MODES.map(([mode, text]) => <option key={mode} value={mode}>{text}</option>)}
        </Select>
      </label>
      {value.mode !== "off" && value.mode !== "memory" && <>
        <label>Type / Shape
          <Select label="Akkordtyp oder Shape" value={value.type} onChange={(type) => set({ type })}>
            <optgroup label="Chromatisch">
              {CHORD_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </optgroup>
            <optgroup label={scale.enabled ? `Skala ${scaleLabel(scale)}` : "Shapes (Skala in der Piano Roll einschalten)"}>
              {CHORD_SHAPES.map((s) => <option key={s.id} value={s.id} disabled={!scale.enabled}>{s.id}</option>)}
            </optgroup>
          </Select>
        </label>
        <label>Bass Oct
          <Select label="Bass Oct" value={value.bass} onChange={(v) => set({ bass: +v })}>
            {[0, 1, 2, 3].map((o) => <option key={o} value={o}>{o ? `−${o}` : "Aus"}</option>)}
          </Select>
        </label>
        {(value.mode === "center" || value.mode === "spread") && <label>Center
          <Select label="Center position" value={value.center} onChange={(v) => set({ center: +v })}>
            {Array.from({ length: 85 }, (_, i) => i + 24).map((n) => <option key={n} value={n}>{noteName(n)}</option>)}
          </Select>
        </label>}
        {shape && !scale.enabled && <p>Shapes brauchen die Skala des Patterns (Piano Roll → Skala). Bis dahin spielt jede Taste einzeln.</p>}
        {shape && scale.enabled && <p>Tasten außerhalb von {scaleLabel(scale)} spielen einzeln.</p>}
      </>}
      {value.mode === "memory" && <p>C3 spielt Slot 1, C♯3 Slot 2 … D♯4 Slot 16, danach wiederholt. Leere Slots spielen die Taste.</p>}
      <div className="chord-input-memory" role="group" aria-label="Chord memory">
        <span>MEMORY · Learn</span>
        <div>
          {slots.map((chord, i) => <button key={i} type="button" className={`small-button ${chord.length ? "filled" : ""} ${slot === i ? "selected" : ""}`}
            aria-pressed={slot === i} title={chord.length ? `Slot ${i + 1}: ${chord.map(noteName).join(" ")}` : `Slot ${i + 1}: leer`}
            onClick={() => setSlot(i)}>{chord.length ? chordName(chord) ?? chord.length : i + 1}</button>)}
        </div>
        <span>
          <button type="button" className="small-button" disabled={!held.length} onClick={learn}
            title="Die gerade gehaltenen Noten (Keyboard, Tasten oder MIDI, auch mit HOLD) im gewählten Slot speichern">
            {held.length ? `${held.length} Noten in Slot ${slot + 1}` : "Noten halten …"}
          </button>
          <button type="button" className="small-button" disabled={!slots[slot]?.length}
            onClick={() => { const next = slots.map((c) => [...c]); next[slot] = []; onMemory(next); }}>Leeren</button>
        </span>
        <small>Taste für Slot {slot + 1}: {noteName(48 + slot)}</small>
      </div>
    </div>}
  </div>;
}
