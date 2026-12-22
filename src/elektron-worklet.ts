import { ELEKTRON_CONTROLS, ELEKTRON_MACHINE_LIST, ELEKTRON_MACHINES, ELEKTRON_TARGETS, elektronMachineIndex } from "./elektron-config";
import { oneShotDecay } from "./elektron-controls";
import { elektronTonalDsp } from "./elektron-tonal-dsp";
import { elektronDigitoneDsp } from "./elektron-digitone-dsp";
import { elektronUtilityDsp } from "./elektron-utility-dsp";
import { techKickDsp } from "./tech-kick-dsp";
import { riserDsp } from "./riser-dsp";
import { acousticDsp } from "./acoustic-dsp";
import { keysDsp } from "./keys-dsp";
import { MI_RESOURCES } from "./mi-resources";
import { MI_LICENSE, createMiCore } from "./mi-core";
import { createMiPlaits } from "./mi-plaits";
import { createMiBraids } from "./mi-braids";
import { createMiRings } from "./mi-rings";
import { createMiHost } from "./mi-host";
import type { Patch } from "./model";

const controls = ELEKTRON_MACHINES.map(({ pages, advanced }) => [...pages.flat(), ...advanced]);
const banks = controls.map((keys) => keys.map((name) => {
  const [minValue, maxValue, defaultValue] = ELEKTRON_CONTROLS[name].range;
  return { name, minValue, maxValue, defaultValue, automationRate: ELEKTRON_TARGETS[name].trigger ? "k-rate" : "a-rate" };
}));
export function elektronProcessorOptions(patch: Patch) {
  const machine = elektronMachineIndex(patch);
  // A Tech Kick plays in stereo only with unison voices, Acoustic Instruments
  // only with an ensemble, Braids WTx4 only with its stereo spread; without
  // them the voice stays mono and its chain processes one channel.
  const stereo = ELEKTRON_MACHINES[machine].stereo && (patch.engine !== "techKick" || patch.tkMatVoices >= .5 || patch.tkSampleVoices >= .5)
    && (patch.engine !== "acoustic" || patch.acEnsemble >= .5)
    && (patch.engine !== "braids" || patch.bwxStereo > 0 || patch.mods.some((mod) => mod.target === "bwxStereo"));
  return { machine, keys: controls[machine], stereo };
}

