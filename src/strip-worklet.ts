import { STRIP_DYNAMICS, stripControls } from "./strip-spec";
import type { StripDynamicsSwitch } from "./strip-spec";

export const STRIP_DYNAMICS_PROCESSOR = "phase-strip-dynamics";

const controls = STRIP_DYNAMICS.flatMap(stripControls).map(([id, control]) => ({
  name: id,
  defaultValue: control.default,
  minValue: control.min,
  maxValue: control.max,
  automationRate: "a-rate",
}));

export const stripDynamicsParameters = (id: StripDynamicsSwitch) =>
  stripControls(STRIP_DYNAMICS.find((module) => module.on === id)!).map(([param]) => param);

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

/** The three processors share one worklet registration. Each enabled insert
 * has its own state and computes its gain from the current input sample. */
export const stripDynamicsProcessor = `
const stripGainDb = ${compressorGainDb.toString()};
const stripDbToLinear = ${gainDbToLinear.toString()};
const stripSample = (values, index) => values.length === 1 ? values[0] : values[index];
const stripPole = seconds => Math.exp(-1 / (seconds * sampleRate));
const stripGatePeakDecay = stripPole(.008);
const stripGateHysteresis = stripDbToLinear(-3);
const stripTransientFast = stripPole(.022);
const stripTransientRise = stripPole(.028);
const stripTransientFall = stripPole(.095);
const stripTransientGain = stripPole(.0015);

function stripPeak(input, index) {
  let peak = 0;
  for (const channel of input) peak = Math.max(peak, Math.abs(channel[index]));
  return peak;
}

function stripWrite(input, output, index, gain) {
  for (let channel = 0; channel < output.length; channel++) output[channel][index] = (input[channel]?.[index] ?? 0) * gain;
}

class PhaseStripDynamics extends AudioWorkletProcessor {
  static get parameterDescriptors() { return ${JSON.stringify(controls)}; }

  constructor(options) {
    super();
    this.stage = options.processorOptions.stage;
    this.gateOpen = false;
    this.gatePeak = 0;
    this.gateBelow = 0;
    this.gateThreshold = NaN;
    this.gateRange = NaN;
    this.fast = 0;
    this.body = 0;
    this.shape = 0;
    this.low = [0, 0];
    this.reduction = 0;
    this.attackTime = 0;
    this.releaseTime = 0;
    this.cutoff = 0;
    this.makeup = NaN;
    this.reporting = false;
    this.frames = 0;
    this.deepest = 0;
    this.inputPeak = 0;
    this.outputPeak = 0;
    this.disposed = false;
    this.port.onmessage = ({ data }) => {
      if (data === "dispose") {
        this.disposed = true;
        this.port.close();
      } else {
        this.reporting = data === "report";
        this.frames = 0;
        this.deepest = 0;
        this.inputPeak = 0;
        this.outputPeak = 0;
      }
    };
  }

  process(inputs, outputs, params) {
    if (this.disposed) return false;
    const input = inputs[0], output = outputs[0];
    if (!output.length) return true;
    if (this.stage === "strip.gate.on") this.processGate(input, output, params);
    else if (this.stage === "strip.trans.on") this.processTransient(input, output, params);
    else this.processCompressor(input, output, params);
    return true;
  }

  processGate(input, output, params) {
    const {
      "strip.gate.on": on, "strip.gate.threshold": threshold, "strip.gate.range": range,
      "strip.gate.attack": attack, "strip.gate.hold": hold, "strip.gate.release": release,
    } = params;
    let level = this.gateLevel, peak = this.gatePeak, below = this.gateBelow, open = this.gateOpen;
    for (let i = 0; i < output[0].length; i++) {
      const engaged = stripSample(on, i);
      if (engaged < .000001) {
        level = undefined;
        peak = below = 0;
        open = false;
        stripWrite(input, output, i, 1);
        continue;
      }

      const thresholdDb = stripSample(threshold, i), rangeDb = stripSample(range, i);
      if (thresholdDb !== this.gateThreshold) {
        this.gateThreshold = thresholdDb;
        this.openLevel = stripDbToLinear(thresholdDb);
      }
      if (rangeDb !== this.gateRange) {
        this.gateRange = rangeDb;
        this.floor = stripDbToLinear(-rangeDb);
      }
      const attackTime = stripSample(attack, i), releaseTime = stripSample(release, i);
      if (attackTime !== this.attackTime) {
        this.attackTime = attackTime;
        this.attack = stripPole(attackTime);
      }
      if (releaseTime !== this.releaseTime) {
        this.releaseTime = releaseTime;
        this.release = stripPole(releaseTime);
      }

      // Peak hold across individual waveform cycles and a small hysteresis
      // keep a sustained tone near threshold from chattering.
      peak = Math.max(stripPeak(input, i), peak * stripGatePeakDecay);
      const above = peak >= this.openLevel * (open ? stripGateHysteresis : 1);
      below = !above && open ? below + 1 : 0;
      open = above || (open && below <= stripSample(hold, i) * sampleRate);
      const target = open ? 1 : this.floor;
      const previous = level ?? this.floor;
      const coefficient = target > previous ? this.attack : this.release;
      level = target + coefficient * (previous - target);
      stripWrite(input, output, i, 1 + engaged * (level - 1));
    }
    this.gateLevel = level;
    this.gatePeak = peak;
    this.gateBelow = below;
    this.gateOpen = open;
  }

  processTransient(input, output, params) {
    const { "strip.trans.on": on, "strip.trans.attack": attack, "strip.trans.sustain": sustain } = params;
    let fast = this.fast, body = this.body, shape = this.shape;
    for (let i = 0; i < output[0].length; i++) {
      const engaged = stripSample(on, i);
      if (engaged < .000001) {
        fast = body = shape = 0;
        stripWrite(input, output, i, 1);
        continue;
      }

      // A quick peak follower marks the onset. The slower body envelope
      // rises into the sustain and outlasts the peak on the tail.
      const peak = stripPeak(input, i);
      fast = Math.max(peak, fast * stripTransientFast);
      const bodyPole = peak > body ? stripTransientRise : stripTransientFall;
      body = peak + bodyPole * (body - peak);
      const onset = Math.max(0, fast - body) / Math.max(fast, .001);
      const tail = (1 - onset) * Math.min(1, body / .001);
      const target = 12 * (onset * stripSample(attack, i) + tail * stripSample(sustain, i));
      shape = target + stripTransientGain * (shape - target);
      stripWrite(input, output, i, 1 + engaged * (stripDbToLinear(shape) - 1));
    }
    this.fast = fast;
    this.body = body;
    this.shape = shape;
  }

  processCompressor(input, output, params) {
    const length = output[0].length;
    const {
      "strip.comp.on": on, "strip.comp.threshold": threshold, "strip.comp.ratio": ratio,
      "strip.comp.attack": attack, "strip.comp.release": release, "strip.comp.knee": knee,
      "strip.comp.makeup": makeup, "strip.comp.mix": mix, "strip.comp.detectorHp": detectorHp,
    } = params;
    let reduction = this.reduction, deepest = this.deepest;
    for (let i = 0; i < length; i++) {
      const engaged = stripSample(on, i);
      if (engaged < .000001) {
        reduction = 0;
        this.low[0] = this.low[1] = 0;
        stripWrite(input, output, i, 1);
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
        this.attack = stripPole(attackTime);
      }
      if (releaseTime !== this.releaseTime) {
        this.releaseTime = releaseTime;
        this.release = stripPole(releaseTime);
      }
      const db = peak > 1e-6 ? 20 * Math.log10(peak) : -120;
      const target = stripGainDb(db, stripSample(threshold, i), stripSample(ratio, i), stripSample(knee, i));
      const coefficient = target < reduction ? this.attack : this.release;
      reduction = target + coefficient * (reduction - target);

      const makeupDb = stripSample(makeup, i);
      if (makeupDb !== this.makeup) {
        this.makeup = makeupDb;
        this.makeupGain = stripDbToLinear(makeupDb);
      }
      const wet = stripSample(mix, i) * engaged;
      const gain = 1 - wet + wet * this.makeupGain * stripDbToLinear(reduction);
      if (this.reporting) {
        deepest = Math.min(deepest, reduction * engaged);
        this.inputPeak = Math.max(this.inputPeak, peak);
        this.outputPeak = Math.max(this.outputPeak, peak * gain);
      }
      stripWrite(input, output, i, gain);
    }
    this.reduction = reduction;
    if (this.reporting) {
      this.frames += length;
      this.deepest = deepest;
      if (this.frames >= sampleRate / 30) {
        this.frames %= sampleRate / 30;
        this.port.postMessage({
          reduction: deepest,
          levels: this.inputPeak > 0 ? { input: this.inputPeak, output: this.outputPeak } : undefined,
        });
        this.deepest = 0;
        this.inputPeak = 0;
        this.outputPeak = 0;
      }
    }
  }
}
registerProcessor(${JSON.stringify(STRIP_DYNAMICS_PROCESSOR)}, PhaseStripDynamics);
`;
