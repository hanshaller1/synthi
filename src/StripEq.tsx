import { useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { ParameterButton, formatHz } from "./components";
import { MasterScope, StripSpectrum } from "./MasterScopes";
import { clamp } from "./model";
import type { Param } from "./model";
import { PARAMETER_REGISTRY } from "./parameters";
import type { ChannelStrip } from "./strip-audio";
import { STRIP_EQ_BANDS, STRIP_FILTERS, stripFilterCutoffDb, stripResponse } from "./strip-eq";
import type { StripParam } from "./strip-spec";

const FREQ_MIN = 20, FREQ_SPAN = 1000, DISPLAY_DB = 24;
const FREQ_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const DB_TICKS = [24, 12, 0, -12, -24];

const hzToX = (hz: number) => Math.log(hz / FREQ_MIN) / Math.log(FREQ_SPAN);
const xToHz = (x: number) => FREQ_MIN * FREQ_SPAN ** x;
const dbToY = (db: number) => (DISPLAY_DB - db) / (2 * DISPLAY_DB);
/** A point on the curve. Filters have no gain: they move along the frequency only. */
type Handle = { freq: StripParam; gain?: StripParam };
const signedDb = (db: number) => `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;

export function StripEq({ value, mixEnabled, sampleRate, strip, locks, onEdit, onCheckpoint }: {
  value: (id: StripParam) => number;
  mixEnabled: boolean;
  sampleRate: number;
  strip?: ChannelStrip;
  locks: Partial<Record<Param, number>>;
  onEdit: (values: Partial<Record<Param, number>>) => void;
  onCheckpoint: () => void;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; frequency: number; gain: number; changed: boolean } | null>(null);
  const eqOn = value("strip.eq.on") >= .5;
  const audible = mixEnabled && (eqOn || STRIP_FILTERS.some(({ on }) => value(on) >= .5));
  const curve = (eq: boolean) => {
    const response = stripResponse(value, sampleRate, eq);
    // Steep filters leave the plot at the bottom, where the SVG cuts them off.
    return Array.from({ length: 241 }, (_, i) => {
      const x = i / 240;
      return `${i ? "L" : "M"}${x * 600},${clamp(dbToY(response(xToHz(x))), -1, 2) * 140}`;
    }).join(" ");
  };

  const edit = (handle: Handle, frequency: number, gain: number) => {
    const f = PARAMETER_REGISTRY[handle.freq], g = handle.gain && PARAMETER_REGISTRY[handle.gain];
    onEdit({
      [handle.freq]: clamp(frequency, f.min, f.max),
      ...handle.gain && g && { [handle.gain]: clamp(gain, g.min, g.max) },
    });
  };
  const gainOf = (handle: Handle) => handle.gain ? value(handle.gain) : 0;
  const begin = (event: PointerEvent<HTMLButtonElement>, handle: Handle) => {
    if (event.button !== 0 || drag.current) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
      frequency: value(handle.freq), gain: gainOf(handle), changed: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>, handle: Handle) => {
    const start = drag.current, rect = plot.current?.getBoundingClientRect();
    if (!start || start.id !== event.pointerId || !rect?.width || !rect.height) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.changed) {
      if (Math.hypot(dx, dy) < 2) return;
      start.changed = true;
      onCheckpoint();
    }
    edit(handle, xToHz(hzToX(start.frequency) + dx / rect.width), start.gain - dy * 2 * DISPLAY_DB / rect.height);
  };
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>, handle: Handle) => {
    const fine = event.shiftKey;
    let frequency = value(handle.freq), gain = gainOf(handle);
    if (!handle.gain && !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    switch (event.key) {
      case "ArrowLeft": frequency /= 2 ** (fine ? 1 / 48 : 1 / 12); break;
      case "ArrowRight": frequency *= 2 ** (fine ? 1 / 48 : 1 / 12); break;
      case "ArrowUp": gain += fine ? .25 : 1; break;
      case "ArrowDown": gain -= fine ? .25 : 1; break;
      case "Home": gain = -Infinity; break;
      case "End": gain = Infinity; break;
      default: return;
    }
    event.preventDefault();
    if (!event.repeat) onCheckpoint();
    edit(handle, frequency, gain);
  };
  const pointers = (handle: Handle) => ({
    style: { left: `${hzToX(value(handle.freq)) * 100}%` },
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => begin(event, handle),
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => move(event, handle),
    onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => keyboard(event, handle),
  });
  const handleClass = (on: boolean, locked: boolean) => `mix-eq-handle${on && mixEnabled ? "" : " off"}${locked ? " locked" : ""}`;
  const filterHandle = ({ title, label, on, freq, slope }: (typeof STRIP_FILTERS)[number]) => {
    const hz = value(freq), name = `${title} · Cutoff`, handle = pointers({ freq });
    return <ParameterButton key={freq} locked={freq in locks} type="button" className={handleClass(value(on) >= .5, freq in locks)} {...handle}
      role="slider" aria-label={name} aria-valuemin={PARAMETER_REGISTRY[freq].min} aria-valuemax={PARAMETER_REGISTRY[freq].max}
      aria-valuenow={Math.round(hz)} aria-valuetext={formatHz(hz)} title={`${name}: ${formatHz(hz)} · ←/→ Frequenz`}
      style={{ ...handle.style, top: `${dbToY(stripFilterCutoffDb(value(slope) >= .5)) * 100}%` }}>{label}</ParameterButton>;
  };

  return <MasterScope title="Frequenzgang · Filter + EQ" note={<>
    {mixEnabled ? <><i className="spectrum-key post" /> NACH EQ{eqOn ? "" : " · EQ AUS"}</> : "MIX · BYPASS"}
  </>}>
    <div className="compressor-art mix-chart">
      <div className="mix-plot" ref={plot}>
        {mixEnabled && <StripSpectrum source={strip} />}
        <svg viewBox="0 0 600 140" preserveAspectRatio="none" aria-hidden="true">
          <path className="fx-grid" d={[
            ...FREQ_TICKS.map((frequency) => `M${hzToX(frequency) * 600} 0v140`),
            ...DB_TICKS.map((db) => `M0 ${dbToY(db) * 140}h600`),
          ].join(" ")} />
          <path className="mix-zero" d="M0 70h600" />
          {!(eqOn && mixEnabled) && <path className="mix-curve bypassed" d={curve(true)} />}
          {audible && <path className="mix-curve" d={curve(eqOn)} />}
        </svg>
        <div className="mix-ticks eyebrow" aria-hidden="true">
          {FREQ_TICKS.map((hz) => <span className="mix-tick-x" key={hz} style={{ left: `${hzToX(hz) * 100}%` }}>{hz < 1000 ? hz : `${hz / 1000}k`}</span>)}
          {DB_TICKS.map((db) => <span className="mix-tick-y" key={db} style={{ top: `${dbToY(db) * 100}%` }}>{db > 0 ? `+${db}` : db}</span>)}
        </div>
        {filterHandle(STRIP_FILTERS[0])}
        {STRIP_EQ_BANDS.map((band, i) => {
          const hz = value(band.freq), db = value(band.gain), label = `EQ-Band ${i + 1} · ${band.title}`;
          const handle = pointers(band);
          const locked = band.freq in locks || band.gain in locks;
          return <ParameterButton key={band.freq} locked={locked} type="button" className={handleClass(eqOn, locked)} {...handle}
            role="slider" aria-label={label} aria-valuemin={-18} aria-valuemax={18} aria-valuenow={Number(db.toFixed(1))}
            aria-valuetext={`${formatHz(hz)}, ${signedDb(db)}`}
            title={`${label}: ${formatHz(hz)} · ${signedDb(db)} · ←/→ Frequenz · ↑/↓ Gain`}
            style={{ ...handle.style, top: `${dbToY(db) * 100}%` }}>{i + 1}</ParameterButton>;
        })}
        {filterHandle(STRIP_FILTERS[1])}
      </div>
    </div>
  </MasterScope>;
}
