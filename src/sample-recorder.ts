/** Sampling, Digitakt style: record what is heard (after the master
 * limiter), one track (after its effects and fader) or an audio input, either
 * at once ("sample now") or armed on an input threshold. Recordings are
 * trimmed and given a loop in the editor, saved to the Custom library in
 * IndexedDB and assigned to the sampler from there. Nothing leaves the
 * browser. */
import { clamp, encodeWav } from "./model";
import { audioRef, readAudio } from "./sample-store";
import { readStored, transactStored, updateStored } from "./storage";

/** Hard cap of one recording: 128 steps at the slowest tempo (40 BPM). A
 * 48 s stereo take is about 12 M characters as a WAV data URL at 48 kHz
 * (25 M at 96 kHz), inside the 30 M the project sanitizer keeps. */
export const MAX_SAMPLE_SECONDS = 48;
/** Audio before the threshold crossing that is kept, so the attack is whole. */
const PREROLL_SECONDS = 0.01;
/** Shortest trimmed region (the sampler needs a span to loop). */
export const MIN_SAMPLE_SECONDS = 0.02;

export type SamplingSource = "master" | "track" | "input";
export type SamplingSettings = {
  source: SamplingSource;
  /** The track recorded when `source` is "track". */
  track: number;
  /** Audio input device id; "" is the browser's default input. */
  device: string;
  /** ARM starts recording when the input reaches this level, in dBFS. */
  threshold: number;
  /** Length in sixteenth steps at the project tempo; 0 records up to the cap. */
  length: number;
};
export const SAMPLING_LENGTHS = [0, 1, 2, 4, 8, 16, 32, 64, 128] as const;
export const DEFAULT_SAMPLING: SamplingSettings = { source: "master", track: 0, device: "", threshold: -30, length: 0 };
export function sanitizeSampling(value: unknown, tracks: number): SamplingSettings {
  const q = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const number = (v: unknown, fallback: number) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return {
    source: q.source === "track" || q.source === "input" ? q.source : "master",
    track: clamp(Math.round(number(q.track, 0)), 0, tracks - 1),
    device: typeof q.device === "string" ? q.device : "",
    threshold: clamp(number(q.threshold, DEFAULT_SAMPLING.threshold), -60, 0),
    length: (SAMPLING_LENGTHS as readonly number[]).includes(number(q.length, -1)) ? number(q.length, 0) : 0,
  };
}
/** Seconds a recording may last: the chosen steps at `tempo`, capped. */
export const samplingSeconds = (settings: SamplingSettings, tempo: number) =>
  settings.length > 0 ? Math.min(MAX_SAMPLE_SECONDS, settings.length * 15 / tempo) : MAX_SAMPLE_SECONDS;

/** The recorder processor, registered with the other worklets. It buffers in
 * place (no message per render quantum) and hands the take over once. */
