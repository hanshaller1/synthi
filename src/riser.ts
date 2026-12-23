import { choice, ctl, pct, signed, time } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";
import type { Patch } from "./model";

/* Siren & Riser: one shared curve (Verlauf) moves pitch, volume, filter,
   timbre and stereo width. The mode decides the curve: a riser climbs over
   its length, a fall drops, sirens and alarms cycle at a tempo-synced rate.
   Length, cycles and pulses run in beats and are integrated sample by
   sample, so a riser over two bars still peaks on the bar line after a
   tempo change. The project is in 4/4: a bar is four beats. */

export const RISER_MODES = ["Riser", "Fall", "Wail", "Yelp", "Whoop", "Hi-Lo", "Alarm", "Dive"] as const;
export const RISER_WAVES = ["Saw", "Square", "Hoover", "Sine", "FM"] as const;
/** Length menu in bars. */
export const RISER_BARS = [.25, .5, 1, 2, 4, 8, 16, 32] as const;
/** Cycle rates of sirens and alarms, in cycles per beat. */
export const RISER_RATES = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8] as const;
/** Pulse rates, in pulses per beat (straight and triplet notes). */
export const RISER_PULSES = [.5, 1, 2, 3, 4, 6, 8, 16] as const;
const rates = ["4 bars", "2 bars", "1 bar", "1/2", "1/4", "1/8", "1/16", "1/32"];
const pulses = ["1/2", "1/4", "1/8", "1/8T", "1/16", "1/16T", "1/32", "1/64"];
export const BEATS_PER_BAR = 4;

export const RS_CONTROLS = {
  // Curve and time
  rsMode: choice("Mode", RISER_MODES),
  rsSync: choice("Length mode", ["Bars", "Seconds"]),
  rsLength: choice("Length", RISER_BARS.map((bars) => bars < 1 ? `1/${1 / bars} bar` : `${bars} ${bars === 1 ? "bar" : "bars"}`), 3),
  rsSeconds: time("Length in seconds", 4, 30, .1),
  rsShape: signed("Curve", .35),
  rsRate: choice("Cycle rate", rates, 4),
  rsAccel: pct("Cycle acceleration", 0),
  // What the curve moves
  rsTune: ctl("Tune", [-48, 48, 0], "st"),
  rsRange: ctl("Pitch range", [-48, 48, 12], "st"),
  rsFilterRange: ctl("Filter range", [-8, 8, 4], "number"),
  rsAmpCurve: pct("Volume curve", .7),
  rsTimbreCurve: signed("Timbre curve", 0),
  rsWidthCurve: pct("Width curve", .5),
  // Oscillator
  rsWave: choice("Wave", RISER_WAVES),
  rsTimbre: pct("Timbre", .4),
  rsOsc: pct("Oscillator level", .85),
  rsVoices: choice("Unison", ["1", "3", "5", "7", "9"], 3),
  rsDetune: ctl("Detune", [0, 100, 28], "cents"),
  rsWidth: pct("Width", .8),
  rsSub: pct("Sub", .35),
  // Noise and filter
  rsNoise: pct("Noise level", .15),
  rsNoiseColor: pct("Noise color", .6),
  rsFilterType: choice("Filter type", ["LP 12", "LP 24", "Bandpass", "Highpass"], 1),
  rsCutoff: ctl("Cutoff", [40, 20000, 900], "hz"),
  rsReso: pct("Resonance", .35),
  // Pulse
  rsPulseRate: choice("Pulse rate", pulses, 4),
  rsPulseDepth: pct("Pulse depth", 0),
  rsPulseShape: choice("Pulse shape", ["Smooth", "Gate", "Pump"], 1),
  rsPulseAccel: pct("Pulse acceleration", 0),
  // Drive and amplitude
  rsDrive: pct("Drive", .35),
  rsDriveType: choice("Drive type", ["Soft", "Hard", "Fold"]),
  rsAttack: time("Attack", .01, 4),
  rsRelease: time("Release", .08, 8, .005),
  rsLevel: ctl("Level", [-24, 12, 0], "db"),
  rsRetrigger: choice("Retrigger", ["Choke", "Overlap"]),
} satisfies Record<string, ElektronControl>;
export type RiserParam = keyof typeof RS_CONTROLS;
const KEYS = Object.keys(RS_CONTROLS) as RiserParam[];

