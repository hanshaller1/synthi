import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { Upload } from "lucide-react";
import { Disclosure, Select } from "./components";
import { ChoiceCell, GroupBlock, ParamGrid, Tabs, roomyPanel } from "./machine-ui";
import type { Cell, Group, MachineEditor, Section } from "./machine-ui";
import { TECH_KICK_SPEC } from "./machine-layouts";
import {
  TECH_DESIGNS, TECH_IMPORTED_INDEX, TECH_KICK_VOICE, TECH_LAYERS, TECH_LAYER_KEYS, TECH_SAMPLE_MAX_SECONDS, TK_CONTROLS,
  matchingTechDesign, techDesignValues, techDriveHeadroom, techKickLength, techLayerAudible, techMaterialModes, techSampleSeconds,
} from "./tech-kick";
import type { TechKickParam, TechLayer } from "./tech-kick";
import { TECH_SAMPLES, techSampleData } from "./tech-kick-samples";
import { prepareFilterWorklet } from "./filter-worklet";
import { EngineSource } from "./engine-worklet";
import { decodeSample } from "./audio";
import { midiHz } from "./model";
import type { Patch } from "./model";
import type { SampleSlot } from "./elektron-config";

/* Tech Kick rack: column 01 shows the layer timeline, the sound designs, the
   layer mixer and the drive macros; the Character column the rendered
   waveform above the controls of the selected layer. */

export type TechKickProps = MachineEditor & {
  onSample: (file: File, slot?: SampleSlot) => void;
  onPatch?: (values: Partial<Patch>) => void;
  tempo?: number;
};

/* The selected layer is shared by the mixer (column 01) and the tabs of the
   Character column. Tabs 0–3 are the layers, tab 4 is the drive chain. */
let selectedTab = 0;
const tabListeners = new Set<() => void>();
const setSelectedTab = (index: number) => {
  selectedTab = index;
  for (const listener of tabListeners) listener();
};
const subscribeTab = (listener: () => void) => {
  tabListeners.add(listener);
  return () => { tabListeners.delete(listener); };
};
const useSelectedTab = () => useSyncExternalStore(subscribeTab, () => selectedTab, () => selectedTab);

const T60 = 6.907755;
/** Displayed until −40 dB, as far as a decay is still clearly visible. */
const VISIBLE = 40 / 60;
const LAYER_CLASS: Record<TechLayer, string> = { Kick: "kick", Material: "material", Sample: "sample", Noise: "noise" };
const smooth = (x: number) => x * x * (3 - 2 * x);

/** Peak envelope of a factory sample in 2 ms bins, for the timeline. */
const sampleEnvelopes = new Map<string, Float32Array>();
function factoryEnvelope(id: string) {
  const cached = sampleEnvelopes.get(id);
  if (cached) return cached;
  const rate = 8000, bin = 16;
  const data = techSampleData(id, rate);
  const envelope = new Float32Array(Math.ceil(data.length / bin));
  for (let i = 0; i < data.length; i++) envelope[Math.floor(i / bin)] = Math.max(envelope[Math.floor(i / bin)], Math.abs(data[i]) / .9);
  sampleEnvelopes.set(id, envelope);
  return envelope;
}

