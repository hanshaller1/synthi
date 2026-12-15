import { useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, SlidersHorizontal, Waves, X } from "lucide-react";
import {
  EnvelopeGraph,
  IconButton,
  Knob,
  Select,
  formatHz,
  formatTime,
  percent,
} from "./components";
import type { MidiTarget, ModSource, ModTarget, Modulation, Param, Patch } from "./model";
import {
  MOD_SOURCES,
  LFO_FIELDS,
  MOD_CURVES,
  SYNC_DIVISIONS,
} from "./modulation-spec";
import { getParameter, PARAMETER_REGISTRY, setParameters } from "./parameters";
import { lfoId, validModulationRoutes } from "./parameter-spec";
import { appendModulation } from "./parameter-menu";
import { modulationTargetCategories } from "./machine-modulation-targets";
import type { TargetCatalog } from "./machine-modulation-targets";
import { TargetPicker } from "./target-picker";
import { PanelHelp } from "./HelpDialog";
import { lfoPreviewValue } from "./lfo";
import type { LfoField } from "./modulation-spec";
import type { RandomPanel } from "./panel-random";
type Props = {
  patch: Patch;
  locks: Partial<Record<Param, number>>;
  tempo: number;
  onPatch: (p: Partial<Patch>) => void;
  onParam: (id: Param, v: number) => void;
  onLearn: (id: MidiTarget) => void;
  onCheckpoint: () => void;
  /** The random button of an LFO or mod envelope panel. */
  random: (panel: RandomPanel) => ReactNode;
};
const MAX_ROUTES = 24;
/** Amount of a route added on this page, as in the parameter menu. */
const NEW_ROUTE_AMOUNT = 0.25;
const ALL_SOURCES = Object.keys(MOD_SOURCES) as ModSource[];
const MACRO_SOURCES: readonly ModSource[] = ["macro1", "macro2", "macro3", "macro4", "smoothRandom"];
/** Sources with their own module on this page; the others share one block. */
const MODULE_SOURCES = new Set<ModSource>(["lfo1", "lfo2", "lfo3", "modEnv1", "modEnv2", ...MACRO_SOURCES]);
const OTHER_SOURCES = ALL_SOURCES.filter((source) => !MODULE_SOURCES.has(source));
type RouteEntry = { route: Modulation; index: number };
type Curve = NonNullable<Modulation["curve"]>;
const formatAmount = (amount: number) => `${amount > 0 ? "+" : ""}${Math.round(amount * 100)}%`;
/** Short curve names for the one-line rows beside a source. */
const CURVE_SHORT: Record<Curve, string> = { linear: "lin", exponential: "exp", logarithmic: "log" };

function SourceSelect({ label, value, sources, valid, onChange, className }: {
  label: string;
  value: ModSource;
  sources: readonly ModSource[];
  valid?: (source: ModSource) => boolean;
  onChange: (source: ModSource) => void;
  className?: string;
}) {
  const groups = [...new Set(sources.map((source) => MOD_SOURCES[source].group))];
  const option = (source: ModSource) => (
    <option key={source} value={source} disabled={valid ? !valid(source) : false}>
      {MOD_SOURCES[source].label}
    </option>
  );
  return (
    <Select label={label} value={value} onChange={(v) => onChange(v as ModSource)} className={className}>
      {groups.length > 1
        ? groups.map((group) => (
            <optgroup key={group} label={group}>
              {sources.filter((source) => MOD_SOURCES[source].group === group).map(option)}
            </optgroup>
          ))
        : sources.map(option)}
    </Select>
  );
}

/** Routes of some sources, edited in place. Every list on the page is a view
 * of the same patch.mods; rows keep their index into it. A new route exists
 * only once its parameter is chosen, so no placeholder route is created. */
