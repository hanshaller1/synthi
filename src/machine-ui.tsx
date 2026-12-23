import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { Disclosure, IconButton, Select, formatHz, formatTime, percent } from "./components";
import type { KnobUnits } from "./components";
import { KICK_CONTROLS, isKickParameter } from "./kick-config";
import { SNARE_CONTROLS, isSnareParameter } from "./snare-config";
import { HAT_CONTROLS, isHatParameter } from "./hat-config";
import { ELEKTRON_CONTROLS, isElektronParameter, twinImportedIndex } from "./elektron-config";
import { isTwinLoop } from "./elektron-syntakt";
import { TECH_IMPORTED_INDEX, TECH_SAMPLE_GROUPS } from "./tech-kick";
import { oneShotDecay } from "./elektron-controls";
import { DN_TONE_RATIO_SERIES } from "./elektron-digitone";
import { inactiveControls } from "./machine-layouts";
import { clamp } from "./model";
import type { MidiTarget, Param, Patch } from "./model";
import { OWN_PREFIX } from "./project-samples";
import type { SampleMenuProps } from "./sample-actions";

/** Shared building blocks for the LKTRN and DN II machine editors. */
export type KnobFn = (key: Param, label: string, format?: (v: number) => string, log?: boolean,
  step?: number, description?: string) => ReactNode;
export type MachineEditor = Partial<SampleMenuProps> & {
  patch: Patch;
  onParam: (key: Param, value: number) => void;
  onCheckpoint: () => void;
  onLearn: (key: MidiTarget) => void;
  knob: KnobFn;
};
type ControlDef = { label: string; range: readonly [number, number, number]; unit?: string; options?: readonly string[]; order?: readonly number[]; hint?: string };

/** A grid cell: a parameter, an optional short label for the panel and an
 * optional full name that replaces the control's label in the tooltip. */
export type Cell = Param | readonly [Param, string] | readonly [Param, string, string];
export type Group = { title?: string; cells: readonly Cell[]; graph?: ReactNode };
export type Section = { title: string; groups: readonly Group[]; note?: string };

/** Choices up to this size are stepped encoders; longer lists stay menus. */
const STEPPED_LIMIT = 12;
const usesChoiceCell = (id: Param, def: ControlDef | undefined) =>
  isTwinLoop(id) || (def?.options?.length ?? 0) > STEPPED_LIMIT;

export function controlDef(id: Param): ControlDef | undefined {
  if (isKickParameter(id)) return KICK_CONTROLS[id];
  if (isSnareParameter(id)) return SNARE_CONTROLS[id];
  if (isHatParameter(id)) return HAT_CONTROLS[id];
  if (isElektronParameter(id)) return ELEKTRON_CONTROLS[id];
  return undefined;
}

const infinite = { text: "∞", value: 127, aliases: ["inf", "unendlich"] };
const noteHold = { text: "Note", value: 127, aliases: ["note", "gate"] };
const holdTime = (v: number) => .001 * 4700 ** (v / 126) - .001;
/** Number entry for raw 0–127 controls that show a time: they take seconds
 * (or ms) and the named end value, as their readout shows them. */
export function controlEntry(id: Param): KnobUnits | undefined {
  switch (id) {
    case "ddBodyDecay": case "ddNoiseDecay": case "utNoiseDecay":
      return { unit: "s", toUnit: oneShotDecay, fromUnit: (s) => clamp(126 * Math.log(Math.max(s, 1e-6) / .008) / Math.log(680), 0, 126), limit: infinite };
    case "wtNoiseHold":
      return { unit: "s", toUnit: holdTime, fromUnit: (s) => clamp(126 * Math.log(Math.max(s, 0) / .001 + 1) / Math.log(4700), 0, 126), limit: noteHold };
  }
  return undefined;
}

const signed = (text: string, value: number) => (value > 0.0005 ? "+" : "") + text;
/** Musical units for every machine parameter. Raw 0–127 controls show their
 * time when the DSP maps them to a time, so the value reads as heard. */
