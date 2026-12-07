/** Bundled, deterministic synthesis resources. No network or third-party sample licenses required. */
export const WAVETABLE_TYPES = [
  "Analog",
  "Digital",
  "Formant",
  "Harmonic",
  "Metal",
  "Organ",
  "Chiptune",
  "Texture",
];
const tableNames = [
  ["Vintage saw", "Pulse atlas", "Triangle drift", "Super stack"],
  ["Glass logic", "Folded sine", "Phase mirror", "Digital teeth"],
  ["Vowel choir", "Talking wire", "Nasal reed", "Breath vowels"],
  ["Odd harmonics", "Even ladder", "Spectral comb", "Hollow bell"],
  ["Steel bloom", "Copper edge", "Chrome plate", "Rust circuit"],
  ["Drawbar tone", "Rotary pipes", "Cathedral", "Reed organ"],
  ["8-bit pulse", "Arcade ramp", "Console tri", "Pixel noise"],
  ["Spectral dust", "Air prism", "Fractal edge", "Ice cluster"],
];
export const WAVETABLES = tableNames.flatMap((names, family) =>
  names.map((name, variant) => ({
    id: family * 4 + variant,
    name,
    family: WAVETABLE_TYPES[family],
    variant,
  })),
);
export function wavetableSpectrum(
  index: number,
  position: number,
  warp = 0,
  formant = 0,
  brightness = 0.5,
) {
  const family = Math.floor(index / 4),
    variant = index % 4;
  const real = new Float32Array(129),
    imag = new Float32Array(129);
  for (let n = 1; n < imag.length; n++) {
    const odd = n % 2,
      v = variant + 1,
      morph = position;
    let a = 0;
    if (family === 0)
      a =
        ((variant === 1
          ? Math.sin(Math.PI * n * (0.1 + morph * 0.8))
          : variant === 2
            ? (odd * Math.sin((n * Math.PI) / 2)) / n
            : 1) /
          n) *
        (0.2 + morph * 0.8 + (n === 1 ? 1 - morph : 0));
    else if (family === 1)
      a =
        (Math.sin(n * (0.3 + morph * 1.8) * v) * Math.cos(n * n * 0.013 * v)) /
        n ** 0.8;
    else if (family === 2)
      a =
        (0.2 / n +
          Math.exp(
            -(
              ((n - (3 + morph * 12) * (0.6 + v * 0.23)) / (1.2 + morph * 2)) **
              2
            ),
          ) *
            0.8 +
          Math.exp(-(((n - 14 - v * 3 + morph * 9) / 3) ** 2)) * 0.35) /
        Math.sqrt(n);
    else if (family === 3)
      a =
        ((variant === 0
          ? odd
          : variant === 1
            ? 1 - odd
            : variant === 2
              ? n % (v + 1) === 1
                ? 1
                : 0.08
              : Math.sin(n * 0.9) ** 2) *
          (1 - morph * 0.6) +
          morph * Math.sin(n * v + 0.4)) /
        n;
    else if (family === 4)
      a =
        (Math.sin(n * n * (0.12 + morph * 0.5) * v) *
          (0.2 + Math.sin(n * 1.73) ** 2)) /
        n ** (0.5 + morph);
    else if (family === 5)
      a =
        ([1, 2, 3, 4, 6, 8, 12, 16].includes(n)
          ? 0.3 + Math.cos(n * 0.3 * v + morph * Math.PI) ** 2
          : 0.02) /
        n ** 0.65;
    else if (family === 6)
      a =
        (variant === 0
          ? Math.sin(n * Math.PI * (0.125 + morph * 0.5))
          : variant === 1
            ? 1
            : variant === 2
              ? odd / n
              : Math.sin(n * n * 9.13)) / n;
    else
      a =
        (Math.sin(n * n * (v * 0.71 + morph)) * Math.cos(n * (0.2 + morph))) /
        n ** (0.3 + v * 0.18);
    const focus = Math.exp(
      -(((n - (2 + formant * 42)) / (2 + formant * 8)) ** 2),
    );
    a *=
      n ** ((brightness - 0.5) * 1.8) *
      (1 - formant * 0.6 + formant * focus * 2);
    const phase = warp * n * n * 0.07;
    real[n] = a * Math.sin(phase);
    imag[n] = a * Math.cos(phase);
  }
  return { real, imag };
}
export const SAMPLE_CATEGORIES = [
  "Kick",
  "Hat",
  "Percussion",
  "Tom",
  "Ride",
  "Shaker",
  "Rimshot",
  "Snare",
  "FX",
  "Chord",
  "Lead",
  "Bass",
  "Acid",
  "Piano",
  "Stab",
  "Pad",
];
const sampleNames = [
  ["Sub anchor", "Punch circuit", "Dust kick", "Rubber foot"],
  ["Closed silver", "Open air", "Digital tick", "Soft brush"],
  ["Wood clave", "Metal conga", "Glass drop", "Bongo skin"],
  ["Low tom", "Mid tom", "High tom", "Electro tom"],
  ["Dark ride", "Bell ride", "Bright ride", "Broken cymbal"],
  ["Sand shaker", "Seed pod", "Cabasa", "Noise shake"],
  ["Dry rim", "Wood rim", "Metal rim", "Wide rim"],
  ["Analog snap", "White snare", "Brush snare", "Clap snare"],
  ["Riser", "Laser fall", "Impact", "Alien chatter"],
  ["Minor velvet", "Major glass", "Seventh keys", "Fifth brass"],
  ["Saw lead", "Pulse lead", "FM lead", "Reed lead"],
  ["Round sub", "Reese bass", "Pluck bass", "FM bass"],
  ["Resonant saw", "Rubber acid", "Square acid", "Liquid acid"],
  ["Felt keys", "Bright piano", "Electric tine", "Toy piano"],
  ["Brass stab", "Chord stab", "Organ stab", "Digital stab"],
  ["Warm horizon", "Glass pad", "Choir mist", "String cloud"],
];
export type SampleDescriptor = {
  id: string;
  name: string;
  category: string;
  variant: number;
  root: number;
  duration: number;
  granular: boolean;
  /** Set on the 808- and 909-style hats and cymbals (machineCymbal()). */
  kit?: CymbalKit;
  voice?: CymbalVoice;
};
/** The first 64 sounds. Their order is part of saved projects (Twinshot
 * slots store an index) and sets how far a sample modulation reaches. */