export const recorderProcessor = `
class PhaseSampleRecorder extends AudioWorkletProcessor{
  constructor(options){
    super();
    const o=options.processorOptions;
    this.capacity=o.capacity;this.preroll=o.preroll;
    this.channels=[new Float32Array(o.capacity),new Float32Array(o.capacity)];
    this.ring=[new Float32Array(o.preroll),new Float32Array(o.preroll)];this.ringAt=0;this.ringFill=0;
    this.state='idle';this.length=0;this.limit=o.capacity;this.request=o.capacity;this.threshold=1;
    this.peak=0;this.meter=0;this.meterEvery=Math.round(sampleRate/20);
    this.port.onmessage=({data})=>{
      if(data.type==='arm'){if(this.state==='idle'){this.state='armed';this.threshold=data.threshold;this.request=data.limit;}}
      else if(data.type==='record'){if(this.state==='idle'||this.state==='armed'){this.request=data.limit;this.begin(0);}}
      else if(data.type==='stop')this.finish();
      else if(data.type==='dispose'){this.state='disposed';this.channels=[];this.ring=[];this.port.onmessage=null;this.port.close();}
    };
  }
  begin(pre){
    const n=Math.min(pre,this.ringFill),size=this.ring[0].length;
    for(let i=0;i<n;i++){const k=(this.ringAt-n+i+size)%size;this.channels[0][i]=this.ring[0][k];this.channels[1][i]=this.ring[1][k];}
    this.length=n;this.limit=Math.min(this.capacity,n+this.request);this.state='recording';
    this.port.postMessage({type:'started'});
  }
  finish(){
    if(this.state==='done'||this.state==='disposed')return;
    const recorded=this.state==='recording'?this.length:0;this.state='done';
    if(!recorded){this.channels=[];this.port.postMessage({type:'finished',length:0});return;}
    // Handed over whole: copying a long take here would stall the audio.
    const [left,right]=this.channels;this.channels=[];
    this.port.postMessage({type:'finished',length:recorded,left,right},[left.buffer,right.buffer]);
  }
  process(inputs){
    if(this.state==='done'||this.state==='disposed')return false;
    const input=inputs[0]||[],left=input[0],right=input[1]||left,frames=left?left.length:128;
    for(let i=0;i<frames;i++){
      const l=left?left[i]:0,r=right?right[i]:0,level=Math.max(Math.abs(l),Math.abs(r));
      if(level>this.peak)this.peak=level;
      if(this.state==='armed'){
        const size=this.ring[0].length;
        if(size){this.ring[0][this.ringAt]=l;this.ring[1][this.ringAt]=r;this.ringAt=(this.ringAt+1)%size;if(this.ringFill<size)this.ringFill++;}
        // The crossing sample is the last of the pre-roll; recording goes on after it.
        if(level>=this.threshold)this.begin(this.preroll);
      }else if(this.state==='recording'){
        this.channels[0][this.length]=l;this.channels[1][this.length]=r;this.length++;
        if(this.length>=this.limit){this.finish();break;}
      }
    }
    if(this.state==='done')return false;
    this.meter+=frames;
    if(this.meter>=this.meterEvery){this.port.postMessage({type:'level',peak:this.peak,seconds:this.state==='recording'?this.length/sampleRate:0});this.meter=0;this.peak=0;}
    return true;
  }
}
registerProcessor('phase-sample-recorder',PhaseSampleRecorder);
`;

export type Recording = { channels: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]; sampleRate: number };
export const recordingSeconds = (take: Recording) => take.channels[0].length / take.sampleRate;
type RecorderEvents = {
  level: (peak: number, seconds: number) => void;
  started: () => void;
  /** The take, or null when stopped before anything was recorded. */
  finished: (take: Recording | null) => void;
};
/** One sampling session on `source`. Its output reaches the destination
 * through a silent gain only so the browser keeps running it: it must never
 * feed the mix, the master tap would close a loop and silence it. */
export class SampleRecorder {
  private node: AudioWorkletNode;
  private sink: GainNode;
  private closed = false;
  constructor(private context: BaseAudioContext, private source: AudioNode, events: RecorderEvents, private release?: () => void) {
    const rate = context.sampleRate, preroll = Math.round(PREROLL_SECONDS * rate);
    this.node = new AudioWorkletNode(context, "phase-sample-recorder", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      // A mono input is spread to both channels.
      channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers",
      processorOptions: { capacity: Math.ceil(MAX_SAMPLE_SECONDS * rate) + preroll, preroll },
    });
    this.sink = context.createGain();
    this.sink.gain.value = 0;
    this.node.connect(this.sink).connect(context.destination);
    source.connect(this.node);
    this.node.port.onmessage = ({ data }) => {
      if (this.closed) return;
      if (data.type === "level") events.level(data.peak, data.seconds);
      else if (data.type === "started") events.started();
      else if (data.type === "finished") {
        const take: Recording | null = data.length > 0 ? { channels: [data.left.slice(0, data.length), data.right.slice(0, data.length)], sampleRate: rate } : null;
        this.close();
        events.finished(take);
      }
    };
  }
  private frames(seconds: number) { return Math.max(1, Math.round(seconds * this.context.sampleRate)); }
  /** Waits for the threshold (dBFS), then records `seconds`. */
  arm(threshold: number, seconds: number) {
    this.node.port.postMessage({ type: "arm", threshold: 10 ** (threshold / 20), limit: this.frames(seconds) });
  }
  /** Records `seconds` from now, also while armed. */
  record(seconds: number) { this.node.port.postMessage({ type: "record", limit: this.frames(seconds) }); }
  /** Ends the take; `finished` follows with what was recorded. */
  stop() { if (!this.closed) this.node.port.postMessage({ type: "stop" }); }
  /** Drops the session without a take. */
  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.source.disconnect(this.node); } catch { /* already disconnected with its engine */ }
    this.node.port.postMessage({ type: "dispose" });
    this.node.port.onmessage = null;
    this.node.disconnect();
    this.sink.disconnect();
    this.release?.();
  }
}

