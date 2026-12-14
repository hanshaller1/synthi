import { useSyncExternalStore } from "react";
import { invalidateSampleSeconds } from "./sample-files";
import { readStored, updateStored } from "./storage";

export type SampleFolder = {
  id: string;
  name: string;
  permission: "granted" | "prompt" | "denied";
  files: number;
  dirs: number;
  scanned?: number;
  inside?: string;
  progress?: { files: number; dirs: number };
  unreadable?: number;
  error?: string;
};
export type SampleFoldersState = { supported: boolean; ready: boolean; folders: SampleFolder[]; message?: string };
/** One directory in the index, with its audio file names in natural order. */
export type SampleDir = { path: string; files: string[] };
export type SampleIndex = { dirs: SampleDir[] };

type ReadMode = { mode: "read" };
type AccessMode = ReadMode | { mode: "readwrite" };
export type DirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission?(options: AccessMode): Promise<PermissionState>;
  requestPermission?(options: AccessMode): Promise<PermissionState>;
  values(): AsyncIterable<FileSystemHandle>;
};
type PickerWindow = Window & { showDirectoryPicker?: (options: ReadMode & { id: string }) => Promise<DirectoryHandle> };
type StoredFolder = Pick<SampleFolder, "id" | "name" | "files" | "dirs" | "scanned" | "unreadable"> & { handle: DirectoryHandle };
type Scan = { id: string; reindex: boolean };
type ScanDir = SampleDir & { name: string; handle?: DirectoryHandle; children: ScanDir[] };

const FOLDERS = "sampleFolders";
const indexKey = (id: string) => `sample-index:${id}`;
const secondsKey = (id: string) => `${indexKey(id)}:seconds`;
const READ: ReadMode = { mode: "read" };
export const SAMPLE_AUDIO = /\.(wav|wave|aif|aiff|aifc|flac|mp3|ogg|oga|opus|m4a|aac)$/i;
const SKIP = new Set(["node_modules", "__macosx", "$recycle.bin", "system volume information"]);
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const supported = typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function" && window.isSecureContext;
const sessionMessage = "Die Ordner konnten nicht im Browser gemerkt werden und sind nur für diese Sitzung verfügbar.";

let state: SampleFoldersState = { supported, ready: false, folders: [] };
let records = new Map<string, StoredFolder>();
const sessionFolders = new Map<string, StoredFolder>();
const sessionIndexes = new Map<string, SampleIndex>();
const indexes = new Map<string, Promise<SampleIndex | undefined>>();
const directories = new Map<string, DirectoryHandle>();
const scans = new Map<string, Scan>();
const queue: Scan[] = [];
const removing = new Set<string>();
const listeners = new Set<() => void>();
let started: Promise<void> | undefined;
let channel: BroadcastChannel | undefined;
let storage = true;
let scanning = false;
let granting = false;
let indexGeneration = 0;
let localWrite = Promise.resolve();
let excludedDirectory: DirectoryHandle | undefined;
const rescan = new Set<string>();

