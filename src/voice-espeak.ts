/* Loaded lazily by voice-synth.ts: evaluating this module decodes the
   eSpeak NG data (about 0.95 MB) and starts the synthesizer. */
import Module from "./vendor/espeak-ng/espeak-ng.js";
import type { EspeakEvent } from "./vendor/espeak-ng/espeak-ng.js";
import { ESPEAK_DATA, ESPEAK_DATA_SIZE } from "./vendor/espeak-ng/espeak-data";

const VARIANT_PATH = "/usr/share/espeak-ng-data/voices/!v/phasevoice";

export async function createEspeak() {
  const raw = atob(ESPEAK_DATA), data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  if (data.length !== ESPEAK_DATA_SIZE) throw new Error("eSpeak-Daten beschädigt.");
  const module = await Module({
    // The data comes from the bundle: never fetched, never located.
    getPreloadedPackage: () => data.buffer,
    locateFile: () => { throw new Error("eSpeak: keine Datei nachzuladen"); },
    print: () => undefined,
    printErr: () => undefined,
  });
  const worker = new module.eSpeakNGWorker();
  const sampleRate = worker.get_samplerate();
  /** Speaks SSML with a language and a variant file; marks by name in seconds. */
  const speak = (ssml: string, language: string, variant: string, rate: number) => {
    module.FS.writeFile(VARIANT_PATH, variant);
    // One argument: the variant after + applies (two arguments ignore it).
    if (worker.set_voice(`${language}+phasevoice`) !== 0) throw new Error(`eSpeak: Stimme ${language} nicht verfügbar.`);
    worker.set_rate(Math.max(80, Math.min(450, rate)));
    const chunks: Int16Array[] = [], events: EspeakEvent[] = [];
    worker.synthesize(ssml, (audio, list) => {
      if (audio?.length) chunks.push(audio);
      events.push(...list);
      return 0;
    });
    const pcm = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length; }
    const marks = new Map<string, number>();
    for (const e of events) if (e.type === "mark" && typeof e.id === "string") marks.set(e.id, e.audio_position / 1000);
    const phonemes = events.filter((e) => e.type === "phoneme" && typeof e.id === "string").map((e) => ({ id: e.id as string, at: e.audio_position / 1000 }));
    // Word events: position of the word in the input (1-based) and its time.
    const words = events.filter((e) => e.type === "word").map((e) => ({ position: e.text_position, at: e.audio_position / 1000 }));
    return { pcm, sampleRate, marks, phonemes, words };
  };
  return { speak };
}
