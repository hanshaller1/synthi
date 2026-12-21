import { SynthEngine, playedPatch } from "./audio";
import { audioBufferLead, audioLookahead, midiOutputTime } from "./audio-timing";
import { controlFrame } from "./lfo-phase";
import { clamp, conditionEvaluated, layeredTracks, makeStep, pianoRange, shouldTrigger } from "./model";
import { ConditionState, monoSilentNote } from "./sequence";
import type { Numbers, Pattern, PianoNote, Project } from "./model";
import { effectiveSwing, swingOffset, triggerEventOrder } from "./swing";
import type { Swing } from "./swing";

export type TrackPlaybackState = { track: number; state: "stopped" | "playing" | "paused" };
type Segment = {
  at: number; from: number; end: number; unit: number; cycle: number; absolute: number;
  emitted: Set<string>;
  /** One-shot preview reaches its Stop at the range end. */
  pass?: { end: number };
  /** Per note group (or single note) of this pass: whether it plays. Chance
   * and condition are decided together, once for the whole group, as in the
   * main transport (sequenceFrame). */
  decisions: Map<string, boolean>;
  /** Per grid cell: the locks the last note pulled ahead of it and played left on the bus. */
  early: Map<number, Partial<Numbers>>;
};
/** `cell`: the grid cell of a step event, or of a note that starts before its grid point. */
type Event = { at: number; nominalAt?:number; gate: number; note?: PianoNote; cell?: number; segment: Segment; key: string };

/** Independent forward timeline playback. Project mute/solo values stay untouched. */
export class TrackPlayback {
  track = -1;
  state: TrackPlaybackState["state"] = "stopped";
  fill = false;
  private timer: number | undefined;
  private planning = false;
  private segments: Segment[] = [];
  private pending: Event[] = [];
  private paused = { step: 0, absolute: 0, cycle: 0 };
  /** PRE reads this track's last counted condition outcome; NEI has no
   * neighbour here, the other tracks do not play. */
  private conditions = new ConditionState(64);
  private patternIndex = -1;
  private snapshot: Pattern | null = null;
  private tempo = 0;
  private swing: Swing = { amount: 0, resolution: 16 };
  private swingChanges: { from: number; swing: Swing }[] = [];
  onState: (state: TrackPlaybackState) => void = () => {};
  onPosition: (track: number, step: number) => void = () => {};
  onSilence: () => void = () => {};
  onNote: (track: number, note: number, velocity: number, at: number, gate: number) => void | ((at: number) => void) = () => {};

  constructor(private engine: SynthEngine, private getProject: () => Project) {}

  /** Stops the previewed track and the tracks it layers. */
  private silence() {
    for (const id of layeredTracks(this.getProject().tracks, this.track)) this.engine.panic(id);
  }

