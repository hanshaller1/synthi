import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, KeyboardEvent, MouseEvent } from "react";
import { ChevronDown, ChevronRight, Headphones, Search, Star } from "lucide-react";
import { Modal, Select, formatTime } from "./components";
import type { SampleEditRequest } from "./Sampling";
import { FACTORY_GROUPS } from "./Sampling";
import type { SynthEngine } from "./audio";
import type { Track } from "./model";
import type { SampleChanges, SamplesRequest } from "./sample-actions";
import { factoryKeys, folderIndex, nextSlice, rememberFile, sampleItem, sessionFiles } from "./sample-browser";
import type { FolderIndex, SampleRows, SampleSource } from "./sample-browser";
import { SAMPLE_LENGTHS, useSampleRows, useSampleWindow, useVisibleLengths } from "./sample-dialog-list";
import { releaseSampleLengths } from "./sample-files";
import { grantPhaseFolder, isPhaseSample, librarySampleId, librarySampleKey, refreshPhaseFolder, usePhaseFolder } from "./phase-folder";
import { libraryAudioRef } from "./sample-library";
import { addSampleFolder, grantSampleFolders, loadSampleIndex, releaseSampleIndexes, sampleFoldersState, startSampleFolders, useSampleFolders } from "./sample-folders";
import type { SampleIndex } from "./sample-folders";
import { loadItem, SampleStorageError, SampleTooLongError } from "./sample-loading";
import type { SampleItem } from "./sample-loading";
import { sampleTracks } from "./sample-patch";
import { useSamplePreview } from "./sample-preview";
import { SAMPLE_ENGINES } from "./project-samples";
import type { ProjectSample, SampleEngine } from "./project-samples";
import type { CustomSample } from "./sample-recorder";
import { readStored, updateStored } from "./storage";

type Props = {
  request: SamplesRequest;
  samples: ProjectSample[];
  tracks: Track[];
  library: CustomSample[];
  ensureAudio: () => Promise<SynthEngine>;
  onApply: (changes: SampleChanges, signal: AbortSignal) => Promise<boolean>;
  onEdit: (request: SampleEditRequest, current: () => boolean) => void;
  onClose: () => void;
  notify: (message: string) => void;
};
type SourceRow = { id: string; name: string; detail: string | number; level: number; parent?: string; branch?: boolean };
type Cursor = { rows: SampleRows; index: number; key: string };
const FAVORITES = "sampleFavorites";
const AUTO = "samplePreviewAuto";
const ENGINE_MARKS = ["S", "G", "TW", "TK"];
const FACTORY_KEYS = factoryKeys.flat();
const EMPTY_SOURCE: SampleSource = { dirs: [], start: 0, end: 0 };
const countText = (count: number) => `${count} Sample${count === 1 ? "" : "s"}`;
const namesOf = (names: string[]) => names.slice(0, 5).join(", ") + (names.length > 5 ? ` und ${names.length - 5} weitere` : "");
const germanList = new Intl.ListFormat("de", { type: "conjunction" });
const number = new Intl.NumberFormat("de-DE");
/** Whether a loaded sample still is the library's recording: saving changes
 * under the same entry makes it one that can be loaded again. */
const sameRecording = (sample: ProjectSample, item: CustomSample, phaseAudio?: string) =>
  (isPhaseSample(item.id) ? phaseAudio === sample.audio : !item.audio || item.audio === sample.audio) &&
  item.name === sample.name && (item.root ?? 60) === (sample.root ?? 60) &&
  item.loop === !!sample.loop && (!sample.loop || item.loopStart === sample.loop.start && item.loopEnd === sample.loop.end && item.crossfade === sample.loop.crossfade);
/** Where the dialog was left, for the next time it opens in this tab. */
let lastSource = "loaded", lastExpanded: ReadonlySet<string> = new Set(["loaded"]);
const startSource = () => !lastSource.startsWith("folder/") || sampleFoldersState().folders.some(({ id }) => id === lastSource.split("/")[1]) ? lastSource : "loaded";

