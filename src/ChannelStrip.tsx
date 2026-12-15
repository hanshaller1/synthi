import { Fragment, useEffect } from "react";
import type { ReactNode } from "react";
import { Power } from "lucide-react";
import { PanelHelp } from "./HelpDialog";
import { StripEq } from "./StripEq";
import { STRIP_EQ_BANDS } from "./strip-eq";
import { Knob, ParameterButton, Select, SettingsSegments, formatHz, formatTime, percent } from "./components";
import { CompressorPoint, MasterScope, ReductionMeter } from "./MasterScopes";
import type { ChannelStrip as StripAudio } from "./strip-audio";
import { compressorGainDb, gainDbToLinear } from "./strip-worklet";
import type { MidiTarget, Param, Patch } from "./model";
import { useParameterMenu } from "./parameter-menu";
import { PARAMETER_REGISTRY, getParameter } from "./parameters";
import { STRIP_COMPRESSOR, STRIP_GATE, STRIP_MODULES, STRIP_TRANSIENT, stripControls } from "./strip-spec";
import type { StripParam, StripSettings, StripSwitch } from "./strip-spec";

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
/** The strip's modules in the order of the signal, as StripPath connects them. */
const SIGNAL_INPUT: readonly { label: string; on: readonly StripSwitch[] }[] = [
  { label: "Filter", on: ["strip.hp.on", "strip.lp.on"] },
  { label: "Gate", on: ["strip.gate.on"] },
  { label: "Transient", on: ["strip.trans.on"] },
];
const SIGNAL_EQ = { label: "EQ", on: ["strip.eq.on"] } as const, SIGNAL_COMP = { label: "Comp", on: ["strip.comp.on"] } as const;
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
        <h3 className={locked ? "lock-label locked" : undefined}>{name}</h3>
        <ParameterButton
          parameterId={id}
          type="button"
          className={`fx-power${on ? " on" : ""}`}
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
        </ParameterButton>
      </div>
      {children}
    </section>
  );
}

/** Where the signal goes: follows the position and the order, switched-on modules stand out. */
function SignalPath({ strip, isOn }: { strip: StripSettings; isOn: (id: StripSwitch) => boolean }) {
  const modules = [...SIGNAL_INPUT, ...strip.order === "eqFirst" ? [SIGNAL_EQ, SIGNAL_COMP] : [SIGNAL_COMP, SIGNAL_EQ]]
    .map(({ label, on }) => ({ label, on: strip.enabled && on.some(isOn) }));
  const effects = { label: "Track FX", on: false };
  const path = strip.position === "pre" ? [...modules, effects] : [effects, ...modules];
  return <div className="mix-signal-path eyebrow" role="img" aria-label={`Signalweg: ${path.map(({ label, on }) => on ? `${label} (an)` : label).join(", dann ")}`}>
    {path.map(({ label, on }, i) => <Fragment key={label}>{i > 0 && "→"}<span className={on ? "on" : undefined}>{label}</span></Fragment>)}
  </div>;
}

