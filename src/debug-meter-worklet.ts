/* Debug meter (see debug-monitor.ts): measures one stereo signal sample by
   sample and reports every 250 ms what a click or a crackle leaves in it:

   - peak and RMS, and samples above 0 dBFS (overs);
   - jumps: a second difference |x[n] − 2x[n−1] + x[n−2]| that is at least
     0.05 and four times the largest one of the last 50 ms. Steady waveforms
     (a saw's edge every period) set that reference themselves; a
     discontinuity (a cut, a dropout, a voice stolen without fade) exceeds
     it. A hard note onset from silence counts too;
   - NaN or infinite samples, and the DC offset.

   It is built only while debug is on and stops on "stop". */
export const debugMeterProcessor = `
class PhaseDebugMeter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = true;
    this.history = [new Float64Array(2), new Float64Array(2)];
    this.reference = new Float64Array(2);
    this.decay = Math.exp(-1 / (0.05 * sampleRate));
    this.period = Math.round(0.25 * sampleRate);
    this.frames = 0;
    this.clear();
    this.port.onmessage = ({ data }) => { if (data === "stop") this.active = false; };
  }
  clear() { this.peak = 0; this.overs = 0; this.jumps = 0; this.jumpMax = 0; this.nan = 0; this.sum = 0; this.dc = 0; this.count = 0; }
  process(inputs) {
    if (!this.active) return false;
    const input = inputs[0];
    const channels = input ? Math.min(2, input.length) : 0;
    for (let c = 0; c < channels; c++) {
      const data = input[c], last = this.history[c];
      let reference = this.reference[c];
      for (let i = 0; i < data.length; i++) {
        const x = data[i];
        if (!Number.isFinite(x)) { this.nan++; continue; }
        const a = x < 0 ? -x : x;
        if (a > this.peak) this.peak = a;
        if (a > 1) this.overs++;
        this.sum += x * x;
        this.dc += x;
        this.count++;
        const d = x - 2 * last[1] + last[0], jump = d < 0 ? -d : d;
        if (jump > .05 && jump > 4 * reference) {
          this.jumps++;
          if (jump > this.jumpMax) this.jumpMax = jump;
        }
        reference = Math.max(jump, reference * this.decay);
        last[0] = last[1];
        last[1] = x;
      }
      this.reference[c] = reference;
    }
    this.frames += input && input[0] ? input[0].length : 128;
    if (this.frames >= this.period) {
      this.frames = 0;
      const n = Math.max(1, this.count);
      this.port.postMessage({ peak: this.peak, rms: Math.sqrt(this.sum / n), overs: this.overs, jumps: this.jumps,
        jumpMax: this.jumpMax, nan: this.nan, dc: this.dc / n, time: currentTime });
      this.clear();
    }
    return true;
  }
}
registerProcessor("phase-debug-meter", PhaseDebugMeter);
`;
