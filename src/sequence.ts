import { MAX_RETRIGS, MAX_STEPS, MAX_STEP_NOTES, MICRO_LIMIT, RETRIG_INF, STEP_SPANS, clamp, clone, conditionEvaluated, endlessLength, makeStep, monoSilenced, patternCycleLength, patternLabel, playedPattern, playedStepNotes, possibleNoteTrig, refreshEndlessLengths, resizePattern, stepNotes, patternTimeline, playbackStep, shouldTrigger, stepIndex } from "./model";
import type { Numbers, Pattern, PatternLengthEdit, PianoNote, Project, Step, StepNote, Track } from "./model";
import { swingOffset } from "./swing";
import type { Swing } from "./swing";

export const newNoteId = () => typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) => v.toString(16)).join("-");
export const makeNote = (start = 0, note = 60, duration = 1): PianoNote => ({
  id: newNoteId(), start, note, duration, velocity: 0.8,
  probability: 1, condition: "always", micro: 0, locks: {},
});
export const NOTE_SLIDE_OVERLAP = .003;
// Converted notes are stored in grid units without a tempo dependency.
const PIANO_SLIDE_OVERLAP = .025;

export function resizePatternSlot(project: Project, index: number, length: number, edit?: readonly PatternLengthEdit[]): Project {
  return { ...project, tracks: project.tracks.map((track, i) => {
    const pattern = track.patterns[index], resized = resizePattern(pattern, track.mode, length, edit?.[i]);
    if (resized === pattern) return track;
    return { ...track, patterns: track.patterns.map((p, j) => j === index ? resized : p) };
  }) };
}

export type PatternEdit = (pattern: Pattern) => Pattern;
/** Edits a track's pattern. In Pattern mode a new length goes to all tracks. */
export function withPattern(project: Project, track: number, index: number, edit: PatternEdit): Project {
  const pattern = project.tracks[track].patterns[index], edited = edit(pattern);
  const next = { ...project, tracks: project.tracks.map((t, i) => i === track
    ? { ...t, patterns: t.patterns.map((p, j) => j === index ? edited : p) } : t) };
  return project.patternSettings[index].mode === "pattern" && edited.length !== pattern.length
    ? resizePatternSlot(next, index, edited.length) : next;
}

/** A step's note length in grid positions. An ∞ step holds until the grid
 * point of the next possible note trig (`hold`, from endlessLength). */
export function stepNoteLength(s: Step, span: number, hold: number | undefined) {
  if (!s.endless) return span * s.gate;
  return Math.max(.05 * span, (hold ?? span) - s.micro * span);
}
/** One time a step note sounds: `at` grid positions after the step's grid
 * point (with the note's micro timing), for `duration` grid positions. */
export type StepHit = { at: number; duration: number; velocity: number; endless?: true };
/** The velocity factor of a retrig `time` grid positions into it, `length`
 * the curve's length (see Step.retrigVelocity): −128 fades out to silence
 * over it, −64 to half, 64 fades in from half, 127 from silence. After the
 * curve the end value holds. */
export function retrigCurve(velocity: number, time: number, length: number) {
  const f = length > 0 ? clamp(time / length, 0, 1) : 1;
  return velocity < 0 ? 1 + velocity / 128 * f : 1 - velocity / 127 * (1 - f);
}
/** When note `n` of step `s` sounds, `span` the length the step plays with
 * and `division` its pattern's steps per bar. Without retrig once. With
 * retrig it repeats every rate interval over the step's length, each time
 * for the interval × gate; an ∞ step repeats up to the next note trig and
 * its last retrig holds there (an older ∞ step plays its retrigCount and
 * holds the last). `notes`: how many notes the step plays,
 * which share MAX_RETRIGS. The velocity follows the retrig curve, over its
 * LEN in steps or, with INF, the whole retrig. */
