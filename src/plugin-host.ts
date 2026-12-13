import { useSyncExternalStore } from "react";
import { compareVersions, MASTER_RESONATOR_ID, PLUGIN_USES, validatePluginModule } from "./plugin-api";
import type { PhasePluginModule, PluginManifest, PluginUse } from "./plugin-api";
import { registerPluginParameters } from "./plugin-parameters";
import { readStored, writeStored } from "./storage";

/**
 * Effect plugins (PLUGINS.md): the folder the user picked, the plugins loaded
 * from it and where each is offered (Track FX, sends, sample editor). The folder
 * may hold the plugin files itself or be a folder of projects (such as
 * C:\Projekte): then every project's `phasefx` folder is read. Plugins stay
 * in the browser: the folder handle and the assignments are kept in
 * IndexedDB, the files are read locally, nothing is uploaded.
 */
type Context = BaseAudioContext;
export type PluginFileStatus = {
  /** Path inside the chosen folder, e.g. `locate-echo/phasefx/x.phasefx.js`. */
  file: string;
  /** The project whose `phasefx` folder holds it; none for files directly
   * in the chosen folder. */
  project?: string;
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
/** The master resonator has a fixed slot. */
export type PluginAssignment = Exclude<PluginUse, "master">;
/** A `phasefx` folder found in the chosen folder and how many plugin files
 * it holds. */
export type PluginFolder = { path: string; project?: string; files: number };
export type PluginHostState = {
  /** The browser offers the File System Access API (Chrome/Edge desktop). */
  supported: boolean;
  folder?: string;
  /** none: no folder chosen; prompt: the browser asks again (button). */
  permission: "none" | "granted" | "prompt" | "denied";
  loading: boolean;
  files: PluginFileStatus[];
  /** The `phasefx` folders found, with the chosen folder itself first when
   * it holds plugin files. */
  folders: PluginFolder[];
  plugins: Record<string, LoadedPlugin>;
  /** Plugin id → every place it is offered (none: not offered). */
  assignments: Record<string, PluginAssignment[]>;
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
const OFFERED_USES = PLUGIN_USES.filter((use): use is PluginAssignment => use !== "master");
const supported = typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function" && window.isSecureContext;

let state: PluginHostState = { supported, permission: "none", loading: false, files: [], folders: [], plugins: {}, assignments: {} };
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
/** Only declared sample tools know how to play a source. Ordinary effects
 * remain freely assignable across Track FX and sends. */
export function canAssignPlugin(manifest: PluginManifest, place: PluginAssignment) {
  if (place === "sample") return manifest.uses.includes("sample");
  return !manifest.uses.includes("sample") || manifest.uses.some(use => use !== "sample" && use !== "master");
}
export const pluginsFor = (slot: PluginAssignment) =>
  Object.values(state.plugins).filter((plugin) => state.assignments[plugin.manifest.id]?.includes(slot));
const offeredUse = (use: unknown): use is PluginAssignment => (OFFERED_USES as readonly unknown[]).includes(use);
/** Stored assignments: older versions kept one place per plugin ("" none). */
function readAssignments(stored: unknown): Record<string, PluginAssignment[]> {
  if (!stored || typeof stored !== "object") return {};
  return Object.fromEntries(Object.entries(stored as Record<string, unknown>).map(([id, uses]) =>
    [id, [...new Set((Array.isArray(uses) ? uses : [uses]).filter(offeredUse))]]));
}

let started: Promise<void> | undefined;
/** Restores the folder at start. Loads only if the browser still grants
 * access; otherwise the settings offer a button (user gesture). */
export function startPluginHost() {
  started ??= (async () => {
    try {
      const [stored, assignments] = await Promise.all([readStored<DirectoryHandle>(FOLDER_KEY), readStored<unknown>(ASSIGNMENTS_KEY)]);
      update({ assignments: readAssignments(assignments) });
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

const PLUGIN_FILE = /\.phasefx\.js$/i;
const pluginFiles = async (folder: DirectoryHandle) => {
  const found: FileSystemFileHandle[] = [];
  for await (const entry of folder.values())
    if (entry.kind === "file" && PLUGIN_FILE.test(entry.name)) found.push(entry as FileSystemFileHandle);
  return found.sort((a, b) => a.name.localeCompare(b.name));
};
/** The plugin files of the chosen folder: those in it, in its own `phasefx`
 * folder, and in the `phasefx` folder at the root of each folder in it (a
 * folder of projects). Only these levels are read, never deeper. */
async function findPluginFiles(root: DirectoryHandle) {
  const entries: { file: FileSystemFileHandle; path: string; project?: string }[] = [];
  const folders: PluginFolder[] = [];
  const take = (files: FileSystemFileHandle[], prefix: string, project?: string) => {
    for (const file of files) entries.push({ file, path: prefix + file.name, project });
  };
  const direct = await pluginFiles(root);
  if (direct.length) { folders.push({ path: root.name, files: direct.length }); take(direct, ""); }
  const children: DirectoryHandle[] = [];
  for await (const entry of root.values())
    if (entry.kind === "directory" && !entry.name.startsWith(".") && entry.name !== "node_modules") children.push(entry as DirectoryHandle);
  children.sort((a, b) => a.name.localeCompare(b.name));
  for (const child of children) {
    // The chosen folder is a project (its own phasefx) or holds projects.
    const own = child.name.toLowerCase() === "phasefx";
    try {
      const phasefx = own ? child : await child.getDirectoryHandle("phasefx") as DirectoryHandle;
      const files = await pluginFiles(phasefx);
      const project = own ? root.name : child.name;
      folders.push({ path: own ? `${child.name}` : `${child.name}/${phasefx.name}`, project, files: files.length });
      take(files, own ? `${child.name}/` : `${child.name}/${phasefx.name}/`, project);
    } catch { /* No phasefx folder there, or not readable. */ }
  }
  return { entries, folders };
}

/** Reads every `*.phasefx.js` of `folder` (and of its projects). */
async function scanPluginFolder(folder: DirectoryHandle) {
  const files: PluginFileStatus[] = [], plugins: Record<string, LoadedPlugin> = {};
  let folders: PluginFolder[] = [];
  const found = await findPluginFiles(folder);
  folders = found.folders;
  for (const { file: entry, path, project } of found.entries) {
    const status: PluginFileStatus = { file: path, project, state: "error" };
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
        if (previous) Object.assign(previous, { state: "duplicate", error: `Neuere Version in ${path}.` });
      }
      const number = ++serial;
      plugins[manifest.id] = { module: result.module, manifest, serial: number, file: path, processor: `phasefx-${manifest.id}-${manifest.version.replace(/[^\w]/g, "_")}-${number}` };
      status.state = "loaded";
    } catch (error) {
      status.error = (error as Error).message || String(error);
    }
  }
  return { files, folders, plugins };
}
/** A reload asked for while one runs (another folder chosen): it runs once
 * the current scan ends, and that scan's result is dropped. */
let reloadAgain = false;
/** Reads every `*.phasefx.js` of the folder (and of its projects) again. */
export async function reloadPlugins() {
  if (!handle) return;
  if (state.loading) { reloadAgain = true; return; }
  update({ loading: true, message: undefined });
  for (;;) {
    reloadAgain = false;
    const folder: DirectoryHandle | undefined = handle;
    if (!folder) { update({ loading: false }); return; }
    let scanned: Awaited<ReturnType<typeof scanPluginFolder>> | undefined, failure: unknown;
    try { scanned = await scanPluginFolder(folder); } catch (error) { failure = error; }
    // Another folder was chosen meanwhile: its plugins, not these.
    if (reloadAgain || handle !== folder) continue;
    if (!scanned) {
      update({ loading: false, message: `Plugin-Ordner konnte nicht gelesen werden: ${(failure as Error).message}` });
      return;
    }
    publishPlugins(scanned);
    return;
  }
}
function publishPlugins({ files, folders, plugins }: Awaited<ReturnType<typeof scanPluginFolder>>) {
  const assignments = { ...state.assignments };
  for (const { manifest } of Object.values(plugins)) {
    registerPluginParameters(manifest);
    // The resonator has its fixed slot in the master, not in Track FX.
    if (manifest.id === MASTER_RESONATOR_ID) continue;
    // Keep user choices across reloads, even an empty list. A different
    // version of the same plugin may no longer support a placement.
    const places = assignments[manifest.id] ?? manifest.uses.filter(offeredUse);
    assignments[manifest.id] = places.filter(place => canAssignPlugin(manifest, place));
  }
  update({ loading: false, files, folders, plugins, assignments });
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

/** Offers a plugin in a place, or no longer. */
export function setPluginAssignment(id: string, use: PluginAssignment, offered: boolean) {
  const plugin = loadedPlugin(id);
  if (!plugin || !canAssignPlugin(plugin.manifest, use)) return;
  const current = state.assignments[id] ?? [];
  const uses = OFFERED_USES.filter((u) => u === use ? offered : current.includes(u));
  const assignments = { ...state.assignments, [id]: uses };
  update({ assignments });
  void writeStored(ASSIGNMENTS_KEY, assignments).catch(() => {});
}

// Worklet code per audio context: registered once per plugin load, also in
// OfflineAudioContext. The host-chosen name avoids clashes after a reload.
const worklets = new WeakMap<Context, Map<string, Promise<void>>>();
const ready = new WeakMap<Context, Set<string>>();
/** Worklets whose module failed to load. The failure stays cached: every
 * update of a slot asks again (readyPlugin), and trying each time would loop.
 * Only `retry`, an action of the user, loads such a module once more. */
const failures = new WeakMap<Context, Set<string>>();
function addWorklet(context: Context, plugin: LoadedPlugin, retry = false) {
  let modules = worklets.get(context);
  if (!modules) worklets.set(context, (modules = new Map()));
  const cached = modules.get(plugin.processor);
  if (cached && !(retry && failures.get(context)?.delete(plugin.processor))) return cached;
  const url = URL.createObjectURL(new Blob([`const PHASEFX_PROCESSOR = ${JSON.stringify(plugin.processor)};\n`, plugin.module.worklet], { type: "text/javascript" }));
  const pending = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url)).then(() => {
    let names = ready.get(context);
    if (!names) ready.set(context, (names = new Set()));
    names.add(plugin.processor);
  });
  modules.set(plugin.processor, pending);
  void pending.then(() => { for (const listener of listeners) listener(); }, (error) => {
    let failed = failures.get(context);
    if (!failed) failures.set(context, (failed = new Set()));
    failed.add(plugin.processor);
    console.error(`Plugin ${plugin.manifest.id}: Worklet konnte nicht geladen werden`, error);
    update({ message: `${plugin.manifest.name}: Worklet konnte nicht geladen werden (${(error as Error).message}).` });
  });
  return pending;
}
/** Registers the worklets of the given (or all loaded) plugins in a context;
 * returns the ids whose worklet failed to load there (they stay on bypass).
 * `retry` tries modules again that failed earlier in this context. */
export async function preparePluginWorklets(context: Context, ids?: Iterable<string>, retry = false): Promise<string[]> {
  const wanted = ids ? [...ids].map(loadedPlugin).filter((p): p is LoadedPlugin => !!p) : Object.values(state.plugins);
  if (!context.audioWorklet) return [];
  const failed: string[] = [];
  await Promise.all(wanted.map((plugin) => addWorklet(context, plugin, retry).catch(() => { failed.push(plugin.manifest.id); })));
  return failed;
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
