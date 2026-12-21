import type { MasterFx } from "./model";
type Context = AudioContext | OfflineAudioContext;

/** True-peak lookahead limiter for the master output, stereo linked.
 *
 * Peaks between samples are estimated with a 4x polyphase interpolator (8
 * windowed-sinc taps per phase). For every sample the limiter needs the gain
 * ceiling / peak; a minimum over the lookahead window holds it, a one-pole
 * release lets it rise again, and a moving average over the same window
 * smooths the attack. The average of values that each lie at or below the
 * needed gain of the oldest sample in the window stays at or below it, so the
 * audio, delayed by the window, never exceeds the ceiling. A final clamp only
 * catches the interpolator's estimate error. */
export const limiterProcessor = `
class PhaseMasterLimiter extends AudioWorkletProcessor {
  static get parameterDescriptors(){return [
    {name:'ceiling',defaultValue:-1,minValue:-24,maxValue:0,automationRate:'k-rate'},
    {name:'release',defaultValue:.12,minValue:.005,maxValue:2,automationRate:'k-rate'},
  ];}
  constructor(options){
    super();
    this.report=!!options.processorOptions?.report;this.active=true;
    const L=this.size=Math.max(16,Math.round(sampleRate*.0015));
    this.phases=[.25,.5,.75].map(f=>{const h=new Float64Array(8);let sum=0;
      for(let j=0;j<8;j++){const t=f-(j-3),s=Math.abs(t)<1e-9?1:Math.sin(Math.PI*t)/(Math.PI*t);h[j]=s*(.5+.5*Math.cos(Math.PI*t/4));sum+=h[j];}
      for(let j=0;j<8;j++)h[j]/=sum;return h;});
    // The last 8 input samples per channel; the peak belongs to the sample 4 back.
    this.history=[new Float64Array(8),new Float64Array(8)];this.at=0;
    this.needed=new Float64Array(L).fill(1);this.smooth=new Float64Array(L).fill(1);this.slot=0;this.sum=L;this.released=1;this.least=1;
    // Audio waits for the interpolator (4) and the window (L-1).
    this.delay=L+3;let n=1;while(n<=this.delay)n*=2;this.mask=n-1;this.audio=[new Float32Array(n),new Float32Array(n)];this.write=0;
    this.lowest=1;this.counted=0;this.interval=Math.round(sampleRate/30);
    this.port.onmessage=({data})=>{if(data==='dispose'){this.active=false;this.port.close();}};
  }
  process(inputs,outputs,parameters){
    if(!this.active)return false;
    const input=inputs[0],out=outputs[0],frames=out[0].length,L=this.size;
    const ceiling=Math.pow(10,parameters.ceiling[0]/20),fall=Math.exp(-1/(Math.max(.005,parameters.release[0])*sampleRate));
    const left=input[0],right=input[1]??input[0];
    for(let i=0;i<frames;i++){
      let a=left?left[i]:0,b=right?right[i]:0;
      if(!Number.isFinite(a))a=0;if(!Number.isFinite(b))b=0;
      const at=this.at=(this.at+1)&7;this.history[0][at]=a;this.history[1][at]=b;
      let peak=0;
      for(let c=0;c<2;c++){
        const x=this.history[c];peak=Math.max(peak,Math.abs(x[(at+4)&7]));
        for(const h of this.phases){let y=0;for(let j=0;j<8;j++)y+=h[j]*x[(at+1+j)&7];peak=Math.max(peak,Math.abs(y));}
      }
      // The lowest gain in the window; searched only when that one leaves it.
      const need=peak>ceiling?ceiling/peak:1,gone=this.needed[this.slot];this.needed[this.slot]=need;
      if(need<=this.least)this.least=need;
      else if(gone===this.least){let least=1;for(let j=0;j<L;j++)if(this.needed[j]<least)least=this.needed[j];this.least=least;}
      const held=this.least;
      this.released=held<this.released?held:held-(held-this.released)*fall;
      this.sum+=this.released-this.smooth[this.slot];this.smooth[this.slot]=this.released;
      this.slot=(this.slot+1)%L;
      if(this.slot===0){let s=0;for(let j=0;j<L;j++)s+=this.smooth[j];this.sum=s;}
      const gain=Math.min(1,this.sum/L);
      const w=this.write=(this.write+1)&this.mask;this.audio[0][w]=a;this.audio[1][w]=b;
      const r=(w-this.delay)&this.mask;
      out[0][i]=Math.max(-ceiling,Math.min(ceiling,this.audio[0][r]*gain));
      if(out[1])out[1][i]=Math.max(-ceiling,Math.min(ceiling,this.audio[1][r]*gain));
      if(gain<this.lowest)this.lowest=gain;
    }
    if(this.report&&(this.counted+=frames)>=this.interval){this.counted=0;this.port.postMessage(20*Math.log10(Math.max(1e-6,this.lowest)));this.lowest=1;}
    return true;
  }
}
registerProcessor('phase-master-limiter',PhaseMasterLimiter);
`;

