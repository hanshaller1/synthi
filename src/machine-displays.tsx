import { useDeferredValue, useId, useMemo } from "react";
import type { ReactNode } from "react";
import { formatHz, formatTime, percent } from "./components";
import { kickDuration, kickGate } from "./kick-config";
import { SNARE_MACHINES, snareDuration, snareGate } from "./snare-config";
import { HAT_MACHINES, hatDuration, hatGate } from "./hat-config";
import { KICK_MACHINES } from "./kick-config";
import { TONAL_NAMES, UTILITY_NAMES, chipModes, chordModes, dualModes, decodeTwinChoice } from "./elektron-syntakt";
import { twinSelection } from "./elektron-config";
import { DN_DRUM_ROUTES, DN_TONE_ROUTES } from "./elektron-digitone";
import { oneShotDecay } from "./elektron-controls";
import { SAMPLE_LIBRARY, sampleData } from "./catalog";
import { BRAIDS_CHORD_NAMES, BRAIDS_NAMES, BRAIDS_TABLE_NAMES, PLAITS_BANK_NAMES, PLAITS_NAMES, RINGS_CHORD_NAMES, RINGS_DYAD_NAMES, RINGS_NAMES, RINGS_POLYPHONY, speechWordBank } from "./mi-config";
import { MI_LPC_WORDS } from "./mi-resources";
import { renderMiPreview } from "./mi-preview";
import { playsTables } from "./engine-config";
import { useWavetable } from "./wavetable-view";
import { ACOUSTIC_ARTICULATIONS, ACOUSTIC_BODIES, ACOUSTIC_MATERIALS, ACOUSTIC_MODELS, ACOUSTIC_PREPARATIONS, ACOUSTIC_TREMOLO, acousticPlayers } from "./acoustic";
import { damperTime } from "./grand";
import { useGrand } from "./grand-bank";
import { KEYS_FOOTAGES, KEYS_MALLETS, KEYS_MALLET_MODES, KEYS_MODELS, KEYS_PIANOS, KEYS_PICKUPS, KEYS_REGISTERS, KEYS_STOPS, UPRIGHT_MODEL, recordedModel } from "./keys";
import { BEATS_PER_BAR, RISER_BARS, RISER_MODES, RISER_PULSES, RISER_RATES, riserCurve, riserGate, riserPulse, riserSeconds } from "./riser";
import type { Patch } from "./model";

/* Schematic displays for the LKTRN and DN II machines. They are computed from
   the same parameter formulas as the voices, so moving a control changes the
   picture the way it changes the sound. */

const W = 240, H = 64, TAU = Math.PI * 2;
type Point = readonly [number, number];
const line = (points: readonly Point[]) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join("");
const area = (points: readonly Point[], base = H - 4) => points.length
  ? `${line(points)}L${points[points.length - 1][0].toFixed(2)},${base}L${points[0][0].toFixed(2)},${base}Z` : "";
const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const fract = (v: number) => v - Math.floor(v);
const signedSt = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v)} st`;

/** Index order of ANALOG waves: sine, asymmetric sine, triangle, sinesaw, saw, square. */
function analogWave(type: number, phase: number) {
  const p = fract(phase), s = Math.sin(TAU * p);
  switch (type) {
    case 0: return s;
    case 1: return (s + .2 * s * s * Math.cos(TAU * p) + .19 * (2 * s * s - 1)) * .88;
    case 2: return 1 - 4 * Math.abs(p - .5);
    case 3: return .68 * s - .32 * (2 * p - 1);
    case 4: return 2 * p - 1;
    default: return p < .5 ? .8 : -.8;
  }
}
/** Index order of the four-wave lists: sine, triangle, saw, square. */
const basicWave = (type: number, phase: number) => analogWave([0, 2, 4, 5][type] ?? 0, phase);

function Plot({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <svg className={`machine-plot ${className}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    <line className="plot-axis" x1="0" x2={W} y1={H - 4} y2={H - 4} />
    {children}
  </svg>;
}
function WavePlot({ value, cycles = 2, ghost }: { value: (phase: number) => number; cycles?: number; ghost?: (phase: number) => number }) {
  const sample = (f: (phase: number) => number) => Array.from({ length: 181 }, (_, i): Point => {
    const x = i / 180 * W;
    return [x, H / 2 - clamp(f(i / 180 * cycles), -1.2, 1.2) * (H / 2 - 7)];
  });
  return <svg className="machine-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    <line className="plot-axis" x1="0" x2={W} y1={H / 2} y2={H / 2} />
    {ghost && <path className="plot-ghost" d={line(sample(ghost))} />}
    <path className="plot-line" d={line(sample(value))} />
  </svg>;
}

/* ---------------------------------------------------------------- drums */
/** `sustain`: envelope mode Gate holds the layer at this level while the note is held. */
type Layer = { kind: "body" | "noise" | "click"; level: number; decay: number; start?: number; hold?: number; sustain?: number };
type HitModel = { length: number; layers: Layer[]; pitch?: { depth: number; time: number; curve?: number }; caption: string };
const envelope = (t: number, { start = 0, hold = 0, decay, kind, sustain = 0 }: Layer) => {
  if (t < start) return 0;
  const age = t - start;
  if (age < hold) return 1;
  return sustain + (1 - sustain) * Math.exp(-(age - hold) / Math.max(.0004, kind === "click" ? decay : decay / 4.6));
};
/** Gate: the layers shaped by the decay controls settle at half level. */
const gated = (layers: Layer[], held: (layer: Layer, index: number) => boolean) =>
  layers.map((layer, i) => held(layer, i) ? { ...layer, sustain: .5 } : layer);
const gateText = " · Gate";
const drumTime = (seconds: number, offset: number) => seconds * 2 ** (offset * 2);

function kickModel(p: Patch): HitModel {
  const m = p.kickMachine, name = KICK_MACHINES[m].name;
  const hold = (KICK_MACHINES[m].original as readonly string[]).includes("kickHold") ? p.kickHold : 0;
  const layers: Layer[] = [{ kind: "body", level: 1, decay: p.kickDecay, hold }];
  let pitch: HitModel["pitch"];
  switch (m) {
    case 0:
      pitch = { depth: 54 * p.kickSweep + p.kickModernSweepDepth, time: drumTime(.004 + .06 * p.kickSweep ** 2, p.kickModernSweepTime) };
      layers.push({ kind: "click", level: p.kickPunch, decay: .027 });
      break;
    case 1:
      pitch = { depth: 46 + p.kickHardSweepDepth, time: p.kickSweepTime };
      layers.push({ kind: "click", level: p.kickSnap, decay: drumTime(.0057, p.kickSnapDecay) }, { kind: "click", level: p.kickTick * .8, decay: .004 });
      break;
    case 2:
      pitch = { depth: p.kickSweepDepth, time: p.kickSweepTime, curve: p.kickSweepCurve };
      layers.push({ kind: "click", level: Math.abs(p.kickTransient), decay: drumTime(.011, p.kickTransientDecay) });
      break;
    case 3:
      pitch = { depth: 34, time: p.kickSweepTime };
      layers.push({ kind: "noise", level: p.kickFmAmount, decay: p.kickFmDecay * 4.6 });
      break;
    case 4:
      pitch = { depth: p.kickSweepDepth, time: p.kickSweepTime, curve: p.kickSweepCurve };
      layers.push({ kind: "click", level: p.kickTick * .8, decay: drumTime(.004, p.kickTickDuration) });
      break;
    case 5:
      pitch = { depth: p.kickSweepDepth, time: p.kickSweepTime };
      layers.push({ kind: "noise", level: .42 * p.kickDust * 2, decay: drumTime(.058, p.kickDustDecay) * 4.6 },
        { kind: "click", level: p.kickClick, decay: drumTime(.003, p.kickClickDuration) });
      break;
    case 6:
      pitch = { depth: p.kickSweepDepth, time: p.kickSweepTime, curve: p.kickSweepCurve };
      layers.push({ kind: "click", level: .62 * p.kickTick, decay: drumTime(.006, p.kickTickDecay) });
      break;
    default:
      pitch = { depth: p.kickSweepDepth, time: p.kickSweepTime, curve: p.kickSweepCurve };
      layers.push({ kind: "click", level: p.kickImpact, decay: drumTime(.02, p.kickImpactDuration) });
  }
  const gate = kickGate(p);
  return { length: kickDuration(p), layers: gate ? gated(layers, (_, i) => i === 0) : layers, pitch,
    caption: `${name} · ${signedSt(pitch.depth)} sweep · ${formatTime(p.kickDecay + hold)}${gate ? gateText : ""}` };
}