export default function SamplesDialog({ request, samples, tracks, library, ensureAudio, onApply, onEdit, onClose, notify }: Props) {
  const folders = useSampleFolders();
  const phaseFolder = usePhaseFolder();
  const needsPhaseAccess = !!phaseFolder.folder && phaseFolder.permission !== "granted";
  const [indexes, setIndexes] = useState<Map<string, FolderIndex>>(new Map());
  const parsedIndexes = useRef(new WeakMap<SampleIndex, FolderIndex>());
  const indexVersions = JSON.stringify(folders.folders.filter(folder => !folder.inside && folder.scanned !== undefined)
    .map(({ id, scanned }) => [id, scanned]));
  useEffect(() => {
    void startSampleFolders();
    void refreshPhaseFolder();
    return () => { releaseSampleIndexes(); releaseSampleLengths(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const versions = JSON.parse(indexVersions) as [string, number][];
    void Promise.all(versions.map(async ([id]) => {
      const index = await loadSampleIndex(id);
      if (!index || controller.signal.aborted) return [id, undefined] as const;
      const parsed = parsedIndexes.current.get(index) ?? await folderIndex(index, controller.signal);
      if (parsed && !controller.signal.aborted) parsedIndexes.current.set(index, parsed);
      return [id, parsed] as const;
    })).then(entries => {
      if (!controller.signal.aborted) setIndexes(new Map(entries.flatMap(([id, index]) => index ? [[id, index]] : [])));
    });
    return () => controller.abort();
  }, [indexVersions, phaseFolder.folder]);

  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [auto, setAuto] = useState(true);
  const changedPreferences = useRef({ favorites: false, auto: false });
  useEffect(() => {
    let active = true;
    void readStored<string[]>(FAVORITES).then(keys => {
      if (active && !changedPreferences.current.favorites && Array.isArray(keys)) {
        setFavorites(new Set(keys.filter(key => typeof key === "string" && (!key.startsWith("file/") || sessionFiles.has(key)))));
      }
    }).catch(() => {});
    void readStored<boolean>(AUTO).then(value => {
      if (active && !changedPreferences.current.auto && typeof value === "boolean") setAuto(value);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const toggleFavorite = (key: string) => {
    changedPreferences.current.favorites = true;
    const starred = !favorites.has(key);
    const update = (keys: Set<string>) => { if (starred) keys.add(key); else keys.delete(key); return keys; };
    setFavorites(update(new Set(favorites)));
    void updateStored(FAVORITES, value => [...update(new Set<string>(Array.isArray(value) ? value : []))]).catch(() => notify("Favoriten konnten nicht gespeichert werden."));
  };

  const [source, setSource] = useState(() => {
    const id = librarySampleId(request.keys?.[0] ?? "");
    return id ? isPhaseSample(id) ? "phase" : "custom" : startSource();
  });
  const [expanded, setExpanded] = useState(lastExpanded);
  useEffect(() => { lastSource = source; lastExpanded = expanded; }, [source, expanded]);
  const [files, setFiles] = useState(() => [...sessionFiles.keys()]);
  const [search, setSearch] = useState("");
  const [length, setLength] = useState(0);
  const [selection, setSelection] = useState(() => new Map(request.keys?.map(key => [key, true])));
  const [wanted, setWanted] = useState<Partial<Record<SampleEngine, boolean>>>(() => request.engine ? { [request.engine]: true } : {});
  const [focused, setFocused] = useState(request.keys?.[0]);
  const [cursor, setCursor] = useState<Cursor>();
  const anchor = useRef<Cursor | undefined>(undefined);
  const selectionWork = useRef(0);
  const [selecting, setSelecting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const loading = useRef<AbortController | undefined>(undefined);
  const editRequest = useRef(0);
  const close = useCallback(() => {
    loading.current?.abort();
    selectionWork.current++;
    editRequest.current++;
    onClose();
  }, [onClose]);
  useEffect(() => () => {
    loading.current?.abort();
    selectionWork.current++;
    editRequest.current++;
  }, []);

  const custom = useMemo(() => new Map(library.map(item => [item.id, item])), [library]);
  const browserLibrary = useMemo(() => library.filter(item => !isPhaseSample(item.id)), [library]);
  const [phaseRefs, setPhaseRefs] = useState(new Map<CustomSample, string>());
  useEffect(() => {
    const items = new Set<CustomSample>();
    for (const sample of samples) for (const key of sample.sources ?? []) {
      if (!key.startsWith("phase/")) continue;
      const item = custom.get(librarySampleId(key)!);
      if (item) items.add(item);
    }
    let active = true;
    void (async () => {
      const refs = new Map<CustomSample, string>();
      for (const item of items) {
        const ref = await libraryAudioRef(item).catch(() => undefined);
        if (!active) return;
        if (ref) refs.set(item, ref);
      }
      if (active) setPhaseRefs(refs);
    })();
    return () => { active = false; };
  }, [samples, custom]);
  const loaded = useMemo(() => {
    const byKey = new Map<string, ProjectSample>();
    for (const sample of samples) {
      byKey.set(`audio/${sample.audio}`, sample);
      for (const key of sample.sources ?? []) {
        const id = librarySampleId(key), item = id && custom.get(id);
        if (!item || sameRecording(sample, item, phaseRefs.get(item))) byKey.set(key, sample);
      }
    }
    return byKey;
  }, [samples, custom, phaseRefs]);
  const resolve = (key: string) => {
    const item = sampleItem(key, loaded, custom);
    const saved = loaded.get(key);
    return item && saved && item.seconds === undefined ? { ...item, seconds: saved.seconds } : item;
  };
  const [currentSource, ...relative] = source.startsWith("folder/") ? source.slice(7).split("/") : [];
  const sourcePath = relative.join("/");
  const currentIndex = currentSource ? indexes.get(currentSource) : undefined;
  const currentName = folders.folders.find(folder => folder.id === currentSource)?.name;
  const loadedSource = source === "loaded" || source.startsWith("engine/") ? samples : undefined;
  const favoriteSource = source === "favorites" ? favorites : undefined;
  const customSource = source === "custom" ? browserLibrary : source === "phase" ? phaseFolder.samples : undefined;
  const fileSource = source === "files" ? files : undefined;
  const favoriteAudio = favoriteSource ? loaded : undefined, favoriteCustom = favoriteSource ? custom : undefined;
  const collection = useMemo<SampleSource>(() => {
    if (currentSource) {
      const start = currentIndex?.positions.get(sourcePath);
      return currentIndex && start !== undefined ? { dirs: currentIndex.dirs, start, end: currentIndex.ends[start], folder: currentSource, name: currentName } : EMPTY_SOURCE;
    }
    const engine = source.split("/")[1];
    const files = loadedSource ? loadedSource.filter(sample => !engine || sample.engines.some(id => id === engine)).map(sample => `audio/${sample.audio}`)
      : favoriteSource && favoriteAudio && favoriteCustom ? [...favoriteSource].filter(key => sampleItem(key, favoriteAudio, favoriteCustom))
      : customSource ? customSource.map(item => librarySampleKey(item.id))
      : fileSource ?? (source === "factory" ? FACTORY_KEYS : factoryKeys[Number(engine)] ?? []);
    return { dirs: [{ path: "", files }], start: 0, end: 1 };
  }, [source, currentSource, currentIndex, sourcePath, currentName, loadedSource, favoriteSource, favoriteAudio, favoriteCustom, customSource, fileSource]);
  const result = useSampleRows(collection, search, length, resolve);
  const rows = result?.rows, count = result?.count ?? 0;
  const list = useSampleWindow(count, collection);
  const lengths = useVisibleLengths(rows, list.first, list.last, resolve);
  const preview = useSamplePreview(ensureAudio, notify);
  const focusItem = focused ? resolve(focused) : undefined;
  const wave = preview.wave?.key === focused ? preview.wave : undefined;
  useEffect(() => {
    const key = request.keys?.[0], item = key ? resolve(key) : undefined;
    if (item) preview.start(item, false);
  }, [request]);

  const counts = useMemo(() => SAMPLE_ENGINES.map(({ id }) => samples.filter(sample => sample.engines.includes(id)).length), [samples]);
  const treeRows = useMemo(() => {
    const result: SourceRow[] = [{ id: "loaded", name: "Geladen", detail: samples.length, level: 1, branch: true }];
    if (expanded.has("loaded")) SAMPLE_ENGINES.forEach(({ id, label }, i) => result.push({
      id: `engine/${id}`, name: label, detail: counts[i], level: 2, parent: "loaded",
    }));
    result.push({ id: "favorites", name: "Favoriten", detail: favorites.size, level: 1 });
    if (files.length) result.push({ id: "files", name: "Dateien", detail: files.length, level: 1 });
    if (phaseFolder.folder) result.push({ id: "phase", name: "PHASE-Ablage",
      detail: needsPhaseAccess ? "Freigabe nötig" : phaseFolder.samples.length, level: 1 });
    result.push({ id: "custom", name: "Custom-Bibliothek", detail: browserLibrary.length, level: 1 },
      { id: "factory", name: "Factory-Samples", detail: FACTORY_KEYS.length, level: 1, branch: true });
    if (expanded.has("factory")) FACTORY_GROUPS.forEach((group, i) => result.push({
      id: `factory/${i}`, name: group.label, detail: group.samples.length, level: 2, parent: "factory",
    }));
    for (const folder of folders.folders) {
      if (folder.inside) continue;
      const id = `folder/${folder.id}`, index = indexes.get(folder.id);
      result.push({ id, name: folder.name, level: 1, branch: (index?.ends[0] ?? 0) > 1,
        detail: folder.permission !== "granted" ? "Freigabe nötig" : folder.progress ? `${number.format(folder.progress.files)} gelesen …` : folder.files });
      if (!index || !expanded.has(id)) continue;
      const append = (position: number, level: number, parent: string) => {
        for (let child = position + 1; child < index.ends[position]; child = index.ends[child]) {
          const path = index.dirs[child].path, key = `${id}/${path}`, branch = index.ends[child] > child + 1;
          result.push({ id: key, name: path.slice(path.lastIndexOf("/") + 1), detail: index.counts[child], level, parent, branch });
          if (branch && expanded.has(key)) append(child, level + 1, key);
        }
      };
      append(0, 2, id);
    }
    return result;
  }, [samples.length, counts, expanded, favorites.size, files.length, browserLibrary.length, folders.folders, indexes,
    phaseFolder.folder, phaseFolder.samples.length, needsPhaseAccess]);
  const tree = useSampleWindow(treeRows.length, null);
  const treeIndex = useMemo(() => Math.max(0, treeRows.findIndex(row => row.id === source)), [treeRows, source]);

  const stopSelection = () => { selectionWork.current++; setSelecting(false); };
  const changeSource = (id: string) => {
    if (loading.current) return;
    stopSelection();
    setSource(id);
  };
  const toggleBranch = (id: string) => setExpanded(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const treeKey = (event: KeyboardEvent) => {
    if (loading.current) return;
    const row = treeRows[treeIndex], open = expanded.has(row.id);
    let next = treeIndex;
    switch (event.key) {
      case "ArrowUp": next--; break;
      case "ArrowDown": next++; break;
      case "Home": next = 0; break;
      case "End": next = treeRows.length - 1; break;
      case "ArrowRight": if (row.branch) { if (open) next++; else toggleBranch(row.id); } break;
      case "ArrowLeft":
        if (row.branch && open) toggleBranch(row.id);
        else if (row.parent) next = treeRows.findIndex(item => item.id === row.parent);
        break;
      case " ": case "Enter": if (row.branch) toggleBranch(row.id); break;
      default: return;
    }
    event.preventDefault();
    next = Math.min(treeRows.length - 1, Math.max(0, next));
    changeSource(treeRows[next].id);
    tree.reveal(next);
  };

  const changeSelection = (next: Map<string, boolean>) => {
    if (selection.size <= 1 && selection.size === next.size && (next.size === 0 || selection.has(next.keys().next().value!))) return;
    setSelection(next);
    setWanted(current => Object.fromEntries(Object.entries(current).filter(([, value]) => value)));
  };
  const selectRange = async (rows: SampleRows, start: number, end: number, base: Map<string, boolean>) => {
    const job = ++selectionWork.current, min = Math.min(start, end), max = Math.max(start, end);
    const next = new Map(base);
    let deadline = performance.now() + 8;
    for (let i = min; i <= max; i++) {
      next.set(rows.key(i), true);
      if (performance.now() >= deadline) {
        setSelecting(true);
        await nextSlice();
        if (job !== selectionWork.current) return;
        deadline = performance.now() + 8;
      }
    }
    changeSelection(next);
    setSelecting(false);
  };
  const rangeBase = useRef<Map<string, boolean>>(new Map());
  const selectRow = (index: number, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (!rows || loading.current || index < 0 || index >= count) return;
    stopSelection();
    const key = rows.key(index), next = { rows, index, key };
    setFocused(key);
    editRequest.current++;
    const item = resolve(key);
    if (item) preview.start(item, auto);
    if (event.shiftKey && anchor.current?.rows === rows) {
      void selectRange(rows, anchor.current.index, index, rangeBase.current);
    } else {
      const toggle = event.ctrlKey || event.metaKey;
      const selectionNext = toggle ? new Map(selection) : new Map<string, boolean>();
      if (toggle && selectionNext.has(key)) selectionNext.delete(key); else selectionNext.set(key, true);
      rangeBase.current = toggle ? selectionNext : new Map();
      anchor.current = next;
      changeSelection(selectionNext);
    }
    setCursor(next);
  };

  const selectedLoaded = useMemo(() => {
    const selected = new Map<string, ProjectSample>();
    // Loaded samples are bounded even when the file selection is huge.
    for (const [key, sample] of loaded) if (selection.has(key)) selected.set(key, sample);
    return selected;
  }, [loaded, selection]);
  const targetStates = useMemo(() => SAMPLE_ENGINES.map(({ id }) => {
    let n = 0;
    for (const sample of selectedLoaded.values()) if (sample.engines.includes(id)) n++;
    return n === 0 ? false : n === selection.size ? true : "mixed" as const;
  }), [selectedLoaded, selection.size]);
  const toLoad = SAMPLE_ENGINES.filter(({ id }, index) => wanted[id] === true && targetStates[index] !== true).map(({ id }) => id);
  const toRemove = SAMPLE_ENGINES.filter(({ id }, index) => wanted[id] === false && targetStates[index] !== false).map(({ id }) => id);
  const play = request.track !== undefined && !!request.engine && wanted[request.engine] === true && selection.size === 1;
  const affected = new Set(toRemove.flatMap(engine => sampleTracks({ tracks },
    new Set([...selectedLoaded.values()].filter(sample => sample.engines.includes(engine)).map(sample => sample.audio)), [engine])));
  const addCount = toLoad.length ? selection.size - [...selectedLoaded.values()].filter(sample => toLoad.every(id => sample.engines.includes(id))).length : 0;
  const applyLabel = toRemove.length && (addCount || play) ? "Übernehmen" : toRemove.length === 1
    ? `Aus ${SAMPLE_ENGINES.find(({ id }) => id === toRemove[0])?.label} entfernen`
    : toRemove.length ? "Aus Engines entfernen" : addCount ? `${countText(addCount)} laden` : selection.size && !Object.values(wanted).includes(true) ? "Engine wählen" : "Übernehmen";
  const canApply = !!selection.size && !!(addCount || toRemove.length || play) && !progress && !selecting;

  const edit = async (item: SampleItem) => {
    const job = ++editRequest.current, current = () => job === editRequest.current;
    try {
      const id = item.key.slice(item.key.indexOf("/") + 1);
      const libraryId = librarySampleId(item.key);
      const next: SampleEditRequest = libraryId ? { source: "custom", id: libraryId }
        : item.key.startsWith("factory/") ? { source: "factory", id }
        : { source: "file", audio: item.audio ?? await item.read(), name: item.name, root: item.root, loop: item.loop };
      if (current()) onEdit(next, current);
    } catch (error) { if (current()) notify(error instanceof Error ? error.message : String(error)); }
  };

  const abortLoad = () => {
    loading.current?.abort();
    loading.current = undefined;
    setProgress(undefined);
  };
  const apply = async () => {
    if (!canApply || loading.current) return;
    if (selection.size > 2000) { notify("Höchstens 2000 Samples auf einmal auswählen."); return; }
    if (selection.size > 500 && !window.confirm(`${countText(selection.size)} auf einmal übernehmen?`)) return;
    const controller = new AbortController(), { signal } = controller;
    loading.current = controller;
    const loadTargets = SAMPLE_ENGINES.filter(({ id }) => wanted[id] === true).map(({ id }) => id);
    const keys = [...selection.keys()];
    const changes: SampleChanges = { loads: [], engines: loadTargets, removals: toRemove.map(engine => ({
      engine, audios: new Set([...selectedLoaded.values()].filter(sample => sample.engines.includes(engine)).map(sample => sample.audio)),
    })) };
    const failed: string[] = [], tooLong: SampleItem[] = [];
    let reason = "";
    const results: (SampleChanges["loads"][number] | undefined)[] = new Array(keys.length);
    let next = 0, done = 0;
    const report = () => setProgress({ done, total: keys.length });
    report();
    const worker = async () => {
      while (!signal.aborted && next < keys.length) {
        const index = next++, key = keys[index], existing = loaded.get(key), item = resolve(key);
        const engines = loadTargets.filter(id => !existing?.engines.includes(id));
        try {
          if (!engines.length && !play) continue;
          if (!item && !existing) throw new Error("Sample nicht gefunden.");
          const sample = existing ? { ...existing, sources: key.startsWith("audio/") ? existing.sources : [...(existing.sources ?? []), key] }
            : await loadItem(item!, signal);
          if (signal.aborted) return;
          if (engines.length) results[index] = sample;
          if (play) changes.play = sample;
        } catch (error) {
          if (error instanceof SampleStorageError) throw error;
          if (error instanceof SampleTooLongError && item) tooLong.push(item);
          else {
            failed.push(item?.name ?? key.slice(key.lastIndexOf("/") + 1));
            reason = error instanceof Error ? error.message : String(error);
          }
        } finally { if (!signal.aborted) { done++; report(); } }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(3, keys.length) }, worker));
      if (signal.aborted) return;
      changes.loads = results.flatMap(result => result ? [result] : []);
      if (changes.loads.length || changes.removals.length || changes.play) {
        if (!await onApply(changes, signal) || signal.aborted) return;
        setWanted(request.engine ? { [request.engine]: true } : {});
        if (changes.loads.length) notify(`${countText(changes.loads.length)} geladen.`);
      }
      const messages = [failed.length === 1 ? reason : failed.length ? `Fehlgeschlagen: ${namesOf(failed)}` : "",
        tooLong.length ? `${namesOf(tooLong.map(({ name }) => name))} zu lang: im Editor einen Ausschnitt wählen` : ""].filter(Boolean);
      if (messages.length) notify(messages.join(" · "));
      if (keys.length === 1 && tooLong.length === 1) void edit(tooLong[0]);
    } catch (error) {
      if (!signal.aborted) notify(`Samples: ${error instanceof Error ? error.message : String(error)}`);
      controller.abort();
    } finally {
      if (loading.current === controller) { loading.current = undefined; setProgress(undefined); }
    }
  };
  const listKey = (event: KeyboardEvent) => {
    if (loading.current) return;
    if (event.key === "Enter") { event.preventDefault(); void apply(); return; }
    if (event.key === " ") { event.preventDefault(); if (focusItem) preview.start(focusItem, true); return; }
    if (event.key.toLowerCase() === "f" && !event.ctrlKey && !event.metaKey && focusItem) {
      event.preventDefault();
      toggleFavorite(focusItem.key);
      return;
    }
    const at = cursor?.rows === rows ? cursor?.index ?? -1 : -1;
    const next = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1
      : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : undefined;
    if (next === undefined || !count) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(count - 1, next));
    selectRow(index, event);
    list.reveal(index);
  };
  const addFiles = (picked: File[]) => {
    if (!picked.length || loading.current) return;
    const keys = picked.map(rememberFile);
    setFiles([...sessionFiles.keys()]);
    changeSource("files");
    changeSelection(new Map(keys.map(key => [key, true])));
    setSearch("");
    setLength(0);
    setFocused(keys[0]);
    const item = resolve(keys[0]);
    if (item) preview.start(item, auto);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    const items = [...event.dataTransfer.items].filter(item => item.kind === "file");
    const directory = items.some(item => item.webkitGetAsEntry?.()?.isDirectory);
    if (directory) notify("Ordner über „Ordner hinzufügen“ öffnen.");
    addFiles(items.length ? items.flatMap(item => {
      if (item.webkitGetAsEntry?.()?.isDirectory) return [];
      const file = item.getAsFile();
      return file ? [file] : [];
    }) : [...event.dataTransfer.files]);
  };
  const clickRow = (index: number, event: MouseEvent) => {
    list.ref.current?.focus({ preventScroll: true });
    selectRow(index, event);
  };
  const needsAccess = needsPhaseAccess || folders.folders.some(folder => !folder.inside && folder.permission !== "granted");

  return <Modal title="Samples" onClose={close} onDragOver={event => event.preventDefault()} onDrop={drop} wide>
    <div className="samples-dialog">
      <div className="samples-panes">
        <div className="samples-pane">
          <div className="eyebrow">QUELLEN</div>
          <div className="samples-scroll custom-library" role="tree" tabIndex={0} aria-label="Sample-Quellen"
            aria-activedescendant={treeIndex >= tree.first && treeIndex < tree.last ? `sample-source-${treeIndex}` : undefined}
            ref={tree.ref} onScroll={tree.measure} onKeyDown={treeKey}>
            <div className="samples-spacer" style={{ height: tree.height }}>
              <ul role="presentation" style={{ top: tree.offset }}>
                {treeRows.slice(tree.first, tree.last).map((row, i) => <li key={row.id} id={`sample-source-${tree.first + i}`}
                  className={row.id === source ? "current" : ""} role="treeitem" aria-selected={row.id === source} aria-level={row.level}
                  aria-expanded={row.branch ? expanded.has(row.id) : undefined} style={{ paddingInlineStart: 6 + (row.level - 1) * 12 }}
                  onClick={() => { tree.ref.current?.focus({ preventScroll: true }); changeSource(row.id); }}>
                  {row.branch && <button type="button" className="small-button samples-tree-toggle" tabIndex={-1}
                    aria-label={expanded.has(row.id) ? `${row.name} einklappen` : `${row.name} aufklappen`}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => { if (!loading.current) toggleBranch(row.id); }}>
                    {expanded.has(row.id) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>}
                  <span title={row.name}>{row.name}</span><small>{typeof row.detail === "number" ? number.format(row.detail) : row.detail}</small>
                </li>)}
              </ul>
            </div>
          </div>
          {folders.supported ? <div className="samples-buttons">
            <button type="button" className="small-button" disabled={!!progress} onClick={() => void addSampleFolder()}>Ordner hinzufügen</button>
            {needsAccess && <button type="button" className="small-button" disabled={!!progress}
              onClick={() => void (needsPhaseAccess ? grantPhaseFolder() : grantSampleFolders())}>Freigabe erteilen</button>}
          </div> : <small>Dieser Browser bietet keinen Ordnerzugriff.</small>}
          {folders.message && <small className="plugin-message">{folders.message}</small>}
          {phaseFolder.message && <small className="plugin-message">{phaseFolder.message}</small>}
        </div>
        <div className="samples-pane">
          <div className="samples-buttons">
            <label className="search-field"><Search size={14} />
              <input aria-label="Samples suchen" placeholder="Datei- und Ordnernamen suchen" value={search} disabled={!!progress}
                onChange={event => { stopSelection(); setSearch(event.target.value); }} />
            </label>
            <Select label="Sample-Länge" value={length} disabled={!!progress}
              onChange={value => { stopSelection(); setLength(+value); }}>
              {SAMPLE_LENGTHS.map((label, index) => <option key={label} value={index}>{label}</option>)}
            </Select>
            <button type="button" className="small-button" disabled={!count || !!progress || selecting}
              onClick={() => rows && void selectRange(rows, 0, count - 1, selection)}>Alle auswählen</button>
          </div>
          <div className="samples-scroll custom-library" role="listbox" aria-label="Samples" aria-multiselectable="true" tabIndex={0}
            aria-activedescendant={cursor?.rows === rows && cursor && cursor.index >= list.first && cursor.index < list.last ? `sample-row-${cursor.index}` : undefined}
            ref={list.ref} onScroll={list.measure} onKeyDown={listKey}>
            <div className="samples-spacer" style={{ height: list.height }}>
              <ul role="presentation" style={{ top: list.offset }}>
                {Array.from({ length: Math.max(0, list.last - list.first) }, (_, i) => {
                  const index = list.first + i, key = rows!.key(index), item = resolve(key);
                  if (!item) return <li key={key} role="presentation" />;
                  const saved = loaded.get(key), seconds = item.seconds ?? lengths.get(key), starred = favorites.has(key);
                  const path = currentSource ? item.path?.slice(sourcePath.length).replace(/^\//, "") : item.path;
                  return <li key={key} id={`sample-row-${index}`} role="option" aria-selected={selection.has(key)}
                    aria-posinset={index + 1} aria-setsize={count} className={selection.has(key) || focused === key ? "current" : ""}
                    onClick={event => clickRow(index, event)} onDoubleClick={() => void apply()}>
                    <span title={item.name}>{item.name}</span>
                    {path && <small className="samples-path" title={path}>{path}</small>}
                    <small>{seconds === undefined ? "" : formatTime(seconds)}</small>
                    <small className="samples-engines">{SAMPLE_ENGINES.map(({ id, label }, i) => saved?.engines.includes(id)
                      ? <span key={id} title={label}>{ENGINE_MARKS[i]}</span> : null)}</small>
                    <button type="button" className={`small-button ${starred ? "on" : ""}`} tabIndex={-1} aria-pressed={starred}
                      aria-label={`„${item.name}“ als Favorit markieren`} onMouseDown={event => event.preventDefault()}
                      onDoubleClick={event => event.stopPropagation()}
                      onClick={event => { event.stopPropagation(); toggleFavorite(key); }}><Star size={12} fill={starred ? "currentColor" : "none"} /></button>
                  </li>;
                })}
              </ul>
            </div>
            {!count && <p className="plugin-message">{!result ? "Liste wird gelesen …"
              : result.progress && result.progress.read < result.progress.total ? "Längen werden gelesen …" : "Keine Samples in dieser Ansicht."}</p>}
          </div>
          <div className="samples-buttons samples-status">
            <small>{selecting ? "Auswahl wird übernommen …" : `${number.format(selection.size)} ausgewählt · ${number.format(count)} angezeigt`}</small>
            {result?.progress && <small>Längen: {number.format(result.progress.read)} von {number.format(result.progress.total)} gelesen</small>}
            <button type="button" className="small-button" disabled={(!selection.size && !selecting) || !!progress}
              onClick={() => { stopSelection(); changeSelection(new Map()); rangeBase.current = new Map(); }}>Auswahl aufheben</button>
          </div>
        </div>
      </div>
      <div className="samples-preview sample-editor-info">
        <svg className="waveform sample-preview" viewBox="0 0 200 70" preserveAspectRatio="none" role="img" aria-label="Sample-Wellenform">
          {wave && <polygon points={wave.points} fill="currentColor" opacity=".65" />}
        </svg>
        <span title={focusItem?.name}>{focusItem?.name ?? "Kein Sample gewählt"}{wave ? ` · ${formatTime(wave.seconds)}`
          : focusItem?.seconds !== undefined ? ` · ${formatTime(focusItem.seconds)}` : ""}</span>
        <button type="button" className="small-button" disabled={!focusItem || (!!progress && !preview.playing)}
          onClick={() => { if (preview.playing) preview.stop(); else if (focusItem) preview.start(focusItem, true); }}>
          <Headphones size={12} /> {preview.playing ? "STOPP" : "VORHÖREN"}
        </button>
        <button type="button" className="small-button" disabled={!focusItem || !!progress}
          onClick={() => focusItem && void edit(focusItem)}>BEARBEITEN</button>
        <button type="button" className={`small-button ${auto ? "on" : ""}`} aria-pressed={auto} title="Beim Auswählen automatisch vorhören"
          onClick={() => { changedPreferences.current.auto = true; setAuto(!auto); void updateStored(AUTO, () => !auto).catch(() => {}); }}>AUTO</button>
      </div>
      <div className="samples-buttons samples-targets">
        <span className="eyebrow">ENGINES</span>
        {SAMPLE_ENGINES.map(({ id, label }, index) => {
          const state = wanted[id] ?? targetStates[index];
          return <button type="button" className={`small-button ${state !== false ? "on" : ""}`} key={id} aria-pressed={state}
            disabled={!!progress} onClick={() => setWanted(current => ({ ...current, [id]: state !== true }))}>
            {label}{state === "mixed" ? " · teilweise" : ""}
          </button>;
        })}
        <label className="small-button upload" tabIndex={progress ? -1 : 0} role="button"
          onKeyDown={event => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); event.currentTarget.querySelector("input")?.click(); } }}>
          Datei …
          <input type="file" multiple accept="audio/*,.aif,.aiff,.aifc,.flac" disabled={!!progress}
            onChange={event => { addFiles([...(event.currentTarget.files ?? [])]); event.currentTarget.value = ""; }} />
        </label>
        {progress ? <>
          <span role="status">{progress.done} von {progress.total} …</span>
          <button type="button" className="small-button" onClick={abortLoad}>Abbrechen</button>
        </> : <button type="button" className="primary-button" disabled={!canApply} onClick={() => void apply()}>{applyLabel}</button>}
      </div>
      {(affected.size > 0 || request.track !== undefined) && <div className="sample-editor-info">
        {affected.size > 0 && <span>Track {germanList.format([...affected].sort((a, b) => a - b).map(index => String(index + 1)))}
          {affected.size === 1 ? " behält seinen Klang" : " behalten ihren Klang"}, bis dort ein anderes Sample gewählt wird.</span>}
        {play && <span>Track {request.track! + 1} spielt es sofort.</span>}
        {request.track !== undefined && selection.size > 1 && addCount > 0 && <span>Mehrere: nur ins Menü.</span>}
      </div>}
    </div>
  </Modal>;
}
