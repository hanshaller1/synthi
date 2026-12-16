import type { SynthEngine } from "./audio";
import { audioBufferLead, audioLatency } from "./audio-timing";
import type { AudioLatencyHint } from "./audio-timing";
import { prepareFilterWorklet } from "./filter-worklet";

/* Debug monitor: collects what can make the audio crackle or click while
   debug is switched on, and nothing while it is off.

   - Audio thread: underruns (playbackStats), render load (renderCapacity,
     where the browser offers it), latencies, and stalls of the audio clock
     against the wall clock (getOutputTimestamp).
   - Signal: a meter worklet (debug-meter-worklet.ts) on the mix before and
     after the master chain and on every track: peaks, samples above
     0 dBFS, jumps (click suspects), NaN, DC offset.
   - Engine: voices, machine layers, voices cut short (steals and chokes),
     notes scheduled too late, master limiter and compressor reduction.
   - Main thread: long tasks, event-loop lag, frame times, tab visibility.
   - Memory: JS heap and its drops (garbage collection pauses).

   Thresholds turn notable readings into log events; a snapshot per second
   keeps the course of the last ten minutes. All of it exports as JSON. */

export type MeterReading = { peak: number; rms: number; overs: number; jumps: number; jumpMax: number; nan: number; dc: number };
export type MeterTotals = { overs: number; jumps: number; nan: number; peak: number };
export type DebugEvent = { time: number; clock: string; level: "info" | "warn" | "error"; kind: string; text: string };
export type DebugSnapshot = {
  time: number;
  audio: {
    state: string; sampleRate: number; latencyMode: string | null; latencyHint: AudioLatencyHint | null;
    baseLatencyMs: number; outputLatencyMs: number; renderQuantum: number;
    underruns: number | null; underrunMs: number | null; averageLatencyMs: number | null; maximumLatencyMs: number | null;
    renderLoad: number | null; renderPeak: number | null; renderUnderrunRatio: number | null; clockDriftMs: number; clockToleranceMs: number;
  };
  main: { longTasks: number; longestTaskMs: number; loopLagMs: number; fps: number; slowestFrameMs: number; hidden: boolean };
  memory: { usedMB: number; totalMB: number; limitMB: number } | null;
  engine: ReturnType<SynthEngine["debugStats"]> | null;
  meters: { masterIn: MeterReading | null; masterOut: MeterReading | null; tracks: (MeterReading | null)[] };
};
export type DebugState = {
  enabled: boolean;
  attached: boolean;
  startedAt: number;
  snapshot: DebugSnapshot | null;
  totals: { masterIn: MeterTotals; masterOut: MeterTotals; tracks: MeterTotals[]; longTasks: number; gcDrops: number; lateNotes: number; cuts: number; underruns: number };
  events: readonly DebugEvent[];
  history: readonly DebugSnapshot[];
};
/** What the project looks like, for the export (filled in by the app). */
export type DebugContext = () => Record<string, unknown>;

const STORAGE_KEY = "phase-debug";
const POLL_MS = 250, HISTORY = 600, EVENTS = 1000;
const emptyTotals = (): MeterTotals => ({ overs: 0, jumps: 0, nan: 0, peak: 0 });
const db = (value: number) => value > 0 ? 20 * Math.log10(value) : -Infinity;
const ms = (seconds: number | undefined) => seconds === undefined ? NaN : seconds * 1000;
const latencyMsText = (value: number) => Number.isFinite(value) ? `${value.toFixed(1)} ms` : "–";
export const latencyHintText = (hint?: AudioLatencyHint | null) => typeof hint === "number" ? `${hint} s` : hint ?? "–";
type PlaybackStats = { underrunEvents: number; underrunDuration: number; averageLatency: number; maximumLatency: number };
type RenderCapacity = EventTarget & { start(options?: { updateInterval: number }): void; stop(): void };
type CapacityEvent = Event & { averageLoad: number; peakLoad: number; underrunRatio: number };

