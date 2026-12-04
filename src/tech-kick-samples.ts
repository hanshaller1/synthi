/* Tech Kick: the factory one-shots of the sample layer, six per kind and
   eight distorted tails. Every sample is synthesized deterministically on
   demand, so no recording, network access or third-party license is
   involved. The objects are modelled physically: a mallet and contact noise
   excite two-pole resonators with exact decay times, a body (the floor, the
   air in a cavity, the mass of the object) carries the low end, and a short
   room of early reflections places the hit like a close microphone would. */

export const TECH_SAMPLE_KINDS = ["Holz", "909", "Percussion", "Verzerrter Tail", "Plastik", "Kratzer", "Stein", "Metall"] as const;
export type TechSampleKind = (typeof TECH_SAMPLE_KINDS)[number];
export type TechSampleDescriptor = { id: string; name: string; kind: TechSampleKind; variant: number; duration: number };

/** Name and length in seconds of every variant, per kind. */
const VARIANTS: readonly (readonly (readonly [string, number])[])[] = [
  [["Block", .32], ["Kiste", .42], ["Bohle", .36], ["Cajón", .46], ["Tür", .5], ["Fass", .55]],
  [["Klick", .04], ["Anschlag", .15], ["Voll", .62], ["Tief", .9], ["Hart", .36], ["Punch", .26]],
  [["Rim", .15], ["Metall-Tick", .07], ["Shaker", .14], ["Tom", .5], ["Djembe", .45], ["Clap", .36]],
  [["Hardcore", .7], ["Rumble", .8], ["Gated", .42], ["Gabber", .7], ["Industrial", .8], ["Schranz", .46], ["Abgrund", 1], ["Fuzz", .56]],
  [["Hohlkörper", .26], ["Eimer", .36], ["Deckel", .2], ["Tonne", .52], ["Kanister", .36], ["Rohr", .3]],
  [["Vinyl", .2], ["Schaben", .26], ["Ratsche", .22], ["Kick-Scratch", .34], ["Reißen", .26], ["Kette", .42]],
  [["Kopfstein", .14], ["Fels", .22], ["Platte", .18], ["Beton", .26], ["Ziegel", .2], ["Vorschlaghammer", .32]],
  [["Rohr", .9], ["Blech", .72], ["Amboss", .9], ["Ölfass", 1], ["Stahlträger", 1], ["Container", 1]],
];
const descriptor = (kind: number, variant: number): TechSampleDescriptor => ({
  id: `tk-${kind}-${variant}`,
  name: `${TECH_SAMPLE_KINDS[kind]} · ${VARIANTS[kind][variant][0]}`,
  kind: TECH_SAMPLE_KINDS[kind],
  variant,
  duration: VARIANTS[kind][variant][1],
});
/** The first three variants of every kind came first; they keep their place
 * (and so their menu choice in saved patches). */
export const TECH_LEGACY_SAMPLE_COUNT = 3 * TECH_SAMPLE_KINDS.length;
export const TECH_SAMPLES: readonly TechSampleDescriptor[] = [
  ...VARIANTS.flatMap((list, kind) => list.slice(0, 3).map((_, variant) => descriptor(kind, variant))),
  ...VARIANTS.flatMap((list, kind) => list.slice(3).map((_, variant) => descriptor(kind, variant + 3))),
];

const tau = Math.PI * 2;
const T60 = 6.9078;
/** Decay to −60 dB after t60 seconds. */
const env = (t: number, t60: number) => t < 0 ? 0 : Math.exp(-T60 * t / t60);
const softClip = (x: number) => Math.tanh(x);

