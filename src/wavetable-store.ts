import { readAudio } from "./sample-store";
import { buildWavetable, decodeWavetable, WAVE_SIZE } from "./wavetable-file";
import type { Wavetable } from "./wavetable-file";

/** The own wavetables in their played form. They do not depend on the rate of
 * an audio context: live audio, export, generator and displays share them. */
const tables = new Map<string, Wavetable>();
const loads = new Map<string, Promise<Wavetable>>();
/** Those playing silence because their audio is gone or unreadable. */
const unreadable = new Set<string>();
/** Tables no open project uses stay for undo and auditioning, up to this. */
const SPARE_BYTES = 32 * 1024 * 1024;

/** Lets the page work between two pieces; timers of a hidden tab would wait
 * up to a second each. */
export const pauseWork = () => new Promise<void>((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
  channel.port2.postMessage(null);
});

/** The table if it is ready. A note cannot wait for it. */
export function readyWavetable(audio: string): Wavetable | undefined {
  const table = tables.get(audio);
  if (table) { tables.delete(audio); tables.set(audio, table); }
  return table;
}
export function keepWavetable(audio: string, table: Wavetable) { tables.set(audio, table); }

/** One whose audio is gone or unreadable plays silence, like such a sample:
 * it must not keep the rest of the project from playing. */
export function loadWavetable(audio: string): Promise<Wavetable> {
  const ready = readyWavetable(audio);
  if (ready) return Promise.resolve(ready);
  let load = loads.get(audio);
  if (!load) {
    load = readAudio(audio).then(({ bytes }) => decodeWavetable(bytes)).catch((error: unknown) => {
      console.warn("Wavetable nicht lesbar", error);
      unreadable.add(audio);
      return { waves: new Float32Array(WAVE_SIZE), count: 1, periods: 1 as const };
    }).then((frames) => buildWavetable(frames, pauseWork))
      .then((table) => { tables.set(audio, table); return table; })
      .finally(() => loads.delete(audio));
    loads.set(audio, load);
  }
  return load;
}

/** Audio came into the store: what was missing may be there now. */
export function retryWavetables() {
  for (const audio of unreadable) tables.delete(audio);
  unreadable.clear();
}

const SILENT: Wavetable = { count: 1, periods: 1, stages: [{ limit: 1, size: 64, data: new Float32Array(64) }], bytes: 256 };
/** Stands in for a table that is still loading, and hurries it along. */
export function silentWavetable(audio: string) {
  void loadWavetable(audio);
  return SILENT;
}

/** Drops the longest unused tables beyond the spare ones, never one of `used`. */
export function pruneWavetables(used: ReadonlySet<string>) {
  let spare = 0;
  for (const [audio, table] of [...tables].reverse()) {
    if (used.has(audio)) continue;
    spare += table.bytes;
    if (spare > SPARE_BYTES) tables.delete(audio);
  }
}