export function controlFormat(id: Param): (v: number) => string {
  const def = controlDef(id);
  if (!def) return percent;
  if (def.options) return (v) => def.options![Math.round(v)] ?? String(Math.round(v));
  switch (id) {
    case "ddBodyDecay": case "ddNoiseDecay": case "utNoiseDecay":
      return (v) => v >= 127 ? "∞" : formatTime(oneShotDecay(v));
    case "twDecay1": case "twDecay2": return (v) => v >= def.range[1] ? "∞" : formatTime(v);
    case "tkSampleHp": return (v) => v <= 20.01 ? "Off" : formatHz(v);
    case "rsFilterRange": return (v) => signed(`${v.toFixed(1)} oct`, v);
    case "acVibRate": return (v) => `${v.toFixed(1)} Hz`;
    case "acLip": return (v) => signed(`${(v * 12).toFixed(1)} st`, v);
    case "kyTremRate": return (v) => `${v.toFixed(1)} Hz`;
    case "kyRotor": return (v) => v <= .02 ? "Stop" : Math.abs(v - 1) <= .02 ? "Slow" : v >= 1.98 ? "Fast"
      : v < 1 ? `Stop → Slow ${Math.round(v * 100)} %` : `Slow → Fast ${Math.round((v - 1) * 100)} %`;
    case "kyDb1": case "kyDb2": case "kyDb3": case "kyDb4": case "kyDb5": case "kyDb6": case "kyDb7": case "kyDb8": case "kyDb9":
      return (v) => Math.abs(v - Math.round(v)) < .05 ? String(Math.round(v)) : v.toFixed(1);
    case "wtNoiseHold": return (v) => v >= 127 ? "Note" : formatTime(holdTime(v));
    case "ddPhaseC": return (v) => v >= 91 ? "Free" : `${Math.round(v)}°`;
    case "dtRatioB1": case "dtRatioB2": return (v) => v <= 0 ? "Macro" : `${v.toFixed(2)}×`;
    case "dtRatioB": return (v) => {
      const combined = Math.round(v / 127 * 440);
      const b1 = DN_TONE_RATIO_SERIES[Math.floor(combined / 21)] ?? 16, b2 = DN_TONE_RATIO_SERIES[combined % 21];
      return `${b1} · ${b2}`;
    };
    case "dtMix": return (v) => signed(String(Math.round(v)), v);
    case "dtHarm": return (v) => signed(String(Math.round(v)), v);
  }
  const [min] = def.range;
  switch (def.unit) {
    case "time": return formatTime;
    case "hz": return formatHz;
    case "st": return (v) => signed(`${v.toFixed(1)} st`, v);
    case "ratio": return (v) => `${v.toFixed(2)}×`;
    case "phase": return (v) => `${Math.round(v * 360)}°`;
    case "number": return (v) => v.toFixed(0);
    case "cents": return (v) => `${v.toFixed(1)} ct`;
    case "bits": return (v) => `${Math.round(v)} bit`;
    case "db": return (v) => signed(`${v.toFixed(1)} dB`, v);
  }
  return min < 0 ? (v) => signed(percent(v), v) : percent;
}

const cellParts = (cell: Cell) => typeof cell === "string" ? [cell, undefined, undefined] as const : [cell[0], cell[1], cell[2]] as const;

function MachineSelectOptions({ id, patch, hideImport }: { id: Param; patch: Patch; hideImport?: boolean }) {
  const def = controlDef(id);
  // Tech Kick samples: grouped by kind; the menu values stay the stored choices.
  if (id === "tkSample") return <>
    {TECH_SAMPLE_GROUPS.map(([kind, choices]) => <optgroup key={kind} label={kind}>
      {choices.map((value) => <option key={value} value={value}>{def?.options?.[value]}</option>)}
    </optgroup>)}
    {!hideImport && <optgroup label="Import"><option value={TECH_IMPORTED_INDEX}>{patch.techSampleName ? `Imported · ${patch.techSampleName}` : "Imported sample"}</option></optgroup>}
  </>;
  const imported = id === "twSample1" ? patch.twinSampleName1 : id === "twSample2" ? patch.twinSampleName2 : "";
  return <>{menuOrder(def).map((value) => hideImport && value === twinImportedIndex ? null : <option key={value} value={value}>
    {imported && value === twinImportedIndex ? `Imported · ${imported}` : def?.options?.[value]}
  </option>)}</>;
}
/** The options of a menu from top to bottom. */
const menuOrder = (def: ControlDef | undefined): readonly number[] => def?.order ?? def?.options?.map((_, value) => value) ?? [];

