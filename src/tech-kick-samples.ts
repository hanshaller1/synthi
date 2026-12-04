/* Tech Kick: the 24 factory one-shots of the sample layer, three per
   kind. Every sample is synthesized deterministically on demand, so no
   recording, network access or third-party license is involved. */

export const TECH_SAMPLE_KINDS = ["Holz", "909", "Percussion", "Verzerrter Tail", "Plastik", "Kratzer", "Stein", "Metall"] as const;
export type TechSampleDescriptor = { id: string; name: string; kind: (typeof TECH_SAMPLE_KINDS)[number]; variant: number; duration: number };

const names = [
  ["Block", "Kiste", "Claves"],
  ["Klick", "Anschlag", "Voll"],
  ["Rim", "Metall-Tick", "Shaker"],
  ["Hardcore", "Rumble", "Gated"],
  ["Hohlkörper", "Eimer", "Deckel"],
  ["Vinyl", "Schaben", "Ratsche"],
  ["Kiesel", "Fels", "Platte"],
  ["Rohr", "Blech", "Amboss"],
] as const;
const durations = [
  [.16, .3, .22],
  [.03, .12, .62],
  [.12, .07, .14],
  [.7, .8, .42],
  [.2, .32, .14],
  [.18, .26, .22],
  [.06, .14, .12],
  [1, .7, .9],
] as const;
export const TECH_SAMPLES: readonly TechSampleDescriptor[] = names.flatMap((list, kind) => list.map((name, variant) => ({
  id: `tk-${kind}-${variant}`,
  name: `${TECH_SAMPLE_KINDS[kind]} · ${name}`,
  kind: TECH_SAMPLE_KINDS[kind],
  variant,
  duration: durations[kind][variant],
})));

const tau = Math.PI * 2;
/** Decaying partial with an exact T60 (seconds to −60 dB). */
const mode = (t: number, hz: number, t60: number, phase = 0) => Math.sin(tau * hz * t + phase) * Math.exp(-6.9078 * t / t60);
const env = (t: number, t60: number) => Math.exp(-6.9078 * t / t60);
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

