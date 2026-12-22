import { ModulationPatchScope, useParameterLocked } from "./modulation-ui";
import { getParameter, PARAMETER_REGISTRY, setParameters } from "./parameters";
import { lockCatalog, lockableTarget, modulationTargetCategories, targetNames } from "./machine-modulation-targets";
import { TargetPicker } from "./target-picker";
import { ENGINE_DISCRETE, sampleSliceSelection } from "./engine-config";
import { FILTER_DISCRETE } from "./filter-config";
import { FM_KEYS } from "./fm-config";
import { useEffect, useRef, useState } from "react";
import { LockKeyhole, X } from "lucide-react";
import { IconButton, P_LOCK_DESCRIPTION, Select, Slider, entryText } from "./components";
import { PARAMS, PARAM_LABELS, clamp } from "./model";
import { sliceLabel, visibleSlices } from "./voice-model";
import type { Numbers, Param, Patch } from "./model";

/** Parameters with whole-number values only. */
export const integral = new Set<Param>(["tune", "osc2Tune", "sampleRoot", "unison", "harmonics", "wavetable", "sampleReverse", ...FILTER_DISCRETE, ...ENGINE_DISCRETE, ...FM_KEYS.filter((key) => /(?:Wave|Mode)$/.test(key))]);
function LockValue({ parameterId, label, value, min, max, integral, onChange }: {
  parameterId: Param; label: string; value: number; min: number; max: number; integral: boolean; onChange: (value: number) => void;
}) {
  const locked = useParameterLocked(parameterId);
  const shown = integral ? String(Math.round(value)) : entryText(value);
  const [text, setText] = useState(shown);
  const editing = useRef(false), cancelled = useRef(false);
  useEffect(() => { if (!editing.current) setText(shown); }, [shown]);
  return <input aria-label={`${label} Wert`} aria-description={locked ? P_LOCK_DESCRIPTION : undefined} type="number" min={min} max={max} step={integral ? 1 : "any"} value={text}
    onFocus={(e) => { editing.current = true; e.currentTarget.select(); }}
    onChange={(e) => setText(e.currentTarget.value)}
    onBlur={() => {
      const parsed = Number(text.replace(",", "."));
      // An untouched field keeps the exact value behind its rounded text.
      const edited = !cancelled.current && text.trim() !== "" && text !== shown && Number.isFinite(parsed);
      editing.current = false; cancelled.current = false;
      const result = edited ? (integral ? Math.round(clamp(parsed, min, max)) : clamp(parsed, min, max)) : value;
      setText(integral ? String(Math.round(result)) : entryText(result)); if (result !== value) onChange(result);
    }}
    onKeyDown={(e) => {
      if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelled.current = true; e.currentTarget.blur(); }
    }} />;
}

export function LockControls({ locks, patch, onSet, showHeading = true, adding = true }: {
  locks: Partial<Numbers>; patch: Patch; onSet: (key: Param, value: number | null) => void; showHeading?: boolean;
  /** Off where the parameters' own controls are at hand to set locks. */
  adding?: boolean;
}) {
  const [addLock, setAddLock] = useState<Param>("cutoff");
  const [choosing, setChoosing] = useState(false);
  // Same catalog as LFO, mod envelope and macro routes, limited to numeric
  // parameters: the active machine's panel plus the shared modules.
  const catalog = modulationTargetCategories(setParameters(patch, locks), true);
  const lockable = lockCatalog(catalog), names = targetNames(catalog);
  const lockName = (key: Param) => names.get(key) ?? PARAM_LABELS[key];
  const selectedLock = lockable.byTarget.has(addLock) ? addLock : undefined;
  return <ModulationPatchScope patch={patch} locks={locks}>
    {showHeading && <span className="lock-heading"><LockKeyhole size={13} /> PARAMETER LOCKS</span>}
    {Object.entries(locks).map(([name, value]) => {
      const key = name as Param, min = PARAMS[key][0], max = key === "sampleSlice" ? sampleSliceSelection(locks.sampleSlices ?? patch.sampleSlices, 0).sampleSlices - 1 : PARAMS[key][1];
      const log = min > 0 && max / min >= 100 && !integral.has(key);
      const set = (v:number) => {const options=PARAMETER_REGISTRY[key].options;let next=clamp(integral.has(key)?Math.round(v):+v.toFixed(4),min,max);if(options)next=options.reduce((best,o)=>Math.abs(o.value-next)<Math.abs(best-next)?o.value:best,options[0].value);onSet(key,next);};
      // DA_VOICE: slice and take locks hold ids, chosen from a list by name.
      if ((key === "voiceSlice" || key === "voiceTake") && patch.voiceBank) {
        const bank = patch.voiceBank, id = Math.round(value!);
        const options = key === "voiceSlice"
          ? [...visibleSlices(bank), ...bank.slices.filter((s) => !visibleSlices(bank).includes(s))].map((s) => ({ value: s.id, label: sliceLabel(bank, s.id) }))
          : [{ value: 0, label: "Take mode" }, ...bank.phrases.flatMap((ph, n) => ph.takes.map((t, k) => ({ value: t.id, label: `Phrase ${n + 1} · Take ${k + 1}${t.starred ? " ★" : ""}` })))];
        return <div className="lock-chip" key={key}>
          <label className="lock-label locked">{lockName(key)}</label>
          <Select label={`${lockName(key)} Lock-Wert`} lockParameterId={key} hasLockLabel value={id} onChange={(v) => onSet(key, +v)}>
            {key === "voiceSlice" && <option value={0}>Nach Taste / erster Slice</option>}
            {!options.some((o) => o.value === id) && id !== 0 && <option value={id}>gelöscht</option>}
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <IconButton label={`${lockName(key)} Lock entfernen`} onClick={() => onSet(key, null)}><X size={12} /></IconButton>
        </div>;
      }
      return <div className="lock-chip" key={key}>
        <label className="lock-label locked">{lockName(key)}<Slider aria-label={`${lockName(key)} per Maus ändern`} parameterId={key} min={min} max={max} log={log} step={integral.has(key)?1:0} value={value!} format={v=>String(+v.toFixed(4))} onChange={set} /></label>
        {PARAMETER_REGISTRY[key].options ? <Select label={`${lockName(key)} Lock-Wert`} lockParameterId={key} hasLockLabel value={value!} onChange={(v) => set(+v)}>{PARAMETER_REGISTRY[key].options!.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</Select> : <LockValue parameterId={key} label={lockName(key)} value={value!} min={min} max={max} integral={integral.has(key)} onChange={set} />}
        <IconButton label={`${lockName(key)} Lock entfernen`} onClick={() => onSet(key, null)}><X size={12} /></IconButton>
      </div>;
    })}
    {adding && <div className="lock-add">
      <TargetPicker catalog={lockable} value={selectedLock} categoryLabel="Parameter-Lock: Bereich" targetLabel="Parameter-Lock: Parameter"
        valid={(id) => !(id in locks)} onPending={setChoosing} onChange={(id) => { if (lockableTarget(id)) setAddLock(id); }} />
      <button className="small-button" disabled={choosing || !selectedLock || selectedLock in locks}
        onClick={() => { if (selectedLock) onSet(selectedLock, getParameter(patch, selectedLock)); }}>+ Lock</button>
    </div>}
  </ModulationPatchScope>;
}
