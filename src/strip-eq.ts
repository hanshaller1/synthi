import { createFilterDsp } from "./filter-dsp";
import type { StripParam } from "./strip-spec";

export const STRIP_EQ_BANDS = [
  { title: "Low", freq: "strip.eq.b1.freq", gain: "strip.eq.b1.gain", q: "strip.eq.b1.q", type: "strip.eq.b1.type", shelf: "low" },
  { title: "Low Mid", freq: "strip.eq.b2.freq", gain: "strip.eq.b2.gain", q: "strip.eq.b2.q" },
  { title: "High Mid", freq: "strip.eq.b3.freq", gain: "strip.eq.b3.gain", q: "strip.eq.b3.q" },
  { title: "High", freq: "strip.eq.b4.freq", gain: "strip.eq.b4.gain", q: "strip.eq.b4.q", type: "strip.eq.b4.type", shelf: "high" },
] as const;
export type StripEqBand = (typeof STRIP_EQ_BANDS)[number];

export const STRIP_FILTERS = [
  { title: "High-pass", label: "HP", type: "highpass", on: "strip.hp.on", freq: "strip.hp.freq", slope: "strip.hp.slope" },
  { title: "Low-pass", label: "LP", type: "lowpass", on: "strip.lp.on", freq: "strip.lp.freq", slope: "strip.lp.slope" },
] as const;

/** Butterworth resonance in dB, as native low-pass and high-pass filters take
 * it. Two such sections in a row give the 24 dB slope. */
export const STRIP_FILTER_Q = -10 * Math.log10(2);
/** Level of a filter at its cutoff: -3 dB per section. */
export const stripFilterCutoffDb = (steep: boolean) => STRIP_FILTER_Q * (steep ? 2 : 1);

export const SHELF_SHAPE = Float32Array.from({ length: 1025 }, (_, i) => {
  const q = Math.max(.3, 10 * (2 * i / 1024 - 1));
  return Math.min(.5, .16 * Math.log2(q / .7));
});

const dsp = createFilterDsp();

function shapeGain(q: number, gain: number) {
  // Match the interpolation of the native shelf's shaping WaveShaperNode.
  const index = (q / 10 + 1) * (SHELF_SHAPE.length - 1) / 2;
  const from = Math.floor(index);
  return gain * (SHELF_SHAPE[from] + (index - from) * ((SHELF_SHAPE[from + 1] ?? SHELF_SHAPE[from]) - SHELF_SHAPE[from]));
}

/** Native fixed-slope shelf coefficients. A peaking section supplies the
 * adjustable shoulder, as in the actual StripStage audio graph. */
function shelfCoefficients(high: boolean, hz: number, gain: number, sampleRate: number): [number, number, number, number, number] {
  const w = 2 * Math.PI * hz / sampleRate, a = 10 ** (gain / 40);
  const c = Math.cos(w) * (high ? -1 : 1), beta = Math.sqrt(2 * a) * Math.sin(w);
  const sum = a + 1, diff = a - 1, a0 = sum + diff * c + beta;
  return [
    a * (sum - diff * c + beta) / a0,
    (high ? -2 : 2) * a * (diff - sum * c) / a0,
    a * (sum - diff * c - beta) / a0,
    (high ? 2 : -2) * (diff + sum * c) / a0,
    (sum + diff * c - beta) / a0,
  ];
}

/** Level in dB over frequency of the switched-on filters and, with `eq`, the
 * four EQ bands: what they do to the signal together. */
export function stripResponse(value: (id: StripParam) => number, sampleRate: number, eq: boolean) {
  const filters = STRIP_FILTERS.flatMap(({ type, on, freq, slope }) => {
    if (value(on) < .5) return [];
    const section = dsp.coefficients(type, Math.min(value(freq), sampleRate * .4999), STRIP_FILTER_Q, 0, sampleRate, true);
    return value(slope) >= .5 ? [section, section] : [section];
  });
  const bands = !eq ? [] : STRIP_EQ_BANDS.flatMap((band) => {
    const hz = Math.min(value(band.freq), sampleRate * .4999), q = value(band.q), db = value(band.gain);
    if (!db) return [];
    if ("shelf" in band && !value(band.type)) return [
      shelfCoefficients(band.shelf === "high", hz, db, sampleRate),
      dsp.coefficients("peaking", hz, q, shapeGain(q, db), sampleRate, true),
    ];
    return [dsp.coefficients("peaking", hz, q, db, sampleRate, true)];
  });
  const sections = [...filters, ...bands];
  return (frequency: number) => {
    const w = 2 * Math.PI * Math.min(frequency, sampleRate * .4999) / sampleRate;
    const z: [number, number] = [Math.cos(w), -Math.sin(w)];
    return sections.reduce((db, section) => db + 20 * Math.log10(Math.max(1e-8, Math.hypot(...dsp.transfer(section, z)))), 0);
  };
}