/** One-pole low- and high-pass helpers on a running state. */
class Pole {
  private y = 0;
  constructor(private readonly coefficient: number) {}
  static at(hz: number, rate: number) { return new Pole(1 - Math.exp(-tau * Math.min(hz, rate * .45) / rate)); }
  low(x: number) { this.y += this.coefficient * (x - this.y); return this.y; }
  high(x: number) { return x - this.low(x); }
}
/** Trapezoidal state-variable band-pass with unity gain at its center. */
class Band {
  private a = 0;
  private b = 0;
  private readonly g: number;
  private readonly k: number;
  constructor(hz: number, q: number, rate: number) {
    this.g = Math.tan(Math.PI * Math.min(hz, rate * .45) / rate);
    this.k = 1 / q;
  }
  run(x: number) {
    const { g, k } = this, a1 = 1 / (1 + g * (g + k)), v3 = x - this.b;
    const v1 = a1 * this.a + g * a1 * v3, v2 = this.b + g * a1 * this.a + g * g * a1 * v3;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    return k * v1;
  }
}
/** Resonant low-pass with a cutoff that may move on every sample. */
class Sweep {
  private a = 0;
  private b = 0;
  constructor(private readonly rate: number) {}
  low(x: number, hz: number, q: number) {
    const g = Math.tan(Math.PI * Math.min(hz, this.rate * .45) / this.rate), k = 1 / q;
    const v1 = (this.a + g * (x - this.b)) / (1 + g * (g + k));
    const v2 = this.b + g * v1;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    return v2;
  }
}

/** A resonance: frequency, T60 and the amplitude an impulse of unit sum rings at. */
type Mode = readonly [hz: number, t60: number, amp: number];
/** Two-pole resonators with exact decay times. With `glide`, every mode
 * starts that share higher and falls back with `glideTime` – the tension of
 * a membrane or the pitch drop of a struck cavity. */
class Bank {
  private readonly y1: Float64Array;
  private readonly y2: Float64Array;
  private readonly r: Float64Array;
  constructor(private readonly modes: readonly Mode[], private readonly rate: number, private readonly glide = 0, private readonly glideTime = .03) {
    this.y1 = new Float64Array(modes.length);
    this.y2 = new Float64Array(modes.length);
    this.r = Float64Array.from(modes, ([, t60]) => Math.exp(-T60 / (t60 * rate)));
  }
  run(x: number, t: number) {
    const bend = this.glide ? 1 + this.glide * Math.exp(-t / this.glideTime) : 1;
    let out = 0;
    for (let k = 0; k < this.modes.length; k++) {
      const [hz, , amp] = this.modes[k];
      const w = tau * hz * bend / this.rate;
      if (w > 2.9) continue;
      const r = this.r[k];
      const y = 2 * r * Math.cos(w) * this.y1[k] - r * r * this.y2[k] + x;
      this.y2[k] = this.y1[k];
      this.y1[k] = y;
      out += amp * Math.sin(w) * y;
    }
    return out;
  }
}
/** Deterministic pseudo-random numbers in [0, 1). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
/** A dense set of inharmonic modes between `low` and `high` Hz: decay
 * times move from `t60Low` to `t60High`, the level falls with `tilt` per
 * octave-ish, and the whole set rings at about `amp`. */
function cloud(seed: number, count: number, low: number, high: number, t60Low: number, t60High: number, tilt: number, amp: number): Mode[] {
  const next = random(seed);
  const modes = Array.from({ length: count }, (_, i): Mode => {
    const x = (i + .5 + (next() - .5) * .8) / count;
    const hz = low * (high / low) ** x;
    return [hz, t60Low * (t60High / t60Low) ** x, (hz / low) ** -tilt * (.45 + .55 * next())];
  });
  const power = Math.sqrt(modes.reduce((sum, [, , a]) => sum + a * a, 0)) || 1;
  return modes.map(([hz, t60, a]) => [hz, t60, a * amp / power]);
}
/** A body thump: a sine that starts `drop` higher and falls to `hz` with
 * time constant `dropTime`. */
const thump = (t: number, hz: number, drop: number, dropTime: number, t60: number) =>
  Math.sin(tau * (hz * t + hz * drop * dropTime * (1 - Math.exp(-t / dropTime)))) * env(t, t60) * Math.min(1, t / .0006);