/** Full-width menu for long option lists (chords, chip waves, samples). */
export function ChoiceCell({ id, label, editor, className = "" }: { id: Param; label?: string; editor: MachineEditor; className?: string }) {
  const def = controlDef(id);
  const full = def?.label ?? id;
  const slot = id === "twSample1" ? 1 : id === "twSample2" ? 2 : undefined;
  const engine = id === "tkSample" ? "techKick" : slot ? "twinshot" : undefined;
  const imported = engine === "techKick" ? TECH_IMPORTED_INDEX : twinImportedIndex;
  const p = editor.patch, value = Math.round(p[id] ?? 0);
  const payload = engine === "techKick" ? p.techSample : slot === 1 ? p.twinSample1 : p.twinSample2;
  const own = engine ? editor.ownSamples?.filter(sample => sample.engines.includes(engine)) ?? [] : [];
  const ownPayload = own.find(sample => sample.audio === payload);
  const playing = value === imported ? ownPayload : undefined;
  const pick = (next: string) => {
    if (next.startsWith(OWN_PREFIX)) {
      const sample = own.find(sample => OWN_PREFIX + sample.audio === next);
      if (sample) editor.onOwnSample?.(sample, slot);
    } else {
      if (engine) editor.cancelSample?.(slot);
      editor.onCheckpoint();
      editor.onParam(id, +next);
    }
  };
  const select = <Select label={full} parameterId={id} hasLockLabel showModulation value={value}
    onLearn={() => editor.onLearn(id)} onChange={pick}>
    {own.length > 0 && <optgroup label="Eigene">
      {own.map(sample => <option key={sample.audio} value={sample === playing ? imported : OWN_PREFIX + sample.audio}>{sample.name}</option>)}
    </optgroup>}
    <MachineSelectOptions id={id} patch={p} hideImport={!!ownPayload} />
  </Select>;
  const order = engine === "techKick" ? TECH_SAMPLE_GROUPS.flatMap(([, choices]) => choices.map(String))
    : slot ? def?.options?.slice(0, twinImportedIndex).map((_, index) => String(index)) ?? [] : [];
  return <div className={`choice-cell ${className}`}>
    <span>{label ?? full}</span>
    {engine ? <ListStepper label={full} current={playing ? OWN_PREFIX + playing.audio : String(value)}
      values={[...own.map(sample => OWN_PREFIX + sample.audio), ...order]} pending={() => editor.pendingSample?.(slot)} onPick={pick}>
      {select}
      {playing && <IconButton label={`„${playing.name}“ aus dem Menü dieser Engine entfernen`}
        onClick={() => editor.onRemoveOwnSample?.(playing, engine)}><Trash2 size={12} /></IconButton>}
    </ListStepper> : select}
  </div>;
}

function MachineCell({ cell, editor }: { cell: Cell; editor: MachineEditor }) {
  const [id, short, named] = cellParts(cell);
  const def = controlDef(id);
  const full = named ?? def?.label ?? id;
  const [min, max] = def?.range ?? [0, 1];
  const discrete = def?.options || def?.unit === "number" || def?.unit === "bits";
  const description = def?.hint ? `${full} – ${def.hint}` : short && short !== full ? full : undefined;
  const control = usesChoiceCell(id, def) ? <ChoiceCell id={id} label={short} editor={editor} className="wide" />
    : editor.knob(id, short ?? full, controlFormat(id), !def?.options && min > 0 && max / min >= 100, discrete ? 1 : undefined, description);
  // A control that does nothing in the current setting stays in place, dimmed
  // and locked, instead of disappearing (inactiveControls).
  const why = inactiveControls(editor.patch).get(id);
  return why ? <div className="machine-cell-inactive" inert aria-disabled="true" aria-label={`${full}: ${why}`}>{control}</div> : <>{control}</>;
}

/** Cells per row and the width of a long menu, in encoder cells. */
const ROW_CELLS = 4;
const cellWidth = (cell: Cell) => {
  const [id] = cellParts(cell);
  return usesChoiceCell(id, controlDef(id)) ? 2 : 1;
};

/** Rows as the grid fills them. A knob left alone in the last row takes the
 * last knob of the row above with it (3 + 2 instead of 4 + 1). */