function render(kind: number, variant: number, t: number, noise: () => number, state: Record<string, Pole | Band>, rate: number) {
  switch (kind * 3 + variant) {
    // Holz · Block: few low-mid modes; the upper ones die first.
    case 0: {
      const click = (state.click as Pole).high(noise()) * env(t, .004);
      return mode(t, 612, .12) + .5 * mode(t, 1574, .05, .4) + .27 * mode(t, 2655, .026, 1.1) + .35 * click;
    }
    // Holz · Kiste: a mallet on a wooden box, hollow low thud with a knock.
    case 1: {
      const thud = (state.thud as Pole).low(noise()) * env(t, .03);
      return .9 * mode(t, 176, .2) + .55 * mode(t, 412, .09, .3) + .35 * mode(t, 968, .035, .9) + 1.6 * thud;
    }
    // Holz · Claves: bright hardwood with a dominant high mode.
    case 2: return mode(t, 2480, .2) + .3 * mode(t, 6230, .05, .6) + .2 * (state.click as Pole).high(noise()) * env(t, .002);
    // 909 · Klick: the beater click alone, a pulse and a high noise burst.
    case 3: {
      const pulse = t < .0009 ? Math.sin(Math.PI * t / .0009) : 0;
      return .85 * pulse + .45 * (state.click as Pole).high(noise()) * env(t, .006);
    }
    // 909 · Anschlag: click plus the first, fast pitch drop of the body.
    case 4: {
      const pulse = t < .0008 ? Math.sin(Math.PI * t / .0008) : 0;
      const phase = 95 * t + 960 * .009 * (1 - Math.exp(-t / .009));
      return .7 * pulse + .35 * (state.click as Pole).high(noise()) * env(t, .005)
        + Math.sin(tau * phase) * env(t, .1);
    }
    // 909 · Voll: a complete analog-style kick with its own sub.
    case 5: {
      const pulse = t < .0008 ? Math.sin(Math.PI * t / .0008) : 0;
      const phase = 52 * t + 480 * .012 * (1 - Math.exp(-t / .012)) + 30 * .07 * (1 - Math.exp(-t / .07));
      return .55 * pulse + .25 * (state.click as Pole).high(noise()) * env(t, .004)
        + softClip(1.4 * Math.sin(tau * phase)) * env(t, .58) * .9;
    }
    // Percussion · Rim: a dry rimshot, two modes and a short noise edge.
    case 6: return .7 * mode(t, 1720, .05) + .45 * mode(t, 462, .07, .5) + .5 * (state.click as Pole).high(noise()) * env(t, .008);
    // Percussion · Metall-Tick: inharmonic high partials, very short.
    case 7: return [3120, 4330, 5810, 7460].reduce((sum, hz, i) => sum + mode(t, hz, .05 - i * .008, i) / (1 + i * .3), 0) * .55;
    // Percussion · Shaker: band-passed noise with a soft attack.
    case 8: return 2.2 * (state.band as Band).run(noise()) * Math.min(1, t / .012) * env(Math.max(0, t - .012), .11);
    // Verzerrter Tail · Hardcore: a falling, overdriven tone with a resonant peak.
    case 9: {
      const phase = 56 * t + 12 * .18 * (1 - Math.exp(-t / .18));
      const tone = Math.sin(tau * phase);
      const driven = softClip(7 * tone);
      const peak = (state.band as Band).run(driven);
      return softClip(2.4 * (driven + 1.6 * peak)) * .8 * Math.min(1, t / .004) * env(t, .7);
    }
    // Verzerrter Tail · Rumble: a low, ducked rumble that swells after the hit.
    case 10: {
      const low = (state.low as Pole).low((state.low2 as Pole).low(noise())) * 9;
      const tone = Math.sin(tau * 47 * t + 2.4 * low);
      const swell = Math.min(1, t / .06) ** 2;
      return softClip(2.2 * (.65 * tone + .9 * low)) * swell * env(Math.max(0, t - .06), .72) * .8;
    }
    // Verzerrter Tail · Gated: distorted noise and tone, gated hard at 380 ms.
    case 11: {
      const tone = Math.sin(tau * 62 * t);
      const grit = (state.band as Band).run(noise()) * 3;
      const gate = t < .36 ? 1 : Math.max(0, 1 - (t - .36) / .02);
      return softClip(4 * (.7 * tone + grit)) * .7 * Math.min(1, t / .003) * gate * (1 - .45 * t / .38);
    }
    // Plastik · Hohlkörper: a hollow "tok", one clear mode over weaker upper ones.
    case 12: return mode(t, 395, .13) + .45 * mode(t, 1010, .05, .5) + .25 * mode(t, 1870, .025, 1.2)
      + .4 * (state.click as Pole).high(noise()) * env(t, .003);
    // Plastik · Eimer: a large plastic bucket, low and boomy.
    case 13: return .9 * mode(t, 205, .24) + .5 * mode(t, 545, .1, .4) + .3 * mode(t, 1240, .04, .9)
      + 1.2 * (state.thud as Pole).low(noise()) * env(t, .02);
    // Plastik · Deckel: a thin lid, bright and short.
    case 14: return mode(t, 1480, .09) + .6 * mode(t, 2410, .06, .7) + .35 * mode(t, 3960, .03, 1.5)
      + .5 * (state.click as Pole).high(noise()) * env(t, .002);
    // Kratzer · Vinyl: a tone on a record pushed forward and pulled back once.
    case 15: {
      const length = .16, depth = .09;
      const position = depth * .5 * (1 - Math.cos(tau * Math.min(t, length) / length));
      const speed = Math.abs(depth * Math.PI / length * Math.sin(tau * Math.min(t, length) / length));
      const tone = softClip(2.5 * Math.sin(tau * 220 * position));
      const grit = (state.band as Band).run(noise()) * speed;
      return (tone + .8 * grit) * Math.min(1, t / .002) * (t < length ? 1 : Math.max(0, 1 - (t - length) / .015));
    }
    // Kratzer · Schaben: metal scraped across metal, a stick-slip band of noise.
    case 16: {
      const slip = Math.max(0, Math.sin(tau * 55 * t + 3 * Math.sin(tau * 7 * t))) ** 3;
      return 2.6 * (state.band as Band).run(noise()) * (.35 + .65 * slip) * Math.min(1, t / .01) * env(Math.max(0, t - .01), .25);
    }
    // Kratzer · Ratsche: a speeding-up train of clicks through a resonance.
    case 17: {
      const teeth = (time: number) => Math.floor(40 * time + 150 * time * time);
      const click = t > 0 && teeth(t) !== teeth(t - 1 / rate) ? 1 : 0;
      return 6 * (state.band as Band).run(click + .05 * noise()) * env(t, .26);
    }
    // Stein · Kiesel: a pebble, very short and high.
    case 18: return mode(t, 3150, .03) + .7 * mode(t, 4720, .022, .8) + .5 * mode(t, 6880, .015, 1.9)
      + .6 * (state.click as Pole).high(noise()) * env(t, .0015);
    // Stein · Fels: a heavily damped rock, mostly a dense low knock.
    case 19: return 1.8 * (state.thud as Pole).low(noise()) * env(t, .025) + .8 * mode(t, 158, .07)
      + .5 * mode(t, 412, .04, .6) + .3 * mode(t, 776, .025, 1.3);
    // Stein · Platte: a stone slab, a dry mid knock.
    case 20: return mode(t, 830, .07) + .55 * mode(t, 1970, .045, .5) + .35 * mode(t, 3160, .03, 1.1)
      + .5 * (state.click as Pole).high(noise()) * env(t, .004);
    // Metall · Rohr: a struck tube, the free-bar mode ratios 1 : 2.76 : 5.40.
    case 21: return mode(t, 610, .95) + .6 * mode(t, 1681, .6, .3) + .35 * mode(t, 3296, .35, 1.1)
      + .3 * (state.click as Pole).high(noise()) * env(t, .002);
    // Metall · Blech: a sheet with many inharmonic modes.
    case 22: return [433, 691, 1029, 1408, 1937, 2611, 3330, 4250]
      .reduce((sum, hz, i) => sum + mode(t, hz, .6 - i * .05, i * .7) / (1 + .25 * i), 0) * .45
      + .4 * (state.click as Pole).high(noise()) * env(t, .01);
    // Metall · Amboss: an anvil, a high, long ring over a short low body.
    default: return .5 * mode(t, 520, .5) + mode(t, 1960, .9, .4) + .8 * mode(t, 2840, .75, 1.2) + .3 * mode(t, 4410, .4, 2)
      + .4 * (state.click as Pole).high(noise()) * env(t, .002);
  }
}

