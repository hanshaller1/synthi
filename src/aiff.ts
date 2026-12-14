import { pcmWavHeader, WAV_HEADER_BYTES } from "./wav-header";

export function fourCC(view: DataView, offset: number) {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

export function aiffSampleRate(view: DataView, offset: number) {
  const exponent = view.getUint16(offset);
  if (exponent >= 0x7fff) return NaN;
  const mantissa = view.getUint32(offset + 2) + view.getUint32(offset + 6) / 2 ** 32;
  return mantissa * 2 ** ((exponent || 1) - 16383 - 31);
}

function floatWavHeader(view: DataView, rate: number, channels: number, frames: number) {
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  const align = channels * 4;
  text(0, "RIFF");
  view.setUint32(4, view.byteLength - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 18, true);
  view.setUint16(20, 3, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * align, true);
  view.setUint16(32, align, true);
  view.setUint16(34, 32, true);
  text(38, "fact");
  view.setUint32(42, 4, true);
  view.setUint32(46, frames, true);
  text(50, "data");
  view.setUint32(54, frames * align, true);
}

export function aiffToWav(bytes: ArrayBuffer): ArrayBuffer | undefined {
  const input = new DataView(bytes);
  if (input.byteLength < 12 || fourCC(input, 0) !== "FORM") return;
  const format = fourCC(input, 8);
  if (format !== "AIFF" && format !== "AIFC") return;
  const invalid = () => new Error("Die AIFF-Datei ist unvollständig oder ungültig.");
  const end = Math.min(input.byteLength, 8 + input.getUint32(4));
  let channels = 0, frames = 0, bits = 0, rate = 0, start = 0, available = 0, compression = "NONE";
  for (let chunk = 12; chunk + 8 <= end;) {
    const type = fourCC(input, chunk), size = input.getUint32(chunk + 4), body = chunk + 8;
    const length = Math.min(size, end - body);
    if (type === "COMM") {
      if (length < (format === "AIFC" ? 22 : 18)) throw invalid();
      channels = input.getUint16(body);
      frames = input.getUint32(body + 2);
      bits = input.getUint16(body + 6);
      rate = Math.round(aiffSampleRate(input, body + 8));
      if (format === "AIFC") compression = fourCC(input, body + 18);
    } else if (type === "SSND" && length >= 8) {
      start = body + 8 + input.getUint32(body);
      available = Math.max(0, body + length - start);
    }
    if (channels && start) break;
    chunk = body + size + (size & 1);
  }
  const floatBits = compression === "fl32" || compression === "FL32" ? 32 :
    compression === "fl64" || compression === "FL64" ? 64 : 0;
  const raw = compression === "raw ";
  const little = compression === "sowt";
  if (!floatBits && !raw && !little && !["NONE", "twos", "in24", "in32"].includes(compression)) {
    throw new Error(`Diese AIFF-Variante (${compression}) wird nicht unterstützt.`);
  }
  const sourceBits = floatBits || (raw ? 8 : compression === "in24" ? 24 : compression === "in32" ? 32 : bits);
  if (channels < 1 || channels > 8 || !Number.isFinite(rate) || rate < 1 || !start ||
      (!floatBits && ![8, 12, 16, 20, 24, 32].includes(sourceBits))) throw invalid();
  const sourceBytes = Math.ceil(sourceBits / 8);
  const outputBits = sourceBits <= 16 ? 16 : sourceBits <= 24 ? 24 : 32;
  const outputBytes = outputBits / 8;
  const header = outputBits === 32 ? 58 : WAV_HEADER_BYTES;
  frames = Math.min(frames, Math.floor(available / (sourceBytes * channels)));
  const dataBytes = frames * channels * outputBytes;
  const pad = dataBytes & 1;
  if (header + dataBytes + pad - 8 > 0xffffffff || rate * channels * outputBytes > 0xffffffff) throw invalid();
  const result = new ArrayBuffer(header + dataBytes + pad), output = new DataView(result);
  if (outputBits === 32) floatWavHeader(output, rate, channels, frames);
  else {
    pcmWavHeader(output, rate, channels, outputBits, dataBytes);
    if (pad) output.setUint32(4, result.byteLength - 8, true);
  }
  const mask = -1 << (sourceBytes * 8 - sourceBits);
  for (let src = start, dst = header; dst < header + dataBytes; src += sourceBytes, dst += outputBytes) {
    if (outputBits === 16) {
      const sample = sourceBytes === 2 ? input.getInt16(src, little) : (raw ? input.getUint8(src) - 128 : input.getInt8(src)) << 8;
      output.setInt16(dst, sample & mask, true);
    } else if (outputBits === 24) {
      output.setUint8(dst, input.getUint8(little ? src : src + 2) & mask);
      output.setUint8(dst + 1, input.getUint8(src + 1));
      output.setUint8(dst + 2, input.getUint8(little ? src + 2 : src));
    } else {
      const sample = floatBits === 64 ? input.getFloat64(src) : floatBits === 32 ? input.getFloat32(src) : input.getInt32(src, little) / 2 ** 31;
      output.setFloat32(dst, sample, true);
    }
  }
  return result;
}
