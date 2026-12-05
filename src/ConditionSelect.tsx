import { Select } from "./components";
import { CONDITION_GROUPS, conditionBase, conditionNegated, makeCondition } from "./model";
import type { BaseCondition, Condition } from "./model";

/** A trig condition and, beside it, whether it must hold ("is") or must not
 * ("is not"). Choosing a condition always starts at "is"; Always has no
 * negation. */
export function ConditionSelect({ label, value, onChange }: {
  label: string;
  value: Condition;
  onChange: (condition: Condition) => void;
}) {
  const base = conditionBase(value);
  return <span className="condition-select">
    <Select label={label} value={base} onChange={(v) => onChange(makeCondition(v as BaseCondition, false))}>
      {CONDITION_GROUPS.map((group) => <optgroup key={group.label} label={group.label}>
        {group.options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </optgroup>)}
    </Select>
    <Select label={`${label}: is / is not`} className="condition-polarity" value={conditionNegated(value) ? "not" : "is"}
      disabled={base === "always"} onChange={(v) => onChange(makeCondition(base, v === "not"))}>
      <option value="is">is</option>
      <option value="not">is not</option>
    </Select>
  </span>;
}
