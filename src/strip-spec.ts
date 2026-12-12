const onOff = [{ value: 0, label: "Off" }, { value: 1, label: "On" }];
const slope = [{ value: 0, label: "12 dB/oct" }, { value: 1, label: "24 dB/oct" }];
const bandType = [{ value: 0, label: "Shelf" }, { value: 1, label: "Bell" }];

type StripControl = {
  label: string;
  min: number;
  max: number;
  default: number;
  scale: "linear" | "log";
  options?: readonly { value: number; label: string }[];
  trigger?: boolean;
  unit?: string;
};

const knob = (label: string, min: number, max: number, fallback: number, unit?: string, scale: StripControl["scale"] = "linear"): StripControl =>
  ({ label, min, max, default: fallback, scale, unit });
const choice = (label: string, options: StripControl["options"], trigger = false): StripControl =>
  ({ label, min: 0, max: 1, default: 0, scale: "linear", options, trigger });
const frequency = (label: string, min: number, max: number, fallback: number) => knob(label, min, max, fallback, "Hz", "log");
const gain = (label: string) => knob(label, -18, 18, 0, "dB");
const quality = (label: string, fallback: number) => knob(label, .3, 10, fallback, undefined, "log");

export const STRIP_COMPRESSOR = { title: "Compressor", on: "strip.comp.on", controls: {
  "strip.comp.on": choice("On", onOff, true),
  "strip.comp.threshold": knob("Threshold", -60, 0, -18, "dB"),
  "strip.comp.ratio": knob("Ratio", 1, 20, 3, undefined, "log"),
  "strip.comp.attack": knob("Attack", .0001, .1, .01, "ms", "log"),
  "strip.comp.release": knob("Release", .01, 2, .15, "ms", "log"),
  "strip.comp.knee": knob("Knee", 0, 24, 6, "dB"),
  "strip.comp.makeup": knob("Makeup", 0, 24, 0, "dB"),
  "strip.comp.mix": knob("Mix", 0, 1, 1, "%"),
  "strip.comp.detectorHp": frequency("Detector HP", 20, 500, 20),
}} as const;

export const STRIP_GATE = { title: "Gate", on: "strip.gate.on", controls: {
  "strip.gate.on": choice("On", onOff, true),
  "strip.gate.threshold": knob("Threshold", -80, 0, -50, "dB"),
  "strip.gate.range": knob("Range", 0, 80, 80, "dB"),
  "strip.gate.attack": knob("Attack", .0001, .05, .001, "ms", "log"),
  "strip.gate.hold": knob("Hold", 0, .5, .02, "ms"),
  "strip.gate.release": knob("Release", .01, 2, .15, "ms", "log"),
}} as const;

export const STRIP_TRANSIENT = { title: "Transient-Shaper", on: "strip.trans.on", controls: {
  "strip.trans.on": choice("On", onOff, true),
  "strip.trans.attack": knob("Attack", -1, 1, 0, "%"),
  "strip.trans.sustain": knob("Sustain", -1, 1, 0, "%"),
}} as const;

export const STRIP_DYNAMICS = [STRIP_GATE, STRIP_TRANSIENT, STRIP_COMPRESSOR] as const;
export type StripDynamicsSwitch = (typeof STRIP_DYNAMICS)[number]["on"];
export const isStripDynamicsSwitch = (id: string): id is StripDynamicsSwitch => STRIP_DYNAMICS.some(({ on }) => on === id);

export const STRIP_MODULES = [
  { title: "High-pass", on: "strip.hp.on", controls: {
    "strip.hp.on": choice("On", onOff, true),
    "strip.hp.freq": frequency("Frequency", 20, 2000, 20),
    "strip.hp.slope": choice("Slope", slope),
  }},
  { title: "Low-pass", on: "strip.lp.on", controls: {
    "strip.lp.on": choice("On", onOff, true),
    "strip.lp.freq": frequency("Frequency", 500, 20000, 20000),
    "strip.lp.slope": choice("Slope", slope),
  }},
  { title: "EQ", on: "strip.eq.on", controls: {
    "strip.eq.on": choice("On", onOff, true),
    "strip.eq.b1.type": choice("Band 1 type", bandType),
    "strip.eq.b1.freq": frequency("Band 1 frequency", 20, 20000, 100),
    "strip.eq.b1.gain": gain("Band 1 gain"),
    "strip.eq.b1.q": quality("Band 1 Q", .7),
    "strip.eq.b2.freq": frequency("Band 2 frequency", 20, 20000, 400),
    "strip.eq.b2.gain": gain("Band 2 gain"),
    "strip.eq.b2.q": quality("Band 2 Q", 1),
    "strip.eq.b3.freq": frequency("Band 3 frequency", 20, 20000, 2500),
    "strip.eq.b3.gain": gain("Band 3 gain"),
    "strip.eq.b3.q": quality("Band 3 Q", 1),
    "strip.eq.b4.type": choice("Band 4 type", bandType),
    "strip.eq.b4.freq": frequency("Band 4 frequency", 20, 20000, 8000),
    "strip.eq.b4.gain": gain("Band 4 gain"),
    "strip.eq.b4.q": quality("Band 4 Q", .7),
  }},
  ...STRIP_DYNAMICS,
] as const;

type StripModule = (typeof STRIP_MODULES)[number];
type ModuleParam<Module extends StripModule> = Module extends StripModule ? keyof Module["controls"] : never;
export type StripSwitch = StripModule["on"];
export type StripParam = ModuleParam<StripModule>;
export const stripControls = (module: StripModule) => Object.entries(module.controls) as [StripParam, StripControl][];
export const isStripSwitch = (id: string): id is StripSwitch => STRIP_MODULES.some((module) => module.on === id);

export type StripSettings = {
  enabled: boolean;
  position: "pre" | "post";
  order: "eqFirst" | "compFirst";
  values: Partial<Record<StripParam, number>>;
};

export const makeStrip = (): StripSettings => ({ enabled: true, position: "pre", order: "eqFirst", values: {} });

export function sanitizeStrip(value: unknown): StripSettings {
  const result = makeStrip();
  if (!value || typeof value !== "object") return result;
  const { enabled, position, order, values } = value as Partial<StripSettings>;
  if (enabled === false) result.enabled = false;
  if (position === "post") result.position = position;
  if (order === "compFirst") result.order = order;
  if (!values || typeof values !== "object") return result;
  for (const module of STRIP_MODULES) for (const [id, control] of stripControls(module)) {
    const raw = values[id];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const clamped = Math.max(control.min, Math.min(control.max, raw));
    result.values[id] = control.options ? Math.round(clamped) : clamped;
  }
  return result;
}
