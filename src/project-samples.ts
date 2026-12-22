import type { Patch, Project } from "./model";
import { isSamplePayload } from "./sample-store";

/** The engines own samples can be loaded into. */
export const SAMPLE_ENGINES = [
  { id: "sampler", label: "Sampler" },
  { id: "granular", label: "Granular" },
  { id: "twinshot", label: "Twinshot" },
  { id: "techKick", label: "Tech Kick" },
] as const;
export type SampleEngine = (typeof SAMPLE_ENGINES)[number]["id"];
/** A sample loaded into a project: it is offered in the menu of each of its
 * engines, on every track. Its audio identifies it, so the same sound loaded
 * from two places is one entry. */
export type ProjectSample = {
  /** The audio, see sample-store.ts. */
  audio: string;
  name: string;
  seconds: number;
  engines: SampleEngine[];
  sources?: string[];
  /** The note that plays the original pitch; C4 unless the sample has its own. */
  root?: number;
  /** Loop of a sample made in PHASE, in fractions of its length, and its
   * crossfade in seconds. */
  loop?: { start: number; end: number; crossfade: number };
};
/** A bound against damaged files, far above what a menu can show usefully. */
const MAX_PROJECT_SAMPLES = 5000;
export const OWN_PREFIX = "own:";

function sampleSources(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  const keys = new Set<string>();
  for (const key of value) {
    if (typeof key === "string" && key.length > 0 && key.length <= 1000) keys.add(key);
    if (keys.size === 8) break;
  }
  return keys.size ? [...keys] : undefined;
}

const within = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
export function sanitizeProjectSamples(value: unknown): ProjectSample[] {
  if (!Array.isArray(value)) return [];
  const known = new Set<string>();
  return value.slice(0, MAX_PROJECT_SAMPLES).flatMap((item: Partial<ProjectSample> | null): ProjectSample[] => {
    if (!item || typeof item !== "object" || !isSamplePayload(item.audio) || known.has(item.audio)) return [];
    const engines = SAMPLE_ENGINES.filter(({ id }) => Array.isArray(item.engines) && item.engines.includes(id)).map(({ id }) => id);
    if (!engines.length) return [];
    known.add(item.audio);
    const loop = item.loop && typeof item.loop === "object" ? item.loop : undefined;
    const start = within(loop?.start, 0, .95, 0);
    const sources = sampleSources(item.sources);
    return [{
      audio: item.audio, engines,
      name: typeof item.name === "string" && item.name ? item.name.slice(0, 100) : "Sample",
      seconds: within(item.seconds, 0, 60, 0),
      ...(sources ? { sources } : {}),
      ...(item.root === undefined ? {} : { root: Math.round(within(item.root, 0, 127, 60)) }),
      ...(loop ? { loop: { start, end: within(loop.end, start + .01, 1, 1), crossfade: within(loop.crossfade, 0, .25, 0) } } : {}),
    }];
  });
}

function sameSample(a: ProjectSample, b: ProjectSample) {
  return a.name === b.name && a.seconds === b.seconds && a.root === b.root
    && a.loop?.start === b.loop?.start && a.loop?.end === b.loop?.end && a.loop?.crossfade === b.loop?.crossfade
    && a.engines.length === b.engines.length && a.engines.every((engine, i) => engine === b.engines[i])
    && a.sources?.length === b.sources?.length && !a.sources?.some((key, i) => key !== b.sources?.[i]);
}

/** Adds samples to the menus of `engines`. One loaded again from the same
 * place with other audio (edited since) takes the old one's place there. */
export function addProjectSamples(list: ProjectSample[], additions: Omit<ProjectSample, "engines">[], engines: readonly SampleEngine[]): ProjectSample[] {
  if (!engines.length || !additions.length) return list;
  const merged = new Map(list.map(sample => [sample.audio, sample]));
  for (const sample of additions) {
    const previous = merged.get(sample.audio);
    if (!previous && merged.size >= MAX_PROJECT_SAMPLES) continue;
    const next = sanitizeProjectSamples([{
      ...sample,
      engines: SAMPLE_ENGINES.filter(({ id }) => engines.includes(id) || previous?.engines.includes(id)).map(({ id }) => id),
      sources: [...(previous?.sources ?? []), ...(sample.sources ?? [])],
    }])[0];
    if (next && (!previous || !sameSample(previous, next))) merged.set(next.audio, next);
    for (const old of next && sample.sources ? [...merged.values()] : []) {
      if (old.audio === sample.audio || !old.sources?.some((key) => sample.sources!.includes(key))) continue;
      const kept = old.engines.filter((engine) => !engines.includes(engine));
      if (kept.length) merged.set(old.audio, { ...old, engines: kept }); else merged.delete(old.audio);
    }
  }
  return merged.size === list.length && list.every(sample => {
    const next = merged.get(sample.audio);
    return next === sample || !!next && sameSample(sample, next);
  }) ? list : [...merged.values()];
}