export function stepHits(s: Step, n: StepNote, span: number, division: number, hold: number | undefined, notes = 1): StepHit[] {
  const start = n.micro * span, length = stepNoteLength({ ...s, gate: n.gate, micro: n.micro }, span, hold);
  if (!s.retrig) return [{ at: start, duration: length, velocity: n.velocity, ...(s.endless ? { endless: true } : {}) }];
  const interval = division / s.retrigRate, run = s.endless && Number.isFinite(length) ? length : span;
  const count = clamp(s.endless && s.retrigCount ? s.retrigCount : Math.ceil(run / interval - 1e-9), 1, Math.max(1, Math.floor(MAX_RETRIGS / notes)));
  const curve = s.retrigLength === RETRIG_INF ? run : s.retrigLength;
  return Array.from({ length: count }, (_, k) => ({
    at: start + k * interval,
    duration: s.endless ? (k < count - 1 ? interval : Math.max(.05 * interval, run - k * interval)) : interval * n.gate,
    ...(s.endless && k === count - 1 ? { endless: true } : {}),
    velocity: Math.max(.01, n.velocity * retrigCurve(s.retrigVelocity, k * interval, curve)),
  }));
}

/** Keep the original steps intact, including disabled and covered steps. */
export function stepsToNotes(pattern: Pattern): PianoNote[] {
  return refreshEndlessLengths(stepPianoNotes(pattern).map(({ note }) => note), pattern.length);
}
/** The notes of stepsToNotes(); `monoSilent`: silent on a mono track, see monoSilenced(). */
function stepPianoNotes(pattern: Pattern) {
  const forward = pattern.direction === "forward" ? pattern : { ...pattern, direction: "forward" as const };
  const timeline = patternTimeline(pattern, true);
  const trigs = timeline.filter(({ index }) => {
    const step = pattern.steps[index];
    return index < pattern.length && step.on && !step.trigless && step.probability > 0;
  });
  return timeline.flatMap(({ index, span }) => {
    const s = pattern.steps[index];
    if (!s.on || s.trigless) return [];
    const hold = s.endless && index < pattern.length ? endlessLength(forward, index) : undefined, notes = stepNotes(s);
    const hits = notes.map((n) => stepHits(s, n, span, pattern.division, hold, notes.length));
    const last = s.noteSlide ? notes.reduce<StepHit | undefined>((latest, note, i) => {
      if (monoSilenced(s, note)) return latest;
      const hit = hits[i].at(-1)!;
      return !latest || hit.at >= latest.at ? hit : latest;
    }, undefined) : undefined;
    const next = last && index < pattern.length ? trigs.find((entry) => entry.index > index) ?? trigs[0] : undefined;
    const nextStart = next && next.index + (next.index <= index ? pattern.length : 0)
      + Math.min(...playedStepNotes(pattern.steps[next.index], true).map((note) => note.micro)) * next.span;
    return Array.from({ length: Math.max(...hits.map((h) => h.length)) }, (_, r) => notes.flatMap((n, c) => {
      const hit = hits[c][r];
      return hit ? [{ monoSilent: monoSilenced(s, n), note: {
        id: `step-${index}-${r}-${c}`, group: `step-${index}`,
        start: index + hit.at - n.micro * span,
        duration: hit.endless ? span : hit === last && nextStart !== undefined
          ? Math.max(hit.duration, nextStart - index - hit.at + PIANO_SLIDE_OVERLAP)
          : hit.duration,
        ...(hit.endless ? { endless: true } : {}),
        note: n.note, velocity: hit.velocity,
        ...(s.accent ? { accent: true } : {}),
        probability: s.probability, condition: s.condition,
        micro: n.micro * span, locks: clone(s.locks),
      } as PianoNote }] : [];
    })).flat();
  });
}
const sameMoment = (a: number, b: number) => Math.abs(a - b) < 1e-9;
/** The Piano Roll notes that stay silent on a monophonic track, which plays
 * one note at a time: of notes starting at the same moment (start and
 * Micro, within one grid position) only one sounds. Notes that still match
 * their converted steps play as those steps (Note 1, see monoSilenced());
 * otherwise the highest sounds, as with a chord sent low to high to a
 * mono synth with last-note priority. Chance and conditions can still let
 * a silent note sound when the one above it does not play. */
export function monoSilentNotes(pattern: Pattern): Set<string> {
  const silent = new Set<string>();
  if (matchesSteps(pattern)) {
    const keys = new Set(stepPianoNotes(pattern).filter((n) => n.monoSilent).map((n) => musicalKey(n.note)));
    for (const n of pattern.notes) if (keys.has(musicalKey(n))) silent.add(n.id);
    return silent;
  }
  const sorted = [...pattern.notes].sort((a, b) => Math.floor(a.start) - Math.floor(b.start) || a.start + a.micro - (b.start + b.micro) || b.note - a.note);
  sorted.forEach((n, i) => {
    const previous = sorted[i - 1];
    if (previous && Math.floor(previous.start) === Math.floor(n.start) && sameMoment(previous.start + previous.micro, n.start + n.micro)) silent.add(n.id);
  });
  return silent;
}
/** Per pattern: the notes its converted steps silence on a mono track, or
 * null when it no longer matches its steps (see monoSilentNote). */