/** Phase of a kick tone with a fast and a slow pitch drop (ratios above `hz`). */
const kickPhase = (t: number, hz: number, fast: number, fastTime: number, slow = 0, slowTime = .1) =>
  hz * t + hz * fast * fastTime * (1 - Math.exp(-t / fastTime)) + hz * slow * slowTime * (1 - Math.exp(-t / slowTime));
/** Short raised-cosine half pulse. */
const pulse = (t: number, width: number) => t < width ? Math.sin(Math.PI * t / width) : 0;

type Voice = (t: number) => number;
type Context = { rate: number; noise: () => number };
type Recipe = { room: number; make: (c: Context) => Voice };
/** A struck object: a mallet of `width` seconds plus contact noise excite
 * the resonator banks; `extra` adds what is not resonant. */
function struck(c: Context, width: number, contact: number, banks: readonly Bank[], extra?: Voice, contactHz = 3500): Voice {
  const smooth = Pole.at(contactHz, c.rate);
  const count = Math.max(2, Math.round(width * c.rate));
  return (t) => {
    const n = Math.round(t * c.rate);
    let x = n < count ? (1 - Math.cos(tau * n / count)) / count : 0;
    x += contact * smooth.low(c.noise()) * env(t, .0025);
    let out = 0;
    for (const bank of banks) out += bank.run(x, t);
    return out + (extra ? extra(t) : 0);
  };
}
const bank = (c: Context, modes: readonly Mode[], glide = 0, glideTime = .03) => new Bank(modes, c.rate, glide, glideTime);
/** The free-bar mode ratios of a struck tube and the Bessel ratios of a membrane. */
const membrane = (hz: number, t60: number, amp: number): Mode[] =>
  [1, 1.59, 2.14, 2.3, 2.65, 2.92].map((ratio, k): Mode => [hz * ratio, t60 * [1, .56, .4, .31, .24, .2][k], amp * [1, .55, .4, .3, .22, .18][k]]);

