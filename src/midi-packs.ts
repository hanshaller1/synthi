import { inflate, readPackedFiles } from "./zip";
import type { PackedFile } from "./zip";
import { nextSlice } from "./sample-browser";
import type { SampleDir, SampleIndex } from "./sample-folders";
import { newNoteId } from "./sequence";
import { readStored, updateStored } from "./storage";

/** MIDI packs (ZIP files, folders, single files) are copied into the browser:
 * they are small, and stay available without the folder or its permission. */
export type MidiPackInfo = { id: string; name: string; files: number; dirs: number };
/** All files of a pack one after another in `bytes`, in the order of `dirs`:
 * file i lies between ends[i - 1] and ends[i], as its ZIP stored it. */
export type MidiPack = SampleIndex & { bytes: Uint8Array<ArrayBuffer>; ends: Uint32Array; deflated: Uint8Array };
export type PickedFile = { path: string; file: File };

const PACKS = "midiPacks", LOOSE = "Einzelne Dateien";
const packKey = (id: string) => `midi-pack:${id}`;
const MIDI = /\.(mid|midi)$/i, ZIP = /\.zip$/i;
/** Larger ones are no chord progressions, or no MIDI files. */
const MAX_MIDI_BYTES = 4 << 20, MAX_INNER_ZIP_BYTES = 200 << 20;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byName = (a: string, b: string) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
/** Hidden files and what macOS adds to a ZIP. */
const hidden = (path: string) => /(^|\/)(\.[^/]|__MACOSX\/)/.test(path);

/** Packs that could not be stored are kept until the page is closed. */
const session = new Map<string, { info: MidiPackInfo; pack: MidiPack }>();
const loaded = new Map<string, Promise<MidiPack | undefined>>();

const stored = async () => await readStored<MidiPackInfo[]>(PACKS).catch(() => undefined) ?? [];
const allPacks = async () => [...await stored(), ...[...session.values()].map(({ info }) => info)];
/** A pack that could not be stored hides the stored one it replaces. */
export async function midiPacks(): Promise<MidiPackInfo[]> {
  const kept = new Set([...session.values()].map(({ info }) => info.name));
  return (await allPacks()).filter(({ id, name }) => session.has(id) || !kept.has(name)).sort((a, b) => byName(a.name, b.name));
}
export function loadMidiPack(id: string): Promise<MidiPack | undefined> {
  const kept = session.get(id);
  if (kept) return Promise.resolve(kept.pack);
  let pack = loaded.get(id);
  if (!pack) loaded.set(id, pack = readStored<MidiPack>(packKey(id)).catch(() => undefined));
  return pack;
}
export async function removeMidiPack(id: string) {
  loaded.delete(id);
  if (session.delete(id)) return;
  await updateStored(PACKS, (list) => ((list as MidiPackInfo[] | undefined) ?? []).filter((info) => info.id !== id), {}, [packKey(id)]);
}

const range = ({ ends }: MidiPack, index: number) => [index ? ends[index - 1] : 0, ends[index]] as const;
export async function midiPackFile(pack: MidiPack, path: string): Promise<Uint8Array<ArrayBuffer>> {
  const slash = path.lastIndexOf("/"), folder = path.slice(0, Math.max(0, slash)), name = path.slice(slash + 1);
  let index = 0;
  for (const dir of pack.dirs) {
    if (dir.path === folder) {
      const data = pack.bytes.slice(...range(pack, index + dir.files.indexOf(name)));
      return pack.deflated[index + dir.files.indexOf(name)] ? inflate(data, MAX_MIDI_BYTES) : data;
    }
    index += dir.files.length;
  }
  throw new Error(`„${name}“ wurde nicht gefunden.`);
}

/** Folders in preorder with natural sorting, as the sample folders' index. */
function makePack(files: PackedFile[]): MidiPack {
  // A folder around everything only repeats the pack's name.
  for (let slash; (slash = files[0].path.indexOf("/")) >= 0;) {
    const outer = files[0].path.slice(0, slash + 1);
    if (!files.every(({ path }) => path.startsWith(outer))) break;
    files = files.map((file) => ({ ...file, path: file.path.slice(outer.length) }));
  }
  const folders = new Map<string, Map<string, PackedFile>>([["", new Map()]]);
  for (const file of files) {
    const slash = file.path.lastIndexOf("/"), folder = file.path.slice(0, Math.max(0, slash));
    for (let end = folder.length; end > 0 && !folders.has(folder.slice(0, end)); end = folder.lastIndexOf("/", end - 1))
      folders.set(folder.slice(0, end), new Map());
    folders.get(folder)!.set(file.path.slice(slash + 1), file);
  }
  const preorder = (a: string[], b: string[]) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return byName(a[i], b[i]);
    return a.length - b.length;
  };
  const paths = [...folders.keys()].map((path) => path ? path.split("/") : []).sort(preorder).map((parts) => parts.join("/"));
  const ordered: PackedFile[] = [];
  const dirs = paths.map((path): SampleDir => {
    const content = folders.get(path)!, names = [...content.keys()].sort(byName);
    for (const name of names) ordered.push(content.get(name)!);
    return { path, files: names };
  });
  const bytes = new Uint8Array(ordered.reduce((size, { data }) => size + data.length, 0)), ends = new Uint32Array(ordered.length);
  let end = 0;
  ordered.forEach(({ data }, i) => { bytes.set(data, end); ends[i] = end += data.length; });
  return { dirs, bytes, ends, deflated: Uint8Array.from(ordered, ({ deflated }) => +deflated) };
}

