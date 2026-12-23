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
  /** eSpeak (formant synthesis, every value native) or an imported Piper
   * voice (neural; pitch, melody, formant, roughness and breath by PSOLA). */
  synth: "espeak" | "piper";
  piperVoice: string;
  /** Piper: speaker of a multi-speaker voice, and pitch shift in semitones. */
  speaker: number;
  shift: number;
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
  /** Made by splitting or duplicating: not one of the automatic slices,
   * can be deleted; still placed relative to its mark. */
  custom?: boolean;
  /** Own name instead of the mark's text. */
  name?: string;
  /** Slice group (A–H) for Cycle and Random. */
  group?: string;
  /** Own loop range as fractions of the slice (else the sound's loop). */
  loopStart?: number;
  loopEnd?: number;
};
export type LexiconEntry = { written: string; spoken: string; language: VoiceLanguage | "all" };
/** Writes the result of a render or import to the track and bank it started
 * from; false (and nothing written) once that bank is no longer the
 * track's: another project, an undo, another edit. */
export type VoiceBankWriter = (next: VoiceBank) => boolean;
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
export const VOICE_GROUPS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
export const VOICE_MAX_PHRASES = 32;
/** Styles a bank keeps: the editor adds no more than loading keeps. */
export const VOICE_MAX_STYLES = 32;
export const VOICE_MAX_TAKES = 8;
export const VOICE_MAX_TEXT = 600;
/** The C3 key plays the first slice in slice mode (as chord memory). */
export const VOICE_FIRST_KEY = 48;

