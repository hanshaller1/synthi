import { SY_CONTROLS, decodeTwinChoice } from "./elektron-syntakt";

export const elektronUtilityDsp = `
const elTwinCache = new Map();
const elTwinInfinite = ${SY_CONTROLS.twDecay1.range[1]};
const elTwinChoice = ${decodeTwinChoice.toString()};
const elTwinParam = [
  ["twTune1", "twStart1", "twEnd1", "twFilter1", "twDecay1", "twLoop1", "twCross1", "twPan1"],
  ["twTune2", "twStart2", "twEnd2", "twFilter2", "twDecay2", "twLoop2", "twCross2", "twPan2"],
];
const elTwinRead = (pcm, position, advance, start, end) => {
  if (advance < 1.15) return drumReadPcm(pcm, position);
  const radius = Math.min(12, advance * .45);
  return .5 * drumReadPcm(pcm, position)
    + .25 * drumReadPcm(pcm, Math.max(start, position - radius))
    + .25 * drumReadPcm(pcm, Math.min(end - 1, position + radius));
};
const elTwin = {
  update() {
    const p = this.p;
    if (!this.c.slots) return;
    for (let i = 0; i < 2; i++) {
      const state = this.c.slots[i];
      if (!state.asset) continue;
      const [tune, start, end, filter, decay, loop, cross, pan] = elTwinParam[i];
      const last = state.asset.channels[0].length - 1;
      state.start = Math.min(last - 2, Math.floor(p[start] * last));
      state.end = Math.max(state.start + 2, Math.min(last, p[end] * last));
      state.advance = this.hz * drumRatio(p[tune]) / state.rootHz * state.asset.rate * drumSeconds;
      state.filter = p[filter];
      state.pole = drumPole(p[filter] < 0 ? 19000 * 2 ** (p[filter] * 8) : 25 * 2 ** (p[filter] * 8.3));
      const { mode, reverse } = elTwinChoice(p[loop]);
      state.loop = mode;
      // The first update sees the locked and modulated parameters of this note.
      if (!this.frames) state.direction = reverse ? -1 : 1;
      state.cross = Math.min((state.end - state.start) * .49, p[cross] * state.asset.rate);
      state.pan = p[pan];
      state.decay = p[decay] >= elTwinInfinite ? 0 : drumDecayStep(p[decay]);
    }
  },
  prepare() {
    this.c.slots = this.o.twin.map((input) => {
      if (!input) return {};
      if (input.channels) elTwinCache.set(input.key, { channels: input.channels, rate: input.rate });
      const asset = elTwinCache.get(input.key);
      return { asset: asset?.channels[0].length >= 3 ? asset : null, rootHz: input.rootHz,
        direction: 1, elapsed: 0, progress: 0, position: null, finished: false };
    });
  },
  sample(t) {
    const p = this.p;
    let mid = 0, side = 0;
    for (let i = 0; i < 2; i++) {
      const state = this.c.slots[i];
      if (!state.asset || state.finished || t < Math.max(0, i === 0 ? -p.twOffset : p.twOffset)) continue;
      const { start, end, direction, advance, asset, loop, cross, pan, filter, pole } = state;
      let position = state.position ?? (direction < 0 ? end - 1 : start);
      position = elClamp(position, start, end - 1);
      let a = elTwinRead(asset.channels[0], position, advance, start, end);
      let b = asset.channels[1] ? elTwinRead(asset.channels[1], position, advance, start, end) : a;
      const distance = direction > 0 ? end - 1 - position : position - start;
      if (loop && cross > 0 && distance < cross) {
        const weight = drumSmooth(1 - distance / cross);
        const opposite = loop === 2 ? direction > 0 ? end - 1 - (cross - distance) : start + cross - distance
          : direction > 0 ? start + cross - distance : end - 1 - (cross - distance);
        const next = elTwinRead(asset.channels[0], opposite, advance, start, end);
        a = elMix(a, next, weight);
        b = elMix(b, asset.channels[1] ? elTwinRead(asset.channels[1], opposite, advance, start, end) : next, weight);
      }
      const lowA = this.pole(i * 2, a, pole), lowB = this.pole(i * 2 + 1, b, pole);
      const strength = Math.min(1, Math.abs(filter) * 5);
      a = elMix(a, filter < 0 ? lowA : a - lowA, strength);
      b = elMix(b, filter < 0 ? lowB : b - lowB, strength);
      const fade = drumSmooth(Math.min(1, state.elapsed / .0018))
        * (loop ? 1 : drumSmooth(Math.min(1, distance / Math.max(1, advance * sampleRate * .003))));
      const env = fade * elEnv(state.progress) * (i === 0 ? 1 - p.twMix : p.twMix);
      a *= env * (pan > 0 ? 1 - pan : 1);
      b *= env * (pan < 0 ? 1 + pan : 1);
      mid += (a + b) * .5;
      side += (a - b) * .5;
      state.elapsed += drumSeconds;
      state.progress += state.decay;
      position += advance * direction;
      if (position >= end || position < start) {
        if (loop === 2) {
          state.direction = -direction;
          position = direction > 0 ? end - 1 - cross : start + cross;
        } else if (loop === 1) {
          const length = Math.max(1, end - start - cross);
          position = direction > 0 ? start + cross + (position - end) % length
            : end - 1 - cross - (start - position) % length;
        } else state.finished = true;
      }
      state.position = position;
      if (state.progress >= 1) state.finished = true;
    }
    this.side = side;
    return drumDrive(mid, p.syDrive);
  },
  done() { return this.c.slots.every((slot) => !slot.asset || slot.finished); },
};

function elColoredNoise(white, lane) {
  const type = this.p.utNoiseType;
  const low = this.pole(lane, white, .035);
  const fast = this.pole(lane + 2, white, .19);
  const previous = this.last[lane];
  this.last[lane] = white;
  if (type === 1) return low * 1.8 + fast * .55 + white * .28;
  if (type === 2) return low * 3;
  if (type === 3) return (white - fast) * .88;
  if (type === 4) return (white - previous) * .62;
  return white;
}
const elNoiseGen = {
  update(t) {
    const p = this.p, c = this.c;
    c.high = elFilterG(p.utHP);
    c.low = elFilterG(drumSweep(p.utLP, p.utSweep, t, p.utSweepTime, p.utCurve));
    c.q = 1 / (.707 + 8.3 * p.utRes ** 2);
    c.free = p.utNoiseDecay >= 127;
    c.independent = Math.sqrt(Math.max(0, 1 - p.utCorrelation ** 2));
    c.random = p.utRandomRate * drumSeconds;
    this.rates[0] = c.free || t < p.utAttack ? 0 : drumDecayStep(elOneShotDecay(Math.min(126, p.utNoiseDecay)));
  },
  sample(t) {
    const p = this.p, c = this.c;
    const random = this.white();
    const other = this.otherWhite();
    this.step(0, c.random);
    if (this.phase[0] < c.random) this.values[0] = this.otherWhite();
    const perturbation = c.random > 0 ? 1 + .3 * this.pole(6, this.values[0], .012) : 1;
    const density = p.utDensity;
    const white = density >= 1 || (other + 1) * .5 <= density ? random : 0;
    const left = this.filter(0, elColoredNoise.call(this, white, 0), c.high, Math.SQRT2, true);
    const rightWhite = elClamp(p.utCorrelation * white + c.independent * other * density, -1.5, 1.5);
    const right = this.filter(4, elColoredNoise.call(this, rightWhite, 1), c.high, Math.SQRT2, true);
    const attack = p.utAttack > 0 ? Math.min(1, t / p.utAttack) : 1;
    const env = attack * (c.free ? 1 : elEnv(this.age[0])) * perturbation * p.utLevel;
    const l = this.filter(2, left, c.low, c.q) * env;
    const r = this.filter(6, right, c.low, c.q) * env;
    this.side = (l - r) * .5;
    return (l + r) * .5;
  },
  done() { return !this.c.free && this.age[0] >= 1; },
};

function elImpulseAt(p, t) {
  if (t < 0) return 0;
  const attack = p.utAttack;
  const age = Math.max(0, t - attack);
  const envelope = attack > 0 ? drumSmooth(Math.min(1, t / attack)) : 1;
  const width = p.utWidth;
  const point = Math.min(1, age / width);
  const decay = elEnv(Math.max(0, age - width) / p.utImpulseDecay);
  const shape = p.utShape;
  let strike = 1;
  if (shape === 1) strike = .24 + .76 * (1 - Math.abs(2 * point - 1));
  else if (shape === 2) strike = .17 + .83 * elSine(point * .5) ** 2;
  else if (shape === 3) strike = Math.cos(drumTau * point * .5);
  return strike * envelope * decay;
}
const elImpulse = {
  update() {},
  sample(t) {
    const p = this.p;
    return p.utLevel * (p.utPolarity ? -1 : 1) * (elImpulseAt(p, t)
      + p.utSecondLevel * elImpulseAt(p, t - p.utSecondDelay));
  },
  done(t) {
    const p = this.p;
    return t >= p.utAttack + p.utWidth + p.utImpulseDecay + (p.utSecondLevel > 0 ? p.utSecondDelay : 0);
  },
};
// An impulse is written without DC blocking, which would add a tail to it.
const elUtility = [elTwin, elNoiseGen, { ...elImpulse, ignoreDc: true }];
`;