const monoStepNotes = new WeakMap<Pattern, Set<string> | null>();
/** Whether Piano Roll note `n` stays silent on a mono track in this pass,
 * as in sequenceFrame(): notes that match their converted steps play as
 * those steps (Note 1, see monoSilentNotes()); otherwise the highest of the
 * notes starting together that play (`plays`: chance and condition), the
 * earlier one in the list among equal notes. */
export function monoSilentNote(pattern: Pattern, n: PianoNote, plays: (other: PianoNote) => boolean) {
  let steps = monoStepNotes.get(pattern);
  if (steps === undefined) monoStepNotes.set(pattern, (steps = matchesSteps(pattern) ? monoSilentNotes(pattern) : null));
  if (steps) return steps.has(n.id);
  const index = pattern.notes.findIndex((o) => o.id === n.id);
  return pattern.notes.some((o, i) => o.id !== n.id && o.start < pattern.length && Math.floor(o.start) === Math.floor(n.start) &&
    sameMoment(o.start + o.micro, n.start + n.micro) && (o.note > n.note || o.note === n.note && index >= 0 && i < index) && plays(o));
}
const rounded = (n: number) => Math.round(n * 1e8) / 1e8;
const lockKey = (locks: Partial<Numbers>) => JSON.stringify(Object.entries(locks).sort());
function musicalKey(n: PianoNote) {
  return JSON.stringify([rounded(n.start), n.endless ? "inf" : rounded(n.duration), n.note, rounded(n.velocity),
    rounded(n.probability), n.condition, rounded(n.micro), lockKey(n.locks), n.group ?? "", !!n.accent]);
}
const equivalence = new WeakMap<Pattern, boolean>();
export function matchesSteps(pattern: Pattern) {
  const cached = equivalence.get(pattern);
  if (cached !== undefined) return cached;
  const a = stepsToNotes(pattern).map(musicalKey).sort(), b = pattern.notes.map(musicalKey).sort();
  const same = a.length === b.length && a.every((n, i) => n === b[i]);
  equivalence.set(pattern, same);
  return same;
}

