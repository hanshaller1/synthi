import type { LoadedPlugin } from "./plugin-host";
import { preparePluginWorklets, loadedPlugin } from "./plugin-host";
import { MAX_SAMPLE_SECONDS, trimFrames } from "./sample-recorder";
import type { Recording, SampleEdit } from "./sample-recorder";

/** Only trim matters to a tool. Never expose a view of the editor's arrays:
 * processors may transfer their buffers or fade the loop seam in place. */
export function toolRegion(take: Recording, edit: SampleEdit) {
  return { take, ...trimFrames(take, edit) };
}
export type ToolRegion = ReturnType<typeof toolRegion>;

export function copySource({ take, from, to }: ToolRegion) {
  return { sampleRate: take.sampleRate, channels: take.channels.map(channel => channel.slice(from, to)) };
}

export function toolTiming(region: ToolRegion, bars: number, projectTempo: number, derive: boolean) {
  const rate = region.take.sampleRate, length = region.to - region.from;
  const tempo = derive ? 240 * bars * rate / length : projectTempo;
  const frames = derive ? length : Math.round(240 * bars * rate / tempo);
  const lead = Math.max(length, Math.round(240 * rate / tempo));
  return { tempo, frames, lead, tooLong: frames > MAX_SAMPLE_SECONDS * rate };
}

export async function prepareTool(context: BaseAudioContext, plugin: LoadedPlugin) {
  if (!context.audioWorklet) throw new Error("Sample-Werkzeuge benötigen AudioWorklet über HTTPS oder localhost.");
  const failed = await preparePluginWorklets(context, [plugin.manifest.id]);
  if (failed.length || loadedPlugin(plugin.manifest.id) !== plugin)
    throw new Error("Das Werkzeug konnte nicht geladen werden. Bitte erneut öffnen.");
}

/** Use the end of the warm-up to join the loop without shortening it.
 * A bar boundary need not coincide with a source cycle or an effect tail. */
function cutLoop(channel: Float32Array, lead: number, frames: number, rate: number) {
  const result = channel.slice(lead, lead + frames);
  const fade = Math.min(Math.round(rate * .003), Math.floor(frames / 4));
  for (let i = 0; i < fade; i++) {
    const mix = .5 - .5 * Math.cos(Math.PI * (i + 1) / fade);
    const at = frames - fade + i;
    result[at] += (channel[lead - fade + i] - result[at]) * mix;
  }
  return result;
}

export async function renderTool(plugin: LoadedPlugin, state: unknown, region: ToolRegion,
  timing: ReturnType<typeof toolTiming>, signal: AbortSignal): Promise<Recording> {
  const { tempo, frames, lead, tooLong } = timing;
  if (tooLong) throw new Error(`Das Ergebnis darf höchstens ${MAX_SAMPLE_SECONDS} s lang sein.`);
  const rate = region.take.sampleRate;
  const context = new OfflineAudioContext(2, lead + frames, rate);
  await prepareTool(context, plugin);
  signal.throwIfAborted();
  const instance = plugin.module.create(context, {
    processor: plugin.processor, wet: false, state, source: copySource(region), tempo, playing: true,
  });
  // OfflineAudioContext cannot be closed. Disconnect on cancellation and
  // discard the buffer even if the browser finishes rendering afterwards.
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try { instance.output.disconnect(); } finally { instance.dispose(); }
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    instance.output.connect(context.destination);
    const buffer = await context.startRendering();
    signal.throwIfAborted();
    const cut = (channel: number) => cutLoop(buffer.getChannelData(channel), lead, frames, rate);
    return { sampleRate: rate, channels: [cut(0), cut(1)] };
  } finally {
    signal.removeEventListener("abort", dispose);
    dispose();
  }
}
