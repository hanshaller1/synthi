import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { SynthEngine } from "./audio";
import type { GainReduction, MasterTaps, StereoTap } from "./master-taps";
import type { ChannelStrip } from "./strip-audio";

/* Live displays of the Master FX panel. One shared clock draws every canvas
 * at 30 frames per second while the panel is mounted; requestAnimationFrame
 * pauses by itself in a hidden tab. Nothing here touches React state per
 * frame, and no display starts or resumes the AudioContext. */

type Frame = { g: CanvasRenderingContext2D; w: number; h: number; dpr: number; now: number; resized: boolean; compact: boolean };
const listeners = new Set<(now: number) => void>();
let clock = 0, lastTick = 0;
function tick(now: number) {
  clock = requestAnimationFrame(tick);
  if (now - lastTick < 1000 / 30 - 2) return;
  lastTick = now;
  for (const listener of listeners) listener(now);
}
function onFrame(listener: (now: number) => void) {
  listeners.add(listener);
  if (listeners.size === 1) clock = requestAnimationFrame(tick);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) cancelAnimationFrame(clock);
  };
}

/** Connects the master taps while the panel is shown and the tab visible. */
export function useMasterTaps(engine?: SynthEngine) {
  const [taps, setTaps] = useState<MasterTaps>();
  useEffect(() => {
    if (!engine) { setTaps(undefined); return; }
    let lease: ReturnType<SynthEngine["acquireMasterTaps"]>;
    const demand = () => {
      if (!document.hidden && !lease) { lease = engine.acquireMasterTaps(); setTaps(lease?.taps); }
      else if (document.hidden && lease) { lease.release(); lease = undefined; }
    };
    demand();
    document.addEventListener("visibilitychange", demand);
    return () => {
      document.removeEventListener("visibilitychange", demand);
      lease?.release();
    };
  }, [engine]);
  return taps;
}

function useCanvas(draw: (frame: Frame) => void, observeScope = false) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    const canvas = ref.current, g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const scope = observeScope ? canvas.parentElement : null;
    let w = 0, h = 0, dpr = 1, resized = true, compact = false;
    const measure = () => {
      dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      w = Math.round(rect.width * dpr);
      h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; resized = true; }
      const nextCompact = !!scope && getComputedStyle(canvas).getPropertyValue("--master-scope-compact").trim() === "1";
      if (nextCompact !== compact) { compact = nextCompact; resized = true; }
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(canvas);
    // The title can disappear while the canvas ends up at the same size.
    if (scope) observer?.observe(scope);
    measure();
    const stop = onFrame((now) => {
      if (!w || !h) return;
      latest.current({ g, w, h, dpr, now, resized, compact });
      resized = false;
    });
    return () => { stop(); observer?.disconnect(); };
  }, [observeScope]);
  return ref;
}

const COLORS = {
  grid: "rgba(154, 167, 139, .14)",
  text: "#828582",
  label: "#a3ab98",
  gold: "#c6b58c",
  goldFill: "rgba(198, 181, 140, .22)",
  pre: "rgba(164, 189, 158, .7)",
  track: "rgba(255, 255, 255, .045)",
  green: "#a4bd9e",
  yellow: "#c4c090",
  red: "#e0a184",
};
const font = (g: CanvasRenderingContext2D, size: number, dpr: number) => {
  g.font = `${size * dpr}px "SFMono-Regular", Consolas, "Liberation Mono", monospace`;
};
const live = (taps?: MasterTaps): taps is MasterTaps => !!taps && taps.context.state === "running";
const toDb = (value: number) => (value > 1e-6 ? 20 * Math.log10(value) : -120);
const dbText = (db: number) => (db <= -99 ? "−∞" : `${db > 0.05 ? "+" : ""}${db.toFixed(1)}`.replace("-", "−"));