  private currentSegment(now = this.engine.context.currentTime) {
    return [...this.segments].reverse().find((s) => s.at <= now) ?? this.segments[0];
  }
  position(track: number, now = this.engine.context.currentTime) {
    if (track !== this.track || this.state === "stopped") return null;
    if (this.state === "paused") return { ...this.paused, pattern: this.patternIndex };
    const s = this.currentSegment(now);
    if (!s) return null;
    const progress = clamp((now - s.at) / s.unit, 0, s.end - s.from);
    return { step: s.from + progress, absolute: s.absolute + progress, pattern: this.patternIndex };
  }
  start(track: number) {
    const p = this.getProject();
    if (!p.tracks[track] || p.tracks[track].mode !== "piano") return;
    if (this.state === "playing" && this.track === track && this.patternIndex === p.activePattern) return;
    const resume = this.state === "paused" && this.track === track && this.patternIndex === p.activePattern;
    if (!resume) {
      this.stop(false);
      this.paused = { step: pianoRange(p.tracks[track].patterns[p.activePattern]).start, absolute: 0, cycle: 0 };
      this.conditions = new ConditionState(64);
    }
    this.track = track;
    this.patternIndex = p.activePattern;
    this.state = "playing";
    this.engine.previewTrack = track;
    this.engine.update(p);
    this.rebase(this.paused.step, this.paused.absolute, this.paused.cycle);
    if (!resume) {
      const context = this.engine.context;
      this.engine.resetLfoClocks(audioBufferLead(context) ? this.segments[0].at : context.currentTime + .04, track);
    }
    this.timer = window.setInterval(() => this.plan(), 20);
    this.onState({ track, state: this.state });
    this.schedule();
  }
  /** As Transport.plan(). */
  plan() {
    if (this.timer === undefined || this.planning) return;
    this.planning = true;
    try { this.schedule(); } finally { this.planning = false; }
  }
  private segment(from: number, at: number, cycle: number, absolute: number) {
    const p = this.getProject(), pattern = p.tracks[this.track].patterns[this.patternIndex];
    const range = pianoRange(pattern), unit = 240 / p.tempo / pattern.division, rate = this.engine.context.sampleRate;
    const pass = range.loop ? undefined : { end: controlFrame(at + (range.end - from) * unit, rate) / rate };
    const s: Segment = { at, from, end: range.end, unit, cycle, absolute, pass, emitted: new Set(), decisions: new Map(), early: new Map() };
    this.segments.push(s);
    this.events(s, pattern);
    return s;
  }
  private events(s: Segment, pattern: Pattern, skipBefore = -Infinity) {
    // Return shared bus locks to the patch at grid boundaries, as in the main
    // transport. A grid point keeps the locks of the notes pulled ahead of it
    // that actually played (see schedule), the last one winning.
    for (const n of pattern.notes) {
      const key = `note:${n.id}`;
      if (n.start >= s.end || n.start >= pattern.length) continue;
      const absolute = s.absolute + n.start - s.from + n.micro;
      const start = n.start + n.micro + swingOffset(absolute, pattern.division, this.swingAt(absolute));
      const end = Math.min(s.end, start + n.duration), clipped = Math.max(s.from, start);
      if (end <= clipped) continue;
      const at = s.at + (clipped - s.from) * s.unit;
      const step = Math.floor(n.start), grid = s.at + (step - s.from) * s.unit;
      if (s.emitted.has(key)) continue;
      // A newly recorded note is already sounding live; do not echo it on this pass.
      if (at <= skipBefore) { s.emitted.add(key); continue; }
      this.pending.push({ key, segment: s, at, nominalAt:s.at+(n.start+n.micro-s.from)*s.unit, gate: (end - clipped) * s.unit, note: n, cell: at < grid ? step : undefined });
    }
    for (let step = Math.ceil(s.from); step < s.end; step++) {
      const key = `step:${step}`;
      if (!s.emitted.has(key)) this.pending.push({ key, segment: s, at: s.at + (step - s.from) * s.unit, gate: 0, cell: step });
    }
  }
  /** Whether note `n` plays in this pass. A failed chance counts for PRE
   * like a failed condition, and a chord plays or stays silent as a whole:
   * decided once per note group, at the first of its notes asked. */
  private passes(segment: Segment, n: PianoNote, at: number) {
    const group = n.group ?? n.id;
    let passed = segment.decisions.get(group);
    if (passed === undefined) {
      passed = shouldTrigger({ ...makeStep(), on: true, probability: n.probability, condition: n.condition }, segment.cycle, this.fill, Math.random,
        { previous: this.conditions.latest(this.track), neighbor: false });
      if (conditionEvaluated(n.condition, n.probability)) this.conditions.record(this.track, at, passed);
      segment.decisions.set(group, passed);
    }
    return passed;
  }
  private sortEvents() {
    this.pending.sort((a,b)=>triggerEventOrder(a,b,this.engine.context.sampleRate));
  }
  private swingAt(position: number): Swing {
    for (let i = this.swingChanges.length - 1; i >= 0; i--)
      if (this.swingChanges[i].from <= position) return this.swingChanges[i].swing;
    return this.swingChanges[0]?.swing ?? this.swing;
  }
  private changeSwing(swing: Swing, pattern: Pattern, current: Segment, now: number) {
    // Audio/MIDI events inside the lookahead have already been handed off.
    // Both resolutions meet at this pair boundary, so the new warp cannot
    // cross the old one, including the coincident triggers at 100% swing.
    const context = this.engine.context;
    const committed = current.absolute + (now + audioLookahead(context) + 1 / context.sampleRate - current.at) / current.unit;
    const previous = this.swingAt(committed);
    const pair = pattern.division * 2 / Math.min(previous.resolution, swing.resolution);
    const from = Math.ceil(committed / pair) * pair;
    this.swingChanges = this.swingChanges.filter(change => change.from < from);
    this.swingChanges.push({ from, swing });
    this.swing = swing;
  }
  private refreshEvents(pattern: Pattern, skipBefore: number) {
    // Keep emitted keys and group decisions; rebuild only our own queue.
    this.pending = [];
    for (const s of this.segments) this.events(s, pattern, skipBefore);
  }
  private trimSwingChanges(pattern: Pattern) {
    // Keep the preceding setting for notes that overlap a range start.
    const earliest = Math.min(...this.segments.map(s => s.absolute - s.from)) +
      Math.min(0, ...pattern.notes.map(n => n.start + n.micro));
    while (this.swingChanges.length > 1 && this.swingChanges[1].from <= earliest)
      this.swingChanges.shift();
  }
  private rebase(step: number, absolute: number, cycle: number) {
    const p = this.getProject(), pattern = p.tracks[this.track].patterns[this.patternIndex], range = pianoRange(pattern);
    this.snapshot = pattern;
    this.tempo = p.tempo;
    this.swing = effectiveSwing(pattern, p);
    this.swingChanges = [{ from: -Infinity, swing: this.swing }];
    this.pending = [];
    this.segments = [];
    this.engine.restore(p);
    const context = this.engine.context;
    this.segment(step >= range.end || step < range.start ? range.start : step, context.currentTime + .04 + audioBufferLead(context), cycle, absolute);
  }
  private schedule() {
    if (this.state !== "playing") return;
    const p = this.getProject(), track = p.tracks[this.track], pattern = track.patterns[this.patternIndex];
    if (p.activePattern !== this.patternIndex || track.mode !== "piano") { this.stop(); return; }
    const range = pianoRange(pattern), previousRange = pianoRange(this.snapshot!);
    const context = this.engine.context, now = context.currentTime, until = now + audioLookahead(context);
    const position = this.position(this.track)!, current = this.currentSegment();
    const swing = effectiveSwing(pattern, p);
    if (pattern.length !== this.snapshot!.length || pattern.division !== this.snapshot!.division ||
        range.start !== previousRange.start || range.end !== previousRange.end || range.loop !== previousRange.loop ||
        p.tempo !== this.tempo) {
      this.onSilence();
      this.silence();
      this.rebase(position.step, position.absolute, current.cycle);
    } else {
      const swingChanged = swing.amount !== this.swing.amount || swing.resolution !== this.swing.resolution;
      if (swingChanged) this.changeSwing(swing, pattern, current, now);
      if (swingChanged || pattern.notes !== this.snapshot!.notes)
        this.refreshEvents(pattern, now);
      this.snapshot = pattern;
    }
    let last = this.segments[this.segments.length - 1];
    const endTime = (s: Segment) => s.at + (s.end - s.from) * s.unit;
    if (endTime(last) < now - .15 && range.loop) {
      this.onSilence();
      this.silence();
      this.rebase(range.start, last.absolute + last.end - last.from, last.cycle + 1);
      last = this.segments[this.segments.length - 1];
    }
    while (range.loop && endTime(last) < until + 1/context.sampleRate) {
      last = this.segment(range.start, endTime(last), last.cycle + 1, last.absolute + last.end - last.from);
    }
    this.sortEvents();
    const rate = context.sampleRate, untilFrame = controlFrame(until, rate);
    let chordFrame = -1;
    let chords: ReadonlyMap<number, readonly number[]> | undefined;
    const layers = layeredTracks(p.tracks, track.id);
    while (this.pending.length && controlFrame(this.pending[0].at, rate) < untilFrame) {
      const event = this.pending.shift()!;
      event.segment.emitted.add(event.key);
      if (event.at < now - .1) continue;
      const at = Math.max(now, event.at);
      this.engine.flushNoteReleases(controlFrame(at, rate) / rate);
      if (!event.note) {
        // Early notes sort before their grid point, so they have played by now.
        const locks = event.segment.early.get(event.cell!);
        this.engine.scheduleTrack(this.track, playedPatch(track.patch, locks), at);
        continue;
      }
      const n = event.note, passes = (note: PianoNote) => this.passes(event.segment, note, event.at);
      if (!passes(n) || track.mute) continue;
      // A mono track plays one of the notes starting together, as the main
      // transport and the WAV export do: not the last one the engine gets.
      if (track.patch.voiceMode === "mono" && monoSilentNote(pattern, n, passes)) continue;
      const frame = controlFrame(at, rate);
      if (frame !== chordFrame) {
        chordFrame = frame;
        const tones = [n.note];
        if (track.patch.voiceMode !== "mono") {
          for (const other of this.pending) {
            if (controlFrame(Math.max(now, other.at), rate) !== frame) break;
            if (other.note && other.at >= now - .1 && this.passes(other.segment, other.note, other.at)) tones.push(other.note.note);
          }
          tones.sort((a, b) => a - b);
        }
        chords = new Map(layers.map((id) => [id, tones]));
      }
      if (event.cell !== undefined) event.segment.early.set(event.cell, n.locks);
      const patch = playedPatch(track.patch, n.locks);
      const gate = Math.max(1 / this.engine.context.sampleRate, event.gate - Math.max(0, now - event.at));
      this.engine.play(this.track, n.note, n.velocity, patch, at, gate, {
        configure: true, scheduledAt: event.at, chords,
        sequence: { accent: n.accent, endless: n.endless,
          start: { source: this.track, at: event.segment.at + (n.start - event.segment.from) * event.segment.unit, mode: "piano", pass: event.segment.pass } },
        played: (id, held) => this.onNote(id, n.note, n.accent ? 1 : n.velocity, at, held ? Infinity : gate) });
    }
    this.engine.flushNoteReleases((untilFrame - 1) / rate);
    this.onPosition(this.track, Math.floor(this.position(this.track)!.step));
    while (this.segments.length > 1 && this.segments[1].at <= now) this.segments.shift();
    this.trimSwingChanges(pattern);
    if (!range.loop && now >= endTime(last)) {
      // Automatic stop clears queued MIDI. Let the last buffered notes reach
      // the output first, while manual stop still clears them immediately.
      if (context instanceof AudioContext && audioBufferLead(context)) {
        const outputEnd = midiOutputTime(context, endTime(last));
        if (outputEnd > performance.now()) return;
      }
      this.stop();
    }
  }
  pause() {
    if (this.state !== "playing") return;
    const position = this.position(this.track)!;
    this.paused = { ...position, cycle: this.currentSegment().cycle };
    this.onSilence();
    this.clear();
    this.state = "paused";
    this.engine.restore(this.getProject());
    this.onState({ track: this.track, state: this.state });
  }
  private clear() {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
    this.pending = [];
    this.segments = [];
    this.swingChanges = [];
    if (this.track >= 0) this.silence();
  }
  stop(notify = true) {
    if (this.state !== "stopped") this.onSilence();
    this.clear();
    this.state = "stopped";
    this.engine.previewTrack = null;
    this.engine.restore(this.getProject());
    if (notify) this.onState({ track: this.track, state: this.state });
  }
}