function update(next: Partial<SampleFoldersState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
function setFolder(id: string, next: Partial<SampleFolder>) {
  if (records.has(id)) update({ folders: state.folders.map(folder => folder.id === id ? { ...folder, ...next } : folder) });
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const sampleFoldersState = () => state;
export const useSampleFolders = () => useSyncExternalStore(subscribe, sampleFoldersState);
const folderState = (id: string) => state.folders.find(folder => folder.id === id);
export const sampleFolderHandle = (id: string) => records.get(id)?.handle;
const permission = (handle: DirectoryHandle) =>
  handle.queryPermission?.(READ).catch(() => "prompt" as const) ?? Promise.resolve("prompt" as const);

/** Serializes folder and length writes, including the checks before they commit. */
export async function withSampleStorage<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return await navigator.locks.request(FOLDERS, work);
  const pending = localWrite.then(work);
  localWrite = pending.then(() => {}, () => {});
  return pending;
}

async function storedFolders() {
  return await readStored<StoredFolder[]>(FOLDERS) ?? [];
}

/** Called under the same lock as scan commits and removal. */
export async function canStoreSampleSeconds(id: string, scanned: number | undefined) {
  if (!storage || sessionFolders.has(id)) return false;
  return (await storedFolders()).some(folder => folder.id === id && folder.scanned === scanned);
}

function clearDirectories(id: string) {
  for (const key of directories.keys()) if (key.startsWith(`${id}/`)) directories.delete(key);
}

async function applyFolders(stored: StoredFolder[], scanExposed = false, resolveAgain = false) {
  const next = new Map([...stored, ...sessionFolders.values()].map(folder => [folder.id, folder]));
  const previous = new Map(state.folders.map(folder => [folder.id, folder]));
  const inside = new Map<string, string>();
  const changed = resolveAgain || next.size !== records.size || [...next.keys()].some(id => !records.has(id));
  if (changed) {
    for (const folder of next.values()) {
      let depth = 0;
      for (const outer of next.values()) {
        if (outer.id === folder.id) continue;
        const path = await outer.handle.resolve(folder.handle).catch(() => null);
        if (path && path.length > depth) {
          depth = path.length;
          inside.set(folder.id, outer.id);
        }
      }
    }
  }
  const folders = await Promise.all([...next.values()].map(async ({ handle, ...folder }) => {
    const old = previous.get(folder.id);
    return { ...folder, permission: old?.permission ?? await permission(handle) };
  }));
  for (const [id, old] of records) {
    if (!next.has(id) || old.scanned !== next.get(id)?.scanned) {
      indexes.delete(id);
      clearDirectories(id);
      invalidateSampleSeconds(id);
    }
    if (!next.has(id) || inside.has(id)) cancelSampleScan(id);
  }
  const updated = folders.map(folder => {
    const current = folderState(folder.id);
    return {
      ...folder,
      inside: changed ? inside.get(folder.id) : current?.inside,
      permission: current?.permission ?? folder.permission,
      progress: current?.progress,
      error: current?.scanned === folder.scanned ? current?.error : undefined,
    };
  });
  records = next;
  update({ folders: updated });
  if (scanExposed) for (const folder of updated) {
    if (previous.get(folder.id)?.inside && folder.scanned === undefined) scanSampleFolder(folder.id);
  }
}

/** Restores only the list and its permissions. */
export function startSampleFolders(): Promise<void> {
  started ??= (async () => {
    try {
      if (!supported) return;
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(FOLDERS);
        channel.onmessage = () => {
          void startSampleFolders().then(() => withSampleStorage(async () => {
            if (storage) await applyFolders(await storedFolders(), true);
          })).catch(() => {});
        };
      }
      await applyFolders(await storedFolders());
    } catch {
      storage = false;
      update({ message: sessionMessage });
    } finally {
      update({ ready: true });
    }
  })();
  return started;
}

export async function addSampleFolder() {
  if (!supported) return;
  try {
    const handle = await (window as PickerWindow).showDirectoryPicker!({ ...READ, id: "phase-samples" });
    await startSampleFolders();
    await withSampleStorage(async () => {
      let stored = storage ? await storedFolders() : [];
      for (const folder of [...stored, ...sessionFolders.values()]) {
        const same = await folder.handle.isSameEntry(handle).catch(async () =>
          (await folder.handle.resolve(handle).catch(() => null))?.length === 0);
        if (same) {
          await applyFolders(stored, true, true);
          setFolder(folder.id, { permission: "granted" });
          update({ message: `Ordner „${handle.name}“ ist bereits verknüpft.` });
          if (folder.scanned === undefined) scanSampleFolder(folder.id);
          return;
        }
      }
      const folder: StoredFolder = { id: crypto.randomUUID(), name: handle.name, handle, files: 0, dirs: 0 };
      let saved = false;
      if (storage) {
        try {
          stored = await updateStored(FOLDERS, current => [...((current as StoredFolder[] | undefined) ?? []), folder]);
          saved = true;
        } catch { /* The folder still works for this session. */ }
      }
      if (!saved) sessionFolders.set(folder.id, folder);
      await applyFolders(stored);
      setFolder(folder.id, { permission: "granted" });
      update({ message: sessionFolders.size ? sessionMessage : undefined });
      if (saved) channel?.postMessage(null);
      scanSampleFolder(folder.id);
    });
  } catch (error) {
    if ((error as Error).name !== "AbortError") update({ message: "Der Ordner konnte nicht hinzugefügt werden." });
  }
}

