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
import { Knob, Select, PanelHeader, formatHz, formatTime, percent } from "./components";
import { MasterHelp } from "./HelpDialog";
import { FX_OPTIONS, HEAT_MODES, makeMasterFx, spacePatch, trackTitle } from "./model";
import type { MasterFx, Track } from "./model";
import { EQ_FREQUENCIES, heatTransfer } from "./master-audio";
import type { SpaceSlot } from "./master-audio";
import { fxValues } from "./fx-spec";
import type { FxControl } from "./fx-spec";
import { fxControlFormat, visibleFxControls } from "./fx-format";
import { EffectVisual } from "./FxRack";
import { delayDivisionSupported, FX_DELAY_LIMIT_SECONDS } from "./fx-timing";
import type { SynthEngine } from "./audio";
import { LevelMeters, MasterScope, Spectrum, StereoDynamics, useMasterTaps } from "./MasterScopes";
import { MASTER_RESONATOR_ID } from "./plugin-api";
import { usePluginHost } from "./plugin-host";
import { formatFx } from "./fx-format";

const SPACE_TITLES: Record<SpaceSlot, string> = { delayMode: "Delay", reverbMode: "Reverb" };
const SPACE_SWITCHES = { delayMode: "delayEnabled", reverbMode: "reverbEnabled" } as const;
/** The controls of a send effect of the mix: those of a track's delay or
 * reverb slot (FX_CONTROLS) for its variant, with Mix as the return level.
 * Params (time, feedback, decay …) are fields of MasterFx with the patch's
 * names, the other controls are in `spaceSettings`. */
