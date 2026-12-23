import { GRAND_LOWEST, GRAND_SPACING } from "./grand-bank";
import type { GrandBank } from "./grand-bank";
import { EPS, holdParameter } from "./audio-param";
import { GRAND_MODEL } from "./keys";
import type { KeysParam } from "./keys";
import { clamp } from "./model";
import type { Numbers, Patch, Track } from "./model";

/* Salamander grand: the recordings of a real grand piano (Alexander Holm's
   Salamander Grand Piano) and what a player and a piano technician change
   about its sound.

   A key plays one recorded stroke, the one nearest to how hard the hammer
   hits; a shelf makes up the difference to the exact strength, so the timbre
   follows the velocity without steps and without a second recording. How
   loud a key is follows the velocity on its own: the hammer can be hard and
   quiet, or soft and loud. A note is an AudioBufferSource, one or two
   biquads and a few gains, about a tenth of the load of a modelled voice.
   Lid, distance, room, width and the strings that ring with the pedal belong
   to the instrument, not to a key: they are built once per track
   (grand-stage.ts). */

type Context = AudioContext | OfflineAudioContext;

/** Voices of the grand, which has limits of its own: a pedal over a few bars
 * needs more than the eight notes of a track, and they cost little. */
export const GRAND_TRACK_VOICES = 32;
export const GRAND_VOICES = 64;
/** Keys per track that need a filter of their own; they count among the voices of all engines. */
export const GRAND_FILTERED = 16;

/** Whether a track can play the grand: its sound, a lock or a route to the model. */
export function reachesGrand(patch: Patch, patterns: Track["patterns"] = []) {
  if (patch.engine !== "keys") return false;
  if (Math.round(patch.kyModel) === GRAND_MODEL || patch.mods.some((route) => route.target === "kyModel" && route.amount > 0)) return true;
  const locked = ({ locks }: { locks?: Partial<Numbers> }) => locks?.kyModel !== undefined && Math.round(locks.kyModel) === GRAND_MODEL;
  return patterns.some(({ steps, notes }) => steps.some(locked) || notes.some(locked));
}

/** What a key reads when it is struck, modulation included. */
export const GRAND_STRUCK = ["kyHardness", "kyVelocity", "kyDecay", "kyRelease", "kyNoise", "kyResonance", "kyUnaCorda", "kyDetune",
  "kyColor", "kyFelt", "kyStretch", "kyPedal"] as const satisfies readonly KeysParam[];
export type GrandStruck = Record<(typeof GRAND_STRUCK)[number], number>;

/** Velocities (0…1) at which the six strokes were played. */
const STROKES = [.236, .315, .417, .6, .79, .976];
/** Brightness a step beyond the softest or hardest stroke adds, dB. */
const BEYOND = 3;
/** Range of the tone control on the shelf, dB. */
export const GRAND_TONE = 24;
/** Level of the grand against the other Keys models. */
const LEVEL = 4;
/** What una corda takes from the attack and gives back while the note rings, dB. */
const UNA_LEVEL = 3.5;
/** Keys from here on have no dampers. */
const UNDAMPED = 89;
/** How fast a new stroke takes over from the one before on the same key, dB/s. */
const STRUCK_AGAIN = 160;
/** A stroke is over this far below full level, dB. */
const FLOOR = 80;