/** Trim and loop of a take. `start`/`end`: seconds of the take; the loop is
 * a fraction of the trimmed region, as the sampler's loop parameters. */
export type SampleEdit = { start: number; end: number; loop: boolean; loopStart: number; loopEnd: number; crossfade: number };
export const defaultEdit = (take: Recording): SampleEdit =>
  ({ start: 0, end: recordingSeconds(take), loop: false, loopStart: 0, loopEnd: 1, crossfade: 0 });
/** Keeps an edit inside the take and inside the sampler's parameter ranges
 * (loop start ≤ 95 %, loop end ≥ 5 %, at least 1 % apart, crossfade ≤ 250 ms). */
export function normalizeEdit(edit: SampleEdit, duration: number): SampleEdit {
  const minimum = Math.min(MIN_SAMPLE_SECONDS, duration);
  const start = clamp(edit.start, 0, duration - minimum);
  const end = clamp(edit.end, start + minimum, duration);
  const loopStart = clamp(edit.loopStart, 0, .95);
  const loopEnd = clamp(edit.loopEnd, Math.max(.05, loopStart + .01), 1);
  return { ...edit, start, end, loopStart: Math.min(loopStart, loopEnd - .01), loopEnd, crossfade: clamp(edit.crossfade, 0, .25) };
}
export const trimFrames = (take: Recording, edit: SampleEdit) => {
  const length = take.channels[0].length;
  const from = clamp(Math.round(edit.start * take.sampleRate), 0, length - 1);
  return { from, to: clamp(Math.round(edit.end * take.sampleRate), from + 1, length) };
};
/** Loop points and crossfade in frames as the sampler voice computes them
 * for a trimmed sample of `length` frames (sample-worklet initialize/read). */
function loopFrames(length: number, edit: SampleEdit, sampleRate: number) {
  const end = Math.max(1, length - 1);
  const loopStart = clamp(Math.min(edit.loopStart, edit.loopEnd - .01) * end, 0, end - 1);
  const loopEnd = clamp(Math.max(edit.loopEnd, edit.loopStart + .01) * end, loopStart + 1, end);
  const span = loopEnd - loopStart, fade = Math.min(span * .45, edit.crossfade * sampleRate);
  return { loopStart, loopEnd, span, fade };
}
/** The crossfade the sampler applies: at most 45 % of the loop. */
export function effectiveCrossfade(take: Recording, edit: SampleEdit) {
  const { from, to } = trimFrames(take, edit);
  return loopFrames(to - from, edit, take.sampleRate).fade / take.sampleRate;
}
/** The value between two samples, linearly interpolated. */
export const sampleAt = (data: Float32Array, position: number) => {
  const i = Math.floor(position), f = position - i;
  const a = data[i] ?? 0, b = data[i + 1] ?? 0;
  return a + (b - a) * f;
};
/** Audio for the preview, with the sampler's playback: the 5 ms edge fade
 * of a note start and, looped, its forward loop with the equal-power
 * crossfade into the loop start. A loop is returned with the one cycle
 * that then repeats, for an AudioBufferSourceNode loop. */
export function previewAudio(take: Recording, edit: SampleEdit): { channels: Float32Array<ArrayBuffer>[]; loop?: [number, number] } {
  const { from, to } = trimFrames(take, edit), length = to - from, rate = take.sampleRate;
  const region = take.channels.map((channel) => channel.subarray(from, to));
  const edge = Math.max(1, .005 * rate);
  if (!edit.loop) {
    return { channels: region.map((data) => {
      const out = Float32Array.from(data);
      for (let i = 0; i < out.length; i++) out[i] *= Math.min(1, i / edge, (out.length - i) / edge);
      return out;
    }) };
  }
  const { loopStart, loopEnd, fade } = loopFrames(length, edit, rate);
  const period = Math.max(1, loopEnd - loopStart - fade);
  const total = Math.ceil(loopEnd + period);
  const channels = region.map((data) => {
    const out = new Float32Array(total);
    for (let raw = 0; raw < total; raw++) {
      const q = raw < loopEnd ? raw - loopStart : fade + ((raw - loopEnd) % period);
      const position = loopStart + q;
      let value = sampleAt(data, position);
      if (fade > 0 && position >= loopEnd - fade) {
        const t = (position - (loopEnd - fade)) / fade, w = .5 - .5 * Math.cos(Math.PI * t);
        value = value * (1 - w) + sampleAt(data, loopStart + t * fade) * w;
      }
      out[raw] = value * Math.min(1, raw / edge);
    }
    return out;
  });
  return { channels, loop: [loopEnd / rate, (loopEnd + period) / rate] };
}
/** Minimum and maximum of the mixed channels per column, for the waveform of
 * the part `from`–`to` (fractions of the length). Closer than one sample per
 * column it follows the line between the samples. */