type Lane = { layer: TechLayer; level: number; audible: boolean; start: number; end: number; value: (t: number) => number };
/** Schematic envelope of each layer, computed from the same formulas as the voice. */
function lanes(p: Patch): Lane[] {
  const lane = (layer: TechLayer, start: number, end: number, value: (t: number) => number): Lane =>
    ({ layer, level: p[TECH_LAYER_KEYS[layer].level], audible: techLayerAudible(p, layer), start, end, value });
  const modes = techMaterialModes(p.tkMaterial, p.tkSize, p.tkDamping, p.tkHardness);
  const total = modes.reduce((sum, mode) => sum + mode.gain, 0) || 1;
  const longest = Math.max(...modes.map((mode) => mode.t60));
  const choice = Math.round(p.tkSample);
  const factory = choice < TECH_IMPORTED_INDEX ? factoryEnvelope(TECH_SAMPLES[choice].id) : undefined;
  const seconds = techSampleSeconds(p);
  const rate = 2 ** (p.tkSampleTune / 12);
  const region = Math.max(0, p.tkSampleEnd - p.tkSampleStart);
  const play = Math.min(TECH_SAMPLE_MAX_SECONDS, seconds * region / rate);
  const list = [
    lane("Kick", 0, p.tkKickHold + p.tkKickDecay * VISIBLE,
      (t) => t < p.tkKickHold ? 1 : Math.exp(-T60 * (t - p.tkKickHold) / p.tkKickDecay)),
    lane("Material", 0, .004 + longest * VISIBLE,
      (t) => modes.reduce((sum, mode) => sum + mode.gain * Math.exp(-T60 * t / mode.t60), 0) / total),
    lane("Sample", p.tkSampleOffset, p.tkSampleOffset + play, (t) => {
      const age = t - p.tkSampleOffset;
      if (age < 0 || age > play) return 0;
      const fade = (p.tkSampleFadeIn > 0 ? smooth(Math.min(1, age / p.tkSampleFadeIn)) : 1)
        * smooth(Math.min(1, (play - age) / Math.max(.0005, p.tkSampleFadeOut)));
      if (!factory) return fade;
      const position = (p.tkSampleStart * seconds + age * rate) * 8000 / 16;
      return fade * (factory[Math.min(factory.length - 1, Math.floor(position))] ?? 0);
    }),
    lane("Noise", p.tkNoiseDelay, p.tkNoiseDelay + p.tkNoiseAttack + p.tkNoiseDecay * VISIBLE, (t) => {
      const age = t - p.tkNoiseDelay;
      if (age < 0) return 0;
      return age < p.tkNoiseAttack ? smooth(age / p.tkNoiseAttack) : Math.exp(-T60 * (age - p.tkNoiseAttack) / p.tkNoiseDecay);
    }),
  ];
  // The drive lifts the quiet end of each decay: the sent share passes the
  // first clip stage (tanh) with the drive amount at that moment. Of the
  // kick, Sub protect keeps most of the energy out of it.
  const amount = (t: number) => p.tkDrive + (p.tkTailDrive - p.tkDrive) * (1 - Math.exp(-t / p.tkTailTime));
  const stretch = techDriveHeadroom(p.tkDrive, p.tkTailDrive, p.tkOutput);
  return list.map((entry) => {
    const send = p[TECH_LAYER_KEYS[entry.layer].send] * (entry.layer === "Kick" ? 1 - p.tkSubProtect : 1);
    const value = (t: number) => {
      const env = entry.value(t), gain = 10 ** (42 * amount(t) / 20);
      return (1 - send) * env + send * Math.tanh(gain * env) / Math.tanh(gain);
    };
    let end = entry.start;
    const limit = entry.layer === "Sample" ? entry.end : entry.start + (entry.end - entry.start) * stretch;
    for (let j = 0; j <= 240; j++) {
      const t = entry.start + (limit - entry.start) * j / 240;
      if (value(t) >= .01) end = t;
    }
    return { ...entry, end: Math.min(limit, end + (limit - entry.start) / 240), value };
  });
}

const msText = (seconds: number) => `${Math.round(seconds * 1000)}`;
/** Four lanes over time, with the next quarter-note trig at the project tempo.
 * The curves stretch with the column; the text keeps its size. */
