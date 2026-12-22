import { MI_RESOURCES } from "./mi-resources";
import { createMiCore } from "./mi-core";
import { createMiPlaits } from "./mi-plaits";
import { createMiBraids } from "./mi-braids";
import { createMiRings } from "./mi-rings";
import { createMiHost } from "./mi-host";
import type { MiHost } from "./mi-host";
import { MI_FAMILIES, isMiEngine } from "./mi-config";
import { moduleTable } from "./mi-table";
import type { Patch } from "./model";
import type { Wavetable } from "./wavetable-file";

/* The machine displays of Plaits, Braids and Rings show what the voice DSP
   actually renders for the current settings: two periods of C4 for the
   oscillators, the amplitude over 1.2 s for resonators, words and noise. */

let host: MiHost | undefined;
const getHost = () => {
  if (!host) {
    const core = createMiCore(MI_RESOURCES);
    host = createMiHost(core, createMiPlaits(core), createMiBraids(core), createMiRings(core));
  }
  return host;
};

export type MiPreview = { kind: "wave" | "envelope"; points: Float32Array };
const RATE = 48000, PIXELS = 240, C4 = 261.6256;
const cache = new Map<string, MiPreview>();
/** Tells own tables apart in the cache. */
const tableIds = new WeakMap<Wavetable, number>();
let lastTable = 0;

export function miPreviewKind(p: Patch): MiPreview["kind"] {
  if (p.engine === "braids") return "wave";
  if (p.engine === "rings") return "envelope";
  const machine = Math.round(p.plMachine);
  return machine === 0 || machine === 3 || machine === 5 || machine === 6 || machine === 1 && p.plHarmonics * 6 <= 2 ? "wave" : "envelope";
}

/** `table`: the own table the machine plays. */
export function renderMiPreview(p: Patch, table?: Wavetable): MiPreview | undefined {
  if (!isMiEngine(p.engine)) return undefined;
  const family = MI_FAMILIES[p.engine];
  const machine = Math.min(family.machines.length - 1, Math.max(0, Math.round(p[family.select]) || 0));
  const keys = [...new Set([...family.machines[machine].pages.flat(), ...family.machines[machine].advanced])];
  const kind = miPreviewKind(p);
  if (table && !tableIds.has(table)) tableIds.set(table, ++lastTable);
  const key = `${p.engine}|${machine}|${kind}|${table ? tableIds.get(table) : 0}|${keys.map((k) => p[k].toFixed(4)).join("|")}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const values: Record<string, number> = Object.fromEntries(keys.map((k) => [k, p[k]]));
  const voice = new (getHost().MiVoice)(p.engine, machine, values, { seed: 1, velocity: .8, slot: 0,
    table: table && (p.engine === "plaits" || p.engine === "braids") ? moduleTable(table, p.engine) : undefined }, RATE);
  voice.update(C4, true);
  const points = new Float32Array(PIXELS);
  if (kind === "wave") {
    // Settle (blown instruments build up), then two periods of C4.
    const settle = Math.round(RATE * (p.engine === "braids" ? .25 : .08));
    for (let i = 0; i < settle; i++) voice.next();
    const length = Math.round(2 * RATE / C4);
    const samples = Float32Array.from({ length }, () => voice.next());
    const peak = Math.max(1e-6, ...samples.map(Math.abs));
    for (let x = 0; x < PIXELS; x++) points[x] = samples[Math.min(length - 1, Math.round(x / (PIXELS - 1) * (length - 1)))] / peak;
  } else {
    const length = Math.round(RATE * 1.2), bin = Math.ceil(length / PIXELS);
    let peak = 1e-6;
    for (let x = 0; x < PIXELS; x++) {
      let level = 0;
      for (let i = 0; i < bin; i++) level = Math.max(level, Math.abs(voice.next()));
      points[x] = level;
      peak = Math.max(peak, level);
    }
    for (let x = 0; x < PIXELS; x++) points[x] /= peak;
  }
  const preview = { kind, points };
  if (cache.size > 48) cache.delete(cache.keys().next().value!);
  cache.set(key, preview);
  return preview;
}
