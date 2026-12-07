/** Types for the vendored eSpeak NG build (espeak-ng.js), as far as PHASE uses it. */
export type EspeakEvent = {
  type: "sentence" | "word" | "phoneme" | "mark" | "play" | "end" | "msg_terminated" | "samplerate" | "list_terminated";
  text_position: number;
  word_length: number;
  /** Milliseconds from the start of the synthesized audio. */
  audio_position: number;
  id: string | number | undefined;
};
export type EspeakWorker = {
  /** "de", "en-us+name" …: one argument, so the variant after + applies. */
  set_voice(name: string): number;
  set_rate(wordsPerMinute: number): number;
  get_samplerate(): number;
  /** Calls back with 16-bit chunks and their events; return 0 to continue. */
  synthesize(text: string, callback: (audio: Int16Array | undefined, events: EspeakEvent[]) => number): void;
};
export type EspeakModule = {
  eSpeakNGWorker: new () => EspeakWorker;
  FS: { writeFile(path: string, data: string): void };
};
declare const Module: (options: {
  getPreloadedPackage?: (name: string, size: number) => ArrayBuffer;
  locateFile?: (path: string) => string;
  print?: (text: string) => void;
  printErr?: (text: string) => void;
}) => Promise<EspeakModule>;
export default Module;
