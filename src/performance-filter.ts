/** Filter pad of the Performance view: `x` −1 closes a low-pass, +1 a
 * high-pass, 0 leaves the mix alone; `y` 0–1 is the resonance. */
export type FilterPoint = { x: number; y: number };
const LOW = [20000, 90] as const, HIGH = [20, 5000] as const;
const MAX_RESONANCE = 16; // dB, as the native filters count it
/** Around the middle the pad does nothing. */
export const FILTER_DEAD = .04;
const FADE = .012;

export function filterFrequencies({ x }: FilterPoint) {
  const depth = Math.max(0, (Math.abs(x) - FILTER_DEAD) / (1 - FILTER_DEAD));
  return {
    low: x < 0 ? LOW[0] * (LOW[1] / LOW[0]) ** depth : LOW[0],
    high: x > 0 ? HIGH[0] * (HIGH[1] / HIGH[0]) ** depth : HIGH[0],
  };
}

/** Sits between two nodes that are wired directly as long as the filter is
 * neutral: the mix then passes no node of it. */
export class PerformanceFilter {
  private nodes?: { dry: GainNode; wet: GainNode; low: BiquadFilterNode; high: BiquadFilterNode };
  private timer: number | undefined;
  constructor(private context: BaseAudioContext, private from: AudioNode, private to: AudioNode) {}
  set(point: FilterPoint | null) {
    const active = !!point && Math.abs(point.x) > FILTER_DEAD;
    if (!active && !this.nodes) return;
    const nodes = this.nodes ?? this.build(), t = this.context.currentTime;
    const { low, high } = filterFrequencies(active ? point : { x: 0, y: 0 }), resonance = active ? point.y * MAX_RESONANCE : 0;
    nodes.low.frequency.setTargetAtTime(low, t, .02);
    nodes.high.frequency.setTargetAtTime(high, t, .02);
    nodes.low.Q.setTargetAtTime(active && point.x < 0 ? resonance : 0, t, .02);
    nodes.high.Q.setTargetAtTime(active && point.x > 0 ? resonance : 0, t, .02);
    if (active) {
      window.clearTimeout(this.timer);
      this.timer = undefined;
      nodes.dry.gain.cancelScheduledValues(t);
      nodes.wet.gain.cancelScheduledValues(t);
      nodes.dry.gain.setTargetAtTime(0, t, FADE);
      nodes.wet.gain.setTargetAtTime(1, t, FADE);
    } else if (this.timer === undefined) {
      // Open first, then fade: both paths carry nearly the same sound by then.
      nodes.wet.gain.setTargetAtTime(0, t + .12, FADE);
      nodes.dry.gain.setTargetAtTime(1, t + .12, FADE);
      this.timer = window.setTimeout(() => this.remove(), 400);
    }
  }
  private build() {
    const c = this.context, dry = c.createGain(), wet = c.createGain(), low = c.createBiquadFilter(), high = c.createBiquadFilter();
    low.type = "lowpass"; low.frequency.value = LOW[0]; low.Q.value = 0;
    high.type = "highpass"; high.frequency.value = HIGH[0]; high.Q.value = 0;
    wet.gain.value = 0;
    this.from.connect(dry).connect(this.to);
    this.from.connect(high).connect(low).connect(wet).connect(this.to);
    this.from.disconnect(this.to);
    return (this.nodes = { dry, wet, low, high });
  }
  private remove() {
    this.timer = undefined;
    const nodes = this.nodes;
    if (!nodes) return;
    // Suspended meanwhile: the fade has not been heard yet.
    if (nodes.dry.gain.value < .999) { this.timer = window.setTimeout(() => this.remove(), 400); return; }
    this.from.connect(this.to);
    this.drop();
  }
  private drop() {
    const nodes = this.nodes;
    this.nodes = undefined;
    if (!nodes) return;
    this.from.disconnect(nodes.dry);
    this.from.disconnect(nodes.high);
    for (const node of Object.values(nodes)) node.disconnect();
  }
  dispose() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.drop();
  }
}