export function removeProjectSamples(list: ProjectSample[], audios: Set<string>, engines: readonly SampleEngine[]): ProjectSample[] {
  let changed = false;
  const next = list.flatMap(sample => {
    if (!audios.has(sample.audio) || !sample.engines.some(engine => engines.includes(engine))) return [sample];
    changed = true;
    const remaining = sample.engines.filter(engine => !engines.includes(engine));
    return remaining.length ? [{ ...sample, engines: remaining }] : [];
  });
  return changed ? next : list;
}

/** An own wavetable of a project: every track's Wavetable engine offers it.
 * `recipe`: the one of WAVETABLE_RECIPES it was computed from. */
export type ProjectWavetable = { audio: string; name: string; recipe?: string };
const MAX_PROJECT_WAVETABLES = 1000;
export function sanitizeProjectWavetables(value: unknown): ProjectWavetable[] {
  if (!Array.isArray(value)) return [];
  const known = new Set<string>();
  return value.slice(0, MAX_PROJECT_WAVETABLES).flatMap((item: Partial<ProjectWavetable> | null): ProjectWavetable[] => {
    if (!item || typeof item !== "object" || !isSamplePayload(item.audio) || known.has(item.audio)) return [];
    known.add(item.audio);
    return [{ audio: item.audio, name: typeof item.name === "string" && item.name ? item.name.slice(0, 100) : "Wavetable",
      ...(typeof item.recipe === "string" && { recipe: item.recipe.slice(0, 100) }) }];
  });
}
/** Adds tables to the menu; one already there takes the new name. */
export function addProjectWavetables(list: ProjectWavetable[], additions: readonly ProjectWavetable[]): ProjectWavetable[] {
  const merged = new Map(list.map((table) => [table.audio, table]));
  for (const table of additions) merged.set(table.audio, table);
  return sanitizeProjectWavetables([...merged.values()]);
}

const PATCH_AUDIO = ["sample", "twinSample1", "twinSample2", "techSample", "wtTable"] as const;
/** Every imported sample and own wavetable a patch holds, also of engines it does not play now. */
export const patchAudio = (patch: Patch) => PATCH_AUDIO.flatMap((key) => patch[key] ?? []);
const projectPatches = (project: Project) => [
  ...project.tracks.map(({ patch }) => patch),
  ...(project.tempSaves?.flatMap((slot) => slot?.tracks.map(({ patch }) => patch) ?? []) ?? []),
];
/** Every imported sample a project needs, including those held by a temp save. */
export const projectAudio = (project: Project) =>
  [...new Set([...projectPatches(project).flatMap(patchAudio), ...project.samples.map(({ audio }) => audio), ...project.wavetables.map(({ audio }) => audio)])];
/** The patch with its payloads replaced as `map` says (see adoptAudio). */
export function replacePatchAudio(patch: Patch, map: Map<string, string>): Patch {
  const changes = PATCH_AUDIO.filter((key) => map.has(patch[key] ?? ""));
  return changes.length ? { ...patch, ...Object.fromEntries(changes.map((key) => [key, map.get(patch[key]!)])) } : patch;
}
export function replaceProjectAudio(project: Project, map: Map<string, string>): Project {
  if (!map.size) return project;
  return {
    ...project,
    tracks: project.tracks.map((track) => {
      const patch = replacePatchAudio(track.patch, map);
      return patch === track.patch ? track : { ...track, patch };
    }),
    ...(project.tempSaves && { tempSaves: project.tempSaves.map((slot) => {
      if (!slot) return slot;
      const tracks = slot.tracks.map((track) => {
        const patch = replacePatchAudio(track.patch, map);
        return patch === track.patch ? track : { ...track, patch };
      });
      return tracks.every((track, i) => track === slot.tracks[i]) ? slot : { ...slot, tracks };
    }) }),
    // Two inline copies of one sound can become the same reference.
    samples: sanitizeProjectSamples(project.samples.map((sample) => ({ ...sample, audio: map.get(sample.audio) ?? sample.audio }))),
    wavetables: sanitizeProjectWavetables(project.wavetables.map((table) => ({ ...table, audio: map.get(table.audio) ?? table.audio }))),
  };
}
/** Names of a project's samples whose audio is missing, for a message. */
export const missingNames = (project: Project, missing: Set<string>) => [...new Set([
  ...[...project.samples, ...project.wavetables].filter(({ audio }) => missing.has(audio)).map(({ name }) => name),
  ...projectPatches(project).flatMap((p) => [[p.sample, p.sampleName], [p.twinSample1, p.twinSampleName1], [p.twinSample2, p.twinSampleName2], [p.techSample, p.techSampleName], [p.wtTable, p.wtTableName]])
    .flatMap(([audio, name]) => audio && missing.has(audio) ? name || "Sample" : []),
])];
