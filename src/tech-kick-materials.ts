/* Tech Kick materials: modal models of struck objects.

   A real object rings in many modes whose frequencies follow its shape
   (bar, plate, membrane, shell, solid block, box with an air cavity), whose
   decay falls with frequency by the internal losses of its material (wood
   and stone lose high modes fast, metal and glass keep them) and whose levels
   depend on where it is struck. Small imperfections split modes into
   beating pairs. Thin metal passes energy from its low modes to its high
   ones (the "bloom" of a gong), and a membrane or thin sheet starts sharp
   and falls in pitch while it is loud. Below every object sits its support
   (floor, stand, the air in a box): a short, heavily damped low mode.

   The tables are generated deterministically here and embedded into the
   voice DSP (tech-kick-dsp.ts). */

type Family = "bar" | "plate" | "membrane" | "shell" | "block" | "cavity";
type Spec = {
  name: string; family: Family;
  /** Lowest mode in Hz at size 0, its T60 in seconds. */
  base: number; t60: number;
  /** Modes; T60 falls with ratio^-loss; level falls with ratio^-tilt. */
  count: number; loss: number; tilt: number;
  /** Share of contact noise in the strike, pitch fall while loud, energy passed to the high modes. */
  noise: number; glide: number; bloom: number;
  /** Detune of the split twin of the low modes, cents (0 = none). */
  beat: number;
  /** Level of the dense high modes that make the crack of the impact. */
  bright: number;
  /** Support or air cavity: frequency, T60, level. */
  body?: readonly [number, number, number];
  aspect?: number;
  seed: number;
};

const SPECS: readonly Spec[] = [
  { name: "Holzblock", family: "block", base: 255, t60: .16, count: 14, loss: .9, tilt: .6, noise: .15, glide: 0, bloom: 0, bright: 0.8, beat: 0, body: [105, .05, .45], seed: 11 },
  { name: "Hohlplastik", family: "cavity", base: 170, t60: .22, count: 14, loss: .8, tilt: .7, noise: .25, glide: .03, bloom: 0, bright: 0.45, beat: 0, body: [92, .08, .55], aspect: 1.35, seed: 12 },
  { name: "Dunkles Metall", family: "shell", base: 108, t60: 1.1, count: 22, loss: .3, tilt: .4, noise: .15, glide: .008, bloom: .3, bright: 0.9, beat: 3, body: [68, .08, .4], seed: 13 },
  { name: "Dünnes Blech", family: "plate", base: 220, t60: .45, count: 22, loss: .45, tilt: .35, noise: .8, glide: .02, bloom: .6, bright: 1.1, beat: 5, aspect: 1.31, seed: 14 },
  { name: "Kessel", family: "membrane", base: 74, t60: .5, count: 16, loss: .6, tilt: .6, noise: .2, glide: .12, bloom: 0, bright: 0.35, beat: 0, body: [58, .1, .45], seed: 15 },
  { name: "Ölfass", family: "shell", base: 86, t60: .85, count: 22, loss: .35, tilt: .45, noise: .3, glide: .02, bloom: .4, bright: 0.9, beat: 4, body: [54, .12, .7], seed: 16 },
  { name: "Beton", family: "block", base: 118, t60: .09, count: 16, loss: 1.1, tilt: .8, noise: .45, glide: 0, bloom: 0, bright: 0.7, beat: 0, body: [58, .06, .9], seed: 17 },
  { name: "Holzkiste", family: "cavity", base: 95, t60: .2, count: 16, loss: .9, tilt: .7, noise: .2, glide: .02, bloom: 0, bright: 0.6, beat: 0, body: [68, .06, .6], aspect: 1.5, seed: 18 },
  { name: "Holztisch", family: "plate", base: 140, t60: .18, count: 18, loss: .95, tilt: .7, noise: .15, glide: 0, bloom: 0, bright: 0.7, beat: 0, body: [78, .05, .6], aspect: 1.8, seed: 19 },
  { name: "Stahlträger", family: "bar", base: 150, t60: .9, count: 16, loss: .25, tilt: .4, noise: .1, glide: 0, bloom: .15, bright: 1, beat: 2, body: [64, .1, .5], seed: 20 },
  { name: "Gong", family: "plate", base: 110, t60: 2, count: 24, loss: .2, tilt: .35, noise: .1, glide: .04, bloom: 1, bright: 1, beat: 3, aspect: 1.07, seed: 21 },
  { name: "Glas", family: "plate", base: 380, t60: .7, count: 16, loss: .45, tilt: .3, noise: .2, glide: 0, bloom: .2, bright: 1.3, beat: 2, aspect: 1.21, seed: 22 },
  { name: "Keramik", family: "block", base: 520, t60: .12, count: 14, loss: .8, tilt: .4, noise: .5, glide: 0, bloom: 0, bright: 1.1, beat: 0, body: [130, .04, .4], seed: 23 },
  { name: "Autotür", family: "plate", base: 120, t60: .35, count: 22, loss: .5, tilt: .55, noise: .35, glide: .03, bloom: .3, bright: 0.8, beat: 4, body: [64, .12, .8], aspect: 1.6, seed: 24 },
  { name: "Sandsack", family: "membrane", base: 62, t60: .07, count: 10, loss: 1.2, tilt: 1, noise: .35, glide: .05, bloom: 0, bright: 0.15, beat: 0, body: [47, .12, 1], seed: 25 },
  { name: "Pappkarton", family: "cavity", base: 140, t60: .06, count: 12, loss: 1, tilt: .9, noise: .6, glide: .02, bloom: 0, bright: 0.35, beat: 0, body: [84, .05, .6], aspect: 1.25, seed: 26 },
  { name: "Stahlrohr", family: "shell", base: 180, t60: 1, count: 18, loss: .3, tilt: .45, noise: .1, glide: 0, bloom: .2, bright: 1, beat: 2, seed: 27 },
  { name: "Fels", family: "block", base: 160, t60: .07, count: 16, loss: 1, tilt: .7, noise: .5, glide: 0, bloom: 0, bright: 0.8, beat: 0, body: [68, .05, .8], seed: 28 },
];