/** Refuse any conversion that would quantize, drop or change a musical event. */
export function notesToSteps(pattern: Pattern): { steps?: Step[]; reason?: string } {
  if (matchesSteps(pattern)) return { steps: clone(pattern.steps) };
  if (pattern.direction !== "forward") return { reason: "Bearbeitete Piano-Roll-Noten mit dieser Abspielrichtung lassen sich nicht verlustfrei zurückwandeln." };
  const steps = pattern.steps.map((s) => ({ ...clone(s), on: false, span: 1, trigless: false, slide: false, noteSlide: false, accent: false, endless: false }));
  const groups = new Map<number, PianoNote[]>();
  for (const n of pattern.notes) {
    if (Math.abs(n.start - Math.round(n.start)) > 1e-8)
      return { reason: "Mindestens eine Note beginnt zwischen zwei Steps. Eine Rückwandlung würde ihren Zeitpunkt verändern." };
    if ((!n.endless && (n.duration < 0.05 || n.duration > 4)) || Math.abs(n.micro) > MICRO_LIMIT)
      return { reason: "Notenlänge oder Microtiming überschreiten den darstellbaren Step-Bereich." };
    const bucket = groups.get(n.start) ?? [];
    bucket.push(n); groups.set(n.start, bucket);
  }
  for (const [index, notes] of groups) {
    notes.sort((a, b) => a.note - b.note);
    const root = notes[0];
    if (notes.some((n) => n.probability !== root.probability || n.condition !== root.condition || lockKey(n.locks) !== lockKey(root.locks)))
      return { reason: "Gleichzeitige Noten besitzen unterschiedliche Chance, Bedingung oder Parameter-Locks." };
    if (notes.length > MAX_STEP_NOTES)
      return { reason: `Mehr als ${MAX_STEP_NOTES} gleichzeitige Noten passen nicht auf einen Step.` };
    if (new Set(notes.map((n) => n.note)).size !== notes.length)
      return { reason: "Gleichzeitige Noten derselben Tonhöhe lassen sich nicht auf einem Step zusammenfassen." };
    if (notes.length > 1 && root.probability < 1 && notes.some((n) => !n.group || n.group !== root.group))
      return { reason: "Unabhängige Noten-Wahrscheinlichkeiten würden zu einer gemeinsamen Akkord-Wahrscheinlichkeit zusammengefasst." };
    if (root.group && pattern.notes.some((n) => n.group === root.group && n.start !== index) && root.probability < 1)
      return { reason: "Verknüpfte Zufalls-Trigger lassen sich nicht in unabhängige Steps aufteilen." };
    // Note 1 is the lowest note; the others keep their own values.
    if (notes.some((n) => !!n.accent !== !!root.accent))
      return { reason: "Ein Step kann nur den ganzen Akkord betonen." };
    if (notes.some((n) => n.endless !== root.endless))
      return { reason: "Ein Step kann nur den ganzen Akkord auf ∞ halten." };
    const chord = notes.slice(1).map((n) => ({ offset: n.note - root.note,
      ...(n.velocity !== root.velocity ? { velocity: n.velocity } : {}),
      ...(!n.endless && n.duration !== root.duration ? { gate: n.duration } : {}),
      ...(n.micro !== root.micro ? { micro: n.micro } : {}) }));
    steps[index] = { ...makeStep(), on: true, note: root.note, chord, gate: root.endless ? 1 : root.duration, endless: !!root.endless,
      velocity: root.velocity, accent: !!root.accent, probability: root.probability, condition: root.condition,
      micro: root.micro, locks: clone(root.locks) };
  }
  return { steps };
}

export type SequenceNote = {
  nominalOffset: number;
  startOffset?: number;
  endless?: true;
  note: number; velocity: number; offset: number; duration: number;
  locks: Partial<Numbers>;
  noteSlide?: "step" | "piano";
  accent?: boolean;
};
/** `locks`: the locks of a lock trig (trigless step) that passed its
 * condition, applied at the grid point; `slide`: they glide over the step. */
export type SequenceFrame = { index: number; cycle: number; advance: number; offset: number; notes: SequenceNote[]; trigger: boolean; locks?: Partial<Numbers>; slide?: boolean; possibleEndlessCut?: true };
export type ChanceState = Map<string, { cycle: number; trigger: boolean }>;
/** Counted condition outcomes per track (see conditionEvaluated), shared by
 * all tracks of one playback so PRE reads its own track and NEI the track
 * before. `tick`: the playback's tick of the trig. The live sequencer
 * evaluates all tracks tick by tick; the WAV export one track after the
 * other, so NEI reads the neighbour's outcome as of the trig's tick. */
export class ConditionState {
  private history = new Map<number, { tick: number; result: boolean }[]>();
  /** Tracks whose ticks went back at some point (a jump of the live clock). */
  private unordered = new Set<number>();
  constructor(private keep = Infinity) {}
  record(track: number, tick: number, result: boolean) {
    const list = this.history.get(track) ?? [];
    if (list.length && tick < list[list.length - 1].tick) this.unordered.add(track);
    list.push({ tick, result });
    if (list.length > this.keep) list.splice(0, list.length - this.keep);
    this.history.set(track, list);
  }
  /** The last outcome of `track` at or before `tick`; false before any. */
  latest(track: number, tick = Infinity) {
    const list = this.history.get(track);
    if (!list?.length) return false;
    // The newest entry answers the live sequencer and PRE.
    if (list[list.length - 1].tick <= tick) return list[list.length - 1].result;
    if (this.unordered.has(track)) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].tick <= tick) return list[i].result;
      return false;
    }
    // Ticks in order (as the export, which asks the neighbour's complete
    // history for every trig): a binary search, not a walk from its end.
    let low = 0, high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle].tick <= tick) low = middle + 1;
      else high = middle;
    }
    return low > 0 && list[low - 1].result;
  }
}
/** Evaluates one trig's chance and condition and counts its outcome. */
function evaluateTrig(track: number, step: Step, cycle: number, fill: boolean, conditions?: { state: ConditionState; tick: number }) {
  const context = conditions && { previous: conditions.state.latest(track, conditions.tick), neighbor: conditions.state.latest(track - 1, conditions.tick) };
  const result = shouldTrigger(step, cycle, fill, Math.random, context);
  if (conditions && step.on && conditionEvaluated(step.condition, step.probability)) conditions.state.record(track, conditions.tick, result);
  return result;
}
/** Notes pulled ahead of their grid point have already written their locks to
 * the track (effects, pan, track LFOs), each in turn. The grid point keeps the
 * bus as the last of them left it instead of writing the base patch back; the
 * next grid point returns to it. Only notes that trigger are passed in. Notes
 * at the same time play in nominal order, then in list order. */
