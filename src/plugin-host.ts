import { useSyncExternalStore } from "react";
import { compareVersions, MASTER_RESONATOR_ID, PLUGIN_USES, validatePluginModule } from "./plugin-api";
import type { PhasePluginModule, PluginManifest, PluginTrackUse, PluginUse } from "./plugin-api";
import { registerPluginParameters } from "./plugin-parameters";
import { readStored, writeStored } from "./storage";

/**
 * Effect plugins (PLUGINS.md): the folder the user picked, the plugins loaded
 * from it and their assignment to a Track FX type. Plugins stay in the
 * browser: the folder handle and the assignments are kept in IndexedDB, the
 * files are read locally, nothing is uploaded.
 */
type Context = BaseAudioContext;
export type PluginFileStatus = {
  file: string;
  state: "loaded" | "error" | "incompatible" | "duplicate";
  id?: string;
  name?: string;
  version?: string;
  error?: string;
};
export type LoadedPlugin = {
  module: PhasePluginModule;
  manifest: PluginManifest;
  /** Distinguishes reloads of the same version (new worklet name). */
  serial: number;
  processor: string;
  file: string;
};
/** Where a plugin is offered: a Track FX type or the master's sends. */
export type PluginAssignment = PluginTrackUse | "send" | "";
export type PluginHostState = {
  /** The browser offers the File System Access API (Chrome/Edge desktop). */
  supported: boolean;
  folder?: string;
  /** none: no folder chosen; prompt: the browser asks again (button). */
  permission: "none" | "granted" | "prompt" | "denied";
  loading: boolean;
  files: PluginFileStatus[];
  plugins: Record<string, LoadedPlugin>;
  assignments: Record<string, PluginAssignment>;
  message?: string;
};

type PermissionMode = { mode: "read" };
type DirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission?(options: PermissionMode): Promise<PermissionState>;
  requestPermission?(options: PermissionMode): Promise<PermissionState>;
  values(): AsyncIterable<FileSystemHandle>;
};
type PickerWindow = Window & { showDirectoryPicker?: (options?: { id?: string; mode?: "read" }) => Promise<DirectoryHandle> };

const FOLDER_KEY = "pluginFolder", ASSIGNMENTS_KEY = "pluginAssignments";
const OFFERED_USES = PLUGIN_USES.filter((use): use is PluginTrackUse | "send" => use !== "master");
const supported = typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function" && window.isSecureContext;

let state: PluginHostState = { supported, permission: "none", loading: false, files: [], plugins: {}, assignments: {} };
let handle: DirectoryHandle | undefined;
let serial = 0;
const listeners = new Set<() => void>();
function update(next: Partial<PluginHostState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
export const pluginHostState = () => state;
/** Called whenever plugins, assignments or worklet readiness change. */
export function subscribePlugins(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const usePluginHost = () => useSyncExternalStore(subscribePlugins, pluginHostState);
export const loadedPlugin = (id: string): LoadedPlugin | undefined => state.plugins[id];
/** Loaded plugins offered in the mode menu of a Track FX type, or for the
 * master's sends. */
export const pluginsFor = (slot: PluginTrackUse | "send") =>
  Object.values(state.plugins).filter((plugin) => state.assignments[plugin.manifest.id] === slot);

let started: Promise<void> | undefined;
/** Restores the folder at start. Loads only if the browser still grants
 * access; otherwise the settings offer a button (user gesture). */
export function startPluginHost() {
  started ??= (async () => {
    try {
      const [stored, assignments] = await Promise.all([readStored<DirectoryHandle>(FOLDER_KEY), readStored<Record<string, PluginAssignment>>(ASSIGNMENTS_KEY)]);
      if (assignments && typeof assignments === "object")
        update({ assignments: Object.fromEntries(Object.entries(assignments).filter(([, use]) => use === "" || (OFFERED_USES as readonly string[]).includes(use))) });
      if (!stored || !supported) return;
      handle = stored;
      const permission = await stored.queryPermission?.({ mode: "read" }) ?? "prompt";
      update({ folder: stored.name, permission: permission === "granted" ? "granted" : permission === "denied" ? "denied" : "prompt" });
      if (permission === "granted") await reloadPlugins();
    } catch (error) {
      update({ message: `Plugin-Ordner konnte nicht geöffnet werden: ${(error as Error).message}` });
    }
  })();
  return started;
}

/** Folder dialog of the browser (user gesture). */
export async function choosePluginFolder() {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) return;
  try {
    const chosen = await picker.call(window, { id: "phase-plugins", mode: "read" });
    handle = chosen;
    update({ folder: chosen.name, permission: "granted", message: undefined });
    await reloadPlugins();
    // Without storage the folder still loads now; only the next start asks again.
    await writeStored(FOLDER_KEY, chosen).catch(() => update({ message: "Der Ordner konnte nicht im Browser gemerkt werden; beim nächsten Start erneut wählen." }));
  } catch (error) {
    if ((error as Error).name !== "AbortError") update({ message: `Ordnerwahl fehlgeschlagen: ${(error as Error).message}` });
  }
}

/** Asks the browser again for the remembered folder (user gesture). */
export async function grantPluginFolder() {
  if (!handle) return;
  const permission = await handle.requestPermission?.({ mode: "read" }) ?? "granted";
  update({ permission: permission === "granted" ? "granted" : permission === "denied" ? "denied" : "prompt" });
  if (permission === "granted") await reloadPlugins();
}

/** Reads every `*.phasefx.js` of the folder again. */
export async function reloadPlugins() {
  if (!handle || state.loading) return;
  update({ loading: true, message: undefined });
  const files: PluginFileStatus[] = [], plugins: Record<string, LoadedPlugin> = {};
  try {
    const entries: FileSystemFileHandle[] = [];
    for await (const entry of handle.values())
      if (entry.kind === "file" && entry.name.toLowerCase().endsWith(".phasefx.js")) entries.push(entry as FileSystemFileHandle);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const status: PluginFileStatus = { file: entry.name, state: "error" };
      files.push(status);
      try {
        const text = await (await entry.getFile()).text();
        const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
        let loaded: unknown;
        try { loaded = await import(/* @vite-ignore */ url); } finally { URL.revokeObjectURL(url); }
        const result = validatePluginModule(loaded);
        if (!result.ok) {
          Object.assign(status, { state: result.incompatible ? "incompatible" : "error", error: result.error, id: result.manifest?.id, name: result.manifest?.name, version: result.manifest?.version });
          continue;
        }
        const { manifest } = result.module;
        Object.assign(status, { id: manifest.id, name: manifest.name, version: manifest.version });
        const other = plugins[manifest.id];
        if (other && compareVersions(other.manifest.version, manifest.version) >= 0) {
          Object.assign(status, { state: "duplicate", error: `ID schon geladen aus ${other.file} (v${other.manifest.version}).` });
          continue;
        }
        if (other) {
          const previous = files.find((f) => f.file === other.file);
          if (previous) Object.assign(previous, { state: "duplicate", error: `Neuere Version in ${entry.name}.` });
        }
        const number = ++serial;
        plugins[manifest.id] = { module: result.module, manifest, serial: number, file: entry.name, processor: `phasefx-${manifest.id}-${manifest.version.replace(/[^\w]/g, "_")}-${number}` };
        status.state = "loaded";
      } catch (error) {
        status.error = (error as Error).message || String(error);
      }
    }
  } catch (error) {
    update({ loading: false, message: `Plugin-Ordner konnte nicht gelesen werden: ${(error as Error).message}` });
    return;
  }
  const assignments = { ...state.assignments };
  for (const { manifest } of Object.values(plugins)) {
    registerPluginParameters(manifest);
    // The resonator has its fixed slot in the master, not in Track FX.
    if (manifest.id === MASTER_RESONATOR_ID) continue;
    if (!(manifest.id in assignments)) assignments[manifest.id] = manifest.uses.find((use): use is PluginTrackUse | "send" => (OFFERED_USES as readonly PluginUse[]).includes(use)) ?? "";
  }
  update({ loading: false, files, plugins, assignments });
  void writeStored(ASSIGNMENTS_KEY, assignments).catch(() => {});
}