/** Draws the static state once per size while there is no live audio. */
function idle(frame: Frame, state: { idle: boolean }, draw: () => void, hint: string, hintBounds?: { start: number; end: number }) {
  if (state.idle && !frame.resized) return;
  state.idle = true;
  const { g, w, h, dpr } = frame;
  g.clearRect(0, 0, w, h);
  draw();
  font(g, 10, dpr);
  if (hintBounds && g.measureText(hint).width > hintBounds.end - hintBounds.start) return;
  g.fillStyle = COLORS.text;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(hint, hintBounds ? (hintBounds.start + hintBounds.end) / 2 : w / 2, h / 2);
}
const IDLE_HINT = "Audio starten für Live-Anzeige";

/** Peak with a falling bar and a peak hold, in dBFS. */
class Ballistics {
  value = -120;
  hold = -120;
  private holdAt = 0;
  private last = 0;
  update(db: number, now: number) {
    const dt = this.last ? Math.min(.2, (now - this.last) / 1000) : 0;
    this.last = now;
    this.value = Math.max(db, this.value - 26 * dt);
    if (db >= this.hold) { this.hold = db; this.holdAt = now; }
    else if (now - this.holdAt > 1500) this.hold = Math.max(this.value, this.hold - 26 * dt);
    return this.value;
  }
}
function channelLevels(channel: AnalyserNode, buffer: Float32Array<ArrayBuffer>) {
  channel.getFloatTimeDomainData(buffer);
  let peak = 0, sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    const sample = buffer[i];
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
    sum += sample * sample;
  }
  return { peak: toDb(peak), rms: toDb(Math.sqrt(sum / buffer.length)) };
}

export function MasterScope({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="master-scope">
      <div className="master-scope-title"><span>{title}</span>{note && <span>{note}</span>}</div>
      {children}
    </div>
  );
}

type MeterRow = { label: string; tap: (taps: MasterTaps) => StereoTap; channel: 0 | 1 };
function drawReductionBar(g: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, db: number, range: number) {
  const span = width * Math.min(1, Math.max(0, -db / range));
  g.fillStyle = COLORS.track;
  g.fillRect(x, y, width, height);
  g.fillStyle = COLORS.gold;
  g.fillRect(x + width - span, y + height * .15, span, height * .7);
}

export function ReductionMeter({ source }: { source?: GainReduction }) {
  const output = useRef<HTMLOutputElement>(null);
  const ref = useCanvas(({ g, w, h, dpr }) => {
    const db = source?.reduction ?? 0, range = 24;
    const pad = 12 * dpr, width = w - pad * 2, barHeight = 8 * dpr;
    if (width <= 0) return;
    g.clearRect(0, 0, w, h);
    drawReductionBar(g, pad, 2 * dpr, width, barHeight, db, range);
    g.fillStyle = COLORS.label;
    font(g, 9, dpr);
    g.textBaseline = "top";
    g.textAlign = "center";
    for (const tick of [-24, -18, -12, -6, 0])
      g.fillText(String(tick).replace("-", "−"), pad + (tick + range) / range * width, barHeight + 7 * dpr);
    const text = `${dbText(db > -.05 ? 0 : db)} dB`;
    if (output.current && output.current.value !== text) output.current.value = text;
  });
  return (
    <MasterScope title="Gain Reduction" note={<output ref={output} aria-label="Gain Reduction" aria-live="off">0.0 dB</output>}>
      <canvas ref={ref} className="master-scope-canvas" aria-hidden="true" />
    </MasterScope>
  );
}

/** Horizontal level meters (RMS bar, peak bar and hold mark) with an
 * optional gain-reduction row and an optional RMS difference readout. */
