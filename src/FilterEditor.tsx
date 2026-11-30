import { MULTIMODE_FILTERS, PARAMS } from "./model";
import { useState } from "react";
import type { ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Disclosure, EnvelopeGraph, Select, formatHz, formatTime, percent } from "./components";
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
};
const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(0)}`;
const db = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
const octaves = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)} oct`;

export default function FilterEditor({ patch, locks, sampleRate, onPatch, onParam, onCheckpoint, onLearn, knob }: Props) {
  const p = { ...patch, ...locks };
  const comb = p.filterType === "comb", multimode = p.filterType === "multimode";
  const peak = multimode && p.multimodeType === "peak";
  const [previewNote, setPreviewNote] = useState(60), [previewVelocity, setPreviewVelocity] = useState(1);
  const discrete = (key: Param, label: string, options: readonly string[]) => (
    <Select label={label} parameterId={key} value={p[key] ?? PARAMS[key][2]}
      onChange={(v) => { onCheckpoint(); onParam(key, +v); }} onLearn={() => onLearn(key)}>
      {options.map((text, i) => <option key={i} value={i}>{text}</option>)}
    </Select>
  );
  return <section className="module filter-module" data-filter={p.filterType}>
    <div className="module-title"><h3><SlidersHorizontal size={14} /> Filter</h3><span className="module-index">03</span></div>
    <div className="filter-select-grid">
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
    <FilterResponse patch={p} sampleRate={sampleRate} note={previewNote} velocity={previewVelocity} />
    <div className="knob-grid filter-knob-grid">
      {knob("cutoff", comb ? "Frequency" : "Cutoff", formatHz)}
      {comb ? knob("combFeedback", p.combMode >= .5 ? "Feedforward" : "Feedback")
        : peak ? knob("filterPeakGain", "Peak gain", db) : knob("resonance", "Resonance", (v) => percent(v / 20))}
      {knob("filterAmount", "Env depth", octaves)}
    </div>
    <Disclosure title="Advanced · Filter">
      <Disclosure title="Main Character">
        <div className="filter-select-grid">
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
      <Disclosure title={<>Base-Width <span>{p.baseWidthEnabled >= .5 ? "ON" : "BYPASS"}</span></>}>
        {discrete("baseWidthEnabled", "Base-Width", ["Bypass", "On"])}
        <div className="knob-grid filter-knob-grid">
          {knob("baseWidthBase", "Base", (v) => v <= 10 ? "Open" : formatHz(v), true)}
          {knob("baseWidthWidth", "Width", (v) => v >= 12 ? "Open" : `${v.toFixed(2)} oct`)}
        </div>
        <p className="filter-hint">Base = untere Grenze · obere Grenze = Base × 2^Width. Beide auf Open: klangneutral.</p>
      </Disclosure>
      <Disclosure title="Filter Envelope">
        <EnvelopeGraph kind="filter" env={{ attack: p.filterAttack, decay: p.filterDecay, sustain: p.filterSustain, release: p.filterRelease }}
          curves={{ attack: p.filterAttackCurve, decay: p.filterDecayCurve, release: p.filterReleaseCurve }} />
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
        <p className="filter-hint">Negative Kurvenwerte beginnen schneller, positive langsamer. Velocity 0 setzt eine konstante Tiefe. Die Grafik zeigt die normierte Steuerhüllkurve.</p>
      </Disclosure>
      <Disclosure title="Response Preview">
        <div className="filter-preview-controls" title="Statische Vorschau mit Keytracking und Velocity">
          <Select label="Vorschau-Note" value={previewNote} onChange={(v) => setPreviewNote(+v)}>{[36, 48, 60, 72, 84].map((note) => <option key={note} value={note}>C{note / 12 - 1}</option>)}</Select>
          <Select label="Vorschau-Velocity" value={previewVelocity} onChange={(v) => setPreviewVelocity(+v)}>{[32, 64, 96, 127].map((vel) => <option key={vel} value={vel / 127}>Vel {vel}</option>)}</Select>
        </div>
      </Disclosure>
    </Disclosure>
  </section>;
}
