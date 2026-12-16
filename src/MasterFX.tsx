import { useState } from "react";
import {
  Flame,
  Power,
  SlidersHorizontal,
  Waves,
  AudioLines,
  Gauge,
  ExternalLink,
} from "lucide-react";
import type { ReactNode } from "react";
import { Knob, Select, PanelHeader, formatHz, formatTime, percent } from "./components";
import { MasterHelp } from "./HelpDialog";
import { FX_OPTIONS, HEAT_MODES, makeMasterFx, sendSlotOf, trackTitle } from "./model";
import type { MasterFx, MasterSend, Track } from "./model";
import { EQ_FREQUENCIES, heatTransfer } from "./master-audio";
import type { MasterPluginTarget } from "./master-audio";
import { FX_CONTROLS } from "./fx-spec";
import type { FxControl } from "./fx-spec";
import { fxControlFormat, visibleFxControls } from "./fx-format";
import { EffectVisual } from "./FxRack";
import { delayDivisionSupported, FX_DELAY_LIMIT_SECONDS } from "./fx-timing";
import type { SynthEngine } from "./audio";
import { CompressorPoint, CurveReduction, LevelMeters, MasterScope, Spectrum, StereoDynamics, useMasterTaps } from "./MasterScopes";
import type { MasterTaps } from "./master-taps";
import { compressorGainDb, gainDbToLinear } from "./strip-worklet";
import { MASTER_RESONATOR_ID, visiblePanelParameters } from "./plugin-api";
import type { PluginParameter } from "./plugin-api";
import { pluginsFor, usePluginHost } from "./plugin-host";
import type { LoadedPlugin } from "./plugin-host";
import { formatFx } from "./fx-format";

/** The built-in variants a send offers, by Track FX type. */
const SEND_GROUPS = [
  ["delayMode", "Delay"],
  ["reverbMode", "Reverb"],
  ["modulationMode", "Modulation"],
  ["saturationMode", "Saturation"],
] as const;
const PLUGIN_CHOICE = "plugin:";

/** A row of controls: choices (menus, Off/On buttons) and knobs. */
function ControlSet({ name, controls, values, set, format, label = (c) => c.label, disabled, extra }: {
  name: string;
  controls: readonly (FxControl | PluginParameter)[];
  values: Record<string, number>;
  set: (c: FxControl | PluginParameter, v: number) => void;
  format: (c: FxControl | PluginParameter) => (v: number) => string;
  label?: (c: FxControl | PluginParameter) => string;
  disabled?: (c: FxControl | PluginParameter, value: number) => string | undefined;
  extra?: ReactNode;
}) {
  const value = (c: FxControl | PluginParameter) => values[c.key] ?? c.default;
  const choices = controls.filter((c) => c.options || c.button), knobs = controls.filter((c) => !c.options && !c.button);
  return <>
    {choices.length > 0 && <div className="fx-options">{choices.map((c) => c.button ? (
      <div className="fx-choice fx-toggle" key={c.key}>
        <span>{c.label}</span>
        <button type="button" className={`small-button ${value(c) >= 0.5 ? "on" : ""}`} aria-pressed={value(c) >= 0.5}
          aria-label={`${name} ${c.label}`} onClick={() => set(c, value(c) >= 0.5 ? 0 : 1)}>
          <Power size={11} aria-hidden="true" /> {value(c) >= 0.5 ? "ON" : "OFF"}
        </button>
      </div>
    ) : (
      <label className="fx-choice" key={c.key}>
        <span>{c.label}</span>
        <Select label={`${name} ${c.label}`} value={value(c)} onChange={(v) => set(c, +v)}>
          {c.options!.map((o) => {
            const limit = disabled?.(c, o.value);
            return <option key={o.value} value={o.value} disabled={!!limit}>{o.label}{limit ?? ""}</option>;
          })}
        </Select>
      </label>
    ))}</div>}
    {(knobs.length > 0 || extra) && <div className="master-knobs master-knobs-four">
      {knobs.map((c) => (
        <Knob
          modulation={false}
          key={c.key}
          label={label(c)}
          value={value(c)}
          min={c.min}
          max={c.max}
          log={c.log}
          step={c.step}
          defaultValue={c.default}
          format={format(c)}
          onChange={(v) => set(c, v)}
        />
      ))}
      {extra}
    </div>}
  </>;
}