function gridRows(cells: readonly Cell[]) {
  const rows: Cell[][] = [];
  let used = ROW_CELLS;
  for (const cell of cells) {
    const width = cellWidth(cell);
    if (used + width > ROW_CELLS) { rows.push([]); used = 0; }
    rows[rows.length - 1].push(cell);
    used += width;
  }
  const last = rows[rows.length - 1], above = rows[rows.length - 2];
  const filled = (row: Cell[]) => row.reduce((sum, cell) => sum + cellWidth(cell), 0);
  if (above && last.length === 1 && cellWidth(last[0]) === 1 && filled(above) === ROW_CELLS && cellWidth(above[above.length - 1]) === 1)
    last.unshift(above.pop()!);
  return rows;
}

/** Four encoders per row; long menus span two cells. Short rows are centered
 * by an empty lead cell that also starts their row. */
export function ParamGrid({ cells, editor, className = "" }: { cells: readonly Cell[]; editor: MachineEditor; className?: string }) {
  return <div className={`machine-grid ${className}`}>
    {gridRows(cells).map((row) => {
      const free = ROW_CELLS - row.reduce((sum, cell) => sum + cellWidth(cell), 0);
      return <Fragment key={cellParts(row[0])[0]}>
        {free > 0 && <span className="machine-grid-lead" aria-hidden="true" style={{ gridColumn: `1 / span ${free}` }} />}
        {row.map((cell) => <MachineCell key={cellParts(cell)[0]} cell={cell} editor={editor} />)}
      </Fragment>;
    })}
  </div>;
}

export function GroupBlock({ group, editor }: { group: Group; editor: MachineEditor }) {
  return <div className="machine-group">
    {group.title && <div className="machine-group-title">{group.title}</div>}
    {group.graph}
    {group.cells.length > 0 && <ParamGrid cells={group.cells} editor={editor} />}
  </div>;
}

export function SectionBody({ section, editor }: { section: Section; editor: MachineEditor }) {
  return <>
    {section.groups.map((group, i) => <GroupBlock key={group.title ?? i} group={group} editor={editor} />)}
    {section.note && <p className="engine-hint">{section.note}</p>}
  </>;
}

/** One panel at a time: keeps dense sections inside the column height.
 * With `active` and `onActive` the caller owns the selected tab. */
export function Tabs({ tabs, label, initial = 0, active: controlled, onActive }: {
  tabs: readonly { title: string; content: ReactNode }[]; label: string; initial?: number;
  active?: number; onActive?: (index: number) => void;
}) {
  const [own, setOwn] = useState(initial);
  const active = controlled ?? own;
  const setActive = (index: number) => { setOwn(index); onActive?.(index); };
  const current = Math.min(active, tabs.length - 1);
  return <div className="section-tabs-block">
    <div className="section-tabs" role="tablist" aria-label={label} style={{ "--tab-count": tabs.length } as React.CSSProperties}>
      {tabs.map((tab, i) => <button type="button" role="tab" key={tab.title} aria-selected={i === current}
        className={i === current ? "active" : ""} onClick={() => setActive(i)}>{tab.title}</button>)}
    </div>
    <div className="section-tab-panel" role="tabpanel" aria-label={tabs[current].title}>{tabs[current].content}</div>
  </div>;
}
/** A tab's groups. Titled groups fold like the sections of the other
 * machines: all open in tall windows, only the first in short ones. */
export function TabGroups({ section, editor }: { section: Section; editor: MachineEditor }) {
  const roomy = roomyPanel();
  let titled = 0;
  return <>
    {section.groups.map((group, i) => {
      if (!group.title) return <GroupBlock key={i} group={group} editor={editor} />;
      const open = roomy || titled++ === 0;
      return <Disclosure key={`${section.title}-${group.title}`} title={group.title} className="machine-section" initiallyOpen={open}>
        <GroupBlock group={{ ...group, title: undefined }} editor={editor} />
      </Disclosure>;
    })}
    {section.note && <p className="engine-hint">{section.note}</p>}
  </>;
}
export function SectionTabs({ sections, label, editor, initial, active, onActive }: {
  sections: readonly Section[]; label: string; editor: MachineEditor; initial?: number; active?: number; onActive?: (index: number) => void;
}) {
  return <Tabs label={label} initial={initial} active={active} onActive={onActive}
    tabs={sections.map((section) => ({ title: section.title, content: <TabGroups section={section} editor={editor} /> }))} />;
}

