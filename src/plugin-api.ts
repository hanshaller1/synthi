/**
 * PHASE effect plugin API, version 1. The contract between PHASE and an effect
 * plugin artifact `<id>.phasefx.js`; PLUGINS.md describes it for authors.
 *
 * A plugin is one self-contained ES module (no imports) whose default export
 * is a {@link PhasePluginModule}. PHASE loads it from the user's plugin folder
 * and registers `worklet` per audio context (also OfflineAudioContext) under a
 * name of its own, which it prepends as `const PHASEFX_PROCESSOR = "...";`.
 *
 * Changes that break existing plugins raise PHASE_PLUGIN_API_VERSION; PHASE
 * then lists older plugins as incompatible instead of loading them.
 */
export const PHASE_PLUGIN_API_VERSION = 1;

/** Where a plugin may be offered. v1 hosts use the Track FX types; `send`
 * (Send 1/2) and `master` are reserved for later host versions. */
export const PLUGIN_USES = ["saturationMode", "modulationMode", "delayMode", "reverbMode", "send", "master"] as const;
export type PluginUse = (typeof PLUGIN_USES)[number];
export type PluginTrackUse = Exclude<PluginUse, "send" | "master">;

/** One control, in the schema of PHASE's own effect controls (FxControl).
 * `sync`, `time`, `rate`, `division` follow PHASE's convention: with Sync on
 * the panel shows Division instead of Time/Rate. */
export type PluginParameter = {
  /** `^[A-Za-z][A-Za-z0-9_]{0,40}$`; PHASE names it `plugin.<id>.<key>`. */
  key: string;
  label: string;
  min: number;
  max: number;
  default: number;
  unit?: "hz" | "time" | "percent" | "cents" | "bits" | "db";
  /** Knob and modulation work logarithmically (min > 0). */
  log?: boolean;
  step?: number;
  /** A choice: the AudioParam carries one of these values. */
  options?: readonly { value: number; label: string }[];
  /** Switches rather than glides: locks and modulation jump. */
  event?: boolean;
  /** An Off/On choice shown as a button. */
  button?: boolean;
  /** `mix`: the dry/wet control, which a send instance (`wet`) ignores. */
  role?: "mix";
};

export type PluginManifest = {
  /** `^[a-z][a-z0-9-]{1,40}$`, stable across versions. */
  id: string;
  name: string;
  /** Semantic version, e.g. "1.2.0". Saved with projects and patches. */
  version: string;
  apiVersion: number;
  description?: string;
  channels: { inputs: 1 | 2; outputs: 2 };
  /** Processing latency in samples (informational in v1, not compensated). */
  latency: number;
  /** Seconds the output may keep sounding after the input stops. */
  tail: number;
  /** Suggested uses; the user decides in the studio settings. */
  uses: readonly PluginUse[];
  parameters: readonly PluginParameter[];
};

/** What `create` returns. `parameters` holds a real AudioParam per parameter
 * key: PHASE schedules step locks with setValueAtTime (sample accurate) and
 * connects Track-Matrix modulation to it. */
export type PluginInstance = {
  input: AudioNode;
  output: AudioNode;
  parameters: ReadonlyMap<string, AudioParam>;
  /** Project tempo in BPM from `at` (context time). */
  setTempo(bpm: number, at: number): void;
  /** Root note (0 = C) and scale intervals of the playing pattern, or null
   * without a scale. Optional. */
  setKey?(key: { root: number; intervals: readonly number[] } | null, at: number): void;
  /** Transport start at `at`: tempo-related clocks restart on the beat. */
  align(at: number): void;
  /** Stop processing and disconnect; the instance is not used again. */
  dispose(): void;
};

export type PluginCreateOptions = {
  /** A send instance: play only the effect (mix 100 %), never the dry input. */
  wet: boolean;
  /** The name PHASE registered `worklet` under in this context. */
  processor: string;
};

/**
 * PLG-02, reserved: an own interface as a Web Component (Shadow DOM). It never
 * talks to the audio node; it reads and writes through this host object, so
 * patches, step locks and undo stay consistent. v1 hosts ignore `ui`.
 */
export type PhasePluginHost = {
  get(key: string): number;
  set(key: string, value: number): void;
  subscribe(listener: (key: string, value: number) => void): () => void;
  tempo(): number;
  levels(): { input: [number, number]; output: [number, number] };
  openParameterMenu(key: string, anchor: Element): void;
};
export type PluginUi = { tag: string; define(host: PhasePluginHost): void };