const style = (id: number, name: string, values: Partial<VoiceStyle>): VoiceStyle => ({
  id, name, language: "de", model: 0, female: false, pitch: 105, melody: 1, formant: 100, rate: 165,
  breath: 0, whisper: 0, rough: 0, articulation: 1, variation: .3, synth: "espeak", piperVoice: "", speaker: 0, shift: 0, ...values,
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
export const VOICE_STYLE_LIMITS: Record<Exclude<keyof VoiceStyle, "id" | "name" | "language" | "female" | "synth" | "piperVoice">, [number, number]> = {
  model: [0, VOICE_MODELS.length - 1], pitch: [40, 400], melody: [0, 2], formant: [60, 160], rate: [80, 450],
  breath: [0, 1], whisper: [0, 1], rough: [0, 1], articulation: [.5, 2], variation: [0, 1], speaker: [0, 999], shift: [-24, 24],
};

/** Sound templates of the DA_VOICE character panel: filter, track FX and
 * voice settings for typical speech sounds. The text, takes and slices stay. */
type FxPart = { saturationMode?: string; modulationMode?: string; delayMode?: string; reverbMode?: string;
  fxEnabled?: Partial<Record<"saturationMode" | "modulationMode" | "delayMode" | "reverbMode", boolean>>; fxSettings?: Record<string, Record<string, number>> };
export type VoiceSound = { name: string; description: string; values: { [key: string]: number | string | FxPart["fxEnabled"] | FxPart["fxSettings"] } & FxPart };
const FX_OFF = { saturationMode: false, modulationMode: false, delayMode: false, reverbMode: false };
export const VOICE_SOUNDS: readonly VoiceSound[] = [
  { name: "Trocken", description: "Ohne Effekte, offenes Filter, ohne Vocoder", values: {
    filterType: "lowpass", cutoff: 20000, resonance: .707, voiceVocoder: 0, voiceSource: 0, fxEnabled: FX_OFF } },
  { name: "Funk", description: "Funkdurchsage: schmales Band, grob abgetastet", values: {
    filterType: "bandpass", cutoff: 1900, resonance: 2.5, voiceVocoder: 0, saturationMode: "crush", distortion: .3,
    fxEnabled: { ...FX_OFF, saturationMode: true }, fxSettings: { crush: { bits: 6, sampleRate: 7000, tone: 3800, mix: 1, jitter: .2 } } } },
  { name: "Megafon", description: "Übersteuerter Trichter mit kurzem Federhall", values: {
    filterType: "bandpass", cutoff: 1300, resonance: 5, voiceVocoder: 0, saturationMode: "diode", distortion: .55, reverbMode: "spring", reverb: .14, reverbSize: 1.2,
    fxEnabled: { ...FX_OFF, saturationMode: true, reverbMode: true } } },
  { name: "Alarm", description: "Verzerrte Durchsage mit Echo und großem Raum", values: {
    filterType: "bandpass", cutoff: 2400, resonance: 1.5, voiceVocoder: 0, saturationMode: "hard", distortion: .7,
    delayMode: "pingpong", delay: .25, delayTime: .25, feedback: .45, reverbMode: "hall", reverb: .3, reverbSize: 3,
    fxEnabled: { ...FX_OFF, saturationMode: true, delayMode: true, reverbMode: true } } },
  { name: "Roboter", description: "Vocoder auf Sägezahn, etwas Chorus", values: {
    filterType: "lowpass", cutoff: 20000, resonance: .707, voiceVocoder: 1, voiceVocoderCarrier: 2, modulationMode: "chorus", chorus: .25,
    fxEnabled: { ...FX_OFF, modulationMode: true } } },
  { name: "Drone", description: "Grain-Wolke aus dem Slice mit langem Hall", values: {
    filterType: "lowpass", cutoff: 9000, resonance: .707, voiceVocoder: 0, voiceSource: 2, grainSize: .18, grainDensity: 24, position: .45, spread: .12,
    attack: .4, release: 1.6, reverbMode: "hall", reverb: .45, reverbSize: 4.5, fxEnabled: { ...FX_OFF, reverbMode: true } } },
];
/** A template as a patch edit: effect settings merge into the existing ones. */
export function voiceSoundEdit(patch: { fxEnabled: Record<string, boolean>; fxSettings: Record<string, Record<string, number>> }, sound: VoiceSound): Record<string, unknown> {
  const { fxEnabled, fxSettings, ...values } = sound.values;
  return {
    ...values,
    ...(fxEnabled ? { fxEnabled: { ...patch.fxEnabled, ...fxEnabled } } : {}),
    ...(fxSettings ? { fxSettings: { ...patch.fxSettings, ...Object.fromEntries(Object.entries(fxSettings).map(([id, v]) => [id, { ...patch.fxSettings[id], ...v }])) } } : {}),
  };
}
/** Every switch to DA_VOICE, as for the other engines that shape their own
 * level: open filter and envelope, so a word is heard whole. */
export const VOICE_VOICE = {
  filterType: "lowpass" as const, baseWidthEnabled: 0, cutoff: 20000, resonance: .707, drive: 0, filterAmount: 0, noise: 0, sub: 0, unison: 1,
  attack: .002, decay: .3, sustain: 1, release: .08,
  ampHold: .001, ampAttackCurve: 0, ampDecayCurve: 0, ampReleaseCurve: 0,
};
/** The first switch also starts with Gate playback (the trig length decides,
 * as Elektron's ADSR) at the spoken pitch. */
export const VOICE_START = { samplePlayback: 2, sampleLoop: false, sampleReverse: 0, sampleRoot: 60, voiceKeys: 0, voiceSlice: 0, voiceSource: 0, voiceTake: 0, voiceTakeMode: 0 };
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
  const piperVoice = str(s.piperVoice, 120);
  const out = { ...base, id: int(s.id, fallbackId), name: str(s.name, 40, base.name), language: language(s.language), female: s.female === true,
    synth: s.synth === "piper" && piperVoice ? "piper" as const : "espeak" as const, piperVoice };
  for (const [key, [min, max]] of Object.entries(VOICE_STYLE_LIMITS)) (out as Record<string, unknown>)[key] = num(s[key], min, max, base[key as keyof typeof VOICE_STYLE_LIMITS]);
  out.model = Math.round(out.model);
  out.speaker = Math.round(out.speaker);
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
    // The signature is compared whole (phrase text, style and the lexicon
    // entries it uses, see takeSignature): the bound only stops abuse.
    id: int(v.id), audio: v.audio, duration, starred: v.starred === true, text: str(v.text, VOICE_MAX_TEXT), signature: str(v.signature, 100_000),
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
  const styles = Array.isArray(v.styles) ? v.styles.slice(0, VOICE_MAX_STYLES).map((s, i) => sanitizeStyle(s, i + 1)) : [];
  if (!styles.length) styles.push(...fallback.styles);
  const phrases = Array.isArray(v.phrases) ? v.phrases.slice(0, VOICE_MAX_PHRASES).map((p) => sanitizePhrase(p, styles)).filter((p): p is VoicePhrase => !!p) : [];
  const slices = Array.isArray(v.slices) ? v.slices.slice(0, 2000).filter(isRecord).map((s): VoiceSlice | undefined => {
    if (!int(s.id) || !phrases.some((p) => p.id === s.phrase) || !SLICE_KINDS.has(s.kind as VoiceSliceKind)) return undefined;
    const loopStart = num(s.loopStart, 0, .95, -1), loopEnd = num(s.loopEnd, .05, 1, -1);
    return { id: int(s.id), phrase: s.phrase as number, kind: s.kind as VoiceSliceKind, index: Math.round(num(s.index, 0, 400, 0)),
      startOffset: num(s.startOffset, -1, 1, 0), endOffset: num(s.endOffset, -1, 1, 0), fadeIn: num(s.fadeIn, 0, .05, 0), fadeOut: num(s.fadeOut, 0, .05, .004),
      ...(s.custom === true ? { custom: true } : {}),
      ...(typeof s.name === "string" && s.name.trim() ? { name: s.name.slice(0, 60) } : {}),
      ...(VOICE_GROUPS.includes(s.group as typeof VOICE_GROUPS[number]) ? { group: s.group as string } : {}),
      ...(loopStart >= 0 && loopEnd > loopStart ? { loopStart, loopEnd } : {}) };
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
        if (!slices.some((s) => !s.custom && s.phrase === phrase.id && s.kind === kind && s.index === index))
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
  }).sort((a, b) => order.get(a.phrase)! - order.get(b.phrase)! || a.index - b.index || a.startOffset - b.startOffset || a.id - b.id);
}
export function sliceName(bank: VoiceBank, slice: VoiceSlice) {
  if (slice.name) return slice.name;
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
export type VoiceRegion = { audio: string; start: number; end: number; fadeIn: number; fadeOut: number; name: string; loop?: [number, number] };
export type VoicePlay = { kind: "slice"; region: VoiceRegion } | { kind: "announcement"; parts: { region: VoiceRegion; pause: number }[] } | { kind: "silent" };
/** The takes a trig can play: a take lock (by id), else the take mode: the
 * phrase's take, all takes in turn (`by` 1, Cycle), or a starred one (`by`
 * 2, Random). */
function takeChoice(phrase: VoicePhrase, lock: number, mode: number): { takes: VoiceTake[]; by?: 1 | 2 } {
  const single = (take: VoiceTake | undefined) => ({ takes: take ? [take] : [] });
  if (lock > 0) return single(phrase.takes.find((t) => t.id === lock) ?? activeTake(phrase));
  if (mode === 1 && phrase.takes.length) return { takes: phrase.takes, by: 1 };
  if (mode === 2) {
    const starred = phrase.takes.filter((t) => t.starred);
    if (starred.length) return { takes: starred, by: 2 };
  }
  return single(activeTake(phrase));
}
/** The take a trig plays, see takeChoice(). */
function takeFor(phrase: VoicePhrase, lock: number, mode: number, next: VoiceCounter, random: () => number) {
  const { takes, by } = takeChoice(phrase, lock, mode);
  if (by === 1) return takes[next(`take:${phrase.id}`) % takes.length];
  if (by === 2) return takes[Math.floor(random() * takes.length) % takes.length];
  return takes[0];
}
function regionOf(bank: VoiceBank, slice: VoiceSlice, take: VoiceTake): VoiceRegion | undefined {
  const mark = markOf(take, slice.kind, slice.index);
  if (!mark) return undefined;
  const start = Math.max(0, mark.start + slice.startOffset), end = Math.min(take.duration, mark.end + slice.endOffset);
  if (end - start < .005) return undefined;
  return { audio: take.audio, start, end, fadeIn: slice.fadeIn, fadeOut: slice.fadeOut, name: sliceName(bank, slice),
    ...(slice.loopStart !== undefined && slice.loopEnd !== undefined ? { loop: [slice.loopStart, slice.loopEnd] as [number, number] } : {}) };
}
/** Counts triggers per key (a phrase's takes, a slice group): 0, 1, 2 … */
export type VoiceCounter = (key: string) => number;
export type VoiceTrigger = {
  voiceSource: number; voiceKeys: number; voiceSlice: number; voiceTake: number; voiceTakeMode: number;
  voiceSliceMode: number; voiceStutter: number; voiceStutterStart: number;
};
/** The slices a trigger can end on: in a group with Cycle or Random its
 * members, else the slice itself. */
function groupMembers(bank: VoiceBank, slice: VoiceSlice, mode: number) {
  if (!slice.group || mode === 0) return [slice];
  const visible = visibleSlices(bank);
  const members = [...visible, ...bank.slices.filter((s) => !visible.includes(s))].filter((s) => s.group === slice.group);
  return members.length < 2 ? [slice] : members;
}
/** The slice a trigger ends on: in a group with Cycle the next member, with
 * Random any member (else the slice itself). */
function groupMember(bank: VoiceBank, slice: VoiceSlice, mode: number, next: VoiceCounter, random: () => number) {
  const members = groupMembers(bank, slice, mode);
  if (members.length < 2) return slice;
  return mode === 1 ? members[next(`group:${slice.group}`) % members.length] : members[Math.floor(random() * members.length) % members.length];
}
/** The slice a note starts from. voiceSlice > 0 is a fixed slice (a step
 * lock, or the slice chosen in chromatic mode); a deleted one plays nothing.
 * 0: in slice mode the key picks the slice (C3 = first), in chromatic mode
 * the first slice plays. */
function noteSlice(bank: VoiceBank, p: VoiceTrigger, note: number) {
  const id = Math.round(p.voiceSlice), list = visibleSlices(bank);
  return id > 0 ? bank.slices.find((s) => s.id === id) : Math.round(p.voiceKeys) === 0 ? list[note - VOICE_FIRST_KEY] : list[0];
}
/** What a slice plays of a take; Stutter keeps only a window of it, from a
 * point inside it. */
function playedRegion(bank: VoiceBank, slice: VoiceSlice, take: VoiceTake, p: VoiceTrigger): VoiceRegion | undefined {
  const region = regionOf(bank, slice, take);
  if (!region) return undefined;
  const length = region.end - region.start, from = region.start + Math.min(.95, Math.max(0, p.voiceStutterStart)) * length;
  if (p.voiceStutter > .004) return { ...region, start: from, end: Math.min(region.end, from + p.voiceStutter), loop: undefined };
  return from > region.start ? { ...region, start: from } : region;
}
/** What a note plays: with Whole announcement every phrase with its take
 * and pause, else one slice (see noteSlice). */
export function resolveVoicePlay(bank: VoiceBank | null, p: VoiceTrigger, note: number, next: VoiceCounter,
  tempo: number, random: () => number = Math.random): VoicePlay {
  if (!bank) return { kind: "silent" };
  const pick = (phrase: VoicePhrase) => takeFor(phrase, Math.round(p.voiceTake), Math.round(p.voiceTakeMode), next, random);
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
  const chosen = noteSlice(bank, p, note);
  const slice = chosen && groupMember(bank, chosen, Math.round(p.voiceSliceMode), next, random);
  const phrase = slice && bank.phrases.find((x) => x.id === slice.phrase), take = phrase && pick(phrase);
  const region = slice && take && playedRegion(bank, slice, take, p);
  return region ? { kind: "slice", region } : { kind: "silent" };
}
/** The longest a note can play at its original speed (see voicePlaySeconds):
 * over every take and group member Cycle or Random may pick, since a WAV
 * export plans its length before the engine counts and draws. */
export function voiceLongestSeconds(bank: VoiceBank | null, p: VoiceTrigger, note: number, tempo: number) {
  if (!bank) return 0;
  const takes = (phrase: VoicePhrase) => takeChoice(phrase, Math.round(p.voiceTake), Math.round(p.voiceTakeMode)).takes;
  if (Math.round(p.voiceSource) === 1) {
    const step = 60 / Math.max(20, tempo) / 4;
    const parts = bank.phrases.flatMap((phrase) => {
      const lengths = takes(phrase).map((take) => take.phrase.end - take.phrase.start);
      return lengths.length ? [{ seconds: Math.max(...lengths), pause: phrase.pauseMs / 1000 + phrase.pauseSteps * step }] : [];
    });
    return parts.reduce((sum, part, i) => sum + part.seconds + (i < parts.length - 1 ? part.pause : 0), 0);
  }
  const chosen = noteSlice(bank, p, note);
  let longest = 0;
  for (const slice of chosen ? groupMembers(bank, chosen, Math.round(p.voiceSliceMode)) : []) {
    const phrase = bank.phrases.find((x) => x.id === slice.phrase);
    for (const take of phrase ? takes(phrase) : []) {
      const region = playedRegion(bank, slice, take, p);
      if (region) longest = Math.max(longest, region.end - region.start);
    }
  }
  return longest;
}
/** Fit to step: the stretch that makes a note last `voiceFit` sixteenths
 * at the tempo (pitch stays), or undefined. */
export function voiceFitStretch(voiceFit: number, seconds: number, tempo: number) {
  if (voiceFit < .5 || seconds < .005) return undefined;
  return Math.max(.25, Math.min(4, Math.round(voiceFit) * 60 / Math.max(20, tempo) / 4 / seconds));
}
/** Seconds a note plays at its original speed (export tails, one-shots). */
export function voicePlaySeconds(play: VoicePlay) {
  if (play.kind === "slice") return play.region.end - play.region.start;
  if (play.kind === "announcement") return play.parts.reduce((sum, part, i) => sum + part.region.end - part.region.start + (i < play.parts.length - 1 ? part.pause : 0), 0);
  return 0;
}
/* ------------------------------------------------------------ slice tools */
/** Start and end of a slice on its phrase's current take. */
export function sliceSeconds(bank: VoiceBank, slice: VoiceSlice) {
  const phrase = bank.phrases.find((p) => p.id === slice.phrase), take = phrase && activeTake(phrase);
  const mark = take && markOf(take, slice.kind, slice.index);
  return mark && take ? { mark, start: Math.max(0, mark.start + slice.startOffset), end: Math.min(take.duration, mark.end + slice.endOffset) } : undefined;
}
const newSlice = (bank: VoiceBank, from: VoiceSlice, values: Partial<VoiceSlice>): VoiceBank => ({
  ...bank, nextId: bank.nextId + 1, slices: [...bank.slices, { ...from, ...values, id: bank.nextId, custom: true }],
});
/** Splits a slice at `fraction` of its length: it keeps the first part, a
 * new slice gets the second. */
export function splitSlice(bank: VoiceBank, id: number, fraction = .5): VoiceBank {
  const slice = bank.slices.find((s) => s.id === id), at = slice && sliceSeconds(bank, slice);
  if (!slice || !at || at.end - at.start < .02) return bank;
  const t = at.start + (at.end - at.start) * Math.min(.95, Math.max(.05, fraction));
  const shortened = { ...bank, slices: bank.slices.map((s) => s.id === id ? { ...s, endOffset: t - at.mark.end, loopStart: undefined, loopEnd: undefined } : s) };
  return newSlice(shortened, slice, { startOffset: t - at.mark.start, endOffset: slice.endOffset, name: `${sliceName(bank, slice)} ·2`, loopStart: undefined, loopEnd: undefined });
}
/** Extends a slice to the end of the next slice of its phrase; a split-off
 * (custom) next slice is removed, an automatic one stays. */
export function mergeSlice(bank: VoiceBank, id: number): VoiceBank {
  const list = visibleSlices(bank), slice = bank.slices.find((s) => s.id === id);
  const following = slice && list[list.indexOf(slice) + 1];
  const at = slice && sliceSeconds(bank, slice), end = following && following.phrase === slice?.phrase && sliceSeconds(bank, following);
  if (!slice || !at || !end) return bank;
  return { ...bank, slices: bank.slices.filter((s) => !(following.custom && s.id === following.id))
    .map((s) => s.id === id ? { ...s, endOffset: end.end - at.mark.end } : s) };
}
export const duplicateSlice = (bank: VoiceBank, id: number): VoiceBank => {
  const slice = bank.slices.find((s) => s.id === id);
  return slice ? newSlice(bank, slice, { name: `${sliceName(bank, slice)} (Kopie)`.slice(0, 60) }) : bank;
};
/** Only split-off and duplicated slices can be deleted; automatic ones come back. */
export const removeSlice = (bank: VoiceBank, id: number): VoiceBank =>
  ({ ...bank, slices: bank.slices.filter((s) => !(s.id === id && s.custom)) });

/** The take payloads the engine decodes ahead of playback. */
export const voicePayloads = (bank: VoiceBank | null) => bank ? bank.phrases.flatMap((p) => p.takes.map((t) => t.audio)) : [];
