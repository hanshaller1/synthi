import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, KeyboardEvent } from "react";
import { Headphones, Search } from "lucide-react";
import { Modal, Select } from "./components";
import { scaleLabel } from "./chords";
import { MAX_PIANO_NOTES, MAX_STEPS, clamp, patternLabel } from "./model";
import type { Pattern, PianoNote, Track } from "./model";
import { readMidi } from "./midi-file";
import type { MidiFile } from "./midi-file";
import { chordNames, fittingBars, fittingPasses, midiClip, midiSection, placeMidi, scaleShift, withMidi } from "./midi-import";
import { addMidiFiles, droppedFiles, loadMidiPack, midiPackFile, midiPacks, pickedFiles, removeMidiPack } from "./midi-packs";
import type { MidiPack, MidiPackInfo, PickedFile } from "./midi-packs";
import { inScale } from "./piano-tools";
import { folderIndex } from "./sample-browser";
import type { FolderIndex, SampleRows, SampleSource } from "./sample-browser";
import { useSampleRows, useSampleWindow } from "./sample-dialog-list";
import type { PatternEdit } from "./sequence";
import { folderRows, SourceTree } from "./source-tree";
import type { SourceRow } from "./source-tree";
import { readStored, updateStored } from "./storage";

export type MidiPreview = { edit: PatternEdit; range: NonNullable<Pattern["pianoPlayback"]> };
type Props = {
  /** Files dropped on the Piano Roll. */
  files?: Promise<PickedFile[]>;
  track: Track;
  slot: number;
  /** A new length applies to all tracks of the pattern. */
  shared: boolean;
  /** The sequencer runs, and plays another pattern at the moment. */
  elsewhere: boolean;
  playing: boolean;
  ensureAudio: () => Promise<unknown>;
  onPreview: (preview: MidiPreview | null) => void;
  onImport: (edit: PatternEdit, notes: PianoNote[], name: string) => void;
  onClose: () => void;
  notify: (message: string) => void;
};
type Opened = { pack: MidiPack; index: FolderIndex };
type Loaded = { key: string; file?: MidiFile; problem?: string };
const AUTO = "midiPreviewAuto";
const EMPTY: SampleSource = { dirs: [], start: 0, end: 0 };
const MAX_CHORDS = 24;
const number = new Intl.NumberFormat("de-DE");
const signed = (value: number) => value > 0 ? `+${value}` : String(value).replace("-", "−");
const noItem = () => undefined;
const packOf = (key: string) => key.split("/")[0];
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const fileName = (key: string) => key.slice(key.lastIndexOf("/") + 1).replace(/\.midi?$/i, "");
const melodic = (file: MidiFile) => {
  const parts = file.parts.flatMap((part, i) => part.drums ? [] : [i]);
  return new Set(parts.length ? parts : file.parts.keys());
};
/** Where the dialog was left, for the next time it opens in this tab. */
let lastSource = "", lastExpanded: ReadonlySet<string> = new Set<string>(), lastFile: string | undefined;
let lastOptions = { transpose: "scale", replace: true, repeat: false };