export function LevelMeters({ taps, rows, reduction, difference, label }: {
  taps?: MasterTaps;
  rows: MeterRow[];
  reduction?: { label: string; node: (taps: MasterTaps) => GainReduction; range: number };
  /** Shows the RMS of the rows after the split minus the rows before it. */
  difference?: number;
  label: string;
}) {
  const state = useRef({ idle: false, peaks: rows.map(() => new Ballistics()), rms: rows.map(() => -120), gr: 0, buffer: new Float32Array(2048) });
  const range = [-48, 6] as const, ticks = [-48, -24, -12, -6, 0, 6];
  const ref = useCanvas((frame) => {
    const { g, w, h, dpr, now, compact } = frame, s = state.current;
    const hideScale = compact && h < 50 * dpr;
    const left = 40 * dpr, right = 46 * dpr, scaleH = hideScale ? 0 : 16 * dpr, headH = difference ? 16 * dpr : 0;
    const count = rows.length + (reduction ? 1 : 0), gap = (compact ? 2 : 6) * dpr;
    const padding = (hideScale ? 1 : 2) * dpr, room = h - headH - scaleH - 2 * padding;
    const rowH = Math.max(4 * dpr, Math.min(22 * dpr, (room - gap * (count - 1)) / count));
    const top = headH + Math.max(padding, (room - (rowH * count + gap * (count - 1))) / 2);
    const x = (db: number) => left + (w - left - right) * (Math.min(range[1], Math.max(range[0], db)) - range[0]) / (range[1] - range[0]);
    const scale = () => {
      font(g, 8, dpr);
      g.textBaseline = "top";
      g.textAlign = "center";
      for (const tick of ticks) {
        g.fillStyle = COLORS.grid;
        g.fillRect(Math.round(x(tick)), top - padding, dpr, rowH * rows.length + gap * (rows.length - 1) + 2 * padding);
        if (!hideScale) {
          g.fillStyle = COLORS.text;
          g.fillText(String(tick), x(tick), h - scaleH + 3 * dpr);
        }
      }
      font(g, hideScale ? 8 : 9, dpr);
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillStyle = COLORS.label;
      rows.forEach((row, i) => g.fillText(row.label, 4 * dpr, top + i * (rowH + gap) + rowH / 2));
      if (reduction) g.fillText(reduction.label, 4 * dpr, top + rows.length * (rowH + gap) + rowH / 2);
    };
    if (!live(taps)) {
      idle(frame, s, scale, IDLE_HINT, compact ? { start: left, end: w - right } : undefined);
      return;
    }
    s.idle = false;
    g.clearRect(0, 0, w, h);
    scale();
    rows.forEach((row, i) => {
      const { peak, rms } = channelLevels(row.tap(taps).channels[row.channel], s.buffer);
      const meter = s.peaks[i], shown = meter.update(peak, now);
      s.rms[i] = rms;
      const y = top + i * (rowH + gap);
      g.fillStyle = COLORS.track;
      g.fillRect(left, y, w - left - right, rowH);
      // RMS body in three zones, the peak above it as a lighter bar.
      const zones: [number, number, string][] = [[range[0], -9, COLORS.green], [-9, 0, COLORS.yellow], [0, range[1], COLORS.red]];
      for (const [from, to, color] of zones) {
        if (rms <= from) continue;
        g.fillStyle = color;
        g.globalAlpha = .9;
        g.fillRect(x(from), y + rowH * .2, x(Math.min(rms, to)) - x(from), rowH * .6);
        g.globalAlpha = .35;
        if (shown > from) g.fillRect(x(from), y, x(Math.min(shown, to)) - x(from), rowH);
      }
      g.globalAlpha = 1;
      if (meter.hold > range[0]) {
        g.fillStyle = meter.hold > 0 ? COLORS.red : COLORS.label;
        g.fillRect(x(meter.hold) - dpr, y, 2 * dpr, rowH);
      }
      g.fillStyle = meter.hold > 0 ? COLORS.red : COLORS.label;
      g.textAlign = "right";
      g.fillText(dbText(meter.hold), w - 4 * dpr, y + rowH / 2);
    });
    if (reduction) {
      const node = reduction.node(taps), y = top + rows.length * (rowH + gap);
      s.gr = Math.min(s.gr * .6 + node.reduction * .4, 0);
      drawReductionBar(g, left, y, w - left - right, rowH, s.gr, reduction.range);
      g.fillStyle = COLORS.label;
      g.textAlign = "right";
      g.fillText(dbText(s.gr > -0.05 ? 0 : s.gr), w - 4 * dpr, y + rowH / 2);
    }
    if (difference) {
      const average = (from: number, to: number) => {
        const values = s.rms.slice(from, to).map((db) => 10 ** (db / 10));
        return 10 * Math.log10(values.reduce((sum, v) => sum + v, 0) / values.length || 1e-12);
      };
      const before = average(0, difference), after = average(difference, rows.length);
      font(g, 9, dpr);
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillStyle = COLORS.gold;
      g.fillText(`Δ RMS ${before > -90 && after > -90 ? `${dbText(after - before)} dB` : "—"}`, 4 * dpr, headH / 2);
    }
  }, !!reduction && !difference);
  return <canvas ref={ref} className="master-scope-canvas" role="img" aria-label={label} />;
}