export function earlyLocks(notes: readonly { offset: number; nominalOffset: number; locks: Partial<Numbers> }[]): Partial<Numbers> | undefined {
  let last: { offset: number; nominalOffset: number; locks: Partial<Numbers> } | undefined;
  for (const n of notes)
    if (n.offset < 0 && (!last || n.offset > last.offset || n.offset === last.offset && n.nominalOffset >= last.nominalOffset)) last = n;
  return last && Object.keys(last.locks).length ? last.locks : undefined;
}
/** Offsets and durations use the track's grid unit. Swing starts from the
 * master phase, while trig conditions count from the pattern start. */
export function sequenceFrame(track: Track, raw: Pattern, position: number, swing: Swing, fill: boolean, chance: ChanceState,
  conditions?: { state: ConditionState; tick: number }, phasePosition = position): SequenceFrame {
  // A step track plays its Euclidean sequence while that is on.
  const pattern = track.mode === "step" ? playedPattern(raw) : raw;
  if (track.mode === "step" || matchesSteps(pattern)) {
    const { index, span, advance, cycle, trigger: entersStep } = playbackStep(pattern, position);
    // At a master restart even a ping-pong step spanning the turnaround re-enters.
    const trigger = entersStep || phasePosition === 0;
    const s = pattern.steps[index], offset = swingOffset(phasePosition + s.micro * span, pattern.division, swing) + s.micro * span;
    const notes: SequenceNote[] = [];
    if (trigger && s.trigless) {
      const locks = Object.keys(s.locks).length && evaluateTrig(track.id, s, cycle, fill, conditions) ? s.locks : undefined;
      return { index, cycle, advance, offset, notes, trigger, locks, slide: !!locks && s.slide };
    }
    if (trigger && evaluateTrig(track.id, s, cycle, fill, conditions)) {
      const hold = s.endless ? endlessLength(pattern, position, fill) : undefined, played = playedStepNotes(s, track.patch.voiceMode === "mono");
      const hits = played.map((n) => stepHits(s, n, span, pattern.division, hold, played.length));
      // Retrig by retrig, the notes of each in step order (as before).
      for (let r = 0; r < Math.max(0, ...hits.map((h) => h.length)); r++) played.forEach((n, c) => {
        const hit = hits[c][r];
        if (hit) notes.push({ note: n.note, velocity: hit.velocity, nominalOffset: hit.at,
          offset: swingOffset(phasePosition + hit.at, pattern.division, swing) + hit.at,
          duration: hit.duration, endless: hit.endless,
          ...(track.mode === "piano" ? { startOffset: hit.at - n.micro * span } : {}), locks: s.locks, accent: s.accent });
      });
      if (s.noteSlide && notes.length) {
        // Swing is monotonic. Nominal time breaks ties at maximum swing.
        const last = notes.reduce((a, b) => b.nominalOffset >= a.nominalOffset ? b : a);
        last.noteSlide = track.mode;
      }
    } else if (trigger && track.mode === "step" && pattern.direction !== "random" && possibleNoteTrig(s, cycle, fill) &&
      pattern.steps.some((step) => step.on && !step.trigless && step.endless)) {
      // Step INF has always counted possible Chance and PRE/NEI trigs.
      // A sounding trig ends the gate itself, at its scheduled sample.
      return { index, cycle, advance, offset, notes, trigger, possibleEndlessCut: true };
    }
    return { index, cycle, advance, offset, notes, trigger };
  }
  const cycleLength = patternCycleLength(pattern);
  const cycle = Math.floor(position / cycleLength);
  const index = stepIndex(position, pattern.length, pattern.direction);
  const offset = swingOffset(phasePosition, pattern.division, swing);
  const notes: SequenceNote[] = [];
  for (const n of pattern.notes) {
    if (n.start < index || n.start >= index + 1 || n.start >= pattern.length) continue;
    const key = n.group ?? n.id, previous = n.group ? chance.get(key) : undefined;
    let trigger = previous?.cycle === cycle ? previous.trigger : undefined;
    if (trigger === undefined) {
      trigger = evaluateTrig(track.id, { ...makeStep(), on: true, probability: n.probability, condition: n.condition }, cycle, fill, conditions);
      if (n.group) chance.set(key, { cycle, trigger });
    }
    if (trigger) notes.push({ note: n.note, velocity: n.velocity, accent: n.accent, endless: n.endless, startOffset: n.start - index,
      nominalOffset:n.start-index+n.micro,offset: swingOffset(phasePosition + n.start - index + n.micro, pattern.division, swing) + n.start - index + n.micro, duration: n.duration, locks: n.locks });
  }
  // A mono track plays the highest of notes starting together, see monoSilentNotes().
  const played = track.patch.voiceMode === "mono" ? notes.filter((n) => !notes.some((o) => o !== n && sameMoment(o.nominalOffset, n.nominalOffset) && (o.note > n.note || o.note === n.note && notes.indexOf(o) < notes.indexOf(n)))) : notes;
  return { index, cycle, advance: 1, offset, notes: played, trigger: true };
}

