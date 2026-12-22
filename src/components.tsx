import { PARAMETER_REGISTRY } from "./parameters";
import { parameterPosition, parameterAt } from "./parameter-scale";
import { ModulationOverlay, useParameterLocked } from "./modulation-ui";
import { useParameterMenu } from "./parameter-menu";
import { ownWave, useWavetable } from "./wavetable-view";
import type { Param } from "./model";
import { filterCurve } from "./filter-config";
import { FM_ALGORITHMS } from "./fm-config";
import { wavetableSpectrum } from "./catalog";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ButtonHTMLAttributes, CSSProperties, DragEventHandler, ReactNode, InputHTMLAttributes, MouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, Dices, Layers3, RotateCcw, X } from "lucide-react";
import { KEYBOARD_OCTAVES, KEYBOARD_OCTAVE_MAX, KEYBOARD_OCTAVE_MIN, KEYBOARD_VIEW_MAX, clamp, noteName } from "./model";
import type { Envelope, Patch, ScaleConfig } from "./model";
import { scaleKeyClass } from "./piano-tools";

export const formatTime = (v: number) =>
  v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
export const formatHz = (v: number) =>
  v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
export const percent = (v: number) => `${Math.round(v * 100)}%`;

export const P_LOCK_DESCRIPTION = "P-Lock auf diesem Step";
function lockDescription(locked: boolean, existing?: string) {
  return locked ? (existing ? `${existing} · ${P_LOCK_DESCRIPTION}` : P_LOCK_DESCRIPTION) : existing;
}

export function LockValueLabel({ parameterId, className = "", children }: {
  parameterId?: Param | readonly Param[]; className?: string; children: ReactNode;
}) {
  const locked = useParameterLocked(parameterId);
  return <span className={`${className} lock-label${locked ? " locked" : ""}`} title={lockDescription(locked)}>
    {children}
  </span>;
}

export function ParameterButton({ parameterId, locked: override, className = "", children, ...button }:
  ButtonHTMLAttributes<HTMLButtonElement> & { parameterId?: Param; locked?: boolean }) {
  const locked = useParameterLocked(parameterId, override);
  return <button {...button} className={`${className}${locked ? " locked" : ""}`} aria-description={lockDescription(locked, button["aria-description"])}>
    {children}
  </button>;
}
/** Numeric field that keeps the typed text until Enter or blur, so the whole
 * number can be deleted and retyped (e.g. 16 → 32) without being clamped
 * after every keystroke. Spinner clicks and arrow keys apply immediately;
 * an empty or invalid entry restores the value, Escape discards the draft. */
