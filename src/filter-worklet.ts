import { filterMeterProcessor } from "./filter-meter";
import { limiterProcessor } from "./master-limiter";
import { fxProcessor } from "./fx-worklet";
import { modulationMeterProcessor } from "./modulation-meter";
import { modulationProcessor } from "./modulation-worklet";
import { engineProcessor } from "./engine-worklet";
import { drumDsp } from "./drum-dsp";
import { kickProcessor } from "./kick-worklet";
import { snareProcessor } from "./snare-worklet";
import { hatProcessor } from "./hat-worklet";
import { elektronProcessor } from "./elektron-worklet";
import { sampleProcessor } from "./sample-worklet";
import { recorderProcessor } from "./sample-recorder";
import { audioRecorderProcessor } from "./audio-recorder-worklet";
import { advancedFilterProcessor } from "./advanced-filter-worklet";
import { fmProcessor } from "./fm-worklet";
import { spectralProcessor } from "./spectral-worklet";
import { debugMeterProcessor } from "./debug-meter-worklet";
import { sidechainProcessor } from "./sidechain-worklet";
import { stripDynamicsProcessor } from "./strip-worklet";
type Context = AudioContext | OfflineAudioContext;
const modules = new WeakMap<Context, Promise<void>>();

// The scope's `sampleRate` is an accessor: every read calls into the browser
// and costs more than the arithmetic around it. Read once for the module, the
// processors that use it per sample run two to five times as fast.
const constants = "const sampleRate = globalThis.sampleRate;\n";

// Kept inline so the portable HTML and GitHub Pages need no extra worklet file.
// Processing the delay inside one processor avoids the render-quantum minimum
// delay of a cyclic DelayNode graph, which would detune a high-frequency comb.
const processor = String.raw`
class PhaseCombFilter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 2400, minValue: 0, maxValue: 22000, automationRate: 'a-rate' },
      { name: 'detune', defaultValue: 0, minValue: -9600, maxValue: 9600, automationRate: 'a-rate' },
      { name: 'feedback', defaultValue: 0.65, minValue: 0, maxValue: 0.98, automationRate: 'a-rate' },
      { name: 'damping', defaultValue: 8000, minValue: 0, maxValue: 22000, automationRate: 'k-rate' },
      { name: 'mix', defaultValue: 0.75, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'polarity', defaultValue: 1, minValue: -1, maxValue: 1, automationRate: 'k-rate' }
    ];
  }
  constructor() {
    super();
    let size = 1;
    while (size < sampleRate / 20 + 4) size *= 2;
    this.rings = [new Float32Array(size), new Float32Array(size)];
    this.low = [0, 0];
    this.mask = size - 1;
    this.position = 0;
    this.active = true;this.reporting=false;this.frames=0;
    this.port.onmessage = ({ data }) => {
      if(data?.type==='telemetry'){this.reporting=data.enabled;this.frames=0;}
      if (data === 'reset') {
        for (const ring of this.rings) ring.fill(0);
        this.low.fill(0);
        this.position = 0;
      }
      if (data === 'dispose') {
        this.active = false;
        this.port.close();
      }
    };
  }
  process(inputs, outputs, params) {
    const output = outputs[0];
    if (!this.active) return false;
    if (!output || !output.length) return true;
    const input = inputs[0] || [];
    const alpha = 1 - Math.exp(-2 * Math.PI * Math.max(100, Math.min(sampleRate * 0.45, params.damping[0])) / sampleRate);
    const sign = Math.max(-1, Math.min(1, params.polarity[0]));
    const frequency = params.frequency, feedback = params.feedback, mix = params.mix;let lastHz=0;
    for (let i = 0; i < output[0].length; i++) {
      const hz = Math.max(20, Math.min(sampleRate * 0.45, frequency[frequency.length === 1 ? 0 : i] * Math.pow(2, params.detune[params.detune.length === 1 ? 0 : i] / 1200)));
      lastHz=hz;
      const delay = sampleRate / hz;
      const whole = Math.floor(delay), fraction = delay - whole;
      const first = (this.position - whole) & this.mask, second = (first - 1) & this.mask;
      const g = Math.max(0, Math.min(0.98, feedback[feedback.length === 1 ? 0 : i]));
      const wet = Math.max(0, Math.min(1, mix[mix.length === 1 ? 0 : i]));
      for (let channel = 0; channel < output.length; channel++) {
        const slot = Math.min(channel, 1), ring = this.rings[slot];
        const source = input[channel] || input[0];
        const x = source && Number.isFinite(source[i]) ? source[i] : 0;
        const delayed = ring[first] + fraction * (ring[second] - ring[first]);
        const low = this.low[slot] + alpha * (delayed - this.low[slot]);
        this.low[slot] = Math.abs(low) < 1e-20 ? 0 : low;
        // Normalization and feedback below unity keep even moving resonances bounded.
        const y = (1 - g) * x + sign * g * this.low[slot];
        ring[this.position] = y;
        output[channel][i] = (1 - wet) * x + wet * y;
      }
      this.position = (this.position + 1) & this.mask;
    }
    this.frames+=output[0].length;
    if(this.reporting&&this.frames>=sampleRate/15){this.frames%=sampleRate/15;
      this.port.postMessage({time:(currentFrame+output[0].length-1)/sampleRate,frequencies:[lastHz],kind:'comb',mix:mix[mix.length===1?0:mix.length-1]});
    }
    return true;
  }
}
registerProcessor('phase-comb-filter', PhaseCombFilter);
`;

export function prepareFilterWorklet(context: Context): Promise<void> {
  const cached = modules.get(context);
  if (cached) return cached;
  // Classic and multimode filters still work in contexts without AudioWorklet.
  if (!context.audioWorklet) return Promise.resolve();
  const url = URL.createObjectURL(
    new Blob([constants, processor, spectralProcessor, fmProcessor, advancedFilterProcessor, engineProcessor, drumDsp, kickProcessor, snareProcessor, hatProcessor, elektronProcessor, sampleProcessor, fxProcessor, modulationProcessor, modulationMeterProcessor, filterMeterProcessor, limiterProcessor, sidechainProcessor, stripDynamicsProcessor, recorderProcessor, audioRecorderProcessor, debugMeterProcessor], { type: "text/javascript" }),
  );
  const pending = context.audioWorklet
    .addModule(url)
    .finally(() => URL.revokeObjectURL(url));
  modules.set(context, pending);
  void pending.catch(() => modules.delete(context));
  return pending;
}