function snareModel(p: Patch): HitModel {
  const m = p.snareMachine, name = SNARE_MACHINES[m].name;
  const body: Layer = { kind: "body", level: 1, decay: p.snareDecay };
  const noise = (decay: number, level: number, start = 0): Layer => ({ kind: "noise", level, decay, start });
  let layers: Layer[] = [body], pitch: HitModel["pitch"];
  switch (m) {
    case 0: layers = [body, noise(p.snareBasicNoiseDecay, .7)]; pitch = { depth: 24 * p.snareSweep, time: .02 }; break;
    case 1: layers = [body, noise(p.snareDecay * .8, .4)]; pitch = { depth: 24 * p.snareSweep, time: .02 }; break;
    case 2: layers = [body, noise(p.snareNoiseDecay, p.snareNoiseLevel, p.snareNoiseAttack)]; break;
    case 3: layers = [{ ...body, level: 1 - p.snareNoiseBalance * .6 }, noise(p.snareNoiseDecay, p.snareNoiseBalance, p.snareNoiseAttack)];
      pitch = { depth: p.snareBodySweep, time: .03 }; break;
    case 4: layers = [body, noise(p.snareNoiseDecay, p.snareNoiseLevel), { kind: "click", level: p.snareSnap, decay: .023 / 4 }]; break;
    case 5: layers = [body, noise(p.snareNoiseDecay, p.snareNoiseLevel), { kind: "click", level: p.snareTick, decay: p.snareTickDuration / 2 }];
      pitch = { depth: p.snareSweepDepth, time: p.snareSweepTime, curve: p.snareSweepCurve }; break;
    case 6: layers = [{ kind: "body", level: 1, decay: p.snareBodyDecay, hold: p.snareHold }, noise(p.snareNoiseDecay, p.snareNoiseLevel, p.snareNoiseAttack),
      { kind: "click", level: p.snareImpact, decay: .038 / 4 }];
      pitch = { depth: p.snareSweepDepth, time: .03 }; break;
    case 7: layers = [body, noise(p.snareRimNoiseDecay, p.snareNoiseLevel), { kind: "click", level: p.snareTick, decay: p.snareTickDuration / 2 }];
      pitch = { depth: p.snareSweepDepth, time: p.snareSweepTime }; break;
    case 8: layers = [body, noise(p.snareRimNoiseDecay, p.snareNoiseLevel), { kind: "click", level: p.snareTick, decay: .003 }]; break;
    default: {
      const spacing = .004 + .020 * p.snareClapSpacing / 127, hits = Math.round(p.snareClapHits) + 2;
      const gap = Math.min(.046, spacing * (1 + .68 * p.snareClapHitSpacing));
      const burst = .003 + .019 * p.snareClapSpacing / 127, air = Math.min(1, (127 - p.snareClapBalance) / 63);
      layers = Array.from({ length: hits }, (_, i): Layer => ({ kind: "noise", level: .9 * air, decay: burst * 1.5, start: i * gap }));
      const tail = (hits - 1) * gap;
      // The body thumps with every hand, see clap() in snare-worklet.ts.
      layers.push(noise(p.snareDecay, .55 * air, tail),
        { kind: "body", level: .5 * Math.min(1, p.snareClapBalance / 64), decay: Math.min(p.snareClapBodyEnv, tail + burst), start: 0 });
      const gate = snareGate(p);
      return { length: snareDuration(p), layers: gate ? gated(layers, (_, i) => i === hits) : layers,
        caption: `${name} · ${hits} hits · ${formatTime(p.snareDecay)}${gate ? gateText : ""}` };
    }
  }
  const pitchText = pitch && Math.abs(pitch.depth) > .5 ? ` · ${signedSt(pitch.depth)} sweep` : "";
  const gate = snareGate(p);
  return { length: snareDuration(p), layers: gate ? gated(layers, (layer) => layer.kind !== "click") : layers, pitch,
    caption: `${name}${pitchText} · ${formatTime(m === 6 ? p.snareBodyDecay : p.snareDecay)}${gate ? gateText : ""}` };
}

function HitPlot({ model }: { model: HitModel }) {
  const length = Math.max(.05, model.length);
  const xs = Array.from({ length: 161 }, (_, i) => i / 160 * length);
  const x = (t: number) => t / length * W;
  const y = (v: number) => H - 4 - clamp(v) * (H - 12);
  const curve = (layer: Layer) => xs.map((t): Point => [x(t), y(envelope(t, layer) * layer.level)]);
  const order = { noise: 0, body: 1, click: 2 } as const;
  const pitch = model.pitch && Math.abs(model.pitch.depth) > .5 ? model.pitch : undefined;
  const maxDepth = Math.max(24, Math.abs(pitch?.depth ?? 0));
  return <Plot>
    {[...model.layers].sort((a, b) => order[a.kind] - order[b.kind]).map((layer, i) => layer.kind === "click"
      ? <path key={i} className="plot-click" d={line(curve(layer).slice(0, 40))} />
      : <g key={i} className={layer.kind === "noise" ? "plot-noise" : "plot-body"}>
        <path className="plot-fill" d={area(curve(layer))} />
        <path className="plot-line" d={line(curve(layer))} />
      </g>)}
    {pitch && <path className="plot-pitch" d={line(xs.map((t): Point => {
      const progress = t / Math.max(.0005, pitch.time);
      const contour = pitch.curve ? Math.exp(-(progress ** (2 ** pitch.curve))) : Math.exp(-progress);
      return [x(t), H - 6 - clamp(pitch.depth * contour / maxDepth, -.1, 1) * (H - 16)];
    }))} />}
  </Plot>;
}
export function KickDisplay({ patch }: { patch: Patch }) {
  const model = kickModel(patch);
  return <><span className="display-legend"><i className="body" />AMP <i className="pitch" />PITCH</span><HitPlot model={model} /></>;
}
export const kickCaption = (p: Patch) => kickModel(p).caption;
export function SnareDisplay({ patch }: { patch: Patch }) {
  return <><span className="display-legend"><i className="body" />BODY <i className="noise" />NOISE</span><HitPlot model={snareModel(patch)} /></>;
}
export const snareCaption = (p: Patch) => snareModel(p).caption;