export const RISER_MACHINE = {
  name: "Siren & Riser",
  pages: [
    ["rsMode", "rsLength", "rsTune", "rsRange", "rsShape", "rsRate", "rsFilterRange", "rsAmpCurve"],
    ["rsWave", "rsTimbre", "rsOsc", "rsVoices", "rsDetune", "rsWidth", "rsSub", "rsNoise"],
    ["rsFilterType", "rsCutoff", "rsReso", "rsDrive", "rsPulseRate", "rsPulseDepth", "rsPulseShape", "rsPulseAccel"],
  ],
  advanced: ["rsSync", "rsSeconds", "rsAccel", "rsTimbreCurve", "rsWidthCurve", "rsNoiseColor", "rsDriveType", "rsAttack", "rsRelease", "rsLevel", "rsRetrigger"],
  stereo: true,
} as const satisfies { name: string; pages: readonly (readonly RiserParam[])[]; advanced: readonly RiserParam[]; stereo: boolean };

/* The curve, the gate of a mode and the pulse are shared by the voice DSP
   (which embeds their source) and the display. Each is self-contained: it
   uses nothing from outside its own body, so the minifier cannot break the
   embedded copy. */

/** The shared curve (0 … 1) of `mode` at progress `x` (0 … 1 of the
 * length) and cycle position `phase` (cycles, any value); `shape` bends it
 * (positive: slow start and steep end). */
export const riserCurve = (mode: number, x: number, phase: number, shape: number) => {
  const k = Math.pow(2, 2 * shape);
  const f = phase - Math.floor(phase);
  switch (mode) {
    case 0: return Math.pow(Math.min(1, Math.max(0, x)), k);
    case 1: return Math.pow(Math.min(1, Math.max(0, 1 - x)), k);
    case 2: {
      // Motor siren: winds up, wails between 82 and 100 %, winds down.
      let up = Math.min(1, x / .3);
      up = up * up * (3 - 2 * up);
      let down = Math.min(1, (1 - Math.min(1, x)) / .22);
      down = down * down * (3 - 2 * down);
      return up * down * (.82 + .18 * Math.pow(.5 - .5 * Math.cos(2 * Math.PI * f), k));
    }
    case 3: return Math.pow(1 - Math.abs(2 * f - 1), k);
    case 4: return Math.pow(f, k);
    case 5: {
      // Two tones with a short glide between them.
      const a = Math.min(1, f / .04), b = Math.min(1, Math.max(0, (f - .5) / .04));
      return f < .5 ? a * a * (3 - 2 * a) : 1 - b * b * (3 - 2 * b);
    }
    case 6: return 1 - .12 * Math.exp(-f * 30);
    default: return Math.pow(1 - f, k);
  }
};
/** Amplitude gate of a mode (0 … 1): Alarm beeps on half of each cycle,
 * Whoop dips at the end of each sweep. The DSP smooths its edges. */
