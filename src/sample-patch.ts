import { twinImportedIndex } from "./elektron-config";
import { TECH_IMPORTED_INDEX } from "./tech-kick";
import type { Patch, Project } from "./model";
import type { ProjectSample, SampleEngine } from "./project-samples";

export function sampleEngine(patch: Patch): SampleEngine | undefined {
  if (patch.engine === "utility" && patch.utilityMachine === 0) return "twinshot";
  if (patch.engine === "sampler" || patch.engine === "granular" || patch.engine === "techKick") return patch.engine;
}

export function samplePatch(engine: SampleEngine, sample: Omit<ProjectSample, "engines">, patch: Patch, slot?: 1 | 2): Partial<Patch> {
  const { audio, name, seconds, root, loop } = sample;
  if (engine === "twinshot") return slot === 2 ? { twinSample2: audio, twinSampleName2: name, twSample2: twinImportedIndex }
    : { twinSample1: audio, twinSampleName1: name, twSample1: twinImportedIndex };
  if (engine === "techKick") return { techSample: audio, techSampleName: name, techSampleSeconds: seconds, tkSample: TECH_IMPORTED_INDEX };
  const common = { sample: audio, sampleName: name, sampleRoot: root ?? 60 };
  if (engine === "granular") return common;
  return loop ? { ...common, samplePlayback: 3, sampleLoop: true, samplePingPong: 0,
    sampleLoopStart: loop.start, sampleLoopEnd: loop.end, sampleLoopCrossfade: loop.crossfade }
    : { ...common, sampleLoop: false, ...(patch.samplePlayback === 3 ? { samplePlayback: 0 } : {}) };
}

export function sampleTracks(project: Pick<Project, "tracks">, audios: Set<string>, engines?: readonly SampleEngine[]): number[] {
  return project.tracks.flatMap(({ patch: p }, index) => {
    const engine = sampleEngine(p);
    if (!engine || (engines && !engines.includes(engine))) return [];
    const plays = engine === "twinshot"
      ? p.twSample1 === twinImportedIndex && audios.has(p.twinSample1 ?? "") ||
        p.twSample2 === twinImportedIndex && audios.has(p.twinSample2 ?? "")
      : engine === "techKick" ? p.tkSample === TECH_IMPORTED_INDEX && audios.has(p.techSample ?? "")
      : audios.has(p.sample ?? "");
    return plays ? [index] : [];
  });
}