/* ------------------------------------------------------------ metal */
const ratios808 = [205.3, 304.4, 369.6, 522.7, 540, 800];
const inharmonic = [1, 1.47, 1.81, 2.33, 2.79, 3.41];
type Partial = { hz: number; level: number };
function metalModel(p: Patch): { partials: Partial[]; band?: [number, number, number] } {
  const m = p.hatMachine, tune = 2 ** (p.hatTune / 12);
  const hz = (base: number) => base * tune;
  switch (m) {
    case 0: case 2: case 4: case 7: {
      const spread = 1 + .3 * (m === 7 ? p.hatRatios : p.hatSpread ?? 0);
      const tone = m === 0 || m === 2 ? p.hatNoiseColor : p.hatTone;
      return { partials: ratios808.map((r, i) => ({ hz: hz(r * 2 ** (i * (spread - 1))) * 4, level: .55 + .08 * (i % 3) })),
        band: [6500 * 2 ** tone, 1.2, .45 + .25 * (m === 4 ? .5 : 1 - Math.abs(p.hatMix ?? 0))] };
    }
    case 1: case 3: case 8: {
      const spread = 1 + .5 * (m === 1 ? p.hatInharmonicity : p.hatRatios);
      return { partials: inharmonic.map((r, i) => ({ hz: hz(1650 * r ** spread), level: .8 - i * .07 })),
        band: [9000 * 2 ** (m === 8 ? p.hatTone : 0), 1, .3 + .3 * Math.max(0, p.hatNoiseMix)] };
    }
    case 5: return { partials: ([1, 2, 3, 4, 5, 6] as const).map((i) => ({ hz: p[`hatOsc${i}`], level: p[`hatLevel${i}`] })),
      band: p.hatNoiseLayer > 0 ? [7500, 1.3, p.hatNoiseLayer * .7] : undefined };
    case 6: {
      const base = hz(620), shimmer = 2 ** (p.hatShimmer / 12), radio = 2 ** (p.hatRadio / 12);
      return { partials: [base, base * shimmer, base * radio * 1.5, base * shimmer * 2.1, base * 3.2, base * radio * 4.3]
        .map((f, i) => ({ hz: f, level: .85 - i * .08 + .1 * p.hatMod })), band: [8000, 1.6, .25 + .4 * p.hatMod] };
    }
    case 9: return { partials: inharmonic.map((r, i) => ({ hz: hz(480 * r ** 1.6 * (1 + p.hatRideType * .07)), level: (i < 2 ? p.hatHit : p.hatTimbre) * .9 + .1 })),
      band: [7000, 1.8, p.hatWash * .8] };
    case 10: case 11: return { partials: [{ hz: hz(540), level: m === 10 ? p.hatBellLevel1 : .8 }, { hz: hz(540) * 2 ** (p.hatDetune / 12), level: m === 10 ? p.hatBellLevel2 : .7 },
      ...(m === 11 ? [{ hz: hz(540) * 2.7, level: .3 + .3 * Math.max(0, p.hatRingDepth) }] : [])] };
    default: return { partials: inharmonic.map((r, i) => ({ hz: hz(210 * r ** (1 + p.hatInharmonicity)), level: .85 - i * .1 })),
      band: [3000, 1.4, .2 + .3 * p.hatMod] };
  }
}
export function MetalDisplay({ patch }: { patch: Patch }) {
  const { partials, band } = metalModel(patch);
  const fx = (hz: number) => clamp(Math.log(hz / 80) / Math.log(18000 / 80)) * W;
  const length = hatDuration(patch);
  const bandPath = band && line(Array.from({ length: 121 }, (_, i): Point => {
    const x = i / 120 * W, hz = 80 * (18000 / 80) ** (i / 120);
    const d = Math.log2(hz / band[0]) / band[1];
    return [x, H - 4 - Math.exp(-d * d) * band[2] * (H - 12)];
  }));
  return <><span className="display-legend"><i className="body" />PARTIALS <i className="noise" />NOISE</span>
    <Plot>
      {bandPath && <g className="plot-noise"><path className="plot-fill" d={`${bandPath}L${W},${H - 4}L0,${H - 4}Z`} /><path className="plot-line" d={bandPath} /></g>}
      {partials.map(({ hz, level }, i) => <line key={i} className="plot-partial" x1={fx(hz)} x2={fx(hz)} y1={H - 4} y2={H - 4 - clamp(level) * (H - 12)} />)}
      <rect className="plot-decay" x="0" y={H - 3} width={clamp(length / 4) * W} height="3" />
    </Plot>
  </>;
}
export const metalCaption = (p: Patch) => `${HAT_MACHINES[p.hatMachine].name} · ${signedSt(p.hatTune)} · ${formatTime(hatDuration(p))}${hatGate(p) ? gateText : ""}`;

/* ------------------------------------------------------------ LKTRN Tonal */
function toneWave(p: Patch) {
  const index = p.syMod * 3.2 * (.4 + .6 * p.syModEnv);
  return (phase: number) => basicWave(p.syCarrier, phase + index / TAU * basicWave(p.syModWave, phase * p.syRatio)
    + p.syFeedback * .15 * Math.sin(TAU * phase));
}
function dualWave(p: Patch) {
  const mode = dualModes[Math.round(p.syDualMode)] ?? dualModes[0];
  const ratio = 2 ** (p.syDetune / 12), balance = (p.syDualBalance + 1) / 2;
  return {
    mode,
    a: (phase: number) => analogWave(mode.a, phase),
    value: (phase: number) => {
      const b = analogWave(mode.b, phase * ratio);
      const a = mode.interaction >= 2 ? analogWave(mode.a, phase + .25 * b) : analogWave(mode.a, phase);
      return mode.interaction % 2 === 1 ? a * b : a * (1 - balance) + b * balance;
    },
  };
}
function rawWave(p: Patch) {
  const ratio = 2 ** (p.syDetune / 12), w2 = Math.round(p.syRawWave2);
  let seed = 9;
  return (phase: number) => {
    seed = (seed * 16807) % 2147483647;
    const a = analogWave(Math.round(p.syRawWave1) % 6, phase);
    const b = w2 === 6 ? a * analogWave(0, phase * ratio) : analogWave(w2, phase * ratio);
    return (a + b * p.syOsc2Level) / (1 + p.syOsc2Level * .6) + (seed / 1073741823.5 - 1) * p.syNoiseLevel * .5;
  };
}
function bitsWave(p: Patch) {
  const levels = 2 ** Math.round(p.syBitDepth) / 2, hold = 1 + Math.round(p.sySampleReduce * 22);
  const width = .05 + .9 * p.syBitsWave / 127;
  return (phase: number) => {
    const held = Math.floor(phase * 90 / hold) * hold / 90;
    const raw = fract(held) < width ? .85 : -.85;
    const mixed = raw * (p.syBitsBalance / 127) + Math.sin(held * 977) * (1 - p.syBitsBalance / 127) * .7;
    return Math.round(mixed * levels) / levels;
  };
}
function ChipDisplay({ patch: p }: { patch: Patch }) {
  const offsets = [0, p.syOf2, p.syOf3, p.syOf4];
  const max = Math.max(12, ...offsets.map(Math.abs));
  const y = (st: number) => H / 2 - st / max * (H / 2 - 9);
  const gate = clamp(p.syArpGate, .1, 1);
  return <Plot>
    <line className="plot-axis" x1="0" x2={W} y1={H / 2} y2={H / 2} />
    {Array.from({ length: 8 }, (_, i) => {
      const st = offsets[i % 4], x = i * W / 8;
      return <g key={i}><rect className="plot-step" x={x + 2} y={y(st) - 3} width={(W / 8 - 4) * gate} height="6" rx="1" />
        {i % 4 === 0 && <line className="plot-axis" x1={x} x2={x} y1="4" y2={H - 4} />}</g>;
    })}
  </Plot>;
}
function SwarmPlot({ detune, mix, levels, main }: { detune: number; mix: number; levels: readonly number[]; main?: (phase: number) => number }) {
  const voice = (k: number) => (phase: number) => {
    const spread = (k - (levels.length - 1) / 2) / levels.length;
    return 2 * fract(phase * (1 + spread * detune / 300) + k * .17) - 1;
  };
  const sample = (f: (phase: number) => number) => line(Array.from({ length: 121 }, (_, i): Point => [i / 120 * W, H / 2 - f(i / 120 * 2) * (H / 2 - 8)]));
  return <svg className="machine-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    <line className="plot-axis" x1="0" x2={W} y1={H / 2} y2={H / 2} />
    {levels.map((level, k) => <path key={k} className="plot-swarm" style={{ opacity: .15 + .55 * level * mix }} d={sample(voice(k))} />)}
    {main && <path className="plot-line" style={{ opacity: .35 + .65 * (1 - mix) }} d={sample(main)} />}
  </svg>;
}
const CHORD_NOTES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
function chordNotes(p: Patch) {
  const notes = [...(chordModes[Math.round(p.syChordType)]?.[1] ?? [0, 4, 7])] as number[];
  for (let i = 0; i < Math.round(p.syInversion) && i < notes.length - 1; i++) notes[i] += 12;
  return notes.sort((a, b) => a - b);
}
function ChordDisplay({ patch: p }: { patch: Patch }) {
  const notes = chordNotes(p), whites = [0, 2, 4, 5, 7, 9, 11], blacks = [1, 3, 6, 8, 10];
  const levels = [p.syChordLevel1, p.syChordLevel2, p.syChordLevel3, p.syChordLevel4];
  const keyWidth = W / 21;
  const lit = (n: number) => { const i = notes.indexOf(n); return i < 0 ? 0 : .35 + .65 * (levels[i] ?? 1); };
  return <svg className="machine-plot chord-keys" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    {Array.from({ length: 21 }, (_, i) => {
      const note = Math.floor(i / 7) * 12 + whites[i % 7];
      return <rect key={`w${i}`} className="key-white" x={i * keyWidth + .5} y="2" width={keyWidth - 1} height={H - 4} rx="1"
        style={{ opacity: 1, fill: lit(note) ? `rgba(229,172,134,${lit(note)})` : undefined }} />;
    })}
    {Array.from({ length: 3 }, (_, octave) => blacks.map((b) => {
      const note = octave * 12 + b, before = whites.filter((w) => w < b).length + octave * 7;
      return <rect key={`b${note}`} className="key-black" x={before * keyWidth - keyWidth * .32} y="2" width={keyWidth * .64} height={H * .58} rx="1"
        style={{ fill: lit(note) ? `rgba(229,172,134,${lit(note)})` : undefined }} />;
    }))}
  </svg>;
}
export const chordCaption = (p: Patch) => `${chordModes[Math.round(p.syChordType)]?.[0] ?? ""} · ${chordNotes(p).map((n) => CHORD_NOTES[n % 12]).join(" ")}`;
function ToyDisplay({ patch: p }: { patch: Patch }) {
  const fx = (r: number) => clamp(Math.log2(r) / 4.2) * (W - 16) + 8;
  const partials = Array.from({ length: 8 }, (_, i) => {
    const k = i + 1, ratio = k ** (1 + p.syForm * .55) * (1 + i * p.syPartialDetune / 400);
    return { ratio, level: clamp((1 - i / 9) * (.35 + .65 * p.syBrightness) * (i ? .55 + .45 * p.syPartial : 1)) };
  });
  return <Plot>
    {partials.map(({ ratio, level }, i) => <line key={i} className="plot-partial" x1={fx(ratio)} x2={fx(ratio)} y1={H - 4} y2={H - 4 - level * (H - 14)} />)}
    <path className="plot-click" d={line([[2, H - 4], [3, H - 4 - p.syImpact * (H - 12)], [12, H - 4]])} />
  </Plot>;
}

