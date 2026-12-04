import { MAX_STEPS, CHORDS, STEP_SPANS, clamp, clone, conditionEvaluated, makeStep, patternTimeline, playbackStep, shouldTrigger, stepIndex } from "./model";
import type { Numbers, Pattern, PianoNote, Project, Step, Track } from "./model";
import { swingOffset } from "./swing";
import type { Swing } from "./swing";

export const newNoteId = () => typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) => v.toString(16)).join("-");
export const makeNote = (start = 0, note = 60, duration = 1): PianoNote => ({
  id: newNoteId(), start, note, duration, velocity: 0.8,
  probability: 1, condition: "always", micro: 0, locks: {},
});

/** Keep the original steps intact, including disabled and covered steps. */
export function stepsToNotes(pattern: Pattern): PianoNote[] {
  return patternTimeline(pattern, true).flatMap(({ index, span }) => {
    const s = pattern.steps[index];
    if (!s.on || s.trigless) return [];
    return Array.from({ length: s.retrig }, (_, r) => CHORDS[s.chord].map((offset, c): PianoNote => ({
      id: `step-${index}-${r}-${c}`, group: `step-${index}`,
      start: index + r * span / s.retrig,
      duration: span * s.gate / s.retrig,
      note: clamp(s.note + offset, 0, 127), velocity: s.velocity,
      probability: s.probability, condition: s.condition,
      micro: s.micro * span, locks: clone(s.locks),
    }))).flat();
  });
}
const rounded = (n: number) => Math.round(n * 1e8) / 1e8;
const lockKey = (locks: Partial<Numbers>) => JSON.stringify(Object.entries(locks).sort());
function musicalKey(n: PianoNote) {
  return JSON.stringify([rounded(n.start), rounded(n.duration), n.note, rounded(n.velocity),
    rounded(n.probability), n.condition, rounded(n.micro), lockKey(n.locks), n.group ?? ""]);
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
  const steps = pattern.steps.map((s) => ({ ...clone(s), on: false, span: 1, trigless: false, slide: false }));
  const groups = new Map<number, PianoNote[]>();
  for (const n of pattern.notes) {
    if (Math.abs(n.start - Math.round(n.start)) > 1e-8)
      return { reason: "Mindestens eine Note beginnt zwischen zwei Steps. Eine Rückwandlung würde ihren Zeitpunkt verändern." };
    if (n.duration < 0.05 || n.duration > 4 || Math.abs(n.micro) > 0.45)
      return { reason: "Notenlänge oder Microtiming überschreiten den darstellbaren Step-Bereich." };
    const bucket = groups.get(n.start) ?? [];
    bucket.push(n); groups.set(n.start, bucket);
  }
  for (const [index, notes] of groups) {
    notes.sort((a, b) => a.note - b.note);
    const root = notes[0];
    if (notes.some((n) => n.duration !== root.duration || n.velocity !== root.velocity ||
      n.probability !== root.probability || n.condition !== root.condition ||
      n.micro !== root.micro || lockKey(n.locks) !== lockKey(root.locks)))
      return { reason: "Gleichzeitige Noten besitzen unterschiedliche Längen, Velocity oder Trigger-Einstellungen." };
    if (notes.length > 1 && root.probability < 1 && notes.some((n) => !n.group || n.group !== root.group))
      return { reason: "Unabhängige Noten-Wahrscheinlichkeiten würden zu einer gemeinsamen Akkord-Wahrscheinlichkeit zusammengefasst." };
    if (root.group && pattern.notes.some((n) => n.group === root.group && n.start !== index) && root.probability < 1)
      return { reason: "Verknüpfte Zufalls-Trigger lassen sich nicht in unabhängige Steps aufteilen." };
    const chord = (Object.keys(CHORDS) as Step["chord"][]).find((key) =>
      CHORDS[key].length === notes.length && CHORDS[key].every((off, i) => notes[i].note === root.note + off));
    if (!chord) return { reason: "Dieser Akkord ist als Single, Major, Minor, Fifth oder Seventh nicht darstellbar." };
    steps[index] = { ...makeStep(), on: true, note: root.note, chord, gate: root.duration,
      velocity: root.velocity, probability: root.probability, condition: root.condition,
      micro: root.micro, locks: clone(root.locks) };
  }
  return { steps };
}

export type SequenceNote = {
  nominalOffset: number;
  note: number; velocity: number; offset: number; duration: number;
  locks: Partial<Numbers>;
};
/** `locks`: the locks of a lock trig (trigless step) that passed its
 * condition, applied at the grid point; `slide`: they glide over the step. */
