import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "./components";
import { controlDef, controlFormat } from "./machine-ui";
import type { Cell } from "./machine-ui";
import { TWIN_SAMPLE_SECTIONS, machineSelectors, machineSpec } from "./machine-layouts";
import { isSourceColumnSection, modulationTargetCategories } from "./machine-modulation-targets";
import type { Target } from "./machine-modulation-targets";
import { hasElektronVoiceExtras, isElektronEngine } from "./elektron-config";
import { isDrumEngine } from "./engine-config";
import { FM_OPERATORS, FM_OP_KEYS } from "./fm-config";
import { ENGINES } from "./model";
import type { Param, Patch } from "./model";
import {
  AMP_HELP, CONTROL_HELP, ENGINE_INTROS, FILTER_HELP, FM_FIELD_TERMS, ID_TERMS, MACHINE_INTROS, MACHINE_PANEL,
  MACHINE_TERMS, MODULATION_HELP, RELATION_HELP, VOICE_TERMS, machineTermKey,
} from "./help-content";
import type { HelpItem, HelpSection } from "./help-content";

type Panel = "source" | "character" | "filter" | "amp" | "layer" | "choke" | "duck" | "modulation";
type Item = HelpItem & { full?: string; detail?: string };
type Section = { title: string; intro?: string; items: readonly Item[] };

const isMachine = (p: Patch) => isDrumEngine(p.engine) || isElektronEngine(p.engine);

/** Description of one source or character control. */
export function describeControl(p: Patch, id: string): string | undefined {
  const own = ID_TERMS[`${p.engine}:${id}`] ?? ID_TERMS[id];
  if (own) return own;
  for (const op of FM_OPERATORS) for (const [field, key] of Object.entries(FM_OP_KEYS[op]))
    if (key === id) return FM_FIELD_TERMS[field];
  const edge = /^fmIndex(\d)(\d)$/.exec(id);
  if (edge) return `Modulationsstärke: wie stark OP ${edge[1]} die Frequenz von OP ${edge[2]} moduliert. Mehr klingt obertonreicher und metallischer.`;
  const band = /^addBand(\d)$/.exec(id);
  if (band) return `Lautstärke der Teiltöne ${+band[1] * 4 - 3}–${+band[1] * 4}; die acht Bänder formen zusammen das Spektrum.`;
  const def = controlDef(id as Param);
  if (!def) return undefined;
  const { key, who } = machineTermKey(def.label);
  const text = MACHINE_TERMS[key];
  return text && who ? text.replaceAll("{who}", who) : text;
}

/** Value range or choices of a machine control, as the panel shows them. */
function controlDetail(id: Param): string | undefined {
  const def = controlDef(id);
  if (!def) return undefined;
  if (def.options) return def.options.length > 16 ? `${def.options.length} Optionen im Menü` : def.options.join(" · ");
  const format = controlFormat(id);
  return `${format(def.range[0])} … ${format(def.range[1])}`;
}

/** The sections of one column of the sound source: the machine or synth
 * column with the voice block, or the Character column. */
function machineSections(p: Patch, column: "source" | "character"): Section[] {
  const source = modulationTargetCategories(p).categories[0];
  const machine = isMachine(p);
  const shorts = new Map<string, string>();
  if (machine) {
    const spec = machineSpec(p);
    const cells: Cell[] = [...machineSelectors(p), ...spec.primary, ...Object.values(TWIN_SAMPLE_SECTIONS),
      ...spec.sections.flatMap((s) => s.groups.flatMap((g) => g.cells))];
    for (const cell of cells) if (typeof cell !== "string") shorts.set(cell[0], cell[1]);
  }
  const item = ({ id, label, trigger }: Target): Item => {
    const short = shorts.get(id);
    const text = describeControl(p, id) ?? "";
    return {
      name: short ?? label,
      full: short && short !== label ? label : undefined,
      text: trigger ? `${text} Wird beim nächsten Anschlag übernommen.`.trim() : text,
      detail: machine ? controlDetail(id as Param) : undefined,
    };
  };
  const sections: Section[] = source.sections.flatMap((s, i) => isSourceColumnSection(p, s.label, i) !== (column === "source") ? [] : [{
    title: column === "character" ? s.label ?? source.short : s.label === "Machine" || !s.label ? "Machine" : s.label,
    items: s.targets.map(item),
  }]);
  if (column === "source" && hasElektronVoiceExtras(p)) sections.push({
    title: "Voice",
    intro: "Der Block unter den Machine-Reglern wirkt in jeder Engine.",
    items: VOICE_TERMS,
  });
  return sections;
}

function machineIntro(p: Patch) {
  const engine = ENGINES.find((e) => e.id === p.engine)?.label ?? p.engine;
  const name = isMachine(p) ? modulationTargetCategories(p).categories[0].short : "";
  return { engine, name: name !== engine ? name : "", text: ENGINE_INTROS[p.engine], machine: name ? MACHINE_INTROS[name] : undefined };
}

