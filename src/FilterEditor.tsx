import { MULTIMODE_FILTERS, PARAMS } from "./model";
import { PanelHelp } from "./HelpDialog";
import type { ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Disclosure, EnvelopeGraph, Select, formatHz, formatTime, percent } from "./components";
import { useParameterLocked } from "./modulation-ui";
import type { FilterType, MultimodeFilter, Param, Patch } from "./model";
import { FILTER_CHARACTERS } from "./filter-config";
import FilterResponse from "./FilterResponse";

type Props = {
  patch: Patch;
  locks: Partial<Record<Param, number>>;
  sampleRate: number;
  onPatch: (patch: Partial<Patch>) => void;
  onParam: (key: Param, value: number) => void;
  onCheckpoint: () => void;
  onLearn: (key: Param) => void;
  knob: (key: Param, label: string, format?: (v: number) => string, log?: boolean, step?: number) => ReactNode;
  /** The panel's random button. */
  random: ReactNode;
};
const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(0)}`;
const db = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
const octaves = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)} oct`;

export default function FilterEditor({ patch, locks, sampleRate, onPatch, onParam, onCheckpoint, onLearn, knob, random }: Props) {
  const p = { ...patch, ...locks };
  const comb = p.filterType === "comb", multimode = p.filterType === "multimode";
  const peak = multimode && p.multimodeType === "peak";
  const baseWidthLocked = useParameterLocked("baseWidthEnabled");
  const discrete = (key: Param, label: string, options: readonly string[], hasLockLabel = false) => (
    <Select label={label} parameterId={key} hasLockLabel={hasLockLabel} value={p[key] ?? PARAMS[key][2]}
      onChange={(v) => { onCheckpoint(); onParam(key, +v); }} onLearn={() => onLearn(key)}>
      {options.map((text, i) => <option key={i} value={i}>{text}</option>)}
    </Select>
  );
  return <section className="module filter-module" data-filter={p.filterType}>
    <div className="module-title"><h3><SlidersHorizontal size={14} /> Filter</h3><div className="module-actions">{random}<PanelHelp panel="filter" patch={p} /></div></div>
    <div className="synth-select-grid">
      <Select label="Main Filter-Typ" value={p.filterType} onChange={(v) => { onCheckpoint(); onPatch({ filterType: v as FilterType }); }}>
        <option value="lowpass">LP 12 dB</option>
        <option value="highpass">HP 12 dB</option>
        <option value="bandpass">Bandpass</option>
        <option value="notch">Notch</option>
        <option value="multimode">Multimode</option>
        <option value="comb" disabled={typeof AudioWorkletNode === "undefined"}>Comb</option>
      </Select>
      {multimode && <Select label="Multimode-Filter" value={p.multimodeType} onChange={(v) => {
        onCheckpoint();
        onPatch({ multimodeType: v as MultimodeFilter, filterVersion: 2 });
      }}>{MULTIMODE_FILTERS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</Select>}
    </div>
    <FilterResponse patch={p} sampleRate={sampleRate} />
    <div className="knob-grid filter-knob-grid">
      {knob("cutoff", comb ? "Frequency" : "Cutoff", formatHz)}
      {comb ? knob("combFeedback", p.combMode >= .5 ? "Feedforward" : "Feedback")
        : peak ? knob("filterPeakGain", "Peak gain", db) : knob("resonance", "Resonance", (v) => percent(v / 20))}
      {knob("filterAmount", "Env depth", octaves)}
    </div>
    <Disclosure title="Filter Envelope">
      <EnvelopeGraph kind="filter" env={{ attack: p.filterAttack, decay: p.filterDecay, sustain: p.filterSustain, release: p.filterRelease }}
        curves={{ attack: p.filterAttackCurve, decay: p.filterDecayCurve, release: p.filterReleaseCurve }}
        parameterIds={{ attack: ["filterAttack", "filterAttackCurve"], decay: ["filterDecay", "filterDecayCurve"],
          sustain: "filterSustain", release: ["filterRelease", "filterReleaseCurve"] }} />
      <div className="knob-grid filter-knob-grid filter-adsr-grid">
        {(["filterAttack", "filterDecay", "filterSustain", "filterRelease"] as const).map((key, i) =>
          knob(key, ["Attack", "Decay", "Sustain", "Release"][i], i === 2 ? percent : formatTime, i !== 2))}
      </div>
      <div className="knob-grid filter-knob-grid">
        {knob("filterAttackCurve", "Attack curve", signed)}
        {knob("filterDecayCurve", "Decay curve", signed)}
        {knob("filterReleaseCurve", "Release curve", signed)}
        {knob("filterVelocity", "Velocity → depth")}
      </div>
      <p className="filter-hint">Env depth wirkt bei jedem Anschlag. Bei 0 bleibt der Cutoff von der Filterhüllkurve unbeeinflusst. Negative Kurvenwerte beginnen schneller, positive langsamer. Velocity 0 setzt eine konstante Tiefe.</p>
    </Disclosure>
    <Disclosure title="Main Character">
      <div className="synth-select-grid">
        {comb ? discrete("combMode", "Comb-Betriebsart", ["Feedback", "Feedforward"]) : discrete("filterCharacter", "Filter-Charakteristik", FILTER_CHARACTERS)}
        {comb && <Select label="Comb-Polarität" value={p.combPolarity} onChange={(v) => {
          onCheckpoint();
          onPatch({ combPolarity: v as Patch["combPolarity"] });
        }}><option value="positive">Positive +</option><option value="negative">Negative −</option></Select>}
        {!comb && [2, 4].includes(p.filterCharacter) && !(multimode && ["peak", "notch"].includes(p.multimodeType))
          && discrete("filterOversampling", "Ladder-/Acid-Oversampling", ["1× · Standard", "2× · High quality"])}
        {comb && discrete("combInterpolation", "Comb-Interpolation", ["Legacy · Linear", "HD · Lagrange"])}
        {discrete("drivePosition", "Drive-Position", ["Drive · Pre", "Drive · Post"])}
      </div>
      <div className="knob-grid filter-knob-grid">
        {comb ? <>
          {knob("combDamping", "Damping", formatHz)}
          {knob("combMix", "Comb mix")}
          {knob("combGain", "Wet gain", db)}
          {knob("combKeytrack", "Keytrack")}
          {knob("combFine", "Fine tune", (v) => `${signed(v)} ct`)}
          {knob("combSpread", "Stereo spread", (v) => `${v.toFixed(1)} ct`)}
          {p.combMode < .5 && <>
            {knob("combHighpass", "Feedback HP", (v) => v < 1 ? "Off" : formatHz(v), true)}
            {knob("combSaturation", "Feedback sat.")}
          </>}
        </> : <>
          {peak && p.filterCharacter > 0 && knob("resonance", "Resonance", (v) => percent(v / 20))}
          {multimode && p.multimodeType === "morph"
            && knob("filterMorph", "Morph", (v) => v < .5 ? `LP → BP ${Math.round(v * 200)}%` : `BP → HP ${Math.round((v - .5) * 200)}%`)}
          {knob("filterKeytrack", "Keytrack")}
          {knob("filterCompensation", "Res. comp.")}
        </>}
        {knob("filterMix", "Filter mix")}
        {knob("drive", "Drive")}
      </div>
      <p className="filter-hint">Keytrack: 100 % = eine Oktave je 12 Halbtöne, Referenz C4.
        {comb ? " Wet gain verstärkt den gesamten Comb-Wet-Pfad." : " Classic erhält die bisherige Abstimmung. 2× reduziert Ladder-/Acid-Aliasing mit zusätzlicher CPU-Last und 31 Samples Latenz."}</p>
    </Disclosure>
    <Disclosure title={<><span className={`lock-label${baseWidthLocked ? " locked" : ""}`}>Base-Width</span>{" "}<span>{p.baseWidthEnabled >= .5 ? "ON" : "BYPASS"}</span></>}>
      {discrete("baseWidthEnabled", "Base-Width", ["Bypass", "On"], true)}
      <div className="knob-grid filter-knob-grid">
        {knob("baseWidthBase", "Base", (v) => v <= 10 ? "Open" : formatHz(v), true)}
        {knob("baseWidthWidth", "Width", (v) => v >= 12 ? "Open" : `${v.toFixed(2)} oct`)}
      </div>
      <p className="filter-hint">Base = untere Grenze · obere Grenze = Base × 2^Width. Beide auf Open: klangneutral.</p>
    </Disclosure>
  </section>;
}
