import { FILTER_KEYS, needsAdvancedFilter } from "./filter-config";
import { VoiceFilter } from "./filters";
import { MOD_TARGETS } from "./model";
import type { Modulation, Patch } from "./model";
import { Modulator } from "./modulation-worklet";

/* One filter for the keys of a track's grand. A filter is linear: as long as
   all keys want the same one, moved by the same sources, it does to their sum
   what a filter of its own would do to each. Dozens of keys ring at once, and
   an LFO on the cutoff would otherwise run a processor for each of them. A
   key whose sound differs (a lock, the filter envelope, velocity, key
   tracking, the drive in front of the filter) still gets its own, see noteOn. */

type Context = AudioContext | OfflineAudioContext;
const ROUTES: ReadonlySet<string> = new Set(["cutoff", "resonance", "drive", "filterAmount", "combFeedback", "combDamping", "combMix", ...FILTER_KEYS]);
const STATE = ["filterType", "multimodeType", "combPolarity", "cutoff", "resonance", "combFeedback", "combDamping", "combMix", ...FILTER_KEYS] as const;
export const movesFilter = (route: Modulation) => !!route.amount && ROUTES.has(route.target);
/** Whether a source is the same for every key, whenever it was struck. */
const trackWide = (p: Patch, source: string) => {
  const lfo = /^lfo([1-3])$/.exec(source);
  if (!lfo) return source === "modwheel" || source === "pitchbend" || source.startsWith("macro");
  const { mode, delay, fade, fadeOut, shape } = p.lfos[+lfo[1] - 1];
  return mode === "free" && !delay && !fade && !fadeOut && shape !== "random" && shape !== "smooth";
};
/** Routes that change a source: then only the kernel of each key knows it. */
const SOURCES = /^(lfo\.|macro|random|modEnv)/;
/** Filter and drive pass every key as it is. */
const OPEN = "open";
const keys = new WeakMap<Patch, string>();
/** Names what the filter of a sound does; empty when it differs from key to key. */
export function filterKey(p: Patch): string {
  let key = keys.get(p);
  if (key === undefined) keys.set(p, key = describe(p));
  return key;
}
export const opensFilter = (p: Patch) => filterKey(p) === OPEN;
function describe(p: Patch) {
  if (p.voiceMode === "para" || p.drive >= .0005) return "";
  const routes = p.mods.filter(movesFilter);
  if (!routes.length && p.filterType === "lowpass" && p.cutoff >= 19999 && p.resonance <= .75 && p.filterAmount > -.001 && !needsAdvancedFilter(p)) return OPEN;
  if (Math.abs(p.filterAmount) > .001 || p.filterKeytrack || p.combKeytrack) return "";
  if (routes.some((route) => !trackWide(p, route.source) || MOD_TARGETS[route.target].trigger ||
    route.target === "drive" || route.target === "filterAmount" || route.target === "filterKeytrack" || route.target === "combKeytrack")) return "";
  if (routes.length && p.mods.some((route) => route.amount && SOURCES.test(route.target))) return "";
  return JSON.stringify([STATE.map((key) => p[key]), routes.length ? [routes, p.modVersion, p.lfos, p.macro1, p.macro2, p.macro3, p.macro4] : 0]);
}

type Expressions = Readonly<Record<"tempo" | "wheel" | "bend", number>>;
type Moving = { modulator: Modulator; depths: GainNode[] };

