import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Merge, Play, Plus, Scissors, Star, Trash2, Upload } from "lucide-react";
import { IconButton, Modal, NumberInput, Select } from "./components";
import { noteName } from "./model";
import type { Patch } from "./model";
import {
  VOICE_FIRST_KEY, VOICE_LANGUAGES, VOICE_MAX_PHRASES, VOICE_MAX_STYLES, VOICE_MAX_TAKES, VOICE_MODELS, VOICE_PRESETS, VOICE_SLICE_KINDS,
  activeTake, applyVoiceText, duplicateSlice, makeVoiceBank, markOf, mergeSlice, removeSlice, sliceName, splitPhrases, splitSlice,
  syncVoiceSlices, visibleSlices, VOICE_GROUPS,
} from "./voice-model";
import type { LexiconEntry, VoiceBank, VoiceBankWriter, VoicePhrase, VoiceSlice, VoiceSliceKind, VoiceStyle, VoiceTake } from "./voice-model";
import { importRecording, renderPhrase, takeSignature } from "./voice-synth";
import { PIPER_GERMAN_URL, PIPER_RUNTIME, PIPER_VOICES_URL, deletePiperVoice, hasPiperRuntime, importPiperRuntime, importPiperVoice, piperVoices } from "./piper";
import type { PiperVoice } from "./piper";

/* ------------------------------------------------------------ waveform */
const peakCache = new Map<string, Float32Array>();
/** Peaks of a take (16-bit mono WAV written by voice-synth), 2000 points. */
function takePeaks(audio: string) {
  const cached = peakCache.get(audio);
  if (cached) return cached;
  const raw = atob(audio.slice(audio.indexOf(",") + 1)), count = Math.max(0, (raw.length - 44) >> 1), points = 2000;
  const peaks = new Float32Array(points), stride = Math.max(1, Math.floor(count / points));
  for (let p = 0; p < points; p++) {
    let peak = 0;
    for (let i = p * stride; i < Math.min(count, (p + 1) * stride); i += 2) {
      const at = 44 + i * 2;
      let v = raw.charCodeAt(at) | raw.charCodeAt(at + 1) << 8;
      if (v > 32767) v -= 65536;
      peak = Math.max(peak, Math.abs(v) / 32768);
    }
    peaks[p] = peak;
  }
  if (peakCache.size > 48) peakCache.clear();
  peakCache.set(audio, peaks);
  return peaks;
}
/** A take's waveform between `from` and `to` seconds, with regions drawn
 * over it; clicking a region calls onRegion. 200 × 70 units like the other
 * source displays. */
export function VoiceWave({ take, from = 0, to, regions = [], selected, onRegion }: {
  take: VoiceTake; from?: number; to?: number;
  regions?: { id: number; start: number; end: number; label?: string }[];
  selected?: number; onRegion?: (id: number) => void;
}) {
  const end = Math.max(from + .01, to ?? take.duration), peaks = takePeaks(take.audio);
  const path = useMemo(() => {
    const n = 200, a = from / take.duration * peaks.length, b = end / take.duration * peaks.length;
    const values = Array.from({ length: n }, (_, i) => {
      let p = 0;
      for (let k = Math.floor(a + (b - a) * i / n); k < Math.max(Math.floor(a + (b - a) * (i + 1) / n), Math.floor(a + (b - a) * i / n) + 1); k++) p = Math.max(p, peaks[k] ?? 0);
      return p;
    });
    return values.map((v, i) => `${i},${35 - v * 33}`).join(" ") + " " + values.map((_, i) => `${n - 1 - i},${35 + values[n - 1 - i] * 33}`).join(" ");
  }, [peaks, from, end, take.duration]);
  const x = (t: number) => (t - from) / (end - from) * 200;
  return <svg className="waveform voice-wave" viewBox="0 0 200 70" preserveAspectRatio="none" role="img" aria-label="Wellenform">
    <polygon points={path} fill="currentColor" opacity=".65" />
    {regions.map((r) => <g key={r.id} className={`voice-region ${r.id === selected ? "selected" : ""}`} onClick={onRegion ? () => onRegion(r.id) : undefined}>
      <rect x={x(r.start)} y="0" width={Math.max(.5, x(r.end) - x(r.start))} height="70" />
      <line x1={x(r.start)} x2={x(r.start)} y1="0" y2="70" />
      {r.label && <text x={x(r.start) + 1.5} y="9">{r.label}</text>}
    </g>)}
  </svg>;
}
/** Start and end of a slice on the phrase's current take. */
export function sliceRegion(bank: VoiceBank, slice: VoiceSlice) {
  const phrase = bank.phrases.find((p) => p.id === slice.phrase), take = phrase && activeTake(phrase);
  const mark = take && markOf(take, slice.kind, slice.index);
  if (!take || !mark) return undefined;
  return { take, start: Math.max(0, mark.start + slice.startOffset), end: Math.min(take.duration, mark.end + slice.endOffset) };
}