/** Frames the limiter delays the audio: its window plus the interpolator's
 * 3 samples. */
const limiterDelay = (rate: number) => Math.max(16, Math.round(rate * .0015)) + 3;

/** The limiter as a single node with its ceiling at 0 dBFS: it only acts on
 * what would clip. For sample tools, live and offline; the worklet module must
 * be loaded (prepareFilterWorklet). */
export function createPeakLimiter(c: BaseAudioContext) {
  const node = new AudioWorkletNode(c, "phase-master-limiter", {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
    channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers",
    parameterData: { ceiling: 0 },
  });
  return { node, latency: limiterDelay(c.sampleRate), dispose() { node.port.postMessage("dispose"); node.disconnect(); } };
}

/** The output limiter after the master gain. Once the worklet module is
 * loaded the true-peak limiter replaces the former DynamicsCompressor, which
 * stays, with its fixed settings, where AudioWorklet is missing. Its bypass
 * crossfades to the unprocessed signal, without the limiter's gain. */
export class MasterLimiter {
  /** Takes the master gain. */
  readonly input: GainNode;
  readonly output: GainNode;
  /** The limiter's input gain, in front of the limiter. */
  private gain: GainNode;
  private wet: GainNode;
  private dry: GainNode;
  /** Delays the bypass path by the worklet's latency, see upgrade(). */
  private dryDelay: DelayNode;
  private compressor: DynamicsCompressorNode;
  private worklet?: AudioWorkletNode;
  private peakReduction = 0;
  private settings?: MasterFx;
  private disposed = false;
  constructor(private c: Context) {
    this.input = c.createGain();
    this.output = c.createGain();
    this.gain = c.createGain();
    this.wet = c.createGain();
    this.dry = c.createGain();
    this.dry.gain.value = 0;
    const compressor = this.compressor = c.createDynamicsCompressor();
    compressor.threshold.value = -8;
    compressor.knee.value = 6;
    compressor.ratio.value = 16;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.15;
    this.input.connect(this.gain).connect(compressor).connect(this.wet).connect(this.output);
    this.dryDelay = c.createDelay(0.01);
    this.dryDelay.delayTime.value = 0;
    this.input.connect(this.dryDelay).connect(this.dry).connect(this.output);
  }
  /** Current gain reduction in dB (0 or below), for the level display; none
   * while bypassed. */
  get reduction() {
    if (this.settings && !this.settings.limiterEnabled) return 0;
    return this.worklet ? this.peakReduction : this.compressor.reduction;
  }
  upgrade() {
    if (this.worklet || this.disposed || !this.c.audioWorklet) return;
    let node: AudioWorkletNode;
    try {
      node = new AudioWorkletNode(this.c, "phase-master-limiter", {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers",
        processorOptions: { report: !("startRendering" in this.c) },
      });
    } catch {
      return;
    }
    node.port.onmessage = ({ data }) => { this.peakReduction = data; };
    this.gain.disconnect();
    this.compressor.disconnect();
    this.gain.connect(node).connect(this.wet);
    // The bypass crossfade must not mix the signal with a copy 1.5 ms later
    // (a comb filter while it fades): the dry path waits as long as the
    // worklet.
    this.dryDelay.delayTime.setValueAtTime(limiterDelay(this.c.sampleRate) / this.c.sampleRate, this.c.currentTime);
    this.worklet = node;
    if (this.settings) this.apply(this.settings, true);
  }
  update(p: MasterFx) {
    // The first settings apply at once, so an export starts with them.
    this.apply(p, !this.settings);
    this.settings = p;
  }
  private apply(p: MasterFx, now: boolean) {
    const time = this.c.currentTime;
    const set = (param: AudioParam, value: number) => {
      if (now) param.setValueAtTime(value, time);
      else param.setTargetAtTime(value, time, 0.02);
    };
    set(this.wet.gain, p.limiterEnabled ? 1 : 0);
    set(this.dry.gain, p.limiterEnabled ? 0 : 1);
    // The fallback compressor keeps its fixed settings and unity gain.
    const node = this.worklet;
    if (!node) return;
    set(this.gain.gain, 10 ** (p.limiterGain / 20));
    set(node.parameters.get("ceiling")!, p.limiterCeiling);
    set(node.parameters.get("release")!, p.limiterRelease);
  }
  dispose() {
    this.disposed = true;
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.port.postMessage("dispose");
      this.worklet.disconnect();
    }
    for (const node of [this.input, this.gain, this.compressor, this.wet, this.dryDelay, this.dry, this.output]) node.disconnect();
  }
}