export default function MidiImport({ files, track, slot, shared, elsewhere, playing, ensureAudio, onPreview, onImport, onClose, notify }: Props) {
  const pattern = track.patterns[slot], { division, length, scale } = pattern;
  const [packs, setPacks] = useState<MidiPackInfo[]>();
  const [opened, setOpened] = useState<ReadonlyMap<string, Opened>>(new Map());
  const [source, setSource] = useState(lastSource), [expanded, setExpanded] = useState(lastExpanded);
  const [selected, setSelected] = useState(lastFile);
  const [search, setSearch] = useState(""), [cursor, setCursor] = useState<{ rows: SampleRows; index: number }>();
  const [reading, setReading] = useState<number>(), [problem, setProblem] = useState("");
  const busy = useRef(false), started = useRef(false), mounted = useRef(false);

  const [auto, setAuto] = useState(true), changedAuto = useRef(false), autoRef = useRef(auto);
  autoRef.current = auto;
  const [options, setOptions] = useState(lastOptions);
  const [bar, setBar] = useState(0), [first, setFirst] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>(), [parts, setParts] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => { lastSource = source; lastExpanded = expanded; lastFile = selected; lastOptions = options; }, [source, expanded, selected, options]);

  const add = async (picked: PickedFile[] | Promise<PickedFile[]>) => {
    if (busy.current) return;
    busy.current = true;
    setReading(0);
    setProblem("");
    try {
      const { first, problems } = await addMidiFiles(await picked, setReading);
      if (!mounted.current) return;
      setPacks(await midiPacks());
      setProblem(problems.join(" "));
      if (!first) return;
      const folder = first.slice(0, first.lastIndexOf("/"));
      setSource(packOf(first));
      setExpanded((current) => new Set([...current, packOf(first), folder]));
      setSearch("");
      select(first);
    } catch (error) {
      if (mounted.current) setProblem(errorText(error));
    } finally {
      busy.current = false;
      setReading(undefined);
    }
  };
  useEffect(() => {
    mounted.current = true;
    if (!started.current) {
      started.current = true;
      void midiPacks().then((list) => {
        setPacks((current) => current ?? list);
        const known = new Set(list.map(({ id }) => id));
        setSource((source) => source && known.has(packOf(source)) || busy.current ? source : list[0]?.id ?? "");
        setSelected((key) => key && known.has(packOf(key)) || busy.current ? key : undefined);
      });
      void readStored<boolean>(AUTO).then((value) => { if (!changedAuto.current && typeof value === "boolean") setAuto(value); }).catch(() => {});
      if (files) void add(files);
    }
    list.ref.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; };
  }, []);

  // Packs are read when they are looked into.
  const current = packOf(source), folder = source.slice(current.length + 1);
  const name = packs?.find(({ id }) => id === current)?.name;
  const needed = (packs ?? []).map(({ id }) => id).filter((id) => id === current || expanded.has(id) || selected && id === packOf(selected)).join("/");
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    for (const id of needed.split("/")) if (id && !opened.has(id)) void (async () => {
      const pack = await loadMidiPack(id), index = pack && await folderIndex(pack, signal);
      if (signal.aborted) return;
      if (index) setOpened((opened) => new Map(opened).set(id, { pack, index }));
      else setProblem("Dieses Pack ist nicht mehr im Browser gespeichert. Bitte neu hinzufügen.");
    })();
    return () => controller.abort();
  }, [needed]);
  const index = opened.get(current)?.index;
  const collection = useMemo<SampleSource>(() => {
    const start = index?.positions.get(folder);
    return index && start !== undefined ? { dirs: index.dirs, start, end: index.ends[start], folder: current, name } : EMPTY;
  }, [index, folder, current, name]);
  const result = useSampleRows(collection, search, 0, noItem);
  const rows = result?.rows, count = result?.count ?? 0;
  const list = useSampleWindow(count, collection);
  const rowOf = (key: string | undefined) => {
    if (rows && key) for (let i = 0; i < count; i++) if (rows.key(i) === key) return i;
    return -1;
  };
  useEffect(() => {
    const index = rowOf(selected);
    if (!rows || index < 0) return;
    setCursor({ rows, index });
    list.reveal(index);
  }, [rows]);
  const treeRows = useMemo(() => (packs ?? []).flatMap(({ id, name, files, dirs }): SourceRow[] => {
    const index = opened.get(id)?.index;
    return [{ id, name, detail: files, level: 1, branch: dirs > 0 }, ...(index ? folderRows(id, index, expanded) : [])];
  }), [packs, opened, expanded]);

  // The file: read when selected, played as soon as it is read.
  const wanted = useRef(false);
  const select = (key: string) => {
    const play = wanted.current = autoRef.current;
    // Audio is requested from the gesture, before any reads.
    if (play) void ensureAudio().catch(() => undefined);
    else onPreview(null);
    if (key !== selected) setSelected(key);
    else if (play && preview) onPreview(preview);
  };
  const pack = selected ? opened.get(packOf(selected))?.pack : undefined;
  useEffect(() => {
    if (!selected || !pack) return;
    let active = true;
    void midiPackFile(pack, selected.slice(packOf(selected).length + 1)).then(readMidi).then((file) => {
      if (!active) return;
      setLoaded({ key: selected, file });
      setParts(melodic(file));
      setFirst(0);
    }).catch((error) => {
      if (!active) return;
      setLoaded({ key: selected, problem: errorText(error) });
      if (wanted.current) onPreview(null);
    });
    return () => { active = false; };
  }, [selected, pack]);

  const file = selected ? loaded?.file : undefined;
  const from = Math.min(bar * division, MAX_STEPS - division);
  const clip = useMemo(() => file && midiClip(file, parts), [file, parts]);
  const fitting = clip ? fittingBars(clip, division, from) : 1;
  // The part with the chosen bar: "Ab Takt" changes how many bars a part has.
  const partStart = clip ? Math.floor(Math.min(first, clip.bars - 1) / fitting) * fitting : 0;
  const section = useMemo(() => clip && midiSection(clip, division, from, partStart), [clip, division, from, partStart]);
  const fitted = useMemo(() => clip && scale.enabled ? scaleShift(clip.notes, scale) : 0, [clip, scale]);
  const inKey = options.transpose === "scale" && scale.enabled, transpose = inKey ? fitted : +options.transpose || 0;
  const passes = section ? fittingPasses(section, pattern, from) : 1;
  const placed = useMemo(() => section?.notes.length ? placeMidi(section, division, { from, transpose, passes: options.repeat ? passes : 1 }) : undefined,
    [section, division, from, transpose, options.repeat && passes]);
  const preview = useMemo<MidiPreview | undefined>(() => placed && {
    edit: (pattern) => withMidi(pattern, placed, options.replace), range: { start: placed.from, end: placed.end, loop: true },
  }, [placed, options.replace]);
  useEffect(() => {
    if (wanted.current) onPreview(preview ?? null);
  }, [preview]);
  useEffect(() => { if (!playing) wanted.current = false; }, [playing]);
  const chords = useMemo(() => section ? chordNames(section.notes, transpose) : [], [section, transpose]);

  const replaced = placed && options.replace ? pattern.notes.filter(({ start }) => start >= placed.from && start < placed.end).length : 0;
  const total = pattern.notes.length - replaced + (placed?.notes.length ?? 0);
  const outside = scale.enabled && placed ? placed.notes.filter(({ note }) => !inScale(note, scale)).length : 0;
  const canImport = !!placed && !!selected && loaded?.key === selected && total <= MAX_PIANO_NOTES && reading === undefined;
  const run = () => { if (canImport) onImport(preview!.edit, placed.notes, fileName(selected)); };
  const togglePlay = () => {
    if (playing || !preview) { onPreview(null); return; }
    wanted.current = true;
    onPreview(preview);
  };

  const choose = (index: number) => {
    if (!rows || index < 0 || index >= count) return;
    setCursor({ rows, index });
    select(rows.key(index));
  };
  const listKey = (event: KeyboardEvent) => {
    if (event.key === "Enter") { event.preventDefault(); run(); return; }
    if (event.key === " ") { event.preventDefault(); togglePlay(); return; }
    const at = cursor?.rows === rows ? cursor?.index ?? -1 : -1;
    const next = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1
      : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : undefined;
    if (next === undefined || !count) return;
    event.preventDefault();
    const index = clamp(next, 0, count - 1);
    choose(index);
    list.reveal(index);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    void add(droppedFiles(event.dataTransfer));
  };
  const remove = async () => {
    if (!name || !window.confirm(`„${name}“ aus PHASE entfernen? Die Originaldatei bleibt unverändert.`)) return;
    if (selected && packOf(selected) === current) { onPreview(null); setSelected(undefined); }
    await removeMidiPack(current).catch((error) => notify(errorText(error)));
    const left = await midiPacks();
    setPacks(left);
    setSource(left[0]?.id ?? "");
  };
  const picker = (label: string, attributes: object) => <label className="small-button upload" tabIndex={0} role="button"
    onKeyDown={event => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); event.currentTarget.querySelector("input")?.click(); } }}>
    {label}
    <input type="file" multiple {...attributes} disabled={reading !== undefined}
      onChange={event => { const files = event.currentTarget.files; if (files?.length) void add(pickedFiles(files)); event.currentTarget.value = ""; }} />
  </label>;

  const low = section ? Math.min(...section.notes.map(({ note }) => note)) : 0, high = section ? Math.max(...section.notes.map(({ note }) => note)) : 0;
  const beats = section ? section.bars * section.bar : 1, row = 66 / Math.max(12, high - low + 1);
  const steps = placed ? Math.max(length, placed.end) : length;
  const about = !selected ? "Keine Datei gewählt" : loaded?.problem ?? [fileName(selected), clip && `${clip.bars} ${clip.bars === 1 ? "Takt" : "Takte"}`,
    chords.length && chords.slice(0, MAX_CHORDS).join(" – ") + (chords.length > MAX_CHORDS ? " …" : "")].filter(Boolean).join(" · ");
  return <Modal title="MIDI importieren" subtitle={`Akkordfolgen und Melodien in Track ${track.id + 1} · Pattern ${patternLabel(slot)}`}
    onClose={onClose} onDragOver={event => event.preventDefault()} onDrop={drop} wide>
    <div className="samples-dialog">
      <div className="samples-panes">
        <div className="samples-pane">
          <div className="eyebrow">PACKS</div>
          <SourceTree label="MIDI-Packs" rows={treeRows} source={source} expanded={expanded} busy={() => busy.current}
            onSource={setSource} onToggle={id => setExpanded(current => {
              const next = new Set(current);
              if (!next.delete(id)) next.add(id);
              return next;
            })} />
          <div className="samples-buttons">
            {picker("ZIP / Dateien …", { accept: ".zip,.mid,.midi" })}
            {picker("Ordner …", { webkitdirectory: "" })}
            <button type="button" className="small-button" disabled={!name || reading !== undefined} onClick={() => void remove()}>Entfernen</button>
          </div>
          {problem && <small className="plugin-message" role="alert">{problem}</small>}
        </div>
        <div className="samples-pane">
          <div className="samples-buttons">
            <label className="search-field"><Search size={14} />
              <input aria-label="MIDI-Dateien suchen" placeholder="Datei- und Ordnernamen suchen" value={search}
                onChange={event => setSearch(event.target.value)} />
            </label>
          </div>
          <div className="samples-scroll custom-library" role="listbox" aria-label="MIDI-Dateien" tabIndex={0}
            aria-activedescendant={cursor?.rows === rows && cursor && cursor.index >= list.first && cursor.index < list.last ? `midi-row-${cursor.index}` : undefined}
            ref={list.ref} onScroll={list.measure} onKeyDown={listKey}>
            <div className="samples-spacer" style={{ height: list.height }}>
              <ul role="presentation" style={{ top: list.offset }}>
                {Array.from({ length: Math.max(0, list.last - list.first) }, (_, i) => {
                  const index = list.first + i, key = rows!.key(index), path = key.slice(source.length + 1, Math.max(0, key.lastIndexOf("/")));
                  return <li key={key} id={`midi-row-${index}`} role="option" aria-selected={key === selected}
                    aria-posinset={index + 1} aria-setsize={count} className={key === selected ? "current" : ""}
                    onClick={() => { list.ref.current?.focus({ preventScroll: true }); choose(index); }} onDoubleClick={run}>
                    <span title={fileName(key)}>{fileName(key)}</span>
                    {path && <small className="samples-path" title={path}>{path}</small>}
                  </li>;
                })}
              </ul>
            </div>
            {!count && <p className="plugin-message">{reading !== undefined ? "Dateien werden gelesen …"
              : packs && !packs.length ? "Noch keine MIDI-Packs. Ein heruntergeladenes Pack als ZIP-Datei hierher ziehen oder links auswählen – entpacken ist nicht nötig. Einzelne MIDI-Dateien und Ordner gehen auch. PHASE merkt sich die Packs in diesem Browser."
              : packs && result && index ? "Keine MIDI-Dateien in dieser Ansicht." : "Liste wird gelesen …"}</p>}
          </div>
          <div className="samples-buttons samples-status">
            <small role="status">{reading !== undefined ? `${number.format(reading)} MIDI-Dateien gelesen …` : `${number.format(count)} angezeigt`}</small>
            <small>↑ ↓ blättern · Leertaste vorhören · Enter importieren</small>
          </div>
        </div>
      </div>
      <div className="samples-preview sample-editor-info">
        <svg className="waveform sample-preview" viewBox="0 0 200 70" preserveAspectRatio="none" role="img" aria-label="Notenvorschau">
          {section && Array.from({ length: section.bars - 1 }, (_, i) => <rect key={i} x={(i + 1) * section.bar / beats * 200} width=".3" height="70" fill="currentColor" opacity=".3" />)}
          {section?.notes.map((note, i) => <rect key={i} x={note.start / beats * 200} width={Math.max(.6, (Math.min(note.end, beats) - note.start) / beats * 200 - .4)}
            y={68 - (note.note - low + 1) * row} height={Math.max(1, row * .85)} fill="currentColor" opacity={.35 + note.velocity * .5} />)}
        </svg>
        <span title={about} style={{ gridColumn: "2 / 4" }}>{about}</span>
        <button type="button" className="small-button" disabled={!preview && !playing} onClick={togglePlay}>
          <Headphones size={12} /> {playing ? "STOPP" : "VORHÖREN"}
        </button>
        <button type="button" className={`small-button ${auto ? "on" : ""}`} aria-pressed={auto} title="Beim Auswählen automatisch vorhören"
          onClick={() => { changedAuto.current = true; setAuto(!auto); void updateStored(AUTO, () => !auto).catch(() => {}); }}>AUTO</button>
      </div>
      {file && file.parts.length > 1 && <div className="samples-buttons">
        <span className="eyebrow">SPUREN</span>
        {file.parts.map((part, i) => <button type="button" className={`small-button ${parts.has(i) ? "on" : ""}`} key={i} aria-pressed={parts.has(i)}
          onClick={() => setParts(current => { const next = new Set(current); if (!next.delete(i)) next.add(i); return next; })}>
          {part.name}{part.drums ? " · Drums" : ""}</button>)}
      </div>}
      <div className="samples-buttons samples-status">
        <div className="samples-buttons">
          <span className="eyebrow">EINFÜGEN</span>
          <Select label="Transponieren" value={inKey ? "scale" : transpose} onChange={transpose => setOptions(current => ({ ...current, transpose }))}>
            {scale.enabled && <option value="scale">{`In ${scaleLabel(scale)}: ${fitted ? signed(fitted) : "passt"}`}</option>}
            {Array.from({ length: 25 }, (_, i) => 12 - i).map(value => <option key={value} value={value}>
              {value ? `${signed(value)} ${Math.abs(value) === 1 ? "Halbton" : "Halbtöne"}` : "Originaltonhöhe"}</option>)}
          </Select>
          <Select label="Ab Takt" value={from / division} onChange={value => setBar(+value)}>
            {Array.from({ length: Math.floor(MAX_STEPS / division) }, (_, i) => <option key={i} value={i}>Ab Takt {i + 1}</option>)}
          </Select>
          {clip && section && clip.bars > fitting && <Select label="Takte der Datei" value={partStart} onChange={value => setFirst(+value)}>
            {Array.from({ length: Math.ceil(clip.bars / fitting) }, (_, i) => i * fitting).map(value => <option key={value} value={value}>
              Takte {value + 1}–{Math.min(clip.bars, value + fitting)} von {clip.bars}</option>)}
          </Select>}
          <Select label="Vorhandene Noten" value={options.replace ? "replace" : "add"} onChange={value => setOptions(current => ({ ...current, replace: value === "replace" }))}>
            <option value="replace">Noten im Bereich ersetzen</option><option value="add">Zu Noten hinzufügen</option>
          </Select>
          <button type="button" className={`small-button ${options.repeat ? "on" : ""}`} aria-pressed={options.repeat}
            title="Wiederholt die Datei, bis das Pattern gefüllt ist" onClick={() => setOptions(current => ({ ...current, repeat: !current.repeat }))}>
            Wiederholen{passes > 1 ? ` ×${passes}` : ""}</button>
        </div>
        <button type="button" className="primary-button" disabled={!canImport} onClick={run}>Importieren</button>
      </div>
      {placed && <div className="sample-editor-info">
        {steps > length && <span>Das Pattern wird von {length} auf {steps} Steps verlängert{shared ? ", auf allen Tracks" : ""}.</span>}
        {replaced > 0 && <span>{replaced === 1 ? "1 vorhandene Note wird" : `${replaced} vorhandene Noten werden`} ersetzt.</span>}
        {clip && clip.bars > fitting && <span>Ein Pattern hat höchstens {MAX_STEPS} Steps. In gröberer Step-Auflösung passen mehr Takte hinein.</span>}
        {outside > 0 && <span>{outside} von {placed.notes.length} Noten liegen außerhalb der Skala.</span>}
        {track.patch.voiceMode === "mono" && new Set(placed.notes.map(({ start }) => start)).size < placed.notes.length &&
          <span>Track {track.id + 1} spielt mono: Von einem Akkord klingt nur ein Ton.</span>}
        {total > MAX_PIANO_NOTES && <span>Höchstens {number.format(MAX_PIANO_NOTES)} Noten pro Pattern.</span>}
        {playing && elsewhere && <span>Zu hören, sobald Pattern {patternLabel(slot)} wieder spielt.</span>}
      </div>}
    </div>
  </Modal>;
}