function SpaceControls({ p, slot, tempo, change }: {
  p: MasterFx;
  slot: SpaceSlot;
  tempo: number;
  change: (v: Partial<MasterFx>) => void;
}) {
  const mode = p[slot], values = fxValues(spacePatch(p), mode);
  const controls = visibleFxControls(mode, values);
  const defaults = makeMasterFx();
  const set = (c: FxControl, v: number) => change(c.param
    ? { [c.param]: v } as Partial<MasterFx>
    : { spaceSettings: { ...p.spaceSettings, [mode]: { ...p.spaceSettings[mode], [c.key]: v } } });
  const label = (c: FxControl) => c.key === "mix" ? "Return" : c.label;
  const choices = controls.filter((c) => c.options || c.button), knobs = controls.filter((c) => !c.options && !c.button);
  return <>
    <EffectVisual mode={mode} values={{ ...values, __tempo: tempo }} />
    {choices.length > 0 && <div className="fx-options">{choices.map((c) => c.button ? (
      <div className="fx-choice fx-toggle" key={c.key}>
        <span>{c.label}</span>
        <button type="button" className={`small-button ${values[c.key] >= 0.5 ? "on" : ""}`} aria-pressed={values[c.key] >= 0.5}
          aria-label={`${SPACE_TITLES[slot]} ${c.label}`} onClick={() => set(c, values[c.key] >= 0.5 ? 0 : 1)}>
          <Power size={11} aria-hidden="true" /> {values[c.key] >= 0.5 ? "ON" : "OFF"}
        </button>
      </div>
    ) : (
      <label className="fx-choice" key={c.key}>
        <span>{c.label}</span>
        <Select label={`${SPACE_TITLES[slot]} ${c.label}`} value={values[c.key]} onChange={(v) => set(c, +v)}>
          {c.options!.map((o) => {
            const unsupported = slot === "delayMode" && ["division", "rightDivision"].includes(c.key)
              && !delayDivisionSupported(mode, values, tempo, c.key, o.value);
            return <option key={o.value} value={o.value} disabled={unsupported}>
              {o.label}{unsupported ? ` · Limit ${FX_DELAY_LIMIT_SECONDS}s` : ""}
            </option>;
          })}
        </Select>
      </label>
    ))}</div>}
    <div className="master-knobs master-knobs-four">
      {knobs.map((c) => (
        <Knob
          modulation={false}
          key={c.key}
          label={label(c)}
          value={values[c.key]}
          min={c.min}
          max={c.max}
          log={c.log}
          step={c.step}
          defaultValue={c.param ? defaults[c.param as keyof MasterFx] as number : c.default}
          format={fxControlFormat(mode, c)}
          onChange={(v) => set(c, v)}
        />
      ))}
    </div>
  </>;
}
export default function MasterFX({
  value: p,
  onChange,
  engine,
  tracks,
  tempo,
  onResonatorState,
  onOpenResonator,
}: {
  value: MasterFx;
  onChange: (value: MasterFx) => void;
  /** Stores the resonator plugin's state (its slot knobs write it). */
  onResonatorState: (state: unknown) => void;
  /** Opens the resonator plugin's own window. */
  onOpenResonator: () => void;
  /** The project tempo, for the synced delay times. */
  tempo: number;
  /** The tracks a sidechain can listen to. */
  tracks: readonly Pick<Track, "label" | "name">[];
  /** Present while audio runs; the live displays read the master chain. */
  engine?: SynthEngine;
}) {
  const taps = useMasterTaps(engine);
  // The resonator slot plays the plugin da-resonator from the plugin folder.
  const resonator = usePluginHost().plugins[MASTER_RESONATOR_ID];
  const resonatorControls = resonator?.module.stateControls;
  const resonatorValues = resonatorControls?.read(p.resonator?.state) ?? {};
  const [spaceTab, setSpaceTab] = useState<SpaceSlot>("delayMode");
  const change = (v: Partial<MasterFx>) => onChange({ ...p, ...v });
  const toggle = (
    key:
      | "driveEnabled"
      | "eqEnabled"
      | "compressorEnabled"
      | "delayEnabled"
      | "reverbEnabled"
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
          className={`master-toggle ${p.enabled ? "on" : ""}`}
          aria-pressed={p.enabled}
          onClick={() => change({ enabled: !p.enabled })}
        >
          <Power size={15} />
          {p.enabled ? "MASTER FX ON" : "BYPASS ALL"}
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
                Kompression vor dem Limiter, danach die Stereobreite.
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
            <div className="compressor-art">
              <svg
                viewBox="0 0 400 130"
                role="img"
                aria-label="Kompressor-Kennlinie"
              >
                <path
                  className="fx-grid"
                  d="M0 100H400M0 60H400M100 0V130M200 0V130M300 0V130"
                />
                <path
                  d={Array.from({ length: 121 }, (_, i) => {
                    const dbIn = i / 2 - 60,
                      dbOut =
                        dbIn < p.threshold
                          ? dbIn
                          : p.threshold + (dbIn - p.threshold) / p.ratio;
                    return `${i ? "L" : "M"}${(i / 120) * 400},${120 - (dbOut + 60) * 1.8}`;
                  }).join(" ")}
                />
              </svg>
            </div>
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
            {/* One row, so the stereo display keeps its room. */}
            <section className="master-mono-bass"
              title="Mono-Bass legt alles unter der Trennfrequenz in die Mitte, auch den Bass aus Echo und Hall. Eigener Schalter, wirkt nach den Sends.">
              <div className="master-mono-bass-title">
                <h3>Mono-Bass</h3>
                {toggle("monoBassEnabled", "Mono-Bass")}
              </div>
              {knob("monoBassFrequency", "Crossover", 40, 300, formatHz, true)}
            </section>
            <MasterScope title="Stereobild · Gain Reduction" note="Korrelation −1 … +1">
              <StereoDynamics taps={taps} />
            </MasterScope>
        </section>
        <section className="module master-module master-space master-sends">
          <div className="module-title">
            <h3><Waves size={12} aria-hidden="true" /> Space</h3>
            <div className="module-actions"><MasterHelp panel="masterSpace" /></div>
          </div>
            <div className="space-tabs" role="tablist" aria-label="Send-Effekte der Summe">
              {(["delayMode", "reverbMode"] as const).map((slot) => (
                <button key={slot} type="button" role="tab" id={`space-tab-${slot}`} aria-controls="space-panel"
                  aria-selected={spaceTab === slot} className={`space-tab ${spaceTab === slot ? "active" : ""} ${p[SPACE_SWITCHES[slot]] ? "on" : ""}`}
                  title={`${SPACE_TITLES[slot]}: ${p[SPACE_SWITCHES[slot]] ? "ON" : "BYPASS"}`} onClick={() => setSpaceTab(slot)}>
                  <i aria-hidden="true" />{SPACE_TITLES[slot]}
                </button>
              ))}
            </div>
            <section className={`space-send ${p[SPACE_SWITCHES[spaceTab]] ? "" : "off"}`} id="space-panel" role="tabpanel" aria-labelledby={`space-tab-${spaceTab}`}>
              <div className="master-section-title">
                <Select label={`${SPACE_TITLES[spaceTab]}-Variante`} value={p[spaceTab]}
                  onChange={(v) => change({ [spaceTab]: v } as Partial<MasterFx>)}>
                  {FX_OPTIONS[spaceTab].map((o) => <option key={o.id} value={o.id} title={o.description}>{o.label}</option>)}
                </Select>
                {toggle(SPACE_SWITCHES[spaceTab], SPACE_TITLES[spaceTab])}
              </div>
              <SpaceControls p={p} slot={spaceTab} tempo={tempo} change={change} />
            </section>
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
                  <button type="button" className="small-button master-open" onClick={onOpenResonator}
                    title="Eigene Oberfläche des Resonators in einem Fenster öffnen">
                    <ExternalLink size={11} aria-hidden="true" /> Öffnen
                  </button>
                )}
                {toggle("resonatorEnabled", "Resonator")}
              </div>
              <p className={`master-description ${resonator ? "" : "master-missing"}`} role={resonator ? undefined : "status"}>
                {resonator
                  ? `${resonator.manifest.name} ${resonator.manifest.version} · nach den Sends und Mono-Bass, vor dem Limiter.`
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
                      onChange={(v) => onResonatorState(resonatorControls.write(p.resonator?.state, c.key, v))}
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
                True-Peak-Limiter; BYPASS ALL lässt ihn aktiv.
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
        DRIVE → EQ → COMPRESSOR → STEREO → + DELAY / REVERB (SENDS) → MONO BASS → RESONATOR → MASTER → LIMITER
      </footer>
    </section>
  );
}