class DebugMonitor {
  private state: DebugState = this.initial(false);
  private listeners = new Set<() => void>();
  private engine: SynthEngine | null = null;
  private context: DebugContext = () => ({});
  private teardown: (() => void)[] = [];
  private meters = { masterIn: null as MeterReading | null, masterOut: null as MeterReading | null, tracks: [] as (MeterReading | null)[] };
  private capacity: { load: number; peak: number; underrunRatio: number } | null = null;
  private window = { longTasks: 0, longestTask: 0, loopLag: 0, frames: 0, slowestFrame: 0 };
  private last = { underruns: 0, underrunMs: 0, heap: 0, clock: null as null | { context: number; wall: number }, cuts: 0, cutTracks: new Set<number>(), snapshotAt: 0, warned: new Map<string, number>() };

  constructor() {
    if (typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEY) === "on") this.state = this.initial(true);
  }
  private initial(enabled: boolean): DebugState {
    return {
      enabled, attached: false, startedAt: performance.now(), snapshot: null, events: [], history: [],
      totals: { masterIn: emptyTotals(), masterOut: emptyTotals(), tracks: [], longTasks: 0, gcDrops: 0, lateNotes: 0, cuts: 0, underruns: 0 },
    };
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getState = () => this.state;
  private emit() { for (const listener of this.listeners) listener(); }
  private set(next: Partial<DebugState>) { this.state = { ...this.state, ...next }; this.emit(); }

  /** Called by the app with the running engine (or null). */
  connect(engine: SynthEngine | null, context: DebugContext) {
    this.context = context;
    if (engine === this.engine) return;
    this.detach();
    this.engine = engine;
    if (engine && this.state.enabled) this.attach();
  }
  setEnabled(enabled: boolean) {
    if (enabled === this.state.enabled) return;
    try { localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off"); } catch { /* Private mode: not remembered. */ }
    this.detach();
    this.state = this.initial(enabled);
    if (enabled) this.log("info", "debug", "Debug eingeschaltet.");
    this.emit();
    if (enabled && this.engine) this.attach();
  }
  /** Clears the log, the totals and the course; keeps debug running. */
  reset() {
    const enabled = this.state.enabled, attached = this.state.attached;
    const next = this.initial(enabled);
    next.totals.tracks = this.meters.tracks.map(emptyTotals);
    this.state = { ...next, attached };
    this.last.snapshotAt = 0;
    this.emit();
  }

  private log(level: DebugEvent["level"], kind: string, text: string, every = 0) {
    const now = performance.now();
    // Repeated warnings of one kind wait `every` milliseconds.
    if (every) {
      const previous = this.last.warned.get(kind) ?? -Infinity;
      if (now - previous < every) return;
      this.last.warned.set(kind, now);
    }
    const event: DebugEvent = { time: (now - this.state.startedAt) / 1000, clock: new Date().toLocaleTimeString("de-DE", { hour12: false }), level, kind, text };
    const events = this.state.events.length >= EVENTS ? this.state.events.slice(-EVENTS + 1) : this.state.events;
    this.state = { ...this.state, events: [...events, event] };
  }

  private attach() {
    const engine = this.engine;
    if (!engine || this.state.attached) return;
    const ctx = engine.context as AudioContext;
    this.set({ attached: true });
    const latency = audioLatency(ctx);
    this.log("info", "audio", `Angebunden: ${ctx.sampleRate} Hz, Latenz-Modus ${latency?.mode ?? "–"}, Hint ${latencyHintText(latency?.hint)}, Basislatenz ${latencyMsText(ms(ctx.baseLatency))}, Ausgangslatenz ${latencyMsText(ms(ctx.outputLatency))}.`);
    const stats = (ctx as AudioContext & { playbackStats?: PlaybackStats }).playbackStats;
    this.last.underruns = stats?.underrunEvents ?? 0;
    this.last.underrunMs = ms(stats?.underrunDuration ?? 0);
    if (!stats) this.log("info", "audio", "Der Browser meldet keine Aussetzer-Statistik (playbackStats); Aussetzer zeigen sich dann nur als Sprünge in den Pegelmessern und als Abweichung der Audio-Uhr.");

    // Meters on the master chain and every track, once the worklet module
    // (which also holds the meter) has loaded.
    if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") void prepareFilterWorklet(ctx).then(() => {
      if (this.engine !== engine || !this.state.attached) return;
      const sink = ctx.createGain();
      sink.gain.value = 0;
      sink.connect(ctx.destination);
      const points = engine.debugTapPoints();
      const meter = (source: AudioNode, store: (reading: MeterReading) => void) => {
        try {
          const node = new AudioWorkletNode(ctx, "phase-debug-meter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
          node.port.onmessage = ({ data }) => store(data as MeterReading);
          source.connect(node);
          node.connect(sink);
          this.teardown.push(() => { node.port.postMessage("stop"); node.port.onmessage = null; try { source.disconnect(node); } catch { /* Gone. */ } node.disconnect(); });
        } catch (error) {
          this.log("warn", "meter", `Pegelmesser nicht verfügbar: ${error instanceof Error ? error.message : String(error)}`, 60000);
        }
      };
      this.meters = { masterIn: null, masterOut: null, tracks: points.tracks.map(() => null) };
      this.state.totals.tracks = points.tracks.map(emptyTotals);
      meter(points.masterIn, (r) => this.meter("masterIn", r));
      meter(points.masterOut, (r) => this.meter("masterOut", r));
      points.tracks.forEach((node, track) => meter(node, (r) => this.meter(track, r)));
      this.teardown.push(() => sink.disconnect());
      this.emit();
    }, () => this.log("warn", "meter", "Pegelmesser nicht verfügbar: Das Worklet-Modul ließ sich nicht laden."));

    // Render load, where the browser offers it.
    const capacity = (ctx as AudioContext & { renderCapacity?: RenderCapacity }).renderCapacity;
    if (capacity?.start) {
      const update = (event: Event) => {
        const e = event as CapacityEvent;
        this.capacity = { load: e.averageLoad, peak: e.peakLoad, underrunRatio: e.underrunRatio };
        if (e.peakLoad > .9) this.log("warn", "load", `Audio-Thread fast ausgelastet: Spitze ${(e.peakLoad * 100).toFixed(0)} %, Mittel ${(e.averageLoad * 100).toFixed(0)} %.`, 2000);
      };
      capacity.addEventListener("update", update);
      try { capacity.start({ updateInterval: 1 }); } catch { /* Not allowed here. */ }
      this.teardown.push(() => { capacity.removeEventListener("update", update); try { capacity.stop(); } catch { /* Stopped. */ } });
    }

    // Engine events.
    engine.debugListener = (kind, detail) => {
      if (kind === "late") {
        this.state.totals.lateNotes++;
        this.log("warn", "late", `Note zu spät geplant: ${(Number(detail.late) * 1000).toFixed(1)} ms (Track ${Number(detail.track) + 1}) – der Planer kam nicht rechtzeitig dran.`, 250);
      } else {
        this.state.totals.cuts++;
        this.last.cuts++;
        this.last.cutTracks.add(Number(detail.track));
      }
    };
    this.teardown.push(() => { if (engine.debugListener) engine.debugListener = undefined; });

    // Main thread: long tasks, event-loop lag, frames, visibility.
    if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.window.longTasks++;
          this.state.totals.longTasks++;
          this.window.longestTask = Math.max(this.window.longestTask, entry.duration);
          if (entry.duration >= 100) this.log("warn", "longtask", `Langer Task im Main-Thread: ${entry.duration.toFixed(0)} ms – Planung und Bedienung stocken so lange.`, 500);
        }
      });
      observer.observe({ type: "longtask", buffered: false });
      this.teardown.push(() => observer.disconnect());
    }
    let expected = performance.now() + 50;
    const lag = window.setInterval(() => {
      const now = performance.now();
      this.window.loopLag = Math.max(this.window.loopLag, now - expected);
      expected = now + 50;
    }, 50);
    this.teardown.push(() => window.clearInterval(lag));
    let frame = 0, previous = performance.now();
    const tick = (now: number) => {
      this.window.frames++;
      this.window.slowestFrame = Math.max(this.window.slowestFrame, now - previous);
      previous = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    this.teardown.push(() => cancelAnimationFrame(frame));
    const visibility = () => this.log(document.hidden ? "warn" : "info", "visibility",
      document.hidden ? "Tab im Hintergrund: Der Browser drosselt Timer, der Sequencer-Planer kann zu spät kommen." : "Tab wieder im Vordergrund.");
    document.addEventListener("visibilitychange", visibility);
    this.teardown.push(() => document.removeEventListener("visibilitychange", visibility));
    const state = () => this.log(ctx.state === "running" ? "info" : "warn", "audio", `AudioContext: ${ctx.state}.`);
    ctx.addEventListener("statechange", state);
    this.teardown.push(() => ctx.removeEventListener("statechange", state));

    const poll = window.setInterval(() => this.poll(), POLL_MS);
    this.teardown.push(() => window.clearInterval(poll));
    this.emit();
  }

  private detach() {
    for (const undo of this.teardown.splice(0)) undo();
    this.capacity = null;
    this.last.clock = null;
    if (this.state.attached) this.set({ attached: false });
  }

  private meter(tap: "masterIn" | "masterOut" | number, reading: MeterReading) {
    const totals = typeof tap === "number" ? this.state.totals.tracks[tap] : this.state.totals[tap];
    if (typeof tap === "number") this.meters.tracks[tap] = reading; else this.meters[tap] = reading;
    if (!totals) return;
    totals.overs += reading.overs;
    totals.jumps += reading.jumps;
    totals.nan += reading.nan;
    totals.peak = Math.max(totals.peak, reading.peak);
    const name = tap === "masterIn" ? "Master-Eingang (vor Limiter)" : tap === "masterOut" ? "Master-Ausgang" : `Track ${tap + 1}`;
    if (reading.nan) this.log("error", `nan-${tap}`, `${name}: ${reading.nan} ungültige Samples (NaN/∞) – eine Stimme oder ein Effekt ist entgleist.`, 1000);
    if (reading.overs) {
      const level = tap === "masterOut" ? "error" : tap === "masterIn" ? "warn" : "info";
      const note = tap === "masterOut" ? "hörbare Übersteuerung" : tap === "masterIn" ? "der Limiter fängt es ab" : "intern unkritisch, treibt aber Master und Effekte";
      this.log(level, `over-${tap}`, `${name}: ${reading.overs} Samples über 0 dBFS, Spitze ${db(reading.peak).toFixed(1)} dBFS (${note}).`, 1000);
    }
    if (reading.jumps) this.log(tap === "masterOut" ? "warn" : "info", `jump-${tap}`,
      `${name}: ${reading.jumps} Sprünge im Signal (Klickverdacht, größter ${reading.jumpMax.toFixed(2)}) – harte Einsätze, abgeschnittene Stimmen oder Aussetzer.`, 1000);
    if (Math.abs(reading.dc) > .02) this.log("warn", `dc-${tap}`, `${name}: Gleichanteil ${reading.dc.toFixed(3)} – kann beim Ein- und Ausschalten knacken.`, 5000);
  }

  private poll() {
    const engine = this.engine;
    if (!engine) return;
    const ctx = engine.context as AudioContext, now = performance.now();
    // Audio thread.
    const stats = (ctx as AudioContext & { playbackStats?: PlaybackStats }).playbackStats;
    if (stats) {
      const added = stats.underrunEvents - this.last.underruns, addedMs = ms(stats.underrunDuration) - this.last.underrunMs;
      if (added > 0) {
        this.state.totals.underruns += added;
        this.log("error", "underrun", `Audio-Aussetzer: ${added} neu (${addedMs.toFixed(1)} ms Stille) – der Audio-Thread wurde nicht rechtzeitig fertig.`);
      }
      this.last.underruns = stats.underrunEvents;
      this.last.underrunMs = ms(stats.underrunDuration);
    }
    let clockDrift = 0;
    const bufferLead = audioBufferLead(ctx), clockTolerance = 15 + ms(bufferLead);
    const stamp = ctx.state === "running" ? ctx.getOutputTimestamp?.() : undefined;
    if (stamp?.contextTime !== undefined && stamp.performanceTime !== undefined && stamp.performanceTime > 0) {
      const clock = { context: stamp.contextTime, wall: stamp.performanceTime }, previous = this.last.clock;
      const age = performance.now() - clock.wall;
      const renderLead = ms(ctx.currentTime - clock.context);
      // Discard broken estimates and start a fresh comparison at the next
      // valid timestamp. Playback stats are independent of this estimate.
      const plausible = !bufferLead || (
        age >= 0 && age <= clockTolerance &&
        clock.context >= 0 && renderLead > 0 &&
        renderLead <= clockTolerance + ms(bufferLead + (ctx.outputLatency || 0)) &&
        (!previous || clock.context >= previous.context && clock.wall >= previous.wall)
      );
      if (plausible) {
        if (previous) {
          clockDrift = (clock.context - previous.context) * 1000 - (clock.wall - previous.wall);
          if (Math.abs(clockDrift) > clockTolerance) this.log("warn", "clock", `Audio-Uhr weicht um ${clockDrift.toFixed(1)} ms von der Wanduhr ab – der Audio-Ausgang hat gestockt oder aufgeholt.`, 1000);
        }
        this.last.clock = clock;
      } else this.last.clock = null;
    } else this.last.clock = null;
    // Main thread and memory.
    if (this.window.loopLag > 50) this.log("warn", "lag", `Eventloop verzögert um ${this.window.loopLag.toFixed(0)} ms.`, 1000);
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    let heap: DebugSnapshot["memory"] = null;
    if (memory) {
      heap = { usedMB: memory.usedJSHeapSize / 1048576, totalMB: memory.totalJSHeapSize / 1048576, limitMB: memory.jsHeapSizeLimit / 1048576 };
      const drop = this.last.heap - heap.usedMB;
      if (this.last.heap && drop > 4) {
        this.state.totals.gcDrops++;
        this.log("info", "gc", `Garbage Collection: ${drop.toFixed(1)} MB freigegeben (Heap jetzt ${heap.usedMB.toFixed(0)} MB).`);
      }
      if (heap.usedMB > .85 * heap.limitMB) this.log("warn", "heap", `Heap fast voll: ${heap.usedMB.toFixed(0)} von ${heap.limitMB.toFixed(0)} MB.`, 10000);
      this.last.heap = heap.usedMB;
    }
    // Engine.
    const engineStats = engine.debugStats();
    if (this.last.cuts) {
      this.log("info", "cut", `${this.last.cuts} Stimme(n) abgeschnitten (Voice-Limit, Choke oder Retrigger) auf Track ${[...this.last.cutTracks].map((t) => t + 1).join(", ")} – mit 2–5 ms Fade, bei tiefen Tönen hörbar.`);
      this.last.cuts = 0;
      this.last.cutTracks.clear();
    }
    if (engineStats.voices >= 22) this.log("warn", "voices", `${engineStats.voices} Stimmen aktiv – das Limit liegt bei 24, weitere Noten stehlen Stimmen.`, 2000);
    if (engineStats.machineLayers >= 44) this.log("warn", "layers", `Machine-Layer: ${engineStats.machineLayers} von 48 – weitere Noten stehlen Stimmen.`, 2000);
    if (engineStats.limiterReduction < -6) this.log("warn", "limiter", `Master-Limiter regelt ${engineStats.limiterReduction.toFixed(1)} dB herunter – starke Begrenzung kann zerren.`, 2000);

    // A snapshot per second for the course.
    const latency = audioLatency(ctx);
    const snapshot: DebugSnapshot = {
      time: (now - this.state.startedAt) / 1000,
      audio: {
        state: ctx.state, sampleRate: ctx.sampleRate, latencyMode: latency?.mode ?? null, latencyHint: latency?.hint ?? null, renderQuantum: 128,
        baseLatencyMs: ms(ctx.baseLatency), outputLatencyMs: ms(ctx.outputLatency),
        underruns: stats ? stats.underrunEvents : null, underrunMs: stats ? ms(stats.underrunDuration) : null,
        averageLatencyMs: stats ? ms(stats.averageLatency) : null, maximumLatencyMs: stats ? ms(stats.maximumLatency) : null,
        renderLoad: this.capacity?.load ?? null, renderPeak: this.capacity?.peak ?? null, renderUnderrunRatio: this.capacity?.underrunRatio ?? null,
        clockDriftMs: clockDrift, clockToleranceMs: clockTolerance,
      },
      main: {
        longTasks: this.window.longTasks, longestTaskMs: this.window.longestTask, loopLagMs: this.window.loopLag,
        fps: this.window.frames * 1000 / POLL_MS, slowestFrameMs: this.window.slowestFrame, hidden: document.hidden,
      },
      memory: heap,
      engine: engineStats,
      meters: { masterIn: this.meters.masterIn, masterOut: this.meters.masterOut, tracks: [...this.meters.tracks] },
    };
    this.window = { longTasks: 0, longestTask: 0, loopLag: 0, frames: 0, slowestFrame: 0 };
    let history = this.state.history;
    if (now - this.last.snapshotAt >= 1000) {
      this.last.snapshotAt = now;
      history = history.length >= HISTORY ? [...history.slice(-HISTORY + 1), snapshot] : [...history, snapshot];
    }
    this.set({ snapshot, history });
  }

  /** Everything for a bug report: environment, project, totals, events, course. */
  report() {
    const nav = navigator as Navigator & { deviceMemory?: number };
    return {
      created: new Date().toISOString(),
      environment: {
        userAgent: nav.userAgent, platform: nav.platform, cores: nav.hardwareConcurrency, deviceMemoryGB: nav.deviceMemory ?? null,
        crossOriginIsolated: typeof crossOriginIsolated === "boolean" ? crossOriginIsolated : null,
        devicePixelRatio: window.devicePixelRatio, screen: `${screen.width}×${screen.height}`,
      },
      project: this.context(),
      totals: this.state.totals,
      latest: this.state.snapshot,
      events: this.state.events,
      history: this.state.history,
    };
  }
  /** A short text for the clipboard. */
  summary() {
    const s = this.state, snap = s.snapshot, t = s.totals;
    const lines = [
      `PHASE Debug · ${new Date().toLocaleString("de-DE")} · ${((performance.now() - s.startedAt) / 1000).toFixed(0)} s erfasst`,
      snap ? `Audio: ${snap.audio.sampleRate} Hz, Modus ${snap.audio.latencyMode ?? "–"}, Hint ${latencyHintText(snap.audio.latencyHint)}, Basis ${latencyMsText(snap.audio.baseLatencyMs)}, Ausgang ${latencyMsText(snap.audio.outputLatencyMs)}` : "Audio: nicht angebunden",
      `Aussetzer ${t.underruns} · Long Tasks ${t.longTasks} · GC ${t.gcDrops} · späte Noten ${t.lateNotes} · abgeschnittene Stimmen ${t.cuts}`,
      `Master aus: ${t.masterOut.overs} Overs, ${t.masterOut.jumps} Sprünge, ${t.masterOut.nan} NaN, Spitze ${db(t.masterOut.peak).toFixed(1)} dBFS`,
      ...t.tracks.map((tr, i) => tr.overs || tr.jumps || tr.nan ? `Track ${i + 1}: ${tr.overs} Overs, ${tr.jumps} Sprünge, ${tr.nan} NaN, Spitze ${db(tr.peak).toFixed(1)} dBFS` : "").filter(Boolean),
      "", "Ereignisse:",
      ...s.events.slice(-60).map((e) => `${e.clock} [${e.level}] ${e.text}`),
    ];
    return lines.join("\n");
  }
}

export const debugMonitor = new DebugMonitor();