/* ------------------------------------------------------------ editor */
type Props = {
  patch: Patch;
  onPatch: (p: Partial<Patch>) => void;
  onCheckpoint: () => void;
  /** Binds the selected track and its bank, for a result that arrives later. */
  bindBank: () => VoiceBankWriter;
  onPreview: (audio?: string, start?: number, end?: number) => void;
  onClose: () => void;
};
const STYLE_FIELDS: [keyof VoiceStyle, string, number, number, number, (v: number) => number, (v: number) => number, string][] = [
  // key, label, min, max, step (displayed units), to display, from display, unit
  ["pitch", "Tonhöhe", 40, 400, 1, (v) => v, (v) => v, "Hz"],
  ["melody", "Melodie", 0, 200, 5, (v) => v * 100, (v) => v / 100, "%"],
  ["formant", "Formant", 60, 160, 1, (v) => v, (v) => v, "%"],
  ["rate", "Tempo", 80, 450, 5, (v) => v, (v) => v, "W/min"],
  ["breath", "Hauch", 0, 100, 5, (v) => v * 100, (v) => v / 100, "%"],
  ["whisper", "Flüstern", 0, 100, 5, (v) => v * 100, (v) => v / 100, "%"],
  ["rough", "Rauheit", 0, 100, 5, (v) => v * 100, (v) => v / 100, "%"],
  ["articulation", "Konsonanten", 50, 200, 5, (v) => v * 100, (v) => v / 100, "%"],
  ["variation", "Take-Variation", 0, 100, 5, (v) => v * 100, (v) => v / 100, "%"],
];
const STYLE_HINTS: Partial<Record<keyof VoiceStyle, string>> = {
  pitch: "Mittlere Sprechtonhöhe", melody: "0 % monoton (Roboter), 100 % natürlich, 200 % übertrieben",
  formant: "Unter 100 %: größere, dunklere Stimme; über 100 %: kleinere, hellere", rate: "Wörter pro Minute",
  breath: "Rauschanteil im Klang", whisper: "Weniger Stimme, mehr Luft", rough: "Zittern und Rauheit der Stimme",
  articulation: "Stärke der Konsonanten", variation: "Wie stark sich Tonhöhe und Tempo von Take zu Take unterscheiden",
};
const ms = (s: number) => Math.round(s * 1000);
/** Fields an eSpeak voice uses that a Piper voice does not (its timbre comes from the model). */
const ESPEAK_ONLY = new Set<keyof VoiceStyle>(["pitch", "articulation"]);
const piperLanguage = (espeak: string): VoiceStyle["language"] => espeak === "de" ? "de" : espeak === "en-us" ? "en-US" : "en";