const MIN_HZ = 20, MAX_HZ = 20000, DB_TOP = 0, DB_BOTTOM = -96;
/** Spectrum of the EQ input (line) and output (filled), 20 Hz – 20 kHz. */
export function Spectrum({ taps }: { taps?: MasterTaps }) {
  const state = useRef({ idle: false, pre: new Float32Array(4096), post: new Float32Array(4096), columns: [] as [number, number, number][], key: "" });
  const ref = useCanvas((frame) => {
    const { g, w, h, dpr } = frame, s = state.current;
    const bottom = h - 14 * dpr, left = 0, top = 4 * dpr;
    const fx = (hz: number) => left + (w - left) * Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ);
    const fy = (db: number) => top + (bottom - top) * (DB_TOP - Math.min(DB_TOP, Math.max(DB_BOTTOM, db))) / (DB_TOP - DB_BOTTOM);
    const grid = () => {
      g.fillStyle = COLORS.grid;
      for (let db = -12; db > DB_BOTTOM; db -= 12) g.fillRect(0, Math.round(fy(db)), w, dpr);
      font(g, 8, dpr);
      g.textBaseline = "top";
      for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
        g.fillStyle = COLORS.grid;
        g.fillRect(Math.round(fx(hz)), top, dpr, bottom - top);
        g.fillStyle = COLORS.text;
        g.textAlign = "center";
        g.fillText(hz >= 1000 ? `${hz / 1000}k` : String(hz), fx(hz), bottom + 3 * dpr);
      }
      g.textAlign = "right";
      g.textBaseline = "middle";
      for (const db of [-24, -48, -72]) g.fillText(`${db}`, w - 3 * dpr, fy(db) - 6 * dpr);
    };
    if (!live(taps)) { idle(frame, s, grid, IDLE_HINT); return; }
    s.idle = false;
    const pre = taps.preEq.analyser, post = taps.postEq.analyser, bins = post.frequencyBinCount;
    if (s.pre.length !== bins) { s.pre = new Float32Array(bins); s.post = new Float32Array(bins); }
    pre.getFloatFrequencyData(s.pre);
    post.getFloatFrequencyData(s.post);
    // Per screen column the bin range it covers; low columns interpolate.
    const binHz = taps.context.sampleRate / post.fftSize, step = 2 * dpr, key = `${w}:${binHz}`;
    if (s.key !== key) {
      s.key = key;
      s.columns = [];
      for (let px = 0; px <= w; px += step) {
        const from = MIN_HZ * (MAX_HZ / MIN_HZ) ** (px / w), to = MIN_HZ * (MAX_HZ / MIN_HZ) ** ((px + step) / w);
        s.columns.push([px, from / binHz, to / binHz]);
      }
    }
    const level = (data: Float32Array, from: number, to: number) => {
      let value: number;
      if (to - from < 1) {
        const i = Math.min(bins - 2, Math.floor(from)), t = from - i;
        value = data[i] + (data[i + 1] - data[i]) * t;
      } else {
        value = -Infinity;
        for (let i = Math.floor(from), end = Math.min(bins - 1, Math.ceil(to)); i <= end; i++) if (data[i] > value) value = data[i];
      }
      return Number.isFinite(value) ? value : DB_BOTTOM;
    };
    g.clearRect(0, 0, w, h);
    grid();
    g.beginPath();
    g.moveTo(0, bottom);
    for (const [px, from, to] of s.columns) g.lineTo(px, fy(level(s.post, from, to)));
    g.lineTo(w, bottom);
    g.closePath();
    g.fillStyle = COLORS.goldFill;
    g.fill();
    g.lineWidth = 1.2 * dpr;
    g.strokeStyle = COLORS.gold;
    g.beginPath();
    s.columns.forEach(([px, from, to], i) => (i ? g.lineTo : g.moveTo).call(g, px, fy(level(s.post, from, to))));
    g.stroke();
    g.lineWidth = dpr;
    g.strokeStyle = COLORS.pre;
    g.beginPath();
    s.columns.forEach(([px, from, to], i) => (i ? g.lineTo : g.moveTo).call(g, px, fy(level(s.pre, from, to))));
    g.stroke();
  });
  return <canvas ref={ref} className="master-scope-canvas" role="img" aria-label="Spektrum vor und nach dem EQ, 20 Hz bis 20 kHz" />;
}

