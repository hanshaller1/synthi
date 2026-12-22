import type { ReactNode } from "react";
import { Disclosure, EnvelopeGraph, Select, formatHz, formatTime, percent } from "./components";
import { ENGINE_DISCRETE, ENGINE_GROUPS, ENGINE_LABELS, ENGINE_OPTIONS, isDrumEngine } from "./engine-config";
import type { DrumEngine } from "./engine-config";
import { isElektronEngine } from "./elektron-config";
import type { ElektronEngine } from "./elektron-config";
import type { EngineParam } from "./engine-config";
import type { MidiTarget, Param, Patch } from "./model";
import { Tabs, roomyPanel } from "./machine-ui";

type Props = {
  patch: Patch;
  onParam: (key: Param, value: number) => void;
  onCheckpoint: () => void;
  onLearn: (key: MidiTarget) => void;
  knob: (key: Param, label: string, format?: (v: number) => string, log?: boolean, step?: number) => ReactNode;
};
// Shown elsewhere: Ring's modulator Hz sits in the source column, the bow has
// its own section, noise color belongs to the voice block of every engine and
// DA_VOICE's slice and take are chosen in the source column and by locks.
const primaryControls = new Set<EngineParam>(["ringModHz", "bowMode", "bowPressure", "bowSpeed", "noiseColor", "voiceSlice", "voiceTake"]);
const frequencyControls = new Set<EngineParam>(["bodyFrequency", "ringSidebandCutoff", "grainMotionRate"]);
const hints: Record<Exclude<Patch["engine"], "fm" | "physical" | DrumEngine | ElektronEngine>, string> = {
  subtractive: "Hard Sync setzt OSC 2 bei jedem Zyklus von OSC 1 zurück. Sync Amount erhöht die Slave-Frequenz. Pulse Width wirkt auf Square.",
  wavetable: "Table Spread verteilt die Positionen über Unison-Stimmen. Warp Amount steht oberhalb. Phase und Warp-Modus gelten ab dem nächsten Anschlag.",
  additive: "Acht Harmonic-Bänder steuern jeweils vier der 32 Partials. Spectral Decay ist die Abklingzeit der höchsten Obertöne; 0 schaltet es aus.",
  ring: "Ratio folgt der Note; Fixed Hz bleibt unabhängig von der gespielten Note. DC Bias verschiebt das Modulatorsignal. Hüllkurven gelten ab dem nächsten Anschlag.",
  granular: "Sync ersetzt Density durch das Taktraster. Freeze wiederholt die aktuelle Cloud mit ihren Positionen, Tonhöhen und Panorama-Werten. Änderungen greifen innerhalb des 150-ms-Planungsfensters.",
  sampler: "One-shot spielt den gewählten Slice unabhängig vom Loslassen zu Ende. Gate folgt der Taste; Loop wiederholt den Loop-Bereich. Duration wirkt im Time-Stretch-Modus unabhängig von der Tonhöhe. Starke Dehnungen können körnig klingen.",
  voice: "Ganze Ansage spielt alle Phrasen mit ihren Pausen. Slice pro Taste legt die Slices ab C3 auf die Tasten, Chromatisch spielt den gewählten Slice in der Tonhöhe der Taste. Take mode wechselt bei jedem Anschlag den Take oder wählt zufällig einen markierten. Playback, Loop und Stretch wirken wie beim Sampler auf den Slice.",
};
function format(key: EngineParam): (value: number) => string {
  if (/Attack|Release|Decay|Duration|Crossfade/.test(key) && key !== "ringPitchDepth") return (v) => v === 0 ? "Off" : formatTime(v);
  if (key === "bodyFrequency" || key === "ringModHz" || key === "ringSidebandCutoff") return (v) => v === 0 ? "Auto" : key === "ringSidebandCutoff" && v >= 17999 ? "Open" : formatHz(v);
  if (key === "bodyQ") return (v) => v === 0 ? "Auto" : v.toFixed(2);
  if (key === "sampleStretch") return (v) => `${v.toFixed(2)}×`;
  if (key === "sampleSlice") return (v) => `${Math.round(v) + 1}`;
  if (key === "sampleSlices") return (v) => `${Math.round(v)}`;
  if (key.endsWith("Phase")) return (v) => `${Math.round(v * 360)}°`;
  if (key === "subOctave") return (v) => `${v > 0 ? "+" : ""}${Math.round(v)} oct`;
  if (key === "ringPitchDepth") return (v) => `${v.toFixed(1)} st`;
  if (key === "addPartialDetune" || key === "addPartialDrift") return (v) => `${v.toFixed(1)} ct`;
  if (key === "grainMotionRate") return (v) => `${v.toFixed(2)} Hz`;
  if (key === "voiceStutter") return (v) => v < .005 ? "Off" : `${Math.round(v * 1000)} ms`;
  if (key === "voiceFit") return (v) => Math.round(v) ? `${Math.round(v)} Steps` : "Off";
  if (key === "voiceVocoderNote") return (v) => ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][Math.round(v) % 12] + (Math.floor(Math.round(v) / 12) - 1);
  return percent;
}
export default function EngineExtensions({ patch: p, onParam, onCheckpoint, onLearn, knob, lead }: Props & {
  /** A first tab from the source editor (Granular scatter controls). */
  lead?: { title: string; content: ReactNode };
}) {
  if (isDrumEngine(p.engine) || isElektronEngine(p.engine)) return null;
  const control = (key: EngineParam) => {
    const options = ENGINE_OPTIONS[key];
    const label = key === "pickHardness" && p.excitation !== "pick" ? "Attack hardness" : ENGINE_LABELS[key];
    if (options) return <div key={key} className="engine-choice"><span>{label}</span><Select label={label} parameterId={key} hasLockLabel value={p[key]} onLearn={() => onLearn(key)} onChange={(value) => { onCheckpoint(); onParam(key, +value); }}>{options.map((name, value) => <option key={value} value={value}>{name}</option>)}</Select></div>;
    return knob(key, label, format(key), frequencyControls.has(key) || undefined, ENGINE_DISCRETE.includes(key) ? 1 : undefined);
  };
  if (p.engine === "fm") return <Disclosure title="Sub Oscillator" className="engine-section">
    <SubOscillator knob={knob} control={control} level />
  </Disclosure>;
  if (p.engine === "physical") {
    const [strings, body] = ENGINE_GROUPS.physical;
    return <>
      <Disclosure title="Body / String" className="engine-section" initiallyOpen>
        <div className="knob-grid">
          {knob("bodySize", "Body")}
          {knob("pluckPosition", p.excitation === "pick" ? "Pick position" : "Attack position")}
          {knob("dispersion", "Dispersion")}
          {strings.keys.map(control)}
        </div>
      </Disclosure>
      <Disclosure title="Body Resonance" className="engine-section" initiallyOpen={roomyPanel()}>
        <div className="knob-grid">{body.keys.filter((key) => !primaryControls.has(key)).map(control)}</div>
        <p className="engine-hint">Auf Auto leiten sich Body Frequency und Q aus dem Body-Regler ab.</p>
      </Disclosure>
      {p.excitation === "bow" && <Disclosure title="Bow" className="engine-section" initiallyOpen>
        {control("bowMode")}
        {p.bowMode >= .5 && <div className="knob-grid">
          {control("bowPressure")}
          {control("bowSpeed")}
        </div>}
      </Disclosure>}
    </>;
  }
  const groups = ENGINE_GROUPS[p.engine];
  const hint = hints[p.engine];
  const panels = groups.map((group) => {
    const pitch = group.title === "Pitch" && p.engine === "ring", depth = group.title === "Depth" && p.engine === "ring";
    // Spectral blur works on the partials of the built-in wavetables.
    const keys = group.keys.filter((key) => !primaryControls.has(key) && !(key === "wtBlur" && p.wtTable));
    const options = keys.filter((key) => ENGINE_OPTIONS[key]);
    const knobs = keys.filter((key) => !ENGINE_OPTIONS[key]);
    const adsr = pitch ? knobs.slice(1) : knobs;
    return { title: group.title, content: <>
      {(pitch || depth) && <EnvelopeGraph kind="amp" parameterIds={pitch
        ? { attack: "ringPitchAttack", decay: "ringPitchDecay", sustain: "ringPitchSustain", release: "ringPitchRelease" }
        : { attack: "ringEnvAttack", decay: "ringEnvDecay", sustain: "ringEnvSustain", release: "ringEnvRelease" }} env={pitch
        ? { attack: p.ringPitchAttack, decay: p.ringPitchDecay, sustain: p.ringPitchSustain, release: p.ringPitchRelease }
        : { attack: p.ringEnvAttack, decay: p.ringEnvDecay, sustain: p.ringEnvSustain, release: p.ringEnvRelease }} />}
      {options.length > 0 && <div className="engine-options">{options.map(control)}</div>}
      {pitch && <div className="knob-grid">{control(knobs[0])}</div>}
      {adsr.length > 0 && <div className="knob-grid">{adsr.map(control)}</div>}
    </> };
  });
  // Deep engines show one group at a time; the sub oscillator also plays
  // under Wavetable, Additive and Ring.
  const tabbed = p.engine === "ring" || p.engine === "granular" || p.engine === "additive";
  const sub = p.engine === "wavetable" || p.engine === "additive" || p.engine === "ring" ? {
    title: tabbed ? "Sub Osc" : "Sub Oscillator",
    content: <SubOscillator knob={knob} control={control} level={p.engine !== "wavetable"} />,
  } : undefined;
  if (tabbed) return <div className="engine-section engine-tabs">
    <Tabs label="Engine-Bereich" tabs={[...(lead ? [lead] : []), ...panels, ...(sub ? [sub] : [])]} />
    <p className="engine-hint">{hint}</p>
  </div>;
  const all = sub ? [...panels, sub] : panels;
  return <>
    {all.map((panel, index) => <Disclosure title={panel.title} className="engine-section" key={panel.title} initiallyOpen={panel !== sub && (index === 0 || roomyPanel())}>
      {panel.content}
      {index === all.length - 1 && <p className="engine-hint">{hint}</p>}
    </Disclosure>)}
  </>;
}

/** Level (where the source column has none), waveform and octave of the sub oscillator. */
export function SubOscillator({ knob, control, level }: {
  knob: Props["knob"]; control: (key: EngineParam) => ReactNode; level: boolean;
}) {
  return <>
    <div className="engine-options">{control("subWave")}</div>
    <div className="knob-grid">
      {level && knob("sub", "Sub level")}
      {control("subOctave")}
    </div>
  </>;
}
