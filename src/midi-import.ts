import { chordName } from "./chords";
import type { MidiFile, MidiNote } from "./midi-file";
import { MAX_STEPS, clamp, refreshEndlessLengths } from "./model";
import type { Pattern, PianoNote, ScaleConfig } from "./model";
import { inScale } from "./piano-tools";
import { makeNote } from "./sequence";

/** The notes of a MIDI file as whole bars, in quarter notes from the first bar with a note. */
export type MidiClip = { notes: MidiNote[]; bars: number; bar: number };
/** Where notes go: from step `from` on, `passes` times. */
export type MidiPlacement = { from: number; transpose: number; passes: number };
/** What an import brings: the notes for the steps `from` to `end`. */
export type PlacedMidi = { notes: PianoNote[]; from: number; end: number };

/** Played files start a little early and let go a little late (quarter notes). */
const EARLY = .125;

export function midiClip(file: MidiFile, parts: ReadonlySet<number>): MidiClip {
  const { bar } = file, unique = new Map<string, MidiNote>();
  // Layered tracks may double a note: once is enough for one sound.
  for (const note of file.parts.flatMap((part, i) => parts.has(i) ? part.notes : [])) {
    const key = `${note.note}:${Math.round(note.start * 48)}`, same = unique.get(key);
    unique.set(key, same ? { ...same, end: Math.max(same.end, note.end), velocity: Math.max(same.velocity, note.velocity) } : note);
  }
  const all = [...unique.values()].sort((a, b) => a.start - b.start || a.note - b.note);
  if (!all.length) return { notes: [], bars: 1, bar };
  const lead = Math.floor((all[0].start + EARLY) / bar) * bar;
  const notes = all.map((note) => ({ ...note, start: Math.max(0, note.start - lead), end: note.end - lead }));
  // Up to a quarter bar beyond the bar line is a note's end ringing over, not another bar.
  let bars = Math.max(Math.floor((notes[notes.length - 1].start + EARLY) / bar) + 1,
    Math.ceil(Math.max(...notes.map((note) => note.end)) / bar - .25));
  // A rest at the end belongs to the loop if the file says so.
  const written = (file.end - lead) / bar, whole = Math.round(written);
  if (Math.abs(written - whole) < .01 && whole > bars && whole <= Math.ceil(bars / 4) * 4) bars = whole;
  return { notes, bars, bar };
}

/** How many of a clip's bars fit into the pattern from step `from` on. */
export const fittingBars = (clip: MidiClip, division: number, from: number) =>
  Math.max(1, Math.floor((MAX_STEPS - from) / (clip.bar * division / 4)));

/** The part of a clip that a placement brings, from its own start on. */
export function midiSection(clip: MidiClip, division: number, from: number, first: number): MidiClip {
  const bars = Math.min(clip.bars - first, fittingBars(clip, division, from)), start = first * clip.bar, end = start + bars * clip.bar;
  const notes = clip.notes.filter((note) => note.start >= start - (first && EARLY) && note.start < end - (first + bars < clip.bars ? EARLY : 0))
    .map((note) => ({ ...note, start: Math.max(0, note.start - start), end: note.end - start }));
  return { notes, bars, bar: clip.bar };
}

const rounded = (value: number) => Math.round(value * 1e4) / 1e4;
/** The octave nearest to where a note was, if it leaves the MIDI range. */
const pitch = (note: number) => note > 127 ? note - 12 * Math.ceil((note - 127) / 12) : note < 0 ? note + 12 * Math.ceil(-note / 12) : note;

/** How often a section fits into the pattern from step `from` on. */
export const fittingPasses = ({ bars, bar }: MidiClip, { division, length }: Pick<Pattern, "division" | "length">, from: number) =>
  Math.max(1, Math.floor((length - from) / Math.ceil(bars * bar * division / 4)));

export function placeMidi(section: MidiClip, division: number, { from, transpose, passes }: MidiPlacement): PlacedMidi {
  // Steps per quarter note.
  const unit = division / 4, steps = Math.min(Math.ceil(section.bars * section.bar * unit), MAX_STEPS - from);
  const notes = Array.from({ length: passes }, (_, pass) => section.notes.map((note): PianoNote => ({
    ...makeNote(from + pass * steps + rounded(note.start * unit), pitch(note.note + transpose), clamp(rounded((note.end - note.start) * unit), .05, 256)),
    velocity: clamp(rounded(note.velocity), .01, 1),
  }))).flat().filter((note) => note.start < MAX_STEPS);
  return { notes, from, end: from + passes * steps };
}

/** A pattern with the placed notes: `replace` clears their steps first. A
 * shorter pattern grows, and a playback range up to its end with it. */
export function withMidi(pattern: Pattern, { notes, from, end }: PlacedMidi, replace: boolean): Pattern {
  const kept = replace ? pattern.notes.filter((note) => note.start < from || note.start >= end) : pattern.notes;
  const length = Math.max(pattern.length, end), range = pattern.pianoPlayback;
  return { ...pattern, length, notes: refreshEndlessLengths([...kept, ...notes], length),
    ...(range && range.end >= pattern.length ? { pianoPlayback: { ...range, end: length } } : {}) };
}

/** The smallest transposition with which the notes fit a scale best. */
export function scaleShift(notes: readonly MidiNote[], scale: ScaleConfig) {
  let best = 0, most = -1;
  for (const shift of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]) {
    const fitting = notes.reduce((sum, note) => sum + (inScale(note.note + shift, scale) ? Math.min(4, note.end - note.start) : 0), 0);
    if (fitting > most + 1e-6) { best = shift; most = fitting; }
  }
  return best;
}

/** The chords one after another: what sounds once the notes of a strum have
 * started, without what only rings over. "?" where no name fits. */
export function chordNames(notes: readonly MidiNote[], transpose: number): string[] {
  const names: string[] = [];
  for (let i = 0; i < notes.length;) {
    let last = i;
    while (last + 1 < notes.length && notes[last + 1].start - notes[i].start < .2) last++;
    const now = notes[last].start;
    const sounding = notes.filter((note, k) => k >= i && k <= last || k < i && note.end > now + .25);
    i = last + 1;
    if (new Set(sounding.map((note) => note.note % 12)).size < 2) continue;
    const name = chordName(sounding.map((note) => pitch(note.note + transpose))) ?? "?";
    if (names[names.length - 1] !== name) names.push(name);
  }
  return names.every((name) => name === "?") ? [] : names;
}