/** Tall windows open every group; short ones only the first, so the column fits. */
export const roomyPanel = () => typeof window === "undefined" || window.matchMedia("(min-height: 861px)").matches;
export function SectionStack({ sections, editor }: { sections: readonly Section[]; editor: MachineEditor }) {
  const roomy = roomyPanel();
  return <>{sections.map((section, i) => <Disclosure key={section.title} title={section.title} className="machine-section" initiallyOpen={roomy || i === 0}>
    <SectionBody section={section} editor={editor} />
  </Disclosure>)}</>;
}

/** Machine menu with previous / next buttons for quick auditioning. */
export function MachineStepper({ id, label, editor }: { id: Param; label: string; editor: MachineEditor }) {
  const order = menuOrder(controlDef(id));
  const value = Math.round(editor.patch[id] ?? 0);
  const step = (delta: number) => { editor.onCheckpoint(); editor.onParam(id, order[(order.indexOf(value) + delta + order.length) % order.length] ?? 0); };
  return <div className="machine-stepper">
    <IconButton label={`${label}: vorherige`} onClick={() => step(-1)}><ChevronLeft size={14} /></IconButton>
    <Select label={label} parameterId={id} showModulation value={value} onLearn={() => editor.onLearn(id)}
      onChange={(next) => { editor.onCheckpoint(); editor.onParam(id, +next); }}>
      <MachineSelectOptions id={id} patch={editor.patch} />
    </Select>
    <IconButton label={`${label}: nächste`} onClick={() => step(1)}><ChevronRight size={14} /></IconButton>
  </div>;
}

/** Menu of sound designs with previous / next buttons, like the machine
 * menu. The buttons step through `designs` (the design indices the menu
 * offers); from a patch that matches none of them they go to the first or
 * the last one. */
export function DesignStepper({ current, designs, onApply, children, label = "Klangentwurf" }: {
  current: number; designs: readonly number[]; onApply: (index: number) => void; children: ReactNode; label?: string;
}) {
  const step = (delta: number) => {
    if (!designs.length) return;
    const at = designs.indexOf(current);
    onApply(designs[at < 0 ? (delta > 0 ? 0 : designs.length - 1) : (at + delta + designs.length) % designs.length]);
  };
  return <div className="machine-stepper">
    <IconButton label={`${label}: vorheriger`} onClick={() => step(-1)}><ChevronLeft size={14} /></IconButton>
    <Select label={label} value={current} onChange={(value) => { if (+value >= 0) onApply(+value); }}>{children}</Select>
    <IconButton label={`${label}: nächster`} onClick={() => step(1)}><ChevronRight size={14} /></IconButton>
  </div>;
}

/** A menu with previous / next buttons that step through `values` in menu
 * order, wrapping around; from a value outside the list (an imported sample)
 * they go to the first or the last one. `children` is the menu itself. */
export function ListStepper({ label, values, current, pending, onPick, children }: {
  label: string; values: readonly string[]; current: string; pending?: () => string | undefined;
  onPick: (value: string) => void; children: ReactNode;
}) {
  const step = (delta: number) => {
    if (!values.length) return;
    const at = values.indexOf(pending?.() ?? current);
    onPick(values[at < 0 ? (delta > 0 ? 0 : values.length - 1) : (at + delta + values.length) % values.length]);
  };
  return <div className="machine-stepper">
    <IconButton label={`${label}: vorherige`} onClick={() => step(-1)}><ChevronLeft size={14} /></IconButton>
    {children}
    <IconButton label={`${label}: nächste`} onClick={() => step(1)}><ChevronRight size={14} /></IconButton>
  </div>;
}

/** The display frame shared with the classic oscillators. */
export function DisplaySlot({ label, caption, children, selector }: {
  label: string; caption: ReactNode; children: ReactNode; selector?: ReactNode;
}) {
  return <div className={`source-slot ${selector ? "" : "no-selector"}`}>
    <div className="source-display" role="img" aria-label={label}>
      <span className="source-caption">{caption}</span>
      {children}
    </div>
    {selector}
  </div>;
}