export function TechKickTimeline({ patch: p, tempo = 120 }: { patch: Patch; tempo?: number }) {
  const list = lanes(p);
  const trig = 60 / tempo;
  const longest = Math.max(...list.filter((l) => l.level > 0).map((l) => l.end), 0);
  const span = Math.max(trig * 1.12, Math.min(1.5, longest * 1.05), .1);
  const pct = (t: number) => `${(100 * Math.min(1, t / span)).toFixed(2)}%`;
  const x = (t: number) => 1000 * Math.min(1, t / span);
  const step = span <= .5 ? .1 : span <= 1.1 ? .2 : .5;
  const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => i * step)
    .filter((t) => trig >= span || Math.abs(t - trig) > step * .45);
  return <div className="tech-timeline" role="img"
    aria-label={`Hüllkurven der vier Layer, nächster Trig nach ${msText(trig)} ms bei ${Math.round(tempo)} BPM`}>
    <span />
    <div className="tech-timeline-head">{trig < span &&
      <span className="tech-trig-label" style={{ right: `calc(100% - ${pct(trig)})` }}>Nächster Trig ({Math.round(tempo)} BPM)</span>}</div>
    <div className="tech-lane-labels">{list.map((lane) =>
      <span key={lane.layer} className={`${LAYER_CLASS[lane.layer]} ${lane.audible ? "" : "silent"}`}>{lane.layer}</span>)}</div>
    <div className="tech-plot">
      {list.map((lane) => {
        const end = Math.min(span, lane.end);
        const height = 88 * (.45 + .55 * Math.min(1, lane.level));
        const points: string[] = [];
        if (lane.level > 0 && end > lane.start) for (let j = 0; j <= 120; j++) {
          const t = lane.start + (end - lane.start) * j / 120;
          points.push(`${x(t).toFixed(1)},${(98 - height * Math.max(0, Math.min(1, lane.value(t)))).toFixed(1)}`);
        }
        return <svg key={lane.layer} className={`tech-lane ${LAYER_CLASS[lane.layer]} ${lane.audible ? "" : "silent"}`}
          viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <line className="tech-lane-base" x1="0" x2="1000" y1="98" y2="98" />
          {points.length > 1 && <>
            <path className="tech-lane-fill" d={`M${x(lane.start).toFixed(1)},98L${points.join("L")}L${x(end).toFixed(1)},98Z`} />
            <path className="tech-lane-line" d={`M${points.join("L")}`} />
          </>}
        </svg>;
      })}
      {trig < span && <i className="tech-trig-line" style={{ left: pct(trig) }} />}
    </div>
    <span />
    <div className="tech-axis">
      {ticks.map((t) => <span key={t} style={{ left: pct(t) }}>{msText(t)}</span>)}
      {trig < span && <span className="trig" style={{ left: pct(trig) }}>{msText(trig)} ms</span>}
    </div>
  </div>;
}

/** Menu of sound designs; a patch that matches none shows as its own design. */
function DesignSelect({ props }: { props: TechKickProps }) {
  const p = props.patch;
  const current = matchingTechDesign(p);
  const text = current < 0 ? "Eigene Einstellung: weicht von allen Klangentwürfen ab." : TECH_DESIGNS[current].description;
  return <div className="tech-design">
    <Select label="Klangentwurf" value={current} onChange={(value) => {
      const index = +value;
      if (index < 0 || !props.onPatch) return;
      props.onCheckpoint();
      // As the factory presets: the design brings its amplifier and filter
      // settings, so the track's previous envelope cannot blunt the punch.
      props.onPatch({ ...TECH_KICK_VOICE, ...techDesignValues(index) });
    }}>
      {current < 0 && <option value={-1}>Eigener Entwurf</option>}
      {TECH_DESIGNS.map((design, index) => <option key={design.name} value={index}>{design.name}</option>)}
    </Select>
    <p className="tech-design-text" title={text}>{text}</p>
  </div>;
}

/** Level, mute and solo per layer. The name opens the layer's controls. */
function Mixer({ props }: { props: TechKickProps }) {
  const p = props.patch;
  const tab = useSelectedTab();
  const solo = Math.round(p.tkSolo);
  const toggle = (key: TechKickParam, value: number) => { props.onCheckpoint(); props.onParam(key, value); };
  return <div className="tech-mixer" role="group" aria-label="Layer-Mixer">
    {TECH_LAYERS.map((layer, i) => {
      const keys = TECH_LAYER_KEYS[layer];
      const muted = Math.round(p[keys.mute]) === 1;
      return <div key={layer} className={`tech-strip ${LAYER_CLASS[layer]} ${techLayerAudible(p, layer) ? "" : "silent"}`}>
        <button type="button" className={`tech-strip-name ${tab === i ? "active" : ""}`} aria-pressed={tab === i}
          title={`${layer}: Detailregler anzeigen`} onClick={() => setSelectedTab(i)}>{layer}</button>
        {props.knob(keys.level, "Level", (v) => `${Math.round(v * 100)}%`, false, undefined, TK_CONTROLS[keys.level].label)}
        <div className="tech-strip-buttons">
          <button type="button" className={`tech-toggle mute ${muted ? "on" : ""}`} aria-pressed={muted}
            title={`${layer} stummschalten`} aria-label={`${layer} stumm`} onClick={() => toggle(keys.mute, muted ? 0 : 1)}>M</button>
          <button type="button" className={`tech-toggle solo ${solo === i + 1 ? "on" : ""}`} aria-pressed={solo === i + 1}
            title={`${layer} solo`} aria-label={`${layer} solo`} onClick={() => toggle("tkSolo", solo === i + 1 ? 0 : i + 1)}>S</button>
          {layer === "Sample" && <button type="button" className={`tech-toggle polarity ${p.tkSamplePolarity >= .5 ? "on" : ""}`}
            aria-pressed={p.tkSamplePolarity >= .5} title="Polarität des Samples umkehren" aria-label="Sample-Polarität umkehren"
            onClick={() => toggle("tkSamplePolarity", p.tkSamplePolarity >= .5 ? 0 : 1)}>Ø</button>}
        </div>
      </div>;
    })}
  </div>;
}