export type SequenceFrame = { index: number; cycle: number; advance: number; offset: number; notes: SequenceNote[]; trigger: boolean; locks?: Partial<Numbers>; slide?: boolean };
export type ChanceState = Map<string, { cycle: number; trigger: boolean }>;
/** Counted condition outcomes per track (see conditionEvaluated), shared by
 * all tracks of one playback so PRE reads its own track and NEI the track
 * before. `tick`: the playback's tick of the trig. The live sequencer
 * evaluates all tracks tick by tick; the WAV export one track after the
 * other, so NEI reads the neighbour's outcome as of the trig's tick. */
export class ConditionState {
  private history = new Map<number, { tick: number; result: boolean }[]>();
  constructor(private keep = Infinity) {}
  record(track: number, tick: number, result: boolean) {
    const list = this.history.get(track) ?? [];
    list.push({ tick, result });
    if (list.length > this.keep) list.splice(0, list.length - this.keep);
    this.history.set(track, list);
  }
  /** The last outcome of `track` at or before `tick`; false before any. */
  latest(track: number, tick = Infinity) {
    const list = this.history.get(track);
    if (!list) return false;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].tick <= tick) return list[i].result;
    return false;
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
/** Offsets and durations use the track's grid unit; both playback paths use this. */
export function sequenceFrame(track: Track, pattern: Pattern, position: number, swing: Swing, fill: boolean, chance: ChanceState,
  conditions?: { state: ConditionState; tick: number }): SequenceFrame {
  if (track.mode === "step" || matchesSteps(pattern)) {
    const { index, span, advance, cycle, trigger } = playbackStep(pattern, position);
    const s = pattern.steps[index], offset = swingOffset(position + s.micro * span, pattern.division, swing) + s.micro * span;
    const notes: SequenceNote[] = [];
    if (trigger && s.trigless) {
      const locks = Object.keys(s.locks).length && evaluateTrig(track.id, s, cycle, fill, conditions) ? s.locks : undefined;
      return { index, cycle, advance, offset, notes, trigger, locks, slide: !!locks && s.slide };
    }
    if (trigger && evaluateTrig(track.id, s, cycle, fill, conditions))
      for (let r = 0; r < s.retrig; r++) for (const off of CHORDS[s.chord])
        notes.push({ note: clamp(s.note + off, 0, 127), velocity: s.velocity,
          nominalOffset:s.micro*span+r*span/s.retrig,offset: swingOffset(position + s.micro * span + r * span / s.retrig, pattern.division, swing) + s.micro * span + r * span / s.retrig, duration: span * s.gate / s.retrig, locks: s.locks });
    return { index, cycle, advance, offset, notes, trigger };
  }
  const cycleLength = pattern.direction === "pingpong" ? Math.max(1, pattern.length * 2 - 2) : pattern.length;
  const cycle = Math.floor(position / cycleLength);
  const index = stepIndex(position, pattern.length, pattern.direction);
  const offset = swingOffset(position, pattern.division, swing);
  const notes: SequenceNote[] = [];
  for (const n of pattern.notes) {
    if (n.start < index || n.start >= index + 1 || n.start >= pattern.length) continue;
    const key = n.group ?? n.id, previous = n.group ? chance.get(key) : undefined;
    let trigger = previous?.cycle === cycle ? previous.trigger : undefined;
    if (trigger === undefined) {
      trigger = evaluateTrig(track.id, { ...makeStep(), on: true, probability: n.probability, condition: n.condition }, cycle, fill, conditions);
      if (n.group) chance.set(key, { cycle, trigger });
    }
    if (trigger) notes.push({ note: n.note, velocity: n.velocity,
      nominalOffset:n.start-index+n.micro,offset: swingOffset(position + n.start - index + n.micro, pattern.division, swing) + n.start - index + n.micro, duration: n.duration, locks: n.locks });
  }
  return { index, cycle, advance: 1, offset, notes, trigger: true };
}

/** Ticks (1/32 notes) of one pass of a pattern: the longest loop among its
 * tracks, empty and muted ones included. Shorter loops repeat within it. */
export function patternTicks(project: Project, index: number) {
  return Math.max(1, ...project.tracks.map((track) => {
    const p = track.patterns[index];
    return (p.direction === "pingpong" ? Math.max(1, p.length * 2 - 2) : p.length) * 32 / p.division;
  }));
}
/** The pattern chain, if it is switched on and holds a pattern. */
export const activeChain = (project: Project) => project.chainEnabled && project.chain.length ? project.chain : undefined;
/** The patterns an export plays from tick 0: the active pattern, or the
 * chain from its first entry, for `ticks` or, with `ticks` 0, one pass. */