const toGain = (db: number) => 10 ** (db / 20);
const at = (values: readonly number[], position: number) => {
  const x = clamp(position, 0, values.length - 1), i = Math.min(values.length - 2, Math.floor(x));
  return values[i] + (values[i + 1] - values[i]) * (x - i);
};
/** The same number −1…1 for a key every time: how it differs from its neighbours. */
const quirk = (key: number, salt: number) => {
  const x = Math.sin(key * 127.1 + salt * 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};
/** Position between the recorded strokes (0…5, beyond on both sides). */
export function strokePosition(strength: number) {
  const last = STROKES.length - 1;
  if (strength <= STROKES[0]) return Math.max(-3, (strength - STROKES[0]) / .08);
  if (strength >= STROKES[last]) return last + (strength - STROKES[last]) / .186;
  const i = STROKES.findIndex((value) => value > strength) - 1;
  return i + (strength - STROKES[i]) / (STROKES[i + 1] - STROKES[i]);
}
/** Loudness of a key against the hardest stroke, dB: about 30 dB from soft
 * to loud, as the recordings and their original mapping have it. */
export const strokeLoudness = (strength: number) => 45 * Math.log10((strength + .06) / 1.06);
/** Time a damper takes to stop a key by 60 dB: long strings swing longer. */
export const damperTime = (release: number, key: number) => 2.3 * Math.max(.02, release) * 2 ** clamp((60 - key) / 26, -1.2, 1.5);
/** Decay a damper adds, dB/s; the pedal lifts it. */
function damperRate(release: number, key: number, pedal: number) {
  if (key >= UNDAMPED || pedal >= .95) return 0;
  return 60 / damperTime(release, key) * 10 ** (-1.6 * pedal);
}
const brightnessAt = (strokes: GrandBank["strokes"][number], position: number) => {
  const last = strokes.length - 1;
  return at(strokes.map(({ info }) => info.bright), position) + BEYOND * (position < 0 ? position : position > last ? position - last : 0);
};

/** Level of a ringing string over time: decay rates that change at given
 * moments, written as ramps that are straight in decibels. */
class Ring {
  /** When the string has faded out. */
  end = Infinity;
  private damps: { at: number; rate: number }[] = [];
  constructor(private readonly param: AudioParam, private readonly start: number, private readonly attack: { seconds: number; from: number },
    private readonly rates: readonly { at: number; rate: number }[], private readonly floor: number, private readonly last: number,
    /** Gain of the param where the string is at 0 dB. */
    private readonly full: number) {
    this.write(start);
  }
  /** Points at which the course bends, with the level there. */
  private points() {
    const times = [...new Set([this.start, this.start + this.attack.seconds, ...this.rates.map(({ at }) => at), ...this.damps.map(({ at }) => at)])]
      .filter((time) => time >= this.start).sort((a, b) => a - b);
    const rate = (time: number) => (this.rates.filter(({ at }) => at <= time).at(-1)?.rate ?? 0) + (this.damps.filter(({ at }) => at <= time).at(-1)?.rate ?? 0);
    const points: { at: number; db: number; rate: number }[] = [];
    let db = 0;
    times.forEach((time, i) => {
      if (i) db -= points[i - 1].rate * (time - times[i - 1]);
      points.push({ at: time, db, rate: rate(time) });
    });
    return points;
  }
  dbAt(time: number) {
    const point = this.points().filter(({ at }) => at <= time).at(-1);
    return point ? point.db - point.rate * (time - point.at) : 0;
  }
  private gainAt(time: number) {
    const rise = this.attack.seconds > 0 ? this.attack.from * (1 - clamp((time - this.start) / this.attack.seconds, 0, 1)) : 0;
    return Math.max(EPS, this.full * toGain(this.dbAt(time) + rise));
  }
  /** Other decays from the first of these moments on, in place of what was
   * planned from there: dampers falling or lifted. */
  damp(damps: readonly { at: number; rate: number }[]) {
    const from = Math.max(damps[0].at, this.start);
    this.damps = [...this.damps.filter(({ at }) => at < from - 1e-6), ...damps.map(({ at, rate }) => ({ at: Math.max(at, from), rate }))];
    this.write(from);
  }
  private write(from: number) {
    const { param, floor } = this, points = this.points();
    if (from <= this.start) { param.cancelScheduledValues(this.start); param.setValueAtTime(this.gainAt(this.start), this.start); }
    else holdParameter(param, from, this.gainAt(from), true, true);
    this.end = this.last;
    for (let i = 0; i < points.length; i++) {
      const point = points[i], next = points[i + 1];
      const silent = point.rate > .01 ? point.at + (point.db + floor) / point.rate : Infinity;
      if (silent <= (next?.at ?? Infinity)) {
        this.end = Math.min(this.last, Math.max(silent, this.start + .05));
        if (Number.isFinite(silent)) { if (silent > from) param.exponentialRampToValueAtTime(Math.max(EPS, this.full * toGain(-floor)), silent); }
        else if (this.end > from && Number.isFinite(this.end)) param.exponentialRampToValueAtTime(this.gainAt(this.end), this.end);
        return;
      }
      if (next && next.at > from) param.exponentialRampToValueAtTime(this.gainAt(next.at), next.at);
    }
  }
}

/** One struck key. Sound leaves by `output`, the noises of its release by
 * `tail`, which the amplifier envelope does not shape. */
export class GrandVoice {
  readonly output: GainNode;
  readonly tail: GainNode;
  readonly sources: AudioBufferSourceNode[] = [];
  readonly nodes: AudioNode[] = [];
  /** Pitch parameters with their offset in cents from the played key. */
  readonly pitch: { param: AudioParam; cents: number }[] = [];
  /** The shelf that carries the tone control, and its level without it, dB. */
  readonly shelf: AudioParam;
  readonly shelfBase: number;
  private readonly ring: Ring;
  private noises: { at: number; end: number; source: AudioBufferSourceNode; gain: GainNode }[] = [];
  private releaseAt = Infinity;
  private pedal: number;
  /** Struck again: the hammer lands on the ringing string, no damper falls. */
  private replaced = false;
  constructor(private readonly context: Context, private readonly bank: GrandBank, private readonly struck: GrandStruck,
    private readonly key: number, private readonly velocity: number, private readonly start: number) {
    const c = context, last = STROKES.length - 1;
    this.pedal = struck.kyPedal;
    // Like the modelled Keys: Velocity 0 plays every key fully and alike.
    const strength = 1 - struck.kyVelocity * (1 - velocity);
    const { kyFelt: felt, kyUnaCorda: una, kyDetune: detune } = struck;
    const position = clamp(strokePosition(strength) + (struck.kyHardness - .5) * 5 - 1.2 * una - 1.5 * felt, -3, last + 3);
    // Size: a recording of another key, tuned to this one. From higher keys
    // the soundboard grows with it, from lower ones it shrinks.
    const place = (key + struck.kyColor * 6 - GRAND_LOWEST) / GRAND_SPACING, highest = bank.strokes.length - 1;
    const zone = Math.round(clamp(place, 0, highest));
    const octave = (key - GRAND_LOWEST) / GRAND_SPACING, hz = 440 * 2 ** ((key - 69) / 12);
    const loudness = strokeLoudness(strength);
    this.output = c.createGain();
    this.tail = c.createGain();
    const shelf = c.createBiquadFilter();
    shelf.type = "highshelf";
    shelf.frequency.value = clamp(4 * hz, 1200, 7000);
    this.nodes.push(this.output, this.tail, shelf);
    this.shelf = shelf.gain;
    let shelfBase = 0, natural = 0, seconds = Infinity, loop: { flat: number; rate: number } | undefined;
    const single = detune <= 2.5;
    let full = 1;
    const play = (index: number, cents: number, level: number, main: boolean) => {
      const strokes = bank.strokes[index], wanted = clamp(Math.round(position), 0, last);
      const loaded = strokes.map((stroke, layer) => ({ ...stroke, layer })).filter((stroke) => stroke.buffer)
        .sort((a, b) => Math.abs(a.layer - wanted) - Math.abs(b.layer - wanted))[0];
      const { info, buffer } = loaded;
      const source = c.createBufferSource();
      source.buffer = buffer!;
      // The recording's own key and tuning; Stretch brings the tuning of the
      // grand back, which spreads the outer octaves.
      const offset = (key - (GRAND_LOWEST + GRAND_SPACING * index)) * 100 - bank.cents[index] + struck.kyStretch * at(bank.cents, octave) + cents;
      const speed = 2 ** (offset / 1200);
      if (info.loop) { source.loop = true; source.loopStart = info.loop[0]; source.loopEnd = Math.min(info.loop[1], buffer!.duration); }
      const amount = toGain(at(bank.loud, octave) - info.level + loudness + level - UNA_LEVEL * una + LEVEL) / Math.max(.02, velocity);
      // A single string is scaled by its ring: one gain less to compute.
      if (single) { full = amount; source.connect(shelf); }
      else {
        const gain = c.createGain();
        gain.gain.value = amount;
        source.connect(gain).connect(shelf);
        this.nodes.push(gain);
      }
      source.start(start);
      this.sources.push(source);
      this.pitch.push({ param: source.detune, cents: offset });
      if (!main) return;
      shelfBase = clamp(brightnessAt(strokes, position) - info.bright, -14, 12);
      seconds = info.loop ? Infinity : info.seconds / speed;
      natural = info.loop ? (info.drop ?? 20) / info.loop[2] * speed : 45 / info.seconds * speed;
      if (info.loop) loop = { flat: info.loop[2] / speed, rate: info.loop[3] * speed };
    };
    // Every key is a little off its tuning and voicing, the more the longer
    // the tuner has not been there. Real strings of a key drift apart too: a
    // neighbouring recording, tuned to the key, is the second string.
    const drift = quirk(key, 1) * detune * .35;
    if (!single) {
      play(zone, drift - detune * .4, -2, true);
      play(zone < highest ? zone + 1 : zone - 1, drift + detune * .6, -4, false);
    } else play(zone, drift, 0, true);
    // Una corda: softer felt, and a string that was not hit takes up the
    // sound of the others: quieter at first, not in the end.
    this.shelfBase = shelfBase - 3 * una - 3 * felt + quirk(key, 2) * Math.min(2.5, detune * .15);
    let sound: AudioNode = shelf;
    if (felt > .01) {
      const cloth = c.createBiquadFilter();
      cloth.type = "lowpass";
      cloth.Q.value = -4;
      cloth.frequency.value = Math.max(1.8 * hz, 9000 * .075 ** felt * 2 ** ((key - 60) / 40));
      shelf.connect(cloth);
      this.nodes.push(cloth);
      sound = cloth;
    }
    sound.connect(this.output);
    // Decay scales the time the string rings, as far as the recording allows.
    const longer = 2 ** (3 * (struck.kyDecay - .5)), extra = Math.max(-6, -18 / seconds, natural * (1 / longer - 1));
    const recover = una > .01 ? { until: start + 1.2, rate: -UNA_LEVEL * una / 1.2 } : undefined;
    const rates = [{ at: start, rate: extra + (recover?.rate ?? 0) }];
    if (recover) rates.push({ at: recover.until, rate: extra });
    if (loop) {
      const flat = start + loop.flat, rate = loop.rate / longer;
      rates.push({ at: flat, rate });
      if (recover && flat < recover.until) rates.splice(1, rates.length, { at: flat, rate });
    }
    // Felt lets the string start more slowly.
    const attack = felt > .01 ? { seconds: .003 + .014 * felt, from: -20 * felt } : { seconds: 0, from: 0 };
    this.ring = new Ring(this.output.gain, start, attack, rates, clamp(FLOOR + loudness, 45, FLOOR), start + seconds, full);
    for (const source of this.sources) source.stop(this.ring.end + .02);
    // The action of a felt piano is close to the ear: the key landing.
    if (felt > .01 && struck.kyNoise > .02) this.noise(this.releaseClip(), start, -30 - 8 * (1 - felt), .75);
  }
  private releaseClip() { return this.bank.release[clamp(Math.round((this.key - GRAND_LOWEST) / 2), 0, this.bank.release.length - 1)]; }
  /** A mechanical noise beside the string, `level` in dB at Mechanics 50 %. */
  private noise(clip: { buffer: AudioBuffer; gain: number } | undefined, when: number, level: number, speed = 1, amount = this.struck.kyNoise) {
    if (!clip || amount <= .01) return;
    const c = this.context, source = c.createBufferSource(), gain = c.createGain();
    source.buffer = clip.buffer;
    source.playbackRate.value = speed;
    gain.gain.value = .24 * toGain(clip.gain + level + LEVEL) * (2 * amount) ** 1.5;
    source.connect(gain).connect(this.tail);
    source.start(when);
    const entry = { at: when, end: when + clip.buffer.duration / speed, source, gain };
    this.noises.push(entry);
    source.onended = () => { gain.disconnect(); this.noises = this.noises.filter((noise) => noise !== entry); };
  }
  /** The key is released: the damper falls unless the pedal holds it. */
  release(when: number) {
    this.releaseAt = when;
    // A release planned for later gives way to this one, with its noises.
    this.dropNoises(when);
    this.dampers(when, this.pedal);
    if (!this.replaced) {
      const held = when - this.start, soft = 20 * Math.log10(Math.max(.05, this.velocity)), lifted = this.pedal >= .5;
      this.noise(this.releaseClip(), when, -37 + 1.6 * soft - 2 * Math.min(10, held) - (lifted ? 9 : 0));
      // The dampers take hold of strings that still swing: those of the key
      // and, more softly, those that rang with it.
      if (!lifted && this.key < 66) this.noise(this.bank.echo[clamp(Math.round((this.key - GRAND_LOWEST) / GRAND_SPACING), 0, this.bank.echo.length - 1)],
        when, -4 + 1.9 * soft - 6 * Math.min(8, held), 1, this.struck.kyResonance);
    }
  }
  private dampers(when: number, pedal: number) {
    const rate = this.replaced ? STRUCK_AGAIN : damperRate(this.struck.kyRelease, this.key, pedal);
    // Under the pedal, too, the last notes of a piece end within a while.
    this.ring.damp(rate < 4 ? [{ at: when, rate }, { at: when + 10, rate: 20 }] : [{ at: when, rate }]);
  }
  /** The pedal moves at `when`: keys released by then follow it at once,
   * the others when they are released. */
  setPedal(when: number, pedal: number) {
    if (pedal === this.pedal || this.replaced) return false;
    this.pedal = pedal;
    if (!Number.isFinite(this.releaseAt)) return false;
    const from = Math.max(when, this.releaseAt);
    if (from >= this.ring.end) return false;
    this.dampers(from, pedal);
    return true;
  }
  /** The pedal is renewed: up for a moment at `when`, then down again. */
  renew(when: number) {
    if (this.replaced || this.key >= UNDAMPED) return false;
    this.ring.damp([{ at: when + .02, rate: Math.max(60 / damperTime(this.struck.kyRelease, this.key), 90) }, { at: when + .3, rate: 8 }]);
    return true;
  }
  /** The same key is struck again. */
  replace(when: number) {
    this.replaced = true;
    if (this.releaseAt <= when) this.ring.damp([{ at: when, rate: STRUCK_AGAIN }]);
  }
  plays(source: unknown) { return (this.sources as unknown[]).includes(source); }
  /** Stops the string when it is silent, at `limit` at the latest. Returns
   * when the voice has ended, with the noises of its release. */
  stop(limit: number) {
    const end = Math.min(limit, this.ring.end + .02);
    for (const source of this.sources) try { source.stop(end); } catch { /* Already ended. */ }
    return Math.max(end, ...this.noises.map((noise) => noise.end));
  }
  /** Ends the noises with the voice (voice limit, choke, Stop). */
  hush(when: number, seconds: number) {
    this.tail.gain.setTargetAtTime(0, when, seconds / 5);
    for (const { source } of this.noises) try { source.stop(when + seconds); } catch { /* Already ended. */ }
  }
  private dropNoises(when: number) {
    for (const { at, source, gain } of this.noises) {
      if (at < when) continue;
      source.onended = null;
      source.stop();
      source.disconnect();
      gain.disconnect();
    }
    this.noises = this.noises.filter(({ at }) => at < when);
  }
  dispose() { this.dropNoises(-Infinity); }
}
/** How long a note of the grand can ring after its key is released. */
export const grandRelease = (p: Patch) => {
  const moved = (id: string) => p.mods.some((route) => route.target === id && route.amount);
  return p.kyPedal > .01 || moved("kyPedal") ? 14 : Math.max(2.2, damperTime(moved("kyRelease") ? 4 : p.kyRelease, 24) * 1.35);
};