const MACROS: readonly Cell[] = [["tkDrive", "Drive"], ["tkFocus", "Focus"], ["tkTailDrive", "Tail drive"], ["tkSubProtect", "Sub protect"], ["tkOutput", "Output"]];
/** Column 01 of the Tech Kick. */
export function TechKickSource(props: TechKickProps) {
  return <>
    <div className="tech-visual">
      <span className="source-caption">LAYER · ZEITACHSE (ENTWURF)</span>
      <TechKickTimeline patch={props.patch} tempo={props.tempo} />
    </div>
    <DesignSelect props={props} />
    <Mixer props={props} />
    <div className="machine-group">
      <div className="machine-group-title">GEMEINSAME VERZERRUNG</div>
      <ParamGrid cells={MACROS} editor={props} className="machine-primary" />
    </div>
  </>;
}

/* ------------------------------------------------------------- waveform */
const RATE = 44100;
const decoded = new Map<string, Promise<AudioBuffer>>();
function importedBuffer(data: string) {
  let pending = decoded.get(data);
  if (!pending) {
    pending = decodeSample(new OfflineAudioContext(1, 1, RATE), data);
    decoded.set(data, pending);
    void pending.catch(() => decoded.delete(data));
    while (decoded.size > 4) decoded.delete(decoded.keys().next().value!);
  }
  return pending;
}
/** The patch with only `layer` sounding, for the comparison line. */
function soloPatch(p: Patch, layer: number): Patch {
  return { ...p, tkSolo: layer + 1, [TECH_LAYER_KEYS[TECH_LAYERS[layer]].mute]: 0 };
}
type Rendered = { mix: Float32Array; ghost?: Float32Array; seconds: number };
/** Renders one hit at C3 offline with the voice's own worklet DSP. */
async function renderHit(p: Patch, ghost: number): Promise<Rendered> {
  const seconds = Math.min(1.5, Math.max(.12, techKickLength(p) + .02));
  const channels = ghost >= 0 ? 2 : 1;
  const context = new OfflineAudioContext(channels, Math.ceil(seconds * RATE), RATE);
  await prepareFilterWorklet(context);
  if (!context.audioWorklet) throw new Error("AudioWorklet nicht verfügbar");
  const choice = Math.round(p.tkSample);
  let buffer: AudioBuffer | undefined;
  if (choice < TECH_IMPORTED_INDEX) {
    const data = techSampleData(TECH_SAMPLES[choice].id, RATE);
    buffer = context.createBuffer(1, data.length, RATE);
    buffer.copyToChannel(data, 0);
  } else if (p.techSample) buffer = await importedBuffer(p.techSample);
  const twin = [buffer ? { buffer, reverse: false, rootHz: 261.63 } : undefined];
  const merger = context.createChannelMerger(channels);
  merger.connect(context.destination);
  const patches = ghost >= 0 ? [p, soloPatch(p, ghost)] : [p];
  const sources = patches.map((patch, i) => {
    const source = new EngineSource(context, patch, undefined, 1, { tempo: 120, twin });
    source.frequency.value = midiHz(48);
    source.node.connect(merger, 0, i);
    source.start(0);
    return source;
  });
  const result = await context.startRendering();
  for (const source of sources) source.disconnect();
  return { mix: result.getChannelData(0), ghost: ghost >= 0 ? result.getChannelData(1) : undefined, seconds };
}
const TK_KEYS = Object.keys(TK_CONTROLS) as TechKickParam[];
function useRenderedHit(p: Patch, ghost: number) {
  const [state, setState] = useState<Rendered | "error" | null>(null);
  const key = TK_KEYS.map((id) => p[id]).join(",") + `|${p.techSample?.length ?? 0}|${p.techSampleName}|${ghost}`;
  useEffect(() => {
    if (typeof OfflineAudioContext === "undefined") { setState("error"); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      renderHit(p, ghost).then((result) => { if (!cancelled) setState(result); }, () => { if (!cancelled) setState("error"); });
    }, 160);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // The key covers every input of the render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}
/** Minimum and maximum per column. */
function columns(data: Float32Array, count: number) {
  const low = new Float32Array(count), high = new Float32Array(count);
  const per = data.length / count;
  for (let c = 0; c < count; c++) {
    let min = 0, max = 0;
    for (let i = Math.floor(c * per); i < Math.min(data.length, Math.floor((c + 1) * per)); i++) {
      if (data[i] < min) min = data[i];
      if (data[i] > max) max = data[i];
    }
    low[c] = min; high[c] = max;
  }
  return { low, high };
}
/** The sound as the voice computes it, optionally with one layer as a comparison line. */
export function TechKickWaveform({ patch: p, tempo = 120 }: { patch: Patch; tempo?: number }) {
  const [ghost, setGhost] = useState(-1);
  const state = useRenderedHit(p, ghost);
  const W = 320, H = 70, COUNT = 220, MID = H / 2;
  const shape = useMemo(() => {
    if (!state || state === "error") return undefined;
    let peak = 0;
    for (const v of state.mix) peak = Math.max(peak, Math.abs(v));
    const scale = (MID - 3) / Math.max(1, peak);
    const outline = (data: Float32Array) => {
      const { low, high } = columns(data, COUNT);
      const x = (c: number) => (c + .5) * W / COUNT;
      return { top: Array.from(high, (v, c) => `${x(c).toFixed(1)},${(MID - v * scale).toFixed(1)}`),
        bottom: Array.from(low, (v, c) => `${x(c).toFixed(1)},${(MID - v * scale).toFixed(1)}`) };
    };
    const mix = outline(state.mix);
    const compare = state.ghost ? outline(state.ghost) : undefined;
    return { peak, seconds: state.seconds, area: `M${mix.top.join("L")}L${mix.bottom.reverse().join("L")}Z`,
      ghost: compare ? [`M${compare.top.join("L")}`, `M${compare.bottom.join("L")}`] : undefined };
  }, [state, MID]);
  const trig = 60 / tempo;
  const peakDb = shape && shape.peak > 0 ? 20 * Math.log10(shape.peak) : -Infinity;
  return <div className="tech-visual tech-wave">
    <div className="tech-wave-head">
      <span className="source-caption">WELLENFORM · BERECHNET{shape ? ` · ${msText(shape.seconds)} MS · SPITZE ${Number.isFinite(peakDb) ? peakDb.toFixed(1) : "−∞"} dBFS` : ""}</span>
      <Select label="Vergleichslinie" className="tech-compare" value={ghost} onChange={(value) => setGhost(+value)}>
        <option value={-1}>Vergleich: aus</option>
        {TECH_LAYERS.map((layer, i) => <option key={layer} value={i}>Vergleich: {layer}</option>)}
      </Select>
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
      aria-label="Berechnete Wellenform eines Schlags bei C3">
      <line className="tech-wave-axis" x1="0" x2={W} y1={MID} y2={MID} />
      {shape && <path className="tech-wave-fill" d={shape.area} />}
      {shape?.ghost && ghost >= 0 && shape.ghost.map((d, i) => <path key={i ? "low" : "high"} className={`tech-wave-ghost ${LAYER_CLASS[TECH_LAYERS[ghost]]}`} d={d} />)}
      {shape && trig < shape.seconds && <line className="tech-wave-trig" x1={W * trig / shape.seconds} x2={W * trig / shape.seconds} y1="0" y2={H} />}
    </svg>
    {state === "error" && <p className="tech-wave-note">Die Wellenform braucht AudioWorklet (HTTPS oder localhost).</p>}
  </div>;
}

/* ----------------------------------------------------------- sample tab */
const techSampleName = (p: Patch) => {
  const choice = Math.round(p.tkSample);
  return choice < TECH_IMPORTED_INDEX ? TECH_SAMPLES[choice].name : p.techSample ? p.techSampleName || "Importiertes Sample" : "Kein Sample importiert";
};
/** The factory sample's waveform with the played region. */
function SamplePreview({ patch: p }: { patch: Patch }) {
  const choice = Math.round(p.tkSample);
  const id = choice < TECH_IMPORTED_INDEX ? TECH_SAMPLES[choice].id : undefined;
  const path = useMemo(() => {
    if (!id) return "";
    const data = techSampleData(id, 8000);
    const { low, high } = columns(data, 160);
    const top = Array.from(high, (v, c) => `${(c * 2 + 1)},${(14 - v * 13).toFixed(1)}`);
    const bottom = Array.from(low, (v, c) => `${(c * 2 + 1)},${(14 - v * 13).toFixed(1)}`).reverse();
    return `M${top.join("L")}L${bottom.join("L")}Z`;
  }, [id]);
  const start = Math.min(1, Math.max(0, p.tkSampleStart)) * 320, end = Math.min(1, Math.max(0, p.tkSampleEnd)) * 320;
  return <svg className="tech-sample-preview" viewBox="0 0 320 28" preserveAspectRatio="none" role="img"
    aria-label={`Sample ${techSampleName(p)}, Bereich ${Math.round(p.tkSampleStart * 100)}–${Math.round(p.tkSampleEnd * 100)} %`}>
    {path ? <path className="tech-sample-wave" d={path} /> : <text x="160" y="18" textAnchor="middle">{techSampleName(p)}</text>}
    <rect className="tech-sample-mask" x="0" y="0" width={Math.max(0, start)} height="28" />
    <rect className="tech-sample-mask" x={end} y="0" width={Math.max(0, 320 - end)} height="28" />
  </svg>;
}
function SampleTools({ props }: { props: TechKickProps }) {
  const p = props.patch;
  const apply = (values: Partial<Record<TechKickParam, number>>) => {
    props.onCheckpoint();
    for (const [key, value] of Object.entries(values)) props.onParam(key as TechKickParam, value);
  };
  const seconds = techSampleSeconds(p);
  return <div className="tech-sample">
    <div className="twin-sample">
      <ChoiceCell id="tkSample" label={`Sample · ${techSampleName(p)}`} editor={props} />
      <label className="small-button upload" title="Sample für den Sample-Layer importieren">
        <Upload size={13} /><span className="sr-only">Sample importieren</span>
        <input type="file" accept="audio/*" aria-label="Sample für den Sample-Layer importieren" onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) props.onSample(file, "tech");
          event.target.value = "";
        }} />
      </label>
    </div>
    <SamplePreview patch={p} />
    <div className="tech-range">
      <button type="button" className="small-button" disabled={seconds <= 0}
        title="Kurzer Ausschnitt mit Hochpass: nur der Anschlag, ohne Bass"
        onClick={() => apply({ tkSampleStart: 0, tkSampleEnd: Math.min(1, .06 / seconds), tkSampleFadeOut: .01, tkSampleHp: 250 })}>Anschlag</button>
      <button type="button" className="small-button" disabled={seconds <= 0}
        title="Ganzes Sample ohne Hochpass: das Sample trägt Bass oder einen ganzen Tail bei"
        onClick={() => apply({ tkSampleStart: 0, tkSampleEnd: 1, tkSampleFadeOut: .004, tkSampleHp: 20 })}>Vollbereich</button>
    </div>
  </div>;
}

