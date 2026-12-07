/* DA_VOICE: the data a voice track keeps in its patch (patch.voiceBank).
   Text with | separators becomes phrases; each phrase has a speaking style
   and rendered takes (16-bit WAV in a data URL, like imported samples) with
   word and syllable marks. Slices point at a phrase and a mark (phrase,
   word or syllable index) plus offsets, so they keep their place on every
   take of the phrase, and keep their id when the list changes: a step lock
   stores that id. Rendering is done by voice-synth.ts; playback resolves a
   slice to seconds of a take (resolveVoicePlay) and the engine plays that
   region with the sampler. */

export type VoiceLanguage = "de" | "en" | "en-US";
export const VOICE_LANGUAGES: readonly [VoiceLanguage, string][] = [["de", "Deutsch"], ["en", "English (UK)"], ["en-US", "English (US)"]];
/** Synthesis models: eSpeak's own formant synthesizer and its six Klatt variants. */
export const VOICE_MODELS = ["Formant (eSpeak)", "Klatt 1", "Klatt 2", "Klatt 3", "Klatt 4", "Klatt 5", "Klatt 6"] as const;

/** A speaking style: everything that shapes how a phrase is spoken. */
export type VoiceStyle = {
  id: number;
  name: string;
  language: VoiceLanguage;
  /** Index into VOICE_MODELS. */
  model: number;
  female: boolean;
  /** Middle of the speaking pitch in Hz. */
  pitch: number;
  /** Intonation range: 0 = monotone, 1 = natural, 2 = exaggerated. */
  melody: number;
  /** Formant scale in %: below 100 a larger, darker voice; above 100 a smaller, brighter one. */
  formant: number;
  /** Words per minute. */
  rate: number;
  /** Breath noise, whisper (less voicing) and roughness, 0–1. */
  breath: number;
  whisper: number;
  rough: number;
  /** Strength of the consonants, 0.5–2. */
  articulation: number;
  /** How much pitch and tempo vary from take to take, 0–1. */
  variation: number;
};
export type VoiceMark = { name: string; start: number; end: number };
export type VoiceTake = {
  id: number;
  /** data:audio/wav;base64,… */
  audio: string;
  duration: number;
  starred: boolean;
  /** The phrase text and style signature the take was rendered from: a
   * changed phrase shows its takes as outdated. */
  text: string;
  signature: string;
  /** Sound from first to last audible sample, and the words and syllables, in seconds. */
  phrase: VoiceMark;
  words: VoiceMark[];
  syllables: VoiceMark[];
};
export type VoicePhrase = {
  id: number;
  text: string;
  style: number;
  /** Pause after the phrase in the announcement: milliseconds plus steps (1/16 at the project tempo). */
  pauseMs: number;
  pauseSteps: number;
  /** The take that plays, and all kept takes. */
  take: number;
  takes: VoiceTake[];
  /** A recording imported from a file instead of synthesized speech. */
  recording?: boolean;
};
export type VoiceSliceKind = "phrase" | "word" | "syllable";
export type VoiceSlice = {
  id: number;
  phrase: number;
  kind: VoiceSliceKind;
  /** Mark index within the phrase's take. */
  index: number;
  /** Fine adjustment of the mark's start and end in seconds, and fades. */
  startOffset: number;
  endOffset: number;
  fadeIn: number;
  fadeOut: number;
};
export type LexiconEntry = { written: string; spoken: string; language: VoiceLanguage | "all" };
export type VoiceBank = {
  text: string;
  styles: VoiceStyle[];
  phrases: VoicePhrase[];
  slices: VoiceSlice[];
  lexicon: LexiconEntry[];
  /** Which slices the list and the keyboard show. */
  sliceBy: VoiceSliceKind;
  nextId: number;
};

export const VOICE_SLICE_KINDS: readonly [VoiceSliceKind, string][] = [["phrase", "Phrasen"], ["word", "Wörter"], ["syllable", "Silben"]];
export const VOICE_MAX_PHRASES = 32;
export const VOICE_MAX_TAKES = 8;
export const VOICE_MAX_TEXT = 600;
/** The C3 key plays the first slice in slice mode (as chord memory). */
export const VOICE_FIRST_KEY = 48;