function HelpList({ sections }: { sections: readonly (Section | HelpSection)[] }) {
  return <>{sections.map((section) => <section className="help-section" key={section.title}>
    <h3>{section.title}</h3>
    {section.intro && <p className="help-intro">{section.intro}</p>}
    <dl className="help-items">
      {section.items.map((item: Item) => <div key={item.name + (item.full ?? "")}>
        <dt><b>{item.name}</b>{item.full && <span>{item.full}</span>}</dt>
        <dd>{item.text}{item.detail && <small>{item.detail}</small>}</dd>
      </div>)}
    </dl>
  </section>)}</>;
}

const TITLES: Record<Panel, string> = { source: "Machine", character: "Character", filter: "Filter", amp: "Amplifier", layer: "Layering", choke: "Choke", duck: "Ducking", modulation: "Modulation" };

function HelpContent({ panel, patch }: { panel: Panel; patch: Patch }) {
  if (panel === "filter") return <>
    <p className="help-lead">Das Filter formt die Klangfarbe jeder Stimme: Es entfernt oder betont Frequenzbereiche und kann sich mit einer eigenen Hüllkurve über die Zeit öffnen und schließen. Die Reihenfolge ist Base-Width → Main Filter → Amplifier.</p>
    <HelpList sections={[...FILTER_HELP, { title: "Bedienung", items: CONTROL_HELP }]} />
  </>;
  if (panel === "layer" || panel === "choke" || panel === "duck") return <>
    <p className="help-lead">{RELATION_HELP[panel].lead}</p>
    <HelpList sections={RELATION_HELP[panel].sections} />
  </>;
  if (panel === "modulation") return <>
    <p className="help-lead">Modulation bewegt Parameter über die Zeit oder mit dem Spiel: LFOs, Hüllkurven, Macros, Zufall und Spielhilfen wirken über Routen auf die Regler des Tracks.</p>
    <HelpList sections={MODULATION_HELP} />
  </>;
  if (panel === "amp") return <>
    <p className="help-lead">Der Amplifier bestimmt Lautstärkeverlauf, Pegel, Stereoposition und Transponierung des Tracks. Er sitzt am Ende der Stimme, nach Klangquelle und Filter.</p>
    <HelpList sections={[...AMP_HELP, { title: "Bedienung", items: CONTROL_HELP }]} />
  </>;
  if (panel === "character") {
    const sections = machineSections(patch, "character");
    return <>
      <p className="help-lead">Das Character-Panel enthält die weiteren Einstellungen der gewählten Engine bzw. Machine, teils in Tabs oder aufklappbaren Abschnitten. Die Liste folgt ihrer Reihenfolge und zeigt nur, was bei der aktuellen Auswahl sichtbar ist. Die Klangquelle links hat ihre eigene Hilfe.</p>
      <HelpList sections={[
        ...(sections.length ? sections : [{ title: "Character", intro: "Bei dieser Auswahl hat das Character-Panel keine Regler.", items: [] }]),
        { title: "Bedienung", items: CONTROL_HELP },
      ]} />
    </>;
  }
  const intro = machineIntro(patch);
  return <>
    <p className="help-lead">{intro.text}</p>
    {intro.machine && <p className="help-lead"><b>{intro.name}:</b> {intro.machine}</p>}
    <HelpList sections={[
      { title: "Panel", intro: `${MACHINE_PANEL[patch.engine]} Die Engine wählst du im Synthesizer-Kopf. Weitere Einstellungen stehen im Character-Panel, das sein eigenes ? hat. Die Liste unten folgt der Reihenfolge des Panels und zeigt nur, was bei der aktuellen Auswahl sichtbar ist.`, items: [] },
      ...machineSections(patch, "source"),
      { title: "Bedienung", items: CONTROL_HELP },
    ]} />
  </>;
}

/** The ? in a panel title: opens a dialog that explains the panel. */
export function PanelHelp({ panel, patch }: { panel: Panel; patch: Patch }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const title = TITLES[panel];
  const intro = panel === "source" || panel === "character" ? machineIntro(patch) : undefined;
  return <>
    <button type="button" className="panel-help" aria-label={`Hilfe: ${title}`} title={`Hilfe: ${title}`} onClick={() => setOpen(true)}>?</button>
    {open && createPortal(
      <Modal title={`Hilfe · ${title}`} subtitle={intro ? [intro.engine, intro.name].filter(Boolean).join(" · ") : undefined} onClose={close} wide>
        <div className="help-dialog"><HelpContent panel={panel} patch={patch} /></div>
      </Modal>,
      document.querySelector(".app-shell") ?? document.body,
    )}
  </>;
}
