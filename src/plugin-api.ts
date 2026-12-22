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

/** Where a plugin may be offered: a Track FX type, `send` (Send 1/2 of the
 * mix), `master` (the fixed resonator slot) or `sample` (sample editor). */
export const PLUGIN_USES = ["saturationMode", "modulationMode", "delayMode", "reverbMode", "send", "master", "sample"] as const;
export type PluginUse = (typeof PLUGIN_USES)[number];
export type PluginTrackUse = Exclude<PluginUse, "send" | "master" | "sample">;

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
  /** Extension 1.2: the keys of the basic controls PHASE's panels show, in
   * this order; the plugin's own interface (`ui`) shows all of them. Without
   * `panel` the panels show every parameter. `sync`, `time` and `division`
   * count as one control: listing one of them shows those the plugin has.
   * Every parameter stays lockable and modulatable, listed or not. */
  panel?: readonly string[];
};

/** What `create` returns. `parameters` holds a real AudioParam per parameter
 * key: PHASE schedules step locks with setValueAtTime (sample accurate) and
 * connects Track-Matrix modulation to it. */
export type PluginInstance = {
  input: AudioNode;
  output: AudioNode;
  parameters: ReadonlyMap<string, AudioParam>;
  /** Effective tempo in BPM from `at` (context time). */
  setTempo(bpm: number, at: number): void;
  /** Root note (0 = C) and scale intervals of the playing pattern, or null
   * without a scale. Optional. */
  setKey?(key: { root: number; intervals: readonly number[] } | null, at: number): void;
  /** Transport start at `at`: tempo-related clocks restart on the beat. A
   * playing sample tool also restarts its source from the first sample; the
   * render calls it on a block boundary, where the result begins. An export
   * calls it before the render with the time of its first beat (a block
   * boundary after 0), and again once the render has reached it. */
  align(at: number): void;
  /** Extension 1.4: PHASE's sequencer clock, live only, as MIDI clock:
   * 0xf8 a pulse (24 per quarter note), 0xfa Start, 0xfb Continue, 0xfc
   * Stop, each at `at` (context time, ahead of time). With Start and Continue
   * `beats` is the position in quarter notes of the next pulse; an instance
   * created while the transport runs gets a Continue before its first pulse.
   * An export calls no clock: there setTempo and align() drive the plugin's
   * own clock. Optional. */
  clock?(status: 0xf8 | 0xfa | 0xfb | 0xfc, at: number, beats?: number): void;
  /** Extension 1.3, sample tools: frames the output lags behind the source in
   * the current state. The render cuts them off, so the result starts with
   * the source. */
  latency?(): number;
  /** Stop processing and disconnect; the instance is not used again. */
  dispose(): void;
  /** Extension 1.1: apply only changes to the stored JSON state. Sample
   * tools keep it in the browser, outside the project. */
  setState?(state: unknown): void;
  /** Extension 1.1: a passing action of the plugin's interface (e.g. panic),
   * forwarded by PHASE. Sample tools accept "play", "stop" and "source"
   * (data has the same shape as PluginCreateOptions.source). */
  command?(name: string, data?: unknown): void;
  /** Extension 1.1: read-only data for the plugin's interface (meters,
   * readouts, analysers). Only a live context offers it. */
  monitor?(): PluginMonitor | undefined;
};
export type PluginMonitor = {
  subscribe(listener: (message: unknown) => void): () => void;
  /** Named analysers, e.g. input and output per channel. */
  analysers?(): Record<string, AnalyserNode> | undefined;
};

export type PluginCreateOptions = {
  /** A send instance: play only the effect (mix 100 %), never the dry input. */
  wet: boolean;
  /** The name PHASE registered `worklet` under in this context. */
  processor: string;
  /** Extension 1.1: the stored state and the tempo to start with, so an
   * export renders them from its first sample. */
  state?: unknown;
  tempo?: number;
  /** Extension 1.3: copies of the trimmed recording, without editor loops.
   * Pass source, state, tempo and playing via processorOptions before block 0. */
  source?: { channels: Float32Array[]; sampleRate: number };
  /** Start the source at the first sample. Omitted or false waits for play. */
  playing?: boolean;
};