/** One send effect of the mix (PLG-07), the panel of its tab: a built-in
 * variant of any Track FX type, or an effect plugin released for sends. The
 * variant's Mix (or the plugin's Return) is the return level. A plugin shows
 * its basic controls (`panel`); its own window shows all of them. */
function SendPanel({ index, p, tempo, change, onPluginState, onOpenPlugin, extra }: {
  index: 0 | 1;
  p: MasterFx;
  tempo: number;
  change: (v: Partial<MasterFx>) => void;
  onPluginState: (target: MasterPluginTarget, state: unknown) => void;
  onOpenPlugin: (target: MasterPluginTarget) => void;
  extra?: ReactNode;
}) {
  const host = usePluginHost();
  const send = p.sends[index], name = `Send ${index + 1}`;
  const setSend = (next: Partial<MasterSend>) => change({ sends: p.sends.map((s, i) => i === index ? { ...s, ...next } : s) as MasterFx["sends"] });
  const plugin = send.plugin ? host.plugins[send.plugin.id] : undefined;
  const offered = pluginsFor("send");
  const choosePlugin = (chosen: LoadedPlugin) => {
    const first = chosen.module.stateControls?.parameters[0];
    setSend({ plugin: {
      id: chosen.manifest.id,
      version: chosen.manifest.version,
      // The defaults of this version stay with the project.
      values: Object.fromEntries(chosen.manifest.parameters.map((c) => [c.key, c.default])),
      ...(first ? { state: chosen.module.stateControls!.write(undefined, first.key, first.default) } : {}),
    } });
  };
  const choice = send.plugin ? PLUGIN_CHOICE + send.plugin.id : send.mode;
  const select = (v: string) => {
    if (!v.startsWith(PLUGIN_CHOICE)) return setSend({ mode: v, plugin: undefined });
    const chosen = host.plugins[v.slice(PLUGIN_CHOICE.length)];
    if (chosen && chosen.manifest.id !== send.plugin?.id) choosePlugin(chosen);
  };
  let body: ReactNode;
  if (send.plugin) {
    const stored = send.plugin;
    const stateControls = plugin?.module.stateControls;
    const stateValues = stateControls?.read(stored.state) ?? {};
    body = plugin ? <>
      <p className="master-description">{plugin.manifest.name} {plugin.manifest.version}{plugin.manifest.description ? ` · ${plugin.manifest.description}` : ""}</p>
      <ControlSet name={name} values={stored.values} format={formatFx}
        controls={visiblePanelParameters(plugin.manifest, (key) => stored.values[key] ?? plugin.manifest.parameters.find((c) => c.key === key)?.default ?? 0, true)}
        set={(c, v) => setSend({ plugin: { ...stored, version: plugin.manifest.version, values: { ...stored.values, [c.key]: v } } })} />
      <ControlSet name={name} controls={stateControls?.parameters ?? []} values={stateValues} format={formatFx}
        set={(c, v) => onPluginState(index, stateControls!.write(stored.state, c.key, v))}
        extra={<>
          <Knob modulation={false} label="Return" value={send.pluginReturn} min={0} max={1} defaultValue={1} format={percent}
            onChange={(v) => setSend({ pluginReturn: v })} />
          {extra}
        </>} />
    </> : (
      <p className="master-description master-missing" role="status">
        Plugin „{stored.id}“ {stored.version} fehlt im Plugin-Ordner (Studio-Einstellungen). Bis dahin bleibt {name} stumm; seine Einstellungen bleiben erhalten.
      </p>
    );
  } else {
    const mode = send.mode, values = { ...Object.fromEntries(FX_CONTROLS[mode].map((c) => [c.key, c.default])), ...send.settings[mode] };
    const delay = sendSlotOf(mode) === "delayMode";
    body = <>
      <EffectVisual mode={mode} values={{ ...values, __tempo: tempo }} />
      <ControlSet name={name} controls={visibleFxControls(mode, values)} values={values}
        format={(c) => fxControlFormat(mode, c as FxControl)}
        label={(c) => c.key === "mix" ? "Return" : c.label}
        disabled={(c, v) => delay && ["division", "rightDivision"].includes(c.key) && !delayDivisionSupported(mode, values, tempo, c.key, v) ? ` · Limit ${FX_DELAY_LIMIT_SECONDS}s` : undefined}
        set={(c, v) => setSend({ settings: { ...send.settings, [mode]: { ...send.settings[mode], [c.key]: v } } })}
        extra={extra} />
    </>;
  }
  return (
    <section className={`space-send ${p.enabled && send.enabled && (!send.plugin || plugin) ? "" : "off"}`}
      id="send-panel" role="tabpanel" aria-labelledby={`send-tab-${index}`}>
      <div className="master-section-title">
        <Select label={`${name}: Effekt`} value={choice} onChange={select}>
          {SEND_GROUPS.map(([slot, title]) => (
            <optgroup key={slot} label={title}>
              {FX_OPTIONS[slot].map((o) => <option key={o.id} value={o.id} title={o.description}>{o.label}</option>)}
            </optgroup>
          ))}
          {(offered.length > 0 || send.plugin) && (
            <optgroup label="Plugins">
              {offered.map((o) => <option key={o.manifest.id} value={PLUGIN_CHOICE + o.manifest.id} title={o.manifest.description}>{o.manifest.name}</option>)}
              {send.plugin && !offered.some((o) => o.manifest.id === send.plugin!.id) && (
                <option value={choice}>{plugin?.manifest.name ?? `${send.plugin.id} (fehlt)`}</option>
              )}
            </optgroup>
          )}
        </Select>
        {plugin?.module.ui && (
          <button type="button" className="small-button master-open" onClick={() => onOpenPlugin(index)}
            aria-label={`${name}: Oberfläche von ${plugin.manifest.name} öffnen`}
            title={`Eigene Oberfläche von ${plugin.manifest.name} mit allen Parametern in einem Fenster öffnen`}>
            <ExternalLink size={11} aria-hidden="true" /> Öffnen
          </button>
        )}
        <button
          type="button"
          className={`master-toggle ${send.enabled ? "on" : ""}`}
          aria-label={name}
          aria-pressed={send.enabled}
          title={`${name}: ${send.enabled ? "ON" : "BYPASS"}`}
          onClick={() => setSend({ enabled: !send.enabled })}
        >
          <Power size={14} aria-hidden="true" />
          <span>{send.enabled ? "ON" : "BYPASS"}</span>
        </button>
      </div>
      {body}
    </section>
  );
}
/** The master compressor's curve with knee (10 dB, as both compressor paths),
 * makeup and mix, and a live point: across the level the detector hears
 * (the mix or the sidechain after SC filter), up that level with the
 * current reduction, makeup and mix applied. */
