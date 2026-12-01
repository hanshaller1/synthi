import type { ReactNode } from "react";
import { Select, formatHz, formatTime, percent } from "./components";
import { KICK_CONTROLS, KICK_MACHINES, isKickParameter } from "./kick-config";
import type { KickParam } from "./kick-config";
import { SNARE_CONTROLS, SNARE_MACHINES } from "./snare-config";
import type { SnareParam } from "./snare-config";
import { HAT_CONTROLS, HAT_MACHINES, isHatParameter } from "./hat-config";
import type { HatParam } from "./hat-config";
import type { MidiTarget, Param, Patch } from "./model";

type Props = {
  patch: Patch;
  onParam: (key: Param, value: number) => void;
  onCheckpoint: () => void;
  onLearn: (key: MidiTarget) => void;
};

type DrumParam = KickParam | SnareParam | HatParam;
const definition = (id: DrumParam) => isKickParameter(id) ? KICK_CONTROLS[id]
  : isHatParameter(id) ? HAT_CONTROLS[id] : SNARE_CONTROLS[id];
const machineLabels: Partial<Record<DrumParam, string>> = {
  kickMachine: "Kick-Machine", snareMachine: "Snare-Machine", hatMachine: "Hats-Machine",
};

function DrumSelect({ id, patch, onParam, onCheckpoint, onLearn }: Props & { id: DrumParam }) {
  const { label, options } = definition(id);
  return (
    <Select label={machineLabels[id] ?? label}
      parameterId={id} showModulation value={Math.round(patch[id])}
      onLearn={() => onLearn(id)}
      onChange={(value) => { onCheckpoint(); onParam(id, +value); }}
    >
      {options?.map((name, value) => <option key={name} value={value}>{name}</option>)}
    </Select>
  );
}

export function DrumMachineSelect(props: Props) {
  return <div className="synth-select-grid">
    <DrumSelect {...props} id={props.patch.engine === "snare" ? "snareMachine" : props.patch.engine === "hats" ? "hatMachine" : "kickMachine"} />
  </div>;
}

const formatters = {
  time: formatTime,
  st: (value: number) => value.toFixed(1) + " st",
  phase: (value: number) => Math.round(value * 360) + "°",
  ratio: (value: number) => value.toFixed(2) + "×",
  hz: formatHz,
  number: (value: number) => value.toFixed(0),
  percent,
};

export function DrumControls(props: Props & {
  page: "original" | "advanced";
  knob: (key: Param, label: string, format?: (v: number) => string, log?: boolean, step?: number) => ReactNode;
}) {
  const { patch, page, knob } = props;
  const machine = patch.engine === "snare" ? SNARE_MACHINES[patch.snareMachine]
    : patch.engine === "hats" ? HAT_MACHINES[patch.hatMachine] : KICK_MACHINES[patch.kickMachine];
  const keys: readonly DrumParam[] = machine[page];
  const knobs = keys.filter((id) => !definition(id).options);
  const choices = keys.filter((id) => definition(id).options);
  return (
    <>
      <div className="knob-grid">
        {knobs.map((id) => {
          const { label, unit, range: [min, max] } = definition(id);
          return knob(id, label, formatters[unit ?? "percent"], min > 0 && max / min >= 100, unit === "number" ? 1 : undefined);
        })}
      </div>
      {choices.length > 0 && <div className="synth-select-grid">
        {choices.map((id) => <div className="engine-choice" key={id}>
          <span>{definition(id).label}</span>
          <DrumSelect {...props} id={id} />
        </div>)}
      </div>}
    </>
  );
}