/**
 * Extension 1.1 (PLG-02): the plugin's own interface. PHASE shows `html`, a
 * whole document, in a non-modal window (an iframe of `width` × `height`
 * pixels; a smaller screen gets a smaller window, so the document must
 * scroll). Its script waits for the host:
 * `const host = await window.phasefxHost;`. The interface never talks to the
 * audio node; it reads and writes only through the host, so project, undo
 * and the standard controls stay consistent.
 */
export type PluginUi = { html: string; width: number; height: number };

/** Where the instance a window belongs to plays (extension 1.2): a Track FX
 * slot (`insert`), Send 1/2 of the mix (`send`, played with `wet`, so a
 * `role: "mix"` control has no effect), the fixed master slot (`master`)
 * or the sample editor (`sample`, extension 1.3). */
export type PluginPlacement = "insert" | "send" | "master" | "sample";

/** What the interface of a plugin gets from PHASE (`window.phasefxHost`). */
export type PhasePluginHost = {
  readonly apiVersion: number;
  readonly manifest: PluginManifest;
  /** Extension 1.2: where the instance plays. */
  readonly placement: PluginPlacement;
  /** Extension 1.2: where it plays, for the window's status line, e.g.
   * "T3 · Delay" or "Send 1". */
  readonly location: string;
  /** Standard controls (manifest parameters) by key. In a Track FX slot
   * `get` returns what the panel shows (the selected step's lock in P-Lock
   * mode) and `set` writes like a panel knob (a lock in P-Lock mode). */
  get(key: string): number;
  set(key: string, value: number): void;
  subscribe(listener: (key: string, value: number) => void): () => void;
  /** The stored state (a copy) and how to change it. `subscribeState` hears
   * only changes from elsewhere (undo, panel, project load), not its own. */
  getState(): unknown;
  setState(state: unknown): void;
  subscribeState(listener: (state: unknown) => void): () => void;
  /** One undo step per gesture, except in the sample editor (no undo). */
  beginEdit(): void;
  endEdit(): void;
  /** Effective tempo in BPM (sample tools can follow the source length:
   * 20 to 1000 BPM). */
  tempo(): number;
  subscribeTempo(listener: (bpm: number) => void): () => void;
  /** The instance's monitor while audio runs; changes on audio start/stop. */
  monitor(): PluginMonitor | undefined;
  subscribeMonitor(listener: (monitor: PluginMonitor | undefined) => void): () => void;
  /** Forwards an action to the instance (see PluginInstance.command). */
  command(name: string, data?: unknown): void;
  /** Closes the window. */
  close(): void;
};

/** Extension 1.1: panel controls that live in the state, for plugins whose
 * values are not AudioParams (e.g. in the master slot). Pure functions. */
export type PluginStateControls = {
  parameters: readonly PluginParameter[];
  read(state: unknown): Record<string, number>;
  write(state: unknown, key: string, value: number): unknown;
};

export type PhasePluginModule = {
  manifest: PluginManifest;
  /** AudioWorkletGlobalScope source; registers `PHASEFX_PROCESSOR`. */
  worklet: string;
  create(context: BaseAudioContext, options: PluginCreateOptions): PluginInstance;
  ui?: PluginUi;
  stateControls?: PluginStateControls;
};