/** Dense high modes above every object's own modes. */
const HIGH_MODES = 6;
/** Most modes of one material (support and high modes included). */
export const TECH_MAX_MODES = 31;

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
// Zeros of the Bessel functions over the first one, with their angular order.
const MEMBRANE = [[1, 0], [1.594, 1], [2.136, 2], [2.296, 0], [2.653, 3], [2.918, 1], [3.156, 4], [3.501, 2], [3.6, 0], [3.652, 5],
  [4.06, 3], [4.154, 6], [4.229, 1], [4.601, 4], [4.832, 7], [4.903, 0], [5.131, 2], [5.412, 5], [5.553, 8], [5.65, 3]] as const;
/** Frequency ratios and the order (for the strike position) of one shape. */
function shape(spec: Spec, next: () => number): [number, number][] {
  const count = spec.count;
  switch (spec.family) {
    case "bar": {
      // Free-free beam: bending modes ((2n + 1) / 3)², with torsional modes between them.
      const modes: [number, number][] = [];
      for (let n = 1; modes.length < count; n++) {
        modes.push([n === 1 ? 1 : ((2 * n + 1) / 3) ** 2 * (n === 2 ? 1.0021 : 1), n]);
        if (modes.length < count) modes.push([1.62 * n * (1 + .01 * next()), n + .5]);
      }
      return modes.sort((a, b) => a[0] - b[0]);
    }
    case "plate": {
      // Simply supported plate: (m / a)² + n², relative to the (1, 1) mode.
      const a = spec.aspect ?? 1.3, list: [number, number][] = [];
      for (let m = 1; m <= 9; m++) for (let n = 1; n <= 9; n++) list.push([((m / a) ** 2 + n * n) / (1 / (a * a) + 1), m]);
      return list.sort((x, y) => x[0] - y[0]).slice(0, count).map(([ratio, m]) => [ratio * (1 + .012 * (next() - .5)), m]);
    }
    case "membrane":
      return MEMBRANE.slice(0, count).map(([ratio, angular]) => [ratio, angular]);
    case "shell": {
      // Ring bending modes n(n² − 1) / √(n² + 1) of a cylinder, with axial
      // variants a fraction above each.
      const ring = (n: number) => n * (n * n - 1) / Math.sqrt(n * n + 1);
      const list: [number, number][] = [];
      for (let n = 2; list.length < count; n++) {
        const ratio = ring(n) / ring(2);
        list.push([ratio, n - 1]);
        if (list.length < count) list.push([ratio * (1.27 + .1 * next()), n - .5]);
      }
      return list.sort((x, y) => x[0] - y[0]);
    }
    case "cavity": {
      // An air mode, then the walls as a plate from 1.7 times above it.
      const walls = shape({ ...spec, family: "plate", count: count - 1 }, next);
      return [[1, 1], ...walls.map(([ratio, m]): [number, number] => [1.7 * ratio, m + 1])];
    }
    default: {
      // Solid block: dense, inharmonic modes, clustered towards the bottom.
      const list: [number, number][] = [[1, 1]];
      for (let k = 1; k < count; k++) list.push([1 + 13 * ((k + next() * .8) / count) ** 1.6 * (.9 + .2 * next()), k + 1]);
      return list.sort((x, y) => x[0] - y[0]);
    }
  }
}

export type TechMaterial = {
  name: string;
  /** Per mode: frequency ratio, T60 at size and damping 0, level, order for the strike position. */
  ratios: number[]; t60: number[]; gains: number[]; orders: number[];
  base: number; noise: number; glide: number; bloom: number;
  /** Index from which the modes receive the bloom of the lower ones. */
  bloomFrom: number;
  /** Gain that brings the materials to a common peak level. */
  level: number;
};
/** Contact time of a strike in seconds: from 3 ms (soft) to 40 µs (hard),
 * times the hammer's factor. Self-contained, the DSP embeds its source. */
