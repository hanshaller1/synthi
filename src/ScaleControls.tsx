import type { ReactNode } from "react";
import { Select } from "./components";
import { SCALES } from "./model";
import type { ScaleConfig } from "./model";
import { PITCH_NAMES } from "./chords";

/** Switch, root and scale of a pattern: in the Piano Roll, for the keyboard
 * and for the keys of the step dialog. All three edit the same scale. */
export function ScaleControls({ scale, onChange, label = "Skala", title, choosing = false, children }: {
  scale: ScaleConfig;
  onChange: (scale: ScaleConfig) => void;
  label?: string;
  title: string;
  /** Choosing a root or a scale also switches the scale on. */
  choosing?: boolean;
  children?: ReactNode;
}) {
  const choose = (patch: Partial<ScaleConfig>) => onChange({ ...scale, ...patch, ...(choosing ? { enabled: true } : {}) });
  return <div className="roll-toolbar-group roll-scale-controls" role="group" aria-label={label}>
    <button type="button" className={`small-button ${scale.enabled ? "on" : ""}`} aria-pressed={scale.enabled} title={title}
      onClick={() => onChange({ ...scale, enabled: !scale.enabled })}>Scale</button>
    <Select label="Skalen-Grundton" value={scale.root} onChange={(v) => choose({ root: +v })}>
      {PITCH_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
    </Select>
    <Select label="Skala" value={scale.name} onChange={(v) => choose({ name: v as ScaleConfig["name"] })}>
      {Object.entries(SCALES).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
    </Select>
    {children}
  </div>;
}
