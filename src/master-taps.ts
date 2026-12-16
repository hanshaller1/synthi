/** Analysis taps on the master bus for the Master FX displays. They are
 * created on first use, connected only while a display reads them and never
 * built for an offline render. Gain reduction comes from the compressor's
 * and the limiter's own `reduction` value, so it needs no extra nodes. */
export type StereoTap = { source: AudioNode; splitter: ChannelSplitterNode; channels: [AnalyserNode, AnalyserNode] };
export type SpectrumTap = { source: AudioNode; analyser: AnalyserNode };
export type MasterTapPoints = {
  /** The track mix before the drive. */
  input: AudioNode;
  /** After drive, dry/wet and output trim, i.e. the EQ input. */
  drive: AudioNode;
  /** After the last EQ band. */
  eq: AudioNode;
  /** The compressor's input: EQ output and send returns. */
  compressorInput: AudioNode;
  /** After compressor, makeup and stereo width. */
  stereo: AudioNode;
  /** After the output limiter: what is heard. */
  output: AudioNode;
  /** The master compressor, native or sidechain detector (see MasterProcessor). */
  compressor: CompressorMeter;
  limiter: GainReduction;
};
/** Anything that reports its current gain reduction in dB (0 or below). */
export type GainReduction = { readonly reduction: number };
/** The master compressor. With a sidechain detector it also reports the
 * peak the detector hears (linear); the native compressor reports none. */
export type CompressorMeter = GainReduction & { readonly keyLevel?: number };
export class MasterTaps {
  readonly input: StereoTap;
  readonly drive: StereoTap;
  readonly stereo: StereoTap;
  readonly output: StereoTap;
  readonly preEq: SpectrumTap;
  readonly postEq: SpectrumTap;
  readonly compressorInput: StereoTap;
  readonly compressor: CompressorMeter;
  readonly limiter: GainReduction;
  private connected = false;
  private peakBuffer = new Float32Array(1024);
  constructor(readonly context: BaseAudioContext, points: MasterTapPoints) {
    const stereo = (source: AudioNode, size = 2048): StereoTap => {
      const splitter = context.createChannelSplitter(2);
      const channels: [AnalyserNode, AnalyserNode] = [context.createAnalyser(), context.createAnalyser()];
      channels.forEach((channel, index) => {
        channel.fftSize = size;
        splitter.connect(channel, index);
      });
      return { source, splitter, channels };
    };
    // The analyser sums both channels for its spectrum. 8192 points resolve
    // about 6 Hz per bin at 48 kHz, enough to separate the low octaves.
    const spectrum = (source: AudioNode): SpectrumTap => {
      const analyser = context.createAnalyser();
      analyser.fftSize = 8192;
      analyser.smoothingTimeConstant = 0.75;
      return { source, analyser };
    };
    this.input = stereo(points.input);
    this.drive = stereo(points.drive);
    this.stereo = stereo(points.stereo);
    this.compressorInput = stereo(points.compressorInput, 1024);
    this.output = stereo(points.output);
    this.preEq = spectrum(points.drive);
    this.postEq = spectrum(points.eq);
    this.compressor = points.compressor;
    this.limiter = points.limiter;
  }
  /** What the compressor's detector hears now, as a linear peak: the
   * sidechain detector's report, otherwise the peak of both channels at the
   * native compressor's input. */
  get compressorKey() {
    const key = this.compressor.keyLevel;
    if (key !== undefined) return key;
    let peak = 0;
    for (const channel of this.compressorInput.channels) {
      channel.getFloatTimeDomainData(this.peakBuffer);
      for (const sample of this.peakBuffer) peak = Math.max(peak, Math.abs(sample));
    }
    return peak;
  }
  private get links(): [AudioNode, AudioNode][] {
    return [
      ...[this.input, this.drive, this.compressorInput, this.stereo, this.output].map((tap): [AudioNode, AudioNode] => [tap.source, tap.splitter]),
      ...[this.preEq, this.postEq].map((tap): [AudioNode, AudioNode] => [tap.source, tap.analyser]),
    ];
  }
  connect() {
    if (this.connected) return;
    this.connected = true;
    for (const [source, tap] of this.links) source.connect(tap);
  }
  disconnect() {
    if (!this.connected) return;
    this.connected = false;
    for (const [source, tap] of this.links) try { source.disconnect(tap); } catch { /* Already detached. */ }
  }
  dispose() {
    this.disconnect();
    for (const tap of [this.input, this.drive, this.compressorInput, this.stereo, this.output]) {
      tap.splitter.disconnect();
      tap.channels.forEach((channel) => channel.disconnect());
    }
    this.preEq.analyser.disconnect();
    this.postEq.analyser.disconnect();
  }
}