export async function removeSampleFolder(id: string) {
  if (removing.has(id)) return;
  removing.add(id);
  cancelSampleScan(id);
  try {
    await startSampleFolders();
    await withSampleStorage(async () => {
      const session = sessionFolders.has(id);
      const stored = session
        ? storage ? await storedFolders() : []
        : await updateStored(FOLDERS, current => ((current as StoredFolder[] | undefined) ?? []).filter(folder => folder.id !== id),
          {}, [indexKey(id), secondsKey(id)]);
      sessionFolders.delete(id);
      sessionIndexes.delete(id);
      await applyFolders(stored, true);
      update({ message: sessionFolders.size ? sessionMessage : undefined });
      if (!session) channel?.postMessage(null);
    });
  } catch {
    update({ message: "Die Ordnerverknüpfung konnte nicht entfernt werden." });
  } finally {
    removing.delete(id);
  }
}

export async function grantSampleFolders() {
  if (granting) return;
  granting = true;
  try {
    if (!state.ready) await startSampleFolders();
    const granted: string[] = [];
    for (const folder of state.folders) {
      const record = records.get(folder.id);
      if (folder.permission === "granted" || !record) continue;
      let result: PermissionState;
      try { result = await (record.handle.requestPermission?.(READ) ?? permission(record.handle)); }
      catch { break; }
      setFolder(folder.id, { permission: result });
      if (result === "granted") granted.push(folder.id);
    }
    if (granted.length) await withSampleStorage(async () => {
      await applyFolders(storage ? await storedFolders() : [], true, true);
      for (const id of granted) if (folderState(id)?.scanned === undefined || rescan.has(id)) scanSampleFolder(id);
    });
  } catch {
    /* A later click can retry the remaining folders. */
  } finally {
    granting = false;
  }
}

export function scanSampleFolder(id: string) {
  const folder = folderState(id);
  if (!folder || folder.inside || folder.permission !== "granted" || scans.has(id) || removing.has(id)) return;
  const job = { id, reindex: rescan.delete(id) };
  scans.set(id, job);
  queue.push(job);
  setFolder(id, { progress: { files: 0, dirs: 0 }, error: undefined });
  void runScans();
}

export async function excludePhaseDirectory(handle: DirectoryHandle | undefined, previous?: { id: string; handle: DirectoryHandle }, id?: string, reindex = true) {
  excludedDirectory = handle;
  if (!reindex) return;
  await startSampleFolders();
  for (const folder of state.folders) {
    if (folder.inside || (folder.scanned === undefined && !scans.has(folder.id))) continue;
    const root = records.get(folder.id)?.handle;
    if (!root) continue;
    if (folder.id === id || folder.id === previous?.id ||
      (handle && await root.resolve(handle).catch(() => null)) || (previous && await root.resolve(previous.handle).catch(() => null))) {
      rescan.add(folder.id);
      cancelSampleScan(folder.id);
      scanSampleFolder(folder.id);
    }
  }
}

export function cancelSampleScan(id: string) {
  const job = scans.get(id);
  if (!job) return;
  scans.delete(id);
  const queued = queue.indexOf(job);
  if (queued >= 0) queue.splice(queued, 1);
  setFolder(id, { progress: undefined });
}

async function runScans() {
  if (scanning) return;
  scanning = true;
  try {
    while (queue.length) {
      const job = queue.shift()!;
      const { id } = job;
      const record = records.get(id);
      try {
        if (record && !folderState(id)?.inside && scans.get(id) === job) await scan(job, record);
      } catch {
        if (scans.get(id) === job) setFolder(id, { error: "Der Ordner konnte nicht eingelesen oder gespeichert werden." });
      } finally {
        if (scans.get(id) === job) cancelSampleScan(id);
      }
    }
  } finally {
    scanning = false;
  }
}

