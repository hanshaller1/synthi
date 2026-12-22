import type { ReactNode } from "react";
import { Download, Trash2, Upload } from "lucide-react";
import { IconButton, Select } from "./components";
import { ListStepper } from "./machine-ui";
import type { Param, Patch } from "./model";
import { OWN_PREFIX } from "./project-samples";
import type { WavetableMenu } from "./sample-actions";
import { WAVETABLE_RECIPES } from "./wavetable-recipes";

/** Option values of the wavetables that are computed from an engine's sound. */
const RECIPE_PREFIX = "recipe:";

const ownTable = (p: Patch, { own }: WavetableMenu) => p.wtTable ? own.find(({ audio }) => audio === p.wtTable) : undefined;

/** The menu of the engines that play own wavetables: the project's own ones,
 * the built-in ones (`children` with their `values`) and those computed from
 * PHASE engines. */
export function WavetableSelect({ patch: p, wavetables, values, current, onBuiltIn, lockParameterId, children }: {
  patch: Patch; wavetables: WavetableMenu; values: readonly string[];
  /** The built-in one that plays while no own one is chosen. */
  current: string;
  onBuiltIn: (value: string) => void; lockParameterId?: Param; children: ReactNode;
}) {
  const own = ownTable(p, wavetables);
  const value = wavetables.computing ? "computing" : !p.wtTable ? current : own ? OWN_PREFIX + own.audio : "uploaded";
  const pick = (value: string) => {
    if (value.startsWith(RECIPE_PREFIX)) { wavetables.onRecipe(value.slice(RECIPE_PREFIX.length)); return; }
    if (value.startsWith(OWN_PREFIX)) {
      const table = wavetables.own.find(({ audio }) => OWN_PREFIX + audio === value);
      if (table) wavetables.onPick(table);
      return;
    }
    if (!values.includes(value)) return;
    wavetables.cancel();
    onBuiltIn(value);
  };
  return <ListStepper label="Wavetable" values={[...wavetables.own.map(({ audio }) => OWN_PREFIX + audio), ...values]}
    current={value} pending={wavetables.pending} onPick={pick}>
    <Select label="Wavetable auswählen" lockParameterId={lockParameterId} hasLockLabel={!!lockParameterId} value={value} onChange={pick}>
      {wavetables.computing && <option value="computing">{wavetables.computing} · wird berechnet …</option>}
      {wavetables.own.length > 0 && <optgroup label="Eigene">
        {wavetables.own.map(({ audio, name }) => <option key={audio} value={OWN_PREFIX + audio}>{name}</option>)}
      </optgroup>}
      {p.wtTable && !own && <option value="uploaded">Imported · {p.wtTableName}</option>}
      {children}
      <optgroup label="Aus PHASE-Engines berechnen">
        {WAVETABLE_RECIPES.map(({ id, name }) => <option value={RECIPE_PREFIX + id} key={id}>{name}</option>)}
      </optgroup>
    </Select>
  </ListStepper>;
}

/** Import, generator, export and removal of own wavetables. */
export function WavetableTools({ patch: p, wavetables }: { patch: Patch; wavetables: WavetableMenu }) {
  const own = ownTable(p, wavetables);
  return <div className="source-sample-tools">
    <label className="small-button upload" tabIndex={0} role="button" title="Wavetables als WAV laden: 2048 Samples je Welle, wie sie Serum, Vital oder Hive schreiben"
      onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); event.currentTarget.querySelector("input")?.click(); } }}>
      <Upload size={12} /> Import table
      <input type="file" multiple accept=".wav,audio/wav" onChange={(event) => {
        const files = [...(event.currentTarget.files ?? [])];
        event.currentTarget.value = "";
        if (files.length) wavetables.onImport(files);
      }} />
    </label>
    <button type="button" className="small-button" title="Aus dem Klang eines Tracks eine eigene Wavetable machen" onClick={wavetables.onCreate}>ERZEUGEN</button>
    {p.wtTable && <IconButton label={`„${own?.name ?? p.wtTableName}“ als WAV sichern`}
      onClick={() => wavetables.onExport({ audio: p.wtTable!, name: own?.name ?? p.wtTableName })}><Download size={12} /></IconButton>}
    {own && <IconButton label={`„${own.name}“ aus dem Menü entfernen`} onClick={() => wavetables.onRemove(own)}><Trash2 size={12} /></IconButton>}
  </div>;
}