/** Center and Q of the band-pass per sample index, where one is used. */
const BANDS: Partial<Record<number, readonly [number, number]>> = {
  8: [6200, 1.4], 9: [410, 3], 11: [1800, 3], 15: [2600, 1.2], 16: [3200, 4], 17: [2500, 8],
};
/** Mono PCM of one factory sample, peak-normalized to 0.9. */
export function techSampleData(id: string, rate: number): Float32Array<ArrayBuffer> {
  const descriptor = TECH_SAMPLES.find((sample) => sample.id === id);
  if (!descriptor) return new Float32Array(0);
  const kind = TECH_SAMPLE_KINDS.indexOf(descriptor.kind);
  const data = new Float32Array(Math.ceil(descriptor.duration * rate));
  let seed = 2463534242 ^ (kind * 7919 + descriptor.variant * 104729);
  const noise = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 2147483648 - 1;
  };
  const state: Record<string, Pole | Band> = {
    click: Pole.at(2500, rate), thud: Pole.at(420, rate), low: Pole.at(90, rate), low2: Pole.at(140, rate),
    band: new Band(...(BANDS[kind * 3 + descriptor.variant] ?? [1000, 1.4]), rate),
  };
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    // Every sample fades out over its last 4 ms, so it ends at zero.
    const fade = Math.min(1, (descriptor.duration - t) / .004);
    data[i] = render(kind, descriptor.variant, t, noise, state, rate) * Math.max(0, fade);
  }
  let peak = 0;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  const scale = peak > 1e-6 ? .9 / peak : 0;
  for (let i = 0; i < data.length; i++) data[i] *= scale;
  return data;
}
