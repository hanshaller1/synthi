export type ElektronControl = {
  label: string;
  range: readonly [number, number, number];
  unit?: "time" | "st" | "hz" | "ratio" | "phase" | "number" | "cents" | "bits" | "db";
  options?: readonly string[];
  /** The options in menu order, where it differs from the stored positions. */
  order?: readonly number[];
  trigger?: boolean;
  /** Tooltip text after the label (German, like the help). */
  hint?: string;
};
export const ctl = (label: string, range: ElektronControl["range"] = [0, 1, 0],
  unit?: ElektronControl["unit"], trigger?: boolean): ElektronControl => ({ label, range, unit, trigger });
export const choice = (label: string, options: readonly string[], initial = 0): ElektronControl =>
  ({ label, range: [0, options.length - 1, initial], options, trigger: true });
export const pct = (label: string, initial = 0) => ctl(label, [0, 1, initial]);
export const signed = (label: string, initial = 0) => ctl(label, [-1, 1, initial]);
export const tune = (label: string, initial = 0) => ctl(label, [-48, 48, initial], "st");
export const time = (label: string, initial: number, max = 4, min = 0) => ctl(label, [min, max, initial], "time");
export const ratio = (label: string, initial = 1) => ctl(label, [.25, 16, initial], "ratio");
export const hz = (label: string, initial: number) => ctl(label, [20, 20000, initial], "hz");
export const raw = (label: string, initial: number, max = 127) => ctl(label, [0, max, initial], "number");
export const phase = (label: string) => ctl(label, [0, 1, 0], "phase", true);
export const waves = ["Sine", "Triangle", "Sawtooth", "Square"];
export const analogWaves = ["Sine", "Asymmetric sine", "Triangle", "Sinesaw", "Sawtooth", "Square"];
export const reset = ["Free", "Reset"];
export const oneShotDecay = (value: number) => .008 * 680 ** (value / 126);