async function scan(job: Scan, record: StoredFolder) {
  const { id } = record;
  const cancelled = () => scans.get(id) !== job;
  const root: ScanDir = { name: "", path: "", files: [], children: [], handle: record.handle };
  const dirs = [root];
  let files = 0, read = 0, unreadable = 0;
  let deadline = performance.now() + 10, lastProgress = performance.now();
  let yielding: Promise<void> | undefined;
  setFolder(id, { progress: { files, dirs: 1 } });
  const slice = () => {
    const now = performance.now();
    if (now - lastProgress >= 200 && !cancelled()) {
      lastProgress = now;
      setFolder(id, { progress: { files, dirs: Math.max(1, read) } });
    }
    if (now < deadline) return;
    return yielding ??= new Promise<void>(resolve => setTimeout(() => {
      deadline = performance.now() + 10;
      yielding = undefined;
      resolve();
    }, 0));
  };
  const readDir = async (dir: ScanDir) => {
    if (cancelled()) return;
    const children: ScanDir[] = [];
    try {
      for await (const entry of dir.handle!.values()) {
        if (cancelled()) return;
        if (!entry.name.startsWith(".")) {
          if (entry.kind === "file" && SAMPLE_AUDIO.test(entry.name)) { dir.files.push(entry.name); files++; }
          if (entry.kind === "directory" && !SKIP.has(entry.name.toLowerCase())) {
            if (entry.name === "PHASE" && excludedDirectory && await entry.isSameEntry(excludedDirectory)) continue;
            const path = dir.path ? `${dir.path}/${entry.name}` : entry.name;
            children.push({ name: entry.name, path, files: [], children: [], handle: entry as DirectoryHandle });
          }
        }
        const wait = slice();
        if (wait) await wait;
      }
    } catch {
      files -= dir.files.length;
      dir.files = [];
      if (dir === root) return false;
      unreadable++;
      return;
    } finally {
      dir.handle = undefined;
    }
    read++;
    dir.children = children;
    for (const child of children) {
      if (cancelled()) return;
      dirs.push(child);
      const wait = slice();
      if (wait) await wait;
    }
  };
  for (let offset = 0; offset < dirs.length && !cancelled();) {
    const batch = dirs.slice(offset, offset + 8);
    offset += batch.length;
    const results = await Promise.all(batch.map(readDir));
    if (results[0] === false) {
      const access = await permission(record.handle);
      if (!cancelled()) setFolder(id, { permission: access, error: "Der Ordner konnte nicht gelesen werden." });
      return;
    }
    const wait = slice();
    if (wait) await wait;
  }
  // Sort short runs, then merge long lists without blocking on a large directory.
  const sort = async <T>(items: T[], compare: (a: T, b: T) => number) => {
    const run = 256;
    if (items.length <= run) return items.sort(compare);
    let source = new Array<T>(items.length), target = items;
    for (let i = 0; i < items.length && !cancelled(); i += run) {
      const sorted = items.slice(i, i + run).sort(compare);
      for (let j = 0; j < sorted.length; j++) source[i + j] = sorted[j];
      const wait = slice();
      if (wait) await wait;
    }
    for (let width = run; width < items.length && !cancelled(); width *= 2) {
      for (let i = 0; i < items.length && !cancelled(); i += 2 * width) {
        const mid = Math.min(i + width, items.length), end = Math.min(i + 2 * width, items.length);
        let left = i, right = mid;
        for (let j = i; j < end; j++) {
          target[j] = right === end || (left < mid && compare(source[left], source[right]) <= 0) ? source[left++] : source[right++];
          const wait = slice();
          if (wait) await wait;
          if (cancelled()) return source;
        }
      }
      [source, target] = [target, source];
    }
    return source;
  };
  for (let i = dirs.length - 1; i >= 0 && !cancelled(); i--) {
    const dir = dirs[i];
    let kept = 0;
    for (const child of dir.children) {
      if (child.files.length || child.children.length) dir.children[kept++] = child;
      const wait = slice();
      if (wait) await wait;
      if (cancelled()) return;
    }
    dir.children.length = kept;
    dir.files = await sort(dir.files, collator.compare);
    dir.children = await sort(dir.children, (a, b) => collator.compare(a.name, b.name));
    const wait = slice();
    if (wait) await wait;
  }
  const index: SampleIndex = { dirs: [] };
  const stack = root.files.length || root.children.length ? [root] : [];
  while (stack.length && !cancelled()) {
    const { path, files, children } = stack.pop()!;
    index.dirs.push({ path, files });
    for (let i = children.length - 1; i >= 0 && !cancelled(); i--) {
      stack.push(children[i]);
      const wait = slice();
      if (wait) await wait;
    }
    const wait = slice();
    if (wait) await wait;
  }
  if (cancelled()) return;
  await withSampleStorage(async () => {
    if (cancelled()) return;
    const stored = storage ? await storedFolders() : [];
    await applyFolders(stored, true);
    const current = records.get(id);
    if (cancelled() || !current || folderState(id)?.inside || (!job.reindex && current.scanned !== record.scanned)) return;
    const next = { ...current, files, dirs: read - 1, unreadable, scanned: Math.max(Date.now(), (current.scanned ?? 0) + 1) };
    if (sessionFolders.has(id)) {
      sessionFolders.set(id, next);
      sessionIndexes.set(id, index);
      await applyFolders(stored);
    } else {
      const saved = await updateStored(FOLDERS, list => (list as StoredFolder[]).map(folder => folder.id === id ? next : folder),
        { [indexKey(id)]: index }, [secondsKey(id)]);
      await applyFolders(saved);
      channel?.postMessage(null);
    }
  });
}