export function TonalDisplay({ patch: p }: { patch: Patch }) {
  switch (Math.round(p.tonalMachine)) {
    case 0: return <WavePlot value={toneWave(p)} ghost={(phase) => basicWave(p.syModWave, phase * p.syRatio) * .6} />;
    case 1: { const dual = dualWave(p); return <WavePlot value={dual.value} ghost={dual.a} />; }
    case 2: return <WavePlot value={rawWave(p)} />;
    case 3: return <WavePlot value={bitsWave(p)} cycles={2} />;
    case 4: return <ChipDisplay patch={p} />;
    case 5: return <SwarmPlot detune={p.sySwarmDetune} mix={p.sySwarmMix} levels={[1, 1, 1, 1, 1, 1]} main={(phase) => basicWave(2, phase)} />;
    case 6: return <ChordDisplay patch={p} />;
    default: return <ToyDisplay patch={p} />;
  }
}
export function tonalCaption(p: Patch) {
  const name = TONAL_NAMES[Math.round(p.tonalMachine)];
  switch (Math.round(p.tonalMachine)) {
    case 0: return `${name} · ratio ${p.syRatio.toFixed(2)} · mod ${percent(p.syMod)}`;
    case 1: return `${name} · ${dualWave(p).mode.label}`;
    case 2: return `${name} · ${signedSt(p.syDetune)} osc 2`;
    case 3: return `${name} · ${Math.round(p.syBitDepth)} bit · rate −${percent(p.sySampleReduce)}`;
    case 4: return `${name} · ${chipModes[Math.round(p.syChipWave)] ?? ""} · steps 0 ${[p.syOf2, p.syOf3, p.syOf4].map((v) => signedSt(v).replace(" st", "")).join(" ")}`;
    case 5: return `${name} · ${p.sySwarmDetune.toFixed(0)} ct · mix ${percent(p.sySwarmMix)}`;
    case 6: return `${name} · ${chordCaption(p)}`;
    default: return `${name} · form ${percent(p.syForm)} · impact ${percent(p.syImpact)}`;
  }
}

/* ------------------------------------------------------------ LKTRN Utility */
function useSamplePeaks(id: string | null) {
  return useMemo(() => {
    const descriptor = id ? SAMPLE_LIBRARY.find((s) => s.id === id) : undefined;
    if (!descriptor) return null;
    const data = sampleData(descriptor, 8000), count = 120, stride = Math.max(1, Math.floor(data.length / count));
    return Array.from({ length: count }, (_, i) => {
      let peak = 0;
      for (let j = 0; j < stride; j++) peak = Math.max(peak, Math.abs(data[i * stride + j] ?? 0));
      return peak;
    });
  }, [id]);
}
function TwinLane({ patch: p, slot }: { patch: Patch; slot: 1 | 2 }) {
  const sample = twinSelection(slot === 1 ? p.twSample1 : p.twSample2);
  const peaks = useSamplePeaks(sample?.id ?? null);
  const start = clamp(slot === 1 ? p.twStart1 : p.twStart2), end = clamp(slot === 1 ? p.twEnd1 : p.twEnd2);
  const level = slot === 1 ? 1 - p.twMix * .6 : .4 + p.twMix * .6;
  const top = slot === 1 ? 2 : H / 2 + 1, height = H / 2 - 3, mid = top + height / 2;
  const x0 = start * W, x1 = Math.max(start, end) * W;
  return <g className={`twin-lane lane-${slot}`} style={{ opacity: .45 + .55 * level }}>
    {peaks ? <path className="plot-sample" d={`${line(peaks.map((v, i): Point => [i / (peaks.length - 1) * W, mid - v * (height / 2 - 1)]))}${
      line([...peaks].reverse().map((v, i): Point => [(1 - i / (peaks.length - 1)) * W, mid + v * (height / 2 - 1)])).replace("M", "L")}Z`} />
      : <line className="plot-axis" x1="0" x2={W} y1={mid} y2={mid} />}
    <rect className="plot-mask" x="0" y={top} width={x0} height={height} />
    <rect className="plot-mask" x={x1} y={top} width={W - x1} height={height} />
    <line className="plot-marker" x1={x0} x2={x0} y1={top} y2={top + height} />
    <line className="plot-marker" x1={x1} x2={x1} y1={top} y2={top + height} />
  </g>;
}
/** Both Twinshot slots in one view: slot 1 above, slot 2 below. */
export function TwinDisplay({ patch }: { patch: Patch }) {
  return <svg className="machine-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    <TwinLane patch={patch} slot={1} />
    <line className="plot-axis" x1="0" x2={W} y1={H / 2} y2={H / 2} />
    <TwinLane patch={patch} slot={2} />
  </svg>;
}
export function twinSampleName(p: Patch, slot: 1 | 2) {
  const sample = twinSelection(slot === 1 ? p.twSample1 : p.twSample2);
  const { reverse } = decodeTwinChoice(slot === 1 ? p.twLoop1 : p.twLoop2);
  const name = sample?.id ? sample.name : (slot === 1 ? p.twinSampleName1 : p.twinSampleName2) || "Imported sample";
  return `${name}${reverse ? " (rev)" : ""}`;
}
const NOISE_SLOPES = [0, -3, -6, 3, 6];
function NoiseGenDisplay({ patch: p }: { patch: Patch }) {
  const slope = NOISE_SLOPES[Math.round(p.utNoiseType)] ?? 0;
  const q = .7 + p.utRes * 6;
  const points = Array.from({ length: 141 }, (_, i): Point => {
    const hz = 20 * 1000 ** (i / 140);
    const tilt = slope * Math.log2(hz / 1000) / 6;
    const hp = 1 / Math.sqrt(1 + (p.utHP / hz) ** 4);
    const ratio = hz / p.utLP;
    const lp = 1 / Math.sqrt((1 - ratio * ratio) ** 2 + (ratio / q) ** 2);
    const db = 20 * Math.log10(Math.max(1e-4, hp * Math.min(lp, 8))) + tilt;
    return [i / 140 * W, H - 4 - clamp((db + 36) / 54) * (H - 10)];
  });
  return <Plot><g className="plot-noise"><path className="plot-fill" d={area(points)} /><path className="plot-line" d={line(points)} /></g></Plot>;
}
function ImpulseDisplay({ patch: p }: { patch: Patch }) {
  const length = Math.max(.01, p.utAttack + p.utWidth + p.utImpulseDecay + p.utSecondDelay * (p.utSecondLevel > 0 ? 1 : 0)) * 1.15;
  const shape = Math.round(p.utShape), sign = p.utPolarity >= .5 ? -1 : 1;
  const pulse = (t: number) => {
    if (t < 0) return 0;
    const attack = p.utAttack ? clamp(t / p.utAttack) : 1;
    if (t < p.utAttack + p.utWidth) {
      const x = clamp((t - p.utAttack) / Math.max(.0001, p.utWidth));
      const body = shape === 1 ? 1 - Math.abs(2 * x - 1) : shape === 2 ? Math.sin(Math.PI * x) ** 2 : shape === 3 ? (x < .5 ? 1 : -1) : 1;
      return attack * body;
    }
    return Math.exp(-(t - p.utAttack - p.utWidth) / Math.max(.0005, p.utImpulseDecay / 4.6)) * (shape === 3 ? -.3 : .6);
  };
  const points = Array.from({ length: 241 }, (_, i): Point => {
    const t = i / 240 * length;
    const v = sign * (pulse(t) + p.utSecondLevel * pulse(t - p.utSecondDelay));
    return [i, H / 2 - clamp(v, -1, 1) * (H / 2 - 6)];
  });
  return <svg className="machine-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    <line className="plot-axis" x1="0" x2={W} y1={H / 2} y2={H / 2} />
    <path className="plot-line" d={line(points)} />
  </svg>;
}
export function UtilityDisplay({ patch: p }: { patch: Patch }) {
  const machine = Math.round(p.utilityMachine);
  return machine === 0 ? <TwinDisplay patch={p} /> : machine === 1 ? <NoiseGenDisplay patch={p} /> : <ImpulseDisplay patch={p} />;
}
export function utilityCaption(p: Patch) {
  const name = UTILITY_NAMES[Math.round(p.utilityMachine)];
  if (Math.round(p.utilityMachine) === 0) return `${name} · 1 ${twinSampleName(p, 1)} · 2 ${twinSampleName(p, 2)}`;
  if (Math.round(p.utilityMachine) === 1) return `${name} · HP ${formatHz(p.utHP)} · LP ${formatHz(p.utLP)}`;
  return `${name} · ${formatTime(p.utWidth)} · echo ${formatTime(p.utSecondDelay)}`;
}