function CompressorCurve({ threshold, ratio, knee, makeup, mix, source }: {
  threshold: number; ratio: number; knee: number; makeup: number; mix: number; source?: StripAudio;
}) {
  const x = (db: number) => (db + 60) / 60;
  const y = (db: number) => (24 - db) / 84;
  const inTicks = [-60, -48, -36, -24, -12, 0];
  const outTicks = [24, 0, -24, -48];
  const points = Array.from({ length: 121 }, (_, i) => {
    const db = i / 2 - 60;
    const gain = gainDbToLinear(compressorGainDb(db, threshold, ratio, knee) + makeup);
    const out = db + 20 * Math.log10(1 - mix + mix * gain);
    return `${i ? "L" : "M"}${x(db) * 600},${y(out) * 140}`;
  }).join(" ");
  return <MasterScope title="Kennlinie" note="IN → OUT · dBFS">
    <div className="compressor-art mix-chart">
      <div className="mix-plot">
        <svg viewBox="0 0 600 140" preserveAspectRatio="none" role="img" aria-label="Kompressor-Kennlinie mit Knee, Makeup und Mix">
          <path className="fx-grid" d={[
            ...inTicks.map((db) => `M${x(db) * 600} 0v140`),
            ...outTicks.map((db) => `M0 ${y(db) * 140}h600`),
          ].join(" ")} />
          <path className="mix-unity" d={`M0 140L600 ${y(0) * 140}`} />
          <path className="mix-curve" d={points} />
        </svg>
        <CompressorPoint source={source} x={x} y={y} />
        <div className="mix-ticks eyebrow" aria-hidden="true">
          {inTicks.map((db) => <span className="mix-tick-x" key={db} style={{ left: `${x(db) * 100}%` }}>{db}</span>)}
          {outTicks.map((db) => <span className="mix-tick-y" key={db} style={{ top: `${y(db) * 100}%` }}>{db > 0 ? `+${db}` : db}</span>)}
        </div>
      </div>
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
  const control = ([id, meta]: ReturnType<typeof stripControls>[number], hasLockLabel = false) => {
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
      <Select key={id} label={PARAMETER_REGISTRY[id].label}
        parameterId={id} hasLockLabel={hasLockLabel} showModulation value={value(id)} onLearn={() => onLearn(id)}
        onChange={(v) => edit(id, Number(v))}>
        {meta.options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
      </Select>
    ) : (
      <Knob key={id} label={label} description={PARAMETER_REGISTRY[id].label} parameterId={id} value={value(id)}
        format={format} units={units}
        onLearn={() => onLearn(id)} onEdit={onCheckpoint}
        onChange={(v) => onParam(id, v)} />
    );
  };

  const knobs = (spec: (typeof STRIP_MODULES)[number]) =>
    stripControls(spec).filter(([, meta]) => !meta.options).map((entry) => control(entry));
  /** A band of the curve: its name and choice above its knobs. */
  const band = (title: string | undefined, controls: ReturnType<typeof stripControls>) => (
    <div className="mix-band" key={title}>
      <div className="mix-band-title">{title && <span className="eyebrow">{title}</span>}
        {controls.filter(([, meta]) => meta.options && !meta.trigger).map((entry) => control(entry, !!title))}</div>
      <div className="knob-grid fx-controls">{controls.filter(([, meta]) => !meta.options).map((entry) => control(entry))}</div>
    </div>
  );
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
        <SignalPath strip={patch.strip} isOn={(id) => value(id) >= .5} />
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
          <div className="module effect-module">
            <StripEq value={value} mixEnabled={mixEnabled} sampleRate={sampleRate} strip={strip} locks={locks} onEdit={onParams} onCheckpoint={onCheckpoint} />
          </div>
          {/* From the lowest to the highest frequency, as on the curve above. */}
          <div className="mix-bands">
            {module(hp, band(undefined, stripControls(hp)))}
            {module(eq, <div className="mix-eq-bands">
              {STRIP_EQ_BANDS.map(({ title }, i) => band(title, stripControls(eq).filter(([id]) => id.startsWith(`strip.eq.b${i + 1}.`))))}
            </div>)}
            {module(lp, band(undefined, stripControls(lp)))}
          </div>
        </div>
        <div className="mix-dynamics">
          <div className="mix-dynamics-input">
            {module(STRIP_GATE, <div className="knob-grid fx-controls mix-gate-controls">{knobs(STRIP_GATE)}</div>, dynamicsDisabled)}
            {module(STRIP_TRANSIENT, <div className="knob-grid fx-controls mix-transient-controls">{knobs(STRIP_TRANSIENT)}</div>, dynamicsDisabled)}
          </div>
          {module(STRIP_COMPRESSOR, <>
            {dynamicsDisabled && <small className="module-note">Dynamik benötigt AudioWorklet über HTTPS oder localhost.</small>}
            <CompressorCurve threshold={value("strip.comp.threshold")} ratio={value("strip.comp.ratio")}
              knee={value("strip.comp.knee")} makeup={value("strip.comp.makeup")} mix={value("strip.comp.mix")}
              source={strip} />
            <ReductionMeter source={strip} />
            <div className="knob-grid fx-controls mix-compressor-controls">{knobs(STRIP_COMPRESSOR)}</div>
          </>, dynamicsDisabled)}
        </div>
      </div>
    </div>
  );
}