export const techContactTime = (hardness: number) => .00004 + .003 * (1 - hardness) ** 3;
/** Contact time of the default strike (hardness 0.55, wooden hammer). */
const DEFAULT_CONTACT = techContactTime(.55);
/** Spectrum of a raised-cosine pulse of unit sum and length T at f. */
const pulse = (f: number, length: number) => {
  const x = f * length;
  if (Math.abs(x) < 1e-6) return 1;
  if (Math.abs(Math.abs(x) - 1) < 1e-6) return .5;
  return Math.abs(Math.sin(Math.PI * x) / (Math.PI * x * (1 - x * x)));
};
/** Peak of the first 60 ms of the modes struck by the default contact. */
function strikePeak(base: number, modes: readonly { ratio: number; t60: number; gain: number }[]) {
  const rate = 24000;
  let peak = 0;
  for (let i = 0; i < .06 * rate; i++) {
    const t = i / rate;
    let sum = 0;
    for (const { ratio, t60, gain } of modes) {
      const hz = base * ratio;
      if (hz < rate * .45) sum += gain * pulse(hz, DEFAULT_CONTACT) * Math.sin(2 * Math.PI * hz * t) * Math.exp(-6.9078 * t / t60);
    }
    peak = Math.max(peak, Math.abs(sum));
  }
  return peak || 1;
}
function build(spec: Spec): TechMaterial {
  const next = random(spec.seed * 7919);
  let modes = shape(spec, next).map(([ratio, order]) => ({
    ratio, order,
    t60: spec.t60 * ratio ** -spec.loss * (.8 + .4 * next()),
    gain: ratio ** -spec.tilt * (.55 + .45 * next()),
  }));
  // Imperfections split the strongest low modes into beating pairs.
  if (spec.beat) {
    const split = modes.slice(0, Math.min(5, Math.floor(spec.count / 4)));
    const twins = split.map((mode) => ({ ...mode, ratio: mode.ratio * 2 ** (spec.beat * (.6 + .8 * next()) / 1200), gain: mode.gain * .7 }));
    modes = [...modes.slice(0, spec.count - twins.length), ...twins].sort((a, b) => a.ratio - b.ratio);
  }
  // Above the shape's own modes the modal density of a real object keeps
  // rising: dense high modes, short by the material's loss, make the crack.
  const top = modes[modes.length - 1].ratio, gainTop = modes[modes.length - 1].gain;
  const highest = Math.max(top * 4, 9000 / spec.base);
  for (let k = 0; k < HIGH_MODES; k++) {
    const ratio = top * 1.15 * (highest / (top * 1.15)) ** ((k + .3 + .4 * next()) / HIGH_MODES);
    modes.push({ ratio, order: 1 + Math.floor(next() * 9), t60: spec.t60 * ratio ** -spec.loss * (.8 + .4 * next()),
      gain: spec.bright * gainTop * (ratio / top) ** (-.5 * spec.tilt) * (.6 + .4 * next()) * 2.5 });
  }
  const power = Math.sqrt(modes.reduce((sum, mode) => sum + mode.gain * mode.gain, 0));
  const list = modes.map((mode) => ({ ...mode, gain: mode.gain / power }));
  // The support: a heavily damped mode below the object, not moved by the strike position.
  if (spec.body) list.unshift({ ratio: spec.body[0] / spec.base, order: 0, t60: spec.body[1], gain: spec.body[2] });
  return {
    name: spec.name,
    ratios: list.map((mode) => +mode.ratio.toFixed(5)), t60: list.map((mode) => +mode.t60.toFixed(5)),
    gains: list.map((mode) => +mode.gain.toFixed(5)), orders: list.map((mode) => mode.order),
    base: spec.base, noise: spec.noise, glide: spec.glide, bloom: spec.bloom,
    bloomFrom: (spec.body ? 1 : 0) + Math.ceil(spec.count / 3),
    level: +(1 / strikePeak(spec.base, list)).toFixed(4),
  };
}
export const TECH_MATERIALS: readonly TechMaterial[] = SPECS.map(build);

/** Hammers: contact time factor, contact noise factor and the hammer's own ring. */
export const TECH_HAMMERS = [
  { name: "Rubber", contact: 3.2, noise: .2, ring: [] as const },
  { name: "Wood", contact: 1, noise: 1, ring: [] as const },
  { name: "Steel", contact: .45, noise: 1.8, ring: [[3150, .022, .3], [4730, .015, .2], [6420, .01, .12]] as const },
] as const;
/** Modes of the hammer ring at most. */
export const TECH_HAMMER_MODES = 3;
