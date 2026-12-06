import type { CSSProperties } from "react";
import {
  Flame,
  Power,
  SlidersHorizontal,
  Waves,
  AudioLines,
  Gauge,
} from "lucide-react";
import { Knob, Select, PanelHeader, formatHz, formatTime, percent } from "./components";
import { MasterHelp } from "./HelpDialog";
import { HEAT_MODES, makeMasterFx, trackTitle } from "./model";
import type { MasterFx, Track } from "./model";
import { EQ_FREQUENCIES, heatTransfer } from "./master-audio";
import type { SynthEngine } from "./audio";
import { LevelMeters, MasterScope, Spectrum, StereoDynamics, useMasterTaps } from "./MasterScopes";

/** Seconds the echo and hall graphics show: the longest echo time and the
 * longest hall decay fit. */
const ECHO_SPAN = 2, HALL_SPAN = 5;
/** The ping-pong echo's repeats within ECHO_SPAN: the n-th sounds n delay
 * times after the input with feedback^(n-1), alternately left and right. */
function echoTaps(time: number, feedback: number) {
  const taps: { x: number; level: number; left: boolean }[] = [];
  for (let n = 1; n * time <= ECHO_SPAN && feedback ** (n - 1) >= 0.02; n++)
    taps.push({ x: (n * time / ECHO_SPAN) * 600, level: feedback ** (n - 1), left: n % 2 === 1 });
  return taps;
}
/** The hall's impulse response as the convolution reverb builds it (see
 * impulse() in effects.ts): a 29 ms fade-in, then exp(-4 t / decay) until the
 * decay time. Fixed pseudo-random heights give it the texture of noise. */
function hallResponse(decay: number) {
  const envelope = (t: number) => Math.min(1, t * 35) * Math.exp((-4 * t) / decay);
  const x = (t: number) => (t / HALL_SPAN) * 600, steps = Math.max(2, Math.round(x(decay) / 3));
  let noise = "", top = "", bottom = "";
  for (let i = 0; i <= steps; i++) {
    const t = (decay * i) / steps, e = envelope(t) * 50, grain = 0.35 + 0.65 * ((Math.sin((i + 1) * 12.9898) * 43758.5453) % 1 + 1) % 1;
    noise += `M${x(t).toFixed(1)} ${(60 - e * grain).toFixed(1)}V${(60 + e * grain).toFixed(1)}`;
    top += `${i ? "L" : "M"}${x(t).toFixed(1)} ${(60 - e).toFixed(1)}`;
    bottom += `${i ? "L" : "M"}${x(t).toFixed(1)} ${(60 + e).toFixed(1)}`;
  }
  return { noise, outline: `${top}V60${bottom}V60` };
}
export default function MasterFX({
  value: p,
  onChange,
  engine,
  tracks,
}: {
  value: MasterFx;
  onChange: (value: MasterFx) => void;
  /** The tracks a sidechain can listen to. */
  tracks: readonly Pick<Track, "label" | "name">[];
  /** Present while audio runs; the live displays read the master chain. */
  engine?: SynthEngine;
}) {
  const taps = useMasterTaps(engine);
  const change = (v: Partial<MasterFx>) => onChange({ ...p, ...v });
  const toggle = (
    key:
      | "driveEnabled"
      | "eqEnabled"
      | "compressorEnabled"
      | "delayEnabled"
      | "reverbEnabled"
      | "monoBassEnabled"
      | "limiterEnabled",
    label: string,
  ) => (
    <button
      type="button"
      className={`master-toggle ${p[key] ? "on" : ""}`}
      aria-label={label}
      aria-pressed={p[key]}
      title={`${label}: ${p[key] ? "ON" : "BYPASS"}`}
      onClick={() => change({ [key]: !p[key] })}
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
            <MasterScope title="Stereobild · Gain Reduction" note="Korrelation −1 … +1">
              <StereoDynamics taps={taps} />
            </MasterScope>
        </section>
        <section className="module master-module master-space">
          <div className="module-title">
            <h3><Waves size={12} aria-hidden="true" /> Space</h3>
            <div className="module-actions"><MasterHelp panel="masterSpace" /></div>
          </div>
            <section>
              <div className="master-section-title">
                <h3>Ping-pong echo</h3>
                {toggle("delayEnabled", "Ping-pong echo")}
              </div>
              <svg
                className={`space-echo-art ${p.delayEnabled ? "" : "off"}`}
                viewBox="0 0 600 120"
                preserveAspectRatio="none"
                role="img"
                aria-label={`Ping-pong-Echo über ${ECHO_SPAN} s: Wiederholungen alle ${formatTime(p.delayTime)}, Feedback ${percent(p.feedback)}, oben links, unten rechts`}
              >
                <path className="fx-grid" d="M0 60H600M150 0V120M300 0V120M450 0V120" />
                <path className="space-dry" d="M2 10V110" />
                {echoTaps(p.delayTime, p.feedback).map(({ x, level, left }, i) => (
                  <path key={i} className="space-tap" d={`M${x.toFixed(1)} 60V${(left ? 60 - level * 50 : 60 + level * 50).toFixed(1)}`} />
                ))}
              </svg>
              <div className="master-knobs">
                {knob("delayTime", "Time", 0.04, 1.5, formatTime, true)}
                {knob("feedback", "Feedback", 0, 0.85)}
                {knob("delay", "Mix", 0, 1)}
              </div>
            </section>
            <section>
              <div className="master-section-title">
                <h3>Wide hall</h3>
                {toggle("reverbEnabled", "Wide hall")}
              </div>
              <svg
                className={`space-hall-art ${p.reverbEnabled ? "" : "off"}`}
                viewBox="0 0 600 120"
                preserveAspectRatio="none"
                role="img"
                aria-label={`Hall-Ausklang über ${HALL_SPAN} s: Decay ${formatTime(p.reverbSize)}`}
              >
                <path className="fx-grid" d="M0 60H600M120 0V120M240 0V120M360 0V120M480 0V120" />
                {(() => {
                  const hall = hallResponse(p.reverbSize);
                  return <>
                    <path className="space-noise" d={hall.noise} />
                    <path d={hall.outline} />
                  </>;
                })()}
              </svg>
              <div className="master-knobs" style={{ "--knobs": 2 } as CSSProperties}>
                {knob("reverbSize", "Decay", 0.2, 5, formatTime, true)}
                {knob("reverb", "Mix", 0, 1)}
              </div>
            </section>
        </section>
        <section className="module master-module master-space master-output">
          <div className="module-title">
            <h3><Gauge size={12} aria-hidden="true" /> Output</h3>
            <div className="module-actions"><MasterHelp panel="masterOutput" /></div>
          </div>
            <section>
              <div className="master-section-title">
                <h3>Mono-Bass</h3>
                {toggle("monoBassEnabled", "Mono-Bass")}
              </div>
              <p className="master-description">
                Legt alles unter der Trennfrequenz in die Mitte, auch den Bass
                aus Echo und Hall.
              </p>
              <div className="master-knobs" style={{ "--knobs": 1 } as CSSProperties}>
                {knob("monoBassFrequency", "Crossover", 40, 300, formatHz, true)}
              </div>
            </section>
            <section>
              <div className="master-section-title">
                <h3>Limiter</h3>
                {toggle("limiterEnabled", "Limiter")}
              </div>
              <p className="master-description">
                True-Peak-Limiter mit eigenem Schalter, unabhängig von BYPASS ALL.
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
        DRIVE → EQ → COMPRESSOR → STEREO → DELAY → REVERB → MONO BASS → MASTER → LIMITER
      </footer>
    </section>
  );
}