export const riserGate = (mode: number, phase: number) => {
  const f = phase - Math.floor(phase);
  if (mode === 6) return f < .5 ? 1 : 0;
  if (mode === 4) return f > .94 ? 0 : 1;
  return 1;
};
/** Pulse level (0 … 1) at pulse position `phase`: Smooth, Gate or Pump. */
export const riserPulse = (shape: number, phase: number, depth: number) => {
  const f = phase - Math.floor(phase);
  const value = shape === 0 ? .5 + .5 * Math.cos(2 * Math.PI * f) : shape === 1 ? (f < .5 ? 1 : 0)
    : (1 - Math.exp(-6 * f)) / (1 - Math.exp(-6));
  return 1 - depth * (1 - value);
};
/** Whether a mode cycles at the cycle rate. */
export const riserCycles = (mode: number) => Math.round(mode) >= 2;
/** Seconds of the curve at `tempo`. */
export function riserSeconds(p: Patch, tempo: number) {
  if (p.rsSync >= .5) return p.rsSeconds;
  const bars = RISER_BARS[Math.max(0, Math.min(RISER_BARS.length - 1, Math.round(p.rsLength)))];
  return bars * BEATS_PER_BAR * 60 / Math.max(1, tempo);
}
/** Lowest tempo the app allows: live voices are bounded for it, since the
 * tempo may fall while a long riser plays (the voice ends itself on time). */
const SLOWEST_TEMPO = 20;
/** Upper bound of the sound's length: the curve plus the release. `varies`:
 * the controls modulated while the sound plays (the DSP reads their current
 * value); choices are sampled at the trig and need no bound. */
export function riserLength(p: Patch, tempo: number, live = false, varies: (key: RiserParam) => boolean = () => false) {
  const upper = (key: "rsSeconds" | "rsRelease") => live || varies(key) ? RS_CONTROLS[key].range[1] : p[key];
  const seconds = !live ? (p.rsSync >= .5 ? upper("rsSeconds") : riserSeconds(p, tempo)) : p.rsSync < .5 ? riserSeconds(p, SLOWEST_TEMPO) : upper("rsSeconds");
  return seconds + upper("rsRelease") + .03;
}

export const RISER_DEFAULTS = Object.fromEntries(KEYS.map((key) => [key, RS_CONTROLS[key].range[2]])) as Record<RiserParam, number>;
/** Amplifier and filter of the voice: the engine shapes its own level and
 * filter, so the track's envelope stays open for the whole length. */
export const RISER_VOICE = {
  filterType: "lowpass", baseWidthEnabled: 0, cutoff: 20000, resonance: .707, drive: 0, filterAmount: 0, noise: 0, sub: 0, unison: 1,
  attack: .002, decay: .3, sustain: 1, release: .1,
  ampHold: .001, ampAttackCurve: 0, ampDecayCurve: 0, ampReleaseCurve: 0,
} satisfies Partial<Patch>;

