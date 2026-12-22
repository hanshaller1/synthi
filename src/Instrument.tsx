import { useMemo } from "react";
import type { ComponentProps, ReactNode } from "react";
import { PanelHelp } from "./HelpDialog";
import ModulationEditor from "./ModulationEditor";
import { MOD_SOURCES } from "./modulation-spec";
import { getParameter, withLocks } from "./parameters";
import { sampleSliceSelection } from "./engine-config";
import SourceEditor from "./SourceEditor";
import { ELEKTRON_CONTROLS, isElektronParameter } from "./elektron-config";
import type { SampleMenuProps, WavetableMenu } from "./sample-actions";
import type { SampleEngine } from "./project-samples";
import type { CustomSample } from "./sample-recorder";
import type { VoiceBankWriter } from "./voice-model";
import FxRack from "./FxRack";
import ChannelStrip from "./ChannelStrip";
import type { ChannelStrip as StripAudio } from "./strip-audio";
import { STRIP_MODULES } from "./strip-spec";
import FilterEditor from "./FilterEditor";
import { controlEntry } from "./machine-ui";
import {
  ChevronLeft,
  ChevronRight,
  Dices,
  FolderOpen,
  Radio,
  Save,
  SlidersHorizontal,
  Waves,
} from "lucide-react";
import {
  Disclosure,
  EnvelopeGraph,
  IconButton,
  Knob,
  Select,
  PanelHeader,
  RandomButton,
  ResetButton,
  formatTime,
  percent,
} from "./components";
import { PARAMS } from "./model";
import { modulationTargetCategories, targetName } from "./machine-modulation-targets";
import { RANDOM_PANEL_LABELS, panelHasControls } from "./panel-random";
import type { RandomPanel } from "./panel-random";
import type {
  FxSlot,
  MidiTarget,
  ModSource,
  Param,
  Patch,
} from "./model";

