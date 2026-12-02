import type { ReactNode } from "react";
import { Upload } from "lucide-react";
import { ChoiceCell, DisplaySlot, MachineStepper, ParamGrid, SectionStack, SectionTabs } from "./machine-ui";
import type { MachineEditor, Section } from "./machine-ui";
import { DN_SPECS, HAT_SPECS, KICK_SPECS, SNARE_SPECS, TONAL_SELECTS, TONAL_SPECS, UTILITY_SPECS } from "./machine-layouts";
import type { MachineSpec } from "./machine-layouts";
import {
  DrumAlgorithmDisplay, DrumLayersDisplay, DrumOperatorGraph, KickDisplay, MetalDisplay, SnareDisplay, SwarmMainDisplay,
  SwarmVoicesDisplay, ToneAlgorithmDisplay, ToneEnvelopeGraph, TonalDisplay, UtilityDisplay, WavetoneDisplay, kickCaption,
  metalCaption, snareCaption, tonalCaption, twinSampleName, utilityCaption, wavetoneCaption,
} from "./machine-displays";
import type { TwinSlot } from "./elektron-config";
import type { Param, Patch } from "./model";

type Props = MachineEditor & { onSample: (file: File, slot?: TwinSlot) => void };
export type MachineEngine = "kicks" | "snare" | "hats" | "tonal" | "utility" | "dnSwarmer" | "dnWavetone" | "dnDrum" | "dnTone";

export function machineSpec(p: Patch): MachineSpec {
  switch (p.engine) {
    case "kicks": return KICK_SPECS[Math.round(p.kickMachine)];
    case "snare": return SNARE_SPECS[Math.round(p.snareMachine)];
    case "hats": return HAT_SPECS[Math.round(p.hatMachine)];
    case "tonal": return TONAL_SPECS[Math.round(p.tonalMachine)];
    case "utility": return UTILITY_SPECS[Math.round(p.utilityMachine)];
    case "dnSwarmer": case "dnWavetone": case "dnDrum": case "dnTone": return DN_SPECS[p.engine];
    default: return { primary: [], sections: [] };
  }
}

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
    case "dnTone": return [{ label: "FM-Algorithmus", caption: `ALGO ${Math.round(p.dtAlgorithm) + 1} · X = C`, display: <ToneAlgorithmDisplay patch={p} />, selector: machine("dtAlgorithm", "FM-Algorithmus") }];
    default: return [];
  }
}

/** Column 01: display(s), machine or algorithm menu and the playing controls. */
export function MachineSource(props: Props) {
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
    <label className="small-button upload" title={`Sample für Slot ${slot} importieren`}>
      <Upload size={13} /><span className="sr-only">Import slot {slot}</span>
      <input type="file" accept="audio/*" aria-label={`Sample für Slot ${slot} importieren`} onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) props.onSample(file, slot);
        event.target.value = "";
      }} />
    </label>
  </div>;
}

/** Adds the graphs and sample rows that belong to a section. */
function decorate(props: Props, sections: readonly Section[]): readonly Section[] {
  const p = props.patch;
  const graph = (title: string): ReactNode => {
    if (p.engine === "dnTone" && (title === "A" || title === "B" || title === "B1" || title === "B2")) return <ToneEnvelopeGraph patch={p} op={title} />;
    if (p.engine === "dnDrum" && (title === "OP A" || title === "OP B")) return <DrumOperatorGraph patch={p} op={title === "OP A" ? "A" : "B"} />;
    if (p.engine === "utility" && Math.round(p.utilityMachine) === 0 && (title === "SLOT 1" || title === "SLOT 2")) return <TwinSample slot={title === "SLOT 1" ? 1 : 2} props={props} />;
    return null;
  };
  return sections.map((section) => {
    const extra = graph(section.title);
    return extra ? { ...section, groups: [{ cells: [], graph: extra }, ...section.groups] } : section;
  });
}

/** Column 02: the remaining machine controls, grouped by what they shape. */
export function MachineCharacter(props: Props) {
  const spec = machineSpec(props.patch);
  const sections = decorate(props, spec.sections);
  const key = `${props.patch.engine}-${spec.sections.map((s) => s.title).join("|")}`;
  return spec.tabs
    ? <SectionTabs key={key} sections={sections} label="Machine-Bereich" editor={props} initial={spec.initialTab} />
    : <SectionStack key={key} sections={sections} editor={props} />;
}
