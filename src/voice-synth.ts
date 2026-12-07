/* DA_VOICE speech rendering with eSpeak NG (src/vendor/espeak-ng, GPL-3.0-or-later).
   The synthesizer loads on the first render (voice-espeak.ts, imported
   lazily) and runs on the main thread: a phrase takes a few milliseconds.
   A speaking style becomes an eSpeak voice variant file; marks in the SSML
   give each word of the written text its time, also when the lexicon
   replaces it with other words or phonemes. */
import type { LexiconEntry, VoiceLanguage, VoiceMark, VoicePhrase, VoiceStyle, VoiceTake } from "./voice-model";
import { alignTimes, neutralShape, shapeVoice } from "./voice-dsp";

type Spoken = { pcm: Int16Array; sampleRate: number; marks: Map<string, number>; phonemes: { id: string; at: number }[]; words: { position: number; at: number }[] };
let engine: Promise<{ speak: (ssml: string, voice: string, variant: string, rate: number) => Spoken }> | undefined;
/** Loads eSpeak once (about 2 MB of code and data, evaluated only now). */
function espeak() {
  engine ??= import("./voice-espeak").then((m) => m.createEspeak()).catch((error) => { engine = undefined; throw error; });
  return engine;
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\[\[/g, "[ [");
/** Letters of a token without surrounding punctuation. */
export const wordOf = (token: string) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const espeakLanguage = (language: VoiceLanguage) => language === "en-US" ? "en-us" : language;

/** The eSpeak variant file of a style. `jitter` (−1…1) shifts pitch and
 * tempo a little per take, scaled by the style's variation. */
export function variantFile(style: VoiceStyle, jitter = 0) {
  const pitch = style.pitch * 2 ** (jitter * style.variation * .12);
  const low = Math.round(pitch * (1 - .16 * style.melody)), high = Math.round(pitch * (1 + .3 * style.melody));
  const f = style.formant / 100;
  // Female voices raise the vowel formants like eSpeak's f3; formant then scales all of them.
  const base = style.female ? [105, 120, 135, 125, 125, 125, 120, 110, 110] : [100, 100, 100, 100, 100, 100, 100, 100, 100];
  const breath = Math.round(style.breath * 40 + style.whisper * 35);
  return [
    "language variant", "name phasevoice", `gender ${style.female ? "female" : "male"}`,
    `pitch ${Math.max(20, low)} ${Math.max(20, high)}`,
    ...base.map((b, n) => `formant ${n} ${Math.round(b * f)} 100 100`),
    style.model > 0 ? `klatt ${style.model}` : "",
    `voicing ${Math.round(100 - style.whisper * 83)}`,
    breath > 0 ? `breath ${[1, 1, .8, .6, .3, .2, .1, .1].map((w) => Math.round(breath * w)).join(" ")}` : "",
    style.whisper > 0 ? "breathw 150 150 200 200 400 400 400 400" : "",
    `flutter ${Math.round(style.rough * 60)}`, `roughness ${Math.round(style.rough * 7)}`,
    `consonants ${Math.round(style.articulation * 100)} ${Math.round(style.articulation * 100)}`,
    "",
  ].filter((line, i, all) => line || i === all.length - 1).join("\n");
}

/** Lexicon replacement of one word (case-insensitive), as SSML. */
function spokenToken(token: string, language: VoiceLanguage, lexicon: LexiconEntry[]) {
  const word = wordOf(token);
  const entry = word && usedEntries(lexicon, language, [token])[0];
  if (!entry) return escape(token);
  const [before, after] = [token.slice(0, token.indexOf(word)), token.slice(token.indexOf(word) + word.length)];
  const spoken = entry.spoken.trim();
  // [[…]] is eSpeak phoneme notation and passes through unescaped.
  const replacement = /^\[\[[^\]]*\]\]$/.test(spoken) ? spoken : escape(spoken);
  return escape(before) + replacement + escape(after);
}
/** Lexicon entries that apply to some of `tokens` (complete entries only). */
function usedEntries(lexicon: LexiconEntry[], language: VoiceLanguage, tokens: string[]) {
  const words = new Set(tokens.map((t) => wordOf(t).toLocaleLowerCase()).filter(Boolean));
  return lexicon.filter((e) => (e.language === "all" || e.language === language) && e.spoken.trim() && words.has(e.written.trim().toLocaleLowerCase()));
}
/** What a take depends on: a change outdates it (only the lexicon entries
 * its words use count). */
export const takeSignature = (phrase: VoicePhrase, style: VoiceStyle, lexicon: LexiconEntry[]) =>
  JSON.stringify([phrase.text, { ...style, id: 0, name: "" }, usedEntries(lexicon, style.language, phrase.text.split(/\s+/))]);

/* ------------------------------------------------------------ syllables */
const VOWEL = /[aeiouyæøœɛɪʏʊɔəɐɜɑɒʌɨʉɯɤᵻ]/;
/** Consonant clusters that may begin a syllable (IPA as eSpeak writes it). */
const ONSETS = new Set(["pl", "pr", "pɾ", "pʁ", "pɹ", "bl", "br", "bɾ", "bʁ", "bɹ", "tr", "tɾ", "tʁ", "tɹ", "dr", "dɾ", "dʁ", "dɹ", "kl", "kr", "kɾ", "kʁ", "kɹ",
  "gl", "ɡl", "ɡr", "ɡɾ", "ɡʁ", "ɡɹ", "fl", "fr", "fɾ", "fʁ", "fɹ", "ʃp", "ʃt", "ʃl", "ʃm", "ʃn", "ʃv", "ʃɾ", "ʃʁ", "ʃɹ", "ʃpɾ", "ʃpʁ", "ʃtɾ", "ʃtʁ",
  "st", "sp", "sk", "sl", "sm", "sn", "sw", "str", "stɹ", "spɹ", "skɹ", "skw", "tw", "kw", "kv", "ts", "tsv", "pf", "pfl", "pfɾ", "pfʁ", "θɹ", "dʒ", "tʃ", "ʃw"]);
const plain = (id: string) => id.replace(/[ˈˌːˑ]/g, "");
/** Phoneme syllables of one word: each vowel is a nucleus; the consonants
 * between two nuclei go to the next syllable as far as they form a valid
 * onset. Returns the index of each syllable's first phoneme. */
export function syllableStarts(phonemes: string[]): number[] {
  const nuclei = phonemes.map((p, i) => VOWEL.test(plain(p)) ? i : -1).filter((i) => i >= 0);
  if (nuclei.length < 2) return [0];
  const starts = [0];
  for (let k = 1; k < nuclei.length; k++) {
    let onset = nuclei[k];
    const first = nuclei[k - 1] + 1;
    // Take one consonant, then more while the cluster is a valid onset.
    if (onset > first) onset--;
    while (onset > first && ONSETS.has(phonemes.slice(onset - 1, nuclei[k]).map(plain).join(""))) onset--;
    starts.push(onset);
  }
  return starts;
}
const LETTER_ONSETS = new Set(["bl", "br", "ch", "ck", "dr", "fl", "fr", "gl", "gr", "kl", "kn", "kr", "pf", "pfl", "pfr", "ph", "pl", "pr", "qu",
  "sc", "sch", "schl", "schm", "schn", "schr", "schw", "scr", "sh", "shr", "sk", "sl", "sm", "sn", "sp", "spr", "squ", "st", "str", "sw",
  "th", "thr", "tr", "tw", "wr", "zw"]);
/** Written syllables of a word for naming (Kon·trol·le). Only used when the
 * count matches the spoken syllables; otherwise the parts are numbered. */
export function writtenSyllables(word: string): string[] {
  const lower = word.toLocaleLowerCase(), groups: [number, number][] = [];
  const vowel = /[aeiouyäöü]/;
  for (let i = 0; i < lower.length; i++) {
    if (!vowel.test(lower[i])) continue;
    let j = i + 1;
    while (j < lower.length && vowel.test(lower[j]) && /^(ei|ie|au|eu|äu|ai|ou|ee|oo|aa|ea|oa|oi|oy|ay|ey)$/.test(lower.slice(j - 1, j + 1))) j++;
    groups.push([i, j]);
    i = j - 1;
  }
  if (groups.length < 2) return [word];
  const cuts = [0];
  for (let k = 1; k < groups.length; k++) {
    const from = groups[k - 1][1], to = groups[k][0];
    // One consonant starts the next syllable, more while they form a valid
    // onset (Kon·trol·le, Zu·cker, Ta·sche).
    let cut = to > from ? to - 1 : to;
    while (cut > from && LETTER_ONSETS.has(lower.slice(cut - 1, to))) cut--;
    cuts.push(cut);
  }
  return cuts.map((c, k) => word.slice(c, cuts[k + 1] ?? word.length)).filter(Boolean);
}

/* ------------------------------------------------------------ audio helpers */
export function wavDataUrl(samples: Int16Array, sampleRate: number) {
  const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return "data:audio/wav;base64," + btoa(binary);
}
/** Audible edges of [from, to) in seconds: the first and last 5 ms window
 * above `threshold` of the peak. */
function audible(pcm: Int16Array, sampleRate: number, from: number, to: number, peak: number, threshold = .02): [number, number] | undefined {
  const win = Math.max(1, Math.round(sampleRate * .005)), a = Math.max(0, Math.round(from * sampleRate)), b = Math.min(pcm.length, Math.round(to * sampleRate));
  let first = -1, last = -1;
  for (let i = a; i < b; i += win) {
    let e = 0, n = 0;
    for (let j = i; j < Math.min(b, i + win); j++, n++) e += pcm[j] * pcm[j];
    if (Math.sqrt(e / Math.max(1, n)) > peak * threshold) { if (first < 0) first = i; last = Math.min(b, i + win); }
  }
  return first < 0 ? undefined : [first / sampleRate, last / sampleRate];
}
const peakOf = (pcm: Int16Array) => { let p = 1; for (const x of pcm) p = Math.max(p, Math.abs(x)); return p; };

/* ------------------------------------------------------------ rendering */
/** Word and syllable marks of a rendering: `starts` are the tokens' start
 * times, `phonemes` the phonemes with their times (both in this rendering's
 * seconds). Each word ends where its sound ends before the next word. */
function marksOf(pcm: Int16Array, sampleRate: number, tokens: string[], starts: (number | undefined)[], phonemes: { id: string; at: number }[]) {
  const duration = pcm.length / sampleRate, peak = peakOf(pcm);
  const words: VoiceMark[] = [], syllables: VoiceMark[] = [];
  tokens.forEach((token, i) => {
    const at = starts[i];
    if (at === undefined) return;
    const next = starts.slice(i + 1).find((t) => t !== undefined && t > at) ?? duration;
    const edges = audible(pcm, sampleRate, at, next, peak);
    if (!edges) return;
    const start = Math.max(at, edges[0] - .005), end = Math.min(next, edges[1] + .015);
    const name = wordOf(token) || token;
    words.push({ name, start, end });
    // Syllables: the word's phonemes, split at the onsets; the written
    // syllables name them when the counts agree.
    const own = phonemes.filter((p) => p.at >= at && p.at < next && p.id.trim());
    const cuts = syllableStarts(own.map((p) => p.id));
    const written = writtenSyllables(name);
    cuts.forEach((c, k) => {
      const s = k === 0 ? start : Math.max(start, own[c].at), e = k + 1 < cuts.length ? Math.min(end, own[cuts[k + 1]].at) : end;
      if (e - s > .01) syllables.push({ name: written.length === cuts.length ? written[k] : cuts.length > 1 ? `${name} ${k + 1}/${cuts.length}` : name, start: s, end: e });
    });
  });
  const whole = audible(pcm, sampleRate, 0, duration, peak);
  const phrase = { start: whole ? Math.max(0, whole[0] - .005) : 0, end: whole ? Math.min(duration, whole[1] + .015) : duration };
  return { words, syllables, phrase, duration };
}
const toPcm = (x: Float32Array) => {
  let peak = 1e-6;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  // Peak at -1 dBFS, like eSpeak's loudest takes.
  return Int16Array.from(x, (v) => Math.max(-32768, Math.min(32767, Math.round(v / peak * .89 * 32767))));
};
const toFloat = (pcm: Int16Array) => Float32Array.from(pcm, (v) => v / 32768);
/** A neutral eSpeak voice: the phonemes and the reference timing for Piper. */
const REFERENCE: VoiceStyle = { id: 0, name: "", language: "de", model: 0, female: false, pitch: 110, melody: 1, formant: 100, rate: 175,
  breath: 0, whisper: 0, rough: 0, articulation: 1, variation: 0, synth: "espeak", piperVoice: "", speaker: 0, shift: 0 };
const PUNCTUATION = /[.,!?;:]+$/;

/** The SSML of a phrase: a mark before every token, and where each token's
 * spoken text sits in it (for the word events). */
function phraseSsml(tokens: string[], language: VoiceLanguage, lexicon: LexiconEntry[]) {
  let ssml = "<speak>";
  const ranges: [number, number][] = [];
  tokens.forEach((token, i) => {
    ssml += `${i ? " " : ""}<mark name="w${i}"/>`;
    const spoken = spokenToken(token, language, lexicon);
    ranges.push([ssml.length, ssml.length + spoken.length]);
    ssml += spoken;
  });
  return { ssml: ssml + "</speak>", ranges };
}
/** When each token starts: its mark, or (eSpeak drops a mark right after a
 * sentence end) the word event inside its text, counted in characters. */
const tokenStarts = (spoken: Spoken, ranges: [number, number][]) => ranges.map(([from, to], i) =>
  spoken.marks.get(`w${i}`) ?? spoken.words.find((w) => w.position - 1 >= from - 2 && w.position - 1 < to)?.at);

/** Renders a phrase with a style: the new take (without id). */
export async function renderPhrase(phrase: VoicePhrase, style: VoiceStyle, lexicon: LexiconEntry[], random = Math.random): Promise<Omit<VoiceTake, "id" | "starred">> {
  const { speak } = await espeak();
  const tokens = phrase.text.split(/\s+/).filter(Boolean);
  const { ssml, ranges } = phraseSsml(tokens, style.language, lexicon);
  const base = { text: phrase.text, signature: takeSignature(phrase, style, lexicon) };
  if (style.synth === "piper") {
    const { piperSpeak, piperVoices } = await import("./piper");
    const voice = (await piperVoices()).find((v) => v.id === style.piperVoice);
    if (!voice) throw new Error(`Die Piper-Stimme „${style.piperVoice}“ ist in diesem Browser nicht importiert.`);
    // eSpeak gives the phonemes (the voice was trained on them) and a timing to align the marks with.
    const reference = speak(ssml, voice.espeak, variantFile(REFERENCE), 175);
    const refStarts = tokenStarts(reference, ranges);
    const ipa = tokens.map((token, i) => {
      const at = refStarts[i], next = refStarts.slice(i + 1).find((t) => t !== undefined) ?? Infinity;
      if (at === undefined) return "";
      const own = reference.phonemes.filter((p) => p.at >= at && p.at < next && p.id.trim()).map((p) => p.id).join("");
      return own + (token.match(PUNCTUATION)?.[0] ?? "");
    }).filter(Boolean).join(" ");
    const spoken = await piperSpeak(voice.id, ipa, { variation: style.variation, lengthScale: 165 / style.rate, speaker: style.speaker });
    let x = spoken.audio;
    const shape = { shift: style.shift, melody: style.melody, formant: style.formant / 100, rough: style.rough, breath: Math.min(1, style.breath + style.whisper * .8) };
    if (!neutralShape(shape)) x = shapeVoice(x, spoken.sampleRate, shape, Math.floor(random() * 2 ** 31));
    const pcm = toPcm(x);
    // Marks: eSpeak's word and phoneme times, warped onto the Piper take.
    const refTimes = [...refStarts.map((t) => t ?? 0), ...reference.phonemes.map((p) => p.at)];
    const mapped = alignTimes(toFloat(reference.pcm), reference.sampleRate, toFloat(pcm), spoken.sampleRate, refTimes);
    const starts = refStarts.map((t, i) => t === undefined ? undefined : mapped[i]);
    const phonemes = reference.phonemes.map((p, i) => ({ id: p.id, at: mapped[tokens.length + i] }));
    const marks = marksOf(pcm, spoken.sampleRate, tokens, starts, phonemes);
    return { ...base, audio: wavDataUrl(pcm, spoken.sampleRate), duration: marks.duration, phrase: { name: phrase.text, ...marks.phrase }, words: marks.words, syllables: marks.syllables };
  }
  const jitter = random() * 2 - 1, tempo = 2 ** ((random() * 2 - 1) * style.variation * .1);
  const spoken = speak(ssml, espeakLanguage(style.language), variantFile(style, jitter), Math.round(style.rate * tempo));
  const marks = marksOf(spoken.pcm, spoken.sampleRate, tokens, tokenStarts(spoken, ranges), spoken.phonemes);
  return { ...base, audio: wavDataUrl(spoken.pcm, spoken.sampleRate), duration: marks.duration, phrase: { name: phrase.text, ...marks.phrase }, words: marks.words, syllables: marks.syllables };
}

/** Imports a recording (a file the user chose) as a phrase take: mono,
 * 16 bit at 44.1 kHz, cut into parts at pauses of at least 80 ms. */
export async function importRecording(file: File, name: string): Promise<Omit<VoiceTake, "id" | "starred">> {
  if (file.size > 15 * 1024 * 1024) throw new Error("Die Datei ist größer als 15 MB.");
  const rate = 44100;
  const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer());
  if (decoded.duration > 60) throw new Error("Aufnahmen dürfen höchstens 60 Sekunden lang sein.");
  const pcm = new Int16Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) {
    let sum = 0;
    for (let c = 0; c < decoded.numberOfChannels; c++) sum += decoded.getChannelData(c)[i];
    pcm[i] = Math.max(-32768, Math.min(32767, Math.round(sum / decoded.numberOfChannels * 32767)));
  }
  const duration = pcm.length / rate, peak = peakOf(pcm), win = Math.round(rate * .01);
  const loud: boolean[] = [];
  for (let i = 0; i < pcm.length; i += win) {
    let e = 0, n = 0;
    for (let j = i; j < Math.min(pcm.length, i + win); j++, n++) e += pcm[j] * pcm[j];
    loud.push(Math.sqrt(e / Math.max(1, n)) > peak * .03);
  }
  const parts: VoiceMark[] = [];
  let begin = -1, quiet = 0;
  loud.forEach((on, k) => {
    if (on) { if (begin < 0) begin = k; quiet = 0; return; }
    if (begin >= 0 && ++quiet >= 8) { parts.push({ name: String(parts.length + 1), start: Math.max(0, begin * .01 - .005), end: Math.min(duration, (k - quiet + 1) * .01 + .015) }); begin = -1; quiet = 0; }
  });
  if (begin >= 0) parts.push({ name: String(parts.length + 1), start: Math.max(0, begin * .01 - .005), end: duration });
  return {
    audio: wavDataUrl(pcm, rate), duration, text: name, signature: "recording",
    phrase: { name, start: parts[0]?.start ?? 0, end: parts.at(-1)?.end ?? duration }, words: parts, syllables: parts,
  };
}