export const elektronProcessor = `
const elektronDescriptors = ${JSON.stringify(banks)};
const elOneShotDecay = ${oneShotDecay.toString()};
const elClamp = phaseEngineClamp;
const elFract = phaseEngineFract;
const elMix = (a, b, x) => a + (b - a) * x;
const elSine = (phase) => Math.sin(drumTau * phase);
const elEnv = drumEnvelope;
const elScale = (base, offset) => base * 2 ** (2 * offset);
const elBias = (base, offset) => offset < 0 ? base * (1 + offset) : elMix(base, 1, offset);
const elStep = (hz) => elClamp(hz * drumSeconds, .000001, .42);
const elPower = (x, curve) => curve ? x ** (2 ** (-2 * curve)) : x;
const elFold = (value, fold, step = 0) => {
  const wet = fold * Math.max(0, 1 - step * 4);
  return wet ? elMix(value, Math.sin(value * (1.57 + 8.5 * wet)), wet) : value;
};
const elPan = (value, position) => value * (1 - .5 * position * position);
const elWidth = (value, position) => value * position * .7;
const elWave = (wave, phase, step, pw = .5) => {
  if (wave === 0) return elSine(phase);
  if (wave < 4) {
    // Reuse the bandlimited FM tables when the phase is being modulated.
    const harmonics = Math.max(1, .41 / Math.max(.000001, step));
    const band = Math.min(8, 31 - Math.clz32(Math.floor(harmonics)));
    if (wave !== 3 || pw === .5) return phaseFmRead(phaseFmTables[wave][band], phase);
    return phaseEngineWave(3, phase, step, pw);
  }
  const s = elSine(phase);
  const tilt = Math.max(0, 1 - step * 5);
  if (wave === 4) return elFold(s, .55, step);
  if (wave === 5) return .75 * s + .25 * elSine(2 * phase) * tilt;
  if (wave === 6) return .72 * s + .28 * elSine(3 * phase) * tilt;
  return phaseEngineWave(3, phase, step, .27);
};
const elDirectWave = (wave, phase, step, pw = .5) => phaseEngineWave(wave, phase, step, pw);
const elAnalog = (wave, phase, step) => {
  const sine = elSine(phase);
  if (wave === 0) return sine;
  if (wave === 1) return .83 * sine + .17 * elSine(2 * phase) * Math.max(0, 1 - step * 3);
  if (wave === 2) return elDirectWave(1, phase, step);
  if (wave === 3) return .62 * sine - .38 * elDirectWave(2, phase, step);
  return elDirectWave(wave - 2, phase, step);
};
// Trapezoidal state-variable coefficients remain bounded while modulated.
const elFilterG = (hz) => Math.tan(Math.PI * elClamp(hz * drumSeconds, .00005, .435));

${elektronTonalDsp}
${elektronUtilityDsp}
${elektronDigitoneDsp}
${techKickDsp}
${riserDsp}
${acousticDsp}
${keysDsp}

// Plaits, Braids and Rings (mi-*.ts): each voice renders its module at the
// module's sample rate (see mi-host.ts).
/* ${MI_LICENSE} */
const miCore = (${createMiCore.toString()})(${JSON.stringify(MI_RESOURCES)});
const miHost = (${createMiHost.toString()})(miCore, (${createMiPlaits.toString()})(miCore),
  (${createMiBraids.toString()})(miCore), (${createMiRings.toString()})(miCore));
const elMutable = (family, machine) => ({
  prepare() {
    const { velocity, slot, table, tableKey } = this.o;
    if (table) phaseTableBank.set(tableKey, table);
    this.mi = new miHost.MiVoice(family, machine, this.p, { seed: this.seed, velocity, slot, table: phaseTableBank.get(tableKey) }, sampleRate);
  },
  update() { this.mi.update(this.hz, this.release < 0); },
  sample() {
    const value = this.mi.next();
    this.side = this.o.stereo ? this.mi.side : 0;
    return value;
  },
  done() { return this.mi.done; },
});

class PhaseElektronVoice extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {name:"frequency",minValue:0,maxValue:48000,defaultValue:130.81,automationRate:"a-rate"},
      {name:"pitch",minValue:-19200,maxValue:19200,defaultValue:0,automationRate:"a-rate"},
      {name:"transpose",minValue:-24,maxValue:24,defaultValue:0,automationRate:"k-rate"},
      {name:"active",minValue:0,maxValue:1,defaultValue:0,automationRate:"a-rate"},
      {name:"gate",minValue:0,maxValue:1,defaultValue:1,automationRate:"a-rate"},
      {name:"tempo",minValue:20,maxValue:300,defaultValue:120,automationRate:"k-rate"},
      ...elektronDescriptors[this.machineIndex],
    ];
  }

  constructor({ processorOptions: o }) {
    super();
    this.o = o;
    this.machine = o.machine;
    this.p = {};
    this.keys = ["frequency", "pitch", "tempo", ...o.keys];
    // The parameters with a value per frame in this block, and whether any
    // parameter differs from the last update.
    this.moving = [];
    this.changed = true;
    this.phase = new Float64Array(8);
    this.steps = new Float64Array(8);
    this.values = new Float64Array(8);
    this.last = new Float64Array(8);
    this.age = new Float64Array(8);
    this.rates = new Float64Array(8);
    this.ages = 0;
    this.low = new Float64Array(12);
    this.z = new Float64Array(12);
    this.weights = new Float64Array(8);
    this.c = {};
    this.frames = 0;
    this.release = -1;
    this.tail = 0;
    this.side = 0;
    this.seed = o.seed || 10399843;
    this.otherSeed = (this.seed ^ 82729579) || 317;
    this.disposed = false;
    this.dc = new Float64Array(2);
    this.dcIn = new Float64Array(2);
    this.dcFactor = 1 - drumPole(5);
    this.dsp = elMachines[this.machine];
    this.dsp.prepare?.call(this);
    this.port.onmessage = ({ data }) => {
      if (data === "dispose") {
        this.disposed = true;
        this.dsp.dispose?.call(this);
        this.port.close();
      } else if (data?.dropTwin) elTwinCache.delete(data.dropTwin);
      else if (data?.dropTable) phaseTableBank.delete(data.dropTable);
    };
  }

  step(i, advance = this.steps[i]) {
    this.phase[i] = elFract(this.phase[i] + advance);
  }

  white() {
    this.seed = drumRandom(this.seed);
    return drumWhite(this.seed);
  }

  otherWhite() {
    this.otherSeed = drumRandom(this.otherSeed);
    return drumWhite(this.otherSeed);
  }

  pole(i, value, alpha) {
    const low = this.low[i] + alpha * (value - this.low[i]);
    this.low[i] = low;
    return low;
  }

  filter(i, input, g, damping, high = false) {
    const band = (this.z[i] + g * (input - this.z[i + 1])) / (1 + g * (g + damping));
    const low = this.z[i + 1] + g * band;
    this.z[i] = 2 * band - this.z[i];
    this.z[i + 1] = 2 * low - this.z[i + 1];
    return high ? input - damping * band - low : low;
  }

  phaseReset(i, mode, frame, offset = 0) {
    this.phase[i] = elFract(offset + (mode === 2 ? .5 + .5 * this.white()
      : mode === 0 ? (currentFrame + frame) * this.steps[i] : 0));
  }

  // Takes over the parameters at frame i. Within a block only those with a
  // value per frame can change after the first time.
  read(parameters, i, first) {
    const p = this.p, moving = this.moving, keys = first ? this.keys : moving;
    let changed = false;
    if (first) moving.length = 0;
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k], values = parameters[key], varies = values.length > 1;
      const value = values[varies ? i : 0];
      if (first && varies) moving.push(key);
      if (p[key] !== value) { p[key] = value; changed = true; }
    }
    this.changed = changed;
    if (changed) this.hz = p.frequency * 2 ** (p.pitch / 1200);
  }

  write(i, channel, value, fade, ignoreDc) {
    if (ignoreDc) { channel[i] = value * fade; return; }
    const index = channel === this.left ? 0 : 1;
    const dc = value - this.dcIn[index] + this.dcFactor * this.dc[index];
    this.dcIn[index] = value;
    this.dc[index] = dc;
    channel[i] = dc * fade;
  }

  process(_inputs, outputs, parameters) {
    if (this.disposed) return false;
    const [left, right] = outputs[0];
    if (!left) return true;
    this.left = left;
    // Read once per block for the machines: an accessor, as sampleRate.
    this.block = currentFrame;
    const active = parameters.active;
    const gate = parameters.gate;
    if (active.length === 1 && active[0] === 0) {
      if (!this.frames) return true;
      // Stopped: pooled buffers go back before the processor is dropped.
      this.dsp.dispose?.call(this);
      return false;
    }
    let first = true;
    for (let i = 0; i < left.length; i++) {
      if (!active[active.length === 1 ? 0 : i]) continue;
      const time = this.frames * drumSeconds;
      if (gate[gate.length === 1 ? 0 : i] < .5 && this.release < 0) this.release = time;
      let output = 0;
      this.side = 0;
      if (!this.tail) {
        if (this.frames % 16 === 0) {
          this.read(parameters, i, first);
          first = false;
          this.dsp.update.call(this, time);
          if (!this.frames) this.dsp.start?.call(this, i);
          // Most machines leave the ages alone.
          let ages = this.rates.length;
          while (ages && !this.rates[ages - 1]) ages--;
          this.ages = ages;
        }
        if (!this.dsp.done?.call(this, time)) {
          output = this.dsp.sample.call(this, time);
          for (let j = 0; j < this.ages; j++) this.age[j] += this.rates[j];
        } else this.tail = 1;
      }
      const fade = .84 * (time < .00036 ? drumSmooth(time / .00036) : 1)
        * (this.tail ? Math.max(0, 1 - this.tail * drumSeconds / .012) : 1);
      if (!Number.isFinite(output)) output = 0;
      if (!Number.isFinite(this.side)) this.side = 0;
      this.write(i, left, output + this.side, fade, this.dsp.ignoreDc);
      if (right) this.write(i, right, output - this.side, fade, false);
      this.frames++;
      if (this.tail && ++this.tail * drumSeconds >= .012) {
        this.port.postMessage("ended");
        return false;
      }
    }
    return true;
  }
}
// One DSP per entry of ELEKTRON_MACHINE_LIST, in the same order as the descriptors.
const elMachines = ${JSON.stringify(ELEKTRON_MACHINE_LIST.map(({ engine, index }) => [engine, index]))}
  .map(([engine, index]) => engine === "tonal" ? elTonal[index] : engine === "utility" ? elUtility[index]
    : engine === "techKick" ? elTech : engine === "riser" ? elRiser : engine === "acoustic" ? elAcoustic : engine === "keys" ? elKeys : engine === "plaits" || engine === "braids" || engine === "rings" ? elMutable(engine, index)
    : elDigitone[engine]);
for (let machine = 0; machine < elektronDescriptors.length; machine++) {
  class PhaseElektronMachine extends PhaseElektronVoice {
    static get machineIndex() { return machine; }
  }
  registerProcessor("phase-elektron-" + machine, PhaseElektronMachine);
}
`;