function RouteList({
  layout,
  sources,
  entries,
  catalog,
  full,
  addLabel,
  validEdit,
  validNew,
  onEdit,
  onRemove,
  onAdd,
  onCheckpoint,
}: {
  layout: "compact" | "wide";
  sources: readonly ModSource[];
  entries: RouteEntry[];
  catalog: TargetCatalog;
  full: boolean;
  addLabel: string;
  validEdit: (index: number, edit: Partial<Modulation>) => boolean;
  validNew: (source: ModSource, target: ModTarget) => boolean;
  onEdit: (index: number, edit: Partial<Modulation>) => void;
  onRemove: (index: number) => void;
  onAdd: (source: ModSource, target: ModTarget) => void;
  onCheckpoint: () => void;
}) {
  const [draft, setDraft] = useState<ModSource | null>(null);
  const wide = layout === "wide", choose = wide || sources.length > 1;
  const name = (index: number) => `Route ${index + 1}`;
  const source = ({ route, index }: RouteEntry, className?: string) => (
    <SourceSelect
      label={`${name(index)} source`}
      className={className}
      value={route.source}
      sources={sources}
      valid={(id) => validEdit(index, { source: id })}
      onChange={(id) => {
        if (id !== route.source && validEdit(index, { source: id })) onEdit(index, { source: id });
      }}
    />
  );
  const target = ({ route, index }: RouteEntry) => (
    <TargetPicker
      catalog={catalog}
      value={route.target}
      categoryLabel={`${name(index)} category`}
      targetLabel={`${name(index)} target`}
      valid={(id) => validEdit(index, { target: id })}
      onChange={(id) => {
        if (id !== route.target && validEdit(index, { target: id })) onEdit(index, { target: id });
      }}
    />
  );
  const curve = ({ route, index }: RouteEntry) => (
    <Select
      label={`${name(index)} curve`}
      value={route.curve ?? "linear"}
      onChange={(value) => {
        if (value === (route.curve ?? "linear")) return;
        onCheckpoint();
        onEdit(index, { curve: value as Curve });
      }}
    >
      {MOD_CURVES.map((option) => (
        <option key={option} value={option} title={option}>
          {wide ? option : CURVE_SHORT[option]}
        </option>
      ))}
    </Select>
  );
  // One knob gesture (drag, keys, entry, reset) is one undo step.
  const amountKnob = ({ route, index }: RouteEntry) => (
    <Knob
      modulation={false}
      label="Amount"
      description={`${name(index)} amount`}
      value={route.amount}
      min={-1}
      max={1}
      step={0.01}
      defaultValue={0}
      units={{ unit: "%", factor: 100 }}
      format={formatAmount}
      onEdit={onCheckpoint}
      onChange={(amount) => onEdit(index, { amount })}
    />
  );
  const amount = ({ route, index }: RouteEntry) => (
    <label className="mod-amount">
      <input
        type="range"
        min="-1"
        max="1"
        step=".01"
        aria-label={`${name(index)} amount`}
        value={route.amount}
        onPointerDown={onCheckpoint}
        onChange={(e) => onEdit(index, { amount: +e.target.value })}
      />
      <output>{formatAmount(route.amount)}</output>
    </label>
  );
  const remove = ({ index }: RouteEntry) => (
    <IconButton label={`${name(index)} löschen`} onClick={() => onRemove(index)}>
      <X size={13} />
    </IconButton>
  );
  const draftSource = !full && draft && sources.includes(draft) ? draft : null;
  let draftRow: ReactNode = null;
  if (draftSource) {
    const picker = (
      <TargetPicker
        catalog={catalog}
        value={undefined}
        categoryLabel="Neue Route category"
        targetLabel="Neue Route target"
        valid={(id) => validNew(draftSource, id)}
        onChange={(id) => {
          if (!validNew(draftSource, id)) return;
          onAdd(draftSource, id);
          setDraft(null);
        }}
      />
    );
    const pick = (
      <SourceSelect
        label="Neue Route source"
        className={wide ? undefined : "mod-route-source"}
        value={draftSource}
        sources={sources}
        onChange={setDraft}
      />
    );
    const cancel = (
      <IconButton label="Neue Route verwerfen" onClick={() => setDraft(null)}>
        <X size={13} />
      </IconButton>
    );
    draftRow = wide ? (
      <div className="matrix-row mod-route-draft" key="draft">
        {pick}
        <span className="route-arrow">→</span>
        {picker}
        <span />
        <span className="mod-route-hint">Parameter wählen</span>
        {cancel}
      </div>
    ) : (
      <div className="mod-route-row mod-route-draft" key="draft">
        {choose && pick}
        {picker}
        <span className="mod-route-hint" title="Bereich und Parameter wählen; die Route startet mit 25 %.">
          Start 25 %
        </span>
        {cancel}
      </div>
    );
  }
  const footer = full ? (
    <p className="mod-route-hint">Modulationsmatrix voll ({MAX_ROUTES} Routen).</p>
  ) : !draftSource ? (
    <button type="button" className={wide ? "add-route" : "mod-route-add"} onClick={() => setDraft(sources[0])}>
      {addLabel}
    </button>
  ) : null;
  if (wide)
    return (
      <>
        {(entries.length > 0 || draftSource) && (
          <div className="matrix-heading">
            <span>SOURCE</span>
            <span />
            <span>CATEGORY</span>
            <span>PARAMETER</span>
            <span>CURVE</span>
            <span>AMOUNT</span>
            <span />
          </div>
        )}
        {entries.map((entry) => (
          <div key={entry.index} className="matrix-row">
            {source(entry)}
            <span className="route-arrow">→</span>
            {target(entry)}
            {curve(entry)}
            {amount(entry)}
            {remove(entry)}
          </div>
        ))}
        {draftRow}
        {footer}
      </>
    );
  return (
    <div className="mod-routes">
      <div className="mod-routes-title">
        <span>Ziele</span>
        {entries.length > 0 && <span>{entries.length}</span>}
      </div>
      {entries.map((entry) => (
        <div key={entry.index} className="mod-route-row">
          {choose && source(entry, "mod-route-source")}
          {target(entry)}
          {curve(entry)}
          {amountKnob(entry)}
          {remove(entry)}
        </div>
      ))}
      {draftRow}
      {footer}
    </div>
  );
}

