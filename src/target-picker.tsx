import { Fragment, useState } from "react";
import { Select } from "./components";
import { MOD_TARGETS } from "./model";
import type { ModTarget } from "./model";
import type { TargetCatalog } from "./machine-modulation-targets";

/** Two-step destination picker shared by the modulation matrix (LFO, mod
 * envelope, macro and random routes) and parameter locks: area, then the
 * control grouped by the panel section it sits in. */
export function TargetPicker({ catalog, value, onChange, valid = () => true, categoryLabel, targetLabel, onPending }: {
  catalog: TargetCatalog;
  value: ModTarget | undefined;
  onChange: (id: ModTarget) => void;
  valid?: (id: ModTarget) => boolean;
  categoryLabel: string;
  targetLabel: string;
  /** True while a new area is chosen and no parameter from it yet. */
  onPending?: (pending: boolean) => void;
}) {
  const [draft, setDraft] = useState<{ value: ModTarget | undefined; category: string }>();
  const assigned = value ? catalog.byTarget.get(value) : undefined;
  const chosen = draft && draft.value === value ? catalog.categories.find(({ label }) => label === draft.category) : undefined;
  const category = chosen ?? assigned;
  const waiting = !!category && category !== assigned;
  return <>
    <Select label={categoryLabel} value={category?.label ?? ""}
      onChange={(label) => {
        const next = label === assigned?.label ? undefined : { value, category: label };
        setDraft(next); onPending?.(!!next);
      }}>
      {!category && <option value="" disabled>{value ? "Inaktiv" : "Bereich wählen"}</option>}
      {catalog.categories.map(({ label }) => <option value={label} key={label}>{label}</option>)}
    </Select>
    <Select label={targetLabel} value={waiting || !value ? "" : value}
      onChange={(id) => { setDraft(undefined); onPending?.(false); onChange(id as ModTarget); }}>
      {value && !category && <option value={value} disabled>{MOD_TARGETS[value]?.label ?? value} · Außerhalb der aktuellen Auswahl</option>}
      {(waiting || !value) && <option value="" disabled>Parameter auswählen</option>}
      {value && category && category === catalog.fxAliases.get(value) &&
        <option value={value}>{MOD_TARGETS[value].label} · Legacy</option>}
      {category?.sections.map(({ label, targets }, index) => {
        const options = targets.map(({ id, label: name, trigger }) => (
          <option value={id} key={id} disabled={!valid(id)}>{name}{trigger ? " · Anschlag" : ""}</option>
        ));
        return label ? <optgroup label={label} key={label}>{options}</optgroup> : <Fragment key={`section-${index}`}>{options}</Fragment>;
      })}
    </Select>
  </>;
}