export function NumberInput({ value, min, max, step = 1, onChange, drag = false, parameterId, locked: override, className, ...input }:
  Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max" | "step" | "type" | "onChange" | "onBlur" | "onKeyDown"> & {
  value: number; min: number; max: number; step?: number; onChange: (value: number) => void;
  /** Press and drag up or down to change the value (Shift: finer); a click
   * without moving edits the text as before. */
  drag?: boolean;
  parameterId?: Param;
  locked?: boolean;
}) {
  const locked = useParameterLocked(parameterId, override);
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const dragging = useRef<{ y: number; value: number; moved: boolean } | null>(null);
  // About 150 px for the whole range, at least 1 and at most 6 px per step.
  const pixels = Math.max(1, Math.min(6, 150 / Math.max(1, (max - min) / step)));
  const dragHandlers = drag ? {
    onPointerDown: (e: ReactPointerEvent<HTMLInputElement>) => {
      if (e.button !== 0 || document.activeElement === e.currentTarget) return;
      e.preventDefault();
      dragging.current = { y: e.clientY, value, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLInputElement>) => {
      const d = dragging.current;
      if (!d || !e.buttons) return;
      if (!d.moved && Math.abs(e.clientY - d.y) < 3) return;
      d.moved = true;
      const next = clamp(+(d.value + Math.round((d.y - e.clientY) / (pixels * (e.shiftKey ? 4 : 1))) * step).toFixed(6), min, max);
      if (next !== value) onChange(next);
    },
    onPointerUp: (e: ReactPointerEvent<HTMLInputElement>) => {
      const d = dragging.current;
      dragging.current = null;
      // A click without dragging opens the field for typing.
      if (d && !d.moved) { e.currentTarget.focus(); e.currentTarget.select(); }
    },
    onPointerCancel: () => { dragging.current = null; },
  } : {};
  const shown = entryText(value, step);
  const apply = (text: string) => {
    const parsed = Number(text.trim().replace(",", "."));
    if (!text.trim() || !Number.isFinite(parsed)) return;
    const next = clamp(+(Math.round(parsed / step) * step).toFixed(6), min, max);
    if (next !== value) onChange(next);
  };
  return <input {...input} {...dragHandlers} className={locked ? `${className ?? ""} lock-label locked` : className}
    aria-description={lockDescription(locked, input["aria-description"])} data-drag={drag || undefined} type="number" min={min} max={max} step={step} value={draft ?? shown}
    onChange={(e) => {
      const native = e.nativeEvent as InputEvent;
      // Steps from the spinner or arrow keys carry no text input type.
      if (!native.inputType) { setDraft(null); apply(e.currentTarget.value); return; }
      setDraft(e.currentTarget.value);
    }}
    onBlur={() => {
      const text = draft;
      setDraft(null);
      if (cancelled.current) { cancelled.current = false; return; }
      if (text !== null) apply(text);
    }}
    onKeyDown={(e) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancelled.current = e.key === "Escape";
      e.currentTarget.blur();
    }} />;
}
export function TempoInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  const editing = useRef(false);
  const cancelled = useRef(false);
  const drag = useRef<{ y: number; value: number; moved: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!editing.current) setText(String(value)); }, [value]);
  const commit = () => {
    if (cancelled.current) { cancelled.current = false; editing.current = false; setText(String(value)); return; }
    const parsed = Number(text.replace(",", "."));
    const next = text.trim() && Number.isFinite(parsed) ? clamp(Math.round(parsed * 10) / 10, 40, 240) : value;
    editing.current = false; setText(String(next)); onChange(next);
  };
  return <label className="tempo-input" title="Ziehen: BPM ändern · Shift: fein · Wert anklicken: eingeben"
    onPointerDown={(e) => {
      if (e.button !== 0 || (e.target === input.current && editing.current)) return;
      drag.current = { y: e.clientY, value, moved: false };
    }}
    onPointerMove={(e) => {
      const d = drag.current; if (!d || !e.buttons) return;
      if (!d.moved && Math.abs(e.clientY - d.y) < 3) return;
      d.moved = true; e.currentTarget.setPointerCapture(e.pointerId);
      const next = clamp(Math.round((d.value + (d.y - e.clientY) * (e.shiftKey ? .1 : 1)) * 10) / 10, 40, 240);
      setText(String(next)); onChange(next);
    }}
    onPointerUp={() => { drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
    onLostPointerCapture={() => { drag.current = null; }}>
    <span>BPM</span>
    <input ref={input} aria-label="Tempo BPM" type="text" value={text}
      onFocus={(e) => { editing.current = true; e.target.select(); }}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.currentTarget.blur(); e.preventDefault(); }
        if (e.key === "Escape") { cancelled.current = true; e.currentTarget.blur(); e.preventDefault(); e.stopPropagation(); }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault(); const next = clamp(value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? .1 : 1), 40, 240);
          setText(String(+next.toFixed(1))); onChange(+next.toFixed(1));
        }
      }} />
  </label>;
}
export function PanelHeader({ context, actions }: { context: ReactNode; actions: ReactNode }) {
  return (
    <header className="panel-header">
      <div className="section-heading">{context}</div>
      <div className="panel-header-actions">{actions}</div>
    </header>
  );
}
/** The dice in a panel title: new random values for every control in it. */
export function RandomButton({ label, onClick }: { label: string; onClick: (event: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" className="panel-random" aria-label={label} title={label} onClick={onClick}>
      <Dices size={12} aria-hidden="true" />
    </button>
  );
}
/** Before the dice: every control of the panel back to its default value. */
export function ResetButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="panel-random panel-reset" aria-label={label} title={label} onClick={onClick}>
      <RotateCcw size={12} aria-hidden="true" />
    </button>
  );
}
export function IconButton({
  children,
  label,
  onClick,
  active = false,
  disabled = false,
  className = "",
}: {
  children: ReactNode;
  label: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "active" : ""} ${className}`}
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
export function Disclosure({ title, className = "", initiallyOpen, children }: {
  title: ReactNode;
  className?: string;
  initiallyOpen?: boolean;
  children: ReactNode;
}) {
  return <details className={`disclosure ${className}`} open={initiallyOpen}>
    <summary onKeyDown={(event) => {
      if (event.key === " " || event.key === "Enter") event.stopPropagation();
    }}>{title}</summary>
    <div className="disclosure-content">{children}</div>
  </details>;
}
export function SettingsSegments<T extends string | number>({
  label, options, value, onChange, disabled,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="latency-options" role="radiogroup" aria-label={label}>
      {options.map(option => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={option.id === value}
          className={option.id === value ? "active" : ""}
          disabled={disabled}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Select({
  label,
  value,
  onChange,
  children,
  className = "",
  onLearn,
  parameterId,
  lockParameterId = parameterId,
  locked: override,
  hasLockLabel = false,
  showModulation = false,
  disabled,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
  onLearn?: () => void;
  parameterId?: Param;
  lockParameterId?: Param;
  locked?: boolean;
  hasLockLabel?: boolean;
  showModulation?: boolean;
  disabled?: boolean;
}) {
  const locked = useParameterLocked(lockParameterId, override);
  const menu = useParameterMenu({ label, target: parameterId, learn: onLearn });
  const meta = showModulation && parameterId ? PARAMETER_REGISTRY[parameterId] : undefined;
  const format = (number: number) => meta?.options?.find((option) => option.value === Math.round(number))?.label ?? String(Math.round(number));
  const title = `${label}${menu.hint ?? ""}`;
  return (
    <label className={`select-wrap ${className}${locked ? " locked" : ""}`} data-parameter-id={parameterId}>
      <span className="sr-only">{label}</span>
      <select
        className={locked && !hasLockLabel ? "lock-label locked" : undefined}
        aria-label={label}
        aria-description={lockDescription(locked)}
        value={value}
        disabled={disabled}
        onChange={(e) => { onChange(e.target.value); e.currentTarget.blur(); }}
        title={menu.hint ? title : undefined}
        onContextMenu={menu.onContextMenu}
      >
        {children}
      </select>
      <ChevronDown size={12} />
      {meta && typeof value === "number" && <ModulationOverlay
        id={parameterId} base={value} scale={meta} kind="select" format={format} baseTitle={title} />}
    </label>
  );
}
/** Every track parameter is explicitly bound. Non-matrix controls (for
 * example Master FX) must opt out rather than silently missing an ID. */
type ParameterBinding = {parameterId:Param;modulation?:never}|{parameterId?:never;modulation:false};
function checkParameterBinding(id:Param|undefined,modulation:false|undefined){
  if(id===undefined){if(modulation!==false)throw new Error("Knob/Slider benötigt eine registrierte parameterId oder modulation={false}.");}
  else {if(modulation===false)throw new Error("Registrierte Parameter dürfen die Modulationsbindung nicht deaktivieren.");if(!Object.hasOwn(PARAMETER_REGISTRY,id))throw new Error(`Unregistrierte Regler-Parameter-ID: ${id}`);}
  return id===undefined?undefined:PARAMETER_REGISTRY[id];
}
export function Slider({value,min:givenMin,max:givenMax,step=.01,log:givenLog,power=1,parameterId,modulation,onChange,format=percent,onLearn,className="",defaultValue,locked:override,...input}:Omit<InputHTMLAttributes<HTMLInputElement>,"value"|"min"|"max"|"step"|"type"|"onChange"|"defaultValue">&ParameterBinding&{
  value:number;min?:number;max?:number;step?:number;log?:boolean;power?:number;
  /** With a value: a double-click sets it, as on the knobs. */
  defaultValue?:number;
  locked?:boolean;
  onChange:(value:number)=>void;format?:(value:number)=>string;onLearn?:()=>void;
}){
  const locked = useParameterLocked(parameterId, override);
  const meta=checkParameterBinding(parameterId,modulation);
  const min=givenMin??meta?.min??0,max=givenMax??meta?.max??1,log=givenLog??(meta?.scale==="log");
  const scale={min,max,log,power},nonlinear=log&&min>=0||power!==1;
  const label=input["aria-label"]??meta?.label??"Parameter";
  const menu=useParameterMenu({label,target:parameterId,learn:onLearn});
  const title=input.title??`${label}: ${format(value)}${defaultValue!==undefined?" · Doppelklick: Standardwert":""}${menu.hint}`;
  return <span className={`parameter-slider ${className}${locked ? " locked" : ""}`} data-parameter-id={parameterId}>
    <input {...input} aria-description={lockDescription(locked, input["aria-description"])} type="range" min={nonlinear?0:min} max={nonlinear?1:max} step={nonlinear ? .001 : step>0 ? step : "any"} value={nonlinear?parameterPosition(value,scale):value}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={format(value)} title={title}
      onContextMenu={menu.onContextMenu ?? input.onContextMenu}
      onDoubleClick={defaultValue===undefined?input.onDoubleClick:(e)=>{input.onDoubleClick?.(e);if(!e.defaultPrevented)onChange(clamp(defaultValue,min,max));}}
      onChange={e=>{let next=nonlinear?parameterAt(+e.target.value,scale):+e.target.value;if(step)next=Math.round(next/step)*step;onChange(clamp(next,min,max));}}/>
    <ModulationOverlay id={parameterId} base={value} scale={scale} kind="slider" format={format} baseTitle={title}/>
  </span>;
}
/** Text for the numeric entry: the decimals of the step for stepped
 * controls, otherwise four significant digits with at most four decimals
 * (0.1348 s, 2.667 oct, 65.43 %, 2400 Hz). */
export function entryText(shown: number, step?: number) {
  if (!Number.isFinite(shown)) return "";
  const decimals = step
    ? (String(+step.toPrecision(6)).split(".")[1] ?? "").length
    : Math.max(0, Math.min(4, 3 - Math.floor(Math.log10(Math.max(Math.abs(shown), 1e-4)))));
  const rounded = step ? Math.round(shown / step) * step : shown;
  return String(+rounded.toFixed(Math.min(decimals, 6)));
}
export type KnobUnits = {
  unit: string; factor?: number; offset?: number;
  /** Non-linear controls (e.g. a raw 0–127 decay shown as a time): the
   * entered unit and its inverse, instead of factor and offset. */
  toUnit?: (value: number) => number; fromUnit?: (amount: number) => number;
  /** An end value with a name instead of a number, such as "∞". */
  limit?: { text: string; value: number; aliases?: readonly string[] };
};
export function Knob({
  label,
  value,
  min:givenMin,
  max:givenMax,
  onChange,
  format = percent,
  units,
  log:givenLog,
  power = 1,
  step,
  defaultValue:givenDefault,
  minLabel,
  maxLabel,
  locked: override,
  onLearn,
  onEdit,
  parameterId,
  modulation,
  description,
}: ParameterBinding & {
  label: string;
  /** Full name for tooltips and screen readers when the visible label is short. */
  description?: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  units?: KnobUnits;
  log?: boolean;
  power?: number;
  step?: number;
  defaultValue?: number;
  minLabel?: string;
  maxLabel?: string;
  locked?: boolean;
  onLearn?: () => void;
  onEdit?: () => void;
}) {
  const locked = useParameterLocked(parameterId, override);
  const meta=checkParameterBinding(parameterId,modulation);
  const min=givenMin??meta?.min??0,max=givenMax??meta?.max??1,log=givenLog??(format===formatHz||meta?.scale==="log"),defaultValue=givenDefault??meta?.default;
  const scale={min,max,log,power};
  const drag = useRef<{ y: number; x: number; value: number; moved: boolean } | null>(null);
  const dial = useRef<HTMLDivElement>(null);
  const cancel = useRef(false);
  const [text, setText] = useState<string | null>(null);
  const { unit, factor = 1, offset = 0, toUnit, fromUnit, limit } = units ?? (
    format === percent ? { unit: "%", factor: 100 } :
    format === formatHz ? { unit: "Hz" } :
    format === formatTime ? { unit: "s" } : { unit: "" }
  );
  const normalized=parameterPosition(value,scale);
  const normalize = (v: number) => clamp(step ? Math.round(v / step) * step : v, min, max);
  const change = (n: number) => onChange(normalize(parameterAt(n,scale)));
  const entry = useRef("");
  const beginEntry = () => {
    if (text !== null) return;
    cancel.current = false;
    entry.current = limit && value >= limit.value ? limit.text
      : toUnit ? entryText(toUnit(value)) : entryText(value * factor + offset, step === undefined ? undefined : step * factor);
    setText(entry.current);
  };
  const commitEntry = () => {
    setText(null);
    // An unchanged entry keeps the exact value instead of its rounded text.
    if (cancel.current || !text?.trim() || text === entry.current) return;
    if (limit && [limit.text, ...(limit.aliases ?? [])].some((name) => name.toLowerCase() === text.trim().toLowerCase())) {
      if (value === limit.value) return;
      onEdit?.();
      onChange(limit.value);
      return;
    }
    const match = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?)\s*([a-z%°×]*)$/i.exec(text.trim());
    if (!match) return;
    const suffix = match[2].toLowerCase();
    let amount = Number(match[1].replace(",", "."));
    if (unit === "Hz" && suffix === "khz") amount *= 1000;
    else if (unit === "s" && suffix === "ms") amount /= 1000;
    else if (suffix && suffix !== unit.toLowerCase()) return;
    if (!Number.isFinite(amount)) return;
    const next = normalize(fromUnit ? fromUnit(amount) : (amount - offset) / factor);
    if (Math.abs(next - value) < 1e-9) return;
    onEdit?.();
    onChange(next);
  };
  const reset = () => {
    if (value === (defaultValue ?? min)) return;
    onEdit?.();
    onChange(defaultValue ?? min);
  };
  const name = description ?? label;
  const menu = useParameterMenu({ label: name, target: parameterId, learn: onLearn, reset });
  const title = `${name}: ${format(value)} · Ziehen · Shift: fein · Doppelklick: Standardwert · Klick auf den Wert oder Enter: Wert eingeben${menu.hint}`;
  const angle = -135 + normalized * 270;
  return (
    <div className={`knob-control${locked ? " locked" : ""}`} data-parameter-id={parameterId}
      onDoubleClick={(e) => {
        // The value readout opens the numeric entry on a single click.
        if (text !== null || (e.target as Element).closest(".knob-value")) return;
        e.preventDefault();
        reset();
      }}>
      <div
        ref={dial}
        className="knob"
        role="slider"
        aria-label={name}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(4))}
        aria-valuetext={format(value)}
        aria-description={lockDescription(locked)}
        tabIndex={0}
        title={title}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, x: e.clientX, value: normalized, moved: false };
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start) return;
          const deltaY = start.y - e.clientY, deltaX = e.clientX - start.x;
          if (!start.moved) {
            if (Math.hypot(deltaX, deltaY) < 2) return;
            start.moved = true;
            onEdit?.();
          }
          change(start.value + (deltaY + deltaX * .5) / (e.shiftKey ? 1800 : 180));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onContextMenu={menu.onContextMenu}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "F2") {
            e.preventDefault();
            beginEntry();
            return;
          }
          if (
            [
              "ArrowUp",
              "ArrowRight",
              "ArrowDown",
              "ArrowLeft",
              "Home",
              "End",
            ].includes(e.key)
          ) {
            e.preventDefault(); if (!e.repeat) onEdit?.();
            if (e.key === "Home") onChange(min);
            else if (e.key === "End") onChange(max);
            else
              change(
                normalized +
                  (["ArrowUp", "ArrowRight"].includes(e.key) ? 1 : -1) *
                    (e.shiftKey ? 0.001 : 0.01),
              );
          }
        }}
      >
        <svg viewBox="0 0 64 64" className="knob-ring">
          <path
            d="M 13.6 50.4 A 26 26 0 1 1 50.4 50.4"
            className="knob-track"
          />
          <path
            d="M 13.6 50.4 A 26 26 0 1 1 50.4 50.4"
            className="knob-progress"
            pathLength="100"
            strokeDasharray={`${clamp(normalized, 0, 1) * 100} 100`}
          />

        </svg>
        <ModulationOverlay id={parameterId} base={value} scale={scale} kind="knob" format={format} baseTitle={title}/>
        <span className="knob-cap">
          <i style={{ transform: `rotate(${angle}deg)` }} />
        </span>
        {minLabel && <small className="knob-min">{minLabel}</small>}
        {maxLabel && <small className="knob-max">{maxLabel}</small>}
      </div>
      <span className="knob-label">{label}</span>
      <div className="knob-value">
        {text === null ? <output className="knob-readout" title={`${name}: Wert eingeben`} onClick={beginEntry}>{format(value)}</output> : <span className="knob-entry">
          <input
            aria-label={unit ? `${name} (${unit})` : name}
            aria-description={lockDescription(locked)}
            inputMode="decimal"
            value={text}
            ref={(input) => { if (input && document.activeElement !== input) { input.focus(); input.select(); } }}
            onChange={(e) => setText(e.target.value)}
            onBlur={commitEntry}
            onKeyDown={(e) => {
              if (e.key !== "Escape" && e.key !== "Enter") return;
              e.preventDefault();
              e.stopPropagation();
              cancel.current = e.key === "Escape";
              dial.current?.focus({ preventScroll: true });
            }}
          />
          {unit && <span aria-hidden="true">{unit}</span>}
        </span>}
      </div>
    </div>
  );
}
/** Shared geometry keeps the filter and amplifier envelope views identical.
 * The amplifier adds its hold after the attack. Its release runs in decibels
 * (ampEnvelope): the view draws the course of that fade from the sustain
 * level down, so the straight setting stays a straight line and the curves
 * read as they sound. */
export function EnvelopeGraph({
  env,
  kind,
  curves = { attack: 0, decay: 0, release: 0 },
  hold = 0,
  parameterIds,
}: {
  env: Envelope;
  parameterIds?: Partial<Record<keyof Envelope | "hold", Param | readonly Param[]>>;
  kind: "amp" | "filter";
  curves?: { attack: number; decay: number; release: number };
  /** Amplifier hold in seconds (its lowest setting, up to 1.1 ms, is off). */
  hold?: number;
}) {
  const held = hold > .0011 ? hold : 0;
  const sustained = Math.max(.15, (env.attack + held + env.decay + env.release) * .25);
  const releaseAt = env.attack + held + env.decay + sustained, total = releaseAt + env.release;
  const x = (time: number) => 29 + time / total * 265, y = (value: number) => 70 - value * 60;
  const points = [`M${x(0)},${y(0)}`];
  let from = 0;
  [env.attack, held, env.decay, sustained, env.release].forEach((duration, phase) => {
    if (duration <= 0) return;
    for (let i = 1; i <= 48; i++) {
      const t = i / 48;
      const value = phase === 0 ? filterCurve(t, curves.attack)
        : phase === 1 ? 1
        : phase === 2 ? 1 + (env.sustain - 1) * filterCurve(t, curves.decay)
        : phase === 3 ? env.sustain : env.sustain * (1 - filterCurve(t, curves.release));
      points.push(`L${x(from + duration * t).toFixed(3)},${y(value).toFixed(3)}`);
    }
    from += duration;
  });
  return <div className={`envelope-graph adsr-envelope-graph ${kind}`}>
    <svg viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label={`Normierte ${kind === "amp" ? "Amplifier" : "Filter"}-ADSR 0 bis 100 Prozent: Attack ${formatTime(env.attack)}, Decay ${formatTime(env.decay)}, Sustain ${percent(env.sustain)}, Release ${formatTime(env.release)}.`}>
      {[0, .5, 1].map((v) => <g key={v}>
        <line x1="29" x2="294" y1={y(v)} y2={y(v)} stroke="currentColor" opacity=".15" strokeDasharray="2 3" />
        <text className="adsr-envelope-axis" x="23" y={y(v) + 3} textAnchor="end">{v * 100}%</text>
      </g>)}
      {[env.attack, ...(held ? [env.attack + held] : []), env.attack + held + env.decay, releaseAt].map((t) => <line key={t} x1={x(t)} x2={x(t)} y1="10" y2="70" stroke="currentColor" opacity=".15" />)}
      <path d={points.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="adsr-envelope-values">
      <LockValueLabel parameterId={parameterIds?.attack}>A {formatTime(env.attack)}</LockValueLabel>
      {held > 0 && <LockValueLabel parameterId={parameterIds?.hold}>H {formatTime(held)}</LockValueLabel>}
      <LockValueLabel parameterId={parameterIds?.decay}>D {formatTime(env.decay)}</LockValueLabel>
      <LockValueLabel parameterId={parameterIds?.sustain}>S {percent(env.sustain)}</LockValueLabel>
      <LockValueLabel parameterId={parameterIds?.release}>R {formatTime(env.release)}</LockValueLabel>
    </div>
  </div>;
}
export function Waveform({
  patch,
  compact = false,
  pulseWidth,
}: {
  patch: Patch;
  compact?: boolean;
  /** Duty cycle for the square wave (0–1); omitted draws 50 %. */
  pulseWidth?: number;
}) {
  const table = useWavetable(patch.engine === "wavetable" ? patch.wtTable : null);
  const own = table && ownWave(table, patch, 241);
  const spectrum = (() => {
    if (patch.engine === "wavetable" && !patch.wtTable)
      return wavetableSpectrum(
        patch.wavetable,
        patch.shape,
        patch.wtWarp,
        patch.wtFormant,
        patch.brightness,
      );
    if (patch.engine !== "additive") return null;
    const real = new Float32Array(33), imag = new Float32Array(33);
    for (let n = 1; n <= Math.round(patch.harmonics); n++) {
      const peak = Math.exp(-(((n - patch.spectralPeak) / 2) ** 2));
      imag[n] =
        Math.pow(n, -(2.5 - patch.brightness * 2 - patch.spectralTilt)) *
        (1 - patch.shape * 0.8 + (n % 2 ? patch.shape * 0.8 : 0)) *
        (1 + peak * patch.spectralResonance * 5);
    }
    return { real, imag };
  })();
  const points = Array.from({ length: 241 }, (_, i) => {
    const t = (i / 240) * 4 * Math.PI;
    let value = 0;
    if (patch.engine === "wavetable" && patch.wtTable) value = own?.[i] ?? 0;
    else if (patch.engine === "fm") {
      const a = FM_ALGORITHMS.find((a) => a.id === patch.fmAlgorithm)!;
      const signals = [0, 0, 0];
      for (let op = 3; op >= 1; op--) {
        const ratio = patch[`fm${op}Ratio` as "fm1Ratio"];
        const depth = a.edges.filter((edge) => edge[1] === op).reduce((sum, [source, , key]) => sum + signals[source - 1] * patch[key], 0);
        signals[op - 1] = Math.sin(t * ratio + depth) * patch[`fm${op}Level` as "fm1Level"];
      }
      value = a.out.reduce((sum, op) => sum + signals[op - 1], 0) / a.out.length;
    }
    else if (patch.engine === "ring")
      value = Math.sin(t) * Math.sin(t * patch.fmRatio);
    else if (spectrum) {
      let energy = 0;
      for (let n = 1; n < spectrum.imag.length; n++) {
        const phase = t * n * (patch.engine === "additive"
          ? Math.sqrt(1 + patch.inharmonicity * n * n)
          : 1);
        value +=
          Math.sin(phase) * spectrum.imag[n] +
          Math.cos(phase) * spectrum.real[n];
        energy += Math.abs(spectrum.imag[n]) + Math.abs(spectrum.real[n]);
      }
      value /= Math.max(1, energy * 0.5);
    } else if (patch.engine === "granular")
      value =
        Math.sin(t * 4) * Math.sin(t * 0.5) * 0.8 + Math.sin(t * 17) * 0.15;
    else if (patch.engine === "physical") {
      const bow = patch.excitation === "bow";
      value = (Math.sin(t * 3) +
        Math.sin(t * 11) * (bow ? 0.12 : patch.brightness * 0.5) *
        (patch.excitation === "pick" ? Math.sin(patch.pluckPosition * Math.PI * 11) : 1)) *
        Math.exp(-i / (bow ? 300 : 70 + patch.stringDecay * 20));
    } else if (patch.engine === "sampler")
      value =
        Math.sin(t * 2 + 0.8 * Math.sin(t * 0.7)) * 0.7 + Math.sin(t * 7) * 0.2;
    else
      value =
        patch.wave === "sine"
          ? Math.sin(t)
          : patch.wave === "square"
            ? ((t / (2 * Math.PI)) % 1) < (pulseWidth ?? .5)
              ? 0.7
              : -0.7
            : patch.wave === "triangle"
              ? (Math.asin(Math.sin(t)) * 2) / Math.PI
              : ((t / (2 * Math.PI)) % 1) * 2 - 1;
    return `${i},${35 - value * 24}`;
  }).join(" ");
  return (
    <svg
      className={`waveform ${compact ? "compact" : ""}`}
      viewBox="0 0 240 70"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <line
        x1="0"
        x2="240"
        y1="35"
        y2="35"
        stroke="currentColor"
        opacity=".13"
      />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
export function Scope({
  analyser,
  active,
}: {
  analyser?: AnalyserNode;
  active: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const el = canvas.current;
      if (!el) return;
      const rect = el.getBoundingClientRect(),
        dpr = window.devicePixelRatio || 1;
      const w = Math.round(rect.width * dpr),
        h = Math.round(rect.height * dpr);
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      const ctx = el.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "#303432";
      ctx.lineWidth = dpr;
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(0, (h * i) / 4);
        ctx.lineTo(w, (h * i) / 4);
        ctx.stroke();
      }
      const data = new Float32Array(analyser?.fftSize || 2048);
      if (analyser && active) analyser.getFloatTimeDomainData(data);
      ctx.strokeStyle = "#a8bca2";
      ctx.lineWidth = 1.2 * dpr;
      ctx.beginPath();
      for (let i = 0; i < 512; i++) {
        const x = (i / 511) * w,
          y = h / 2 + (data[i * 2] || 0) * h * 1.5;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      if (active) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [analyser, active]);
  return (
    <canvas
      ref={canvas}
      className="scope"
      aria-label="Live-Oszilloskop des Master-Ausgangs"
    />
  );
}
/** A button of the keyboard bar that opens its settings right above it. */
export function KeyboardPanel({ button, on, title, label, disabled = false, children }: {
  button: string;
  on: boolean;
  title: string;
  /** Names the opened panel. */
  label: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Fixed above the button: the keyboard bar clips what overflows it.
  const [place, setPlace] = useState<{ left: number; bottom: number }>({ left: 0, bottom: 0 });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  return <div className="chord-input" ref={root}>
    <button type="button" className={`small-button ${on ? "on" : ""}`} aria-expanded={open && !disabled} title={title} disabled={disabled}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        setPlace({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 320)), bottom: window.innerHeight - rect.top + 6 });
        setOpen(!open);
      }}>{button}</button>
    {open && !disabled && <div className="chord-input-panel" role="group" aria-label={label} style={{ left: place.left, bottom: place.bottom }}>{children}</div>}
  </div>;
}
export function Keyboard({
  active,
  compact,
  onToggleCompact,
  onDown,
  onUp,
  octave,
  setOctave,
  hold,
  onHold,
  chord,
  scale,
  scaleControls,
  steps,
  pages,
  onSteps,
  stepsHint,
}: {
  /** The track's step sequencer, shown in place of the keys. */
  steps?: ReactNode;
  /** Its page buttons. */
  pages?: ReactNode;
  onSteps: () => void;
  /** Why the keys cannot turn into steps right now. */
  stepsHint?: string;
  hold: boolean;
  onHold: () => void;
  /** The chord mode controls (see ChordInput). */
  chord?: ReactNode;
  /** Marks the keys of this scale; the others play a neighbour (see expandKey). */
  scale?: ScaleConfig;
  scaleControls?: ReactNode;
  active: Set<number>;
  compact: boolean;
  onToggleCompact: () => void;
  onDown: (note: number) => void;
  onUp: (note: number) => void;
  octave: number;
  setOctave: (n: number) => void;
}) {
  const octaveCount = KEYBOARD_OCTAVES;
  // `octave` is where the computer keys start; the keyboard shows it from
  // its first key up to KEYBOARD_VIEW_MAX, above that its highest octaves.
  const view = Math.min(octave, KEYBOARD_VIEW_MAX);
  const notes = Array.from(
      { length: octaveCount * 12 + 1 },
      (_, i) => view * 12 + i,
    ),
    whites = notes.filter((n) => ![1, 3, 6, 8, 10].includes(n % 12)),
    keysFrom = whites.indexOf(octave * 12),
    held = useRef(new Set<number>()),
    // The latest callback: the parent passes a new function on every render,
    // and a render (e.g. the pressed key itself) must not release held notes.
    onUpRef = useRef(onUp);
  onUpRef.current = onUp;
  const releaseAll = useCallback(() => {
    for (const n of held.current) onUpRef.current(n);
    held.current.clear();
  }, []);
  useEffect(() => {
    window.addEventListener("pointerup", releaseAll);
    window.addEventListener("blur", releaseAll);
    return () => {
      window.removeEventListener("pointerup", releaseAll);
      window.removeEventListener("blur", releaseAll);
      releaseAll();
    };
  }, [releaseAll]);
  // Another octave shows other keys: what was held there is released.
  useEffect(() => releaseAll, [releaseAll, view, octaveCount]);
  const down = (note: number) => {
    if (!held.current.has(note)) {
      held.current.add(note);
      onDown(note);
    }
  };
  const up = (note: number) => {
    if (held.current.has(note)) {
      held.current.delete(note);
      onUp(note);
    }
  };
  return (
    <div className={`keyboard-section ${steps ? "keyboard-steps" : compact ? "keyboard-compact" : ""}`}>
      <div className="keyboard-controls">
        <span className="eyebrow">{octaveCount} OCTAVES</span>
        <div className="octave-buttons">
          <button
            className={steps ? "on" : ""}
            aria-label="Keyboard als Step-Sequencer"
            aria-pressed={!!steps}
            title={stepsHint ?? (steps ? "Wieder die Tasten zeigen" : "Keyboard als Step-Sequencer des aktiven Tracks zeigen")}
            disabled={!!stepsHint}
            onClick={onSteps}
          >
            <Layers3 size={11} />
          </button>
          <button
            aria-label="Oktave tiefer"
            title={octave > KEYBOARD_VIEW_MAX ? "Computertasten eine Oktave tiefer (Q)" : "Oktave tiefer (Q)"}
            disabled={octave <= KEYBOARD_OCTAVE_MIN}
            onClick={() => setOctave(Math.max(KEYBOARD_OCTAVE_MIN, octave - 1))}
          >
            −
          </button>
          <span title="Computertasten ab Y">{noteName(octave * 12)}</span>
          <button
            aria-label="Oktave höher"
            title={octave >= KEYBOARD_VIEW_MAX ? "Computertasten eine Oktave höher (W) – die Tastatur zeigt schon ihren höchsten Bereich" : "Oktave höher (W)"}
            disabled={octave >= KEYBOARD_OCTAVE_MAX}
            onClick={() => setOctave(Math.min(KEYBOARD_OCTAVE_MAX, octave + 1))}
          >
            +
          </button>
        </div>
        <div className="keyboard-options">
        {chord}
        {scaleControls}
        <button className={`keyboard-hold small-button ${hold ? "on" : ""}`} aria-pressed={hold} title="Hold: gespielte Noten halten · Erneut drücken zum Loslassen" onClick={onHold}>HOLD</button>
        {!steps && <button className="keyboard-height small-button" aria-pressed={compact} title="Keyboard-Höhe halbieren" onClick={onToggleCompact}>{compact ? "100 %" : "50 %"}</button>}
        </div>
        {steps && pages}
      </div>
      {steps || <div
        className="keyboard"
        onPointerLeave={() => {
          for (const n of held.current) onUp(n);
          held.current.clear();
        }}
      >
        {whites.map((note, i) => (
          <button
            key={note}
            className={`piano-key white ${scaleKeyClass(note, scale)} ${active.has(note) ? "pressed" : ""}`}
            aria-label={`Play ${noteName(note)}`}
            onPointerDown={(e) => {
              e.preventDefault();
              down(note);
            }}
            onPointerEnter={(e) => {
              if (e.buttons === 1) down(note);
            }}
            onPointerLeave={() => up(note)}
          >
            <span>{i === 0 || note % 12 === 0 ? noteName(note) : ""}</span>
            {i >= keysFrom && i < keysFrom + 10 && (
              <small>{["Y", "X", "C", "V", "B", "N", "M", ",", ".", "-"][i - keysFrom]}</small>
            )}
          </button>
        ))}
        {notes
          .filter((n) => [1, 3, 6, 8, 10].includes(n % 12))
          .map((note) => {
            const left =
              (whites.filter((n) => n < note).length / whites.length) * 100;
            return (
              <button
                key={note}
                className={`piano-key black ${scaleKeyClass(note, scale)} ${active.has(note) ? "pressed" : ""}`}
                style={{ left: `${left}%`, width: `${65 / whites.length}%` }}
                aria-label={`Play ${noteName(note)}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  down(note);
                }}
                onPointerEnter={(e) => {
                  if (e.buttons === 1) down(note);
                }}
                onPointerLeave={() => up(note)}
              />
            );
          })}
      </div>}
    </div>
  );
}
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
  closeOnBackdrop = true,
  onDragOver,
  onDrop,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Off while a click beside the dialog is likely a slip, such as between
   * the dialog and a window it has opened. */
  closeOnBackdrop?: boolean;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>(
      "button,input,select",
    );
    first?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input,select,textarea,[tabindex="0"]',
        )].filter(item => item.tabIndex >= 0 && !item.matches(":disabled") && item.getClientRects().length > 0);
        const first = items[0],
          last = items[items.length - 1];
        if (!ref.current.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
      before?.focus();
    };
  }, [onClose]);
  return (
    <div
      className="modal-overlay"
      onDragOver={onDragOver}
      onDrop={onDrop}
      onPointerDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        ref={ref}
      >
        <header>
          <div>
            <span className="eyebrow">PHASE / STUDIO</span>
            <h2 id="modal-title">{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton label="Schließen" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </header>
        {children}
      </div>
    </div>
  );
}
export function LevelMeter({ analyser }: { analyser?: AnalyserNode }) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!analyser) {
      setLevel(0);
      return;
    }
    const data = new Float32Array(analyser.fftSize);
    const id = window.setInterval(() => {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const n of data) sum += n * n;
      setLevel(Math.min(1, Math.sqrt(sum / data.length) * 5));
    }, 70);
    return () => clearInterval(id);
  }, [analyser]);
  return (
    <div className="level-meter" aria-label="Master-Pegel">
      {Array.from({ length: 24 }, (_, i) => (
        <i
          key={i}
          style={
            {
              "--meter-color":
                i > 20 ? "#e0a184" : i > 16 ? "#c4c090" : "#a4bd9e",
              opacity: level > i / 24 ? 1 : 0.15,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
