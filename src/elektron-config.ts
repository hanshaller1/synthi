import { SY_CONTROLS, TONAL_MACHINES, UTILITY_MACHINES, twinSamples } from "./elektron-syntakt";
import { DN_CONTROLS, DN_MACHINES } from "./elektron-digitone";
import { oneShotDecay } from "./elektron-controls";
import type { Engine, Numbers, Patch } from "./model";

export const ELEKTRON_CONTROLS = { ...SY_CONTROLS, ...DN_CONTROLS };
export type ElektronParam = keyof typeof ELEKTRON_CONTROLS;
export type ElektronEngine = "tonal" | "utility" | keyof typeof DN_MACHINES;
export const ELEKTRON_MACHINES = [...TONAL_MACHINES, ...UTILITY_MACHINES, ...Object.values(DN_MACHINES)];
const paramKeys = Object.keys(ELEKTRON_CONTROLS) as ElektronParam[];
export const isElektronParameter = (id: string): id is ElektronParam => Object.hasOwn(ELEKTRON_CONTROLS, id);
export const isElektronEngine = (id: Engine): id is ElektronEngine =>
  id === "tonal" || id === "utility" || Object.hasOwn(DN_MACHINES, id);
export function elektronMachineIndex(p: Patch) {
  switch (p.engine) {
    case "tonal": return p.tonalMachine;
    case "utility": return 8 + p.utilityMachine;
    case "dnSwarmer": return 11;
    case "dnWavetone": return 12;
    case "dnDrum": return 13;
    case "dnTone": return 14;
    default: return -1;
  }
}
export const elektronMachine = (p: Patch) => ELEKTRON_MACHINES[elektronMachineIndex(p)];
export const ELEKTRON_PARAMS = Object.fromEntries(paramKeys.map((key) => [key, ELEKTRON_CONTROLS[key].range])) as
  Record<ElektronParam, (typeof ELEKTRON_CONTROLS)[ElektronParam]["range"]>;
export const ELEKTRON_DISCRETE = paramKeys.filter((key) => ELEKTRON_CONTROLS[key].options || key === "ddPhaseC");
const keysFor = ({ pages, advanced }: (typeof ELEKTRON_MACHINES)[number]) => [...pages.flat(), ...advanced];
export const ELEKTRON_TARGETS = Object.fromEntries(paramKeys.map((id) => {
  const { label, trigger } = ELEKTRON_CONTROLS[id];
  const machines = ELEKTRON_MACHINES.filter((machine) => keysFor(machine).includes(id));
  const name = machines.length === 1 ? machines[0].name : id === "utilityMachine" ? "LKTRN Utility" : "LKTRN Tonal";
  return [id, { label: name + " · " + label, group: name, trigger: trigger === true }];
})) as Record<ElektronParam, { label: string; group: string; trigger: boolean }>;

export const hasElektronVoiceExtras = (p: Patch) => p.engine !== "utility" || p.utilityMachine === 0;
export function visibleElektronTarget(id: string, p: Patch, locks?: Partial<Numbers>) {
  const engine = p.engine;
  if (engine === "utility" && (locks?.utilityMachine ?? p.utilityMachine) !== 0
    && ["noise", "noiseColor", "unison", "unisonDetune", "unisonWidth"].includes(id)) return false;
  if (!isElektronParameter(id)) return true;
  if (!isElektronEngine(engine)) return false;
  const select = engine === "tonal" ? "tonalMachine" : engine === "utility" ? "utilityMachine" : undefined;
  if (id === select) return true;
  const machine = select && locks?.[select] !== undefined
    ? (engine === "tonal" ? TONAL_MACHINES : UTILITY_MACHINES)[locks[select]!]
    : elektronMachine(p);
  return !!machine && keysFor(machine).includes(id);
}

export type TwinSlot = 1 | 2;
export const twinSelection = (value: number) => twinSamples[Math.floor(value / 2)];
export const twinImportedIndex = (twinSamples.length - 1) * 2;
export const twinPayload = (p: Patch, slot: TwinSlot) => slot === 1 ? p.twinSample1 : p.twinSample2;
export const patchSamplePayloads = (p: Patch) =>
  [p.sample, p.twinSample1, p.twinSample2].filter((data): data is string => !!data);

