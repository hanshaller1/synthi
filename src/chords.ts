import { CHORD_MEMORY_SLOTS, SCALES, clamp } from "./model";
import type { ScaleConfig } from "./model";
import { scalePitch } from "./piano-tools";

/** Chords for steps and for the keyboard's chord modes, after the Digitone II:
 * chromatic chord types, diatonic shapes in the pattern's scale, voicings
 * (inversion, spread, drop 2, bass octave) and up to 16 memorized chords. */


export type ChordType = { id: string; label: string; symbol: string; intervals: readonly number[] };
export const CHORD_TYPES: readonly ChordType[] = [
  { id: "maj", label: "Maj", symbol: "", intervals: [0, 4, 7] },
  { id: "min", label: "Min", symbol: "m", intervals: [0, 3, 7] },
  { id: "5", label: "5 (Power)", symbol: "5", intervals: [0, 7] },
  { id: "sus2", label: "Sus2", symbol: "sus2", intervals: [0, 2, 7] },
  { id: "sus4", label: "Sus4", symbol: "sus4", intervals: [0, 5, 7] },
  { id: "dim", label: "Dim", symbol: "dim", intervals: [0, 3, 6] },
  { id: "aug", label: "Aug", symbol: "aug", intervals: [0, 4, 8] },
  { id: "6", label: "6", symbol: "6", intervals: [0, 4, 7, 9] },
  { id: "m6", label: "Min6", symbol: "m6", intervals: [0, 3, 7, 9] },
  { id: "7", label: "7th", symbol: "7", intervals: [0, 4, 7, 10] },
  { id: "maj7", label: "Maj7", symbol: "maj7", intervals: [0, 4, 7, 11] },
  { id: "m7", label: "Min7", symbol: "m7", intervals: [0, 3, 7, 10] },
  { id: "mmaj7", label: "MinMaj7", symbol: "m(maj7)", intervals: [0, 3, 7, 11] },
  { id: "m7b5", label: "Min7♭5", symbol: "m7♭5", intervals: [0, 3, 6, 10] },
  { id: "dim7", label: "Dim7", symbol: "dim7", intervals: [0, 3, 6, 9] },
  { id: "7sus4", label: "7sus4", symbol: "7sus4", intervals: [0, 5, 7, 10] },
  { id: "add9", label: "Add9", symbol: "add9", intervals: [0, 4, 7, 14] },
  { id: "madd9", label: "Min add9", symbol: "m(add9)", intervals: [0, 3, 7, 14] },
  { id: "9", label: "9th", symbol: "9", intervals: [0, 4, 7, 10, 14] },
  { id: "maj9", label: "Maj9", symbol: "maj9", intervals: [0, 4, 7, 11, 14] },
  { id: "m9", label: "Min9", symbol: "m9", intervals: [0, 3, 7, 10, 14] },
  { id: "m11", label: "Min11", symbol: "m11", intervals: [0, 3, 7, 10, 14, 17] },
  { id: "13", label: "13th", symbol: "13", intervals: [0, 4, 7, 10, 14, 21] },
  { id: "oct", label: "Oktave", symbol: "", intervals: [0, 12] },
];
/** Diatonic chords in a scale: which scale degrees above the played note. */
export type ChordShape = { id: string; degrees: readonly number[] };
export const CHORD_SHAPES: readonly ChordShape[] = [
  { id: "1-3", degrees: [0, 2] },
  { id: "1-5", degrees: [0, 4] },
  { id: "1-3-5", degrees: [0, 2, 4] },
  { id: "1-3-5-7", degrees: [0, 2, 4, 6] },
  { id: "1-3-5-7-9", degrees: [0, 2, 4, 6, 8] },
  { id: "1-2-5", degrees: [0, 1, 4] },
  { id: "1-4-5", degrees: [0, 3, 4] },
  { id: "1-3-7", degrees: [0, 2, 6] },
  { id: "1-5-8", degrees: [0, 4, 7] },
  { id: "1-3-5-8", degrees: [0, 2, 4, 7] },
  { id: "1-3-5-6", degrees: [0, 2, 4, 5] },
  { id: "1-5-9", degrees: [0, 4, 8] },
];
export const chordType = (id: string) => CHORD_TYPES.find((type) => type.id === id);
export const chordShape = (id: string) => CHORD_SHAPES.find((shape) => shape.id === id);
export const PITCH_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const scaleLabel = (scale: ScaleConfig) =>
  `${PITCH_NAMES[((scale.root % 12) + 12) % 12]} ${SCALES[scale.name].label}`;

