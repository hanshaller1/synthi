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
  /** After compressor, makeup and stereo width. */
  stereo: AudioNode;
  /** After the output limiter: what is heard. */
  output: AudioNode;
  /** The master compressor, native or sidechain detector (see MasterProcessor). */
  compressor: GainReduction;
  limiter: GainReduction;
};
/** Anything that reports its current gain reduction in dB (0 or below). */
export type GainReduction = { readonly reduction: number };
export class MasterTaps {
  readonly input: StereoTap;
  readonly drive: StereoTap;
  readonly stereo: StereoTap;
  readonly output: StereoTap;
  readonly preEq: SpectrumTap;
  readonly postEq: SpectrumTap;
  readonly compressor: GainReduction;
  readonly limiter: GainReduction;
  private connected = false;
  constructor(readonly context: BaseAudioContext, points: MasterTapPoints) {
    const stereo = (source: AudioNode): StereoTap => {
      const splitter = context.createChannelSplitter(2);
      const channels: [AnalyserNode, AnalyserNode] = [context.createAnalyser(), context.createAnalyser()];
      channels.forEach((channel, index) => {
        channel.fftSize = 2048;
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
    this.output = stereo(points.output);
    this.preEq = spectrum(points.drive);
    this.postEq = spectrum(points.eq);
    this.compressor = points.compressor;
    this.limiter = points.limiter;
  }
  private get links(): [AudioNode, AudioNode][] {
    return [
      ...[this.input, this.drive, this.stereo, this.output].map((tap): [AudioNode, AudioNode] => [tap.source, tap.splitter]),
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
    for (const tap of [this.input, this.drive, this.stereo, this.output]) {
      tap.splitter.disconnect();
      tap.channels.forEach((channel) => channel.disconnect());
    }
    this.preEq.analyser.disconnect();
    this.postEq.analyser.disconnect();
  }
}