/* ------------------------------------------------------------ DN II */
export function SwarmMainDisplay({ patch: p }: { patch: Patch }) {
  return <WavePlot value={(phase) => basicWave(p.dnMainWave, phase / 2 ** Math.round(p.sySubOct))} cycles={2} />;
}
export function SwarmVoicesDisplay({ patch: p }: { patch: Patch }) {
  const levels = ([1, 2, 3, 4, 5, 6] as const).map((i) => p[`dnSwarmLevel${i}`]);
  return <SwarmPlot detune={p.sySwarmDetune} mix={p.sySwarmMix} levels={levels} />;
}
function phaseDistort(phase: number, amount: number) {
  const pivot = .5 + .47 * amount;
  return phase < pivot ? .5 * phase / pivot : .5 + .5 * (phase - pivot) / (1 - pivot);
}
function harmonicShape(phase: number, shape: number) {
  const s = (k: number) => Math.sin(TAU * phase * k), x = Math.abs(shape);
  if (!shape) return s(1);
  return (s(1) + (s(2) * (shape > 0 ? .49 - .41 * x : .2) + s(3) * (.21 + .12 * x) + s(shape > 0 ? 5 : 6) * .19 * x) * x) / (1 + x * .2);
}
function primaryTable(phase: number, position: number) {
  const index = Math.min(2, Math.floor(position * 3)), x = position * 3 - index;
  return basicWave(index, phase) * (1 - x) + basicWave(index + 1, phase) * x;
}
export function WavetoneDisplay({ patch: p, osc }: { patch: Patch; osc: 1 | 2 }) {
  const position = osc === 1 ? p.wtWave1 : p.wtWave2, pd = osc === 1 ? p.wtPd1 : p.wtPd2;
  const harmonic = Math.round(osc === 1 ? p.wtTable1 : p.wtTable2) === 1, fold = osc === 1 ? p.wtFold1 : p.wtFold2;
  const ratio = osc === 1 ? 1 : 2 ** ((p.wtTune2 - p.wtTune1) / 12);
  return <WavePlot cycles={2 * ratio} value={(phase) => {
    const distorted = phaseDistort(fract(phase), pd);
    const v = harmonic ? harmonicShape(distorted, position * 2 - 1) : primaryTable(distorted, position);
    return fold > 0 ? Math.sin(v * (1 + fold * 4) * Math.PI / 2) : v;
  }} />;
}
export const wavetoneCaption = (p: Patch, osc: 1 | 2) => `OSC ${osc} · ${["PRIMARY", "HARMONIC"][Math.round(osc === 1 ? p.wtTable1 : p.wtTable2)]} · ${
  signedSt(osc === 1 ? p.wtTune1 : p.wtTune2)}`;

/** Three FM Drum layers over time: FM body, filtered noise and transient. */
export function DrumLayersDisplay({ patch: p }: { patch: Patch }) {
  const body: Layer = { kind: "body", level: p.ddBodyLevel, hold: p.ddBodyHold, decay: p.ddBodyDecay >= 127 ? 9 : oneShotDecay(p.ddBodyDecay) };
  const noise: Layer = { kind: "noise", level: p.ddNoiseLevel * 1.4, hold: p.ddNoiseHold, decay: p.ddNoiseDecay >= 127 ? 9 : oneShotDecay(p.ddNoiseDecay) };
  const hit: Layer = { kind: "click", level: Math.round(p.ddTransient) ? p.ddTransientLevel : 0, decay: p.ddTransientLength / 3 };
  const length = Math.min(2.5, Math.max(.08, body.hold! + body.decay, noise.hold! + noise.decay) * 1.05);
  return <><span className="display-legend"><i className="body" />BODY <i className="noise" />NOISE</span>
    <HitPlot model={{ length, layers: [body, noise, hit], pitch: { depth: p.ddSweepDepth, time: p.ddSweepTime }, caption: "" }} /></>;
}

type Node = { id: number; label: string; x: number; y: number };
type Edge = readonly [number, number];
function RoutingDiagram({ nodes, edges, outputs, feedback, label, muted = [], width, height, w, h }: {
  nodes: Node[]; edges: readonly Edge[]; outputs: readonly (readonly [number, string])[]; feedback?: number; label: string; muted?: readonly number[];
  width: number; height: number; w: number; h: number;
}) {
  const id = useId().replaceAll(":", "");
  const at = (n: number) => nodes.find((node) => node.id === n)!;
  return <svg className="machine-routing" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
    <defs><marker id={`${id}-arrow`} markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto">
      <path d="M0 0L5 2.5L0 5" fill="none" stroke="currentColor" /></marker></defs>
    {edges.map(([from, to]) => {
      const a = at(from), b = at(to);
      const x1 = a.x + w / 2, y1 = a.y, x2 = b.x - w / 2 - 2, y2 = b.y;
      const mid = (x1 + x2) / 2;
      return <path key={`${from}-${to}`} className="route-mod" markerEnd={`url(#${id}-arrow)`}
        d={x2 > x1 + 4 ? `M${x1},${y1}C${mid},${y1} ${mid},${y2} ${x2},${y2}` : `M${a.x},${a.y + h / 2}L${b.x},${b.y - h / 2 - 2}`} />;
    })}
    {outputs.map(([n, text]) => {
      const a = at(n);
      return <g key={text}><path className="route-out" markerEnd={`url(#${id}-arrow)`} d={`M${a.x + w / 2},${a.y}L${width - 15},${a.y}`} />
        <text className="route-label" x={width - 7} y={a.y + 3}>{text}</text></g>;
    })}
    {nodes.map((node) => <g key={node.id} className={`route-node ${outputs.some(([n]) => n === node.id) ? "carrier" : ""} ${muted.includes(node.id) ? "muted" : ""}`}>
      <rect x={node.x - w / 2} y={node.y - h / 2} width={w} height={h} rx="3" />
      <text x={node.x} y={node.y + 3}>{node.label}</text>
      {feedback === node.id && <path className="route-feedback" d={`M${node.x - 6},${node.y - h / 2}C${node.x - 6},${node.y - h / 2 - 8} ${node.x + 6},${node.y - h / 2 - 8} ${node.x + 6},${node.y - h / 2}`} />}
    </g>)}
  </svg>;
}
/** C, A, B1, B2 placed by modulation depth: carriers right, modulators left. */
export function ToneAlgorithmDisplay({ patch: p }: { patch: Patch }) {
  const index = Math.round(p.dtAlgorithm);
  const [, inputs, feedback, y] = DN_TONE_ROUTES[index];
  const names = ["C", "A", "B1", "B2"];
  const edges: Edge[] = inputs.flatMap((sources, target) => sources.map((source): Edge => [source, target]));
  const targets = (op: number) => edges.filter(([source]) => source === op).map(([, target]) => target);
  const depth = new Map<number, number>([[0, 0]]);
  if (!targets(y).length) depth.set(y, 0);
  for (let pass = 0; pass < 4; pass++) for (let op = 1; op < 4; op++) {
    const known = targets(op).map((t) => depth.get(t)).filter((d): d is number => d !== undefined);
    if (known.length && !depth.has(op)) depth.set(op, 1 + Math.min(...known));
  }
  const used = new Set(edges.flat().concat([0, y]));
  const maxDepth = Math.max(...depth.values());
  const columns = new Map<number, number[]>();
  for (let op = 0; op < 4; op++) {
    const d = depth.get(op) ?? maxDepth + 1;
    columns.set(d, [...(columns.get(d) ?? []), op]);
  }
  const span = Math.max(...columns.keys());
  const nodes: Node[] = [];
  for (const [d, ops] of columns) ops.forEach((op, i) => nodes.push({
    id: op, label: names[op], x: 124 - (span ? d / span : 0) * 106, y: 32 + (i - (ops.length - 1) / 2) * 20,
  }));
  return <RoutingDiagram width={176} height={64} w={28} h={14} label={`Algorithmus ${index + 1}: ${edges.map(([a, b]) => `${names[a]} → ${names[b]}`).join(", ")}; X = C, Y = ${names[y]}`}
    nodes={nodes} edges={edges} outputs={[[0, "X"], [y, "Y"]]} feedback={feedback} muted={[0, 1, 2, 3].filter((op) => !used.has(op))} />;
}
export function DrumAlgorithmDisplay({ patch: p }: { patch: Patch }) {
  const index = Math.round(p.ddAlgorithm);
  const [chainBA, chainAB, parallel, feedback] = DN_DRUM_ROUTES[index];
  const edges: Edge[] = [];
  if (chainBA) edges.push([2, 1]);
  if (chainAB) edges.push([1, 2]);
  if (!chainAB) edges.push([1, 0]);
  if (chainAB || parallel) edges.push([2, 0]);
  const direct = index >= 4;
  const left = chainAB ? 1 : 2, middle = chainAB ? 2 : 1;
  const chained = chainBA || chainAB;
  const nodes: Node[] = [
    { id: 0, label: "C", x: 78, y: 24 },
    { id: middle, label: middle === 1 ? "A" : "B", x: chained ? 46 : 32, y: chained ? 24 : 12 },
    { id: left, label: left === 1 ? "A" : "B", x: chained ? 14 : 32, y: chained ? 24 : 36 },
  ];
  if (direct) nodes.find((node) => node.id === 2)!.y = 50;
  return <RoutingDiagram width={120} height={62} w={22} h={13} label={`Algorithmus ${index + 1}`} nodes={nodes} edges={edges}
    outputs={direct ? [[0, "OUT"], [2, "B"]] : [[0, "OUT"]]} feedback={feedback} />;
}

