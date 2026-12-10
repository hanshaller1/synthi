/* DA_VOICE: Piper voices (VITS models in ONNX format), imported as files
   and kept in this browser (IndexedDB). The ONNX runtime's JavaScript part
   is bundled (src/vendor/onnxruntime-web, MIT) and loaded on first use; its
   WebAssembly binary is imported once like a voice. Nothing is fetched. */
import { readStored, readStoredMany, updateStored, writeStored } from "./storage";

/** The runtime file that matches the bundled JavaScript part. */
export const PIPER_RUNTIME = {
  name: "ort-wasm-simd-threaded.wasm",
  version: "1.31.1",
  sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d",
  url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm",
};
/** Where voices are found: each is a .onnx model and its .onnx.json. */
export const PIPER_VOICES_URL = "https://huggingface.co/rhasspy/piper-voices/tree/main";
export const PIPER_GERMAN_URL = "https://huggingface.co/rhasspy/piper-voices/tree/main/de/de_DE";

export type PiperConfig = {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference?: { noise_scale?: number; length_scale?: number; noise_w?: number };
  num_speakers: number;
  speaker_id_map?: Record<string, number>;
  phoneme_id_map: Record<string, number[]>;
  phoneme_type?: string;
  language?: { code?: string; name_native?: string };
  dataset?: string;
};
export type PiperVoice = {
  id: string;
  name: string;
  /** eSpeak voice for the phonemes (de, en-us …). */
  espeak: string;
  sampleRate: number;
  speakers: string[];
  bytes: number;
};
const LIST_KEY = "piper-voices", RUNTIME_KEY = "piper-runtime", modelKey = (id: string) => `piper-model:${id}`, configKey = (id: string) => `piper-config:${id}`;