type Design = { name: string; description: string; values: Partial<Record<RiserParam, number>> };
const design = (name: string, description: string, values: Design["values"]): Design => ({ name, description, values });
const mode = (name: (typeof RISER_MODES)[number]) => RISER_MODES.indexOf(name);
const wave = (name: (typeof RISER_WAVES)[number]) => RISER_WAVES.indexOf(name);
/** Sound designs (Klangentwürfe). Each is complete: unlisted controls take their defaults. */
export const RISER_DESIGNS: readonly Design[] = [
  design("Hoover-Riser", "Hardcore-Riser über zwei Takte: Hoover-Stack, öffnender Filter, schneller werdende 1/16-Pulse.", {
    rsLevel: -1.5, rsMode: mode("Riser"), rsLength: 3, rsShape: .5, rsTune: 0, rsRange: 24, rsFilterRange: 5, rsCutoff: 300, rsReso: .45,
    rsWave: wave("Hoover"), rsTimbre: .6, rsVoices: 4, rsDetune: 38, rsWidth: .9, rsSub: .4, rsNoise: .2,
    rsPulseRate: 4, rsPulseDepth: .6, rsPulseShape: 1, rsPulseAccel: .5, rsDrive: .5, rsDriveType: 0,
  }),
  design("Noise-Sweep", "Rauschfahne über vier Takte: Bandpass öffnet, Stereo wird breiter.", {
    rsLevel: 1.5, rsMode: mode("Riser"), rsLength: 4, rsShape: .6, rsRange: 12, rsFilterRange: 6, rsCutoff: 180, rsReso: .5, rsFilterType: 2,
    rsOsc: .2, rsWave: wave("Saw"), rsVoices: 3, rsNoise: 1, rsNoiseColor: .8, rsSub: 0, rsWidth: 1, rsWidthCurve: .8, rsDrive: .25,
  }),
  design("Downlifter", "Fällt nach dem Drop über zwei Takte aus der Höhe in den Keller.", {
    rsLevel: -0.7, rsMode: mode("Fall"), rsLength: 3, rsShape: .6, rsTune: 0, rsRange: 24, rsFilterRange: 5, rsCutoff: 250,
    rsWave: wave("Saw"), rsVoices: 3, rsDetune: 30, rsSub: .3, rsNoise: .35, rsAmpCurve: .85, rsDrive: .4, rsRelease: .2,
  }),
  design("Luftschutzsirene", "Motorsirene: läuft hoch, heult und läuft am Ende wieder aus.", {
    rsMode: mode("Wail"), rsLength: 5, rsShape: 0, rsRate: 2, rsTune: 12, rsRange: 14, rsFilterRange: 2, rsCutoff: 1400, rsReso: .2,
    rsWave: wave("Sine"), rsTimbre: .55, rsVoices: 2, rsDetune: 14, rsWidth: .6, rsSub: 0, rsNoise: .08, rsAmpCurve: .6,
    rsDrive: .45, rsDriveType: 0, rsRelease: .5,
  }),
  design("Yelp-Alarm", "Schnelles Auf und Ab im Achteltakt, hart verzerrt.", {
    rsMode: mode("Yelp"), rsLength: 2, rsRate: 5, rsShape: -.2, rsTune: 12, rsRange: 10, rsFilterRange: 1, rsCutoff: 2500,
    rsWave: wave("Square"), rsTimbre: .3, rsVoices: 3, rsDetune: 20, rsSub: .15, rsAmpCurve: 0, rsDrive: .6, rsDriveType: 1,
  }),
  design("Hi-Lo", "Zweiklang im halben Takt, wie ein Einsatzhorn, breit und kräftig.", {
    rsLevel: -1.8, rsMode: mode("Hi-Lo"), rsLength: 3, rsRate: 3, rsTune: 7, rsRange: 5, rsFilterRange: 0, rsCutoff: 3000, rsReso: .2,
    rsWave: wave("Square"), rsTimbre: .55, rsVoices: 3, rsDetune: 16, rsWidth: .7, rsSub: .1, rsAmpCurve: 0, rsDrive: .45,
  }),
  design("Feueralarm", "Hoher Piepton im Sechzehnteltakt, gegated.", {
    rsLevel: 1, rsMode: mode("Alarm"), rsLength: 2, rsRate: 5, rsTune: 24, rsRange: 0, rsFilterRange: 0, rsCutoff: 6000, rsReso: .15,
    rsWave: wave("Square"), rsTimbre: .2, rsVoices: 2, rsDetune: 10, rsWidth: .5, rsSub: 0, rsNoise: 0, rsAmpCurve: 0, rsDrive: .55, rsDriveType: 1,
  }),
  design("Rave-Dive", "Hoover-Sturzflug auf jeder Viertel – der klassische Hardcore-Alarm.", {
    rsLevel: -4, rsMode: mode("Dive"), rsLength: 3, rsRate: 4, rsShape: .4, rsTune: 0, rsRange: 12, rsFilterRange: 2, rsCutoff: 1200, rsReso: .3,
    rsWave: wave("Hoover"), rsTimbre: .7, rsVoices: 4, rsDetune: 45, rsWidth: 1, rsSub: .45, rsAmpCurve: 0, rsDrive: .55,
  }),
  design("Industrial-Whoop", "Aufsteigende Sweeps im halben Takt, gefaltet und rauschig.", {
    rsLevel: -0.5, rsMode: mode("Whoop"), rsLength: 3, rsRate: 3, rsShape: .5, rsTune: 0, rsRange: 19, rsFilterRange: 3, rsCutoff: 600, rsReso: .5,
    rsWave: wave("FM"), rsTimbre: .35, rsTimbreCurve: .4, rsVoices: 3, rsDetune: 25, rsSub: .2, rsNoise: .25, rsNoiseColor: .4,
    rsAmpCurve: .2, rsDrive: .5, rsDriveType: 2,
  }),
  design("Schranz-Pump", "Ein Takt Anlauf: pumpende Sechzehntel, die immer schneller werden.", {
    rsMode: mode("Riser"), rsLength: 2, rsShape: .8, rsRange: 12, rsFilterRange: 4, rsCutoff: 500, rsReso: .4,
    rsWave: wave("Saw"), rsVoices: 4, rsDetune: 32, rsSub: .3, rsNoise: .4, rsNoiseColor: .5,
    rsPulseRate: 4, rsPulseDepth: .9, rsPulseShape: 2, rsPulseAccel: 1, rsDrive: .65, rsDriveType: 1,
  }),
  design("Gabber-Screech", "FM-Kreischen, das über einen Takt abstürzt.", {
    rsLevel: 1.5, rsMode: mode("Fall"), rsLength: 2, rsShape: .2, rsTune: 12, rsRange: 24, rsFilterRange: 2, rsCutoff: 2500, rsReso: .3,
    rsWave: wave("FM"), rsTimbre: .7, rsTimbreCurve: .3, rsVoices: 2, rsDetune: 18, rsSub: .2, rsAmpCurve: .4,
    rsDrive: .75, rsDriveType: 1, rsRelease: .05,
  }),
];
/** The retrigger mode belongs to the track, not to a design. */
const DESIGN_KEYS = KEYS.filter((key) => key !== "rsRetrigger");
export const riserDesignValues = (index: number): Partial<Record<RiserParam, number>> => {
  const values: Partial<Record<RiserParam, number>> = {};
  for (const key of DESIGN_KEYS) values[key] = RISER_DESIGNS[index].values[key] ?? RISER_DEFAULTS[key];
  return values;
};
export function matchingRiserDesign(p: Patch) {
  return RISER_DESIGNS.findIndex((_, index) => {
    const values = riserDesignValues(index);
    return DESIGN_KEYS.every((key) => Math.abs(p[key] - values[key]!) < 1e-6);
  });
}