export async function loadSampleIndex(id: string): Promise<SampleIndex | undefined> {
  const generation = indexGeneration;
  await startSampleFolders();
  if (!records.has(id)) return;
  let index = sessionFolders.has(id) ? Promise.resolve(sessionIndexes.get(id)) : indexes.get(id);
  if (!index) {
    index = readStored<SampleIndex>(indexKey(id)).catch(() => undefined);
    if (generation === indexGeneration) indexes.set(id, index);
  }
  const result = await index, root = records.get(id)?.handle, excluded = excludedDirectory;
  if (!result || !root || !excluded) return result;
  const path = await root.resolve(excluded).catch(() => null);
  if (!path) return result;
  const prefix = path.join("/");
  return { dirs: prefix ? result.dirs.filter(dir => dir.path !== prefix && !dir.path.startsWith(prefix + "/")) : [] };
}

export function releaseSampleIndexes() {
  indexGeneration++;
  indexes.clear();
}

export async function openSampleFile(id: string, path: string): Promise<File> {
  const separator = path.lastIndexOf("/");
  const name = path.slice(separator + 1);
  const missing = () => new Error(`„${name}“ wurde nicht gefunden. Ordner neu einlesen?`);
  const folder = records.get(id);
  if (!folder) throw missing();
  const noAccess = () => new Error(`Der Browser braucht die Freigabe für „${folder.name}“ erneut.`);
  if (folderState(id)?.permission !== "granted") throw noAccess();
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) throw missing();
  let directory = folder.handle;
  let offset = 0, prefix = "";
  for (let end = separator; end >= 0; end = path.lastIndexOf("/", end - 1)) {
    const key = `${id}/${path.slice(0, end)}`;
    const cached = directories.get(key);
    if (cached) {
      directories.delete(key);
      directories.set(key, cached);
      directory = cached;
      prefix = path.slice(0, end + 1);
      offset = prefix.split("/").length - 1;
      break;
    }
  }
  try {
    for (; offset < parts.length - 1; offset++) {
      directory = await directory.getDirectoryHandle(parts[offset]) as DirectoryHandle;
      prefix += parts[offset];
      if (records.get(id)?.scanned === folder.scanned && records.has(id)) {
        directories.set(`${id}/${prefix}`, directory);
        if (directories.size > 256) directories.delete(directories.keys().next().value!);
      }
      prefix += "/";
    }
    return await (await directory.getFileHandle(name)).getFile();
  } catch (error) {
    const access = await permission(folder.handle);
    if (access !== "granted" || (error as Error).name === "NotAllowedError" || (error as Error).name === "SecurityError") {
      clearDirectories(id);
      setFolder(id, { permission: access === "granted" ? "prompt" : access });
      throw noAccess();
    }
    clearDirectories(id);
    throw missing();
  }
}