const style = (id: number, name: string, values: Partial<VoiceStyle>): VoiceStyle => ({
  id, name, language: "de", model: 0, female: false, pitch: 105, melody: 1, formant: 100, rate: 165,
  breath: 0, whisper: 0, rough: 0, articulation: 1, variation: .3, ...values,
});
/** Starting points for new styles; every value stays editable. */
export const VOICE_PRESETS: readonly VoiceStyle[] = [
  style(0, "Mann · ruhig", { pitch: 100, melody: .8, rate: 150 }),
  style(0, "Frau · klar", { female: true, pitch: 200, formant: 104, rate: 160 }),
  style(0, "Tief · groß", { pitch: 62, melody: .6, formant: 80, rate: 135, rough: .2 }),
  style(0, "Klein · grell", { female: true, pitch: 290, formant: 128, rate: 185 }),
  style(0, "Roboter", { model: 5, pitch: 95, melody: 0, rate: 150, rough: .4, articulation: 1.2, variation: 0 }),
  style(0, "Flüstern", { pitch: 110, whisper: 1, breath: .8, rate: 145 }),
  style(0, "Durchsage", { model: 3, pitch: 115, melody: 1.3, rate: 175, articulation: 1.3 }),
  style(0, "Dämon", { pitch: 45, melody: .5, formant: 72, rate: 120, rough: .8, breath: .3 }),
];
export const VOICE_STYLE_LIMITS: Record<Exclude<keyof VoiceStyle, "id" | "name" | "language" | "female">, [number, number]> = {
  model: [0, VOICE_MODELS.length - 1], pitch: [40, 400], melody: [0, 2], formant: [60, 160], rate: [80, 450],
  breath: [0, 1], whisper: [0, 1], rough: [0, 1], articulation: [.5, 2], variation: [0, 1],
};

/** Every switch to DA_VOICE, as for the other engines that shape their own
 * level: open filter and envelope, so a word is heard whole. */
export const VOICE_VOICE = {
  filterType: "lowpass" as const, cutoff: 20000, resonance: .707, drive: 0, filterAmount: 0, noise: 0, sub: 0, unison: 1,
  attack: .002, decay: .3, sustain: 1, release: .08,
  ampHold: .001, ampAttackCurve: 0, ampDecayCurve: 0, ampReleaseCurve: 0,
};
/** The first switch also starts with whole words as one-shots at their spoken pitch. */
export const VOICE_START = { samplePlayback: 1, sampleLoop: false, sampleReverse: 0, sampleRoot: 60, voiceKeys: 0, voiceSlice: 0, voiceSource: 0, voiceTake: 0, voiceTakeMode: 0 };
export function makeVoiceBank(): VoiceBank {
  const text = "Der Bass | übernimmt | die Kontrolle";
  return applyVoiceText({ text, styles: [{ ...VOICE_PRESETS[0], id: 1 }], phrases: [], slices: [], lexicon: [], sliceBy: "word", nextId: 2 }, text);
}