/** The MIDI files of a ZIP, also of the ZIP files in it. */
async function unpack(zip: Blob, prefix = "", outer = true): Promise<PackedFile[]> {
  const result: PackedFile[] = [];
  for await (const file of readPackedFiles(zip, (path) => !hidden(path) && MIDI.test(path), MAX_MIDI_BYTES))
    result.push({ ...file, path: prefix + file.path });
  if (!outer) return result;
  for await (const { path, data, deflated } of readPackedFiles(zip, (path) => !hidden(path) && ZIP.test(path), MAX_INNER_ZIP_BYTES)) {
    const inner = new Blob([deflated ? await inflate(data, MAX_INNER_ZIP_BYTES) : data]);
    result.push(...await unpack(inner, `${prefix}${path.replace(ZIP, "")}/`, false));
  }
  return result;
}

/** Takes the MIDI files from picked or dropped files into packs: one per ZIP
 * and folder, single files together. A pack of the same name is replaced,
 * single files join the earlier ones. Returns the first new file as
 * "pack/path", as the lists name it. */
export async function addMidiFiles(picked: PickedFile[], report: (files: number) => void) {
  const packs = new Map<string, PackedFile[]>(), problems: string[] = [];
  let count = 0, lastReport = performance.now();
  const add = (name: string, files: PackedFile[]) => {
    const pack = packs.get(name) ?? [];
    packs.set(name, pack);
    for (const file of files) pack.push(file);
    count += files.length;
  };
  for (const { path, file } of picked) {
    const slash = path.indexOf("/"), folder = slash < 0 ? undefined : path.slice(0, slash), inside = path.slice(slash + 1);
    if (hidden(path)) continue;
    try {
      if (ZIP.test(path)) {
        const files = await unpack(file, folder === undefined ? "" : `${inside.replace(ZIP, "")}/`);
        if (files.length) add(folder ?? path.replace(ZIP, ""), files);
        else if (folder === undefined) problems.push(`„${file.name}“ enthält keine MIDI-Dateien.`);
      } else if (MIDI.test(path) && file.size && file.size <= MAX_MIDI_BYTES)
        add(folder ?? LOOSE, [{ path: inside, data: new Uint8Array(await file.arrayBuffer()), deflated: false }]);
    } catch (error) {
      problems.push(`„${file.name}“: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (performance.now() - lastReport > 100) {
      report(count);
      await nextSlice();
      lastReport = performance.now();
    }
  }
  if (!packs.size && !problems.length) problems.push("Keine MIDI-Dateien gefunden (.mid, .midi oder ZIP).");
  let first: string | undefined;
  for (const [name, files] of packs) {
    const wanted = files[0], named = (info: MidiPackInfo) => info.name === name;
    if (name === LOOSE) for (const { id } of (await midiPacks()).filter(named)) {
      const pack = await loadMidiPack(id);
      let index = 0;
      // The new ones come last: they win over earlier files of the same name.
      if (pack) files.unshift(...pack.dirs.flatMap((dir) => dir.files.map((file) => {
        const data = pack.bytes.slice(...range(pack, index));
        return { path: file, data, deflated: !!pack.deflated[index++] };
      })));
    }
    const pack = makePack(files), id = newNoteId();
    const info: MidiPackInfo = { id, name, files: pack.ends.length, dirs: pack.dirs.length - 1 };
    const old = new Set((await allPacks()).filter(named).map((info) => info.id));
    for (const id of old) { session.delete(id); loaded.delete(id); }
    try {
      await updateStored(PACKS, (list) => [...((list as MidiPackInfo[] | undefined) ?? []).filter((info) => !old.has(info.id)), info],
        { [packKey(id)]: pack }, [...old].map(packKey));
      loaded.set(id, Promise.resolve(pack));
    } catch {
      session.set(id, { info, pack });
      problems.push(`„${name}“ konnte nicht im Browser gespeichert werden und bleibt nur bis zum Schließen der Seite.`);
    }
    if (first !== undefined) continue;
    if (name === LOOSE) first = `${id}/${wanted.path}`;
    else {
      const dir = pack.dirs.find((dir) => dir.files.length)!;
      first = `${id}/${dir.path && `${dir.path}/`}${dir.files[0]}`;
    }
  }
  return { first, problems };
}

/** The files of a drop, folders included. Everything is asked of the items
 * before the first wait: the drop is over after its event. A page opened as a
 * file cannot read dropped folders this way, only through the file dialog. */
export async function droppedFiles({ items, files }: DataTransfer): Promise<PickedFile[]> {
  const list = [...items].filter((item) => item.kind === "file");
  if (!list.length) return pickedFiles(files);
  const drops = list.map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }));
  const found: PickedFile[] = [];
  const read = async (folder: FileSystemDirectoryEntry, path: string) => {
    const reader = folder.createReader();
    // A folder comes in parts, an empty one ends it.
    for (let part; (part = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail))).length;)
      for (const entry of part) {
        const inside = `${path}/${entry.name}`;
        if (entry.isDirectory) await read(entry as FileSystemDirectoryEntry, inside);
        else if (MIDI.test(entry.name) || ZIP.test(entry.name))
          found.push({ path: inside, file: await new Promise((done, fail) => (entry as FileSystemFileEntry).file(done, fail)) });
      }
  };
  for (const { entry, file } of drops) {
    if (!entry?.isDirectory) { if (file) found.push({ path: file.name, file }); }
    else await read(entry as FileSystemDirectoryEntry, entry.name).catch(() => {
      throw new Error(`Der Ordner „${entry.name}“ lässt sich hier nicht hineinziehen. Bitte über „Ordner …“ auswählen.`);
    });
  }
  return found;
}
export const pickedFiles = (files: FileList): PickedFile[] =>
  [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
