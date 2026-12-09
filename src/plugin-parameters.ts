import type { PluginManifest, PluginParameter } from "./plugin-api";
import type { ParameterMeta } from "./parameter-spec";

/**
 * Parameters of effect plugins: `plugin.<id>.<key>`. They join the parameter
 * tables (PARAMS, PARAMETER_REGISTRY, MOD_TARGETS, LOCK_PARAMS, …) at run
 * time. Each table registers a sink here; this module imports no table, so
 * model.ts can register ids while it sanitizes loaded data.
 *
 * An id seen in a project before its plugin loaded (or of a missing plugin)
 * gets a placeholder entry: unbounded, so stored values, step locks and routes
 * survive sanitizing and autosave unchanged. Loading the plugin replaces the
 * placeholders of its parameters with the manifest's.
 */
export const PLUGIN_PARAMETER = /^plugin\.([a-z][a-z0-9-]{1,40})\.([A-Za-z][A-Za-z0-9_]{0,40})$/;
export type PluginParam = `plugin.${string}`;
export const isPluginParameterId = (id: string): id is PluginParam => PLUGIN_PARAMETER.test(id);
export function splitPluginParameter(id: string) {
  const match = PLUGIN_PARAMETER.exec(id);
  return match ? { plugin: match[1], key: match[2] } : undefined;
}
export const pluginParameterId = (plugin: string, key: string) => `plugin.${plugin}.${key}` as PluginParam;

export type PluginParameterMeta = ParameterMeta & {
  plugin: string;
  /** Version of the loaded plugin; absent for a placeholder. */
  version?: string;
  placeholder: boolean;
  log?: boolean;
  unit?: PluginParameter["unit"];
  step?: number;
  button?: boolean;
};

type Sink = (id: PluginParam, meta: PluginParameterMeta) => void;
const sinks: Sink[] = [];
const metas = new Map<PluginParam, PluginParameterMeta>();
let revision = 0;
const listeners = new Set<() => void>();

/** A table follows plugin parameters; entries defined earlier are replayed. */
export function addPluginParameterSink(sink: Sink) {
  sinks.push(sink);
  for (const [id, meta] of metas) sink(id, meta);
}
function define(id: PluginParam, meta: PluginParameterMeta) {
  metas.set(id, meta);
  for (const sink of sinks) sink(id, meta);
}
export const pluginParameterMeta = (id: string) => metas.get(id as PluginParam);

/** Makes sure a plugin id is known to every table (placeholder if needed). */
export function ensurePluginParameter(id: string): boolean {
  if (metas.has(id as PluginParam)) return true;
  const parts = splitPluginParameter(id);
  if (!parts) return false;
  define(id as PluginParam, {
    label: `${parts.plugin} · ${parts.key} (Plugin fehlt)`, group: `Plugin · ${parts.plugin}`,
    trigger: false, min: -1e9, max: 1e9, default: 0, scale: "linear", scope: "fx", key: parts.key,
    plugin: parts.plugin, placeholder: true,
  });
  bump();
  return true;
}

/** Registers the parameters of a loaded plugin, replacing placeholders. */
export function registerPluginParameters(manifest: PluginManifest) {
  for (const p of manifest.parameters)
    define(pluginParameterId(manifest.id, p.key), {
      label: p.label, group: `Plugin · ${manifest.name}`, trigger: !!p.event, min: p.min, max: p.max, default: p.default,
      scale: p.log ? "log" : "linear", scope: "fx", options: p.options, key: p.key, plugin: manifest.id,
      version: manifest.version, placeholder: false, log: p.log, unit: p.unit, step: p.step, button: p.button,
    });
  bump();
}

function bump() {
  revision++;
  for (const listener of listeners) listener();
}
/** For React (useSyncExternalStore): changes whenever entries change. */
export const pluginParameterRevision = () => revision;
export function subscribePluginParameters(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Clamps (and snaps to an option) like PHASE's own controls; placeholders
 * keep the value as stored. */
export function pluginValue(meta: PluginParameterMeta | undefined, value: number) {
  if (!meta || meta.placeholder) return value;
  let v = Math.max(meta.min, Math.min(meta.max, value));
  if (meta.options?.length) v = meta.options.reduce((best, o) => Math.abs(o.value - v) < Math.abs(best - v) ? o.value : best, meta.options[0].value);
  return v;
}
