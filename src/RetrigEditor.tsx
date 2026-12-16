import { Select } from "./components";
import { RETRIG_INF, RETRIG_LENGTHS, RETRIG_RATES, makeStep, stepNotes } from "./model";
import type { Step } from "./model";
import { stepHits } from "./sequence";

const DEFAULTS = makeStep();
const decimal = (n: number) => String(Math.round(n * 1000) / 1000).replace(".", ",");
export const retrigRateLabel = (rate: number) => `1/${decimal(rate)}`;
const lengthLabel = (length: number) => length === RETRIG_INF ? "INF" : `${decimal(length)} ${length === 1 ? "Step" : "Steps"}`;
const velocityLabel = (v: number) => v === 0 ? "0 · flach" : v < 0 ? `${v} · Fade out` : `+${v} · Fade in`;
/** The list with `value` in its order, if it is not one of them (a migrated
 * or imported value stays selectable as it is). */
const withValue = (list: readonly number[], value: number) =>
  list.includes(value) ? list : [...list, value].sort((a, b) => (a === RETRIG_INF ? Infinity : a) - (b === RETRIG_INF ? Infinity : b));

/** RATE, LEN and VEL of a step's retrig (as in the RETRIG menu of Elektron
 * machines), with the retrigs of Note 1 drawn over the step: position by
 * time, height by velocity. `hold`: how far an ∞ step reaches (see
 * endlessLength). */
export function RetrigEditor({ step, span, division, hold, onChange }: {
  step: Step; span: number; division: number; hold: number | undefined;
  onChange: (patch: Partial<Step>) => void;
}) {
  const root = stepNotes(step)[0], start = root.micro * span;
  const hits = stepHits(step, { ...root, velocity: 1 }, span, division, hold);
  const last = hits[hits.length - 1], total = Math.max(span, last.at - start + (Number.isFinite(last.duration) ? last.duration : span));
  const perStep = step.retrigRate / division;
  return (
    <div className="retrig-editor" role="group" aria-label="Retrig-Einstellungen">
      <span className="eyebrow">RETRIG</span>
      <label title="Abstand der Retrigs als Notenwert: 1/32 sind zwei Retrigs pro 1/16-Step, 1/12 und 1/24 Triolen. Bei ∞ hält der letzte Retrig bis zum nächsten spielenden Trig oder bis Stop.">
        RATE
        <Select label="Retrig rate" value={step.retrigRate} onChange={(v) => onChange({ retrigRate: +v })}>
          {withValue(RETRIG_RATES, step.retrigRate).map((rate) => (
            <option key={rate} value={rate}>
              {retrigRateLabel(rate)}{(RETRIG_RATES as readonly number[]).includes(rate) ? "" : " (übernommen)"}
            </option>
          ))}
        </Select>
      </label>
      <label title="Länge der Velocity-Kurve in Steps (1 Step = eine Rasterposition, bei 1/16 also 1/16). Danach bleibt der Endwert. INF: Die Kurve reicht über alle Retrigs des Steps.">
        LEN
        <Select label="Retrig length" value={step.retrigLength} onChange={(v) => onChange({ retrigLength: +v })}>
          {withValue(RETRIG_LENGTHS, step.retrigLength).filter((v) => v !== RETRIG_INF).map((length) => (
            <option key={length} value={length}>{lengthLabel(length)}</option>
          ))}
          <option value={RETRIG_INF}>INF</option>
        </Select>
      </label>
      <label>
        VEL
        <input
          aria-label="Retrig velocity curve"
          title={`Velocity-Kurve über LEN: −128 blendet ganz aus, −64 auf die Hälfte, 0 bleibt flach, +64 blendet von der Hälfte, +127 aus der Stille ein. Doppelklick: ${DEFAULTS.retrigVelocity}`}
          onDoubleClick={() => onChange({ retrigVelocity: DEFAULTS.retrigVelocity })}
          type="range"
          min={-128}
          max={127}
          step={1}
          value={step.retrigVelocity}
          onChange={(e) => onChange({ retrigVelocity: +e.target.value })}
        />
        <output>{velocityLabel(step.retrigVelocity)}</output>
      </label>
      <svg className="retrig-preview" viewBox="0 0 120 24" preserveAspectRatio="none" role="img"
        aria-label={`${hits.length} Retrigs von Note 1 über ${decimal(total)} Steps, Höhe nach Velocity`}>
        {hits.map((hit, i) => (
          <rect key={i} x={((hit.at - start) / total) * 120} y={24 - hit.velocity * 22}
            width={Math.max(.8, Math.min(hit.duration, total - (hit.at - start)) / total * 120)} height={hit.velocity * 22} />
        ))}
      </svg>
      <small className="retrig-summary">
        {hits.length} {hits.length === 1 ? "Trig" : "Trigs"} · {perStep >= 1 ? `${decimal(perStep)} pro Step` : `alle ${decimal(1 / perStep)} Steps`}
        {step.endless && (hold === Infinity ? " · ∞ bis Stop" : hold === undefined ? " · ∞ bis Trig oder Stop" : " · bis zum nächsten Trig")}
      </small>
    </div>
  );
}