/* ------------------------------------------------------------ section graphs */
const elPower = (x: number, curve: number) => curve ? x ** (2 ** (-2 * curve)) : x;
const toneOffset = (base: number, offset: number, min: number, max: number) => offset < 0 ? base + (min - base) * -offset : base + (max - base) * offset;
const bias = (base: number, offset: number) => offset < 0 ? base * (1 + offset) : base + (1 - base) * offset;
type ToneEnv = { delay: number; attack: number; decay: number; end: number; curveA: number; curveD: number; gated: boolean };
function toneEnvelope(p: Patch, op: "A" | "B" | "B1" | "B2"): ToneEnv {
  if (op === "A") return { delay: p.dtDelayA, attack: p.dtAttackA, decay: p.dtDecayA, end: p.dtEndA, curveA: p.dtCurveAA, curveD: p.dtCurveAD, gated: Math.round(p.dtTrigA) === 0 };
  const base = { delay: p.dtDelayB, attack: p.dtAttackB, decay: p.dtDecayB, end: p.dtEndB, curveA: 0, curveD: 0, gated: Math.round(p.dtTrigB) === 0 };
  if (op === "B") return base;
  const one = op === "B1";
  return { ...base, attack: toneOffset(p.dtAttackB, one ? p.dtAttackB1 : p.dtAttackB2, 0, 4),
    decay: toneOffset(p.dtDecayB, one ? p.dtDecayB1 : p.dtDecayB2, .003, 7), end: bias(p.dtEndB, one ? p.dtEndB1 : p.dtEndB2),
    curveA: one ? p.dtCurveB1A : p.dtCurveB2A, curveD: one ? p.dtCurveB1D : p.dtCurveB2D };
}
function envPoints(env: ToneEnv, total: number): Point[] {
  const hold = env.gated ? total * .25 : 0;
  return Array.from({ length: 161 }, (_, i): Point => {
    const t = i / 160 * total, local = t - env.delay;
    let v = 0;
    if (local >= 0) v = local < env.attack ? elPower(local / Math.max(1e-5, env.attack), env.curveA)
      : local < env.attack + hold ? 1 : 1 + (env.end - 1) * elPower(clamp((local - env.attack - hold) / env.decay), env.curveD);
    return [i / 160 * W, H - 4 - v * (H - 10)];
  });
}
/** FM Tone operator envelope; B1 and B2 draw the shared B envelope dashed. */
export function ToneEnvelopeGraph({ patch, op }: { patch: Patch; op: "A" | "B" | "B1" | "B2" }) {
  const env = toneEnvelope(patch, op), base = op.length === 2 ? toneEnvelope(patch, "B") : undefined;
  const total = Math.max(.05, ...[env, base].filter((e): e is ToneEnv => !!e).map((e) => (e.delay + e.attack + e.decay) * 1.45));
  return <div className="section-graph" role="img" aria-label={`Hüllkurve ${op}: Delay ${formatTime(env.delay)}, Attack ${formatTime(env.attack)}, Decay ${formatTime(env.decay)}, End ${percent(env.end)}`}>
    <span className="source-caption">ENVELOPE {op} · {env.gated ? "GATED" : "TRIGGERED"} · {formatTime(env.attack)} / {formatTime(env.decay)} → {percent(env.end)}</span>
    <svg className="machine-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <line className="plot-axis" x1="0" x2={W} y1={H - 4} y2={H - 4} />
      {base && <path className="plot-ghost" d={line(envPoints(base, total))} />}
      <path className="plot-line" d={line(envPoints(env, total))} />
    </svg>
  </div>;
}
/** FM Drum operators A and B: attack, decay and end level of their AD envelopes. */
export function DrumOperatorGraph({ patch: p, op }: { patch: Patch; op: "A" | "B" }) {
  const ops = [[p.ddAttackA, p.ddDecayA, p.ddEndA], [p.ddAttackB, p.ddDecayB, p.ddEndB]] as const;
  const total = Math.max(.03, ...ops.map(([a, d]) => (a + d) * 1.5));
  const points = ([a, d, end]: readonly number[]) => Array.from({ length: 161 }, (_, i): Point => {
    const t = i / 160 * total;
    const v = t < a ? t / Math.max(1e-5, a) : end + (1 - end) * Math.exp(-(t - a) / Math.max(1e-4, d / 4.6));
    return [i / 160 * W, H - 4 - v * (H - 10)];
  });
  const [current, other] = op === "A" ? [ops[0], ops[1]] : [ops[1], ops[0]];
  return <div className="section-graph" role="img" aria-label={`Operator ${op}: Attack ${formatTime(current[0])}, Decay ${formatTime(current[1])}, End ${percent(current[2])}`}>
    <span className="source-caption">OPERATOR {op} · {formatTime(current[0])} / {formatTime(current[1])} → {percent(current[2])} · OP {op === "A" ? "B" : "A"} GESTRICHELT</span>
    <svg className="machine-plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <line className="plot-axis" x1="0" x2={W} y1={H - 4} y2={H - 4} />
      <path className="plot-ghost" d={line(points(other))} />
      <path className="plot-line" d={line(points(current))} />
    </svg>
  </div>;
}

/* ---------------------------------------------------- Plaits · Braids · Rings */
/** What the voice DSP renders (mi-preview.ts): two periods of C4 for the
 * oscillators, the amplitude over 1.2 s for resonators, words and noise. */