/** The track EQ's post-filter spectrum, on the same log axis as its curve. */
export function StripSpectrum({ source }: { source?: ChannelStrip }) {
  const bins = useRef(new Float32Array(4096));
  const drawn = useRef(false);
  const ref = useCanvas(({ g, w, h, dpr, resized }) => {
    const analyser = source?.spectrumAnalyser;
    if (!analyser) {
      if (drawn.current || resized) g.clearRect(0, 0, w, h);
      drawn.current = false;
      return;
    }
    drawn.current = true;
    const data = bins.current;
    analyser.getFloatFrequencyData(data);
    const binHz = analyser.context.sampleRate / analyser.fftSize;
    const step = Math.max(1, 2 * dpr);
    g.clearRect(0, 0, w, h);
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x < w + step; x += step) {
      const px = Math.min(x, w);
      const from = MIN_HZ * (MAX_HZ / MIN_HZ) ** (px / w) / binHz;
      const through = MIN_HZ * (MAX_HZ / MIN_HZ) ** (Math.min(w, x + step) / w) / binHz;
      let db = DB_BOTTOM;
      if (from < data.length - 1) {
        const first = Math.floor(from);
        if (through - from < 1) {
          const low = Math.max(DB_BOTTOM, data[first]), high = Math.max(DB_BOTTOM, data[first + 1]);
          db = low + (high - low) * (from - first);
        } else {
          for (let i = first; i <= Math.min(data.length - 1, Math.ceil(through)); i++) db = Math.max(db, data[i]);
        }
      }
      g.lineTo(px, h * (1 - (Math.min(DB_TOP, db) - DB_BOTTOM) / (DB_TOP - DB_BOTTOM)));
    }
    g.lineTo(w, h);
    g.closePath();
    g.fillStyle = COLORS.goldFill;
    g.fill();
  });
  return <canvas ref={ref} aria-hidden="true" />;
}

/** Gain reduction inside a compressor curve: a bar along the right edge
 * that grows downwards from 0 to −24 dB, with the value beside it. */