type Props = SampleMenuProps & {
  wavetables: WavetableMenu;
  patch: Patch;
  strip?: StripAudio;
  color: string;
  tempo: number;
  sampleRate: number;
  tab: string;
  setTab: (tab: string) => void;
  onPatch: (patch: Partial<Patch>) => void;
  onCheckpoint: () => void;
  /** Opens the own interface of a Track FX slot's plugin (PLG-02). */
  onOpenPlugin?: (slot: FxSlot) => void;
  onParam: (key: Param, value: number) => void;
  onParams: (values: Partial<Record<Param, number>>) => void;
  locks: Partial<Record<Param, number>>;
  onLearn: (key: MidiTarget) => void;
  onLibrary: () => void;
  onSave: () => void;
  onRandom: () => void;
  /** New random values for every control of the panels. */
  onRandomPanel: (panels: RandomPanel[]) => void;
  /** Every control of the panel back to its default value. */
  onResetPanel: (panel: RandomPanel) => void;
  onPreset: (offset: number) => void;
  onSamples: (engine: SampleEngine, slot?: 1 | 2) => void;
  /** Saved recordings, offered in the sampler's sample list under Custom. */
  customSamples: CustomSample[];
  onCustomSample: (id: string) => void;
  /** Opens the track's sample in the sample editor. */
  onEditSample: () => void;
  /** DA_VOICE: plays seconds start–end of a take (undefined: stops). */
  onVoicePreview: (audio?: string, start?: number, end?: number) => void;
  /** DA_VOICE: binds the track and bank a render or import starts from. */
  bindVoiceBank: () => VoiceBankWriter;
  /** Content of the track relations tab and the number of its relations. */
  relations: ReactNode;
  relationCount: number;
};
const signedCurve = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(0)}`;
/** Amp hold: the lowest setting is off. */
const holdFormat = (v: number) => v <= .0011 ? "Off" : formatTime(v);
const sourceNames=Object.fromEntries(Object.entries(MOD_SOURCES).map(([id,m])=>[id,m.label])) as Record<ModSource,string>;
const knobUnits: Partial<Record<Param, ComponentProps<typeof Knob>["units"]>> = {
  resonance: { unit: "%", factor: 5 },
  pan: { unit: "%", factor: 100 },
  filterAmount: { unit: "oct" },
  baseWidthWidth: { unit: "oct" },
  baseWidthBase: { unit: "Hz" },
  combHighpass: { unit: "Hz" },
  bodyFrequency: { unit: "Hz" },
  ringSidebandCutoff: { unit: "Hz" },
  grainMotionRate: { unit: "Hz" },
  ringOffset: { unit: "Hz" },
  filterPeakGain: { unit: "dB" },
  combGain: { unit: "dB" },
  combFine: { unit: "ct" },
  combSpread: { unit: "ct" },
  detune: { unit: "ct" },
  unisonDetune: { unit: "ct" },
  tune: { unit: "st" },
  osc2Tune: { unit: "st" },
  grainPitch: { unit: "st" },
  kickTune: { unit: "st" },
  kickSweepDepth: { unit: "st" },
  kickModernSweepDepth: { unit: "st" },
  kickHardSweepDepth: { unit: "st" },
  kickTransientPitch: { unit: "st" },
  kickFmTune: { unit: "st" },
  kickFmSweepDepth: { unit: "st" },
  kickOscPhase: { unit: "°", factor: 360 },
  kickFmPhase: { unit: "°", factor: 360 },
  kickPhaseStart: { unit: "°", factor: 360 },
  kickModRatio: { unit: "×" },
  snareTune: { unit: "st" },
  snareFmTune: { unit: "st" },
  snareDetune: { unit: "st" },
  snareSweepDepth: { unit: "st" },
  snareModeFrequency: { unit: "st" },
  snareBodySweep: { unit: "st" },
  snareOscInterval: { unit: "st" },
  snareNoiseHighpass: { unit: "Hz" },
  snareNoiseLowpass: { unit: "Hz" },
  snareFmNoiseHighpass: { unit: "Hz" },
  snareNoiseFilter: { unit: "Hz" },
  snareRimTune1: { unit: "st" },
  snareRimTune2: { unit: "st" },
  snareRimPhaseStart: { unit: "°", factor: 360 },
  snareRimPhaseOffset: { unit: "°", factor: 360 },
  snareClapBodyPitch: { unit: "st" },
  hatTune: { unit: "st" },
  hatShimmer: { unit: "st" },
  hatRadio: { unit: "st" },
  hatDetune: { unit: "st" },
  hatPartialDetune: { unit: "st" },
  hatTypeFineTune: { unit: "st" },
  hatModulatorRatio: { unit: "×" },
  sampleFine: { unit: "ct" },
  sampleSlice: { unit: "", offset: 1 },
  sampleStretch: { unit: "×" },
  fmRatio: { unit: "×" },
  ringPitchDepth: { unit: "st" },
  subOctave: { unit: "oct" },
  osc1Phase: { unit: "°", factor: 360 },
  osc2Phase: { unit: "°", factor: 360 },
  ringModPhase: { unit: "°", factor: 360 },
};
const elektronKnobUnits: Partial<Record<NonNullable<(typeof ELEKTRON_CONTROLS)[keyof typeof ELEKTRON_CONTROLS]["unit"]>, DomKnobUnit>> = {
  st: { unit: "st" }, cents: { unit: "ct" }, ratio: { unit: "×" }, phase: { unit: "°", factor: 360 }, bits: { unit: "bit" }, db: { unit: "dB" },
};
type DomKnobUnit = NonNullable<ComponentProps<typeof Knob>["units"]>;
export default function Instrument(props: Props) {
  const { patch: p, onPatch, onParam, tab, setTab } = props;
  /** The patch with the selected step's locks, as the panels show it. */
  const shown = useMemo(() => withLocks(p, props.locks), [p, props.locks]);
  /** Track effect slots switched on, shown on the Effects tab. */
  const activeEffects = Object.values(p.fxEnabled).filter(Boolean).length;
  const activeStripModules = p.strip.enabled ? STRIP_MODULES.filter(({ on }) => (props.locks[on] ?? getParameter(p, on)) >= .5).length : 0;
  const knob = (
    key: Param,
    label: string,
    format = percent,
    log?: boolean,
    step?: number,
    description?: string,
  ) => (
    <Knob
      key={key}
      parameterId={key}
      onEdit={props.onCheckpoint}
      label={label}
      description={description}
      value={key === "sampleSlice" ? sampleSliceSelection(props.locks.sampleSlices ?? p.sampleSlices, props.locks.sampleSlice ?? p.sampleSlice).sampleSlice : props.locks[key] ?? getParameter(p,key)}
      min={PARAMS[key][0]}
      max={key === "sampleSlice" ? sampleSliceSelection(props.locks.sampleSlices ?? p.sampleSlices, 0).sampleSlices - 1 : PARAMS[key][1]}
      defaultValue={PARAMS[key][2]}
      onChange={(v) => onParam(key, v)}
      format={format}
      units={controlEntry(key) ?? knobUnits[key] ?? (isElektronParameter(key) && ELEKTRON_CONTROLS[key].unit
        ? elektronKnobUnits[ELEKTRON_CONTROLS[key].unit!] : undefined)}
      log={log}
      step={step}
      onLearn={() => props.onLearn(key)}
    />
  );
  // Reset, then random, in the panel's title. Shift + random in the source
  // column also draws the Character column.
  const random = (panel: RandomPanel) => (
    <>
      <ResetButton label={`${RANDOM_PANEL_LABELS[panel]}: alle Regler auf Standardwerte zurücksetzen`} onClick={() => props.onResetPanel(panel)} />
      <RandomButton
        label={panel === "source"
          ? `${RANDOM_PANEL_LABELS[panel]}: alle Regler zufällig setzen · Shift + Klick: auch Character`
          : `${RANDOM_PANEL_LABELS[panel]}: alle Regler zufällig setzen`}
        onClick={(event) => props.onRandomPanel(panel === "source" && event.shiftKey ? ["source", "character"] : [panel])} />
    </>
  );
  const ampAdsr = (
    <div className="knob-grid envelope-knobs">
      {(["attack", "decay", "sustain", "release"] as const).map((key, i) =>
        knob(
          key,
          ["Attack", "Decay", "Sustain", "Release"][i],
          i === 2 ? percent : formatTime,
          i !== 2,
        ),
      )}
    </div>
  );
  return (
    <section
      className="instrument studio-panel"
      id="workspace-panel-synthesizer"
      role="tabpanel"
      aria-labelledby="workspace-tab-synthesizer"
      style={{ "--track-color": props.color } as React.CSSProperties}
    >
      <PanelHeader
        context={
          <>
        <div className="panel-tabs" role="tablist" aria-label="Instrument-Bereich">
          {[
            { id: "synth", label: "Synthesis" },
            { id: "modulation", label: "Modulation" },
            { id: "effects", label: "Effects" },
            { id: "mix", label: "Mix" },
            { id: "relations", label: "Relations" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {t.id === "modulation" && p.mods.length > 0 && (
                <small>{p.mods.length}<span className="sr-only"> Modulationsrouten</span></small>
              )}
              {t.id === "effects" && activeEffects > 0 && (
                <small>{activeEffects}<span className="sr-only"> aktive Effekte</span></small>
              )}
              {t.id === "mix" && activeStripModules > 0 && (
                <small>{activeStripModules}<span className="sr-only"> aktive Mix-Module</span></small>
              )}
              {t.id === "relations" && props.relationCount > 0 && (
                <small>{props.relationCount}<span className="sr-only"> Track Relations</span></small>
              )}
            </button>
          ))}
        </div>
          <div className="button-pair">
            <IconButton
              label="Vorheriges Preset"
              onClick={() => props.onPreset(-1)}
            >
              <ChevronLeft size={15} />
            </IconButton>
            <IconButton
              label="Nächstes Preset"
              onClick={() => props.onPreset(1)}
            >
              <ChevronRight size={15} />
            </IconButton>
          </div>
            <button className="panel-preset" onClick={props.onLibrary}>
              {p.name}
              <FolderOpen size={14} />
            </button>
          </>
        }
        actions={
        <div className="patch-actions">
        <div className="voice-mode">
          <span>VOICE</span>
          <Select
            label="Stimmenmodus"
            value={p.voiceMode}
            onChange={(v) => onPatch({ voiceMode: v as Patch["voiceMode"] })}
          >
            <option value="poly">Polyphonic</option>
            <option value="para">Paraphonic</option>
            <option value="mono">Monophonic</option>
          </Select>
        </div>
          <IconButton label="Sound zufällig variieren" onClick={props.onRandom}>
            <Dices size={16} />
          </IconButton>
          <IconButton label="Preset speichern" onClick={props.onSave}>
            <Save size={15} />
          </IconButton>
        </div>
        }
      />
      {tab === "synth" && (
        <>

          <div className="module-grid synth-grid">
            <SourceEditor onCheckpoint={props.onCheckpoint} onLearn={props.onLearn} tempo={props.tempo}
              patch={shown}
              onPatch={onPatch}
              onParam={onParam}
              onSamples={props.onSamples} ownSamples={props.ownSamples} onOwnSample={props.onOwnSample}
              onRemoveOwnSample={props.onRemoveOwnSample} pendingSample={props.pendingSample} cancelSample={props.cancelSample}
              wavetables={props.wavetables}
              customSamples={props.customSamples}
              onCustomSample={props.onCustomSample}
              onEditSample={props.onEditSample}
              onVoicePreview={props.onVoicePreview}
              bindVoiceBank={props.bindVoiceBank}
              knob={knob}
              random={random("source")}
              characterTools={panelHasControls(shown, "character") ? random("character") : null}
            />
            <FilterEditor patch={p} locks={props.locks} sampleRate={props.sampleRate} onPatch={onPatch} onParam={onParam} onCheckpoint={props.onCheckpoint} onLearn={props.onLearn} knob={knob} random={random("filter")} />
            <section className="module amp-module">
              <div className="module-title">
                <h3>
                  <Radio size={14} /> Amplifier
                </h3>
                <div className="module-actions">
                  {random("amp")}
                  <PanelHelp panel="amp" patch={p} />
                </div>
              </div>
              <EnvelopeGraph
                kind="amp"
                env={{
                  attack: props.locks.attack ?? p.attack,
                  decay: props.locks.decay ?? p.decay,
                  sustain: props.locks.sustain ?? p.sustain,
                  release: props.locks.release ?? p.release,
                }}
                hold={props.locks.ampHold ?? p.ampHold}
                parameterIds={{
                  attack: (props.locks.ampHold ?? p.ampHold) > .0011 ? ["attack", "ampAttackCurve"] : ["attack", "ampAttackCurve", "ampHold"],
                  hold: "ampHold", decay: ["decay", "ampDecayCurve"], sustain: "sustain", release: ["release", "ampReleaseCurve"],
                }}
                curves={{
                  attack: props.locks.ampAttackCurve ?? p.ampAttackCurve,
                  decay: props.locks.ampDecayCurve ?? p.ampDecayCurve,
                  release: props.locks.ampReleaseCurve ?? p.ampReleaseCurve,
                }}
              />
              {ampAdsr}
              <div className="amp-divider" />
              <div className="knob-grid output-knobs">
                {knob("level", "Level")}
                {knob("pan", "Pan", (v) =>
                  Math.abs(v) < 0.02
                    ? "Center"
                    : `${Math.round(Math.abs(v) * 100)} ${v < 0 ? "L" : "R"}`,
                )}
                {knob("tune", "Transpose", (v) => `${v > 0 ? "+" : ""}${Math.round(v)} st`, false, 1)}
                {knob("panSpread", "Spread", percent, false, undefined, "Voice pan spread: verteilt gleichzeitig gehaltene Noten im Stereobild")}
                {knob("send1", "Send 1", percent, false, undefined, "Schickt den Track nach Fader und Pan in Send 1 der Summe (Master FX · Sends)")}
                {knob("send2", "Send 2", percent, false, undefined, "Schickt den Track nach Fader und Pan in Send 2 der Summe (Master FX · Sends)")}
              </div>
              <Disclosure title="Envelope Shape">
                <div className="knob-grid envelope-knobs">
                  {knob("ampHold", "Hold", holdFormat, true)}
                  {knob("ampAttackCurve", "Attack curve", signedCurve)}
                  {knob("ampDecayCurve", "Decay curve", signedCurve)}
                  {knob("ampReleaseCurve", "Release curve", signedCurve)}
                </div>
                <p className="filter-hint">Negative Kurven beginnen schneller, positive langsamer. Release in dB: 0 ist der bisherige Ausklang.</p>
              </Disclosure>
            </section>
          </div>
          <button
            className="modulation-strip"
            onClick={() => setTab("modulation")}
          >
            <span>
              <Waves size={13} />
              <b>3 LFOs</b>
              <span>{p.lfos[0].shape.toUpperCase()}</span>
              <em>
                {p.lfos[0].sync
                  ? `${p.lfos[0].division} beats`
                  : `${p.lfos[0].rate.toFixed(2)} Hz`}
              </em>
            </span>
            <span className="mod-route">
              <i />{" "}
              {p.mods.length
                ? `${sourceNames[p.mods[0].source]} → ${targetName(modulationTargetCategories(shown), p.mods[0].target)}`
                : "Add modulation"}{" "}
              <ChevronRight size={12} />
            </span>
            <span>
              <SlidersHorizontal size={12} /> MOD MATRIX{" "}
              <b>{p.mods.length} / 24</b>
            </span>
          </button>
        </>
      )}
      {tab === "modulation" && <ModulationEditor patch={p} locks={props.locks} tempo={props.tempo} onPatch={onPatch} onParam={onParam} onLearn={props.onLearn} onCheckpoint={props.onCheckpoint} random={random} />}
      {tab === "mix" && <ChannelStrip patch={p} strip={props.strip} locks={props.locks} onPatch={onPatch} onParam={onParam}
        onParams={props.onParams} sampleRate={props.sampleRate} onLearn={props.onLearn} onCheckpoint={props.onCheckpoint} />}
      {tab === "relations" && props.relations}
      {tab === "effects" && (
        <FxRack
          patch={p}
          onPatch={onPatch}
          onParam={onParam}
          locks={props.locks}
          tempo={props.tempo}
          onLearn={props.onLearn}
          onCheckpoint={props.onCheckpoint}
          onOpenPlugin={props.onOpenPlugin}
        />
      )}
    </section>
  );
}