/** Semitones above `root` of a diatonic shape in `scale`; undefined if the
 * root is not a note of the scale. */
export function diatonicIntervals(root: number, scale: ScaleConfig, degrees: readonly number[]) {
  const steps = SCALES[scale.name].intervals, pc = (((root - scale.root) % 12) + 12) % 12;
  const at = steps.indexOf(pc);
  if (at < 0) return undefined;
  return degrees.map((degree) => {
    const k = at + degree;
    return Math.floor(k / steps.length) * 12 + steps[k % steps.length] - pc;
  });
}

/** A chord's notes (ascending, MIDI 0–127, no doubles): from a chord type id
 * or, with a scale, a shape id. */
export function chordNotes(root: number, id: string, scale?: ScaleConfig): number[] | undefined {
  const shape = chordShape(id);
  const intervals = shape ? (scale ? diatonicIntervals(root, scale, shape.degrees) : undefined) : chordType(id)?.intervals;
  if (!intervals) return undefined;
  return [...new Set(intervals.map((i) => root + i))].filter((n) => n >= 0 && n <= 127).sort((a, b) => a - b);
}

/** How a name is preferred when several fit the same notes: triads and
 * sevenths first, then the others, sixths last (C E G A is Am7/C before C6);
 * then a root in the bass, then the order of CHORD_TYPES. */
const NAME_TIER: Record<string, number> = { maj: 0, min: 0, "7": 0, m7: 0, maj7: 0, "6": 2, m6: 2 };
/** "Cmaj7", "Am/E", or undefined: the name of a set of notes. */
export function chordName(notes: readonly number[]) {
  const sorted = [...new Set(notes)].sort((a, b) => a - b);
  if (sorted.length < 2) return undefined;
  const classes = [...new Set(sorted.map((n) => n % 12))], bass = sorted[0] % 12;
  if (classes.length < 2) return undefined;
  let best: { score: number; name: string } | undefined;
  for (const root of classes) {
    const set = new Set(classes.map((c) => (c - root + 12) % 12));
    CHORD_TYPES.forEach((t, order) => {
      const own = new Set(t.intervals.map((i) => i % 12));
      if (t.id === "oct" || own.size !== set.size || ![...own].every((i) => set.has(i))) return;
      const score = (NAME_TIER[t.id] ?? 1) * 1000 + (root === bass ? 0 : 100) + order;
      if (!best || score < best.score) best = { score, name: `${PITCH_NAMES[root]}${t.symbol}${root === bass ? "" : `/${PITCH_NAMES[bass]}`}` };
    });
  }
  return best?.name;
}

/** Voicings move notes by octaves and keep each note's identity, so the step
 * keeps Note 1 and the per-note settings. All keep MIDI 0–127 or refuse. */
type Voiced = { note: number };
const inRange = <T extends Voiced>(notes: T[]) => notes.every((n) => n.note >= 0 && n.note <= 127) ? notes : undefined;
const order = <T extends Voiced>(notes: T[]) => [...notes].sort((a, b) => a.note - b.note);
export const voicings = {
  /** The lowest note an octave up. */
  invertUp: <T extends Voiced>(notes: T[]) => { const low = order(notes)[0]; return inRange(notes.map((n) => n === low ? { ...n, note: n.note + 12 } : n)); },
  /** The highest note an octave down. */
  invertDown: <T extends Voiced>(notes: T[]) => { const sorted = order(notes), high = sorted[sorted.length - 1]; return inRange(notes.map((n) => n === high ? { ...n, note: n.note - 12 } : n)); },
  /** Close position: every note within the octave above the lowest. */
  close: <T extends Voiced>(notes: T[]) => {
    const low = order(notes)[0].note, seen = new Set<number>();
    return inRange(notes.map((n) => ({ ...n, note: low + (((n.note - low) % 12) + 12) % 12 }))
      .filter((n) => !seen.has(n.note) && seen.add(n.note)));
  },
  /** Every second note (from below) an octave up, as CHORD SPREAD. */
  spread: <T extends Voiced>(notes: T[]) => { const odd = new Set(order(notes).filter((_, i) => i % 2 === 1)); return inRange(notes.map((n) => odd.has(n) ? { ...n, note: n.note + 12 } : n)); },
  /** The second highest note an octave down. */
  drop2: <T extends Voiced>(notes: T[]) => { const sorted = order(notes), second = sorted[sorted.length - 2]; return second ? inRange(notes.map((n) => n === second ? { ...n, note: n.note - 12 } : n)) : undefined; },
};
/** The inversion of `notes` whose middle lies nearest `center` (CHORD CENTER). */
export function centerChord<T extends Voiced>(notes: T[], center: number): T[] {
  const middle = (list: T[]) => list.reduce((sum, n) => sum + n.note, 0) / list.length;
  // Move the whole chord near the center, then try its inversions both ways.
  const shift = Math.round((center - middle(notes)) / 12) * 12;
  const start = notes.map((n) => ({ ...n, note: n.note + shift })), candidates: T[][] = [start];
  for (const step of [voicings.invertUp, voicings.invertDown]) {
    let current: T[] | undefined = start;
    for (let i = 0; i < notes.length * 2 && current; i++) {
      current = step(current);
      if (current) candidates.push(current);
    }
  }
  let best = notes, distance = Infinity;
  for (const candidate of candidates) {
    const d = Math.abs(middle(candidate) - center);
    if (inRange(candidate) && d < distance - 1e-9) { best = candidate; distance = d; }
  }
  return best;
}
/** BASS OCT: the root `octaves` lower; with more than three notes it moves,
 * otherwise a bass note is added (as on the Digitone II). */