export default function ModulationEditor({
  patch,
  locks,
  tempo,
  onPatch,
  onParam,
  onLearn,
  onCheckpoint,
  random,
}: Props) {
  const [overview, setOverview] = useState(false);
  const p = setParameters(patch, locks);
  const destinations = modulationTargetCategories(p);
  const control = (id: Param, label?: string): ReactNode => {
    const m = PARAMETER_REGISTRY[id],
      value = getParameter(p, id),
      name = label ?? m.label;
    if (m.options)
      return (
        <label className="mod-field" key={id}>
          <span>{name}</span>
          <Select
            label={name}
            parameterId={id}
            hasLockLabel
            value={value}
            onLearn={() => onLearn(id)}
            onChange={(v) => {
              onCheckpoint();
              onParam(id, +v);
            }}
          >
            {!m.options.some((o) => o.value === value) && (
              <option value={value}>{value} beats · Legacy</option>
            )}
            {m.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>
      );
    const format =
      /[Aa]ttack|[Dd]ecay|[Rr]elease|[Ff]ade|[Dd]elay/.test(id) &&
      !/Curve/.test(id)
        ? formatTime
        : id.endsWith("rate") || id === "randomRate"
          ? formatHz
          : id.endsWith("depth")
            ? (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`
            : id.endsWith("phase")
              ? (v: number) => `${Math.round(v)}°`
              : id.includes("Curve")
                ? (v: number) => `${v.toFixed(0)}`
                : percent;
    return (
      <Knob
        key={id}
        parameterId={id}
        label={name}
        value={value}
        min={m.min}
        max={m.max}
        defaultValue={m.default}
        log={m.scale === "log"}
        format={format}
        onEdit={onCheckpoint}
        onLearn={() => onLearn(id)}
        onChange={(v) => onParam(id, v)}
      />
    );
  };
  const edited = (index: number, edit: Partial<Modulation>) =>
    p.mods.map((r, j) => (j === index ? { ...r, ...edit } : r));
  const validEdit = (index: number, edit: Partial<Modulation>) => {
    const mods = edited(index, edit);
    return validModulationRoutes(mods).length === mods.length;
  };
  const validNew = (source: ModSource, target: ModTarget) =>
    appendModulation(p.mods, target, source, NEW_ROUTE_AMOUNT) !== null;
  // Adding or removing a route and changing its source or target are
  // checkpointed by the instrument's onPatch; curve and amount edits
  // checkpoint themselves.
  const routes = (layout: "compact" | "wide", sources: readonly ModSource[], addLabel: string) => (
    <RouteList
      layout={layout}
      sources={sources}
      entries={p.mods.flatMap((route, index) => (sources.includes(route.source) ? [{ route, index }] : []))}
      catalog={destinations}
      full={p.mods.length >= MAX_ROUTES}
      addLabel={addLabel}
      validEdit={validEdit}
      validNew={validNew}
      onEdit={(index, edit) => {
        if (validEdit(index, edit)) onPatch({ mods: edited(index, edit) });
      }}
      onRemove={(index) => onPatch({ mods: p.mods.filter((_, j) => j !== index) })}
      onAdd={(source, target) => {
        const mods = appendModulation(p.mods, target, source, NEW_ROUTE_AMOUNT);
        if (mods) onPatch({ mods });
      }}
      onCheckpoint={onCheckpoint}
    />
  );
  return (
    <div className="modulation-layout expanded-modulation">
      <div className="lfo-grid">
        {p.lfos.map((l, index) => {
          const rate = l.sync ? tempo / 60 / l.division : l.rate,
            span =
              (l.delay ?? 0) +
              (l.fade ?? 0) +
              (l.fadeOut ?? 0) +
              2 / Math.max(0.02, rate);
          const selects = [
            "shape",
            "mode",
            "sync",
            "polarity",
            ...(l.sync ? ["division"] : []),
            ...((l.shape === "random" || l.shape === "smooth") && l.mode !== "free" && l.mode !== "hold" ? ["randomRepeat"] : []),
          ] as LfoField[];
          const knobs = [
            ...(l.sync ? [] : ["rate"]),
            "depth",
            "phase",
            "delay",
            "fade",
            "fadeOut",
            "skew",
            "slew",
            "pulseWidth",
          ] as LfoField[];
          return (
            <section key={index} className="module lfo-module">
              <div className="module-title">
                <h3>
                  <Waves size={14} /> LFO {index + 1}
                </h3>
                <div className="module-actions">
                  <span className="module-index">
                    {l.sync
                      ? (SYNC_DIVISIONS.find((d) => d.value === l.division)
                          ?.label ?? `${l.division} beats`)
                      : `${l.rate.toFixed(2)} Hz`}
                  </span>
                  {random(`lfo${index + 1}` as RandomPanel)}
                </div>
              </div>
              {/* A narrow waveform on the left, the selects beside it in rows of three. */}
              <div className="lfo-head">
                <svg
                  className="waveform lfo-waveform"
                  viewBox="0 0 240 70"
                  role="img"
                  aria-label={`LFO ${index + 1}: ${l.mode.toUpperCase()}, Start Phase ${l.phase ?? 0} Grad, Fade In ${l.fade ?? 0} Sekunden, Fade Out ${l.fadeOut ?? 0} Sekunden`}
                >
                  <path
                    d={Array.from(
                      { length: 241 },
                      (_, i) =>
                        `${i ? "L" : "M"}${i},${35 - lfoPreviewValue(l, tempo, 0, (i / 240) * span, index, span - (l.fadeOut ?? 0) - 1 / Math.max(0.02, rate)) * l.depth * 27}`,
                    ).join(" ")}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <line
                    x1="0"
                    x2="240"
                    y1="35"
                    y2="35"
                    stroke="currentColor"
                    opacity=".2"
                  />
                </svg>
                <div className="mod-select-grid">
                  {selects.map((key) => control(lfoId(index, key), LFO_FIELDS[key].label))}
                </div>
              </div>
              {/* Nine knobs (free-running rate shown) go four over five, so
                  Pulse width never sits alone in a third row. */}
              <div className={`knob-grid mod-knob-grid${knobs.length > 8 ? " lfo-knobs-four-five" : ""}`}>
                {knobs.map((key) => control(lfoId(index, key), LFO_FIELDS[key].label))}
              </div>
              {routes("compact", [`lfo${index + 1}` as ModSource], "+ Ziel")}
            </section>
          );
        })}
      </div>
      <div className="mod-source-grid">
        {([1, 2] as const).map((index) => {
          const prefix = `modEnv${index}` as const,
            v = (suffix: string) => getParameter(p, prefix + suffix);
          return (
            <section className="module mod-envelope" key={prefix}>
              <div className="module-title">
                <h3>Mod envelope {index}</h3>
                <div className="module-actions">
                  <span className="module-index">ADSR</span>
                  {random(`env${index}` as RandomPanel)}
                </div>
              </div>
              <EnvelopeGraph
                kind="amp"
                parameterIds={{
                  attack: [`${prefix}Attack`, `${prefix}AttackCurve`],
                  decay: [`${prefix}Decay`, `${prefix}DecayCurve`],
                  sustain: `${prefix}Sustain`,
                  release: [`${prefix}Release`, `${prefix}ReleaseCurve`],
                }}
                env={{
                  attack: v("Attack"),
                  decay: v("Decay"),
                  sustain: v("Sustain"),
                  release: v("Release"),
                }}
                curves={{
                  attack: v("AttackCurve"),
                  decay: v("DecayCurve"),
                  release: v("ReleaseCurve"),
                }}
              />
              <div className="knob-grid engine-adsr-controls">
                {["Attack", "Decay", "Sustain", "Release"].map((suffix) =>
                  control((prefix + suffix) as Param, suffix),
                )}
              </div>
              <div className="knob-grid mod-curve-grid">
                {["AttackCurve", "DecayCurve", "ReleaseCurve"].map((suffix) =>
                  control(
                    (prefix + suffix) as Param,
                    suffix.replace("Curve", " curve"),
                  ),
                )}
              </div>
              {routes("compact", [prefix as ModSource], "+ Ziel")}
            </section>
          );
        })}
        <section className="module macro-module">
          <div className="module-title">
            <h3>Macros / Random</h3>
            <span className="module-index">TRACK</span>
          </div>
          <div className="knob-grid mod-knob-grid">
            {[
              "macro1",
              "macro2",
              "macro3",
              "macro4",
              "randomRate",
              "randomSlew",
            ].map((id) =>
              control(
                id as Param,
                id
                  .replace(/macro(\d)/, "Macro $1")
                  .replace("randomRate", "Random rate")
                  .replace("randomSlew", "Random slew"),
              ),
            )}
          </div>
          {routes("compact", MACRO_SOURCES, "+ Ziel")}
        </section>
      </div>
      <section className="module matrix-module mod-other-module">
        <div className="module-title">
          <h3>Weitere Quellen</h3>
          <span className="module-index">EXPRESSION · ENVELOPES · RANDOM</span>
        </div>
        {routes("wide", OTHER_SOURCES, "+ Route")}
      </section>
      <section className="module matrix-module">
        <div className="module-title">
          <h3>
            <button
              type="button"
              className="matrix-toggle"
              aria-expanded={overview}
              onClick={() => setOverview((open) => !open)}
            >
              {overview ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <SlidersHorizontal size={14} /> Alle Routen
            </button>
          </h3>
          <span className="matrix-title-actions">
            <span className="module-index">
              {p.mods.length} / {MAX_ROUTES} ROUTES
            </span>
            <PanelHelp panel="modulation" patch={p} />
          </span>
        </div>
        {overview && routes("wide", ALL_SOURCES, "+ Modulation route")}
      </section>
    </div>
  );
}