/** One recipe per sample, by kind and variant. */
const RECIPES: readonly (readonly Recipe[])[] = [
  // Holz
  [
    { room: .22, make: (c) => struck(c, .0009, .04, [bank(c, [[318, .15, 1], [770, .075, .5], [1262, .045, .3], [1860, .03, .18], [2610, .02, .1]])],
      (t) => .9 * thump(t, 96, .7, .012, .14)) },
    { room: .3, make: (c) => {
      const thud = Pole.at(400, c.rate);
      return struck(c, .0016, .05, [bank(c, [[88, .24, 1.1]], .3, .02), bank(c, cloud(11, 14, 160, 1400, .18, .05, .6, .8))],
        (t) => .25 * thud.low(c.noise()) * env(t, .02), 2000);
    } },
    { room: .22, make: (c) => struck(c, .0011, .04, [bank(c, [[182, .13, 1], [468, .08, .55], [905, .05, .32], [1540, .035, .18], [2380, .022, .1]])],
      (t) => thump(t, 70, .8, .01, .2)) },
    { room: .3, make: (c) => {
      const slap = new Band(1800, 1.2, c.rate);
      return struck(c, .0022, .03, [bank(c, [[78, .32, 1.3]], .25, .025), bank(c, cloud(13, 12, 120, 900, .12, .04, .5, .7))],
        (t) => .5 * slap.run(c.noise()) * env(t, .006));
    } },
    { room: .45, make: (c) => {
      const latch = Pole.at(3000, c.rate);
      return struck(c, .003, .05, [bank(c, cloud(17, 18, 90, 1100, .25, .06, .8, .9))],
        (t) => 1.1 * thump(t, 62, .5, .015, .26) + (t >= .003 ? .3 * latch.high(c.noise()) * env(t - .003, .004) : 0), 1500);
    } },
    { room: .3, make: (c) => struck(c, .002, .04, [bank(c, [[105, .36, 1.2]], .2, .03),
      bank(c, [[212, .2, .7], [318, .16, .5], [505, .11, .4], [762, .08, .28], [1130, .05, .18]])]) },
  ],
  // 909
  [
    { room: 0, make: (c) => {
      const click = Pole.at(2500, c.rate);
      return (t) => .85 * pulse(t, .0009) + .45 * click.high(c.noise()) * env(t, .006) + .5 * thump(t, 160, 1, .004, .025);
    } },
    { room: 0, make: (c) => {
      const click = Pole.at(2500, c.rate);
      return (t) => .7 * pulse(t, .0008) + .35 * click.high(c.noise()) * env(t, .005)
        + Math.sin(tau * kickPhase(t, 62, 9, .009)) * env(t, .12);
    } },
    { room: 0, make: (c) => {
      const click = Pole.at(2500, c.rate);
      return (t) => .55 * pulse(t, .0008) + .25 * click.high(c.noise()) * env(t, .004)
        + softClip(1.4 * Math.sin(tau * (52 * t + 480 * .012 * (1 - Math.exp(-t / .012)) + 30 * .07 * (1 - Math.exp(-t / .07))))) * env(t, .58) * .9;
    } },
    { room: 0, make: (c) => {
      const click = Pole.at(2500, c.rate);
      return (t) => .4 * pulse(t, .0008) + .15 * click.high(c.noise()) * env(t, .004)
        + softClip(1.2 * Math.sin(tau * kickPhase(t, 46, 5, .014, .5, .06))) * env(t, .85);
    } },
    { room: 0, make: (c) => {
      const click = Pole.at(2500, c.rate);
      return (t) => .5 * pulse(t, .0007) + .3 * click.high(c.noise()) * env(t, .004)
        + softClip(3.5 * Math.sin(tau * kickPhase(t, 55, 9, .01, .6, .05))) * env(t, .32) * .85;
    } },
    { room: 0, make: () => (t) => .45 * pulse(t, .0008) + softClip(1.8 * Math.sin(tau * kickPhase(t, 60, 6, .004, 3, .025))) * env(t, .22) },
  ],
  // Percussion
  [
    { room: .15, make: (c) => {
      const edge = Pole.at(2500, c.rate);
      return struck(c, .0004, .03, [bank(c, [[185, .1, .9], [412, .06, .45], [1720, .05, .7], [2630, .03, .3]])],
        (t) => .5 * edge.high(c.noise()) * env(t, .008));
    } },
    { room: .1, make: (c) => struck(c, .0003, .02, [bank(c, [[2110, .05, .6], [3120, .042, .45], [4330, .034, .32], [5810, .026, .22]])],
      (t) => .4 * thump(t, 140, .5, .005, .03)) },
    // Shaker: band-passed noise with a soft attack.
    { room: 0, make: (c) => {
      const band = new Band(6200, 1.4, c.rate);
      return (t) => 2.2 * band.run(c.noise()) * Math.min(1, t / .012) * env(Math.max(0, t - .012), .11);
    } },
    { room: .3, make: (c) => struck(c, .0007, .05, [bank(c, membrane(92, .45, 1), .35, .04)]) },
    { room: .2, make: (c) => {
      const slap = new Band(2500, 1, c.rate);
      return struck(c, .0012, .04, [bank(c, [[72, .3, 1.2]], .2, .03), bank(c, cloud(41, 10, 300, 2500, .08, .03, .4, .6))],
        (t) => .6 * slap.run(c.noise()) * env(t, .008));
    } },
    { room: .35, make: (c) => {
      const band = new Band(1150, 1.1, c.rate);
      const bursts = [[0, .8], [.009, .9], [.018, .85], [.028, 1]] as const;
      return (t) => {
        let level = 0;
        for (const [at, gain] of bursts) if (t >= at) level += gain * env(t - at, at === .028 ? .13 : .004 * T60);
        return 2.4 * band.run(c.noise()) * level + .35 * thump(t, 118, .5, .006, .05);
      };
    } },
  ],
  // Verzerrter Tail
  [
    // Hardcore: a falling, overdriven tone with a resonant peak.
    { room: 0, make: (c) => {
      const band = new Band(410, 3, c.rate);
      return (t) => {
        const driven = softClip(7 * Math.sin(tau * (56 * t + 12 * .18 * (1 - Math.exp(-t / .18)))));
        return softClip(2.4 * (driven + 1.6 * band.run(driven))) * .8 * Math.min(1, t / .004) * env(t, .7);
      };
    } },
    // Rumble: a low, ducked rumble that swells after the hit.
    { room: 0, make: (c) => {
      const low = Pole.at(90, c.rate), low2 = Pole.at(140, c.rate);
      return (t) => {
        const rumble = low.low(low2.low(c.noise())) * 9;
        const tone = Math.sin(tau * 47 * t + 2.4 * rumble);
        return softClip(2.2 * (.65 * tone + .9 * rumble)) * Math.min(1, t / .06) ** 2 * env(Math.max(0, t - .06), .72) * .8;
      };
    } },
    // Gated: distorted noise and tone, gated hard at 380 ms.
    { room: 0, make: (c) => {
      const band = new Band(1800, 3, c.rate);
      return (t) => {
        const grit = band.run(c.noise()) * 3;
        const gate = t < .36 ? 1 : Math.max(0, 1 - (t - .36) / .02);
        return softClip(4 * (.7 * Math.sin(tau * 62 * t) + grit)) * .7 * Math.min(1, t / .003) * gate * (1 - .45 * t / .38);
      };
    } },
    // Gabber: an almost square, falling tone through a resonant mid peak.
    { room: 0, make: (c) => {
      const band = new Band(700, 2.5, c.rate);
      return (t) => {
        const driven = softClip(10 * Math.sin(tau * kickPhase(t, 58, 5, .012, .25, .12)));
        return softClip(1.8 * (.7 * driven + 1.3 * band.run(driven))) * .8 * Math.min(1, t / .003) * env(t, .65);
      };
    } },
    // Industrial: tone, ring modulation and noise into a wavefolder.
    { room: 0, make: (c) => {
      const band = new Band(900, 2, c.rate), low = Pole.at(2600, c.rate);
      return (t) => {
        const tone = Math.sin(tau * kickPhase(t, 52, 3, .02));
        const folded = Math.sin(3.2 * (tone * (1 + .35 * Math.sin(tau * 173 * t)) + .4 * band.run(c.noise())));
        return softClip(1.6 * low.low(folded)) * .85 * Math.min(1, t / .003) * env(t, .75);
      };
    } },
    // Schranz: hard, short tone with a resonant band of grit.
    { room: 0, make: (c) => {
      const grit = new Band(1600, 2.5, c.rate), peak = new Band(1300, 3, c.rate);
      return (t) => {
        const y = softClip(5 * (Math.sin(tau * kickPhase(t, 66, 4, .01)) + .45 * grit.run(c.noise())));
        return softClip(1.5 * (y + peak.run(y))) * .75 * Math.min(1, t / .002) * env(t, .42);
      };
    } },
    // Abgrund: a long tail that falls from 72 to 38 Hz under a closing resonant filter.
    { room: 0, make: (c) => {
      const sweep = new Sweep(c.rate);
      return (t) => {
        const phase = 38 * t + 34 * .3 * (1 - Math.exp(-t / .3));
        const driven = softClip(6 * Math.sin(tau * phase) + .8 * Math.sin(2 * tau * phase));
        const resonant = sweep.low(driven, 160 + 900 * Math.exp(-t / .25), 2);
        return softClip(1.4 * (.6 * driven + resonant)) * .85 * Math.min(1, t / .004) * env(t, .95);
      };
    } },
    // Fuzz: a square wave and its rectified octave.
    { room: 0, make: (c) => {
      const dc = Pole.at(30, c.rate);
      return (t) => {
        const tone = Math.sin(tau * kickPhase(t, 60, 1, .08));
        const y = .65 * softClip(9 * tone) + .45 * softClip(6 * (Math.abs(tone) - .5));
        return softClip(1.4 * dc.high(y)) * .8 * Math.min(1, t / .003) * env(t, .5);
      };
    } },
  ],
  // Plastik
  [
    { room: .2, make: (c) => struck(c, .0012, .04, [bank(c, [[140, .13, 1]], .15, .015), bank(c, [[395, .1, .7], [1010, .045, .3], [1870, .025, .15]])]) },
    { room: .3, make: (c) => struck(c, .0018, .04, [bank(c, [[108, .22, 1.2]], .25, .02), bank(c, [[205, .2, .8], [545, .1, .45], [1240, .04, .25]])], undefined, 2500) },
    { room: .2, make: (c) => struck(c, .0006, .05, [bank(c, [[160, .08, .7]]), bank(c, [[680, .09, .8], [1480, .07, .55], [2410, .05, .3], [3960, .03, .15]])]) },
    { room: .35, make: (c) => struck(c, .0025, .03, [bank(c, [[72, .3, 1.3]], .3, .025), bank(c, cloud(53, 12, 150, 1200, .16, .04, .6, .7))], undefined, 1800) },
    { room: .25, make: (c) => struck(c, .0015, .04, [bank(c, [[125, .18, 1.1]], .1, .02), bank(c, [[290, .12, .7], [610, .08, .45], [980, .06, .3], [1650, .04, .18]])]) },
    // A slapped pipe, closed at one end: odd harmonics.
    { room: .2, make: (c) => struck(c, .0008, .06, [bank(c, [[95, .2, 1], [285, .12, .5], [475, .08, .3], [665, .06, .2]], .05, .01)]) },
  ],
  // Kratzer
  [
    // Vinyl: a kick on a record, pushed forward and pulled back once.
    { room: 0, make: (c) => {
      const band = new Band(2600, 1.2, c.rate);
      const length = .16, depth = .09;
      return (t) => {
        const u = tau * Math.min(t, length) / length;
        const position = depth * .5 * (1 - Math.cos(u));
        const speed = Math.abs(depth * Math.PI / length * Math.sin(u));
        const tone = softClip(1.6 * Math.sin(tau * kickPhase(position, 55, 6, .012)) * env(position, .4));
        return (tone + .5 * band.run(c.noise()) * speed) * Math.min(1, t / .002) * (t < length ? 1 : Math.max(0, 1 - (t - length) / .015));
      };
    } },
    // Schaben: metal scraped across metal, a stick-slip band of noise with a low rub.
    { room: 0, make: (c) => {
      const band = new Band(3200, 4, c.rate), rub = Pole.at(120, c.rate);
      return (t) => {
        const slip = Math.max(0, Math.sin(tau * 55 * t + 3 * Math.sin(tau * 7 * t))) ** 3;
        return (2.6 * band.run(c.noise()) + 6 * rub.low(c.noise())) * (.35 + .65 * slip) * Math.min(1, t / .01) * env(Math.max(0, t - .01), .25);
      };
    } },
    // Ratsche: a speeding-up train of clicks through a resonance.
    { room: 0, make: (c) => {
      const band = new Band(2500, 8, c.rate);
      const teeth = (time: number) => Math.floor(40 * time + 150 * time * time);
      return (t) => {
        const click = t > 0 && teeth(t) !== teeth(t - 1 / c.rate) ? 1 : 0;
        return 6 * band.run(click + .05 * c.noise()) * env(t, .26);
      };
    } },
    // Kick-Scratch: two strokes back and forth over a deep kick.
    { room: 0, make: (c) => {
      const band = new Band(2200, 1.2, c.rate);
      const knots = [[0, 0], [.09, .12], [.16, .02], [.27, .16]] as const;
      const at = (t: number) => {
        for (let i = 1; i < knots.length; i++) if (t <= knots[i][0]) {
          const [t0, p0] = knots[i - 1], [t1, p1] = knots[i];
          return p0 + (p1 - p0) * .5 * (1 - Math.cos(Math.PI * (t - t0) / (t1 - t0)));
        }
        return knots[knots.length - 1][1];
      };
      return (t) => {
        const position = at(t), speed = Math.abs(position - at(t - 1 / c.rate)) * c.rate;
        const tone = softClip(1.8 * Math.sin(tau * kickPhase(position, 50, 7, .012)) * env(position, .45));
        const end = knots[knots.length - 1][0];
        return (tone + .4 * band.run(c.noise()) * Math.min(2, speed)) * Math.min(1, t / .002) * (t < end ? 1 : Math.max(0, 1 - (t - end) / .02));
      };
    } },
    // Reißen: tearing tape, a band of noise with crackles and a low tear.
    { room: .15, make: (c) => {
      const tear = new Band(700, .8, c.rate), crack = new Band(1800, 2, c.rate), low = Pole.at(150, c.rate);
      return (t) => {
        const swell = Math.min(1, t / .02) * env(Math.max(0, t - .02), .2);
        const impulse = c.noise() > .86 ? c.noise() * 8 : 0;
        return (1.6 * tear.run(c.noise()) + crack.run(impulse) + 5 * low.low(c.noise())) * swell;
      };
    } },
    // Kette: a chain dropped on the floor, grains of metal over a thud.
    { room: .3, make: (c) => {
      const metal = bank(c, cloud(61, 16, 900, 5200, .05, .02, .3, 1));
      const next = random(67);
      const thud = Pole.at(300, c.rate);
      return (t) => {
        const grain = next() < .02 * Math.exp(-t / .12) ? (next() - .5) * 2 : 0;
        return metal.run(grain, t) + 1.4 * thump(t, 80, .6, .01, .1) + .8 * thud.low(c.noise()) * env(t, .03);
      };
    } },
  ],
  // Stein
  [
    { room: .2, make: (c) => struck(c, .0005, .05, [bank(c, [[640, .045, .8], [1510, .032, .5], [2350, .022, .3], [3420, .015, .15]])],
      (t) => .8 * thump(t, 120, .5, .006, .05), 5000) },
    { room: .3, make: (c) => {
      const thud = Pole.at(420, c.rate);
      return struck(c, .0012, .04, [bank(c, [[158, .08, .8], [412, .045, .5], [776, .028, .3]])],
        (t) => thump(t, 85, .6, .008, .09) + 1.4 * thud.low(c.noise()) * env(t, .025));
    } },
    { room: .2, make: (c) => struck(c, .0007, .05, [bank(c, [[620, .07, 1], [1480, .045, .55], [2390, .03, .35]])],
      (t) => .8 * thump(t, 110, .4, .006, .07)) },
    { room: .35, make: (c) => {
      const dust = Pole.at(1500, c.rate);
      return struck(c, .0015, .04, [bank(c, cloud(71, 20, 120, 2000, .045, .012, 1, .8))],
        (t) => 1.3 * thump(t, 58, .4, .008, .12) + .3 * dust.low(c.noise()) * env(t, .01));
    } },
    { room: .2, make: (c) => struck(c, .001, .05, [bank(c, [[330, .06, 1], [780, .04, .6], [1350, .03, .4], [2100, .02, .2]])],
      (t) => .8 * thump(t, 95, .5, .007, .06)) },
    { room: .35, make: (c) => struck(c, .0004, .06, [bank(c, cloud(83, 14, 200, 2500, .05, .015, .8, .7)), bank(c, [[2900, .04, .4], [4100, .03, .2]])],
      (t) => 1.2 * thump(t, 70, .5, .01, .15), 6000) },
  ],
  // Metall
  [
    { room: .3, make: (c) => struck(c, .001, .03, [bank(c, [[260, .95, .6], [718, .6, .36], [1404, .35, .2], [2322, .2, .12]])],
      (t) => 1.4 * thump(t, 90, .5, .01, .22)) },
    { room: .35, make: (c) => struck(c, .0015, .04, [bank(c, cloud(97, 26, 110, 3200, .7, .18, .7, 1))],
      (t) => .8 * thump(t, 75, .4, .01, .12)) },
    { room: .3, make: (c) => struck(c, .0005, .03, [bank(c, [[520, .5, .45], [1960, .9, .4], [2840, .75, .3], [4410, .4, .15]])],
      (t) => 1.4 * thump(t, 110, .4, .006, .18)) },
    { room: .4, make: (c) => struck(c, .002, .04, [bank(c, [[85, .45, 1.3]], .25, .03), bank(c, cloud(101, 24, 140, 2600, .8, .25, .6, .8))]) },
    { room: .35, make: (c) => struck(c, .0007, .03, [bank(c, [[150, .9, 1], [412, .85, .8], [790, .7, .6], [1290, .6, .45], [1910, .5, .35], [2640, .4, .25]])],
      (t) => .9 * thump(t, 70, .4, .01, .14)) },
    { room: .55, make: (c) => {
      const clank = bank(c, [[2210, .12, .5], [3370, .09, .3]]);
      const latch = Math.round(.015 * c.rate);
      return struck(c, .003, .04, [bank(c, cloud(113, 30, 60, 1500, .9, .2, .9, 1))],
        (t) => 1.4 * thump(t, 48, .6, .02, .35) + clank.run(Math.round(t * c.rate) === latch ? 1 : 0, t), 1500);
    } },
  ],
];