export function CurveReduction({ source }: { source?: GainReduction }) {
  const state = useRef({ drawn: false, gr: 0 });
  const ref = useCanvas(({ g, w, h, dpr }) => {
    const s = state.current;
    if (s.drawn) g.clearRect(0, 0, w, h);
    if (!source) { s.drawn = false; s.gr = 0; return; }
    s.drawn = true;
    s.gr = Math.min(0, s.gr * .6 + source.reduction * .4);
    const range = 24, barW = 6 * dpr, x = w - barW - 2 * dpr, top = 2 * dpr, height = h - 4 * dpr;
    g.fillStyle = COLORS.track;
    g.fillRect(x, top, barW, height);
    g.fillStyle = COLORS.gold;
    g.fillRect(x, top, barW, height * Math.min(1, -s.gr / range));
    font(g, 9, dpr);
    g.fillStyle = COLORS.label;
    g.textAlign = "right";
    g.textBaseline = "top";
    g.fillText(`GR ${dbText(s.gr > -.05 ? 0 : s.gr)} dB`, x - 4 * dpr, top);
  });
  return <canvas ref={ref} aria-hidden="true" />;
}

/** Anything that reports the compressor's detected input and resulting
 * output level (linear peaks), see the Mix strip and the master. */
export type CompressorLevels = { readonly compressorLevels?: { input: number; output: number } };

export function CompressorPoint({ source, x, y }: {
  source?: CompressorLevels;
  x: (db: number) => number;
  y: (db: number) => number;
}) {
  const drawn = useRef(false);
  const ref = useCanvas(({ g, w, h, dpr }) => {
    const levels = source?.compressorLevels;
    const input = levels ? x(toDb(levels.input)) : -1;
    if (drawn.current) g.clearRect(0, 0, w, h);
    if (!levels || input < 0) {
      drawn.current = false;
      return;
    }

    drawn.current = true;
    const radius = Math.min(4 * dpr, w / 2, h / 2);
    const cx = Math.max(radius, Math.min(w - radius, input * w));
    const cy = Math.max(radius, Math.min(h - radius, y(toDb(levels.output)) * h));
    g.fillStyle = COLORS.green;
    g.beginPath();
    g.arc(cx, cy, radius, 0, Math.PI * 2);
    g.fill();
  });
  return <canvas ref={ref} aria-hidden="true" />;
}

/** Goniometer and correlation after the stereo width, and the compressor's
 * gain reduction over the last four seconds. */
