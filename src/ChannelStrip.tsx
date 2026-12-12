import { useEffect } from "react";
import type { ReactNode } from "react";
import { AudioLines, Power } from "lucide-react";
import { PanelHelp } from "./HelpDialog";
import { StripEq } from "./StripEq";
import { STRIP_EQ_BANDS } from "./strip-eq";
import { Knob, Select, SettingsSegments, formatHz, formatTime, percent } from "./components";
import { MasterScope, ReductionMeter } from "./MasterScopes";
import type { ChannelStrip as StripAudio } from "./strip-audio";
import { compressorGainDb, gainDbToLinear } from "./strip-worklet";
import type { MidiTarget, Param, Patch } from "./model";
import { useParameterMenu } from "./parameter-menu";
import { PARAMETER_REGISTRY, getParameter } from "./parameters";
import { STRIP_COMPRESSOR, STRIP_GATE, STRIP_MODULES, STRIP_TRANSIENT, stripControls } from "./strip-spec";
import type { StripParam, StripSwitch } from "./strip-spec";

type Props = {
  patch: Patch;
  strip?: StripAudio;
  locks: Partial<Record<Param, number>>;
  onPatch: (partial: Partial<Patch>) => void;
  onParam: (id: Param, value: number) => void;
  onParams: (values: Partial<Record<Param, number>>) => void;
  sampleRate: number;
  onLearn: (id: MidiTarget) => void;
  onCheckpoint: () => void;
};

const POSITIONS = [{ id: "pre", label: "Pre FX" }, { id: "post", label: "Post FX" }] as const;
const ORDERS = [{ id: "eqFirst", label: "EQ → Comp" }, { id: "compFirst", label: "Comp → EQ" }] as const;
const formatDb = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;
const formatQ = (value: number) => value.toFixed(2);
const signedPercent = (value: number) => `${value > 0 ? "+" : ""}${percent(value)}`;
const shortLabel = (label: string) => label.replace(/^Band \d+ /, "").replace(/^./, (letter) => letter.toUpperCase());

function StripModule({ name, id, on, mixEnabled, locked, disabled, onLearn, onToggle, children }: {
  name: string;
  id: StripSwitch;
  on: boolean;
  mixEnabled: boolean;
  locked: boolean;
  disabled?: boolean;
  onLearn: () => void;
  onToggle: () => void;
  children: ReactNode;
}) {
  const label = `Mix · ${name}`;
  const menu = useParameterMenu({ label, target: id, learn: onLearn });
  return (
    <section className={`module effect-module${on && mixEnabled ? "" : " fx-bypassed"}`}>
      <div className="module-title fx-slot-header">
        <h3><AudioLines size={12} aria-hidden="true" />{name}</h3>
        <button
          type="button"
          className={`fx-power${on ? " on" : ""}${locked ? " locked" : ""}`}
          aria-label={label}
          aria-pressed={on}
          disabled={disabled}
          data-parameter-id={id}
          title={`${on ? "ON" : "BYPASS"}${locked ? " · Parameter-Lock" : ""}${menu.hint ?? ""}`}
          onClick={onToggle}
          onContextMenu={menu.onContextMenu}
        >
          <Power size={13} aria-hidden="true" />
          <span>{on ? "ON" : "BYPASS"}</span>
        </button>
      </div>
      {children}
    </section>
  );
}

