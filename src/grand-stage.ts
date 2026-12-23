import type { GrandBank, GrandSpace } from "./grand-bank";
import { GrandFilter } from "./grand-filter";
import { clamp } from "./model";
import type { Patch } from "./model";
import type { KeysParam } from "./keys";

/* What the keys of a recorded piano share, once per track: the strings that
   ring along while the pedal lifts all dampers, the lid, the distance of the
   microphones with the room, the width, a saturated amplifier and the level.
   The controls act on parameters in proportion (gains, decibels), so routes
   can modulate them while notes ring. */

type Context = AudioContext | OfflineAudioContext;

/** Closed lid: less treble, and the case sounds. dB. */
const LID = { air: 11, body: 3.5, level: 3 };
/** Side of the picture at full width; two thirds are the recording as it is. */
const WIDTH = .75;
/** Full distance: treble the air takes, direct sound lost, room gained. */
const FAR = { air: 5, direct: .6, room: .36 };
const DRIVE = { into: 30, out: 24 };
/** Level of the open strings at full resonance. */
const STRINGS = .05;
const CURVES = 1025;
const curve = (shape: (x: number) => number) => Float32Array.from({ length: CURVES }, (_, i) => shape((i / (CURVES - 1)) * 8 - 4) );
let curves: Float32Array[] | undefined;
/** Soft, Hard, Fold, over an input of ±4 (the driver divides by it). */
const driveCurve = (type: number) => (curves ??= [
  curve((x) => Math.tanh(x)), curve((x) => clamp(x, -1, 1)), curve((x) => Math.sin(1.4 * x) * .9),
])[clamp(Math.round(type), 0, 2)];

/** `glide`: time constant of a step's change, s. */
type Control = { param: AudioParam; value: (p: Patch) => number; glide?: number };
/** The dampers stop the open strings within about a quarter of a second. */
const DAMPING = .05;
/** Seconds the room and the open strings ring on. */
export const grandTail = (p: Patch) => {
  const moved = (id: string) => p.mods.some((route) => route.target === id && route.amount);
  return p.kyPedal > .01 || moved("kyPedal") ? 2.2 + (p.kyDistance > .001 || moved("kyDistance") ? 1.2 : 0) : p.kyDistance > .001 || moved("kyDistance") ? 1.2 : 0;
};

