/** Reads Standard MIDI Files (.mid). Times are in quarter notes. */

export type MidiNote = { start: number; end: number; note: number; velocity: number };
/** The notes of one channel of a track. */
export type MidiPart = { name: string; drums: boolean; notes: MidiNote[] };
/** `bar`: quarter notes per bar; `end`: where the longest track is marked to end. */
export type MidiFile = { parts: MidiPart[]; bar: number; end: number };

type Channel = { notes: MidiNote[]; open: Map<number, MidiNote[]>; pedal: boolean; held: MidiNote[] };
const NOTE_OFF = 8, NOTE_ON = 9, CONTROL = 11, PROGRAM = 12, PRESSURE = 13;
const META = 0xff, SYSEX = 0xf0, SYSEX_END = 0xf7;
const TRACK_NAME = 0x03, TRACK_END = 0x2f, TIME_SIGNATURE = 0x58;
const SUSTAIN = 64;

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes).replace(/[\x00-\x1f\ufffd]/g, "").trim();

function readTrack(data: Uint8Array, quarter: number) {
  const channels = new Map<number, Channel>();
  let at = 0, tick = 0, running = 0, name = "", bar: number | undefined;
  const length = () => {
    let value = 0, byte: number;
    do { byte = data[at++] ?? 0; value = value * 128 + (byte & 127); } while (byte & 128);
    return value;
  };
  while (at < data.length) {
    tick += length();
    const message = data[at] & 128 ? data[at++] : running;
    if (message === META) {
      const type = data[at++], size = length(), body = data.subarray(at, at + size);
      at += size;
      if (type === TRACK_END) break;
      if (type === TRACK_NAME) name ||= text(body);
      // Down to 64ths: a damaged one would make bars without a length.
      if (type === TIME_SIGNATURE && body[0] && body[1] <= 6) bar ??= body[0] * 4 / 2 ** body[1];
      continue;
    }
    if (message === SYSEX || message === SYSEX_END) {
      const size = length();
      at += size;
      continue;
    }
    if (message < 128 || message > SYSEX) throw new Error("Die MIDI-Datei ist beschädigt.");
    running = message;
    const kind = message >> 4, first = data[at++], second = kind === PROGRAM || kind === PRESSURE ? 0 : data[at++];
    if (at > data.length) break;
    if (kind !== NOTE_ON && kind !== NOTE_OFF && (kind !== CONTROL || first !== SUSTAIN)) continue;
    const now = tick / quarter;
    let channel = channels.get(message & 15);
    if (!channel) channels.set(message & 15, channel = { notes: [], open: new Map(), pedal: false, held: [] });
    if (kind === CONTROL) {
      channel.pedal = second >= 64;
      if (channel.pedal) continue;
      for (const note of channel.held) note.end = now;
      channel.held = [];
    } else if (kind === NOTE_ON && second) {
      // Played again while the pedal holds it: the string starts anew.
      for (const note of channel.held) if (note.note === first) note.end = now;
      channel.held = channel.held.filter((note) => note.note !== first);
      const note = { start: now, end: Infinity, note: first, velocity: second / 127 };
      channel.notes.push(note);
      channel.open.set(first, [...(channel.open.get(first) ?? []), note]);
    } else {
      const note = channel.open.get(first)?.shift();
      if (note && channel.pedal) channel.held.push(note);
      else if (note) note.end = now;
    }
  }
  const end = tick / quarter;
  for (const { notes } of channels.values()) for (const note of notes) note.end = Math.min(note.end, end);
  return { name, bar, end, channels };
}

export function readMidi(data: Uint8Array): MidiFile {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (at: number) => String.fromCharCode(...data.subarray(at, at + 4));
  // Some programs wrap the file in a RIFF header.
  let head = 0;
  while (head < 64 && tag(head) !== "MThd") head++;
  if (tag(head) !== "MThd" || head + 14 > data.length) throw new Error("Das ist keine MIDI-Datei.");
  const quarter = view.getUint16(head + 12);
  if (!quarter || quarter & 0x8000) throw new Error("MIDI-Dateien mit SMPTE-Zeitbasis werden nicht unterstützt.");
  const file: MidiFile = { parts: [], bar: 0, end: 0 };
  for (let at = head + 8 + view.getUint32(head + 4); at + 8 <= data.length;) {
    const start = at + 8, isTrack = tag(at) === "MTrk";
    at = start + view.getUint32(at + 4);
    if (!isTrack) continue;
    const track = readTrack(data.subarray(start, at), quarter);
    file.bar ||= track.bar ?? 0;
    file.end = Math.max(file.end, track.end);
    const played = [...track.channels].filter(([, { notes }]) => notes.length);
    for (const [channel, { notes }] of played) {
      const number = `Kanal ${channel + 1}`;
      file.parts.push({ name: !track.name ? number : played.length > 1 ? `${track.name} · ${number}` : track.name, drums: channel === 9, notes });
    }
  }
  file.bar ||= 4;
  if (!file.parts.length) throw new Error("Die MIDI-Datei enthält keine Noten.");
  return file;
}