/** Random variation around the current sound; the mode and the length stay. */
export function randomizeRiser(p: Patch): Partial<Patch> {
  const result: Partial<Patch> = {};
  const advanced = RISER_MACHINE.advanced as readonly RiserParam[];
  for (const key of DESIGN_KEYS) {
    if (key === "rsMode" || key === "rsLength" || key === "rsSync" || key === "rsSeconds") continue;
    const { range: [min, max, initial], options, unit } = RS_CONTROLS[key] as ElektronControl;
    const spread = advanced.includes(key) ? .25 : .5;
    if (options) result[key] = Math.random() < spread / 2 ? Math.floor(Math.random() * options.length) : p[key];
    else if (min > 0 && (unit === "time" || unit === "hz"))
      result[key] = Math.max(min, Math.min(max, p[key] * 2 ** ((Math.random() * 2 - 1) * spread * 1.6)));
    else result[key] = Math.max(min, Math.min(max, p[key] + (min + Math.random() * (max - min) - initial) * spread * .6));
  }
  return result;
}

/** One factory preset per sound design. */
export function makeRiserSoundBank(make: (recipe: Partial<Patch>) => Patch): Patch[] {
  return RISER_DESIGNS.map(({ name }, index) => make({
    name: "SIREN · " + name, engine: "riser", level: .7, mods: [],
    ...RISER_VOICE,
    ...riserDesignValues(index),
  }));
}