export function wavePeaks(channels: readonly Float32Array[], columns: number, from = 0, to = 1) {
  const data = channels[0] === channels[1] ? channels.slice(0, 1) : channels;
  const length = data[0].length, start = from * length, step = (to - from) * length / columns, peaks: [number, number][] = [];
  for (let c = 0; c < columns; c++) {
    const at = start + c * step, first = Math.floor(at), last = step < 1 ? first + 1 : Math.max(first + 1, Math.floor(at + step));
    let min = 0, max = 0;
    for (let i = first; i < last && i < length; i++) {
      let v = 0;
      for (const channel of data) v += step < 1 ? sampleAt(channel, Math.min(length - 1, at)) : channel[i];
      v /= data.length;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    peaks.push([min, max]);
  }
  return peaks;
}
const decoded = new Map<string, Promise<Recording>>();
/** Decodes the audio of a stored, imported or assigned sample (a reference
 * into the sample store or a data URL) for editing and display. It needs no running audio engine, and a WAV keeps
 * its own sample rate. The last few stay decoded. */
export function decodeTake(data: string): Promise<Recording> {
  const cached = decoded.get(data);
  if (cached) return cached;
  const load = readAudio(data).then(({ bytes }) => decodeTakeBytes(bytes));
  decoded.set(data, load);
  load.catch(() => decoded.delete(data));
  if (decoded.size > 3) decoded.delete(decoded.keys().next().value!);
  return load;
}
export async function decodeTakeBytes(bytes: ArrayBuffer): Promise<Recording> {
  const head = new DataView(bytes), tag = (at: number) => bytes.byteLength >= 44 ? head.getUint32(at) : 0;
  // The rate of a plain WAV header ("RIFF", "fmt "); other formats are decoded at 48 kHz.
  const rate = tag(0) === 0x52494646 && tag(12) === 0x666d7420 ? head.getUint32(24, true) : 0;
  const buffer = await new OfflineAudioContext(1, 1, rate >= 8000 && rate <= 96000 ? rate : 48000).decodeAudioData(bytes);
  const left = buffer.getChannelData(0);
  return { channels: [left, buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left], sampleRate: buffer.sampleRate };
}
/** The trimmed take as a WAV data URL (16 bit, the take's sample rate). */
export function trimmedWav(take: Recording, edit: SampleEdit) {
  const { from, to } = trimFrames(take, edit);
  const buffer = new AudioBuffer({ length: to - from, numberOfChannels: 2, sampleRate: take.sampleRate });
  take.channels.forEach((data, channel) => buffer.copyToChannel(data.slice(from, to), channel));
  return { wav: encodeWav(buffer), seconds: (to - from) / take.sampleRate };
}

/** A saved recording of the Custom library. Its audio is stored apart, under
 * `custom-sample:<id>`, so listing the library never loads audio. */
export type CustomSample = {
  id: string;
  name: string;
  seconds: number;
  created: number;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  crossfade: number;
  root?: number;
  /** The audio's reference (see sample-store.ts): tells a replaced recording
   * from the one a project has loaded. Entries of older versions lack it. */
  audio?: string;
};
const LIBRARY_KEY = "custom-samples";
const audioKey = (id: string) => `custom-sample:${id}`;
const isCustomSample = (value: unknown): value is CustomSample => {
  const q = value as Partial<CustomSample> | null;
  return !!q && typeof q.id === "string" && typeof q.name === "string" && typeof q.seconds === "number" &&
    typeof q.created === "number" && typeof q.loop === "boolean" && typeof q.loopStart === "number" &&
    typeof q.loopEnd === "number" && typeof q.crossfade === "number";
};
const libraryOf = (list: unknown) => Array.isArray(list) ? list.filter(isCustomSample) : [];
const sameSampleMetadata = (a: CustomSample, b: CustomSample) =>
  a.name === b.name && a.loop === b.loop && a.loopStart === b.loopStart && a.loopEnd === b.loopEnd &&
  a.crossfade === b.crossfade && a.root === b.root;
export async function listCustomSamples(): Promise<CustomSample[]> {
  return libraryOf(await readStored<unknown>(LIBRARY_KEY));
}
export async function readCustomSample(id: string): Promise<string | undefined> {
  const data = await readStored<unknown>(audioKey(id));
  return typeof data === "string" && data.startsWith("data:audio/") ? data : undefined;
}
export async function readBrowserSample(item: CustomSample): Promise<Blob> {
  const data = await readCustomSample(item.id);
  if (!data) throw new Error(`„${item.name}“ ist nicht mehr in der Custom-Bibliothek.`);
  const { bytes, type } = await readAudio(data);
  return new Blob([bytes], { type });
}
/** Saves (or, with the id of an entry, replaces) a library entry: audio and
 * list in one transaction, so the list never names audio that is missing or
 * the wrong one, and a save or delete running at the same time keeps its
 * entry (see updateStored). */
export async function saveCustomSample(sample: CustomSample, data: string, expected?: CustomSample): Promise<CustomSample[]> {
  const entry = { ...sample, audio: await audioRef(data) };
  const withEntry = (list: CustomSample[]) => [...list.filter((item) => item.id !== entry.id), entry].sort((a, b) => a.created - b.created);
  if (!expected)
    return updateStored(LIBRARY_KEY, (list) => withEntry(libraryOf(list)), { [audioKey(entry.id)]: data });

  // The audio write must wait for the comparison, in the same transaction.
  const saved = await transactStored<CustomSample[] | undefined>((store, done) => {
    const request = store.get(LIBRARY_KEY);
    request.onsuccess = () => {
      const list = libraryOf(request.result), current = list.find((item) => item.id === entry.id);
      if (!current || current.id !== expected.id || current.audio !== expected.audio ||
        current.seconds !== expected.seconds || !sameSampleMetadata(current, expected)) {
        done(undefined);
        return;
      }
      const next = withEntry(list);
      store.put(data, audioKey(entry.id));
      store.put(next, LIBRARY_KEY);
      done(next);
    };
  });
  if (!saved) throw new Error("Das Sample wurde inzwischen geändert oder gelöscht. Wähle ALS NEUES SPEICHERN, um deine Fassung zu behalten.");
  return saved;
}
/** Removes an entry and its audio, in one transaction. */
export function deleteCustomSample(id: string): Promise<CustomSample[]> {
  return updateStored(LIBRARY_KEY, (list) => libraryOf(list).filter((item) => item.id !== id), {}, [audioKey(id)]);
}
export const customSampleId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Restores audio and metadata together, rechecking duplicates at commit time. */
export async function restoreCustomSample(sample: CustomSample, data: string): Promise<boolean> {
  const entry = { ...sample, audio: await audioRef(data) };
  const bytes = data.slice(data.indexOf(",") + 1);
  return transactStored<boolean>((store, done) => {
    const request = store.get(LIBRARY_KEY);
    request.onsuccess = () => {
      const list = libraryOf(request.result);
      const candidates = list.filter(item => item.id === entry.id || sameSampleMetadata(item, entry));
      if (candidates.some(item => item.audio === entry.audio)) { done(false); return; }
      const legacy = candidates.filter(item => !item.audio);
      const insert = (id: string) => {
        const key = store.getKey(audioKey(id));
        key.onsuccess = () => {
          if (key.result !== undefined || list.some(item => item.id === id)) { insert(customSampleId()); return; }
          store.add(data, audioKey(id));
          store.put([...list, { ...entry, id }].sort((a, b) => a.created - b.created), LIBRARY_KEY);
          done(true);
        };
      };
      const compare = (index: number) => {
        if (index >= legacy.length) { insert(entry.id); return; }
        const own = store.get(audioKey(legacy[index].id));
        own.onsuccess = () => {
          const value = own.result;
          if (typeof value === "string" && value.slice(value.indexOf(",") + 1) === bytes) done(false);
          else compare(index + 1);
        };
      };
      compare(0);
    };
  });
}
