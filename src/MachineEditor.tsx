import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Upload } from "lucide-react";
import { ChoiceCell, DesignStepper, DisplaySlot, MachineStepper, ParamGrid, SectionStack, SectionTabs } from "./machine-ui";
import type { MachineEditor, Section } from "./machine-ui";
import { TONAL_SELECTS, machineSpec } from "./machine-layouts";
import {
  DrumAlgorithmDisplay, DrumLayersDisplay, DrumOperatorGraph, KickDisplay, MetalDisplay, SnareDisplay, SwarmMainDisplay,
  SwarmVoicesDisplay, ToneAlgorithmDisplay, ToneEnvelopeGraph, TonalDisplay, UtilityDisplay, WavetoneDisplay, kickCaption,
  metalCaption, snareCaption, tonalCaption, twinSampleName, utilityCaption, wavetoneCaption, MiDisplay, miCaption,
} from "./machine-displays";
import { MI_FAMILIES } from "./mi-config";
import { playsTables } from "./engine-config";
import { WavetableSelect } from "./WavetableMenu";
import type { WavetableMenu } from "./sample-actions";
import { AcousticDisplay, KeysDisplay, RiserDisplay, acousticCaption, keysCaption, riserCaption } from "./machine-displays";
import { RISER_DESIGNS, RISER_VOICE, matchingRiserDesign, riserDesignValues } from "./riser";
import { ACOUSTIC_DESIGNS, ACOUSTIC_VOICE, acousticDesignValues, matchingAcousticDesign } from "./acoustic";
import { KEYS_DESIGNS, KEYS_VOICE, keysDesignValues, matchingKeysDesign, recordedPiano } from "./keys";
import type { RecordedModel } from "./keys";
import { PIANOS, importGrand, loadGrand, useGrand } from "./grand-bank";
import { TechKickCharacter, TechKickSource } from "./TechKickEditor";
import type { TechKickProps } from "./TechKickEditor";
import type { TwinSlot } from "./elektron-config";
import type { Param, Patch } from "./model";

type Props = TechKickProps & { wavetables: WavetableMenu };
export type MachineEngine = "kicks" | "snare" | "hats" | "tonal" | "utility" | "dnSwarmer" | "dnWavetone" | "dnDrum" | "dnTone" | "techKick" | "riser" | "acoustic" | "keys" | "plaits" | "braids" | "rings";


