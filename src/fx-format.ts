import { formatHz, formatTime, percent } from "./components";
import { FX_CONTROLS } from "./fx-spec";
import type { FxControl } from "./fx-spec";

export function formatFx(control: FxControl) {
  if (control.unit === "hz")
    return control.key === "rate"
      ? (n: number) => `${n.toFixed(2)} Hz`
      : formatHz;
  if (control.unit === "time") return formatTime;
  if (control.unit === "percent") return percent;
  if (control.unit === "bits") return (n: number) => `${Math.round(n)} bit`;
  if (control.unit === "cents") return (n: number) => `${n.toFixed(1)} ct`;
  if (control.unit === "db") return (n: number) => `${n.toFixed(1)} dB`;
  return (n: number) => n.toFixed(2);
}

/** How a control of the variant shows its value, in the rack and its help. */
export function fxControlFormat(mode: string, c: FxControl) {
  return c.key === "stereoPhase" || c.key === "phase"
    ? (v: number) => `${Math.round(v)}°`
    : c.key === "outputTrim" || (mode === "gated" && c.key === "threshold")
      ? (v: number) => `${v.toFixed(1)} dB`
      : formatFx(c);
}

/** The variant's controls the slot shows: with BPM sync the divisions
 * instead of rate and times. */
export function visibleFxControls(mode: string, values: Record<string, number>) {
  return FX_CONTROLS[mode].filter(({ key }) =>
    values.sync >= 0.5 ? !["rate", "time", "rightTime"].includes(key) : !["division", "rightDivision"].includes(key),
  );
}
