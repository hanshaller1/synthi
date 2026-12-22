const LIMIT = 0xffffffff, MAX_ENTRIES = 0xffff, UTF8 = 0x0800;
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

async function crc32(blob: Blob) {
  let crc = 0xffffffff;
  // Not every browser iterates a stream with for await.
  const reader = blob.stream().getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read())
    for (const byte of part.value) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

const tooBig = () => new Error("Die Sicherung überschreitet das ZIP-Limit von 4 GB oder 65.535 Einträgen.");
const invalid = () => new Error("Ungültige ZIP-Sicherung. Erlaubt sind unkomprimierte ZIP-Dateien mit dem Ordner PHASE.");
const buffer = (size: number) => new DataView(new ArrayBuffer(size));

export async function storedZip(entries: AsyncIterable<{ name: string; blob: Blob }>) {
  const files: BlobPart[] = [], central: BlobPart[] = [];
  let offset = 0, centralSize = 0, count = 0;
  for await (const { name, blob } of entries) {
    const path = encoder.encode(name);
    const localSize = 30 + path.length + blob.size, recordSize = 46 + path.length;
    if (++count > MAX_ENTRIES || path.length > 0xffff || offset + localSize + centralSize + recordSize + 22 > LIMIT) throw tooBig();
    const crc = await crc32(blob), local = buffer(30), record = buffer(46);
    local.setUint32(0, LOCAL, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, UTF8, true);
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, blob.size, true);
    local.setUint32(22, blob.size, true);
    local.setUint16(26, path.length, true);
    record.setUint32(0, CENTRAL, true);
    record.setUint16(4, 20, true);
    new Uint8Array(record.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26));
    record.setUint32(42, offset, true);
    files.push(local.buffer, path, blob);
    central.push(record.buffer, path);
    offset += localSize;
    centralSize += recordSize;
  }
  const end = buffer(22);
  end.setUint32(0, END, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...central, end.buffer], { type: "application/zip" });
}

export async function readStoredZip(zip: Blob) {
  if (zip.size > LIMIT) throw tooBig();
  const read = async (offset: number, length: number) => {
    if (offset + length > zip.size) throw invalid();
    return new DataView(await zip.slice(offset, offset + length).arrayBuffer());
  };
  const start = Math.max(0, zip.size - 22 - 0xffff);
  const tail = await read(start, zip.size - start);
  let end = tail.byteLength - 22;
  while (end >= 0 && (tail.getUint32(end, true) !== END || end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)) end--;
  if (end < 0 || tail.getUint32(end + 4, true) !== 0) throw invalid();
  const count = tail.getUint16(end + 10, true), centralSize = tail.getUint32(end + 12, true);
  const central = tail.getUint32(end + 16, true), centralEnd = start + end;
  if (count !== tail.getUint16(end + 8, true) || central + centralSize !== centralEnd) throw invalid();
  const entries = new Map<string, Blob>(), names = new Set<string>();
  const ranges: { start: number; end: number }[] = [];
  let offset = central;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > centralEnd) throw invalid();
    const record = await read(offset, 46);
    const flags = record.getUint16(8, true), crc = record.getUint32(16, true), size = record.getUint32(24, true);
    const length = record.getUint16(28, true), extra = record.getUint16(30, true), comment = record.getUint16(32, true);
    const localAt = record.getUint32(42, true), nameAt = offset + 46;
    if (record.getUint32(0, true) !== CENTRAL || record.getUint16(10, true) || flags & ~(UTF8 | 8) ||
      record.getUint32(20, true) !== size || record.getUint16(34, true) || localAt + 30 > central) throw invalid();
    offset = nameAt + length + extra + comment;
    if (offset > centralEnd) throw invalid();
    const path = await read(nameAt, length);
    let name: string;
    try { name = decoder.decode(path); } catch { throw invalid(); }
    if (!/^PHASE\/(?:[^/\\\x00-\x1f]+)?$/.test(name) || /\/\.{1,2}$/.test(name) || names.has(name.toLowerCase())) throw invalid();
    names.add(name.toLowerCase());
    const local = await read(localAt, 30), localName = localAt + 30;
    const data = localName + length + local.getUint16(28, true);
    if (local.getUint32(0, true) !== LOCAL || local.getUint16(6, true) !== flags ||
      local.getUint16(8, true) || local.getUint16(26, true) !== length || data + size > central ||
      (!(flags & 8) && (local.getUint32(14, true) !== crc || local.getUint32(18, true) !== size || local.getUint32(22, true) !== size))) throw invalid();
    const localPath = await read(localName, length);
    if (new Uint8Array(path.buffer).some((byte, index) => byte !== localPath.getUint8(index))) throw invalid();
    const blob = zip.slice(data, data + size);
    if (await crc32(blob) !== crc || (name === "PHASE/" && size)) throw invalid();
    ranges.push({ start: localAt, end: data + size });
    if (name !== "PHASE/") entries.set(name.slice(6), blob);
  }
  ranges.sort((a, b) => a.start - b.start);
  if (offset !== centralEnd || ranges.some((range, i) => i > 0 && range.start < ranges[i - 1].end)) throw invalid();
  return entries;
}