function MasterCompressorCurve({ p, taps }: { p: MasterFx; taps?: MasterTaps }) {
  const x = (db: number) => (db + 60) / 60;
  const y = (db: number) => (12 - db) / 72;
  const out = (db: number, reduction: number) =>
    db + 20 * Math.log10(Math.max(1e-6, 1 - p.compressorMix + p.compressorMix * gainDbToLinear(reduction + p.makeup)));
  const curve = Array.from({ length: 121 }, (_, i) => {
    const db = i / 2 - 60;
    return `${i ? "L" : "M"}${x(db) * 400},${y(out(db, compressorGainDb(db, p.threshold, p.ratio, 10))) * 130}`;
  }).join(" ");
  const active = p.enabled && p.compressorEnabled;
  const source = taps && active ? {
    get compressorLevels() {
      if (taps.context.state !== "running") return undefined;
      const input = taps.compressorKey;
      return input > 0 ? { input, output: gainDbToLinear(out(20 * Math.log10(input), taps.compressor.reduction)) } : undefined;
    },
  } : undefined;
  return (
    <div className="compressor-art">
      <div className="mix-plot">
        <svg viewBox="0 0 400 130" preserveAspectRatio="none" role="img"
          aria-label="Kompressor-Kennlinie mit Knee, Makeup und Mix sowie Live-Punkt">
          <path className="fx-grid" d={[
            ...[-45, -30, -15].map((db) => `M${x(db) * 400} 0V130`),
            ...[-48, -24, 0].map((db) => `M0 ${y(db) * 130}H400`),
          ].join(" ")} />
          <path className="mix-unity" d={`M0 ${y(-60) * 130}L400 ${y(0) * 130}`} />
          <path d={curve} />
        </svg>
        <CompressorPoint source={source} x={x} y={y} />
        <CurveReduction source={taps && active ? { get reduction() { return taps.context.state === "running" ? taps.compressor.reduction : 0; } } : undefined} />
      </div>
    </div>
  );
}