export function nextCyclePosition(pattern: Pattern, position: number): number {
  const length = patternCycleLength(pattern);
  return Math.ceil(position / length) * length;
}

/** Ticks (1/32 notes) of the longest track loop in a pattern, including
 * empty and muted tracks. */
export function patternTicks(project: Project, index: number) {
  return Math.max(1, ...project.tracks.map((track) => {
    const p = track.patterns[index];
    return patternCycleLength(p) * 32 / p.division;
  }));
}
export function patternTiming(project: Project, index: number): { masterTicks: number; changeTicks: number } {
  const { mode, masterLength, changeLength } = project.patternSettings[index];
  if (mode === "pattern") {
    const longest = patternTicks(project, index);
    return { masterTicks: longest, changeTicks: longest };
  }
  const masterTicks = masterLength === "inf" ? Infinity : 2 * masterLength;
  const changeTicks = changeLength === "off" ? Infinity
    : changeLength === "longest" ? patternTicks(project, index) : 2 * changeLength;
  return { masterTicks, changeTicks: Math.min(masterTicks, changeTicks) };
}
/** The pattern chain, if it is switched on and holds a pattern. */
export const activeChain = (project: Project) => project.chainEnabled && project.chain.length ? project.chain : undefined;
/** The patterns an export plays from tick 0: the active pattern or the
 * chain from its first entry. With `ticks` 0, play one finite chain pass. */
export function playbackSegments(project: Project, ticks: number, chain: boolean) {
  const entries = chain ? activeChain(project) : undefined;
  if (!entries) {
    if (ticks === 0) throw new Error("Kette 1× braucht eine aktive Pattern-Kette.");
    return [{ pattern: project.activePattern, start: 0, end: Math.max(1, ticks) }];
  }
  const passes = entries.map((pattern) => ({ pattern, changeTicks: patternTiming(project, pattern).changeTicks }));
  let total = ticks;
  if (ticks <= 0) {
    const blocking = passes.find(({ changeTicks }) => !Number.isFinite(changeTicks));
    if (blocking) throw new Error(`Kette 1× ist nicht möglich: Pattern ${patternLabel(blocking.pattern)} hat keine Wechselgrenze. Wähle eine feste Taktzahl.`);
    total = passes.reduce((sum, { changeTicks }) => sum + changeTicks, 0);
  }
  const segments: { pattern: number; start: number; end: number }[] = [];
  for (let at = 0, i = 0; at < total; i++) {
    const { pattern, changeTicks } = passes[i % passes.length], end = Math.min(total, at + changeTicks);
    segments.push({ pattern, start: at, end });
    at = end;
  }
  return segments;
}