function SlotSelect({ id, editor }: { id: Param; editor: MachineEditor }) {
  return <ChoiceCell id={id} editor={editor} className="slot-select" />;
}
type Slot = { label: string; caption: string; display: ReactNode; selector?: ReactNode };
function slots(props: Props): Slot[] {
  const p = props.patch;
  const machine = (id: Param, label: string, extra?: ReactNode) => <div className="slot-selectors">
    <MachineStepper id={id} label={label} editor={props} />{extra}
  </div>;
  switch (p.engine) {
    case "kicks": return [{ label: "Kick-Hit: Tonhöhe und Hüllkurve", caption: kickCaption(p), display: <KickDisplay patch={p} />, selector: machine("kickMachine", "Kick-Machine") }];
    case "snare": return [{ label: "Snare-Hit: Body und Rauschen", caption: snareCaption(p), display: <SnareDisplay patch={p} />, selector: machine("snareMachine", "Snare-Machine") }];
    case "hats": return [{ label: "Metall-Spektrum und Ausklingzeit", caption: metalCaption(p), display: <MetalDisplay patch={p} />, selector: machine("hatMachine", "Hats-Machine") }];
    case "tonal": {
      const extra = TONAL_SELECTS[Math.round(p.tonalMachine)];
      return [{ label: "Tonal-Machine", caption: tonalCaption(p), display: <TonalDisplay patch={p} />,
        selector: machine("tonalMachine", "Tonal-Machine", extra && <div className="slot-extra">{extra.map((id) => <SlotSelect key={id} id={id} editor={props} />)}</div>) }];
    }
    case "utility": return [{ label: "Utility-Machine", caption: utilityCaption(p), display: <UtilityDisplay patch={p} />, selector: machine("utilityMachine", "Utility-Machine") }];
    case "dnSwarmer": return [
      { label: "Hauptoszillator", caption: `MAIN · ${["0", "−1", "−2"][Math.round(p.sySubOct)]} oct`, display: <SwarmMainDisplay patch={p} />, selector: <SlotSelect id="dnMainWave" editor={props} /> },
      { label: "Sechs Swarm-Stimmen", caption: `SWARM · ${p.sySwarmDetune.toFixed(0)} ct`, display: <SwarmVoicesDisplay patch={p} />, selector: <SlotSelect id="dnSwarmWave" editor={props} /> },
    ];
    case "dnWavetone": return ([1, 2] as const).map((osc) => ({ label: `Oszillator ${osc}`, caption: wavetoneCaption(p, osc),
      display: <WavetoneDisplay patch={p} osc={osc} />, selector: <SlotSelect id={osc === 1 ? "wtTable1" : "wtTable2"} editor={props} /> }));
    case "dnDrum": return [
      { label: "FM-Routing", caption: `ALGO ${Math.round(p.ddAlgorithm) + 1}`, display: <DrumAlgorithmDisplay patch={p} />, selector: <SlotSelect id="ddAlgorithm" editor={props} /> },
      { label: "Body, Noise und Transient über die Zeit", caption: "LAYERS", display: <DrumLayersDisplay patch={p} />, selector: <SlotSelect id="ddTransient" editor={props} /> },
    ];
    case "plaits": case "braids": case "rings": {
      const family = MI_FAMILIES[p.engine];
      return [{ label: `${family.label}: berechnete Wellenform bzw. Hüllkurve`, caption: miCaption(p), display: <MiDisplay patch={p} />,
        selector: machine(family.select, `${family.label}-Machine`, playsTables(p) && <ModuleWaves props={props} />) }];
    }
    case "riser": return [{ label: "Gemeinsamer Verlauf: Lautstärke, Tonhöhe und Filter über die Länge", caption: riserCaption(p, props.tempo),
      display: <RiserDisplay patch={p} tempo={props.tempo} />, selector: machine("rsMode", "Modus", <RiserDesignSelect props={props} />) }];
    case "acoustic": return [{ label: "Druckverlauf des Spielers und Vibrato über einen gehaltenen Ton", caption: acousticCaption(p),
      display: <AcousticDisplay patch={p} tempo={props.tempo} />, selector: machine("acModel", "Modell", <AcousticDesignSelect props={props} />) }];
    case "keys": return [{ label: Math.round(p.kyModel) >= 3 && Math.round(p.kyModel) <= 6 ? "Zugriegel bzw. Register des Instruments" : "Ausklang des mittleren C, Taste nach 2 s losgelassen", caption: keysCaption(p),
      display: <KeysDisplay patch={p} />, selector: machine("kyModel", "Modell", <><KeysDesignSelect props={props} /><PianoFile patch={p} /></>) }];
    case "dnTone": return [{ label: "FM-Algorithmus", caption: `ALGO ${Math.round(p.dtAlgorithm) + 1} · X = C`, display: <ToneAlgorithmDisplay patch={p} />, selector: machine("dtAlgorithm", "FM-Algorithmus") }];
    default: return [];
  }
}

/** The waves of Plaits Wavetable and Braids WLIN: the module's or an own
 * wavetable in their place. */
function ModuleWaves({ props }: { props: Props }) {
  return <WavetableSelect patch={props.patch} wavetables={props.wavetables} values={["module"]} current="module"
    onBuiltIn={() => { props.onCheckpoint(); props.onPatch?.({ wtTable: null }); }}>
    <optgroup label="Original">
      <option value="module">{props.patch.engine === "plaits" ? "Mix · Bank 4" : "Wave line · 64 waves"}</option>
    </optgroup>
  </WavetableSelect>;
}