function CompressorCurve({ threshold, ratio, knee, makeup, mix }: {
  threshold: number; ratio: number; knee: number; makeup: number; mix: number;
}) {
  const x = (db: number) => 29 + (db + 60) * 356 / 60;
  const y = (db: number) => 116 - (db + 60) * 108 / 84;
  const inTicks = [-60, -48, -36, -24, -12, 0];
  const outTicks = [-60, -36, -12, 0, 24];
  const points = Array.from({ length: 121 }, (_, i) => {
    const db = i / 2 - 60;
    const gain = gainDbToLinear(compressorGainDb(db, threshold, ratio, knee) + makeup);
    const out = db + 20 * Math.log10(1 - mix + mix * gain);
    return `${i ? "L" : "M"}${x(db)},${y(out)}`;
  }).join(" ");
  return <MasterScope title="Kennlinie" note="IN → OUT · dBFS">
    <div className="compressor-art mix-compressor-curve">
      <svg viewBox="0 0 400 135" preserveAspectRatio="none" role="img" aria-label="Kompressor-Kennlinie mit Knee, Makeup und Mix">
        <path className="fx-grid" d={[
          ...inTicks.map((db) => `M${x(db)} 8V116`),
          ...outTicks.map((db) => `M29 ${y(db)}H385`),
        ].join(" ")} />
        <path className="mix-unity-line" d={`M${x(-60)} ${y(-60)}L${x(0)} ${y(0)}`} />
        <path className="mix-curve-line" d={points} />
        <g className="eyebrow">
          {inTicks.map((db) => <text key={db} x={x(db)} y={130} textAnchor="middle">{db}</text>)}
          {outTicks.map((db) => <text key={db} x={23} y={y(db) + 3} textAnchor="end">{db}</text>)}
        </g>
      </svg>
    </div>
  </MasterScope>;
}

