import type { ReactNode } from "react";
import { Fragment, useState } from "react";
import { SlidersHorizontal, Waves, X } from "lucide-react";
import {
  EnvelopeGraph,
  IconButton,
  Knob,
  Select,
  formatHz,
  formatTime,
  percent,
} from "./components";
import { MOD_TARGETS } from "./model";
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
import { lfoPreviewValue } from "./lfo";
import type { LfoField } from "./modulation-spec";
type Props = {
  patch: Patch;
  locks: Partial<Record<Param, number>>;
  tempo: number;
  onPatch: (p: Partial<Patch>) => void;
  onParam: (id: Param, v: number) => void;
  onLearn: (id: MidiTarget) => void;
  onCheckpoint: () => void;
};
function MatrixDestination({ route, index, destinations, valid, onChange }: {
  route: Modulation;
  index: number;
  destinations: ReturnType<typeof modulationTargetCategories>;
  valid: (id: ModTarget) => boolean;
  onChange: (id: ModTarget) => void;
}) {
  const [draft, setDraft] = useState<{ route: Modulation; category: string }>();
  const assigned = destinations.byTarget.get(route.target);
  const chosen = draft?.route === route
    ? destinations.categories.find(({ label }) => label === draft.category)
    : undefined;
  const category = chosen ?? assigned;
  const waitingForTarget = category && category !== assigned;
  return <>
    <Select label={`Route ${index + 1} category`} value={category?.label ?? ""}
      onChange={(label) => setDraft(label === assigned?.label ? undefined : { route, category: label })}>
      {!category && <option value="" disabled>Inaktiv</option>}
      {destinations.categories.map(({ label }) => <option value={label} key={label}>{label}</option>)}
    </Select>
    <Select label={`Route ${index + 1} target`} value={waitingForTarget ? "" : route.target}
      onChange={(id) => { setDraft(undefined); onChange(id as ModTarget); }}>
      {!category && <option value={route.target} disabled>{MOD_TARGETS[route.target].label} · Außerhalb der aktuellen Auswahl</option>}
      {waitingForTarget && <option value="" disabled>Parameter auswählen</option>}
      {category && category === destinations.fxAliases.get(route.target) &&
        <option value={route.target}>{MOD_TARGETS[route.target].label} · Legacy</option>}
      {category?.sections.map(({ label, targets }) => {
        const options = targets.map(({ id, label: name, trigger }) => (
          <option value={id} key={id} disabled={!valid(id)}>{name}{trigger ? " · Anschlag" : ""}</option>
        ));
        return label ? <optgroup label={label} key={label}>{options}</optgroup> : <Fragment key="parameters">{options}</Fragment>;
      })}
    </Select>
  </>;
}
export default function ModulationEditor({
  patch,
  locks,
  tempo,
  onPatch,
  onParam,
  onLearn,
  onCheckpoint,
}: Props) {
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
        locked={id in locks}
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
  const change = (i: number, key: string, value: string | number) => {
    const mods = p.mods.map((r, j) => (j === i ? { ...r, [key]: value } : r));
    if (validModulationRoutes(mods).length === mods.length) onPatch({ mods });
  };
  const valid = (i: number, key: "source" | "target", value: string) =>
    validModulationRoutes(
      p.mods.map((r, j) => (j === i ? { ...r, [key]: value } : r)),
    ).length === p.mods.length;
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
          return (
            <section key={index} className="module lfo-module">
              <div className="module-title">
                <h3>
                  <Waves size={14} /> LFO {index + 1}
                </h3>
                <span className="module-index">
                  {l.sync
                    ? (SYNC_DIVISIONS.find((d) => d.value === l.division)
                        ?.label ?? `${l.division} beats`)
                    : `${l.rate.toFixed(2)} Hz`}
                </span>
              </div>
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
                {(["shape", "mode", "sync", "polarity", ...(l.sync ? ["division"] : []), ...((l.shape === "random" || l.shape === "smooth") && l.mode !== "free" && l.mode !== "hold" ? ["randomRepeat"] : [])] as LfoField[]).map(
                  (key) => control(lfoId(index, key), LFO_FIELDS[key].label),
                )}
              </div>
              <div className="knob-grid mod-knob-grid">
                {(
                  [
                    ...(l.sync ? [] : ["rate"]),
                    "depth",
                    "phase",
                    "delay",
                    "fade",
                    "fadeOut",
                    "skew",
                    "slew",
                    "pulseWidth",
                  ] as LfoField[]
                ).map((key) =>
                  control(lfoId(index, key), LFO_FIELDS[key].label),
                )}
              </div>
            </section>
          );
        })}
      </div>
      <div className="mod-source-grid">
        {[1, 2].map((index) => {
          const prefix = `modEnv${index}`,
            v = (suffix: string) => getParameter(p, prefix + suffix);
          return (
            <section className="module mod-envelope" key={prefix}>
              <div className="module-title">
                <h3>Mod envelope {index}</h3>
                <span className="module-index">ADSR</span>
              </div>
              <EnvelopeGraph
                kind="amp"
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
        </section>
      </div>
      <section className="module matrix-module">
        <div className="module-title">
          <h3>
            <SlidersHorizontal size={14} /> Modulation matrix
          </h3>
          <span className="module-index">{p.mods.length} / 24 ROUTES</span>
        </div>
        <p className="mod-scope-hint">
          Stimmenparameter folgen ihrer eigenen Note. Track-FX folgen der
          zuletzt gehaltenen Note, danach ihrem Release; die LFOs laufen durch
          den Effekt-Ausklang weiter. „Anschlag“ schaltet beim nächsten
          Note-On/Step. Neue Stimmen-Ziele greifen ab der nächsten Note.
          Rückkopplungen zwischen Modulationsgeneratoren sind gesperrt.
          Regler-Ring: theoretischer Modulationsbereich einschließlich
          abhängiger Generatoren und möglicher FX-Umschaltungen;
          Phasenkorrelationen können den tatsächlich erreichten Bereich
          einschränken. Punkt: zuletzt gemeldeter DSP-Wert, ohne Live-Daten der
          Basiswert.
        </p>
        <div className="matrix-heading">
          <span>SOURCE</span>
          <span />
          <span>CATEGORY</span>
          <span>PARAMETER</span>
          <span>CURVE</span>
          <span>AMOUNT</span>
          <span />
        </div>
        {p.mods.map((r, i) => (
          <div key={i} className="matrix-row">
            <Select
              label={`Route ${i + 1} source`}
              value={r.source}
              onChange={(v) => change(i, "source", v)}
            >
              {[...new Set(Object.values(MOD_SOURCES).map((s) => s.group))].map(
                (group) => (
                  <optgroup key={group} label={group}>
                    {Object.entries(MOD_SOURCES)
                      .filter(([, s]) => s.group === group)
                      .map(([id, s]) => (
                        <option
                          key={id}
                          value={id}
                          disabled={!valid(i, "source", id)}
                        >
                          {s.label}
                        </option>
                      ))}
                  </optgroup>
                ),
              )}
            </Select>
            <span className="route-arrow">→</span>
            <MatrixDestination route={r} index={i} destinations={destinations}
              valid={(id) => valid(i, "target", id)} onChange={(id) => {
                if (id === r.target || !valid(i, "target", id)) return;
                onCheckpoint();
                change(i, "target", id);
              }} />
            <Select
              label={`Route ${i + 1} curve`}
              value={r.curve ?? "linear"}
              onChange={(v) => change(i, "curve", v)}
            >
              {MOD_CURVES.map((curve) => (
                <option key={curve} value={curve}>
                  {curve}
                </option>
              ))}
            </Select>
            <label className="mod-amount">
              <input
                type="range"
                min="-1"
                max="1"
                step=".01"
                aria-label={`Route ${i + 1} amount`}
                value={r.amount}
                onPointerDown={onCheckpoint}
                onChange={(e) => change(i, "amount", +e.target.value)}
              />
              <output>
                {r.amount > 0 ? "+" : ""}
                {Math.round(r.amount * 100)}%
              </output>
            </label>
            <IconButton
              label={`Route ${i + 1} löschen`}
              onClick={() =>
                onPatch({ mods: p.mods.filter((_, j) => i !== j) })
              }
            >
              <X size={13} />
            </IconButton>
          </div>
        ))}
        {p.mods.length < 24 && (
          <button
            className="add-route"
            onClick={() => {
              const mods = appendModulation(p.mods, "cutoff" as ModTarget, "lfo1" as ModSource, 0);
              if (!mods) return;
              onCheckpoint();
              onPatch({ mods });
            }}
          >
            + Modulation route
          </button>
        )}
      </section>
    </div>
  );
}