export function MiDisplay({ patch }: { patch: Patch }) {
  const deferred = useDeferredValue(patch), own = playsTables(deferred) ? deferred.wtTable : null, table = useWavetable(own);
  const preview = useMemo(() => own && !table ? undefined : renderMiPreview(deferred, table), [deferred, own, table]);
  if (!preview) return null;
  const points = Array.from(preview.points, (v, i): Point => [i / (preview.points.length - 1) * W,
    preview.kind === "wave" ? H / 2 - clamp(v, -1, 1) * (H / 2 - 7) : H - 4 - clamp(v) * (H - 12)]);
  if (preview.kind === "wave") return <WavePlot value={(phase) => preview.points[Math.min(preview.points.length - 1, Math.round(phase / 2 * (preview.points.length - 1)))]} />;
  return <Plot><g className="plot-body"><path className="plot-fill" d={area(points)} /><path className="plot-line" d={line(points)} /></g></Plot>;
}
export function miCaption(p: Patch) {
  switch (p.engine) {
    case "plaits": {
      const machine = Math.round(p.plMachine), name = PLAITS_NAMES[machine].toUpperCase();
      if (machine === 0) return `${name} · T${Math.min(8, Math.floor(Math.min(p.plHarmonics * 1.05, 1) * 7) + 1)}`;
      if (machine === 1) {
        const bank = speechWordBank(p.plHarmonics);
        if (bank < 0) return `${name} · ${p.plHarmonics * 6 <= 1 ? "FORMANT" : p.plHarmonics * 6 < 2 ? "SAM / LPC" : "LPC VOWELS"}`;
        const words = MI_LPC_WORDS[bank];
        return `${name} · ${words[Math.min(words.length - 1, Math.floor(p.plMorph * words.length))].toUpperCase()}`;
      }
      if (machine === 2) return `${name} · ${p.pmdMode >= .5 ? "CONTINUOUS" : "STRIKE"}`;
      if (machine === 5) return `${name} · ${p.pswTrigger >= .5 ? "FREE" : "BURST"}`;
      if (machine === 6) {
        // The banks 1–4 blend, on the way back (4–1) they switch in steps.
        const bank = Math.round(p.plHarmonics * 6.9999), stepped = bank > 3;
        const at = stepped ? 7 - bank : bank;
        return `${name} · ${at === 3 && p.wtTable ? p.wtTableName : PLAITS_BANK_NAMES[at].toUpperCase()}${stepped ? " · STEP" : ""}`;
      }
      return name;
    }
    case "braids": {
      const machine = Math.round(p.brMachine);
      if (machine === 3) return `QPSK · 0x${Math.min(255, Math.round(p.brColor * 32767) >> 7).toString(16).padStart(2, "0").toUpperCase()}`;
      if (machine === 4) return `WTBL · ${BRAIDS_TABLE_NAMES[Math.min(19, Math.floor(p.brColor * 20))].toUpperCase()}`;
      if (machine === 5) return `WMAP · X${Math.round(p.brTimbre * 15) + 1} Y${Math.round(p.brColor * 15) + 1}`;
      if (machine === 6) return `WLIN · ${Math.min(63, Math.floor(p.brTimbre * 64)) + 1} / 64`;
      if (machine === 7) return `WTx4 · ${BRAIDS_CHORD_NAMES[Math.min(15, Math.round(p.brColor * 16))]}`;
      return BRAIDS_NAMES[machine];
    }
    case "rings": {
      const machine = Math.round(p.rgMachine), poly = RINGS_POLYPHONY[Math.round(p.rgPoly)] ?? 1;
      const name = RINGS_NAMES[machine].toUpperCase();
      if (machine === 2 && p.rsyMode >= .5) {
        const chord = Math.min(10, Math.round(p.rgStructure * 10));
        return `${name} · ${(poly === 4 ? RINGS_DYAD_NAMES : RINGS_CHORD_NAMES)[chord]}`;
      }
      return `${name} · POLY ${poly}`;
    }
    default: return "";
  }
}

/* ------------------------------------------------------- siren & riser */
/** The shared curve over the sound's length at the project tempo: volume
 * (with gate and pulse), pitch and filter, with a tick on every bar. */
export function RiserDisplay({ patch: p, tempo = 120 }: { patch: Patch; tempo?: number }) {
  const model = useMemo(() => {
    const seconds = riserSeconds(p, tempo), beatsPerSecond = tempo / 60, n = 720;
    const mode = Math.round(p.rsMode), pulseShape = Math.round(p.rsPulseShape);
    const rate = RISER_RATES[Math.round(p.rsRate)] ?? 1, pulseRate = RISER_PULSES[Math.round(p.rsPulseRate)] ?? 4;
    const low = Math.min(0, p.rsRange), high = Math.max(0, p.rsRange, 1e-6);
    let cycle = 0, pulse = 0;
    const amp: Point[] = [], pitch: Point[] = [], filter: Point[] = [];
    for (let i = 0; i <= n; i++) {
      const x = i / n, dt = seconds / n;
      const c = riserCurve(mode, x, cycle, p.rsShape);
      const level = (1 - p.rsAmpCurve * (1 - c)) * riserGate(mode, cycle) * riserPulse(pulseShape, pulse, p.rsPulseDepth);
      const px = x * W;
      amp.push([px, H - 4 - clamp(level) * (H - 12)]);
      pitch.push([px, H - 6 - clamp((p.rsRange * c - low) / (high - low)) * (H - 16)]);
      const cutoff = clamp(p.rsCutoff * 2 ** (p.rsFilterRange * c), 20, 20000);
      filter.push([px, H - 6 - clamp(Math.log(cutoff / 20) / Math.log(1000)) * (H - 16)]);
      cycle += rate * 2 ** (2 * p.rsAccel * x) * beatsPerSecond * dt;
      pulse += pulseRate * 2 ** (2 * p.rsPulseAccel * c) * beatsPerSecond * dt;
    }
    const bars = seconds * beatsPerSecond / BEATS_PER_BAR;
    const ticks = bars <= 64 ? Array.from({ length: Math.floor(bars) + 1 }, (_, i) => i / bars * W).filter((x) => x > 0 && x < W) : [];
    return { amp, pitch, filter, ticks };
  }, [p, tempo]);
  return <><span className="display-legend"><i className="body" />AMP <i className="pitch" />PITCH <i className="noise" />FILTER</span>
    <Plot>
      {model.ticks.map((x) => <line key={x} className="plot-axis" x1={x} x2={x} y1={4} y2={H - 4} />)}
      <g className="plot-body"><path className="plot-fill" d={area(model.amp)} /><path className="plot-line" d={line(model.amp)} /></g>
      <path className="plot-ghost" d={line(model.filter)} />
      <path className="plot-pitch" d={line(model.pitch)} />
    </Plot></>;
}
export function riserCaption(p: Patch, tempo = 120) {
  const mode = RISER_MODES[Math.round(p.rsMode)] ?? "Riser";
  const seconds = riserSeconds(p, tempo);
  const length = p.rsSync >= .5 ? `${seconds.toFixed(1)} s`
    : `${RISER_BARS[Math.round(p.rsLength)]} ${RISER_BARS[Math.round(p.rsLength)] === 1 ? "TAKT" : "TAKTE"} · ${seconds.toFixed(1)} s`;
  return `${mode.toUpperCase()} · ${length} · ${p.rsRange > 0 ? "+" : ""}${Math.round(p.rsRange)} st`;
}

/* ------------------------------------------------------- acoustic instruments */
/** The player's pressure over a held note (bow, breath or e-bow), or the ring
 * of a strike, with the vibrato as the pitch line: the same envelope rules as
 * the voice (acoustic-dsp.ts), drawn over 2.4 s with the note released at 1.7 s. */