/** A file as a ZIP stores it; `inflate` unpacks a deflated one. */
export type PackedFile = { path: string; data: Uint8Array<ArrayBuffer>; deflated: boolean };
const unreadable = (reason: string) => new Error(`Das ZIP lässt sich nicht lesen: ${reason}.`);
/** Names without the UTF-8 flag come in the code page of the program that packed them. */
function entryName(bytes: Uint8Array) {
  let name: string;
  try { name = decoder.decode(bytes); } catch { name = new TextDecoder("windows-1252").decode(bytes); }
  return name.replaceAll("\\", "/");
}

/** Reads the wanted files (`limit`: up to this size) from a ZIP of any program,
 * unlike readStoredZip, which accepts only PHASE's own backups. */
export async function readPackedFiles(zip: Blob, wanted: (path: string) => boolean, limit: number): Promise<PackedFile[]> {
  // A window over the ZIP: packs hold thousands of tiny files side by side.
  let loaded = new Uint8Array(0), loadedAt = 0;
  const read = async (at: number, length: number) => {
    if (at < loadedAt || at + length > loadedAt + loaded.length) {
      loaded = new Uint8Array(await zip.slice(at, at + Math.max(length, 4 << 20)).arrayBuffer());
      loadedAt = at;
    }
    if (length > loaded.length - (at - loadedAt)) throw unreadable("Es ist unvollständig");
    return loaded.subarray(at - loadedAt, at - loadedAt + length);
  };
  const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, zip.size - 22 - 0xffff), tail = view(await read(start, zip.size - start));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw unreadable("Es ist beschädigt oder keine ZIP-Datei");
  const size = tail.getUint32(end + 12, true), central = tail.getUint32(end + 16, true);
  if (central === LIMIT) throw unreadable("Es ist zu groß. Bitte entpacken und den Ordner wählen");
  const directory = (await read(central, size)).slice(), records = view(directory);
  const found: { path: string; at: number; size: number; deflated: boolean }[] = [];
  for (let at = 0; at + 46 <= size && records.getUint32(at, true) === CENTRAL;) {
    const flags = records.getUint16(at + 8, true), method = records.getUint16(at + 10, true);
    const packed = records.getUint32(at + 20, true), length = records.getUint16(at + 28, true);
    const path = entryName(directory.subarray(at + 46, at + 46 + length));
    if (packed && Math.max(packed, records.getUint32(at + 24, true)) <= limit && wanted(path)) {
      if (flags & 1) throw unreadable("Es ist mit einem Passwort geschützt");
      if (method !== 0 && method !== 8) throw unreadable("Unbekannte Komprimierung. Bitte entpacken und den Ordner wählen");
      found.push({ path, at: records.getUint32(at + 42, true), size: packed, deflated: method === 8 });
    }
    at += 46 + length + records.getUint16(at + 30, true) + records.getUint16(at + 32, true);
  }
  found.sort((a, b) => a.at - b.at);
  const files: PackedFile[] = [];
  for (const { path, at, size, deflated } of found) {
    const local = view(await read(at, 30));
    if (local.getUint32(0, true) !== LOCAL) throw unreadable("Es ist beschädigt");
    const data = await read(at + 30 + local.getUint16(26, true) + local.getUint16(28, true), size);
    files.push({ path, data: data.slice(), deflated });
  }
  return files;
}

/** Unpacks deflated data of at most `limit` bytes. */
export async function inflate(data: Uint8Array<ArrayBuffer>, limit: number) {
  if (typeof DecompressionStream === "undefined") throw new Error("Dieser Browser kann ZIP-Dateien nicht entpacken. Bitte entpacken und den Ordner wählen.");
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > limit) { await reader.cancel(); throw unreadable("Eine Datei darin ist zu groß"); }
    parts.push(part.value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
