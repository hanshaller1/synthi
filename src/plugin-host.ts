import { useSyncExternalStore } from "react";
import { compareVersions, MASTER_RESONATOR_ID, PLUGIN_USES, validatePluginModule } from "./plugin-api";
import type { PhasePluginModule, PluginManifest, PluginUse } from "./plugin-api";
import { registerPluginParameters } from "./plugin-parameters";
import { readStored, writeStored } from "./storage";

/**
 * Effect plugins (PLUGINS.md): modules shipped with the app and modules read
 * from a local folder, with assignments for Track FX, sends and the sample
 * editor. The folder handle and assignments are kept in IndexedDB.
 */
type Context = BaseAudioContext;
export type PluginFileStatus = {
  /** Path relative to the app or the chosen folder. */
  file: string;
  source: "bundled" | "folder";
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
  /** The chosen folder is searched. Off: only the shipped plugins load. */
  folderEnabled: boolean;
  loading: boolean;
  loadingBundled: boolean;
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

const FOLDER_KEY = "pluginFolder", ASSIGNMENTS_KEY = "pluginAssignments", FOLDER_ENABLED_KEY = "pluginFolderEnabled";
const OFFERED_USES = PLUGIN_USES.filter((use): use is PluginAssignment => use !== "master");
const supported = typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function" && window.isSecureContext;

let state: PluginHostState = { supported, permission: "none", folderEnabled: true, loading: false, loadingBundled: false, files: [], folders: [], plugins: {}, assignments: {} };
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
export const loadedPlugin = (id: string): LoadedPlugin | undefined => Object.hasOwn(state.plugins, id) ? state.plugins[id] : undefined;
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
let starting = true;
let assignmentsReady: Promise<void> | undefined;
let savedAssignments: Record<string, PluginAssignment[]> = {};

function restoreAssignments() {
  assignmentsReady ??= readStored<unknown>(ASSIGNMENTS_KEY).catch(() => undefined).then((stored) => {
    savedAssignments = readAssignments(stored);
    update({ assignments: savedAssignments });
  });
  return assignmentsReady;
}

/** Starts both sources once. The remembered folder still needs permission. */
export function startPluginHost() {
  started ??= Promise.all([loadBundledPlugins(), restorePluginFolder()]).then(() => {
    starting = false;
    if (!state.loading && Object.keys(state.plugins).length) saveAssignments(state.assignments);
  });
  return started;
}

async function restorePluginFolder() {
  if (!supported || handle) return;
  try {
    const [stored, enabled] = await Promise.all([readStored<DirectoryHandle>(FOLDER_KEY), readStored<boolean>(FOLDER_ENABLED_KEY).catch(() => undefined)]);
    if (enabled === false) update({ folderEnabled: false });
    if (!stored || handle) return;
    const permission = await stored.queryPermission?.({ mode: "read" }) ?? "prompt";
    if (handle) return;
    handle = stored;
    update({ folder: stored.name, permission });
    if (permission === "granted" && state.folderEnabled) await reloadPlugins();
  } catch (error) {
    update({ message: `Plugin-Ordner konnte nicht geöffnet werden: ${(error as Error).message}` });
  }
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
    if (handle !== chosen) return;
    // Without storage the folder still loads now; only the next start asks again.
    await writeStored(FOLDER_KEY, chosen).catch(() => {
      if (handle === chosen) update({ message: "Der Ordner konnte nicht im Browser gemerkt werden; beim nächsten Start erneut wählen." });
    });
  } catch (error) {
    if ((error as Error).name !== "AbortError") update({ message: `Ordnerwahl fehlgeschlagen: ${(error as Error).message}` });
  }
}

/** Asks the browser again for the remembered folder (user gesture). */
export async function grantPluginFolder() {
  const folder = handle;
  if (!folder) return;
  const permission = await folder.requestPermission?.({ mode: "read" }) ?? "granted";
  if (handle !== folder) return;
  update({ permission });
  if (permission === "granted") await reloadPlugins();
}

/** Switches the search of the chosen folder on or off (remembered in the
 * browser). Off drops the folder's plugins, so each shipped one appears once. */