export const CLASSIC_SAMPLER_SAMPLES: SampleDescriptor[] = sampleNames.flatMap(
  (names, group) =>
    names.map((name, variant) => ({
      id: `sample-${group}-${variant}`,
      name,
      category: SAMPLE_CATEGORIES[group],
      variant,
      root:
        group === 0 || group === 3 || group === 11 || group === 12 ? 36 : 60,
      duration:
        group === 15
          ? 4
          : group === 8
            ? 2.5
            : group >= 9
              ? 2
              : group === 4
                ? 2
                : group === 5
                  ? 0.7
                  : 1,
      granular: false,
    })),
);
export type CymbalKit = "808" | "909";
export type CymbalVoice = "closed" | "open" | "cymbal" | "ride";
/** Hats, cymbals and rides in the manner of the two classic drum machines,
 * three each, synthesized like the rest of the library (no recordings). The
 * 808 has no ride: its rides are the cymbal circuit tuned to ping and wash. */
const CYMBAL_BANK: [CymbalKit, CymbalVoice, string, [string, number][]][] = [
  ["808", "closed", "808 Hats", [["808 Closed tight", 0.2], ["808 Closed classic", 0.3], ["808 Closed loose", 0.45]]],
  ["808", "open", "808 Hats", [["808 Open short", 0.9], ["808 Open classic", 1.6], ["808 Open long", 2.7]]],
  ["808", "cymbal", "808 Cymbals", [["808 Cymbal short", 2.2], ["808 Cymbal classic", 3.2], ["808 Cymbal long", 4.2]]],
  ["808", "ride", "808 Cymbals", [["808 Ride dark", 4], ["808 Ride classic", 4], ["808 Ride bright", 4]]],
  ["909", "closed", "909 Hats", [["909 Closed tight", 0.3], ["909 Closed classic", 0.4], ["909 Closed soft", 0.5]]],
  ["909", "open", "909 Hats", [["909 Open short", 0.9], ["909 Open classic", 1.5], ["909 Open long", 2.4]]],
  ["909", "cymbal", "909 Cymbals", [["909 Crash low", 2.9], ["909 Crash classic", 2.7], ["909 Crash high", 2.5]]],
  ["909", "ride", "909 Cymbals", [["909 Ride classic", 3.5], ["909 Ride bell", 3.5], ["909 Ride dark", 3.8]]],
];
export const MACHINE_CYMBALS: SampleDescriptor[] = CYMBAL_BANK.flatMap(([kit, voice, category, names]) =>
  names.map(([name, duration], variant) => ({
    id: `cymbal-${kit}-${voice}-${variant}`,
    name,
    category,
    variant,
    root: 60,
    duration,
    granular: false,
    kit,
    voice,
  })),
);
/** Appended after the classic sounds, which keep their positions. */
export const SAMPLER_SAMPLES: SampleDescriptor[] = [...CLASSIC_SAMPLER_SAMPLES, ...MACHINE_CYMBALS];
const grainNames = [
  ["Air tunnel", "Ocean foam", "Rain glass", "Wind chimes"],
  ["Choir cloud", "Vowel drift", "Breath reed", "Whisper field"],
  ["Piano particles", "String shimmer", "Harmonic dust", "Glass harmonica"],
  ["Steel scrape", "Copper bell", "Chain scatter", "Clockwork"],
  ["Digital swarm", "Bit crystals", "Modem chorus", "Circuit rain"],
  ["Wood grains", "Brush rhythm", "Seed rattle", "Drum fragments"],
  ["Sub fog", "Resonant wire", "Acid trails", "FM clusters"],
  ["Tape shimmer", "Broken orbit", "Ice drone", "Spectral sunrise"],
];
export const GRANULAR_SAMPLES: SampleDescriptor[] = grainNames.flatMap(
  (names, group) =>
    names.map((name, variant) => ({
      id: `grain-${group}-${variant}`,
      name,
      category: [
        "Nature",
        "Vocal",
        "Tonal",
        "Metal",
        "Digital",
        "Rhythmic",
        "Bass",
        "Atmosphere",
      ][group],
      variant,
      root: 60,
      duration: 4,
      granular: true,
    })),
);
export const SAMPLE_LIBRARY = [...SAMPLER_SAMPLES, ...GRANULAR_SAMPLES];
const tau = Math.PI * 2;
const sine = (f: number, t: number) => Math.sin(tau * f * t);
/** Deterministic PRNG (mulberry32): the same descriptor renders the same sample. */
function randomSource(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashId = (id: string) => [...id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
/** RBJ biquad. The frequency stays below Nyquist, so the low-rate renders of
 * the waveform previews (8 and 12 kHz) stay stable. */
function biquad(kind: "lp" | "hp" | "bp", freq: number, q: number, sampleRate: number) {
  const w = (tau * Math.min(freq, sampleRate * 0.45)) / sampleRate,
    cos = Math.cos(w),
    alpha = Math.sin(w) / (2 * q),
    a0 = 1 + alpha;
  const [b0, b1, b2] =
    kind === "lp" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
      : kind === "hp" ? [(1 + cos) / 2, -1 - cos, (1 + cos) / 2]
        : [alpha, 0, -alpha];
  const c0 = b0 / a0, c1 = b1 / a0, c2 = b2 / a0, d1 = (-2 * cos) / a0, d2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number) => {
    const y = c0 * x + c1 * x1 + c2 * x2 - d1 * y1 - d2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}
/** PolyBLEP correction of a naive square's edge: the 808 oscillators then
 * do not alias into the hat band. */
const blep = (t: number, dt: number) =>
  t < dt ? ((t /= dt), t + t - t * t - 1) : t > 1 - dt ? ((t = (t - 1) / dt), t * t + t + t + 1) : 0;
/** The six square oscillators of the 808 metal voices. */
const OSC_808 = [205.3, 304.4, 369.6, 522.7, 540, 800];
/** One filtered and enveloped band of the 808 metal sum: bandpass, optional
 * highpass, gain and an exponential VCA decay (seconds to 1/e). */
type MetalBand = { bp: number; q: number; hp?: number; gain: number; decay: number };
const band = (bp: number, q: number, gain: number, decay: number, hp?: number): MetalBand => ({ bp, q, gain, decay, hp });
const RECIPES_808: Record<CymbalVoice, MetalBand[][]> = {
  closed: [[band(8000, 1.2, 1, 0.012, 7000)], [band(7100, 1.1, 1, 0.022, 6000)], [band(6600, 1, 1, 0.045, 5200)]],
  open: [[band(7600, 1.2, 1, 0.11, 6500)], [band(7100, 1.1, 1, 0.22, 6000)], [band(7100, 1.1, 1, 0.38, 6000)]],
  // Low band (short attack burst), high band and its highpassed part with the long DECAY.
  cymbal: [
    [band(3440, 1.4, 1, 0.05), band(7100, 1.2, 0.5, 0.15), band(7100, 1.2, 0.6, 0.3, 8000)],
    [band(3440, 1.4, 0.8, 0.07), band(7100, 1.2, 0.5, 0.2), band(7100, 1.2, 1, 0.45, 8000)],
    [band(3440, 1.4, 0.5, 0.08), band(7100, 1.2, 0.5, 0.25), band(7100, 1.2, 1.3, 0.6, 8000)],
  ],
  // Stick tick, a narrow ringing band (the ping) and a quiet wash.
  ride: [4200, 5200, 6400].map((ping) => [band(3440, 1.4, 0.35, 0.015), band(ping, 3, 1, 0.6), band(7100, 1.2, 0.35, 0.45, 8000)]),
};
function cymbal808(descriptor: SampleDescriptor, sampleRate: number) {
  const out = new Float32Array(Math.ceil(descriptor.duration * sampleRate));
  const random = randomSource(hashId(descriptor.id));
  // Free-running oscillators: each hit meets them at some phase.
  const phase = OSC_808.map(() => random());
  const bands = RECIPES_808[descriptor.voice!][descriptor.variant].map((b) => ({
    ...b,
    bandpass: biquad("bp", b.bp, b.q, sampleRate),
    highpass: b.hp ? [biquad("hp", b.hp, 0.7, sampleRate), biquad("hp", b.hp, 0.7, sampleRate)] : [],
  }));
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    let metal = 0;
    for (let k = 0; k < OSC_808.length; k++) {
      const dt = OSC_808[k] / sampleRate, p = phase[k];
      metal += (p < 0.5 ? 1 : -1) + blep(p, dt) - blep((p + 0.5) % 1, dt);
      phase[k] = (p + dt) % 1;
    }
    metal /= OSC_808.length;
    let y = 0;
    for (const b of bands) {
      let x = b.bandpass(metal);
      for (const hp of b.highpass) x = hp(x);
      y += x * b.gain * Math.exp(-t / b.decay);
    }
    // The transistor VCAs round off the loudest moment a little.
    out[i] = Math.tanh(y * 3) / 3;
  }
  return out;
}
/** Inharmonic partials, log-spread between `low` and `high` Hz; `tilt`
 * darkens, `decay` is the typical time to 1/e at 4 kHz. */
type PartialSet = { count: number; low: number; high: number; tilt: number; decay: number };
type Recipe909 = {
  /** Playback rate of the stored sample (the TUNE of the crash and ride). */
  tune: number;
  partials: PartialSet[];
  /** A ride's bell: a few strong low partials. */
  bell?: { freq: number; gain: number; decay: number };
  noise: { hp: number; gain: number };
  /** Decay of the stored recording, kept slow as in the machine's ROM so the
   * 6 bits stay used, and gain of the stick's noise burst. */
  stored: number;
  burst: number;
  /** The analog VCA after the DAC: it makes the audible decay. */
  vca: number;
  lp: number;
  hp: number;
};
const HAT_909: Omit<Recipe909, "tune" | "vca" | "lp" | "hp"> = {
  partials: [{ count: 48, low: 5500, high: 15000, tilt: 0.3, decay: 0.25 }],
  noise: { hp: 7000, gain: 0.6 },
  stored: 1,
  burst: 0.3,
};
const RECIPES_909: Record<CymbalVoice, Recipe909[]> = {
  // Open and closed share one stored hat, as in the machine; the VCA differs.
  closed: [
    { ...HAT_909, tune: 1.05, vca: 0.018, lp: 15000, hp: 6000 },
    { ...HAT_909, tune: 1, vca: 0.03, lp: 15000, hp: 6000 },
    { ...HAT_909, tune: 0.95, vca: 0.05, lp: 11000, hp: 5000 },
  ],
  open: [0.12, 0.22, 0.4].map((vca) => ({ ...HAT_909, tune: 1, vca, lp: 15000, hp: 5000 })),
  cymbal: [0.9, 1, 1.12].map((tune) => ({
    tune,
    partials: [{ count: 90, low: 1000, high: 13000, tilt: 0, decay: 0.9 }],
    noise: { hp: 3000, gain: 0.7 },
    stored: 1.5,
    burst: 1,
    vca: 0.5,
    lp: 14000,
    hp: 300,
  })),
  ride: ([[1, 0.5, 15000], [1, 1.4, 15000], [0.88, 0.6, 9000]] as const).map(([tune, bell, lp]) => ({
    tune,
    partials: [
      { count: 40, low: 2600, high: 8000, tilt: 0, decay: 1.2 },
      { count: 30, low: 8000, high: 14000, tilt: 0.3, decay: 0.4 },
    ],
    bell: { freq: 560, gain: bell, decay: 1.4 },
    noise: { hp: 5000, gain: 0.25 },
    stored: 2,
    burst: 0.5,
    vca: 0.7,
    lp,
    hp: 400,
  })),
};
const BELL_PARTIALS: [number, number][] = [[1, 1], [2.02, 0.7], [2.76, 0.5], [3.52, 0.45], [4.37, 0.3], [5.4, 0.2]];
/** The 909 played its cymbals and hats from 6-bit samples through an analog
 * VCA: a cymbal-like recording (partials and noise) is quantized to 6 bits at
 * the ROM rate, then enveloped and filtered. */
function cymbal909(descriptor: SampleDescriptor, sampleRate: number) {
  const r = RECIPES_909[descriptor.voice!][descriptor.variant];
  const length = Math.ceil(descriptor.duration * sampleRate);
  // All six hats play the one stored hat sample; tune and VCA tell them apart.
  const hat = descriptor.voice === "closed" || descriptor.voice === "open";
  const random = randomSource(hashId(hat ? "cymbal-909-hat" : descriptor.id));
  const nyquist = sampleRate * 0.45;
  // Damped phasors: one complex multiply per partial and sample.
  const re: number[] = [], im: number[] = [], cr: number[] = [], ci: number[] = [];
  const add = (freq: number, amp: number, decay: number) => {
    const f = freq * r.tune;
    if (f >= nyquist) return;
    const w = (tau * f) / sampleRate, damp = Math.exp(-r.tune / (decay * sampleRate)), start = random() * tau;
    re.push(amp * Math.cos(start)); im.push(amp * Math.sin(start));
    cr.push(damp * Math.cos(w)); ci.push(damp * Math.sin(w));
  };
  for (const set of r.partials)
    for (let n = 0; n < set.count; n++) {
      const freq = set.low * (set.high / set.low) ** random();
      add(freq, (0.3 + 0.7 * random()) * (freq / 1000) ** -set.tilt / Math.sqrt(set.count), set.decay * (0.5 + random()) * (freq / 4000) ** -0.5);
    }
  if (r.bell)
    for (const [ratio, amp] of BELL_PARTIALS)
      add(r.bell.freq * ratio, amp * r.bell.gain * 0.25, r.bell.decay / ratio ** 0.3);
  const noiseHp = biquad("hp", r.noise.hp * r.tune, 0.7, sampleRate);
  const raw = new Float32Array(length);
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const t = (i / sampleRate) * r.tune;
    let y = 0;
    for (let k = 0; k < re.length; k++) {
      y += re[k];
      const a = re[k] * cr[k] - im[k] * ci[k];
      im[k] = re[k] * ci[k] + im[k] * cr[k];
      re[k] = a;
    }
    y += noiseHp(random() * 2 - 1) * (r.noise.gain + r.burst * Math.exp(-t / 0.005));
    raw[i] = y * Math.exp(-t / r.stored);
    peak = Math.max(peak, Math.abs(raw[i]));
  }
  // 6 bits at the ROM rate: the quiet tail turns grainy, as on the machine.
  const romRate = 31250 * r.tune, step = romRate / sampleRate, hold = sampleRate > romRate * 1.05;
  const lowpass = [biquad("lp", r.lp, 0.7, sampleRate), biquad("lp", r.lp, 0.7, sampleRate)];
  const highpass = biquad("hp", r.hp, 0.7, sampleRate);
  const out = new Float32Array(length);
  let phase = 1, held = 0;
  for (let i = 0; i < length; i++) {
    phase += step;
    if (!hold || phase >= 1) {
      phase -= Math.floor(phase);
      held = Math.round((raw[i] / Math.max(1e-9, peak)) * 31) / 31;
    }
    let y = held * Math.exp(-i / sampleRate / r.vca);
    for (const lp of lowpass) y = lp(y);
    out[i] = highpass(y);
  }
  return out;
}
/** 808 or 909 metal voice with the library's edge fades and level. */
function machineCymbal(descriptor: SampleDescriptor, sampleRate: number) {
  const d = descriptor.kit === "808" ? cymbal808(descriptor, sampleRate) : cymbal909(descriptor, sampleRate);
  let peak = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sampleRate;
    const y = d[i] * Math.min(1, t * 2000) * Math.min(1, (descriptor.duration - t) * 100);
    d[i] = Number.isFinite(y) ? y : 0;
    peak = Math.max(peak, Math.abs(d[i]));
  }
  const scale = 0.85 / Math.max(1e-6, peak);
  for (let i = 0; i < d.length; i++) d[i] *= scale;
  return d;
}
/** Render playable sample PCM on demand; every entry has a distinct synthesis recipe. */
export function sampleData(descriptor: SampleDescriptor, sampleRate: number) {
  if (descriptor.kit) return machineCymbal(descriptor, sampleRate);
  const d = new Float32Array(Math.ceil(descriptor.duration * sampleRate));
  const v = descriptor.variant,
    group = descriptor.granular
      ? Number(descriptor.id.split("-")[1])
      : SAMPLE_CATEGORIES.indexOf(descriptor.category);
  const f = 440 * 2 ** ((descriptor.root - 69) / 12);
  let seed = 12347 + group * 431 + v * 7919,
    low = 0,
    high = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sampleRate;
    seed = (seed * 16807) % 2147483647;
    const noise = seed / 1073741823.5 - 1;
    low += 0.045 * (noise - low);
    high = noise - low;
    let y = 0;
    if (descriptor.granular) {
      const cycle = 0.5 + 0.5 * sine(0.15 + v * 0.09, t);
      if (group === 0)
        y =
          low * (0.4 + cycle) +
          sine(300 + 70 * v, t) *
            Math.exp(-((t % (0.31 + v * 0.13)) * 45)) *
            0.35;
      else if (group === 1)
        for (let n = 1; n <= 18; n++)
          y +=
            (sine(f * n + sine(0.3, t) * n, t) / n) *
            (Math.exp(-(((n - 4 - cycle * (3 + v)) / 2) ** 2)) +
              Math.exp(-(((n - 12) / 3) ** 2)) * 0.5);
      else if (group === 2)
        for (let n = 1; n < 9; n++)
          y +=
            (sine(f * (n + v * 0.002 * n * n), t) *
              Math.exp(-(t % (0.6 + v * 0.2)) * (n * 0.4 + 1))) /
            n;
      else if (group === 3)
        for (let n = 1; n < 8; n++)
          y +=
            (sine((117 + v * 53) * n * 1.413, t) *
              Math.exp(-(t % (0.19 + n * 0.027)) * 18)) /
            n;
      else if (group === 4)
        y =
          sine(f * 0.5, t + sine(61 + v * 41, t) * (0.001 + cycle * 0.006)) *
            0.55 +
          Math.round(noise * (2 + v * 2)) / 16;
      else if (group === 5)
        y =
          high * Math.exp(-(t % (0.11 + v * 0.037)) * 65) * 0.65 +
          sine(140 + v * 35, t) * Math.exp(-(t % 0.41) * 28);
      else if (group === 6)
        y =
          sine(65 + v * 17, t + sine(45 + v * 23, t) * cycle * 0.004) * 0.7 +
          sine(200 + v * 39, t) * 0.1;
      else
        for (let n = 1; n < 12; n++)
          y +=
            (sine(f * (n % 3 === 0 ? 1.5 : 1) * (1 + n * 0.001 * (v + 1)), t) *
              sine(0.03 + n * 0.013, t + n)) /
            12;
      y *= Math.min(1, t * 15, (descriptor.duration - t) * 15);
    } else if (group === 0) {
      const decay = 4 + v * 2,
        pitchDrop =
          ((130 + v * 40) / (30 + v * 8)) * (1 - Math.exp(-t * (30 + v * 8)));
      y =
        Math.tanh(
          (sine(38 + v * 6, t) * 0.4 +
            Math.sin(tau * ((38 + v * 6) * t + pitchDrop)) * 0.6) *
            (1 + v * 0.7),
        ) *
          Math.exp(-t * decay) +
        high * Math.exp(-t * 160) * 0.3;
    } else if (group === 1 || group === 4 || group === 5) {
      const decay =
        group === 4
          ? 2.3 + v
          : group === 5
            ? 15 + v * 3
            : v === 1
              ? 6
              : 30 + v * 12;
      y = high * 0.45;
      for (let n = 0; n < 6; n++)
        y += Math.sign(sine((1531 + n * 773) * (1 + v * 0.13), t)) * 0.05;
      y *= Math.exp(-t * decay);
      if (group === 5) y *= 0.3 + Math.abs(sine(18 + v * 7, t));
    } else if (group === 2 || group === 3 || group === 6) {
      const freq =
        group === 3
          ? 70 * 2 ** (v / 2)
          : group === 6
            ? 650 + v * 270
            : 180 + v * 110;
      y =
        (sine(freq, t) +
          sine(freq * 1.48, t) * 0.45 +
          noise * (group === 6 ? 0.7 : 0.15)) *
        Math.exp(-t * (group === 6 ? 70 : 9 + v * 2));
    } else if (group === 7) {
      const clap =
        v === 3
          ? Math.exp(-(t % 0.013) * 170) * Math.exp(-t * 14)
          : Math.exp(-t * (12 + v * 3));
      y =
        high * clap * 0.65 +
        (sine(160 + v * 23, t) + sine(310 + v * 41, t) * 0.3) *
          Math.exp(-t * 25) *
          0.5;
    } else if (group === 8) {
      y =
        v === 0
          ? high * (t / descriptor.duration) ** 2 +
            sine(200 + t * t * 600, t) * 0.2
          : v === 1
            ? sine(40 + 1800 * Math.exp(-t * 9), t) * Math.exp(-t * 4)
            : v === 2
              ? low * Math.exp(-t * 4) * 3 + sine(40, t) * Math.exp(-t * 2)
              : sine(200 + sine(4, t) * 170, t) * sine(33, t) * Math.exp(-t);
    } else {
      const chord =
        group === 9 || group === 14
          ? v === 0
            ? [0, 3, 7]
            : v === 1
              ? [0, 4, 7]
              : v === 2
                ? [0, 3, 7, 10]
                : [0, 7, 12]
          : [0];
      for (const interval of chord) {
        const root = f * 2 ** (interval / 12),
          envelope =
            group === 15
              ? Math.min(1, t * 3) * Math.exp(-t * 0.45)
              : Math.exp(
                  -t *
                    (group === 14
                      ? 7
                      : group === 11 || group === 12
                        ? 2.8
                        : 1.8),
                );
        let tone = 0;
        if (group === 13)
          for (let n = 1; n < 9; n++)
            tone +=
              (sine(root * n * (1 + n * n * 0.00004 * (v + 1)), t) / n ** 1.3) *
              Math.exp(-t * n * (0.7 + v * 0.2));
        else if (v === 2 && group !== 12)
          tone = sine(
            root,
            t + sine(root * 2.01, t) * 0.0015 * Math.exp(-t * 2),
          );
        else
          for (let n = 1; n < 17; n++) {
            const cutoff =
              group === 12
                ? 2 + 13 * Math.exp(-t * (4 + v))
                : group === 11
                  ? 3 + v * 2
                  : group === 15
                    ? 6
                    : 12;
            tone +=
              (sine(root * n * (group === 15 ? 1 + v * 0.0003 : 1), t) / n) *
              (v === 1 || v === 3 ? n % 2 : 1) *
              Math.exp(-n / cutoff);
          }
        y += (tone * envelope) / chord.length;
      }
    }
    d[i] =
      y * Math.min(1, t * 1000) * Math.min(1, (descriptor.duration - t) * 100);
  }
  let peak = 0;
  for (const x of d) peak = Math.max(peak, Math.abs(x));
  const scale = 0.85 / Math.max(0.1, peak);
  for (let i = 0; i < d.length; i++) d[i] *= scale;
  return d;
}
