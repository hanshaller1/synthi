import { prepareFilterWorklet } from "./filter-worklet";
import { createPeakLimiter } from "./master-limiter";
import { clamp } from "./model";
import type { LoadedPlugin } from "./plugin-host";
import { preparePluginWorklets, loadedPlugin } from "./plugin-host";
import { MAX_SAMPLE_SECONDS, sampleAt, trimFrames } from "./sample-recorder";
import type { Recording, SampleEdit } from "./sample-recorder";

/** Tempo a sample tool has to handle (PLUGINS.md, extension 1.3). Beyond it
 * the short notes of its sequencers would be shorter than an audio block. */
const TOOL_TEMPO = { min: 20, max: 1000 };
const BLOCK = 128;

/** Only trim matters to a tool. Never expose a view of the editor's arrays:
 * processors may transfer their buffers or fade the loop seam in place. */
export function toolRegion(take: Recording, edit: SampleEdit) {
  return { take, ...trimFrames(take, edit) };
}
export type ToolRegion = ReturnType<typeof toolRegion>;

/** The region at `rate`. Only listening may need another rate than the take
 * (recorded before the audio output changed): linear interpolation is enough
 * there, and rendering always keeps the take's own rate. */
export function copySource({ take, from, to }: ToolRegion, rate = take.sampleRate) {
  const step = take.sampleRate / rate, length = Math.max(2, Math.round((to - from) / step));
  return { sampleRate: rate, channels: take.channels.map(channel => step === 1 ? channel.slice(from, to)
    : Float32Array.from({ length }, (_, i) => sampleAt(channel, Math.min(to - 1, from + i * step)))) };
}

export function toolTiming(region: ToolRegion, bars: number, projectTempo: number, derive: boolean) {
  const rate = region.take.sampleRate, length = region.to - region.from;
  const wanted = derive ? 240 * bars * rate / length : projectTempo;
  const tempo = clamp(wanted, TOOL_TEMPO.min, TOOL_TEMPO.max);
  const frames = derive ? length : Math.round(240 * bars * rate / tempo);
  // One whole pass warms up the effects, so the result starts with the tail
  // its own end leaves. The restart after it falls on a render block.
  const lead = Math.ceil(frames / BLOCK) * BLOCK;
  const problem = frames > MAX_SAMPLE_SECONDS * rate
    ? `Maximal ${MAX_SAMPLE_SECONDS} s. ${derive ? "Kürze den Bereich zwischen Start und Ende." : "Wähle weniger Takte."}`
    : wanted !== tempo
      ? `${Math.round(wanted)} BPM: möglich sind ${TOOL_TEMPO.min}–${TOOL_TEMPO.max}. Wähle ${wanted > tempo ? "weniger Takte oder einen längeren" : "mehr Takte oder einen kürzeren"} Bereich.`
      : undefined;
  return { tempo, frames, lead, problem };
}
export type ToolTiming = ReturnType<typeof toolTiming>;

export async function prepareTool(context: BaseAudioContext, plugin: LoadedPlugin) {
  if (!context.audioWorklet) throw new Error("Sample-Werkzeuge benötigen AudioWorklet über HTTPS oder localhost.");
  // The limiter's module and the tool's own; a failed one is tried again.
  const [, failed] = await Promise.all([
    prepareFilterWorklet(context as AudioContext | OfflineAudioContext),
    preparePluginWorklets(context, [plugin.manifest.id], true),
  ]);
  if (failed.length || loadedPlugin(plugin.manifest.id) !== plugin)
    throw new Error("Das Werkzeug konnte nicht geladen werden. Bitte erneut öffnen.");
}

/** Takes the result from `start` and blends its end into what played just
 * before it, so the loop point has no step. */
function cutLoop(channel: Float32Array, start: number, frames: number, rate: number) {
  const result = channel.slice(start, start + frames);
  const fade = Math.min(Math.round(rate * .003), Math.floor(frames / 4));
  for (let i = 0; i < fade; i++) {
    const mix = .5 - .5 * Math.cos(Math.PI * (i + 1) / fade);
    const at = frames - fade + i;
    result[at] += (channel[start - fade + i] - result[at]) * mix;
  }
  return result;
}

export async function renderTool(plugin: LoadedPlugin, state: unknown, region: ToolRegion,
  { tempo, frames, lead, problem }: ToolTiming, signal: AbortSignal): Promise<Recording> {
  if (problem) throw new Error(problem);
  const rate = region.take.sampleRate;
  // The chain's own delay is only known once the instance exists; a second
  // covers it, the limiter's and some reserve.
  const context = new OfflineAudioContext(2, lead + frames + rate, rate);
  await prepareTool(context, plugin);
  signal.throwIfAborted();
  const instance = plugin.module.create(context, {
    processor: plugin.processor, wet: false, state, source: copySource(region), tempo, playing: true,
  });
  let limiter: ReturnType<typeof createPeakLimiter> | undefined;
  // OfflineAudioContext cannot be closed. Disconnect on cancellation and
  // discard the buffer even if the browser finishes rendering afterwards.
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try { instance.output.disconnect(); limiter?.dispose(); } finally { instance.dispose(); }
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    // The same limiter as for listening: nothing is cut off when the take is
    // saved with 16 bits, and the result sounds like what was heard.
    limiter = createPeakLimiter(context);
    instance.output.connect(limiter.node).connect(context.destination);
    // Source and clocks start anew where the result begins: it opens with the
    // first sample of the source on beat 1, whatever the lengths.
    instance.align(lead / rate);
    const delay = Math.min(rate, Math.round(instance.latency?.() ?? 0) + limiter.latency);
    const buffer = await context.startRendering();
    signal.throwIfAborted();
    const cut = (channel: number) => cutLoop(buffer.getChannelData(channel), lead + delay, frames, rate);
    return { sampleRate: rate, channels: [cut(0), cut(1)] };
  } finally {
    signal.removeEventListener("abort", dispose);
    dispose();
  }
}