/** Sound designs of the Siren & Riser for the selected mode; a patch that
 * matches none shows as its own. */
function RiserDesignSelect({ props }: { props: Props }) {
  const found = matchingRiserDesign(props.patch);
  const mode = Math.round(props.patch.rsMode);
  const designs = RISER_DESIGNS.flatMap((design, index) => Math.round(design.values.rsMode ?? 0) === mode ? [index] : []);
  const current = designs.includes(found) ? found : -1;
  return <DesignStepper current={current} designs={designs} onApply={(index) => {
      if (!props.onPatch) return;
      props.onCheckpoint();
      // As the factory presets: the design opens the track's envelope too.
      props.onPatch({ ...RISER_VOICE, ...riserDesignValues(index) });
    }}>
    {current < 0 && <option value={-1}>Eigener Entwurf</option>}
    {designs.map((index) => <option key={index} value={index} title={RISER_DESIGNS[index].description}>{RISER_DESIGNS[index].name}</option>)}
  </DesignStepper>;
}

/** Sound designs of the Acoustic Instruments for the selected model,
 * grouped by family. */
function AcousticDesignSelect({ props }: { props: Props }) {
  const found = matchingAcousticDesign(props.patch);
  const model = Math.round(props.patch.acModel);
  const designs = ACOUSTIC_DESIGNS.flatMap((design, index) => Math.round(design.values.acModel ?? 0) === model ? [index] : []);
  const current = designs.includes(found) ? found : -1;
  const groups = [...new Set(designs.map((index) => ACOUSTIC_DESIGNS[index].group))];
  return <DesignStepper current={current} designs={designs} onApply={(index) => {
      if (!props.onPatch) return;
      props.onCheckpoint();
      // As the factory presets: the design opens the track's envelope too.
      props.onPatch({ ...ACOUSTIC_VOICE, ...acousticDesignValues(index) });
    }}>
    {current < 0 && <option value={-1}>Eigener Entwurf</option>}
    {groups.map((group) => <optgroup key={group} label={group}>
      {designs.filter((index) => ACOUSTIC_DESIGNS[index].group === group).map((index) =>
        <option key={index} value={index} title={ACOUSTIC_DESIGNS[index].description}>{ACOUSTIC_DESIGNS[index].name}</option>)}
    </optgroup>)}
  </DesignStepper>;
}

/** The recordings of the grand or the upright piano: loaded as soon as it is
 * chosen; where PHASE cannot reach them, the file is imported once. */
function PianoFile({ patch }: { patch: Patch }) {
  const model = recordedPiano(patch);
  return model ? <PianoRecordings key={model} model={model} /> : null;
}
function PianoRecordings({ model }: { model: RecordedModel }) {
  const { phase, error } = useGrand(model), { file: name, name: piano, size } = PIANOS[model];
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState<string>();
  const [slow, setSlow] = useState(false);
  useEffect(() => { void loadGrand(model, undefined, true); }, [model]);
  useEffect(() => {
    if (phase !== "loading") return;
    const timer = window.setTimeout(() => setSlow(true), 700);
    return () => { window.clearTimeout(timer); setSlow(false); };
  }, [phase]);
  if (phase === "loading" && slow) return <p className="engine-hint" role="status">{piano}: Die Aufnahmen werden geladen ({size} MB). Solange bleibt das Instrument stumm.</p>;
  if (phase !== "missing") return null;
  return <>
    <p className="engine-hint" role="status">{failure ?? error ?? `${piano}: Die Aufnahmen fehlen hier: die Datei ${name} einmal importieren, sie bleibt in diesem Browser.`}</p>
    <label className="small-button upload" title={`${name} aus dem Ordner „instruments“ neben PHASE auswählen`}>
      <Upload size={12} /> {busy ? "Importiere …" : `${piano} importieren`}
      <input type="file" accept=".phasepiano" disabled={busy} onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (!file) return;
        setBusy(true); setFailure(undefined);
        void importGrand(model, file).catch((x) => setFailure(x instanceof Error ? x.message : String(x))).finally(() => setBusy(false));
      }} />
    </label>
  </>;
}