/** The plugin the fixed resonator slot of the master expects (PLG-08). */
export const MASTER_RESONATOR_ID = "da-resonator";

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
  if (!Array.isArray(m.parameters) || m.parameters.length > 64) return fail("Höchstens 64 Parameter erwartet.", m);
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
  const { ui, stateControls } = module as Partial<PhasePluginModule>;
  if (ui !== undefined && (typeof ui?.html !== "string" || !finite(ui.width) || !finite(ui.height) || ui.width < 100 || ui.height < 100)) return fail("ui braucht html, width und height.", m);
  if (m.uses.includes("sample") && !ui?.html.trim()) return fail("Ein Sample-Werkzeug braucht eine eigene Oberfläche (ui).", m);
  if (stateControls !== undefined && (!Array.isArray(stateControls?.parameters) || stateControls.parameters.length > 16 || typeof stateControls.read !== "function" || typeof stateControls.write !== "function"))
    return fail("stateControls braucht parameters (bis 16), read und write.", m);
  if (m.parameters.length === 0 && !stateControls && !ui) return fail("Ein Plugin ohne Parameter braucht stateControls oder ui.", m);
  if (m.panel !== undefined) {
    if (!Array.isArray(m.panel) || m.panel.length === 0) return fail("panel muss eine nicht leere Liste von Parameter-Schlüsseln sein.", m);
    const listed = new Set<string>();
    for (const key of m.panel) {
      if (typeof key !== "string" || !keys.has(key)) return fail(`panel nennt den unbekannten Parameter ${String(key)}.`, m);
      if (listed.has(key)) return fail(`panel nennt ${key} doppelt.`, m);
      listed.add(key);
    }
  }
  return { ok: true, module: module as PhasePluginModule };
}

/** The tempo-sync group: with Sync on a panel shows Division instead of
 * Time (and Rate), see FxRack. */
const SYNC_GROUP = ["sync", "time", "division"];

/**
 * The parameters PHASE's panels show (extension 1.2): those `panel` lists,
 * in its order, or all without `panel`. Listing one of `sync`, `time` and
 * `division` brings the others the plugin has, in that order, at the place
 * of the first one listed. `send`: drop the dry/wet control (`role: "mix"`),
 * which a send instance ignores.
 */
export function panelParameters(manifest: PluginManifest, send = false): PluginParameter[] {
  const byKey = new Map(manifest.parameters.map((p) => [p.key, p]));
  let keys: string[];
  if (!manifest.panel) keys = manifest.parameters.map((p) => p.key);
  else {
    keys = [];
    for (const key of manifest.panel) {
      if (keys.includes(key)) continue;
      if (SYNC_GROUP.includes(key)) keys.push(...SYNC_GROUP.filter((k) => byKey.has(k) && !keys.includes(k)));
      else keys.push(key);
    }
  }
  return keys.map((key) => byKey.get(key)).filter((p): p is PluginParameter => !!p && !(send && p.role === "mix"));
}

/** The panel's controls for the current values (`value` by key): with Sync
 * on Division instead of Time and Rate, with Sync off no Division, as for
 * PHASE's own effects. */
export function visiblePanelParameters(manifest: PluginManifest, value: (key: string) => number, send = false) {
  const synced = manifest.parameters.some((p) => p.key === "sync") && value("sync") >= 0.5;
  return panelParameters(manifest, send).filter(({ key }) => (synced ? key !== "rate" && key !== "time" : key !== "division"));
}

/** Compares semantic versions; positive when `a` is newer. With the same
 * core a pre-release is older than the release (1.2.3-beta < 1.2.3); its
 * identifiers compare one by one, numbers below names (SemVer 11). Build
 * metadata (+…) does not count. */
export function compareVersions(a: string, b: string) {
  const split = (v: string) => {
    const [core, ...pre] = v.split("+")[0].split("-");
    return { core: core.split(".").map(Number), pre: pre.length ? pre.join("-").split(".") : [] };
  };
  const x = split(a), y = split(b);
  for (let i = 0; i < 3; i++) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return (x.core[i] ?? 0) - (y.core[i] ?? 0);
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    const numeric = (id: string) => /^\d+$/.test(id);
    if (numeric(p) && numeric(q)) return Number(p) - Number(q);
    if (numeric(p) !== numeric(q)) return numeric(p) ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}