export type MigrationReport = { dropped: number; timing: number; lengths: number; expression: number };
export function migrateToSteps(pattern: Pattern, swing: Swing = {amount:0,resolution:16}): { steps: Step[]; report: MigrationReport } {
  const exact = notesToSteps(pattern), report: MigrationReport = { dropped: 0, timing: 0, lengths: 0, expression: 0 };
  if (exact.steps) return { steps: exact.steps, report };
  const steps = pattern.steps.map((s) => ({ ...clone(s), on: false, span: 1, trigless: false, slide: false, noteSlide: false, accent: false, endless: false }));
  const buckets = new Map<number, PianoNote[]>();
  for (const n of pattern.notes) {
    const slot = clamp(Math.round(n.start + n.micro), 0, MAX_STEPS - 1);
    const group = buckets.get(slot) ?? []; group.push(n); buckets.set(slot, group);
  }
  const occupied = [...buckets.keys()].sort((a, b) => a - b);
  const heardStart = (n: PianoNote) => n.start + n.micro + swingOffset(n.start + n.micro, pattern.division, swing);
  for (const [slot, notes] of buckets) {
    // One note per pitch (the strongest, duplicated unisons stay one note),
    // at most MAX_STEP_NOTES (the strongest). Note 1 is the lowest; every
    // note keeps its own velocity, length and timing as far as a step can.
    const byPitch = new Map<number, PianoNote>();
    for (const n of notes) { const kept = byPitch.get(n.note); if (!kept || n.velocity > kept.velocity) byPitch.set(n.note, n); }
    const chosen = [...byPitch.values()].sort((a, b) => b.velocity - a.velocity).slice(0, MAX_STEP_NOTES).sort((a, b) => a.note - b.note);
    const root = chosen[0], lead = [...chosen].sort((a, b) => b.velocity - a.velocity)[0];
    const next = occupied.find((value) => value > slot) ?? MAX_STEPS;
    const boundary = slot < pattern.length ? pattern.length : MAX_STEPS;
    const available = Math.min(next - slot, boundary - slot);
    const placed = (n: PianoNote, span: number) => {
      const micro = clamp((n.start + n.micro - slot) / span, -MICRO_LIMIT / span, MICRO_LIMIT / span);
      return { micro, gate: n.endless ? 1 : clamp(n.duration / span, .05, 4), offset: swingOffset(slot + micro * span, pattern.division, swing) };
    };
    const options = STEP_SPANS.filter((span) => Math.ceil(span) <= available).map((span) => {
      const { micro, gate, offset } = placed(lead, span);
      const error = Math.abs(slot + offset + micro * span - heardStart(lead)) * 4 + (lead.endless ? 0 : Math.abs(gate * span - lead.duration));
      return { span, error };
    }).sort((a, b) => a.error - b.error || Math.abs(a.span - 1) - Math.abs(b.span - 1));
    const { span } = options[0], base = placed(root, span);
    report.dropped += notes.length - chosen.length;
    for (const n of chosen) {
      const { micro, gate, offset } = placed(n, span);
      if (Math.abs(slot + offset + micro * span - heardStart(n)) > 1e-8) report.timing++;
      if (n.endless !== lead.endless || !n.endless && !lead.endless && Math.abs(gate * span - n.duration) > 1e-8) report.lengths++;
      if (!!n.accent !== !!lead.accent || n.probability !== lead.probability || n.condition !== lead.condition || lockKey(n.locks) !== lockKey(lead.locks) || (lead.probability < 1 && (chosen.length > 1 || pattern.notes.some((m) => m.id !== n.id && m.group && m.group === n.group)))) report.expression++;
    }
    const chord = chosen.slice(1).map((n) => {
      const { micro, gate } = placed(n, span);
      return { offset: n.note - root.note, ...(n.velocity !== root.velocity ? { velocity: n.velocity } : {}),
        ...(gate !== base.gate ? { gate } : {}), ...(micro !== base.micro ? { micro } : {}) };
    });
    steps[slot] = { ...makeStep(), on: true, note: root.note, chord, span, gate: base.gate, endless: !!lead.endless, micro: base.micro,
      velocity: root.velocity, accent: !!lead.accent, probability: lead.probability, condition: lead.condition, locks: clone(lead.locks) };
  }
  // Reverse/ping-pong traversal of a newly flattened grid can differ at span boundaries.
  if (pattern.direction !== "forward") report.timing += pattern.notes.length;
  return { steps, report };
}