/** Sound designs of the Keys for the selected model. */
function KeysDesignSelect({ props }: { props: Props }) {
  const found = matchingKeysDesign(props.patch);
  const model = Math.round(props.patch.kyModel);
  const designs = KEYS_DESIGNS.flatMap((design, index) => Math.round(design.values.kyModel ?? 0) === model ? [index] : []);
  const current = designs.includes(found) ? found : -1;
  return <DesignStepper current={current} designs={designs} onApply={(index) => {
      if (!props.onPatch) return;
      props.onCheckpoint();
      // As the factory presets: the design opens the track's envelope too.
      props.onPatch({ ...KEYS_VOICE, ...keysDesignValues(index) });
    }}>
    {current < 0 && <option value={-1}>Eigener Entwurf</option>}
    {designs.map((index) => <option key={index} value={index} title={KEYS_DESIGNS[index].description}>{KEYS_DESIGNS[index].name}</option>)}
  </DesignStepper>;
}

/** Column 01: display(s), machine or algorithm menu and the playing controls. */
export function MachineSource(props: Props) {
  if (props.patch.engine === "techKick") return <TechKickSource {...props} />;
  const list = slots(props);
  return <>
    <div className={`source-visuals machine-visuals ${list.length > 1 ? "source-dual" : ""}`}>
      {list.map((slot) => <DisplaySlot key={slot.label} label={slot.label} caption={slot.caption} selector={slot.selector}>{slot.display}</DisplaySlot>)}
    </div>
    <ParamGrid cells={machineSpec(props.patch).primary} editor={props} className="machine-primary" />
  </>;
}

function TwinSample({ slot, props }: { slot: TwinSlot; props: Props }) {
  return <div className="twin-sample">
    <ChoiceCell id={slot === 1 ? "twSample1" : "twSample2"} label={`Sample · ${twinSampleName(props.patch, slot)}`} editor={props} />
    <button type="button" className="small-button upload" title={`Sample für Slot ${slot} importieren`} onClick={() => props.onSamples("twinshot", slot)}>
      <Upload size={13} /><span className="sr-only">Sample für Slot {slot} importieren</span>
    </button>
  </div>;
}

/** Adds the graphs and sample rows that belong to a section. */
function decorate(props: Props, sections: readonly Section[]): readonly Section[] {
  const p = props.patch;
  const graph = (title: string): ReactNode => {
    if (p.engine === "dnTone" && (title === "A" || title === "B" || title === "B1" || title === "B2")) return <ToneEnvelopeGraph patch={p} op={title} />;
    if (p.engine === "dnDrum" && (title === "Op A" || title === "Op B")) return <DrumOperatorGraph patch={p} op={title === "Op A" ? "A" : "B"} />;
    if (p.engine === "utility" && Math.round(p.utilityMachine) === 0 && (title === "Slot 1" || title === "Slot 2")) return <TwinSample slot={title === "Slot 1" ? 1 : 2} props={props} />;
    return null;
  };
  return sections.map((section) => {
    const extra = graph(section.title);
    return extra ? { ...section, groups: [{ cells: [], graph: extra }, ...section.groups] } : section;
  });
}

/** Column 02: the remaining machine controls, grouped by what they shape. */
export function MachineCharacter(props: Props) {
  if (props.patch.engine === "techKick") return <TechKickCharacter {...props} />;
  const spec = machineSpec(props.patch);
  const sections = decorate(props, spec.sections);
  const key = `${props.patch.engine}-${spec.sections.map((s) => s.title).join("|")}`;
  return spec.tabs
    ? <SectionTabs key={key} sections={sections} label="Machine-Bereich" editor={props} initial={spec.initialTab} />
    : <SectionStack key={key} sections={sections} editor={props} />;
}