/* ------------------------------------------------------------ sanitizing */
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const int = (v: unknown, fallback = 0) => typeof v === "number" && Number.isInteger(v) && v > 0 && v < 1e9 ? v : fallback;
const str = (v: unknown, max: number, fallback = "") => typeof v === "string" ? v.slice(0, max) : fallback;
const language = (v: unknown): VoiceLanguage => VOICE_LANGUAGES.some(([id]) => id === v) ? v as VoiceLanguage : "de";
function sanitizeStyle(v: unknown, fallbackId: number): VoiceStyle {
  const s = isRecord(v) ? v : {}, base = VOICE_PRESETS[0];
  const out = { ...base, id: int(s.id, fallbackId), name: str(s.name, 40, base.name), language: language(s.language), female: s.female === true };
  for (const [key, [min, max]] of Object.entries(VOICE_STYLE_LIMITS)) (out as Record<string, unknown>)[key] = num(s[key], min, max, base[key as keyof typeof VOICE_STYLE_LIMITS]);
  out.model = Math.round(out.model);
  return out;
}
function sanitizeMark(v: unknown, duration: number): VoiceMark | undefined {
  if (!isRecord(v)) return undefined;
  const start = num(v.start, 0, duration, 0), end = num(v.end, start, duration, duration);
  return { name: str(v.name, 60), start, end };
}
const marks = (v: unknown, duration: number) => Array.isArray(v) ? v.slice(0, 400).map((m) => sanitizeMark(m, duration)).filter((m): m is VoiceMark => !!m) : [];
function sanitizeTake(v: unknown): VoiceTake | undefined {
  if (!isRecord(v) || typeof v.audio !== "string" || !v.audio.startsWith("data:audio/") || v.audio.length > 20_000_000) return undefined;
  const duration = num(v.duration, 0, 60, 0);
  if (!duration || !int(v.id)) return undefined;
  return {
    id: int(v.id), audio: v.audio, duration, starred: v.starred === true, text: str(v.text, VOICE_MAX_TEXT), signature: str(v.signature, 400),
    phrase: sanitizeMark(v.phrase, duration) ?? { name: "", start: 0, end: duration }, words: marks(v.words, duration), syllables: marks(v.syllables, duration),
  };
}
function sanitizePhrase(v: unknown, styles: VoiceStyle[]): VoicePhrase | undefined {
  if (!isRecord(v) || !int(v.id)) return undefined;
  const takes = Array.isArray(v.takes) ? v.takes.slice(0, VOICE_MAX_TAKES).map(sanitizeTake).filter((t): t is VoiceTake => !!t) : [];
  const take = takes.some((t) => t.id === v.take) ? v.take as number : takes[0]?.id ?? 0;
  return {
    id: int(v.id), text: str(v.text, VOICE_MAX_TEXT), style: styles.some((s) => s.id === v.style) ? v.style as number : styles[0].id,
    pauseMs: num(v.pauseMs, 0, 10000, 0), pauseSteps: Math.round(num(v.pauseSteps, 0, 64, 0)), take, takes,
    ...(v.recording === true ? { recording: true } : {}),
  };
}
const SLICE_KINDS = new Set<VoiceSliceKind>(["phrase", "word", "syllable"]);
export function sanitizeVoiceBank(v: unknown): VoiceBank | null {
  if (!isRecord(v)) return null;
  const fallback = makeVoiceBank();
  const styles = Array.isArray(v.styles) ? v.styles.slice(0, 32).map((s, i) => sanitizeStyle(s, i + 1)) : [];
  if (!styles.length) styles.push(...fallback.styles);
  const phrases = Array.isArray(v.phrases) ? v.phrases.slice(0, VOICE_MAX_PHRASES).map((p) => sanitizePhrase(p, styles)).filter((p): p is VoicePhrase => !!p) : [];
  const slices = Array.isArray(v.slices) ? v.slices.slice(0, 2000).filter(isRecord).map((s): VoiceSlice | undefined => {
    if (!int(s.id) || !phrases.some((p) => p.id === s.phrase) || !SLICE_KINDS.has(s.kind as VoiceSliceKind)) return undefined;
    return { id: int(s.id), phrase: s.phrase as number, kind: s.kind as VoiceSliceKind, index: Math.round(num(s.index, 0, 400, 0)),
      startOffset: num(s.startOffset, -1, 1, 0), endOffset: num(s.endOffset, -1, 1, 0), fadeIn: num(s.fadeIn, 0, .05, 0), fadeOut: num(s.fadeOut, 0, .05, .004) };
  }).filter((s): s is VoiceSlice => !!s) : [];
  const ids = [...styles, ...phrases, ...slices, ...phrases.flatMap((p) => p.takes)].map((x) => x.id);
  const lexicon = Array.isArray(v.lexicon) ? v.lexicon.slice(0, 200).filter(isRecord).map((e) => ({
    written: str(e.written, 60).trim(), spoken: str(e.spoken, 200), language: e.language === "all" ? "all" as const : language(e.language),
  })).filter((e) => e.written) : [];
  return {
    text: str(v.text, VOICE_MAX_TEXT, fallback.text), styles, phrases, slices, lexicon,
    sliceBy: SLICE_KINDS.has(v.sliceBy as VoiceSliceKind) ? v.sliceBy as VoiceSliceKind : "word",
    nextId: Math.max(int(v.nextId, 1), ...ids.map((id) => id + 1)),
  };
}