export function addBass(notes: readonly number[], root: number, octaves: number) {
  if (!octaves) return [...notes];
  const bass = root - 12 * octaves;
  if (bass < 0) return [...notes];
  const list = notes.length > 3 ? notes.map((n) => (n === root ? bass : n)) : [...notes, bass];
  return [...new Set(list)].sort((a, b) => a - b);
}

/** The keyboard's chord modes (KEYBOARD SETUP of the Digitone II). */
export type ChordInputMode = "off" | "root" | "center" | "spread" | "memory";
export type ChordInput = { mode: ChordInputMode; type: string; bass: number; center: number };
export const CHORD_INPUT_DEFAULT: ChordInput = { mode: "off", type: "maj", bass: 0, center: 60 };
export const CHORD_INPUT_MODES: [ChordInputMode, string][] = [
  ["off", "Normal"], ["root", "Chord root"], ["center", "Chord center"], ["spread", "Chord spread"], ["memory", "Chord memory"],
];
export function sanitizeChordInput(value: unknown): ChordInput {
  const v = (value && typeof value === "object" ? value : {}) as Partial<ChordInput>;
  return {
    mode: CHORD_INPUT_MODES.some(([mode]) => mode === v.mode) ? v.mode! : "off",
    type: typeof v.type === "string" && (chordType(v.type) || chordShape(v.type)) ? v.type : "maj",
    bass: [0, 1, 2, 3].includes(Number(v.bass)) ? Number(v.bass) : 0,
    center: typeof v.center === "number" && Number.isFinite(v.center) ? clamp(Math.round(v.center), 24, 108) : 60,
  };
}
/** Chord memory: the slot a key plays, C3 = 1 … D♯4 = 16, repeating. */
export const memorySlot = (note: number) => (((note - 48) % CHORD_MEMORY_SLOTS) + CHORD_MEMORY_SLOTS) % CHORD_MEMORY_SLOTS;
/** The notes one key plays, alone or in a chord mode. With the pattern's scale
 * on, a key outside it plays the nearest scale note (the lower of two), and
 * so does every note of a chord. The keys of the chord memory choose slots;
 * an empty slot plays the key. A shape needs the scale. */
export function expandKey(key: number, input: ChordInput, scale: ScaleConfig, memory: readonly (readonly number[])[] | undefined): number[] {
  const fit = (list: readonly number[]) => list.map((n) => scalePitch(n, scale));
  if (input.mode === "off") return fit([key]);
  if (input.mode === "memory") {
    const chord = memory?.[memorySlot(key)];
    return fit(chord?.length ? chord : [key]);
  }
  const note = scalePitch(key, scale), shape = !!chordShape(input.type);
  const notes = chordNotes(note, input.type, shape && scale.enabled ? scale : undefined);
  if (!notes) return [note];
  let voiced = notes.map((n) => ({ note: n, root: n === note }));
  if (input.mode === "center" || input.mode === "spread") voiced = centerChord(voiced, input.center);
  if (input.mode === "spread") voiced = voicings.spread(voiced) ?? voiced;
  const root = voiced.find((n) => n.root)?.note ?? note;
  return fit(addBass(voiced.map((n) => n.note), root, input.bass));
}
