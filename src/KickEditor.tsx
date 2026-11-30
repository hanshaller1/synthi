import type { ReactNode } from "react";
import { Disclosure, Select, formatTime, percent } from "./components";
import { KICK_CONTROLS, KICK_MACHINES, KICK_PARAMS } from "./kick-config";
import type { KickParam } from "./kick-config";
import type { MidiTarget, Param, Patch } from "./model";

type Props = {
  patch: Patch;
  onParam: (key: Param, value: number) => void;
  onCheckpoint: () => void;
  onLearn: (key: MidiTarget) => void;
};

function KickSelect({ id, patch, onParam, onCheckpoint, onLearn }: Props & { id: KickParam }) {
  const { label, options } = KICK_CONTROLS[id];
  return (
    <Select label={id === "kickMachine" ? "Kick-Machine" : label}
      parameterId={id} showModulation value={Math.round(patch[id])}
      onLearn={() => onLearn(id)}
      onChange={(value) => { onCheckpoint(); onParam(id, +value); }}
    >
      {options?.map((name, value) => <option key={name} value={value}>{name}</option>)}
    </Select>
  );
}

export function KickMachineSelect(props: Props) {
  return <KickSelect {...props} id="kickMachine" />;
}

const formatters = {
  time: formatTime,
  st: (value: number) => value.toFixed(1) + " st",
  phase: (value: number) => Math.round(value * 360) + "°",
  ratio: (value: number) => value.toFixed(2) + "×",
  percent,
};

export function KickControls(props: Props & {
  page: "original" | "advanced";
  knob: (key: Param, label: string, format?: (v: number) => string, log?: boolean, step?: number) => ReactNode;
}) {
  const { patch, page, knob } = props;
  const machine = KICK_MACHINES[Math.round(patch.kickMachine)];
  const keys = machine[page];
  const knobs = keys.filter((id) => !KICK_CONTROLS[id].options);
  const choices = keys.filter((id) => KICK_CONTROLS[id].options);
  return (
    <Disclosure title={page === "original" ? "Original" : "Advanced"} className="engine-section" initiallyOpen={page === "original"}>
      <div className="knob-grid">
        {knobs.map((id) => {
          const { label, unit } = KICK_CONTROLS[id];
          const [min, max] = KICK_PARAMS[id];
          return knob(id, label, formatters[unit ?? "percent"], min > 0 && max / min >= 100);
        })}
      </div>
      {choices.length > 0 && <div className="engine-options">
        {choices.map((id) => <div className="engine-choice" key={id}>
          <span>{KICK_CONTROLS[id].label}</span>
          <KickSelect {...props} id={id} />
        </div>)}
      </div>}
    </Disclosure>
  );
}