/* ------------------------------------------------------------ editing */
/** The phrases of the text: | separates them, empty parts are dropped. */
export const splitPhrases = (text: string) => text.split("|").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, VOICE_MAX_PHRASES);
/** Adopts the text. A phrase whose text is unchanged keeps its id, style,
 * pause, takes and slices wherever it moves (so step locks keep their word
 * when phrases are inserted or reordered); an edited phrase keeps those of
 * the phrase at its position (its takes then show as outdated). New phrases
 * use the style of the phrase before them. Slices of removed phrases go. */
export function applyVoiceText(bank: VoiceBank, text: string): VoiceBank {
  let nextId = bank.nextId;
  const parts = splitPhrases(text), used = new Set<number>();
  const kept = parts.map((part) => {
    const same = bank.phrases.find((p) => p.text === part && !used.has(p.id));
    if (same) used.add(same.id);
    return same;
  });
  const phrases = parts.map((part, i): VoicePhrase => {
    if (kept[i]) return kept[i]!;
    const old = bank.phrases[i];
    if (old && !used.has(old.id) && !parts.includes(old.text)) { used.add(old.id); return { ...old, text: part }; }
    const before = i > 0 ? kept[i - 1] ?? bank.phrases[i - 1] : undefined;
    return { id: nextId++, text: part, style: before?.style ?? bank.styles[0].id, pauseMs: 0, pauseSteps: 0, take: 0, takes: [] };
  });
  return syncVoiceSlices({ ...bank, text, phrases, nextId });
}
/** Makes sure every mark of every phrase's current take has a slice (ids
 * stay as they are), and drops slices whose phrase is gone. Marks of a
 * phrase that disappear on a new take keep their slice: other takes or an
 * undo may bring them back; such a slice plays nothing meanwhile. */
export function syncVoiceSlices(bank: VoiceBank): VoiceBank {
  const phraseIds = new Set(bank.phrases.map((p) => p.id));
  const slices = bank.slices.filter((s) => phraseIds.has(s.phrase));
  let nextId = bank.nextId;
  for (const phrase of bank.phrases) {
    const take = activeTake(phrase);
    if (!take) continue;
    for (const [kind] of VOICE_SLICE_KINDS) {
      const count = kind === "phrase" ? 1 : take[kind === "word" ? "words" : "syllables"].length;
      for (let index = 0; index < count; index++)
        if (!slices.some((s) => s.phrase === phrase.id && s.kind === kind && s.index === index))
          slices.push({ id: nextId++, phrase: phrase.id, kind, index, startOffset: 0, endOffset: 0, fadeIn: 0, fadeOut: .004 });
    }
  }
  return { ...bank, slices, nextId };
}
export const activeTake = (phrase: VoicePhrase) => phrase.takes.find((t) => t.id === phrase.take) ?? phrase.takes[0];
export const markOf = (take: VoiceTake, kind: VoiceSliceKind, index: number): VoiceMark | undefined =>
  kind === "phrase" ? (index === 0 ? take.phrase : undefined) : take[kind === "word" ? "words" : "syllables"][index];

/** The slices the list, the menu and the keys show: those of the chosen
 * kind, in text order (phrase by phrase, mark by mark), that exist on the
 * phrase's current take. */
export function visibleSlices(bank: VoiceBank): VoiceSlice[] {
  const order = new Map(bank.phrases.map((p, i) => [p.id, i]));
  return bank.slices.filter((s) => {
    const phrase = bank.phrases.find((p) => p.id === s.phrase), take = phrase && activeTake(phrase);
    return s.kind === bank.sliceBy && !!take && !!markOf(take, s.kind, s.index);
  }).sort((a, b) => order.get(a.phrase)! - order.get(b.phrase)! || a.index - b.index);
}
export function sliceName(bank: VoiceBank, slice: VoiceSlice) {
  const phrase = bank.phrases.find((p) => p.id === slice.phrase), take = phrase && activeTake(phrase);
  const mark = take && markOf(take, slice.kind, slice.index);
  return mark?.name || (slice.kind === "phrase" ? phrase?.text : undefined) || "–";
}
/** "03 · die Kontrolle": number in the visible list, or the kind for others. */
export function sliceLabel(bank: VoiceBank, id: number) {
  const slice = bank.slices.find((s) => s.id === id);
  if (!slice) return "gelöscht";
  const at = visibleSlices(bank).indexOf(slice);
  const kind = VOICE_SLICE_KINDS.find(([k]) => k === slice.kind)![1];
  return `${at >= 0 ? String(at + 1).padStart(2, "0") : kind} · ${sliceName(bank, slice)}`;
}

