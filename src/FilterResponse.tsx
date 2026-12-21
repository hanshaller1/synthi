import { useMemo } from "react";
import { LockValueLabel } from "./components";
import { filterResponse } from "./filters";
import { FILTER_KEYS, filterLevels, needsAdvancedFilter } from "./filter-config";
import { clamp } from "./model";
import type { Patch } from "./model";

const REFERENCE_NOTE = 60;
const REFERENCE_VELOCITY = 1;
/** Fixed dB range of the display (top, bottom), except for the comb. */
const RANGE = [24, -48] as const;
/** Comb: pixel columns and points per comb period within a column. */
const COMB_COLUMNS = 300;
const COMB_POINTS = 32;
/** Points of every other curve. */
const POINTS = 800;
/** The x coordinates of the points in the SVG path. */
const xs = (count: number) => Array.from({ length: count + 1 }, (_, i) => (i / count * 250).toFixed(2));
const POINT_X = xs(POINTS), COMB_X = xs(COMB_COLUMNS);

type Curve = { stage: number; channel: number; columns: { low: number; high: number }[] };
const formatDb = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db)}`;

export default function FilterResponse({ patch: p, sampleRate = 48000 }: { patch: Patch; sampleRate?: number }) {
  const signature = [sampleRate, needsAdvancedFilter(p), p.filterType, p.multimodeType, p.combPolarity, p.cutoff, p.resonance, p.filterAmount, p.filterSustain, p.combFeedback, p.combDamping, p.combMix, p.drive, p.mods.some((m) => m.target === "drive" && m.amount !== 0), ...FILTER_KEYS.map((key) => p[key])].join("|");
  const comb = p.filterType === "comb";
  // While a control is dragged this runs with every movement.
  const { paths, top, bottom } = useMemo(() => {
    const levels = filterLevels(p, REFERENCE_VELOCITY), upper = Math.min(20000, sampleRate * .499);
    const hzAt = (x: number) => 20 * (upper / 20) ** x;
    const response = filterResponse(p, sampleRate, REFERENCE_NOTE);
    const stages = [levels.base, levels.peak, levels.sustain];
    const draw = (top: number, bottom: number) => (db: number) => (clamp((top - db) / (top - bottom), 0, 1) * 60).toFixed(2);
    if (!comb) {
      const y = draw(...RANGE), hz = POINT_X.map((_, i) => hzAt(i / POINTS));
      const curve = (cutoff: number) => POINT_X.map((x, i) =>
        `${i ? "L" : "M"}${x},${y(20 * Math.log10(Math.max(.00001, response(hz[i], 0, cutoff))))}`).join(" ");
      const drawn = new Map(stages.map((cutoff) => [cutoff, ""]));
      for (const cutoff of drawn.keys()) drawn.set(cutoff, curve(cutoff));
      return { paths: stages.map((cutoff, stage) => ({ stage, channel: 0, path: drawn.get(cutoff)! })), top: RANGE[0], bottom: RANGE[1] };
    }
    const curves: Curve[] = stages.flatMap((cutoff, stage) => {
      const db = (hz: number, channel: number) => 20 * Math.log10(Math.max(.00001, response(hz, channel, cutoff)));
      return (p.combSpread > 0 ? [0, 1] : [0]).map((channel) => {
        // The comb's teeth lie a comb frequency apart, above a few hundred Hz
        // closer than the display's columns: each column shows the range of
        // the response within it (lowest to highest), read from points over
        // at most one period. The period is bounded from above (Fine and
        // Spread raise it at most by these cents), so a period is covered.
        const period = cutoff * 2 ** ((Math.max(0, p.combFine) + Math.abs(p.combSpread) / 2) / 1200) * 1.05;
        return { stage, channel, columns: Array.from({ length: COMB_COLUMNS + 1 }, (_, c) => {
          const from = hzAt(c / COMB_COLUMNS), width = hzAt(Math.min(1, (c + 1) / COMB_COLUMNS)) - from;
          const window = Math.min(width, period), points = clamp(Math.ceil(window / period * COMB_POINTS), 1, COMB_POINTS);
          let low = Infinity, high = -Infinity;
          for (let k = 0; k <= points; k++) {
            const value = db(from + window * k / points, channel);
            low = Math.min(low, value);
            high = Math.max(high, value);
          }
          return { low, high };
        }) };
      });
    });
    // The comb ripples by a few dB to some dozens: the range follows it, in
    // 6 dB steps, between 12 and 72 dB, with 0 dB always inside.
    let high = 0, low = 0;
    for (const curve of curves) for (const column of curve.columns) { high = Math.max(high, column.high); low = Math.min(low, column.low); }
    const top = Math.ceil((high + 1) / 6) * 6, bottom = clamp(Math.floor((low - 1) / 6) * 6, top - 72, top - 12), y = draw(top, bottom);
    const paths = curves.map(({ stage, channel, columns }) => ({ stage, channel, path: columns.map(({ low, high }, i) =>
      // A column with a range draws it as a vertical stroke.
      `${i ? "L" : "M"}${COMB_X[i]},${y(high)}${high - low > .05 ? `L${COMB_X[i]},${y(low)}` : ""}`).join(" ") }));
    return { paths, top, bottom };
  }, [signature]);
  const zero = (top / (top - bottom)) * 60;
  const nonlinear = p.drive >= .005 || (p.drivePosition < .5 && p.mods.some((m) => m.target === "drive" && m.amount !== 0)) || (p.filterType === "comb" ? p.combMode < .5 && p.combSaturation > 0 : [2, 4].includes(p.filterCharacter) && !(p.filterType === "multimode" && ["peak", "notch"].includes(p.multimodeType)));
  return <div className="filter-response" title={`Frequenzgang für C4 bei Velocity 127 aus denselben Koeffizienten wie der DSP. Base-Width, Mix, Keytracking und Kleinsignal-Drive enthalten; ohne Modulationsmatrix. Die Oversampling-Entzerrung des nativen Pre-Drive wird nicht dargestellt. Bei Sättigung: Kleinsignalantwort, Klang und Pegel sind signalabhängig.${comb ? " Comb: Die Höhe passt sich dem Pegelumfang an (Bereich unten in der Mitte); wo die Zähne dichter liegen als die Pixel, zeigt jede Spalte den Bereich zwischen tiefstem und höchstem Wert." : ""}`}>
    <div className="display-meta"><span>FREQUENCY RESPONSE</span><span>{nonlinear ? "SMALL SIGNAL" : "STATIC"}</span></div>
    <svg viewBox="0 0 250 60" preserveAspectRatio="none" role="img" aria-label="Filter-Frequenzgänge bei Base, Envelope-Peak und Sustain">
      {[25, 75, 125, 175, 225].map((x) => <line key={x} x1={x} x2={x} y1="0" y2="60" stroke="currentColor" opacity=".08" />)}
      <line x1="0" x2="250" y1={zero} y2={zero} stroke="currentColor" opacity=".2" strokeDasharray="2 3" />
      {(comb ? [...paths].reverse() : paths).map(({ stage, channel, path }) => <path key={`${stage}-${channel}`} d={path} className={`filter-curve filter-curve-${stage}`} fill="none"
        // Comb: Base in front (drawn last), Peak and Sustain fainter behind it.
        strokeWidth={channel || comb && stage ? "1" : "1.5"} strokeDasharray={channel ? "2 2" : stage === 1 && !comb ? "4 2" : undefined}
        opacity={channel ? .55 : comb && stage ? .45 : 1} vectorEffect="non-scaling-stroke" />)}
    </svg>
    <div className="display-meta filter-response-legend">
      <LockValueLabel className="filter-curve-0" parameterId="cutoff">BASE</LockValueLabel>
      <LockValueLabel className="filter-curve-1" parameterId="filterAmount">PEAK</LockValueLabel>
      <LockValueLabel className="filter-curve-2" parameterId="filterSustain">SUSTAIN</LockValueLabel>
    </div>
    <div className="display-meta"><span>20 Hz</span><span>{comb ? `${formatDb(top)} … ${formatDb(bottom)} dB · 0 dB ···` : "0 dB ···"}</span><span>{Math.min(20, sampleRate * .000499).toFixed(1)} kHz</span></div>
  </div>;
}