/** Early reflections of a small room, darker than the direct sound. */
function addRoom(data: Float32Array, rate: number, amount: number) {
  if (amount <= 0) return;
  const taps = [[4.3, .5], [7.9, .38], [12.1, .3], [17.3, .22], [23.9, .15], [31.1, .1]] as const;
  const dark = Pole.at(2500, rate);
  const wet = Float32Array.from(data, (x) => dark.low(x));
  for (let i = data.length - 1; i >= 0; i--) {
    let sum = 0;
    for (const [ms, gain] of taps) {
      const j = i - Math.round(ms * .001 * rate);
      if (j >= 0) sum += gain * wet[j];
    }
    data[i] += amount * sum;
  }
}

const cache = new Map<string, Float32Array<ArrayBuffer>>();
/** Mono PCM of one factory sample, peak-normalized to 0.9. The result is
 * shared between callers and must not be changed. */
export function techSampleData(id: string, rate: number): Float32Array<ArrayBuffer> {
  const key = `${id}@${rate}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const sample = TECH_SAMPLES.find((entry) => entry.id === id);
  if (!sample) return new Float32Array(0);
  const kind = TECH_SAMPLE_KINDS.indexOf(sample.kind);
  const data = new Float32Array(Math.ceil(sample.duration * rate));
  let seed = 2463534242 ^ (kind * 7919 + sample.variant * 104729);
  const noise = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 2147483648 - 1;
  };
  const recipe = RECIPES[kind][sample.variant];
  const voice = recipe.make({ rate, noise });
  for (let i = 0; i < data.length; i++) data[i] = voice(i / rate);
  addRoom(data, rate, recipe.room);
  // Every sample fades out over its last 4 ms, so it ends at zero.
  for (let i = 0; i < data.length; i++) data[i] *= Math.max(0, Math.min(1, (sample.duration - i / rate) / .004));
  let peak = 0;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  const scale = peak > 1e-6 ? .9 / peak : 0;
  for (let i = 0; i < data.length; i++) data[i] *= scale;
  cache.set(key, data);
  while (cache.size > 24) cache.delete(cache.keys().next().value!);
  return data;
}
