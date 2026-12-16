import { useCallback, useEffect, useState } from "react";
import { Select } from "./components";
import { rememberAudioLatency } from "./audio-timing";
import type { AudioLatencyHint } from "./audio-timing";

/** The audio output device. Chromium browsers route an AudioContext to any
 * output with setSinkId ("" is the system default); the DOM typings do not
 * know it yet. */
type SinkContext = AudioContext & { setSinkId?: (sinkId: string) => Promise<void>; sinkId?: unknown };
export const canChooseOutput = () =>
  typeof AudioContext !== "undefined" && typeof (AudioContext.prototype as SinkContext).setSinkId === "function";

/** A context that plays on the output `id` ("" is the system default) from
 * its start: switching it later with setSinkId, while it resumes and its
 * worklets load, makes the browser change devices mid-start, which can drop
 * out (Bluetooth in particular). A device the browser cannot open leaves
 * the system default: the constructor throws or, as the specification has
 * it, the context's sinkId later turns "" (see playsOn()). */
export function createAudioContext(mode: { id: string; latencyHint: AudioLatencyHint; fallback?: AudioContextLatencyCategory }, output: string) {
  const create = (latencyHint: AudioLatencyHint) => {
    if (output && canChooseOutput())
      try {
        return new AudioContext({ latencyHint, sinkId: output } as AudioContextOptions);
      } catch {
        /* Retry on the system default before giving up on the hint. */
      }
    return new AudioContext({ latencyHint });
  };
  let context: AudioContext, hint = mode.latencyHint;
  try {
    context = create(hint);
  } catch (error) {
    if (!mode.fallback) throw error;
    hint = mode.fallback;
    context = create(hint);
  }
  rememberAudioLatency(context, mode.id, hint, typeof mode.latencyHint === "number");
  return context;
}
/** Whether the context already plays on the output `id`. */
export const playsOn = (context: AudioContext, id: string) => (context as SinkContext).sinkId === id;

/** Sends the context to the output `id`; false if the device is not there
 * (unplugged) or the browser refuses it, and the context then keeps its
 * current output. */
export async function applyAudioOutput(context: AudioContext, id: string) {
  const sink = context as SinkContext;
  if (!sink.setSinkId || context.state === "closed") return !id;
  try {
    await sink.setSinkId(id);
    return true;
  } catch {
    return false;
  }
}

type Output = { id: string; label: string };
async function listOutputs(): Promise<Output[]> {
  const devices = await navigator.mediaDevices?.enumerateDevices?.() ?? [];
  // "default" and "communications" are aliases of real devices; without a
  // permission the browser lists outputs without id or name.
  return devices
    .filter((d) => d.kind === "audiooutput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
    .map((d) => ({ id: d.deviceId, label: d.label }));
}

/** The Audio Out row of the studio settings. */
export function AudioOutputSetting({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const supported = canChooseOutput();
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [asking, setAsking] = useState(false);
  const [denied, setDenied] = useState(false);
  const refresh = useCallback(() => {
    void listOutputs().then(setOutputs).catch(() => setOutputs([]));
  }, []);
  useEffect(() => {
    if (!supported) return;
    refresh();
    const devices = navigator.mediaDevices;
    devices?.addEventListener?.("devicechange", refresh);
    return () => devices?.removeEventListener?.("devicechange", refresh);
  }, [supported, refresh]);
  const named = outputs.some((output) => output.label);
  /** Chromium names (and offers) outputs only once a microphone is allowed:
   * ask once, end the stream at once, list again. */
  const reveal = async () => {
    setAsking(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const t of stream.getTracks()) t.stop();
      setDenied(false);
    } catch {
      setDenied(true);
    } finally {
      setAsking(false);
      refresh();
    }
  };
  const missing = value && !outputs.some((output) => output.id === value);
  const hint = !supported
    ? "Dieser Browser kann das Ausgabegerät nicht wechseln (Chrome oder Edge nötig). Es spielt der System-Standard."
    : denied
      ? "Ohne Mikrofon-Freigabe nennt der Browser keine Ausgabegeräte. Die Freigabe lässt sich im Schloss-Symbol der Adressleiste ändern."
      : !named
        ? "Der Browser zeigt Ausgabegeräte erst nach einer Mikrofon-Freigabe. Sie wird nur dafür kurz genutzt und sofort beendet."
        : "Wohin Synthi/Phase spielt: Interface, Kopfhörer oder ein virtuelles Kabel zu einer anderen Anwendung.";
  return <div className="toggle-row output-row">
    <span>
      <strong>Audio Out</strong>
      <small>{hint}</small>
    </span>
    {supported && <div className="output-options">
      <Select label="Audio-Ausgabegerät" value={value} onChange={onChange}>
        <option value="">System-Standard</option>
        {outputs.map((output, i) => <option key={output.id} value={output.id}>{output.label || `Ausgang ${i + 1}`}</option>)}
        {missing && <option value={value}>{named ? "Gewähltes Gerät (nicht verbunden)" : "Gewähltes Gerät"}</option>}
      </Select>
      {!named && <button type="button" className="small-button" disabled={asking} onClick={() => void reveal()}>
        {asking ? "Warte auf Freigabe …" : "Geräte anzeigen"}
      </button>}
    </div>}
  </div>;
}