export function StereoDynamics({ taps }: { taps?: MasterTaps }) {
  const state = useRef({ idle: false, left: new Float32Array(2048), right: new Float32Array(2048), correlation: 0, history: new Float32Array(120), index: 0, gr: 0 });
  const ref = useCanvas((frame) => {
    const { g, w, h, dpr } = frame, s = state.current;
    const pad = 6 * dpr, barH = 6 * dpr, labelH = 12 * dpr;
    const size = Math.max(20 * dpr, Math.min(h - 2 * pad - barH - labelH, (w - 3 * pad) * .5));
    const gx = pad, gy = (h - size - barH - labelH) / 2, cx = gx + size / 2, cy = gy + size / 2;
    const rx = gx + size + 3 * pad, rw = w - rx - 30 * dpr, ry = gy, rh = size;
    const grRange = 24, grY = (db: number) => ry + rh * Math.min(1, -db / grRange);
    const frameLines = () => {
      g.strokeStyle = COLORS.grid;
      g.lineWidth = dpr;
      g.beginPath();
      g.moveTo(cx, gy); g.lineTo(cx, gy + size);
      g.moveTo(gx, cy); g.lineTo(gx + size, cy);
      g.moveTo(gx + size * .15, gy + size * .15); g.lineTo(gx + size * .85, gy + size * .85);
      g.moveTo(gx + size * .85, gy + size * .15); g.lineTo(gx + size * .15, gy + size * .85);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy, size / 2, 0, Math.PI * 2);
      g.stroke();
      font(g, 8, dpr);
      g.fillStyle = COLORS.text;
      g.textBaseline = "top";
      g.textAlign = "left";
      g.fillText("L", gx + size * .1, gy);
      g.textAlign = "right";
      g.fillText("R", gx + size * .9, gy);
      g.textAlign = "center";
      const by = gy + size + labelH * .35;
      g.fillStyle = COLORS.track;
      g.fillRect(gx, by, size, barH);
      g.fillStyle = COLORS.text;
      g.fillText("−1", gx + 6 * dpr, by + barH + 2 * dpr);
      g.fillText("0", cx, by + barH + 2 * dpr);
      g.fillText("+1", gx + size - 6 * dpr, by + barH + 2 * dpr);
      if (rw > 20 * dpr) {
        g.textAlign = "left";
        g.textBaseline = "middle";
        for (const db of [0, -6, -12, -24]) {
          g.fillStyle = COLORS.grid;
          g.fillRect(rx, Math.round(grY(db)), rw, dpr);
          g.fillStyle = COLORS.text;
          g.fillText(String(db), rx + rw + 4 * dpr, grY(db));
        }
        g.textBaseline = "top";
        g.fillStyle = COLORS.label;
        g.fillText("GR", rx, ry + rh + 3 * dpr);
      }
    };
    if (!live(taps)) { idle(frame, s, frameLines, IDLE_HINT); return; }
    s.idle = false;
    g.clearRect(0, 0, w, h);
    frameLines();
    const [l, r] = taps.stereo.channels;
    l.getFloatTimeDomainData(s.left);
    r.getFloatTimeDomainData(s.right);
    let lr = 0, ll = 0, rr = 0;
    g.fillStyle = COLORS.gold;
    g.globalAlpha = .55;
    const radius = size / 2, dot = Math.max(1, dpr);
    for (let i = 0; i < s.left.length; i++) {
      const a = s.left[i], b = s.right[i];
      lr += a * b; ll += a * a; rr += b * b;
      if (i % 2) continue;
      // Mid up, side across: a mono signal is a vertical line.
      const side = (a - b) * Math.SQRT1_2, mid = (a + b) * Math.SQRT1_2;
      const px = cx + Math.max(-1, Math.min(1, side)) * radius, py = cy - Math.max(-1, Math.min(1, mid)) * radius;
      g.fillRect(px, py, dot, dot);
    }
    g.globalAlpha = 1;
    const energy = Math.sqrt(ll * rr);
    if (energy > 1e-9) s.correlation = s.correlation * .8 + (lr / energy) * .2;
    const by = gy + size + labelH * .35, mark = gx + size * (s.correlation + 1) / 2;
    g.fillStyle = s.correlation < 0 ? COLORS.red : COLORS.green;
    g.fillRect(Math.min(cx, mark), by, Math.abs(mark - cx), barH);
    g.fillRect(mark - dpr, by - 2 * dpr, 2 * dpr, barH + 4 * dpr);
    if (rw > 20 * dpr) {
      s.gr = Math.min(0, taps.compressor.reduction);
      s.history[s.index] = s.gr;
      s.index = (s.index + 1) % s.history.length;
      g.beginPath();
      g.moveTo(rx, ry);
      for (let i = 0; i < s.history.length; i++)
        g.lineTo(rx + rw * i / (s.history.length - 1), grY(s.history[(s.index + i) % s.history.length]));
      g.lineTo(rx + rw, ry);
      g.closePath();
      g.fillStyle = COLORS.goldFill;
      g.fill();
      g.strokeStyle = COLORS.gold;
      g.lineWidth = 1.2 * dpr;
      g.beginPath();
      for (let i = 0; i < s.history.length; i++)
        (i ? g.lineTo : g.moveTo).call(g, rx + rw * i / (s.history.length - 1), grY(s.history[(s.index + i) % s.history.length]));
      g.stroke();
      g.fillStyle = COLORS.label;
      g.textAlign = "right";
      g.textBaseline = "top";
      font(g, 9, dpr);
      g.fillText(`${dbText(s.gr > -0.05 ? 0 : s.gr)} dB`, rx + rw, ry + rh + 3 * dpr);
    }
  });
  return <canvas ref={ref} className="master-scope-canvas" role="img"
    aria-label="Stereobild nach der Stereobreite mit Korrelation sowie Gain Reduction des Kompressors" />;
}