// The machine envelopes control the lifetime of percussive sounds. Infinite
// decay and looping are held by PHASE's existing gate and release.
export function elektronOneShot(p: Patch, maxForLive = false): number | undefined {
  const varies = (key: ElektronParam) => maxForLive || p.mods.some((r) => r.target === key && r.amount);
  const upper = (key: ElektronParam) => varies(key) ? ELEKTRON_PARAMS[key][1] : p[key];
  if (p.engine === "tonal") {
    // Gate is held by the note; One shot plays the machine's decay to its end,
    // independent of the trig length (see elTonal in elektron-tonal-dsp.ts).
    if (p.syEnvelopeMode < .5) return undefined;
    let length = upper("syDecay");
    switch (p.tonalMachine) {
      case 1: case 2: length = Math.max(upper("syDecay1"), upper("syDecay2")); break;
      case 6: length += 3 * upper("syStrum"); break;
      case 7: {
        // Partials may outlast the body: decay × (.29 + .68 · partial) / (1 + .55 · damping).
        const damping = varies("syDamping") ? ELEKTRON_PARAMS.syDamping[0] : p.syDamping;
        length *= Math.max(1, (.29 + .68 * upper("syPartial")) / (1 + .55 * damping));
        break;
      }
    }
    return length + .015;
  }
  if (p.engine === "utility") {
    if (p.utilityMachine === 0) {
      if (p.twLoop1 || p.twLoop2) return undefined;
      return Math.max(upper("twDecay1"), upper("twDecay2")) + Math.max(Math.abs(p.twOffset), upper("twOffset")) + .015;
    }
    if (p.utilityMachine === 1) {
      if (p.utNoiseDecay >= 127) return undefined;
      return upper("utAttack") + oneShotDecay(Math.min(126, upper("utNoiseDecay"))) + .015;
    }
    return upper("utAttack") + upper("utWidth") + upper("utImpulseDecay") + upper("utSecondDelay") + .015;
  }
  if (p.engine === "dnDrum") {
    if (p.ddBodyDecay >= 127 || p.ddNoiseDecay >= 127 || p.ddAlgorithm >= 4 && p.ddModB * p.ddEndB > 0) return undefined;
    return Math.max(upper("ddBodyHold") + oneShotDecay(Math.min(126, upper("ddBodyDecay"))),
      upper("ddNoiseHold") + oneShotDecay(Math.min(126, upper("ddNoiseDecay"))), upper("ddTransientLength")) + .015;
  }
}

export function randomizeElektronPatch(p: Patch): Partial<Patch> {
  const result: Partial<Patch> = {};
  const machine = elektronMachine(p);
  for (const id of keysFor(machine)) {
    if (id === "syEnvelopeMode") continue;
    const { range: [min, max, initial], options, unit } = ELEKTRON_CONTROLS[id];
    const spread = machine.advanced.includes(id) ? .25 : .55;
    if (id === "twSample1" || id === "twSample2") result[id] = 2 * Math.floor(Math.random() * (twinSamples.length - 1)) + (p[id] % 2);
    else if (options) result[id] = Math.random() < spread / 2 ? Math.floor(Math.random() * options.length) : p[id];
    else if (min > 0 && (unit === "time" || unit === "hz" || unit === "ratio"))
      result[id] = Math.max(min, Math.min(max, initial * 2 ** ((Math.random() * 2 - 1) * spread * 2.5)));
    else result[id] = initial + (min + Math.random() * (max - min) - initial) * spread;
    if (id === "ddPhaseC") result[id] = Math.round(result[id]!);
  }
  return result;
}

export function makeElektronSoundBank(make: (recipe: Partial<Patch>) => Patch): Patch[] {
  return ELEKTRON_MACHINES.map(({ name }, i) => make({
    name,
    engine: i < 8 ? "tonal" : i < 11 ? "utility" : (Object.keys(DN_MACHINES)[i - 11] as keyof typeof DN_MACHINES),
    tonalMachine: i < 8 ? i : 0,
    utilityMachine: i >= 8 && i < 11 ? i - 8 : 0,
    sub: 0, noise: 0, cutoff: 16000, resonance: .707, drive: 0, filterAmount: 0,
    attack: .001, decay: .4, sustain: 1, release: .08, level: .64, mods: [],
  }));
}