export class GrandStage {
  readonly input: GainNode;
  /** For the keys that need no filter of their own. */
  readonly filter: GrandFilter;
  /** Modulation of the shared controls: parameter and what 1 of the control moves it by. */
  readonly routes: Partial<Record<KeysParam, { param: AudioParam; weight: number }[]>>;
  private readonly output: BiquadFilterNode;
  private readonly controls: Control[];
  private readonly last = new Map<AudioParam, number>();
  private readonly nodes: AudioNode[] = [];
  private readonly body: BiquadFilterNode;
  private readonly far: BiquadFilterNode;
  private readonly post: GainNode;
  private readonly room: GainNode;
  /** What the open strings hear, and what is heard of them. */
  private readonly strings: GainNode;
  private readonly ringing: GainNode;
  private readonly driven: GainNode;
  private readonly into: BiquadFilterNode;
  private readonly shaper: WaveShaperNode;
  private readonly noise: GainNode;
  /** Per send the way into the convolution of each instrument played here. */
  private readonly spaces = new Map<GainNode, Map<GrandBank["spaces"], GainNode>>();
  private drives = false;
  private target?: AudioNode;
  private pedal?: number;
  /** A sustain pedal on a MIDI keyboard: it holds the keys itself, and the
   * strings ring along as with the Pedal control. */
  private foot = 0;
  private patch: Patch;
  constructor(private readonly context: Context, private bank: Pick<GrandBank, "spaces" | "pedal">, patch: Patch, at: number, ...sources: [clock: ConstructorParameters<typeof GrandFilter>[2], expressions: ConstructorParameters<typeof GrandFilter>[3]]) {
    const c = context, gain = (value = 0) => { const node = c.createGain(); node.gain.value = value; this.nodes.push(node); return node; };
    const filter = (type: BiquadFilterType, hz: number) => {
      const node = c.createBiquadFilter();
      node.type = type; node.frequency.value = hz;
      this.nodes.push(node);
      return node;
    };
    // A low shelf at the end of the spectrum moves all of it: a gain in decibels.
    const decibels = () => filter("lowshelf", c.sampleRate / 2);
    this.patch = patch;
    this.input = gain(1);
    this.filter = new GrandFilter(c, this.input, ...sources);
    const air = filter("highshelf", 2600), body = this.body = filter("peaking", 280);
    body.Q.value = .7;
    const split = c.createChannelSplitter(2), merge = c.createChannelMerger(2), side = [gain(), gain(), gain(), gain()];
    this.nodes.push(split, merge);
    this.input.connect(air).connect(body).connect(split);
    // Left from left, right from left, left from right, right from right.
    side.forEach((node, i) => { split.connect(node, i >> 1); node.connect(merge, 0, i & 1); });
    const direct = gain(1);
    this.post = gain(1);
    merge.connect(direct).connect(this.post);
    this.room = gain(); this.strings = gain(); this.ringing = gain();
    // The low end of a small room booms: the far microphones are cut there.
    const far = this.far = filter("lowshelf", 320);
    far.gain.value = -9;
    body.connect(far);
    const clean = gain(1);
    this.driven = gain();
    this.into = decibels();
    this.shaper = c.createWaveShaper();
    this.shaper.oversample = "2x";
    this.shaper.curve = driveCurve(patch.kyDriveType) as Float32Array<ArrayBuffer>;
    const range = gain(.25), out = decibels();
    this.output = decibels();
    this.nodes.push(this.shaper);
    this.post.connect(clean).connect(this.output);
    this.into.connect(range).connect(this.shaper).connect(out).connect(this.driven).connect(this.output);
    this.noise = gain(1);
    this.noise.connect(this.output);
    const level = this.output.gain, drive = (p: Patch) => this.driving(p);
    this.controls = [
      { param: air.gain, value: (p) => -LID.air * (1 - p.kyLid) - FAR.air * p.kyDistance },
      { param: body.gain, value: (p) => LID.body * (1 - p.kyLid) },
      ...side.map(({ gain: param }, i) => ({ param, value: (p: Patch) => i === 0 || i === 3 ? .5 + WIDTH * p.kyWidth : .5 - WIDTH * p.kyWidth })),
      { param: direct.gain, value: (p) => 1 - FAR.direct * p.kyDistance },
      { param: this.room.gain, value: (p) => FAR.room * p.kyDistance },
      { param: this.strings.gain, value: (p) => Math.max(p.kyPedal, this.foot) > .01 ? 1 : 0, glide: DAMPING },
      { param: this.ringing.gain, value: (p) => STRINGS * p.kyResonance ** 1.5 * Math.max(p.kyPedal, this.foot) ** 2, glide: DAMPING },
      { param: this.into.gain, value: (p) => DRIVE.into * p.kyDrive },
      { param: out.gain, value: (p) => -DRIVE.out * p.kyDrive },
      { param: clean.gain, value: (p) => 1 - drive(p) },
      { param: this.driven.gain, value: drive },
      { param: level, value: (p) => p.kyLevel - LID.level * (1 - p.kyLid) },
    ];
    this.routes = {
      kyLid: [{ param: air.gain, weight: LID.air }, { param: body.gain, weight: -LID.body }, { param: level, weight: LID.level }],
      kyDistance: [{ param: air.gain, weight: -FAR.air }, { param: direct.gain, weight: -FAR.direct }, { param: this.room.gain, weight: FAR.room }],
      kyWidth: side.map(({ gain: param }, i) => ({ param, weight: i === 0 || i === 3 ? WIDTH : -WIDTH })),
      kyDrive: [{ param: this.into.gain, weight: DRIVE.into }, { param: out.gain, weight: -DRIVE.out }],
      kyLevel: [{ param: level, weight: 1 }],
    };
    this.update(patch, at, "start");
  }
  /** How much of the sound takes the way through the drive. A routed drive
   * always does: its curve is straight as long as it is not pushed. */
  private driving(p: Patch) {
    return p.mods.some((route) => route.target === "kyDrive" && route.amount) ? 1 : clamp(p.kyDrive * 12, 0, 1);
  }
  connect(target: AudioNode) {
    if (target === this.target) return;
    if (this.target) this.output.disconnect();
    this.target = target;
    this.output.connect(target);
  }
  /** A convolution runs only from its first use on; it rests in silence. */
  private space(at: number, send: GainNode, space: GrandSpace | undefined, from: AudioNode, to: AudioNode, back?: GainNode) {
    const ways = this.spaces.get(send) ?? new Map<GrandBank["spaces"], GainNode>();
    if (!space || ways.has(this.bank.spaces)) return;
    const way = this.context.createGain(), convolver = this.context.createConvolver(), level = this.context.createGain();
    // That of a second instrument opens with its first note.
    if (ways.size) { way.gain.value = 0; way.gain.setValueAtTime(1, at); }
    convolver.normalize = false;
    convolver.buffer = space.buffer;
    level.gain.value = space.gain;
    from.connect(send).connect(way).connect(convolver).connect(level);
    if (back) level.connect(back).connect(to); else level.connect(to);
    this.spaces.set(send, ways.set(this.bank.spaces, way));
    this.nodes.push(way, convolver, level);
  }
  /** The track plays another recorded piano from `at` on: its room, strings
   * and pedal. What rang in those of the one before rings out. */
  use(bank: Pick<GrandBank, "spaces" | "pedal">, at: number) {
    if (bank.spaces === this.bank.spaces) return;
    this.bank = bank;
    for (const ways of this.spaces.values()) for (const [spaces, way] of ways) {
      way.gain.cancelScheduledValues(at);
      way.gain.setTargetAtTime(spaces === bank.spaces ? 1 : 0, at, .005);
      way.gain.setValueAtTime(spaces === bank.spaces ? 1 : 0, at + .06);
    }
    this.open(this.patch, at);
  }
  private open(p: Patch, at: number) {
    const routed = (id: KeysParam) => p.mods.some((route) => route.target === id && route.amount), spaces = this.bank.spaces.get(this.context.sampleRate);
    if (p.kyDistance > .001 || routed("kyDistance")) this.space(at, this.room, spaces?.room, this.far, this.post);
    if (p.kyResonance > .01 && Math.max(p.kyPedal, this.foot) > .01) this.space(at, this.strings, spaces?.strings, this.input, this.body, this.ringing);
  }
  /** Takes the controls of `p` from `at` on: a live edit replaces what steps
   * have planned, a step (lock, slide) follows quickly. With `before`, the
   * sound before the edit, only what the edit changed is written: the locks
   * of a playing pattern stay. */
  update(p: Patch, at: number, how: "start" | "edit" | "step", before?: Patch) {
    this.open(p, at);
    if (!this.drives && this.driving(p) > 0) { this.drives = true; this.post.connect(this.into); }
    if (Math.round(p.kyDriveType) !== Math.round(this.patch.kyDriveType)) this.shaper.curve = driveCurve(p.kyDriveType) as Float32Array<ArrayBuffer>;
    for (const { param, value, glide = 0 } of this.controls) {
      const next = value(p);
      if (this.last.get(param) === next || before && value(before) === next) continue;
      this.last.set(param, next);
      if (how === "start") { param.value = next; continue; }
      if (how === "edit") param.cancelScheduledValues(at);
      param.setTargetAtTime(next, at, Math.max(glide, how === "edit" ? .02 : .004));
    }
    this.patch = p;
    if (before?.kyPedal !== p.kyPedal) this.step(Math.max(p.kyPedal, this.foot), at, p.kyNoise, how !== "start");
  }
  /** The sustain pedal of the keyboard. */
  setFoot(value: number, at: number) { this.foot = value; this.update(this.patch, at, "edit"); }
  /** The pedal itself is heard when it goes down and comes up. */
  private step(pedal: number, at: number, amount: number, audible: boolean) {
    const before = this.pedal ?? pedal;
    this.pedal = pedal;
    if (!audible || pedal >= .5 === before >= .5 || amount <= .01) return;
    const clips = this.bank.pedal, down = pedal >= .5, clip = clips[(down ? 0 : 2) + (Math.random() < .5 ? 0 : 1)];
    if (!clip) return;
    const c = this.context, source = c.createBufferSource(), level = c.createGain();
    source.buffer = clip.buffer;
    level.gain.value = .24 * 10 ** ((clip.gain + (down ? -2 : -4)) / 20) * (2 * amount) ** 1.5;
    source.connect(level).connect(this.noise);
    source.start(at);
    source.onended = () => level.disconnect();
  }
  /** Fades the instrument out at once (Stop, another engine). */
  silence(at: number) { this.noise.gain.setTargetAtTime(0, at, .005); this.post.gain.setTargetAtTime(0, at, .005); }
  dispose() {
    this.filter.dispose();
    this.input.disconnect();
    this.output.disconnect();
    for (const node of this.nodes) node.disconnect();
  }
}