export async function piperVoices(): Promise<PiperVoice[]> {
  return (await readStored<PiperVoice[]>(LIST_KEY)) ?? [];
}
export async function hasPiperRuntime() {
  return !!(await readStored<ArrayBuffer>(RUNTIME_KEY));
}
async function sha256(data: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Stores the runtime's WebAssembly file after checking it is exactly the expected one. */
export async function importPiperRuntime(file: File) {
  const data = await file.arrayBuffer();
  if (await sha256(data) !== PIPER_RUNTIME.sha256)
    throw new Error(`Das ist nicht ${PIPER_RUNTIME.name} von onnxruntime-web ${PIPER_RUNTIME.version} (Prüfsumme stimmt nicht).`);
  await writeStored(RUNTIME_KEY, data);
  runtime = undefined;
}
const SUPPORTED_ESPEAK = new Set(["de", "en", "en-us", "en-gb", "en-gb-x-rp"]);
/** Imports a voice from its two files (in any order). */
export async function importPiperVoice(files: File[]): Promise<PiperVoice> {
  const model = files.find((f) => /\.onnx$/i.test(f.name)), json = files.find((f) => /\.onnx\.json$/i.test(f.name) || /\.json$/i.test(f.name));
  if (!model || !json) throw new Error("Bitte beide Dateien der Stimme wählen: .onnx und .onnx.json.");
  if (model.size > 200 * 1024 * 1024) throw new Error("Die Modelldatei ist größer als 200 MB.");
  let config: PiperConfig;
  try { config = JSON.parse(await json.text()) as PiperConfig; } catch { throw new Error("Die .json-Datei ist keine Piper-Konfiguration."); }
  if (!config?.phoneme_id_map || !config.audio?.sample_rate || !config.espeak?.voice || (config.phoneme_type && config.phoneme_type !== "espeak"))
    throw new Error("Die .json-Datei ist keine Piper-Konfiguration mit eSpeak-Phonemen.");
  const espeak = config.espeak.voice.toLowerCase();
  if (!SUPPORTED_ESPEAK.has(espeak)) throw new Error(`Die Stimme spricht „${config.espeak.voice}“; DA_VOICE kann Deutsch und Englisch.`);
  const name = model.name.replace(/\.onnx$/i, "");
  const voice: PiperVoice = {
    id: name, name, espeak, sampleRate: config.audio.sample_rate, bytes: model.size,
    speakers: config.num_speakers > 1 ? Object.entries(config.speaker_id_map ?? {}).sort((a, b) => a[1] - b[1]).map(([n]) => n) : [],
  };
  // Model, configuration and list in one transaction: a voice imported again
  // under its name never pairs the new model with the old configuration.
  const data = await model.arrayBuffer();
  await updateStored(LIST_KEY, (list) => [...voiceList(list).filter((v) => v.id !== voice.id), voice],
    { [modelKey(voice.id)]: data, [configKey(voice.id)]: config });
  sessions.delete(voice.id);
  return voice;
}
const voiceList = (list: unknown) => Array.isArray(list) ? list as PiperVoice[] : [];
export async function deletePiperVoice(id: string) {
  await updateStored(LIST_KEY, (list) => voiceList(list).filter((v) => v.id !== id), {}, [modelKey(id), configKey(id)]);
  const session = sessions.get(id);
  sessions.delete(id);
  void session?.then((s) => s.session.release()).catch(() => undefined);
}

type Runtime = typeof import("./vendor/onnxruntime-web/ort.wasm.bundle.min.mjs");
let runtime: Promise<Runtime> | undefined;
/** Loads the runtime: one thread (no cross-origin isolation on GitHub Pages
 * or file://), the WebAssembly binary from the import, never fetched. */
function loadRuntime() {
  runtime ??= (async () => {
    const binary = await readStored<ArrayBuffer>(RUNTIME_KEY);
    if (!binary) throw new Error("Die Piper-Laufzeit ist noch nicht importiert (siehe Stimmenpakete im Editor).");
    const ort = await import("./vendor/onnxruntime-web/ort.wasm.bundle.min.mjs");
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmBinary = binary;
    return ort;
  })().catch((error) => { runtime = undefined; throw error; });
  return runtime;
}
type Loaded = { session: InstanceType<Runtime["InferenceSession"]>; config: PiperConfig };
const sessions = new Map<string, Promise<Loaded>>();
function session(id: string) {
  let loading = sessions.get(id);
  if (!loading) {
    loading = (async () => {
      const ort = await loadRuntime();
      // Read together: a voice imported again meanwhile is never half the old one.
      const [model, config] = await readStoredMany([modelKey(id), configKey(id)]) as [ArrayBuffer | undefined, PiperConfig | undefined];
      if (!model || !config) throw new Error(`Die Piper-Stimme „${id}“ ist in diesem Browser nicht importiert.`);
      return { session: await ort.InferenceSession.create(model, { executionProviders: ["wasm"] }), config };
    })();
    loading.catch(() => sessions.delete(id));
    sessions.set(id, loading);
  }
  return loading;
}
/** Speaks IPA phonemes (eSpeak's, words separated by spaces) with a voice.
 * `variation` 0–1 sets the model's noise (0.3 ≈ the voice's defaults),
 * `lengthScale` the speed (larger = slower). */
export async function piperSpeak(id: string, ipa: string, options: { variation: number; lengthScale: number; speaker: number }) {
  const ort = await loadRuntime();
  const { session: s, config } = await session(id);
  const map = config.phoneme_id_map, pad = map._ ?? [0];
  const ids: number[] = [...(map["^"] ?? []), ...pad];
  for (const ch of ipa) {
    const known = map[ch];
    if (known) ids.push(...known, ...pad);
  }
  ids.push(...(map.$ ?? []));
  const base = config.inference ?? {};
  // Variation 0.3 keeps the voice's own noise; 0 is calmer, 1 livelier.
  const scale = .4 + 2 * options.variation;
  const feeds: Record<string, InstanceType<Runtime["Tensor"]>> = {
    input: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor("float32", Float32Array.from([(base.noise_scale ?? .667) * scale, (base.length_scale ?? 1) * options.lengthScale, (base.noise_w ?? .8) * scale]), [3]),
  };
  if (config.num_speakers > 1) feeds.sid = new ort.Tensor("int64", BigInt64Array.from([BigInt(Math.max(0, Math.min(config.num_speakers - 1, options.speaker)))]), [1]);
  const result = await s.run(feeds);
  return { audio: result[s.outputNames[0]].data as Float32Array, sampleRate: config.audio.sample_rate };
}