export function AcousticDisplay({ patch: p, tempo = 120 }: { patch: Patch; tempo?: number }) {
  const model = useMemo(() => {
    const seconds = 2.4, off = 1.7, n = 480, artic = Math.round(p.acArtic), kind = Math.round(p.acModel);
    const attack = Math.max(.002, p.acAttack), release = Math.max(.005, p.acRelease);
    const strokes = (ACOUSTIC_TREMOLO[Math.round(p.acTremRate)] ?? 4) * tempo / 60;
    // Ring after a strike or after the bow: the decay control, metal longer.
    const ring = kind === 4 ? 9 * 2 ** (6 * (p.acDecay - .5)) : .4 * 2 ** (6 * p.acDecay);
    const env: Point[] = [], pitch: Point[] = [];
    let e = 0, level = 0;
    for (let i = 0; i <= n; i++) {
      const t = i / n * seconds, dt = seconds / n, x = i / n * W;
      const gate = t < off;
      if (artic >= 3) level = Math.exp(-6.9 * t / ring);
      else {
        const target = gate && !(artic === 2 && t > .09 + Math.min(attack, .02)) ? 1 : 0;
        const tau = target > e ? (artic === 2 ? Math.min(attack, .02) : attack) / 3 : release / 3;
        e += (1 - Math.exp(-dt / tau)) * (target - e);
        const pulse = artic === 1 ? Math.sin(Math.PI * fract(t * strokes)) ** .35 : 1;
        // After the player stops, the instrument rings on (a winds' tube briefly).
        const tail = kind >= 1 && kind <= 3 ? .02 : kind === 4 ? ring : artic === 2 || !gate ? .25 : ring;
        level = Math.max(e * pulse, level * Math.exp(-6.9 * dt / tail));
      }
      env.push([x, H - 4 - clamp(level) * (H - 12)]);
      const fade = p.acVibDelay > 0 ? Math.min(1, t / p.acVibDelay) : 1;
      const cents = p.acVibrato * fade * fade * Math.sin(TAU * p.acVibRate * t);
      pitch.push([x, H / 2 - clamp(cents / 100, -1, 1) * (H / 2 - 8)]);
    }
    return { env, pitch, off: off / seconds * W };
  }, [p, tempo]);
  return <><span className="display-legend"><i className="body" />{Math.round(p.acArtic) >= 3 ? "RING" : "PRESSURE"} <i className="pitch" />VIBRATO</span>
    <Plot>
      <line className="plot-axis" x1={model.off} x2={model.off} y1={4} y2={H - 4} />
      <g className="plot-body"><path className="plot-fill" d={area(model.env)} /><path className="plot-line" d={line(model.env)} /></g>
      {p.acVibrato > 0 && <path className="plot-pitch" d={line(model.pitch)} />}
    </Plot></>;
}
export function acousticCaption(p: Patch) {
  const model = Math.round(p.acModel);
  const part = model === 1 ? (Math.round(p.acBore) >= 1 ? "Conical" : "Cylindrical")
    : model === 4 ? ACOUSTIC_MATERIALS[Math.round(p.acMaterial)]
    : model === 5 ? ACOUSTIC_PREPARATIONS[Math.round(p.acPrep)]
    : ACOUSTIC_BODIES[Math.round(p.acBody)];
  const players = acousticPlayers(p);
  return [ACOUSTIC_MODELS[model] ?? "", part ?? "", ACOUSTIC_ARTICULATIONS[Math.round(p.acArtic)] ?? "", players > 1 ? `${players} players` : "Solo"]
    .join(" · ").toUpperCase();
}

/* ------------------------------------------------------------------- keys */
/** Organs: the drawbars as pulled out (brown for the sub ranks, white for the
 * octaves, black for the fifths and thirds). Pianos, harpsichord and mallets:
 * the ring of middle C over 3 s with the key released at 2 s, as the voice
 * computes it (keys-dsp.ts); electric pianos draw their bell above it. */
export function KeysDisplay({ patch: p }: { patch: Patch }) {
  const model = Math.round(p.kyModel), recorded = recordedModel(model), recordings = useGrand(model);
  const organ = model >= 3 && model <= 6;
  const plot = useMemo(() => {
    if (organ) return null;
    const f = 261.6, seconds = 3, off = 2, n = 300, decay = 2 ** (3 * (p.kyDecay - .5)), rel = Math.max(.005, p.kyRelease);
    const variant = model === 8 ? Math.round(p.kyMallet) : model === 9 ? Math.round(p.kyPiano) : Math.round(p.kyRegister);
    const t60 = model <= 1 ? clamp((model === 0 ? 7 : 3.5) * (220 / f) ** .55, .6, 18) * decay
      : model === 2 ? clamp(4 * (220 / f) ** .4, .4, 9) * decay * (1 - .88 * p.kyMute)
      : model === 7 ? clamp(6 * (220 / f) ** .5, .8, 12) * decay * (variant === 3 ? .22 : 1)
      : model === 8 ? (KEYS_MALLET_MODES[variant]?.[0][1] ?? 1) * (440 / f) ** .45 * decay
      : recorded ? (model === UPRIGHT_MODEL ? 6.5 : 7.5) * decay
      : clamp(16 * (110 / f) ** .62, 1.2, 26) * decay * [1, .65, .7, .8][variant];
    const damped = model !== 8 || variant === 0;
    const env: Point[] = [], bell: Point[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n * seconds, x = i / n * W;
      let level = model <= 1 ? .35 * Math.exp(-6.91 * t / (t60 / 6)) + .65 * Math.exp(-6.91 * t / t60) : Math.exp(-6.91 * t / t60);
      const after = t - off;
      // The recorded pianos: a fast first decay, then the long one; the pedal holds the dampers up.
      if (recorded) {
        level = .55 * Math.exp(-6.91 * t / (t60 / 4)) + .45 * Math.exp(-6.91 * t / t60);
        if (p.kyUnaCorda > 0) level *= 1 - (model === UPRIGHT_MODEL ? .44 : .33 * Math.max(0, 1 - t / 1.2)) * p.kyUnaCorda;
        if (after > 0 && p.kyPedal < .95) level *= Math.exp(-6.91 * after / (damperTime(p.kyRelease, 60) * 10 ** (1.6 * p.kyPedal)));
      } else if (after > 0 && damped) level *= Math.exp(-3 * after / rel);
      env.push([x, H - 4 - clamp(level) * (H - 12)]);
      if (model <= 1) {
        let b = p.kyBell * Math.exp(-6.91 * t / (clamp(.25 * (440 / f) ** .3, .05, 1) * (model === 0 ? 1 : .6)));
        if (after > 0) b *= Math.exp(-3 * after / rel);
        bell.push([x, H - 4 - clamp(b) * (H - 12)]);
      }
    }
    return { env, bell, off: off / seconds * W };
  }, [p, model, recorded, organ]);
  if (organ) {
    const bars = [p.kyDb1, p.kyDb2, p.kyDb3, p.kyDb4, p.kyDb5, p.kyDb6, p.kyDb7, p.kyDb8, p.kyDb9];
    // The reed organ has three ranks: 16′, 8′ and 4′.
    const used = model === 6 ? [0, 2, 3] : [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const colors = ["#8a5a3c", "#8a5a3c", "#e8e2d4", "#e8e2d4", "#2d2d2d", "#e8e2d4", "#2d2d2d", "#2d2d2d", "#e8e2d4"];
    const step = W / 9;
    return <><span className="display-legend"><i className="body" />{model === 6 ? "REEDS" : "DRAWBARS"}</span>
      <Plot>
        {used.map((k) => {
          const length = clamp(bars[k] / 8) * (H - 14);
          return <g key={k}>
            <rect x={k * step + step * .25} y={4} width={step * .5} height={length + 2} rx={2} fill={colors[k]} stroke="currentColor" strokeOpacity={.35} />
            <text x={k * step + step / 2} y={H - 2} textAnchor="middle" fontSize={7} fill="currentColor" opacity={.6}>{KEYS_FOOTAGES[k]}</text>
          </g>;
        })}
      </Plot></>;
  }
  const status = !recorded || recordings.phase === "ready" || recordings.phase === "idle" ? "RING"
    : recordings.phase === "loading" ? `LOADING ${Math.round(recordings.progress * 100)} %` : "NO RECORDINGS";
  return <><span className="display-legend"><i className="body" />{status}{model <= 1 && <><i className="pitch" />BELL</>}</span>
    <Plot>
      <line className="plot-axis" x1={plot!.off} x2={plot!.off} y1={4} y2={H - 4} />
      <g className="plot-body"><path className="plot-fill" d={area(plot!.env)} /><path className="plot-line" d={line(plot!.env)} /></g>
      {model <= 1 && p.kyBell > 0 && <path className="plot-pitch" d={line(plot!.bell)} />}
    </Plot></>;
}
export function keysCaption(p: Patch) {
  const model = Math.round(p.kyModel);
  const part = model === 2 ? KEYS_PICKUPS[Math.round(p.kyPickups)]
    : model === 4 || model === 5 ? KEYS_STOPS[Math.round(p.kyStop)]
    : model === 7 ? KEYS_REGISTERS[Math.round(p.kyRegister)]
    : model === 8 ? KEYS_MALLETS[Math.round(p.kyMallet)]
    : model === 9 ? KEYS_PIANOS[Math.round(p.kyPiano)]
    : model === 3 && Math.round(p.kyPerc) > 0 ? `Perc ${["", "2nd", "3rd"][Math.round(p.kyPerc)]}` : "";
  const rotary = Math.round(p.kyRotary) >= 1 ? `Rotary ${p.kyRotor <= .02 ? "stop" : p.kyRotor < 1.5 ? "slow" : "fast"}` : p.kyTrem > 0 ? "Tremolo" : "";
  if (recordedModel(model)) return [KEYS_MODELS[model], p.kyFelt > .01 ? "Felt" : "", p.kyUnaCorda > .5 ? model === UPRIGHT_MODEL ? "Soft pedal" : "Una corda" : "",
    p.kyPedal >= .5 ? "Pedal" : ""].filter(Boolean).join(" · ").toUpperCase();
  return [KEYS_MODELS[model] ?? "", part, rotary].filter(Boolean).join(" · ").toUpperCase();
}
