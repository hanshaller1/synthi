// Browser side of `npm run benchmark:render`. Bundled by the script with esbuild
// and executed in Chromium, so real Web Audio nodes and AudioWorklets are timed.
import { SynthEngine, renderProject } from "../src/audio";
import { makePatch, makeProject } from "../src/model";
import type { Patch, Project } from "../src/model";

type Scenario = {
  id: string;
  label: string;
  /** Prepares the project before the engine is created. */
  project?: (project: Project) => void;
  /** Held notes as [track, midi note]. */
  notes: [number, number][];
};
type Result = {
  id: string;
  label: string;
  audioSeconds: number;
  renderMs: number;
  scheduleMs: number;
  realtime: number;
  peak: number;
  rms: number;
  nonfinite: number;
  /** Legacy FX graphs built for the render: per-track inserts and shared sends. */
  inserts?: number;
  sends?: number;
};

const SECONDS = 5;
const RATE = 44100;
const CHORD = [48, 52, 55, 59, 62, 65, 69, 72];

const voiceMode = (track: number, mode: Patch["voiceMode"]) => (project: Project) => {
  project.tracks[track].patch.voiceMode = mode;
};
const withEffects = (project: Project) => {
  for (const track of project.tracks) {
    const p = track.patch;
    p.fxEnabled = { ...p.fxEnabled, reverbMode: true, delayMode: true };
    p.reverb = Math.max(p.reverb, .3);
    p.delay = Math.max(p.delay, .25);
  }
};

/** A current-format patch: modulation matrix v2 (worklet) and worklet FX. */
const modernPatch = (project: Project, track: number) => {
  project.tracks[track].patch = { ...makePatch(), voiceMode: "poly" };
};
const withAdvancedEffects = (project: Project) => {
  withEffects(project);
  for (const track of project.tracks) track.patch.fxVersion = 2;
};

const SCENARIOS: Scenario[] = [
  { id: "idle", label: "Demo, Leerlauf", notes: [] },
  { id: "poly8", label: "Track 1 Poly, 8 gehaltene Stimmen", project: voiceMode(0, "poly"), notes: CHORD.map((n) => [0, n]) },
  { id: "para8", label: "Track 1 Para, 8 gehaltene Stimmen", project: voiceMode(0, "para"), notes: CHORD.map((n) => [0, n]) },
  { id: "spread8", label: "Tracks 1–8, je 1 gehaltene Stimme", project: (p) => { for (let t = 0; t < 8; t++) p.tracks[t].patch.voiceMode = "poly"; }, notes: CHORD.map((n, t) => [t, n]) },
  { id: "fx12", label: "Alle Tracks Hall+Delay an, 8 Stimmen Poly", project: (p) => { withEffects(p); p.tracks[0].patch.voiceMode = "poly"; }, notes: CHORD.map((n) => [0, n]) },
  { id: "poly8v2", label: "Track 1 Matrix v2 (LFO-Worklet), 8 Stimmen", project: (p) => modernPatch(p, 0), notes: CHORD.map((n) => [0, n]) },
  { id: "fx12v2", label: "Alle Tracks Worklet-FX Hall+Delay, 8 Stimmen", project: (p) => { withAdvancedEffects(p); p.tracks[0].patch.voiceMode = "poly"; }, notes: CHORD.map((n) => [0, n]) },
  { id: "rev6v2", label: "6 Tracks spielen, je Worklet-Hall", project: (p) => { for (let t = 0; t < 6; t++) { const q = p.tracks[t].patch; q.fxVersion = 2; q.voiceMode = "poly"; q.fxEnabled = { ...q.fxEnabled, reverbMode: true }; q.reverb = .3; } }, notes: CHORD.slice(0, 6).map((n, t) => [t, n]) },
];

function stats(buffer: AudioBuffer) {
  let peak = 0, sum = 0, nonfinite = 0, count = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) { nonfinite++; continue; }
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
      count++;
    }
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, count)), nonfinite };
}

async function runScenario(scenario: Scenario): Promise<Result> {
  const project = makeProject("demo");
  scenario.project?.(project);
  const context = new OfflineAudioContext(2, SECONDS * RATE, RATE);
  const engine = new SynthEngine(context);
  try {
    engine.update(project);
    await engine.prepare(project);
    engine.resetLfoClocks(0);
    const scheduleStart = performance.now();
    scenario.notes.forEach(([track, note], i) => {
      const patch = project.tracks[track].patch, at = .01 + i * .01;
      engine.scheduleTrack(track, patch, at);
      engine.noteOn(track, note, .8, patch, at);
    });
    engine.finishScheduling();
    const scheduleMs = performance.now() - scheduleStart;
    const { insertStages: inserts, sharedInstances: sends } = engine.effectStats;
    const renderStart = performance.now();
    const buffer = await context.startRendering();
    const renderMs = performance.now() - renderStart;
    return { id: scenario.id, label: scenario.label, audioSeconds: SECONDS, renderMs, scheduleMs, realtime: SECONDS * 1000 / renderMs, inserts, sends, ...stats(buffer) };
  } finally {
    engine.dispose();
  }
}

async function runExport(): Promise<Result> {
  const project = makeProject("demo");
  const start = performance.now();
  const { buffer } = await renderProject(project, 4);
  const renderMs = performance.now() - start;
  return { id: "export", label: "WAV-Export Demo, 4 Takte", audioSeconds: buffer.duration, renderMs, scheduleMs: 0, realtime: buffer.duration * 1000 / renderMs, ...stats(buffer) };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function run(repeats: number, only?: string[]) {
  const jobs: [string, () => Promise<Result>][] = [
    ...SCENARIOS.map((s): [string, () => Promise<Result>] => [s.id, () => runScenario(s)]),
    ["export", runExport],
  ];
  const results: Result[] = [];
  // One untimed warm-up render compiles the worklets and JIT paths.
  await runScenario(SCENARIOS[1]);
  for (const [id, job] of jobs) {
    if (only?.length && !only.includes(id)) continue;
    const passes: Result[] = [];
    for (let i = 0; i < repeats; i++) passes.push(await job());
    const renderMs = median(passes.map((r) => r.renderMs));
    const chosen = passes.find((r) => r.renderMs === renderMs)!;
    results.push({ ...chosen, scheduleMs: median(passes.map((r) => r.scheduleMs)) });
  }
  return results;
}

declare global {
  interface Window { phaseBenchmark: (repeats: number, only?: string[]) => Promise<Result[]> }
}
window.phaseBenchmark = run;
