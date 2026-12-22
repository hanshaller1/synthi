import type { ProjectSample, ProjectWavetable, SampleEngine } from "./project-samples";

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

/** What the menu and the buttons of the Wavetable engine do with own tables. */
export type WavetableMenu = {
  own: ProjectWavetable[];
  onPick: (table: ProjectWavetable) => void;
  /** Computes one of the tables that come as a sound of a PHASE engine. */
  onRecipe: (id: string) => void;
  onRemove: (table: ProjectWavetable) => void;
  onImport: (files: File[]) => void;
  onExport: (table: ProjectWavetable) => void;
  /** Opens the generator. */
  onCreate: () => void;
  /** Menu value of a choice that is still being prepared. */
  pending: () => string | undefined;
  /** Name of the table being computed for this track. */
  computing: string | undefined;
  cancel: () => void;
};
