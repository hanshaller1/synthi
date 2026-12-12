import { useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { formatHz } from "./components";
import { MasterScope, StripSpectrum } from "./MasterScopes";
import { clamp } from "./model";
import type { Param } from "./model";
import { PARAMETER_REGISTRY } from "./parameters";
import type { ChannelStrip } from "./strip-audio";
import { STRIP_EQ_BANDS, stripEqResponse } from "./strip-eq";
import type { StripEqBand } from "./strip-eq";
import type { StripParam } from "./strip-spec";

const FREQ_MIN = 20, FREQ_SPAN = 1000, DISPLAY_DB = 24;
const FREQ_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const DB_TICKS = [24, 12, 0, -12, -24];

const hzToX = (hz: number) => Math.log(hz / FREQ_MIN) / Math.log(FREQ_SPAN);
const xToHz = (x: number) => FREQ_MIN * FREQ_SPAN ** x;
const dbToY = (db: number) => (DISPLAY_DB - db) / (2 * DISPLAY_DB);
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
  const enabled = mixEnabled && value("strip.eq.on") >= .5;
  const response = stripEqResponse(value, sampleRate);
  const curve = Array.from({ length: 241 }, (_, i) => {
    const x = i / 240;
    return `${i ? "L" : "M"}${x * 600},${clamp(dbToY(response(xToHz(x))), 0, 1) * 140}`;
  }).join(" ");

  const edit = (band: StripEqBand, frequency: number, gain: number) => {
    const f = PARAMETER_REGISTRY[band.freq], g = PARAMETER_REGISTRY[band.gain];
    onEdit({ [band.freq]: clamp(frequency, f.min, f.max), [band.gain]: clamp(gain, g.min, g.max) });
  };
  const begin = (event: PointerEvent<HTMLButtonElement>, band: StripEqBand) => {
    if (event.button !== 0 || drag.current) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
      frequency: value(band.freq), gain: value(band.gain), changed: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>, band: StripEqBand) => {
    const start = drag.current, rect = plot.current?.getBoundingClientRect();
    if (!start || start.id !== event.pointerId || !rect?.width || !rect.height) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.changed) {
      if (Math.hypot(dx, dy) < 2) return;
      start.changed = true;
      onCheckpoint();
    }
    edit(band, xToHz(hzToX(start.frequency) + dx / rect.width), start.gain - dy * 2 * DISPLAY_DB / rect.height);
  };
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>, band: StripEqBand) => {
    const fine = event.shiftKey;
    let frequency = value(band.freq), gain = value(band.gain);
    switch (event.key) {
      case "ArrowLeft": frequency /= 2 ** (fine ? 1 / 48 : 1 / 12); break;
      case "ArrowRight": frequency *= 2 ** (fine ? 1 / 48 : 1 / 12); break;
      case "ArrowUp": gain += fine ? .25 : 1; break;
      case "ArrowDown": gain -= fine ? .25 : 1; break;
      case "Home": gain = PARAMETER_REGISTRY[band.gain].min; break;
      case "End": gain = PARAMETER_REGISTRY[band.gain].max; break;
      default: return;
    }
    event.preventDefault();
    if (!event.repeat) onCheckpoint();
    edit(band, frequency, gain);
  };

  return <MasterScope title="EQ-Verlauf" note={<>
    {mixEnabled ? <><i className="spectrum-key post" /> NACH EQ{enabled ? "" : " · EQ AUS"}</> : "MIX · BYPASS"}
  </>}>
    <div className="compressor-art mix-eq-chart">
      <div className="mix-eq-plot" ref={plot}>
        {mixEnabled && <StripSpectrum source={strip} />}
        <svg viewBox="0 0 600 140" preserveAspectRatio="none" aria-hidden="true">
          <path className="fx-grid" d={[
            ...FREQ_TICKS.map((frequency) => `M${hzToX(frequency) * 600} 0v140`),
            ...DB_TICKS.map((db) => `M0 ${dbToY(db) * 140}h600`),
          ].join(" ")} />
          <path className="mix-eq-zero" d="M0 70h600" />
          <path className={enabled ? "mix-eq-response" : "mix-eq-response bypassed"} d={curve} />
        </svg>
        <div className="mix-eq-ticks eyebrow" aria-hidden="true">
          {FREQ_TICKS.map((hz) => <span className="mix-eq-frequency" key={hz} style={{ left: `${hzToX(hz) * 100}%` }}>{hz < 1000 ? hz : `${hz / 1000}k`}</span>)}
          {DB_TICKS.map((db) => <span className="mix-eq-db" key={db} style={{ top: `${dbToY(db) * 100}%` }}>{db > 0 ? `+${db}` : db}</span>)}
        </div>
        {STRIP_EQ_BANDS.map((band, i) => {
          const hz = value(band.freq), db = value(band.gain), label = `EQ-Band ${i + 1} · ${band.title}`;
          const locked = band.freq in locks || band.gain in locks;
          return <button key={band.freq} type="button" className={`mix-eq-handle${locked ? " locked" : ""}`}
            role="slider" aria-label={label} aria-valuemin={-18} aria-valuemax={18} aria-valuenow={Number(db.toFixed(1))}
            aria-valuetext={`${formatHz(hz)}, ${signedDb(db)}`}
            title={`${label}: ${formatHz(hz)} · ${signedDb(db)} · ←/→ Frequenz · ↑/↓ Gain`}
            style={{ left: `${hzToX(hz) * 100}%`, top: `${dbToY(db) * 100}%` }}
            onPointerDown={(event) => begin(event, band)} onPointerMove={(event) => move(event, band)}
            onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onKeyDown={(event) => keyboard(event, band)}>{i + 1}</button>;
        })}
      </div>
    </div>
  </MasterScope>;
}
