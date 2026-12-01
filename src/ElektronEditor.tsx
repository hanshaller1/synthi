import { Fragment } from "react";
import type { ReactNode } from "react";
import { Upload } from "lucide-react";
import { Disclosure, EnvelopeGraph, Select, formatHz, formatTime, percent } from "./components";
import { ELEKTRON_CONTROLS, elektronMachine } from "./elektron-config";
import type { ElektronParam, TwinSlot } from "./elektron-config";
import type { MidiTarget, Param, Patch } from "./model";

type Props = {
  patch: Patch;
  onParam: (key: Param, value: number) => void;
  onCheckpoint: () => void;
  onLearn: (key: MidiTarget) => void;
  onSample: (file: File, slot?: TwinSlot) => void;
  knob: (key: Param, label: string, format?: (v: number) => string, log?: boolean, step?: number) => ReactNode;
};
const formatters = {
  time: formatTime,
  hz: formatHz,
  st: (v: number) => v.toFixed(1) + " st",
  cents: (v: number) => v.toFixed(1) + " ct",
  ratio: (v: number) => v.toFixed(2) + "×",
  phase: (v: number) => Math.round(v * 360) + "°",
  number: (v: number) => v.toFixed(0),
  bits: (v: number) => Math.round(v) + " bit",
};

function ElektronSelect({ id, patch, onCheckpoint, onParam, onLearn }: Props & { id: ElektronParam }) {
  const { label, options } = ELEKTRON_CONTROLS[id];
  return <Select label={label} parameterId={id} showModulation value={Math.round(patch[id])}
    onLearn={() => onLearn(id)} onChange={(value) => { onCheckpoint(); onParam(id, +value); }}>
    {options?.map((name, value) => {
      const sampleName = id === "twSample1" ? patch.twinSampleName1 : id === "twSample2" ? patch.twinSampleName2 : "";
      return <option key={value} value={value}>{sampleName && name.startsWith("Imported sample")
        ? name.replace("Imported sample", sampleName) : name}</option>;
    })}
  </Select>;
}
function Controls({ keys, ...props }: Props & { keys: readonly ElektronParam[] }) {
  const knobs = keys.filter((id) => !ELEKTRON_CONTROLS[id].options);
  const choices = keys.filter((id) => ELEKTRON_CONTROLS[id].options);
  return <>
    {knobs.length > 0 && <div className="knob-grid">{knobs.map((id) => {
      const { label, unit, range: [min, max] } = ELEKTRON_CONTROLS[id];
      return props.knob(id, label, unit ? formatters[unit] : percent, min > 0 && max / min >= 100,
        unit === "number" || unit === "bits" ? 1 : undefined);
    })}</div>}
    {choices.length > 0 && <div className="synth-select-grid">{choices.map((id) => (
      <div className="engine-choice" key={id}><span>{ELEKTRON_CONTROLS[id].label}</span><ElektronSelect {...props} id={id} /></div>
    ))}</div>}
  </>;
}
function TwinImports({ onSample }: Pick<Props, "onSample">) {
  return <div className="source-sample-tools">{([1, 2] as const).map((slot) => (
    <label key={slot} className="small-button upload">
      <Upload size={14} /> Import slot {slot}
      <input type="file" accept="audio/*" aria-label={"Sample für Slot " + slot + " importieren"}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onSample(file, slot);
          event.target.value = "";
        }} />
    </label>
  ))}</div>;
}
function OperatorEnvelopes({ patch: p }: Pick<Props, "patch">) {
  const drum = p.engine === "dnDrum";
  return <div className="source-dual">
    {([0, 1] as const).map((operator) => {
      const attack = drum ? operator ? p.ddAttackB : p.ddAttackA : operator ? p.dtAttackB : p.dtAttackA;
      const decay = drum ? operator ? p.ddDecayB : p.ddDecayA : operator ? p.dtDecayB : p.dtDecayA;
      const sustain = drum ? operator ? p.ddEndB : p.ddEndA : operator ? p.dtEndB : p.dtEndA;
      return <div key={operator} className="engine-choice">
        <span>{operator ? "Operator B" : "Operator A"}</span>
        <EnvelopeGraph env={{ attack, decay, sustain, release: 0 }} kind="amp" />
      </div>;
    })}
  </div>;
}
export function ElektronOriginal(props: Props) {
  const { patch } = props;
  const machine = elektronMachine(patch);
  return <>
    {(patch.engine === "tonal" || patch.engine === "utility") && <div className="synth-select-grid">
      <ElektronSelect {...props} id={patch.engine === "tonal" ? "tonalMachine" : "utilityMachine"} />
    </div>}
    {machine.pages.map((keys, i) => machine.pages.length === 1 ? <Fragment key={i}>
      <Controls {...props} keys={keys} />
    </Fragment> : <Disclosure key={i} title={"SYN " + (i + 1)} initiallyOpen={i === 0}>
      <Controls {...props} keys={keys} />
      {i === 1 && (patch.engine === "dnTone" || patch.engine === "dnDrum") && <OperatorEnvelopes patch={patch} />}
    </Disclosure>)}
    {patch.engine === "utility" && patch.utilityMachine === 0 && <TwinImports onSample={props.onSample} />}
  </>;
}
export function ElektronAdvanced(props: Props) {
  const machine = elektronMachine(props.patch);
  return <Controls {...props} keys={machine.advanced} />;
}
