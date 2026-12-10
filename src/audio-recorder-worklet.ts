// The graph supplies stereo (including Web Audio's mono upmix). The output
// stays silent. The pool bounds traffic even when the writer or UI stalls.
export const audioRecorderProcessor = `
class PhaseAudioRecorder extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.blockFrames = Math.ceil(sampleRate / 4);
    this.pool = Array.from({ length: 8 }, () => new ArrayBuffer(this.blockFrames * 8));
    this.block = null;
    this.used = 0;
    this.frames = 0;
    this.limit = processorOptions.limit;
    this.start = undefined;
    this.stop = Infinity;
    this.done = false;
    this.port.onmessage = ({ data }) => {
      if (data.type === "recycle") this.pool.push(data.buffer);
      else if (data.type === "start") this.start = data.frame;
      else if (data.type === "stop") this.stop = data.frame;
    };
  }
  send() {
    if (!this.used) return;
    const buffer = this.block.buffer;
    this.port.postMessage({ type: "block", buffer, frames: this.used }, [buffer]);
    this.block = null;
    this.used = 0;
  }
  finish(reason) {
    this.done = true;
    const frames = typeof this.start === "number"
      ? Math.min(this.frames, Math.max(0, this.stop - this.start))
      : 0;
    this.send();
    this.port.postMessage({ type: "end", reason, frames });
    this.port.onmessage = null;
    return false;
  }
  process(inputs, outputs) {
    if (this.done) return false;
    const length = outputs[0][0].length;
    if (this.start === null) this.start = currentFrame;
    if (this.start === undefined || this.stop <= this.start)
      return this.stop <= currentFrame ? this.finish("stopped") : true;
    if (currentFrame + length <= this.start) return true;
    if (!this.frames) {
      if (currentFrame > this.start) return this.finish("late");
      this.port.postMessage({ type: "started" });
    }
    const [left, right] = inputs[0];
    const end = Math.min(length, this.stop - currentFrame);
    for (let i = Math.max(0, this.start - currentFrame); i < end; i++) {
      if (!this.block) {
        const buffer = this.pool.pop();
        if (!buffer) return this.finish("overload");
        this.block = new Float32Array(buffer);
      }
      this.block[this.used * 2] = left?.[i] ?? 0;
      this.block[this.used * 2 + 1] = right?.[i] ?? 0;
      this.used++;
      this.frames++;
      if (this.used === this.blockFrames) this.send();
      if (this.frames >= this.limit) return this.finish("limit");
    }
    return this.stop <= currentFrame + length ? this.finish("stopped") : true;
  }
}
registerProcessor("phase-audio-recorder", PhaseAudioRecorder);
`;
