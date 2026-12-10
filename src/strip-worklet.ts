import { STRIP_COMPRESSOR } from "./strip-spec";

export const STRIP_DYNAMICS_PROCESSOR = "phase-strip-dynamics";

const controls = Object.entries(STRIP_COMPRESSOR.controls).map(([id, control]) => [id, {
  name: id.slice("strip.comp.".length),
  defaultValue: control.default,
  minValue: control.min,
  maxValue: control.max,
  automationRate: "a-rate",
}] as const);

export const stripCompressorParameters = controls.map(([id, descriptor]) => [id as keyof typeof STRIP_COMPRESSOR.controls, descriptor.name] as const);

/** Static gain computer shared by the worklet and the displayed curve. */
export function compressorGainDb(input: number, threshold: number, ratio: number, knee: number) {
  const over = input - threshold;
  const slope = 1 / ratio - 1;
  if (over <= -knee / 2) return 0;
  if (over >= knee / 2) return slope * over;
  const intoKnee = over + knee / 2;
  return slope * intoKnee * intoKnee / (2 * knee);
}

export const gainDbToLinear = (db: number) => Math.pow(10, db / 20);

/** Stereo-linked peak detector and VCA in the same quantum. */
export const stripDynamicsProcessor = `
const stripGainDb = ${compressorGainDb.toString()};
const stripDbToLinear = ${gainDbToLinear.toString()};
const stripSample = (values, index) => values.length === 1 ? values[0] : values[index];

class PhaseStripDynamics extends AudioWorkletProcessor {
  static get parameterDescriptors() { return ${JSON.stringify(controls.map(([, descriptor]) => descriptor))}; }

  constructor() {
    super();
    this.low = [0, 0];
    this.reduction = 0;
    this.attackTime = 0;
    this.releaseTime = 0;
    this.cutoff = 0;
    this.makeup = NaN;
    this.reporting = false;
    this.frames = 0;
    this.deepest = 0;
    this.disposed = false;
    this.port.onmessage = ({ data }) => {
      if (data === "dispose") {
        this.disposed = true;
        this.port.close();
      } else {
        this.reporting = data === "report";
        this.frames = 0;
        this.deepest = 0;
      }
    };
  }

  process(inputs, outputs, params) {
    if (this.disposed) return false;
    const input = inputs[0], output = outputs[0];
    if (!output.length) return true;
    const length = output[0].length;
    const { on, threshold, ratio, attack, release, knee, makeup, mix, detectorHp } = params;
    let reduction = this.reduction, deepest = this.deepest;
    for (let i = 0; i < length; i++) {
      const engaged = stripSample(on, i);
      if (engaged < .000001) {
        reduction = 0;
        this.low[0] = this.low[1] = 0;
        for (let channel = 0; channel < output.length; channel++) output[channel][i] = input[channel]?.[i] ?? 0;
        continue;
      }

      const cutoff = stripSample(detectorHp, i);
      if (cutoff !== this.cutoff) {
        this.cutoff = cutoff;
        const g = Math.tan(Math.PI * cutoff / sampleRate);
        this.hp = g / (1 + g);
      }
      let peak = 0;
      for (let channel = 0; channel < input.length; channel++) {
        const sample = input[channel][i], low = this.low[channel];
        const step = (sample - low) * this.hp;
        this.low[channel] = low + 2 * step;
        peak = Math.max(peak, Math.abs(sample - low - step));
      }

      const attackTime = stripSample(attack, i), releaseTime = stripSample(release, i);
      if (attackTime !== this.attackTime) {
        this.attackTime = attackTime;
        this.attack = Math.exp(-1 / (attackTime * sampleRate));
      }
      if (releaseTime !== this.releaseTime) {
        this.releaseTime = releaseTime;
        this.release = Math.exp(-1 / (releaseTime * sampleRate));
      }
      const db = peak > 1e-6 ? 20 * Math.log10(peak) : -120;
      const target = stripGainDb(db, stripSample(threshold, i), stripSample(ratio, i), stripSample(knee, i));
      const coefficient = target < reduction ? this.attack : this.release;
      reduction = target + coefficient * (reduction - target);
      if (this.reporting) deepest = Math.min(deepest, reduction * engaged);

      const makeupDb = stripSample(makeup, i);
      if (makeupDb !== this.makeup) {
        this.makeup = makeupDb;
        this.makeupGain = stripDbToLinear(makeupDb);
      }
      const wet = stripSample(mix, i) * engaged;
      const gain = 1 - wet + wet * this.makeupGain * stripDbToLinear(reduction);
      for (let channel = 0; channel < output.length; channel++) output[channel][i] = (input[channel]?.[i] ?? 0) * gain;
    }
    this.reduction = reduction;
    if (this.reporting) {
      this.frames += length;
      this.deepest = deepest;
      if (this.frames >= sampleRate / 30) {
        this.frames %= sampleRate / 30;
        this.port.postMessage(deepest);
        this.deepest = 0;
      }
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(STRIP_DYNAMICS_PROCESSOR)}, PhaseStripDynamics);
`;