/* ------------------------------------------------------------ playback */
export type VoiceRegion = { audio: string; start: number; end: number; fadeIn: number; fadeOut: number; name: string };
export type VoicePlay = { kind: "slice"; region: VoiceRegion } | { kind: "announcement"; parts: { region: VoiceRegion; pause: number }[] } | { kind: "silent" };
/** The take a trig plays: a take lock (by id), else the take mode: the
 * phrase's take, all takes in turn (`counter`), or a random starred one. */
function takeFor(phrase: VoicePhrase, lock: number, mode: number, counter: number, random: () => number) {
  if (lock > 0) return phrase.takes.find((t) => t.id === lock) ?? activeTake(phrase);
  if (mode === 1 && phrase.takes.length) return phrase.takes[counter % phrase.takes.length];
  if (mode === 2) {
    const starred = phrase.takes.filter((t) => t.starred);
    if (starred.length) return starred[Math.floor(random() * starred.length) % starred.length];
  }
  return activeTake(phrase);
}
function regionOf(bank: VoiceBank, slice: VoiceSlice, take: VoiceTake): VoiceRegion | undefined {
  const mark = markOf(take, slice.kind, slice.index);
  if (!mark) return undefined;
  const start = Math.max(0, mark.start + slice.startOffset), end = Math.min(take.duration, mark.end + slice.endOffset);
  if (end - start < .005) return undefined;
  return { audio: take.audio, start, end, fadeIn: slice.fadeIn, fadeOut: slice.fadeOut, name: sliceName(bank, slice) };
}
export type VoiceTrigger = { voiceSource: number; voiceKeys: number; voiceSlice: number; voiceTake: number; voiceTakeMode: number };
/** What a note plays. voiceSlice > 0 is a fixed slice (a step lock, or the
 * slice chosen in chromatic mode); a deleted one plays nothing. 0: in slice
 * mode the key picks the slice (C3 = first), in chromatic mode the first
 * slice plays. */
export function resolveVoicePlay(bank: VoiceBank | null, p: VoiceTrigger, note: number, counter: number,
  tempo: number, random: () => number = Math.random): VoicePlay {
  if (!bank) return { kind: "silent" };
  const pick = (phrase: VoicePhrase) => takeFor(phrase, Math.round(p.voiceTake), Math.round(p.voiceTakeMode), counter, random);
  if (Math.round(p.voiceSource) === 1) {
    const step = 60 / Math.max(20, tempo) / 4;
    const parts = bank.phrases.flatMap((phrase) => {
      const take = pick(phrase);
      if (!take) return [];
      const region: VoiceRegion = { audio: take.audio, start: take.phrase.start, end: take.phrase.end, fadeIn: 0, fadeOut: .004, name: phrase.text };
      return [{ region, pause: phrase.pauseMs / 1000 + phrase.pauseSteps * step }];
    });
    return parts.length ? { kind: "announcement", parts } : { kind: "silent" };
  }
  const id = Math.round(p.voiceSlice);
  const list = visibleSlices(bank);
  const slice = id > 0 ? bank.slices.find((s) => s.id === id)
    : Math.round(p.voiceKeys) === 0 ? list[note - VOICE_FIRST_KEY] : list[0];
  const phrase = slice && bank.phrases.find((x) => x.id === slice.phrase), take = phrase && pick(phrase);
  const region = slice && take && regionOf(bank, slice, take);
  return region ? { kind: "slice", region } : { kind: "silent" };
}
/** Seconds a note plays at its original speed (export tails, one-shots). */
export function voicePlaySeconds(play: VoicePlay) {
  if (play.kind === "slice") return play.region.end - play.region.start;
  if (play.kind === "announcement") return play.parts.reduce((sum, part, i) => sum + part.region.end - part.region.start + (i < play.parts.length - 1 ? part.pause : 0), 0);
  return 0;
}
/** The take payloads the engine decodes ahead of playback. */
export const voicePayloads = (bank: VoiceBank | null) => bank ? bank.phrases.flatMap((p) => p.takes.map((t) => t.audio)) : [];
