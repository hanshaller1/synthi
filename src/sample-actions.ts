import type { ProjectSample, SampleEngine } from "./project-samples";

export type SamplesRequest = { engine?: SampleEngine; track?: number; slot?: 1 | 2; keys?: string[] };
export type SampleChanges = {
  loads: Omit<ProjectSample, "engines">[];
  engines: SampleEngine[];
  removals: { audios: Set<string>; engine: SampleEngine }[];
  play?: Omit<ProjectSample, "engines">;
};

export type SampleMenuProps = {
  ownSamples: ProjectSample[];
  onOwnSample: (sample: ProjectSample, slot?: 1 | 2) => void;
  onRemoveOwnSample: (sample: ProjectSample, engine: SampleEngine) => void;
  pendingSample: (slot?: 1 | 2) => string | undefined;
  cancelSample: (slot?: 1 | 2) => void;
};