export function playbackSegments(project: Project, ticks: number, chain: boolean) {
  const entries = chain ? activeChain(project) : undefined;
  if (!entries) return [{ pattern: project.activePattern, start: 0, end: Math.max(1, ticks) }];
  const total = ticks > 0 ? ticks : entries.reduce((sum, pattern) => sum + patternTicks(project, pattern), 0);
  const segments: { pattern: number; start: number; end: number }[] = [];
  for (let at = 0, i = 0; at < total; i++) {
    const pattern = entries[i % entries.length], end = Math.min(total, at + patternTicks(project, pattern));
    segments.push({ pattern, start: at, end });
    at = end;
  }
  return segments;
}

export type MigrationReport = { dropped: number; timing: number; lengths: number; expression: number };
export function migrateToSteps(pattern: Pattern, swing: Swing = {amount:0,resolution:16}): { steps: Step[]; report: MigrationReport } {
  const exact = notesToSteps(pattern), report: MigrationReport = { dropped: 0, timing: 0, lengths: 0, expression: 0 };
  if (exact.steps) return { steps: exact.steps, report };
  const steps = pattern.steps.map((s) => ({ ...clone(s), on: false, span: 1, trigless: false, slide: false }));
  const buckets = new Map<number, PianoNote[]>();
  for (const n of pattern.notes) {
    const slot = clamp(Math.round(n.start + n.micro), 0, MAX_STEPS - 1);
    const group = buckets.get(slot) ?? []; group.push(n); buckets.set(slot, group);
  }
  const occupied = [...buckets.keys()].sort((a, b) => a - b);
  const heardStart = (n: PianoNote) => n.start + n.micro + swingOffset(n.start + n.micro, pattern.division, swing);
  for (const [slot, notes] of buckets) {
    // Choose a supported subset, never invent missing chord tones. Prefer more
    // retained notes, then stronger notes. Duplicated unisons remain one trigger.
    let chosen: PianoNote[] = [], root = notes[0].note, chord: Step["chord"] = "single", score = -1;
    for (const candidate of notes) for (const key of Object.keys(CHORDS) as Step["chord"][]) {
      const selected = CHORDS[key].map((off) => notes.filter((n) => n.note === candidate.note + off).sort((a, b) => b.velocity - a.velocity)[0]);
      if (selected.some((n) => !n)) continue;
      const value = selected.length * 100 + selected.reduce((sum, n) => sum + n.velocity, 0);
      if (value > score) { score = value; chosen = selected; root = candidate.note; chord = key; }
    }
    const lead = [...chosen].sort((a, b) => b.velocity - a.velocity)[0];
    const next = occupied.find((value) => value > slot) ?? MAX_STEPS;
    const boundary = slot < pattern.length ? pattern.length : MAX_STEPS;
    const available = Math.min(next - slot, boundary - slot);
    const options = STEP_SPANS.filter((span) => Math.ceil(span) <= available).map((span) => {
      const micro = clamp((lead.start + lead.micro - slot) / span, -.45, .45);
      const offset = swingOffset(slot + micro * span, pattern.division, swing);
      const gate = clamp(lead.duration / span, .05, 4);
      const error = Math.abs(slot + offset + micro * span - heardStart(lead)) * 4 + Math.abs(gate * span - lead.duration);
      return { span, gate, micro, offset, error };
    }).sort((a, b) => a.error - b.error || Math.abs(a.span - 1) - Math.abs(b.span - 1));
    const { span, gate, micro, offset } = options[0];
    report.dropped += notes.length - chosen.length;
    for (const n of chosen) {
      if (Math.abs(slot + offset + micro * span - heardStart(n)) > 1e-8) report.timing++;
      if (Math.abs(gate * span - n.duration) > 1e-8) report.lengths++;
      if (n.velocity !== lead.velocity || n.probability !== lead.probability || n.condition !== lead.condition || lockKey(n.locks) !== lockKey(lead.locks) || (lead.probability < 1 && (chosen.length > 1 || pattern.notes.some((m) => m.id !== n.id && m.group && m.group === n.group)))) report.expression++;
    }
    steps[slot] = { ...makeStep(), on: true, note: root, chord, span, gate, micro,
      velocity: lead.velocity, probability: lead.probability, condition: lead.condition, locks: clone(lead.locks) };
  }
  // Reverse/ping-pong traversal of a newly flattened grid can differ at span boundaries.
  if (pattern.direction !== "forward") report.timing += pattern.notes.length;
  return { steps, report };
}