export function VoiceEditor({ patch, onPatch, onCheckpoint, bindBank, onPreview, onClose }: Props) {
  const bank = patch.voiceBank ?? makeVoiceBank();
  const latest = useRef(bank);
  latest.current = bank;
  const [draft, setDraft] = useState(bank.text);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [styleId, setStyleId] = useState(bank.styles[0].id);
  const [phraseId, setPhraseId] = useState<number | undefined>(bank.phrases[0]?.id);
  const [selectedSlice, setSelectedSlice] = useState<number | undefined>();
  // Piper voice packs in this browser.
  const [voices, setVoices] = useState<PiperVoice[]>([]);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const refreshVoices = () => { void piperVoices().then(setVoices).catch(() => setVoices([])); void hasPiperRuntime().then(setRuntimeReady).catch(() => setRuntimeReady(false)); };
  useEffect(refreshVoices, []);
  useEffect(() => { if (!patch.voiceBank) onPatch({ voiceBank: bank }); }, [patch.voiceBank, bank, onPatch]);
  // Closing the editor stops a preview (the callback changes on every render).
  const preview = useRef(onPreview);
  preview.current = onPreview;
  useEffect(() => () => preview.current(), []);
  /** Every edit goes through here, on the newest bank. `checkpoint`: true
   * is one undo step; a field key makes typing or dragging in the same field
   * one step (until another field is edited or 1.5 s pass). */
  const lastField = useRef<{ key: string; at: number } | null>(null);
  const update = (edit: (b: VoiceBank) => VoiceBank, checkpoint: boolean | string = true) => {
    const now = performance.now(), last = lastField.current;
    if (typeof checkpoint === "string") {
      if (!last || last.key !== checkpoint || now - last.at > 1500) onCheckpoint();
      lastField.current = { key: checkpoint, at: now };
    } else {
      lastField.current = null;
      if (checkpoint) onCheckpoint();
    }
    const next = edit(latest.current);
    latest.current = next;
    onPatch({ voiceBank: next });
  };
  const style = bank.styles.find((s) => s.id === styleId) ?? bank.styles[0];
  const phrase = bank.phrases.find((p) => p.id === phraseId) ?? bank.phrases[0];
  const textChanged = draft.replace(/\s+/g, " ").trim() !== bank.text.replace(/\s+/g, " ").trim() || splitPhrases(draft).length !== bank.phrases.length;
  const adopt = () => update((b) => applyVoiceText(b, draft));

  const addTake = (b: VoiceBank, id: number, take: Omit<VoiceTake, "id" | "starred">): VoiceBank => {
    const takeId = b.nextId;
    const phrases = b.phrases.map((p) => {
      if (p.id !== id) return p;
      // Takes of an earlier text only stood in until this one: they go,
      // unless they have a star.
      let takes = [...p.takes.filter((t) => t.text === take.text || t.starred), { ...take, id: takeId, starred: false }];
      // Keep at most VOICE_MAX_TAKES: drop the oldest take without a star.
      while (takes.length > VOICE_MAX_TAKES) {
        const drop = takes.findIndex((t) => !t.starred && t.id !== takeId);
        takes = takes.filter((_, i) => i !== (drop >= 0 ? drop : 0));
      }
      return { ...p, takes, take: takeId };
    });
    return syncVoiceSlices({ ...b, phrases, nextId: takeId + 1 });
  };
  /** Ends a render or import that started from `base`: the result goes to
   * the track and bank it started from, also when the editor was closed or
   * shows another track by now (one undo step); otherwise it is dropped. */
  const finish = (write: VoiceBankWriter, base: VoiceBank, next: VoiceBank) => {
    if (!write(next)) {
      setError("Die Voice-Bank wurde inzwischen geändert (anderes Projekt, Rückgängig oder eine andere Bearbeitung). Das Ergebnis wurde verworfen.");
      return false;
    }
    lastField.current = null;
    if (latest.current === base) latest.current = next;
    return true;
  };
  /** Renders the given phrases one after the other; one undo step. */
  const render = async (ids: number[]) => {
    if (busy || !ids.length) return;
    setError(null);
    const write = bindBank(), base = latest.current;
    let b = textChanged ? applyVoiceText(base, draft) : base;
    try {
      for (const id of ids) {
        const target = b.phrases.find((p) => p.id === id);
        if (!target || target.recording) continue;
        setBusy(`Rendere „${target.text}“ …`);
        const s = b.styles.find((x) => x.id === target.style) ?? b.styles[0];
        b = addTake(b, id, await renderPhrase(target, s, b.lexicon));
      }
      finish(write, base, b);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const outdated = (p: VoicePhrase, t: VoiceTake | undefined) => !p.recording && !!t &&
    t.signature !== takeSignature(p, bank.styles.find((s) => s.id === p.style) ?? bank.styles[0], bank.lexicon);
  const stale = bank.phrases.filter((p) => !p.recording && (!activeTake(p) || outdated(p, activeTake(p)))).map((p) => p.id);

  const editPhrase = (id: number, patchPhrase: Partial<VoicePhrase>, checkpoint: boolean | string = true) =>
    update((b) => syncVoiceSlices({ ...b, phrases: b.phrases.map((p) => p.id === id ? { ...p, ...patchPhrase } : p) }), checkpoint);
  const editStyle = (values: Partial<VoiceStyle>) =>
    update((b) => ({ ...b, styles: b.styles.map((s) => s.id === style.id ? { ...s, ...values } : s) }), `style:${style.id}:${Object.keys(values).join()}`);
  // Loading keeps VOICE_MAX_STYLES styles (see sanitizeVoiceBank): a further
  // one would be gone after loading and its phrases would speak with another.
  const stylesFull = bank.styles.length >= VOICE_MAX_STYLES;
  const addStyle = (preset: VoiceStyle) => update((b) => {
    if (b.styles.length >= VOICE_MAX_STYLES) return b;
    const id = b.nextId;
    setStyleId(id);
    return { ...b, styles: [...b.styles, { ...preset, id, language: style.language }], nextId: id + 1 };
  });
  const removeStyle = () => update((b) => {
    const rest = b.styles.filter((s) => s.id !== style.id);
    setStyleId(rest[0].id);
    return { ...b, styles: rest, phrases: b.phrases.map((p) => p.style === style.id ? { ...p, style: rest[0].id } : p) };
  });
  const auditionStyle = async () => {
    if (busy) return;
    setBusy("Rendere Hörprobe …");
    setError(null);
    try {
      const sample: VoicePhrase = { id: 0, text: style.language === "de" ? "Das ist meine Stimme." : "This is my voice.", style: style.id, pauseMs: 0, pauseSteps: 0, take: 0, takes: [] };
      const take = await renderPhrase(sample, style, bank.lexicon);
      onPreview(take.audio, take.phrase.start, take.phrase.end);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const full = bank.phrases.length >= VOICE_MAX_PHRASES;
  const importFile = async (file: File) => {
    const base = latest.current;
    // A bank keeps at most VOICE_MAX_PHRASES phrases (see sanitizeVoiceBank):
    // a further recording would be gone after loading.
    if (base.phrases.length >= VOICE_MAX_PHRASES) {
      setError(`Höchstens ${VOICE_MAX_PHRASES} Phrasen. Für eine weitere Aufnahme zuerst eine Phrase aus dem Text entfernen.`);
      return;
    }
    const write = bindBank();
    setBusy(`Importiere ${file.name} …`);
    setError(null);
    try {
      const name = file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Aufnahme";
      const take = await importRecording(file, name);
      const id = base.nextId, takeId = id + 1;
      const recording: VoicePhrase = { id, text: name, style: base.styles[0].id, pauseMs: 0, pauseSteps: 0, take: takeId, takes: [{ ...take, id: takeId, starred: false }], recording: true };
      // The recording joins the text as its own phrase, at the end.
      const next = syncVoiceSlices({ ...base, text: [...splitPhrases(base.text), name].join(" | "), phrases: [...base.phrases, recording], nextId: takeId + 1 });
      const shown = latest.current === base;
      if (finish(write, base, next) && shown) {
        setPhraseId(id);
        setDraft((d) => [...splitPhrases(d), name].join(" | "));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const slices = visibleSlices(bank);
  const phraseSlices = phrase ? slices.filter((s) => s.phrase === phrase.id) : [];
  const take = phrase && activeTake(phrase);
  const editSlice = (id: number, values: Partial<VoiceSlice>) =>
    update((b) => ({ ...b, slices: b.slices.map((s) => s.id === id ? { ...s, ...values } : s) }), `slice:${id}:${Object.keys(values).join()}`);
  const playSlice = (slice: VoiceSlice) => {
    const region = sliceRegion(bank, slice);
    setSelectedSlice(slice.id);
    if (region) onPreview(region.take.audio, region.start, region.end);
  };
  const editLexicon = (lexicon: LexiconEntry[], field?: string) => update((b) => ({ ...b, lexicon }), field ?? true);

  return createPortal(<Modal title="DA_VOICE · Text & Stimmen" subtitle={busy ?? (stale.length ? `${stale.length} Phrase(n) ohne aktuellen Take` : `${slices.length} Slices`)} onClose={onClose} wide>
    {/* Disabled while rendering: the render ends with the bank it started from. */}
    <fieldset className="voice-editor" disabled={!!busy}>
      {error && <p className="voice-error" role="alert">{error}</p>}
      <section className="voice-text">
        <h4>Text</h4>
        <textarea aria-label="Text der Stimme" value={draft} maxLength={600} rows={2} onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => { if (textChanged) adopt(); }} />
        <div className="voice-row">
          <small>| trennt Phrasen. Jede Phrase hat eine eigene Stimme und Pause; Wörter und Silben werden zu Slices.</small>
          <button type="button" className="small-button" disabled={!!busy || !stale.length && !textChanged} onClick={() => void render(textChanged ? splitPhrases(draft).map((_, i) => applyVoiceText(latest.current, draft).phrases[i].id) : stale)}>
            {textChanged ? "Übernehmen & rendern" : stale.length ? `Rendern (${stale.length})` : "Alles aktuell"}
          </button>
          <label className="small-button upload" title={full ? `Höchstens ${VOICE_MAX_PHRASES} Phrasen: zuerst eine Phrase aus dem Text entfernen`
            : "Eine eigene Aufnahme (WAV, MP3 …) als weitere Phrase; Teile werden an Pausen geschnitten"}>
            <Upload size={12} /> Aufnahme
            <input type="file" accept="audio/*" disabled={!!busy || full} onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void importFile(f); }} />
          </label>
        </div>
      </section>

      <section className="voice-phrases">
        <h4>Phrasen</h4>
        <table>
          <thead><tr><th>#</th><th>Phrase</th><th>Stimme</th><th>Pause ms</th><th>+ Steps</th><th>Takes</th><th /></tr></thead>
          <tbody>
            {bank.phrases.map((p, i) => {
              const current = activeTake(p);
              return <tr key={p.id} className={p.id === phrase?.id ? "selected" : ""} onClick={() => setPhraseId(p.id)}>
                <td>{i + 1}</td>
                <td className="voice-phrase-text">{p.text}{outdated(p, current) && (current && current.text !== p.text
                  ? <em title={`Der Take spricht noch „${current.text}“: neu rendern`}> · alter Text</em>
                  : <em title="Stimme oder Lexikon geändert: neu rendern"> · veraltet</em>)}{p.recording && <em> · Aufnahme</em>}</td>
                <td>{p.recording ? "–" : <Select label={`Stimme von Phrase ${i + 1}`} value={p.style} onChange={(v) => editPhrase(p.id, { style: +v })}>
                  {bank.styles.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>}</td>
                <td><NumberInput drag aria-label={`Pause nach Phrase ${i + 1} in ms`} min={0} max={10000} step={10} value={p.pauseMs} onChange={(v) => editPhrase(p.id, { pauseMs: v }, `pause:${p.id}`)} /></td>
                <td><NumberInput drag aria-label={`Pause nach Phrase ${i + 1} in Steps`} min={0} max={64} value={p.pauseSteps} onChange={(v) => editPhrase(p.id, { pauseSteps: v }, `steps:${p.id}`)} /></td>
                <td><div className="voice-takes">
                  {p.takes.map((t, k) => <span key={t.id} className={`voice-take ${t.id === current?.id ? "on" : ""} ${!p.recording && t.text !== p.text ? "old-text" : ""}`}>
                    <button type="button" title={!p.recording && t.text !== p.text
                      ? `Take ${k + 1} spricht noch den alten Text „${t.text}“ und spielt, bis die Phrase neu gerendert ist (+ Take oder Rendern; ohne ★ wird er dabei entfernt). Klick: wählen und vorhören`
                      : `Take ${k + 1} wählen und vorhören`} onClick={(e) => { e.stopPropagation(); if (t.id !== p.take) editPhrase(p.id, { take: t.id }); onPreview(t.audio, t.phrase.start, t.phrase.end); }}>T{k + 1}</button>
                    <button type="button" className={t.starred ? "starred" : ""} aria-pressed={t.starred} title="Für „Zufällig aus ★“ markieren"
                      onClick={(e) => { e.stopPropagation(); editPhrase(p.id, { takes: p.takes.map((x) => x.id === t.id ? { ...x, starred: !x.starred } : x) }); }}><Star size={10} /></button>
                  </span>)}
                  {!p.takes.length && <small>noch keiner</small>}
                </div></td>
                <td className="voice-actions">
                  {!p.recording && <button type="button" className="small-button" disabled={!!busy} title={p.takes.length ? "Neuer Take (bis 8; ohne ★ wird der älteste ersetzt)" : "Rendern"}
                    onClick={(e) => { e.stopPropagation(); void render([p.id]); }}>{p.takes.length ? "+ Take" : "Render"}</button>}
                  {current && p.takes.length > 1 && <IconButton label={`Take von Phrase ${i + 1} löschen`} onClick={() => editPhrase(p.id, { takes: p.takes.filter((t) => t.id !== current.id), take: p.takes.find((t) => t.id !== current.id)!.id })}><Trash2 size={12} /></IconButton>}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
        {!bank.phrases.length && <p className="voice-empty">Text eingeben und „Übernehmen &amp; rendern“.</p>}
      </section>

      <section className="voice-styles">
        <h4>Stimmen</h4>
        <div className="voice-row">
          <Select label="Stimme bearbeiten" value={style.id} onChange={(v) => setStyleId(+v)}>
            {bank.styles.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Select label="Neue Stimme aus Vorlage" value="" disabled={stylesFull} onChange={(v) => { if (v !== "") addStyle(VOICE_PRESETS[+v]); }}>
            <option value="">{stylesFull ? `Höchstens ${VOICE_MAX_STYLES} Stimmen` : "+ Neue Stimme …"}</option>
            {VOICE_PRESETS.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}
          </Select>
          <button type="button" className="small-button" disabled={stylesFull} title={stylesFull ? `Höchstens ${VOICE_MAX_STYLES} Stimmen: zuerst eine löschen` : undefined}
            onClick={() => addStyle({ ...style, name: `${style.name} 2`.slice(0, 40) })}>Duplizieren</button>
          <button type="button" className="small-button" disabled={bank.styles.length < 2} onClick={removeStyle}>Löschen</button>
          <button type="button" className="small-button" disabled={!!busy} onClick={() => void auditionStyle()}><Play size={11} /> Hörprobe</button>
        </div>
        <div className="voice-style-grid">
          <label>Name<input type="text" value={style.name} maxLength={40} onChange={(e) => editStyle({ name: e.currentTarget.value })} /></label>
          <label>Synthese<Select label="Synthese" value={style.synth === "piper" ? `piper:${style.piperVoice}` : "espeak"} onChange={(v) => {
            if (v === "espeak") { editStyle({ synth: "espeak" }); return; }
            const voice = voices.find((x) => `piper:${x.id}` === v);
            if (voice) editStyle({ synth: "piper", piperVoice: voice.id, language: piperLanguage(voice.espeak), speaker: 0 });
          }}>
            <option value="espeak">eSpeak (eingebaut)</option>
            {voices.map((v) => <option key={v.id} value={`piper:${v.id}`}>Piper · {v.name}</option>)}
            {style.synth === "piper" && !voices.some((v) => v.id === style.piperVoice) && <option value={`piper:${style.piperVoice}`}>Piper · {style.piperVoice} (fehlt)</option>}
          </Select></label>
          {style.synth === "espeak" ? <>
            <label>Sprache<Select label="Sprache" value={style.language} onChange={(v) => editStyle({ language: v as VoiceStyle["language"] })}>
              {VOICE_LANGUAGES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </Select></label>
            <label>Modell<Select label="Synthese-Modell" value={style.model} onChange={(v) => editStyle({ model: +v })}>
              {VOICE_MODELS.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </Select></label>
            <label>Stimmlage<Select label="Stimmlage" value={style.female ? "f" : "m"} onChange={(v) => editStyle({ female: v === "f" })}>
              <option value="m">Männlich</option><option value="f">Weiblich</option>
            </Select></label>
          </> : <>
            {(voices.find((v) => v.id === style.piperVoice)?.speakers.length ?? 0) > 0 && <label>Sprecher<Select label="Sprecher" value={style.speaker} onChange={(v) => editStyle({ speaker: +v })}>
              {voices.find((v) => v.id === style.piperVoice)!.speakers.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </Select></label>}
            <label title="Ganze Stimme höher oder tiefer (PSOLA, Formanten bleiben)">Tonhöhe ±
              <span className="voice-number"><NumberInput drag aria-label="Tonhöhe in Halbtönen" min={-24} max={24} value={Math.round(style.shift)} onChange={(v) => editStyle({ shift: v })} /><small>st</small></span>
            </label>
          </>}
          {STYLE_FIELDS.filter(([key]) => style.synth === "espeak" || !ESPEAK_ONLY.has(key)).map(([key, label, min, max, step, show, store, unit]) => <label key={key} title={STYLE_HINTS[key]}>{label}
            <span className="voice-number"><NumberInput drag aria-label={label} min={min} max={max} step={step} value={Math.round(show(style[key] as number))}
              onChange={(v) => editStyle({ [key]: store(v) })} /><small>{unit}</small></span>
          </label>)}
        </div>
        <small>Änderungen gelten für neue Takes: Phrasen mit dieser Stimme zeigen „veraltet“, bis sie neu gerendert sind.
          {style.synth === "piper" && " Piper: Tempo und Take-Variation wirken im Modell; Tonhöhe, Melodie, Formant, Rauheit, Hauch und Flüstern formt PSOLA nach dem Rendern."}</small>
      </section>

      <section className="voice-packs">
        <h4>Stimmenpakete (Piper)</h4>
        <small>Neuronale Stimmen, die du selbst herunterlädst und hier importierst; sie bleiben in diesem Browser. Eine Stimme besteht aus zwei Dateien, z. B. <code>de_DE-thorsten-medium.onnx</code> und <code>.onnx.json</code>. Die Lizenz jeder Stimme steht in ihrer MODEL_CARD auf der Download-Seite.</small>
        <div className="voice-row">
          <a className="small-button" href={PIPER_GERMAN_URL} target="_blank" rel="noreferrer">Deutsche Stimmen holen</a>
          <a className="small-button" href={PIPER_VOICES_URL} target="_blank" rel="noreferrer">Alle Stimmen</a>
          <label className="small-button upload" title="Die .onnx- und die .onnx.json-Datei einer Stimme zusammen auswählen">
            <Upload size={12} /> Stimme importieren
            <input type="file" multiple accept=".onnx,.json" onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = "";
              if (!files.length) return;
              setBusy("Importiere Stimme …"); setError(null);
              void importPiperVoice(files).then(refreshVoices).catch((x) => setError(x instanceof Error ? x.message : String(x))).finally(() => setBusy(null));
            }} />
          </label>
        </div>
        <div className="voice-row">
          <span>Laufzeit: {runtimeReady ? "importiert ✓" : "fehlt"}</span>
          {!runtimeReady && <a className="small-button" href={PIPER_RUNTIME.url} target="_blank" rel="noreferrer">{PIPER_RUNTIME.name} holen (15 MB)</a>}
          <label className="small-button upload" title={`Einmalig nötig: ${PIPER_RUNTIME.name} von onnxruntime-web ${PIPER_RUNTIME.version}`}>
            <Upload size={12} /> Laufzeit importieren
            <input type="file" accept=".wasm" onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!file) return;
              setBusy("Prüfe Laufzeit …"); setError(null);
              void importPiperRuntime(file).then(refreshVoices).catch((x) => setError(x instanceof Error ? x.message : String(x))).finally(() => setBusy(null));
            }} />
          </label>
        </div>
        {voices.map((v) => <div className="voice-row" key={v.id}>
          <span>{v.name}</span><small>{v.espeak} · {Math.round(v.bytes / 1048576)} MB{v.speakers.length ? ` · ${v.speakers.length} Sprecher` : ""}</small>
          <IconButton label={`Stimme ${v.name} aus diesem Browser löschen`} onClick={() => { void deletePiperVoice(v.id).then(refreshVoices); }}><Trash2 size={12} /></IconButton>
        </div>)}
      </section>

      <section className="voice-slices">
        <h4>Slices</h4>
        <div className="voice-row">
          <Select label="Schneiden nach" value={bank.sliceBy} onChange={(v) => update((b) => ({ ...b, sliceBy: v as VoiceSliceKind }))}>
            {VOICE_SLICE_KINDS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </Select>
          <Select label="Phrase in der Wellenform" value={phrase?.id ?? ""} onChange={(v) => setPhraseId(+v)}>
            {bank.phrases.map((p, i) => <option key={p.id} value={p.id}>{i + 1} · {p.text}</option>)}
          </Select>
          <small>Klick auf einen Bereich spielt ihn. Im Modus Slice pro Taste liegt Slice 1 auf {noteName(VOICE_FIRST_KEY)}.</small>
        </div>
        {take && <VoiceWave take={take} regions={phraseSlices.map((s) => {
          const r = sliceRegion(bank, s)!;
          return { id: s.id, start: r.start, end: r.end, label: String(slices.indexOf(s) + 1) };
        })} selected={selectedSlice} onRegion={(id) => { const s = bank.slices.find((x) => x.id === id); if (s) playSlice(s); }} />}
        <table>
          <thead><tr><th>#</th><th>Taste</th><th>Name</th><th /><th>Start ± ms</th><th>Ende ± ms</th><th>Fade in</th><th>Fade out</th><th>Gruppe</th><th>Loop %</th><th /></tr></thead>
          <tbody>
            {phraseSlices.map((s) => {
              const n = slices.indexOf(s);
              return <tr key={s.id} className={s.id === selectedSlice ? "selected" : ""}>
                <td>{String(n + 1).padStart(2, "0")}</td>
                <td>{noteName(VOICE_FIRST_KEY + n)}</td>
                <td><input type="text" className="voice-slice-name" aria-label={`Name von Slice ${n + 1}`} value={sliceName(bank, s)} maxLength={60}
                  onChange={(e) => editSlice(s.id, { name: e.currentTarget.value.trim() ? e.currentTarget.value : undefined })} /></td>
                <td><IconButton label={`Slice ${n + 1} vorhören`} onClick={() => playSlice(s)}><Play size={11} /></IconButton></td>
                <td><NumberInput drag aria-label={`Start von Slice ${n + 1} verschieben (ms)`} min={-300} max={300} step={5} value={ms(s.startOffset)} onChange={(v) => editSlice(s.id, { startOffset: v / 1000 })} /></td>
                <td><NumberInput drag aria-label={`Ende von Slice ${n + 1} verschieben (ms)`} min={-300} max={300} step={5} value={ms(s.endOffset)} onChange={(v) => editSlice(s.id, { endOffset: v / 1000 })} /></td>
                <td><NumberInput drag aria-label={`Fade in von Slice ${n + 1} (ms)`} min={0} max={50} value={ms(s.fadeIn)} onChange={(v) => editSlice(s.id, { fadeIn: v / 1000 })} /></td>
                <td><NumberInput drag aria-label={`Fade out von Slice ${n + 1} (ms)`} min={0} max={50} value={ms(s.fadeOut)} onChange={(v) => editSlice(s.id, { fadeOut: v / 1000 })} /></td>
                <td><Select label={`Gruppe von Slice ${n + 1}`} value={s.group ?? ""} onChange={(v) => editSlice(s.id, { group: v || undefined })}>
                  <option value="">–</option>
                  {VOICE_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
                </Select></td>
                <td className="voice-loop" title="Eigener Loop-Bereich in % des Slices (für Playback Loop); leer: der Loop des Sounds">
                  <NumberInput drag aria-label={`Loop-Start von Slice ${n + 1} (%)`} min={0} max={95} value={Math.round((s.loopStart ?? 0) * 100)}
                    onChange={(v) => editSlice(s.id, { loopStart: v / 100, loopEnd: Math.max(v / 100 + .05, s.loopEnd ?? 1) })} />
                  <NumberInput drag aria-label={`Loop-Ende von Slice ${n + 1} (%)`} min={5} max={100} value={Math.round((s.loopEnd ?? 1) * 100)}
                    onChange={(v) => editSlice(s.id, { loopEnd: v / 100, loopStart: Math.min(v / 100 - .05, s.loopStart ?? 0) })} />
                  {s.loopStart !== undefined && <button type="button" className="small-button" title="Eigenen Loop entfernen" onClick={() => editSlice(s.id, { loopStart: undefined, loopEnd: undefined })}>×</button>}
                </td>
                <td className="voice-actions">
                  <IconButton label={`Slice ${n + 1} in der Mitte teilen`} onClick={() => update((b) => splitSlice(b, s.id))}><Scissors size={12} /></IconButton>
                  <IconButton label={`Slice ${n + 1} bis zum Ende des nächsten verlängern`} onClick={() => update((b) => mergeSlice(b, s.id))}><Merge size={12} /></IconButton>
                  <IconButton label={`Slice ${n + 1} duplizieren`} onClick={() => update((b) => duplicateSlice(b, s.id))}><Copy size={12} /></IconButton>
                  {s.custom && <IconButton label={`Slice ${n + 1} löschen`} onClick={() => update((b) => removeSlice(b, s.id))}><Trash2 size={12} /></IconButton>}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
        {!phraseSlices.length && <p className="voice-empty">Diese Phrase hat noch keinen Take.</p>}
      </section>

      <section className="voice-lexicon">
        <h4>Aussprache</h4>
        <small>Wort → so gesprochen. Normaler Text („Fejs“) oder eSpeak-Lautschrift in [[…]], z. B. [[f'eIs]]. Der geschriebene Text bleibt Slice-Name.</small>
        {bank.lexicon.map((entry, i) => <div className="voice-row" key={i}>
          <input type="text" aria-label="Geschrieben" value={entry.written} maxLength={60} onChange={(e) => editLexicon(bank.lexicon.map((x, k) => k === i ? { ...x, written: e.currentTarget.value } : x), `lex:${i}:written`)} />
          <span>→</span>
          <input type="text" aria-label="Gesprochen" value={entry.spoken} maxLength={200} onChange={(e) => editLexicon(bank.lexicon.map((x, k) => k === i ? { ...x, spoken: e.currentTarget.value } : x), `lex:${i}:spoken`)} />
          <Select label="Sprache des Eintrags" value={entry.language} onChange={(v) => editLexicon(bank.lexicon.map((x, k) => k === i ? { ...x, language: v as LexiconEntry["language"] } : x))}>
            <option value="all">Alle</option>
            {VOICE_LANGUAGES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          <IconButton label="Eintrag löschen" onClick={() => editLexicon(bank.lexicon.filter((_, k) => k !== i))}><Trash2 size={12} /></IconButton>
        </div>)}
        <button type="button" className="small-button" disabled={bank.lexicon.length >= 200} onClick={() => editLexicon([...bank.lexicon, { written: "", spoken: "", language: "all" }])}><Plus size={11} /> Eintrag</button>
      </section>
      <p className="voice-credit">Sprachsynthese: eSpeak NG (GPL-3.0-or-later), läuft vollständig im Browser.</p>
    </fieldset>
  </Modal>, document.querySelector(".app-shell") ?? document.body);
}