// Plugin instances created or released (the master slot), for the plugin
// window's monitor.
const instanceListeners = new Set<() => void>();
export function notifyPluginInstances() { for (const listener of instanceListeners) listener(); }
export function subscribePluginInstances(listener: () => void) {
  instanceListeners.add(listener);
  return () => { instanceListeners.delete(listener); };
}

export function setPluginAssignment(id: string, use: PluginAssignment) {
  const assignments = { ...state.assignments, [id]: use };
  update({ assignments });
  void writeStored(ASSIGNMENTS_KEY, assignments).catch(() => {});
}

// Worklet code per audio context: registered once per plugin load, also in
// OfflineAudioContext. The host-chosen name avoids clashes after a reload.
const worklets = new WeakMap<Context, Map<string, Promise<void>>>();
const ready = new WeakMap<Context, Set<string>>();
function addWorklet(context: Context, plugin: LoadedPlugin) {
  let modules = worklets.get(context);
  if (!modules) worklets.set(context, (modules = new Map()));
  const cached = modules.get(plugin.processor);
  if (cached) return cached;
  const url = URL.createObjectURL(new Blob([`const PHASEFX_PROCESSOR = ${JSON.stringify(plugin.processor)};\n`, plugin.module.worklet], { type: "text/javascript" }));
  const pending = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url)).then(() => {
    let names = ready.get(context);
    if (!names) ready.set(context, (names = new Set()));
    names.add(plugin.processor);
  });
  modules.set(plugin.processor, pending);
  void pending.then(() => { for (const listener of listeners) listener(); }, (error) => {
    console.error(`Plugin ${plugin.manifest.id}: Worklet konnte nicht geladen werden`, error);
    update({ message: `${plugin.manifest.name}: Worklet konnte nicht geladen werden (${(error as Error).message}).` });
  });
  return pending;
}
/** Registers the worklets of the given (or all loaded) plugins in a context. */
export async function preparePluginWorklets(context: Context, ids?: Iterable<string>) {
  const wanted = ids ? [...ids].map(loadedPlugin).filter((p): p is LoadedPlugin => !!p) : Object.values(state.plugins);
  if (!context.audioWorklet) return;
  await Promise.all(wanted.map((plugin) => addWorklet(context, plugin).catch(() => {})));
}
/** The loaded plugin, if its worklet is ready in this context; otherwise
 * starts registering it (subscribers hear when it is ready). */
export function readyPlugin(context: Context, id: string): LoadedPlugin | undefined {
  const plugin = loadedPlugin(id);
  if (!plugin || !context.audioWorklet) return undefined;
  if (ready.get(context)?.has(plugin.processor)) return plugin;
  void addWorklet(context, plugin).catch(() => {});
  return undefined;
}