export default function ChannelStrip({ patch, strip, locks, onPatch, onParam, onParams, sampleRate, onLearn, onCheckpoint }: Props) {
  useEffect(() => {
    if (!strip) return;
    let release: (() => void) | undefined;
    const visibility = () => {
      if (document.hidden) {
        release?.();
        release = undefined;
      } else {
        if (!release) {
          const releaseReduction = strip.acquireReduction(), releaseSpectrum = strip.acquireSpectrum();
          release = () => { releaseReduction(); releaseSpectrum?.(); };
        }
      }
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      release?.();
    };
  }, [strip]);
  const value = (id: StripParam) => locks[id] ?? getParameter(patch, id);
  const edit = (id: StripParam, next: number) => {
    onCheckpoint();
    onParam(id, next);
  };

  const mixEnabled = patch.strip.enabled;
  const changeStrip = (partial: Partial<Omit<Patch["strip"], "values">>) => {
    onCheckpoint();
    onPatch({ strip: { ...patch.strip, ...partial } });
  };

  function module(spec: (typeof STRIP_MODULES)[number], children: ReactNode, disabled?: boolean) {
    const on = value(spec.on) >= .5;
    return (
      <StripModule key={spec.on} name={spec.title} id={spec.on} on={on} mixEnabled={mixEnabled} locked={spec.on in locks} disabled={disabled}
        onLearn={() => onLearn(spec.on)} onToggle={() => edit(spec.on, Number(!on))}>
        {children}
      </StripModule>
    );
  }

  const [hp, lp, eq] = STRIP_MODULES;
  const control = ([id, meta]: ReturnType<typeof stripControls>[number]) => {
    const label = meta.label === "Threshold" ? "Thresh"
      : meta.label === "Detector HP" ? "Det. HP"
      : meta.unit === "Hz" ? "Freq" : shortLabel(meta.label);
    const format = meta.unit === "Hz" ? formatHz
      : id === "strip.gate.range" ? (v: number) => `${v.toFixed(1)} dB`
      : meta.unit === "dB" ? formatDb
      : meta.unit === "ms" ? (v: number) => v > 0 && v < .01 ? `${(v * 1000).toFixed(1)} ms` : formatTime(v)
      : meta.unit === "%" ? (meta.min < 0 ? signedPercent : percent)
      : id === "strip.comp.ratio" ? (v: number) => `${v.toFixed(1)}:1`
      : formatQ;
    const units = meta.unit ? { unit: meta.unit, factor: meta.unit === "ms" ? 1000 : meta.unit === "%" ? 100 : 1 } : undefined;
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
        format={format} units={units}
        locked={id in locks} onLearn={() => onLearn(id)} onEdit={onCheckpoint}
        onChange={(v) => onParam(id, v)} />
    );
  };

  const knobs = (spec: (typeof STRIP_MODULES)[number]) =>
    stripControls(spec).filter(([, meta]) => !meta.options).map(control);
  const dynamicsDisabled = strip && !strip.dynamicsReady;

  return (
    <div className="mix-panel">
      <div className="toggle-row mix-routing">
        <div>
          <strong>Position</strong>
          <SettingsSegments label="Channel Strip Position" options={POSITIONS} value={patch.strip.position}
            onChange={(position) => { if (position !== patch.strip.position) changeStrip({ position }); }} />
        </div>
        <div>
          <strong>Reihenfolge</strong>
          <SettingsSegments label="Channel Strip Reihenfolge" options={ORDERS} value={patch.strip.order}
            onChange={(order) => { if (order !== patch.strip.order) changeStrip({ order }); }} />
        </div>
        <div className="mix-routing-actions">
          <button type="button" className={`master-toggle${mixEnabled ? " on" : ""}`} aria-label="Channel Strip" aria-pressed={mixEnabled}
            onClick={() => changeStrip({ enabled: !mixEnabled })}>
            <Power size={15} aria-hidden="true" />
            {mixEnabled ? "ON" : "BYPASS"}
          </button>
          <PanelHelp panel="mix" patch={patch} />
        </div>
      </div>
      <div className="mix-modules serial-fx">
        <div className="mix-tone">
          <div className="mix-filters">
            {[hp, lp].map((spec) => module(spec, <div className="mix-filter-controls">
              <div className="knob-grid fx-controls">{stripControls(spec).filter(([, meta]) => !meta.options).map(control)}</div>
              <div className="fx-options">{stripControls(spec).filter(([, meta]) => meta.options && !meta.trigger).map(control)}</div>
            </div>))}
          </div>
          {module(eq, <>
            <StripEq value={value} mixEnabled={mixEnabled} sampleRate={sampleRate} strip={strip} locks={locks} onEdit={onParams} onCheckpoint={onCheckpoint} />
            <div className="mix-eq-bands">
            {STRIP_EQ_BANDS.map(({ title }, i) => {
              const controls = stripControls(eq).filter(([id]) => id.startsWith(`strip.eq.b${i + 1}.`));
              return (
                <div key={title}>
                  <span className="eyebrow">{title}</span>
                  <div className="knob-grid fx-controls">{controls.filter(([, meta]) => !meta.options).map(control)}</div>
                  <div className="fx-options">{controls.filter(([, meta]) => meta.options).map(control)}</div>
                </div>
              );
            })}
            </div>
          </>)}
        </div>
        <div className="mix-dynamics">
          {module(STRIP_COMPRESSOR, <>
            {dynamicsDisabled && <small className="module-note">Dynamik benötigt AudioWorklet über HTTPS oder localhost.</small>}
            <div className="mix-compressor-displays">
              <CompressorCurve threshold={value("strip.comp.threshold")} ratio={value("strip.comp.ratio")}
                knee={value("strip.comp.knee")} makeup={value("strip.comp.makeup")} mix={value("strip.comp.mix")} />
              <ReductionMeter source={strip} />
            </div>
            <div className="knob-grid fx-controls mix-compressor-controls">{knobs(STRIP_COMPRESSOR)}</div>
          </>, dynamicsDisabled)}
          <div className="mix-dynamics-lower">
            {module(STRIP_GATE, <div className="knob-grid fx-controls mix-gate-controls">{knobs(STRIP_GATE)}</div>, dynamicsDisabled)}
            {module(STRIP_TRANSIENT, <div className="knob-grid fx-controls mix-transient-controls">{knobs(STRIP_TRANSIENT)}</div>, dynamicsDisabled)}
          </div>
        </div>
      </div>
    </div>
  );
}