export async function setPluginFolderEnabled(enabled: boolean) {
  if (state.folderEnabled === enabled) return;
  update({ folderEnabled: enabled });
  void writeStored(FOLDER_ENABLED_KEY, enabled).catch(() => {});
  if (enabled) {
    if (handle && state.permission === "granted") await reloadPlugins();
    return;
  }
  folderScan = { entries: [], folders: [] };
  publishPlugins({});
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

type PluginEntry = { status: PluginFileStatus; plugin?: LoadedPlugin };
type FolderScan = { entries: PluginEntry[]; folders: PluginFolder[] };
let folderScan: FolderScan = { entries: [], folders: [] };
let bundledEntries: PluginEntry[] = [];

async function loadPlugin(file: Omit<PluginFileStatus, "state">, readText: () => Promise<string>): Promise<PluginEntry> {
  const status: PluginFileStatus = { ...file, state: "error" };
  try {
    const text = await readText();
    const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
    let loaded: unknown;
    try { loaded = await import(/* @vite-ignore */ url); } finally { URL.revokeObjectURL(url); }
    const result = validatePluginModule(loaded);
    if (!result.ok) {
      const { id, name, version } = result.manifest ?? {};
      return { status: { ...status, state: result.incompatible ? "incompatible" : "error", error: result.error, id, name, version } };
    }
    const { manifest } = result.module;
    const number = ++serial;
    const plugin: LoadedPlugin = {
      module: result.module, manifest, serial: number, file: status.file,
      processor: `phasefx-${manifest.id}-${manifest.version.replace(/[^\w]/g, "_")}-${number}`,
    };
    return { status: { ...status, state: "loaded", id: manifest.id, name: manifest.name, version: manifest.version }, plugin };
  } catch (error) {
    return { status: { ...status, error: (error as Error)?.message || String(error) } };
  }
}

async function scanPluginFolder(folder: DirectoryHandle): Promise<FolderScan> {
  const found = await findPluginFiles(folder);
  const entries: PluginEntry[] = [];
  for (const { file, path, project } of found.entries) {
    entries.push(await loadPlugin({ file: path, project, source: "folder" }, async () => (await file.getFile()).text()));
  }
  return { entries, folders: found.folders };
}

type BundledFile = { file: string; project: string };
function isBundledFile(entry: unknown): entry is BundledFile {
  return !!entry && typeof entry === "object" && "file" in entry && typeof entry.file === "string"
    && PLUGIN_FILE.test(entry.file) && !/[\\/]/.test(entry.file) && "project" in entry && typeof entry.project === "string";
}

async function scanBundledPlugins(): Promise<PluginEntry[]> {
  const indexUrl = new URL("phasefx/index.json", document.baseURI);
  if (indexUrl.protocol === "file:") return [];
  let files: BundledFile[];
  try {
    const response = await fetch(indexUrl, { mode: "same-origin" });
    if (!response.ok) return [];
    const index = await response.json() as { files?: unknown } | null;
    files = Array.isArray(index?.files) ? index.files.filter(isBundledFile) : [];
  } catch {
    return [];
  }

  const entries: PluginEntry[] = [];
  let next = 0;
  async function loadFiles() {
    while (next < files.length) {
      const position = next++;
      const { file, project } = files[position];
      entries[position] = await loadPlugin({ file: `phasefx/${file}`, project, source: "bundled" }, async () => {
        const response = await fetch(new URL(encodeURIComponent(file), indexUrl), { mode: "same-origin" });
        if (!response.ok) throw new Error(`Plugin-Datei konnte nicht geladen werden (HTTP ${response.status}).`);
        return response.text();
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, files.length) }, loadFiles));
  return entries;
}

async function loadBundledPlugins() {
  update({ loadingBundled: true });
  [bundledEntries] = await Promise.all([scanBundledPlugins(), restoreAssignments()]);
  if (bundledEntries.length) publishPlugins({ loadingBundled: false });
  else update({ loadingBundled: false });
}

/** A reload asked for while one runs (another folder chosen): it runs once
 * the current scan ends, and that scan's result is dropped. */
let reloadAgain = false;
/** Reads every `*.phasefx.js` of the folder (and of its projects) again. */
export async function reloadPlugins() {
  if (!handle || !state.folderEnabled) return;
  if (state.loading) { reloadAgain = true; return; }
  update({ loading: true, message: undefined });
  await restoreAssignments();
  for (;;) {
    reloadAgain = false;
    const folder: DirectoryHandle | undefined = handle;
    if (!folder) { update({ loading: false }); return; }
    let scanned: FolderScan | undefined, failure: unknown;
    try { scanned = await scanPluginFolder(folder); } catch (error) { failure = error; }
    // Another folder was chosen meanwhile: its plugins, not these.
    if (reloadAgain || handle !== folder) continue;
    // The folder search was switched off meanwhile: keep only the shipped plugins.
    if (!state.folderEnabled) { update({ loading: false }); return; }
    if (!scanned) {
      publishPlugins({ loading: false, message: `Plugin-Ordner konnte nicht gelesen werden: ${(failure as Error).message}` });
      return;
    }
    folderScan = scanned;
    publishPlugins({ loading: false });
    return;
  }
}
function publishPlugins(next: Partial<Pick<PluginHostState, "loading" | "loadingBundled" | "message">>) {
  // The folder comes first, so an equal version keeps the local copy.
  const entries = [...folderScan.entries, ...bundledEntries];
  const winners = new Map<string, { plugin: LoadedPlugin; status: PluginFileStatus }>();
  for (const { status, plugin } of entries) {
    if (!plugin) continue;
    const { id, version } = plugin.manifest;
    const other = winners.get(id);
    if (!other || compareVersions(version, other.plugin.manifest.version) > 0) winners.set(id, { plugin, status });
  }
  const files = entries.flatMap(({ status, plugin }): PluginFileStatus[] => {
    const winner = plugin && winners.get(plugin.manifest.id);
    if (!winner || winner.plugin === plugin) return [status];
    // The same version in the chosen folder: the shipped copy is no news.
    if (status.source === "bundled" && winner.status.source === "folder"
      && compareVersions(plugin.manifest.version, winner.plugin.manifest.version) === 0) return [];
    const source = winner.status.source === "folder" ? "gewählter Ordner" : "mitgeliefert";
    return [{ ...status, state: "duplicate", error: `ID schon geladen aus ${winner.status.file} (${source}, v${winner.plugin.manifest.version}).` }];
  });
  const plugins = Object.fromEntries([...winners].map(([id, { plugin }]) => [id, plugin]));
  const assignments = { ...savedAssignments };
  delete assignments[MASTER_RESONATOR_ID];
  for (const plugin of Object.values(plugins)) {
    const { manifest } = plugin;
    if (loadedPlugin(manifest.id) !== plugin) registerPluginParameters(manifest);
    if (manifest.id === MASTER_RESONATOR_ID) continue;
    const places = Object.hasOwn(assignments, manifest.id) ? assignments[manifest.id] : manifest.uses.filter(offeredUse);
    assignments[manifest.id] = places.filter(place => canAssignPlugin(manifest, place));
  }
  update({ ...next, files, folders: folderScan.folders, plugins, assignments });
  // A provisional winner must not set defaults or discard saved places
  // before the other startup source has had a chance to supply its version.
  if (!starting && !state.loading) saveAssignments(assignments);
}

function saveAssignments(assignments: Record<string, PluginAssignment[]>) {
  savedAssignments = assignments;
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
  if (!plugin || id === MASTER_RESONATOR_ID || !canAssignPlugin(plugin.manifest, use)) return;
  const current = Object.hasOwn(savedAssignments, id) ? savedAssignments[id] : state.assignments[id] ?? [];
  const uses = OFFERED_USES.filter((u) => u === use ? offered : current.includes(u));
  const assignments = { ...state.assignments, [id]: uses.filter(place => canAssignPlugin(plugin.manifest, place)) };
  update({ assignments });
  saveAssignments({ ...savedAssignments, [id]: uses });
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