/** A tab's groups. Titled groups fold like the sections of the other
 * machines: all open in tall windows, only the first in short ones. */
function TabGroups({ section, props }: { section: Section; props: TechKickProps }) {
  const roomy = roomyPanel();
  let titled = 0;
  return <>{section.groups.map((group: Group, i) => {
    if (!group.title) return <GroupBlock key={i} group={group} editor={props} />;
    const open = roomy || titled++ === 0;
    return <Disclosure key={`${section.title}-${group.title}`} title={group.title} className="machine-section" initiallyOpen={open}>
      <GroupBlock group={{ ...group, title: undefined }} editor={props} />
    </Disclosure>;
  })}</>;
}
/** Character column of the Tech Kick: waveform, then the selected layer. */
export function TechKickCharacter(props: TechKickProps) {
  const tab = useSelectedTab();
  const sections: readonly Section[] = TECH_KICK_SPEC.sections.map((section): Section =>
    section.title === "Sample" ? { ...section, groups: [{ cells: [], graph: <SampleTools props={props} /> as ReactNode }, ...section.groups] } : section);
  return <>
    <TechKickWaveform patch={props.patch} tempo={props.tempo} />
    <Tabs label="Tech-Kick-Layer" active={tab} onActive={setSelectedTab}
      tabs={sections.map((section) => ({ title: section.title, content: <TabGroups section={section} props={props} /> }))} />
  </>;
}
