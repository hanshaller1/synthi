import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { STEP_LENGTHS, clamp, nearestStepLength, stepCountLabel, stepLengthLabel } from "./model";

/** What was typed as a length in steps: 3,5 or 11 (steps), 1/64 or 1/8.
 * (dotted) as a share of a bar, max or ∞; undefined if it is none. */
function parseLength(text: string, division: number): number | "max" | undefined {
  const t = text.trim().toLowerCase().replace(",", ".");
  if (/^(max|∞|inf)/.test(t)) return "max";
  const share = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*([.·])?$/.exec(t);
  if (share) {
    const steps = (+share[1] / +share[2]) * division * (share[3] ? 1.5 : 1);
    return steps > 0 && Number.isFinite(steps) ? steps : undefined;
  }
  const steps = parseFloat(t);
  return steps > 0 ? steps : undefined;
}

/** LENGTH of a trig as a drag field, finely graded (STEP_LENGTHS, then ∞):
 * hold and drag up or down (Shift: slower), ↑ ↓ step, click to type. */
export function LengthField({ span, endless, division, allowEndless, disabled, onChange }: {
  span: number;
  endless: boolean;
  division: number;
  /** ∞ (MAX) is offered: not on lock trigs. */
  allowEndless: boolean;
  disabled?: boolean;
  onChange: (span: number | "max") => void;
}) {
  const infinite = endless && allowEndless;
  const last = STEP_LENGTHS.length - (allowEndless ? 0 : 1);
  const index = infinite ? STEP_LENGTHS.length : STEP_LENGTHS.indexOf(nearestStepLength(span));
  const label = infinite ? "∞" : stepLengthLabel(span, division);
  const [text, setText] = useState(label);
  // `typed`: the text was edited since focus; else it follows the value.
  const editing = useRef(false), typed = useRef(false), input = useRef<HTMLInputElement>(null);
  const drag = useRef<{ y: number; index: number; moved: boolean } | null>(null), dragged = useRef(false);
  // The list of every length, opened by a click (above the field if there is no room below).
  const [open, setOpen] = useState<"below" | "above" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
  }, [open, index]);
  const show = () => {
    const rect = input.current!.getBoundingClientRect();
    setOpen(window.innerHeight - rect.bottom > 240 ? "below" : "above");
  };
  useEffect(() => {
    if (typed.current) return;
    setText(label);
    if (editing.current) requestAnimationFrame(() => { if (document.activeElement === input.current) input.current?.select(); });
  }, [label]);
  const choose = (at: number) => {
    const i = clamp(Math.round(at), 0, last);
    if (i === index) return;
    onChange(i === STEP_LENGTHS.length ? "max" : STEP_LENGTHS[i]);
  };
  const commit = () => {
    editing.current = false;
    setOpen(null);
    const edited = typed.current;
    typed.current = false;
    setText(label);
    if (!edited) return;
    const value = parseLength(text, division);
    if (value === "max") { if (allowEndless && !infinite) onChange("max"); return; }
    if (value === undefined) return;
    const next = nearestStepLength(value);
    if (infinite || next !== span) onChange(next);
  };
  const title = `${infinite ? "∞ hält bis zum nächsten spielenden Trig oder bis Stop" : `${label} = ${stepCountLabel(span)}`}`
    + ` · Ziehen (hoch/runter): Länge ändern · Shift: fein · ↑ ↓: nächster Wert`
    + ` · Klicken: Liste, oder eingeben, z. B. 3,5 oder 11 (Steps), 1/64, 1/8. (punktiert)${allowEndless ? " oder max" : ""}`;
  return <span className={`select-wrap length-field ${disabled ? "disabled" : ""}`} title={title}
    onPointerDown={(e) => {
      dragged.current = false;
      if (disabled || e.button !== 0 || (e.target === input.current && editing.current) || list.current?.contains(e.target as Node)) return;
      drag.current = { y: e.clientY, index, moved: false };
      // Holds the pointer from the start: a quick drag leaves the field at once.
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={(e) => {
      const d = drag.current;
      if (!d || !e.buttons) return;
      if (!d.moved && Math.abs(e.clientY - d.y) < 3) return;
      if (!d.moved) { d.moved = dragged.current = true; input.current?.blur(); }
      // One length per 5 px, per 14 px with Shift.
      choose(d.index + (d.y - e.clientY) / (e.shiftKey ? 14 : 5));
    }}
    // After a drag the field lets go of the focus.
    onPointerUp={() => { if (drag.current?.moved) input.current?.blur(); drag.current = null; }}
    // The click that ends a drag must not reach the LENGTH label, which
    // would focus the field again.
    onClickCapture={(e) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); dragged.current = false; } }}
    // A click without a drag: typing and the list (the label must not pass it on).
    onClick={(e) => {
      if (disabled || list.current?.contains(e.target as Node)) return;
      e.preventDefault();
      if (!editing.current) input.current?.focus();
      if (!open) show();
    }}
    onPointerCancel={() => { drag.current = null; }}
    onLostPointerCapture={() => { drag.current = null; }}>
    <input ref={input} type="text" aria-label="Step length" aria-valuetext={infinite ? "unendlich" : stepCountLabel(span)}
      disabled={disabled} value={text} spellCheck={false}
      onFocus={(e) => { editing.current = true; typed.current = false; e.target.select(); }}
      // The field takes the focus on a click, not when a drag starts.
      onMouseDown={(e) => { if (!editing.current) e.preventDefault(); }}
      onChange={(e) => { typed.current = true; setText(e.target.value); }} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); typed.current = false; e.currentTarget.blur(); }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          typed.current = false;
          choose(index + (e.key === "ArrowUp" ? 1 : -1));
        }
      }} />
    <ChevronsUpDown size={12} />
    {open && <div ref={list} className={`length-list ${open}`} role="listbox" aria-label="Step-Längen">
      {[...STEP_LENGTHS, ...(allowEndless ? [Infinity] : [])].map((v, i) => {
        const text = v === Infinity ? "∞" : stepLengthLabel(v, division);
        return <div key={v} role="option" aria-selected={i === index} className={text.includes("/") || v === Infinity ? "mark" : undefined}
          title={v === Infinity ? "Hält bis zum nächsten spielenden Trig oder bis Stop" : stepCountLabel(v)}
          // Keeps the focus in the field; the click picks the length.
          onMouseDown={(e) => e.preventDefault()}
          // preventDefault: the LENGTH label would pass the click on to the field.
          onClick={(e) => { e.preventDefault(); typed.current = false; choose(i); input.current?.blur(); }}>{text}</div>;
      })}
    </div>}
  </span>;
}
