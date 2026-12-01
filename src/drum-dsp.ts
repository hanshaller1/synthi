// Loaded by the kick and snare worklets after the oscillator helpers.
export const drumDsp = `
const drumTau = 2 * Math.PI;
const drumSeconds = 1 / sampleRate;
const drumMaxHz = .4 * sampleRate;
const drumExp = (t, seconds) => Math.exp(-t / seconds);
const drumRatio = (semitones) => 2 ** (semitones / 12);
const drumTime = (seconds, offset) => seconds * 2 ** (offset * 2);
const drumSmooth = (x) => x * x * (3 - 2 * x);
const drumPole = (hz) => 1 - drumExp(drumTau * Math.min(drumMaxHz, hz), sampleRate);
const drumDecayStep = (duration) => drumSeconds / Math.max(drumSeconds, duration);
const drumEnvelope = (progress) => {
  const level = Math.max(0, 1 - progress);
  return level * level * level * level;
};
const drumSweep = (base, depth, time, sweep, curve = 0) => {
  const progress = time / sweep;
  const contour = curve === 0 ? Math.exp(-progress) : Math.exp(-(progress ** (2 ** curve)));
  return Math.min(drumMaxHz, base * drumRatio(depth * contour));
};
const drumDrive = (x, amount) => {
  if (amount === 0) return x;
  amount = Math.min(1, amount);
  const gain = 1 + 8 * amount ** 2;
  const driven = Math.tanh(x * gain) / Math.tanh(gain);
  return x + (driven - x) * amount;
};
const drumTick = (time, duration, hz) => {
  if (time >= duration || hz >= drumMaxHz) return 0;
  const decay = 1 - time / duration;
  return Math.sin(drumTau * hz * time) * decay ** 3;
};
const drumRandom = (seed) => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  return seed ^ (seed << 5);
};
const drumWhite = (seed) => (seed >>> 0) / 2147483648 - 1;
const drumReadPcm = (values, position) => {
  const index = Math.floor(position);
  if (index >= values.length - 1) return 0;
  const a = values[index];
  return a + (values[index + 1] - a) * (position - index);
};
`;