export class GrandFilter {
  readonly input: GainNode;
  /** What the filter does now, see filterKey(). */
  key = OPEN;
  patch?: Patch;
  filter?: VoiceFilter;
  since = 0;
  private readonly around: GainNode;
  private through?: GainNode;
  private moving?: Moving;
  private reporting = false;
  private sink?: AudioNode;
  /** Modulation that fades out, and the timer that ends it. */
  private readonly ending = new Map<Moving, number | undefined>();
  constructor(private readonly context: Context, private readonly target: AudioNode, private readonly clock: () => Modulator | undefined, private readonly expressions: () => Expressions) {
    this.input = context.createGain();
    this.around = context.createGain();
    this.input.connect(this.around).connect(target);
  }
  get reading() { return this.moving?.modulator.reading; }
  /** Follows the sound of the track. Where its keys differ, the keys that
   * ring here keep what they have. Only for a key that rings already does a new
   * filter fade in: the next stroke would pass it with its first 12 ms. */
  set(p: Patch, at: number, ringing: boolean) {
    const key = filterKey(p);
    if (!key || key === this.key || p.mods.some(movesFilter) && !this.clock()) return;
    this.key = key;
    if (!this.filter) {
      const filter = this.filter = new VoiceFilter(this.context), through = this.through = this.context.createGain();
      filter.schedule(p, at);
      filter.frequency.setValueAtTime(p.cutoff, at);
      filter.Q.setValueAtTime(p.resonance, at);
      this.input.connect(filter.input);
      filter.connect(through).connect(this.target);
      through.gain.value = 0;
      through.gain.setValueAtTime(ringing ? 0 : 1, at);
      this.around.gain.setValueAtTime(ringing ? 1 : 0, at);
      if (ringing) {
        through.gain.linearRampToValueAtTime(1, at + .012);
        this.around.gain.linearRampToValueAtTime(0, at + .012);
      }
      filter.setReporting(this.reporting, this.sink);
      this.since = at;
    } else {
      this.filter.update(p, this.patch, at);
      if (this.patch?.cutoff !== p.cutoff) glide(this.filter.frequency, p.cutoff, at);
      if (this.patch?.resonance !== p.resonance) glide(this.filter.Q, p.resonance, at);
    }
    this.patch = p;
    this.modulate(p, at);
  }
  private modulate(p: Patch, at: number) {
    const ids = [...new Set(p.mods.filter(movesFilter).map((route) => route.target as string))], now = this.moving?.modulator;
    if (now && ids.length === now.ids.length && ids.every((id) => now.ids.includes(id))) { now.update(p, at); return; }
    const old = this.moving;
    if (old) {
      for (const { gain } of old.depths) { gain.setValueAtTime(1, at); gain.linearRampToValueAtTime(0, at + .012); }
      this.ending.set(old, this.context instanceof AudioContext
        ? window.setTimeout(() => this.end(old), Math.max(0, at - this.context.currentTime) * 1000 + 60) : undefined);
    }
    this.moving = undefined;
    if (!ids.length) return;
    const modulator = new Modulator(this.context, p, ids, at, 60, 0, false, 1, this.clock());
    for (const [name, value] of Object.entries(this.expressions())) modulator.expression(name as keyof Expressions, value, at);
    modulator.setReporting(this.reporting);
    this.moving = { modulator, depths: ids.map((id) => {
      const depth = this.context.createGain(), param = id === "cutoff" ? this.filter!.frequency : id === "resonance" ? this.filter!.Q : this.filter!.parameter(id)!;
      depth.gain.value = old ? 0 : 1;
      if (old) { depth.gain.setValueAtTime(0, at); depth.gain.linearRampToValueAtTime(1, at + .012); }
      modulator.connect(id, depth);
      depth.connect(param);
      return depth;
    }) };
  }
  private end(moving: Moving) {
    window.clearTimeout(this.ending.get(moving));
    this.ending.delete(moving);
    moving.modulator.dispose();
    for (const node of moving.depths) node.disconnect();
  }
  expression(name: keyof Expressions, value: number, at: number) { this.moving?.modulator.expression(name, value, at); }
  setReporting(enabled: boolean, sink?: AudioNode) {
    this.reporting = enabled;
    this.sink = sink ?? this.sink;
    this.filter?.setReporting(enabled, sink);
    this.moving?.modulator.setReporting(enabled);
  }
  /** No key rings any more: neither filter nor modulation runs until the next. */
  rest() {
    if (!this.filter) return;
    for (const moving of [...this.ending.keys(), ...this.moving ? [this.moving] : []]) this.end(moving);
    this.moving = undefined;
    this.filter.dispose();
    this.through?.disconnect();
    this.filter = this.through = this.patch = undefined;
    this.around.gain.cancelScheduledValues(0);
    this.around.gain.value = 1;
    this.key = OPEN;
  }
  dispose() { this.rest(); this.input.disconnect(); this.around.disconnect(); }
}
function glide(param: AudioParam, value: number, at: number) {
  param.cancelScheduledValues(at);
  param.setTargetAtTime(value, at, .025);
}
