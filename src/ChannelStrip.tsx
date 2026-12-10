import type { ReactNode } from "react";
import { AudioLines, Power } from "lucide-react";
import { Knob, Select, SettingsSegments, formatHz } from "./components";
import type { MidiTarget, Param, Patch } from "./model";
import { useParameterMenu } from "./parameter-menu";
import { PARAMETER_REGISTRY, getParameter } from "./parameters";
import { STRIP_MODULES, stripControls } from "./strip-spec";
import type { StripParam, StripSwitch } from "./strip-spec";

type Props = {
  patch: Patch;
  locks: Partial<Record<Param, number>>;
  onPatch: (partial: Partial<Patch>) => void;
  onParam: (id: Param, value: number) => void;
  onLearn: (id: MidiTarget) => void;
  onCheckpoint: () => void;
};

const POSITIONS = [{ id: "pre", label: "Pre FX" }, { id: "post", label: "Post FX" }] as const;
const BANDS = ["Low", "Low Mid", "High Mid", "High"];
const formatDb = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;
const formatQ = (value: number) => value.toFixed(2);
const shortLabel = (label: string) => label.replace(/^Band \d+ /, "").replace(/^./, (letter) => letter.toUpperCase());

function StripModule({ name, id, on, locked, onLearn, onToggle, children }: {
  name: string;
  id: StripSwitch;
  on: boolean;
  locked: boolean;
  onLearn: () => void;
  onToggle: () => void;
  children: ReactNode;
}) {
  const label = `Mix · ${name}`;
  const menu = useParameterMenu({ label, target: id, learn: onLearn });
  return (
    <section className={`module effect-module${on ? "" : " fx-bypassed"}`}>
      <div className="module-title fx-slot-header">
        <h3><AudioLines size={12} aria-hidden="true" />{name}</h3>
        <button
          type="button"
          className={`fx-power${on ? " on" : ""}${locked ? " locked" : ""}`}
          aria-label={label}
          aria-pressed={on}
          data-parameter-id={id}
          title={`${on ? "On" : "Off"}${locked ? " · Parameter-Lock" : ""}${menu.hint ?? ""}`}
          onClick={onToggle}
          onContextMenu={menu.onContextMenu}
        >
          <Power size={13} aria-hidden="true" />
          <span>{on ? "ON" : "OFF"}</span>
        </button>
      </div>
      {children}
    </section>
  );
}

export default function ChannelStrip({ patch, locks, onPatch, onParam, onLearn, onCheckpoint }: Props) {
  const value = (id: StripParam) => locks[id] ?? getParameter(patch, id);
  const edit = (id: StripParam, next: number) => {
    onCheckpoint();
    onParam(id, next);
  };

  function module(spec: (typeof STRIP_MODULES)[number], children: ReactNode) {
    const on = value(spec.on) >= .5;
    return (
      <StripModule key={spec.on} name={spec.title} id={spec.on} on={on} locked={spec.on in locks}
        onLearn={() => onLearn(spec.on)} onToggle={() => edit(spec.on, Number(!on))}>
        {children}
      </StripModule>
    );
  }

  const [hp, lp, eq] = STRIP_MODULES;
  const control = ([id, meta]: ReturnType<typeof stripControls>[number]) => {
    const label = meta.unit === "Hz" ? "Freq" : shortLabel(meta.label);
    return meta.options ? (
      <div className="fx-choice" key={id}>
        <span>{label}</span>
        <Select label={PARAMETER_REGISTRY[id].label}
          parameterId={id} showModulation value={value(id)} onLearn={() => onLearn(id)}
          onChange={(v) => edit(id, Number(v))}>
          {meta.options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
        </Select>
      </div>
    ) : (
      <Knob key={id} label={label} description={PARAMETER_REGISTRY[id].label} parameterId={id} value={value(id)}
        format={meta.unit === "Hz" ? formatHz : meta.unit === "dB" ? formatDb : formatQ}
        units={meta.unit ? { unit: meta.unit } : undefined}
        locked={id in locks} onLearn={() => onLearn(id)} onEdit={onCheckpoint}
        onChange={(v) => onParam(id, v)} />
    );
  };

  return (
    <div className="mix-panel">
      <div className="toggle-row mix-routing">
        <strong>Position</strong>
        <SettingsSegments label="Channel Strip Position" options={POSITIONS} value={patch.strip.position}
          onChange={(position) => {
            if (position === patch.strip.position) return;
            onCheckpoint();
            onPatch({ strip: { ...patch.strip, position } });
          }}
        />
      </div>
      <div className="mix-modules serial-fx">
        <div className="mix-filters">
          {[hp, lp].map((spec) => module(spec, <>
            <div className="fx-options">{stripControls(spec).filter(([, meta]) => meta.options && !meta.trigger).map(control)}</div>
            <div className="knob-grid fx-controls">{stripControls(spec).filter(([, meta]) => !meta.options).map(control)}</div>
          </>))}
        </div>
        {module(eq, <div className="mix-eq-bands">
          {BANDS.map((name, i) => {
            const controls = stripControls(eq).filter(([id]) => id.startsWith(`strip.eq.b${i + 1}.`));
            return (
              <div key={name}>
                <span className="eyebrow">{name}</span>
                <div className="knob-grid fx-controls">{controls.filter(([, meta]) => !meta.options).map(control)}</div>
                <div className="fx-options">{controls.filter(([, meta]) => meta.options).map(control)}</div>
              </div>
            );
          })}
        </div>)}
      </div>
    </div>
  );
}