export default function MasterFX({
  value: p,
  onChange,
  engine,
  tracks,
  tempo,
  onPluginState,
  onOpenPlugin,
}: {
  value: MasterFx;
  onChange: (value: MasterFx) => void;
  /** Stores the state of the resonator's or a send's plugin (their knobs
   * write it). */
  onPluginState: (target: MasterPluginTarget, state: unknown) => void;
  /** Opens the plugin's own window. */
  onOpenPlugin: (target: MasterPluginTarget) => void;
  /** The project tempo, for the synced delay times. */
  tempo: number;
  /** The tracks a sidechain can listen to. */
  tracks: readonly Pick<Track, "label" | "name">[];
  /** Present while audio runs; the live displays read the master chain. */
  engine?: SynthEngine;
}) {
  const taps = useMasterTaps(engine);
  /** The send whose tab is shown (view state only). */
  const [sendTab, setSendTab] = useState<0 | 1>(0);
  // The resonator slot plays the plugin da-resonator from the plugin folder.
  const resonator = usePluginHost().plugins[MASTER_RESONATOR_ID];
  const resonatorControls = resonator?.module.stateControls;
  const resonatorValues = resonatorControls?.read(p.resonator?.state) ?? {};
  const change = (v: Partial<MasterFx>) => onChange({ ...p, ...v });
  const toggle = (
    key:
      | "driveEnabled"
      | "eqEnabled"
      | "compressorEnabled"
      | "monoBassEnabled"
      | "resonatorEnabled"
      | "limiterEnabled",
    label: string,
  ) => (
    <button
      type="button"
      className={`master-toggle ${p[key] ? "on" : ""}`}
      aria-label={label}
      aria-pressed={!!p[key]}
      title={`${label}: ${p[key] ? "ON" : "BYPASS"}`}
      onClick={() => {
        // The resonator's first switch-on stores its start state, so a later
        // plugin version with other defaults keeps this project's sound.
        const first = resonatorControls?.parameters[0];
        if (key === "resonatorEnabled" && !p.resonatorEnabled && p.resonator?.state === undefined && first)
          onChange({ ...p, resonatorEnabled: true, resonator: { version: resonator!.manifest.version, state: resonatorControls!.write(undefined, first.key, first.default) } });
        else change({ [key]: !p[key] });
      }}
    >
      <Power size={14} aria-hidden="true" />
      <span>{p[key] ? "ON" : "BYPASS"}</span>
    </button>
  );
  const knob = (
    key: keyof MasterFx,
    label: string,
    min: number,
    max: number,
    format = percent,
    log = false,
  ) => (
    <Knob
      modulation={false}
      key={key}
      defaultValue={makeMasterFx()[key] as number}
      label={label}
      value={p[key] as number}
      min={min}
      max={max}
      onChange={(v) => change({ [key]: v })}
      format={format}
      log={log}
    />
  );
  const eqKey = p.eqBands === 2 ? "eq2" : p.eqBands === 3 ? "eq3" : "eq8",
    gains = p[eqKey];
  const db = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
  // As the audio chain sets the sidechain filter (see MasterProcessor).
  const sidechainFilter = (v: number) => v === 0 ? "Off"
    : v < 0 ? `LP ${formatHz(20000 * (80 / 20000) ** -v)}` : `HP ${formatHz(20 * (2000 / 20) ** v)}`;
  return (
    <section className={`master-panel studio-panel ${p.enabled ? "" : "master-bypassed"}`}
      id="workspace-panel-master" role="tabpanel" aria-labelledby="workspace-tab-master">
      <PanelHeader
        context={<span className="tag">STEREO BUS</span>}
        actions={
        <button
          type="button"
          className={`master-toggle ${p.enabled ? "on" : ""}`}
          aria-label="Master FX"
          aria-pressed={p.enabled}
          onClick={() => change({ enabled: !p.enabled })}
        >
          <Power size={15} aria-hidden="true" />
          {p.enabled ? "ON" : "BYPASS"}
        </button>
        }
      />
      <div className="master-editor master-grid">
        <section className="module master-module master-heat">
            <div className="module-title">
              <h3><Flame size={12} aria-hidden="true" /> Heat / Drive</h3>
              <div className="module-actions">
                {toggle("driveEnabled", "Heat / Drive")}
                <MasterHelp panel="masterHeat" />
              </div>
            </div>
            <p className="master-description">
              Acht Drive-Kennlinien nach dem Analog Heat MK II.
            </p>
            <div className="heat-mode-select">
              <Select
                label="Master Drive-Modus"
                value={p.driveMode}
                onChange={(value) => change({ driveMode: +value })}
              >
                {HEAT_MODES.map((mode, i) => (
                  <option key={mode} value={i}>
                    {mode}
                  </option>
                ))}
              </Select>
            </div>
            <svg
              className="heat-graph"
              viewBox="0 0 600 120"
              preserveAspectRatio="none"
              role="img"
              aria-label="Drive-Kennlinie"
            >
              <path
                className="fx-grid"
                d="M0 30H600M0 60H600M0 90H600M150 0V120M300 0V120M450 0V120"
              />
              <path
                d={Array.from(
                  { length: 301 },
                  (_, i) =>
                    `${i ? "L" : "M"}${i * 2},${60 - heatTransfer(i / 150 - 1, p.driveMode, p.drive, p.bias) * 48}`,
                ).join(" ")}
              />
            </svg>
            <div className="master-knobs">
              {knob("drive", "Drive", 0, 1)}
              {knob("bias", "Bias", -0.5, 0.5, (v) => v.toFixed(2))}
              {knob("tone", "Tone", 500, 20000, formatHz, true)}
              {knob("lowCut", "Low cut", 20, 1000, formatHz, true)}
              {knob("mix", "Dry / Wet", 0, 1)}
              {knob("output", "Output", -18, 6, db)}
            </div>
            <MasterScope title="Pegel" note="vor / nach Drive · dBFS">
              <LevelMeters taps={taps} difference={2} label="Pegel vor und nach Heat / Drive, links und rechts"
                rows={[
                  { label: "IN L", tap: (t) => t.input, channel: 0 },
                  { label: "IN R", tap: (t) => t.input, channel: 1 },
                  { label: "OUT L", tap: (t) => t.drive, channel: 0 },
                  { label: "OUT R", tap: (t) => t.drive, channel: 1 },
                ]} />
            </MasterScope>
        </section>
        <section className="module master-module master-eq">
            <div className="module-title">
              <h3><SlidersHorizontal size={12} aria-hidden="true" /> Equalizer</h3>
              <div className="module-actions">
                {toggle("eqEnabled", "Equalizer")}
                <MasterHelp panel="masterEq" />
              </div>
            </div>
            <div className="master-eq-controls">
              <div className="eq-band-switch">
                {([2, 3, 8] as const).map((n) => (
                  <button
                    key={n}
                    className={p.eqBands === n ? "active" : ""}
                    onClick={() => change({ eqBands: n })}
                  >
                    {n} BAND
                  </button>
                ))}
              </div>
              <button
                className="small-button"
                onClick={() => change({ [eqKey]: gains.map(() => 0) })}
              >
                RESET
              </button>
            </div>
            <svg
              className="eq-graph"
              viewBox="0 0 600 140"
              preserveAspectRatio="none"
              role="img"
              aria-label="EQ-Verlauf"
            >
              <path
                className="fx-grid"
                d="M0 35H600M0 70H600M0 105H600M150 0V140M300 0V140M450 0V140"
              />
              <path
                d={Array.from({ length: 241 }, (_, i) => {
                  const freq = 20 * 1000 ** (i / 240),
                    gain = EQ_FREQUENCIES[p.eqBands].reduce(
                      (sum, f, j) =>
                        sum +
                        gains[j] *
                          (p.eqBands < 8 && j === 0
                            ? 1 / (1 + (freq / f) ** 2)
                            : p.eqBands < 8 && j === p.eqBands - 1
                              ? 1 / (1 + (f / freq) ** 2)
                              : Math.exp(
                                  -(Math.log2(freq / f) ** 2) /
                                    (p.eqBands === 8 ? 0.7 : 1.5),
                                )),
                      0,
                    );
                  return `${i ? "L" : "M"}${i * 2.5},${70 - gain * 2.5}`;
                }).join(" ")}
              />
            </svg>
            <div className="eq-faders">
              {gains.map((gain, i) => (
                <label key={`${p.eqBands}-${i}`}>
                  <output title={db(gain)} aria-label={db(gain)}>{gain.toFixed(1)}</output>
                  <input
                    aria-label={`EQ ${formatHz(EQ_FREQUENCIES[p.eqBands][i])}`}
                    type="range"
                    min="-18"
                    max="18"
                    step=".5"
                    value={gain}
                    onDoubleClick={() =>
                      change({
                        [eqKey]: gains.map((v, j) => (i === j ? 0 : v)),
                      })
                    }
                    onChange={(e) =>
                      change({
                        [eqKey]: gains.map((v, j) =>
                          i === j ? +e.target.value : v,
                        ),
                      })
                    }
                  />
                  <span>{formatHz(EQ_FREQUENCIES[p.eqBands][i])}</span>
                  <small>
                    {p.eqBands < 8 && i === 0
                      ? "LOW SHELF"
                      : p.eqBands < 8 && i === p.eqBands - 1
                        ? "HIGH SHELF"
                        : "BELL"}
                  </small>
                </label>
              ))}
            </div>
            <MasterScope title="Spektrum" note={<><i className="spectrum-key pre" />vor · <i className="spectrum-key post" />nach EQ</>}>
              <Spectrum taps={taps} />
            </MasterScope>
        </section>
        <section className="module master-module master-space master-sends">
          <div className="module-title">
            <h3><Waves size={12} aria-hidden="true" /> Sends</h3>
            <div className="module-actions"><MasterHelp panel="masterSpace" /></div>
          </div>
          {/* One tab per send; both play whichever tab is shown. A tab's dot
            * lights while its send is on. */}
          <div className="space-tabs" role="tablist" aria-label="Sends der Summe">
            {([0, 1] as const).map((i) => (
              <button key={i} type="button" role="tab" id={`send-tab-${i}`} aria-controls="send-panel"
                aria-selected={sendTab === i} className={`space-tab ${sendTab === i ? "active" : ""} ${p.sends[i].enabled ? "on" : ""}`}
                title={`Send ${i + 1}: ${p.sends[i].enabled ? "ON" : "BYPASS"}`} onClick={() => setSendTab(i)}>
                <i aria-hidden="true" />Send {i + 1}
              </button>
            ))}
          </div>
          <SendPanel key={sendTab} index={sendTab} p={p} tempo={tempo} change={change} onPluginState={onPluginState} onOpenPlugin={onOpenPlugin}
            extra={sendTab === 1 ? knob("send1To2", "Send 1 → 2", 0, 1) : undefined} />
        </section>
        <section className="module master-module master-dynamics">
            <div className="module-title">
              <h3><AudioLines size={12} aria-hidden="true" /> Dynamics / Stereo</h3>
              <div className="module-actions">
                {toggle("compressorEnabled", "Dynamics / Stereo")}
                <MasterHelp panel="masterDynamics" />
              </div>
            </div>
            <div className="master-description-row">
              <p className="master-description">
                Kompression samt Sends, danach die Stereobreite.
              </p>
              <div className="master-sidechain" title="Sidechain: worauf der Kompressor hört (Off: die Summe)">
                <span aria-hidden="true">SC</span>
                <Select label="Sidechain-Quelle des Kompressors" value={p.sidechainSource}
                  onChange={(v) => change({ sidechainSource: Number(v) })}>
                  <option value={-1}>Off</option>
                  {tracks.map((track, i) => <option key={i} value={i} title={trackTitle(track)}>{`T${i + 1}`}</option>)}
                </Select>
              </div>
            </div>
            <MasterCompressorCurve p={p} taps={taps} />
            <div className="master-knobs master-knobs-four">
              {knob("threshold", "Threshold", -60, 0, db)}
              {knob("ratio", "Ratio", 1, 12, (v) => `${v.toFixed(1)}:1`)}
              {knob("attack", "Attack", 0.001, 0.1, formatTime, true)}
              {knob("release", "Release", 0.02, 1, formatTime, true)}
              {knob("makeup", "Makeup", -6, 12, db)}
              {knob("sidechainFilter", "SC filter", -1, 1, sidechainFilter)}
              {knob("compressorMix", "Mix", 0, 1)}
              {knob("width", "Stereo width", 0, 2)}
            </div>
            {/* Laid out like the Limiter: title and switch, the knob below. */}
            <section className="master-mono-bass"
              title="Mono-Bass legt alles unter der Trennfrequenz in die Mitte, auch den Bass aus Echo und Hall. Eigener Schalter, wirkt nach den Sends.">
              <div className="master-section-title">
                <h3>Mono-Bass</h3>
                {toggle("monoBassEnabled", "Mono-Bass")}
              </div>
              <div className="master-knobs">
                {knob("monoBassFrequency", "Crossover", 40, 300, formatHz, true)}
              </div>
            </section>
            <MasterScope title="Stereobild · Gain Reduction" note="Korrelation −1 … +1">
              <StereoDynamics taps={taps} />
            </MasterScope>
        </section>
        <section className="module master-module master-space master-output">
          <div className="module-title">
            <h3><Gauge size={12} aria-hidden="true" /> Output</h3>
            <div className="module-actions"><MasterHelp panel="masterOutput" /></div>
          </div>
            <section className={`master-resonator ${p.resonatorEnabled && resonator ? "" : "off"}`}>
              <div className="master-section-title">
                <h3>Resonator</h3>
                {resonator?.module.ui && (
                  <button type="button" className="small-button master-open" onClick={() => onOpenPlugin("resonator")}
                    title="Eigene Oberfläche des Resonators in einem Fenster öffnen">
                    <ExternalLink size={11} aria-hidden="true" /> Öffnen
                  </button>
                )}
                {toggle("resonatorEnabled", "Resonator")}
              </div>
              <p className={`master-description ${resonator ? "" : "master-missing"}`} role={resonator ? undefined : "status"}>
                {resonator
                  ? `${resonator.manifest.name} ${resonator.manifest.version} · nach Mono-Bass, vor dem Limiter.`
                  : `Erwartet das Plugin „${MASTER_RESONATOR_ID}“ aus dem Plugin-Ordner (Studio-Einstellungen). Bis dahin bleibt der Slot auf Bypass${p.resonator?.state ? "; gespeicherte Einstellungen bleiben erhalten" : ""}.`}
              </p>
              {resonatorControls && (
                <div className="master-knobs">
                  {resonatorControls.parameters.map((c) => (
                    <Knob
                      modulation={false}
                      key={c.key}
                      label={c.label}
                      value={resonatorValues[c.key] ?? c.default}
                      defaultValue={c.default}
                      min={c.min}
                      max={c.max}
                      log={c.log}
                      format={formatFx(c)}
                      onChange={(v) => onPluginState("resonator", resonatorControls.write(p.resonator?.state, c.key, v))}
                    />
                  ))}
                </div>
              )}
            </section>
            <section>
              <div className="master-section-title">
                <h3>Limiter</h3>
                {toggle("limiterEnabled", "Limiter")}
              </div>
              <p className="master-description">
                Der Master-FX-Bypass lässt den True-Peak-Limiter aktiv.
              </p>
              <div className="master-knobs">
                {knob("limiterGain", "Gain", 0, 12, db)}
                {knob("limiterCeiling", "Ceiling", -12, 0, (v) => `${v.toFixed(1)} dBTP`)}
                {knob("limiterRelease", "Release", 0.01, 1, formatTime, true)}
              </div>
            </section>
            <MasterScope title="Ausgang · Limiter" note="nach dem Limiter · dBFS">
              <LevelMeters taps={taps} label="Ausgangspegel links und rechts nach dem Limiter und dessen Gain Reduction"
                rows={[
                  { label: "OUT L", tap: (t) => t.output, channel: 0 },
                  { label: "OUT R", tap: (t) => t.output, channel: 1 },
                ]}
                reduction={{ label: "LIM", node: (t) => t.limiter, range: 12 }} />
            </MasterScope>
        </section>
      </div>
      <footer className="master-chain">
        DRIVE → EQ → + SEND 1 / 2 → COMPRESSOR → STEREO → MONO BASS → RESONATOR → MASTER → LIMITER
      </footer>
    </section>
  );
}