export type PhasePluginModule = {
  manifest: PluginManifest;
  /** AudioWorkletGlobalScope source; registers `PHASEFX_PROCESSOR`. */
  worklet: string;
  create(context: BaseAudioContext, options: PluginCreateOptions): PluginInstance;
  ui?: PluginUi;
};

export const PLUGIN_ID = /^[a-z][a-z0-9-]{1,40}$/;
export const PLUGIN_PARAMETER_KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;

export type PluginValidation =
  | { ok: true; module: PhasePluginModule }
  | { ok: false; incompatible: boolean; error: string; manifest?: Partial<PluginManifest> };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Checks a loaded module against API v1; the texts are shown to the user. */
export function validatePluginModule(value: unknown): PluginValidation {
  const fail = (error: string, manifest?: Partial<PluginManifest>, incompatible = false): PluginValidation => ({ ok: false, incompatible, error, manifest });
  const module = (value as { default?: unknown } | undefined)?.default;
  if (!module || typeof module !== "object") return fail("Kein Default-Export mit manifest, worklet und create.");
  const { manifest, worklet, create } = module as Partial<PhasePluginModule>;
  if (!manifest || typeof manifest !== "object") return fail("Manifest fehlt.");
  const m = manifest as Partial<PluginManifest>;
  if (m.apiVersion !== PHASE_PLUGIN_API_VERSION)
    return fail(`Inkompatible API-Version ${String(m.apiVersion)} (PHASE unterstützt ${PHASE_PLUGIN_API_VERSION}).`, m, true);
  if (typeof m.id !== "string" || !PLUGIN_ID.test(m.id)) return fail("Ungültige Plugin-ID.", m);
  if (typeof m.name !== "string" || !m.name.trim()) return fail("Name fehlt.", m);
  if (typeof m.version !== "string" || !/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(m.version)) return fail("Version muss die Form 1.2.3 haben.", m);
  if (m.channels?.outputs !== 2 || ![1, 2].includes(m.channels?.inputs as number)) return fail("Kanäle: 1 oder 2 Eingänge, 2 Ausgänge.", m);
  if (!finite(m.latency) || m.latency < 0) return fail("Latenz fehlt.", m);
  if (!finite(m.tail) || m.tail < 0 || m.tail > 120) return fail("Ausklingzeit (tail) muss zwischen 0 und 120 s liegen.", m);
  if (!Array.isArray(m.uses) || m.uses.some((use) => !(PLUGIN_USES as readonly string[]).includes(use))) return fail("Unbekannte Verwendung in uses.", m);
  if (!Array.isArray(m.parameters) || m.parameters.length === 0 || m.parameters.length > 64) return fail("1 bis 64 Parameter erwartet.", m);
  const keys = new Set<string>();
  for (const p of m.parameters) {
    if (!p || typeof p.key !== "string" || !PLUGIN_PARAMETER_KEY.test(p.key) || keys.has(p.key) || p.key.startsWith("__")) return fail(`Ungültiger oder doppelter Parameter ${String(p?.key)}.`, m);
    keys.add(p.key);
    if (typeof p.label !== "string" || !finite(p.min) || !finite(p.max) || !finite(p.default) || p.min >= p.max || p.default < p.min || p.default > p.max)
      return fail(`Parameter ${p.key}: Bereich oder Default ungültig.`, m);
    if (p.log && p.min <= 0) return fail(`Parameter ${p.key}: log braucht min > 0.`, m);
    if (p.options && (!Array.isArray(p.options) || p.options.length === 0 || p.options.some((o: { value: unknown; label: unknown }) => !finite(o.value) || typeof o.label !== "string")))
      return fail(`Parameter ${p.key}: options ungültig.`, m);
  }
  if (typeof worklet !== "string" || !worklet.includes("PHASEFX_PROCESSOR")) return fail("Worklet-Code fehlt oder registriert PHASEFX_PROCESSOR nicht.", m);
  if (typeof create !== "function") return fail("create() fehlt.", m);
  return { ok: true, module: module as PhasePluginModule };
}

/** Compares semantic versions; positive when `a` is newer. */
export function compareVersions(a: string, b: string) {
  const parts = (v: string) => v.split(/[-+]/)[0].split(".").map(Number);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
