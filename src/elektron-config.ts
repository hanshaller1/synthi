import { SY_CONTROLS, TONAL_MACHINES, UTILITY_MACHINES, twinSamples } from "./elektron-syntakt";
import { DN_CONTROLS, DN_MACHINES } from "./elektron-digitone";
import { oneShotDecay } from "./elektron-controls";
import { TECH_KICK_MACHINE, TK_CONTROLS, randomizeTechKick, techKickLength } from "./tech-kick";
import type { Engine, Numbers, Patch } from "./model";

export const ELEKTRON_CONTROLS = { ...SY_CONTROLS, ...DN_CONTROLS, ...TK_CONTROLS };
export type ElektronParam = keyof typeof ELEKTRON_CONTROLS;
export type ElektronEngine = "tonal" | "utility" | keyof typeof DN_MACHINES | "techKick";
/** Every Elektron machine in one list. A patch stores its engine and, for
 * Tonal and Utility, the machine's position within that family, so a new
 * machine goes at the end of its family (or gets an engine of its own). The
 * position in this list is not saved anywhere: it only numbers the worklet
 * processors and their DSP, which are both built from this list. */
export const ELEKTRON_MACHINE_LIST = [
  ...TONAL_MACHINES.map((machine, index) => ({ engine: "tonal" as ElektronEngine, index, machine })),
  ...UTILITY_MACHINES.map((machine, index) => ({ engine: "utility" as ElektronEngine, index, machine })),
  ...(Object.keys(DN_MACHINES) as (keyof typeof DN_MACHINES)[])
    .map((engine) => ({ engine: engine as ElektronEngine, index: 0, machine: DN_MACHINES[engine] })),
  { engine: "techKick" as ElektronEngine, index: 0, machine: TECH_KICK_MACHINE },
];
export const ELEKTRON_MACHINES = ELEKTRON_MACHINE_LIST.map(({ machine }) => machine);
const paramKeys = Object.keys(ELEKTRON_CONTROLS) as ElektronParam[];
export const isElektronParameter = (id: string): id is ElektronParam => Object.hasOwn(ELEKTRON_CONTROLS, id);
export const isElektronEngine = (id: Engine): id is ElektronEngine =>
  id === "tonal" || id === "utility" || id === "techKick" || Object.hasOwn(DN_MACHINES, id);
const familyIndex = (p: Patch) => p.engine === "tonal" ? p.tonalMachine : p.engine === "utility" ? p.utilityMachine : 0;
/** The machine's position in ELEKTRON_MACHINE_LIST, or -1. */
export function elektronMachineIndex(p: Patch) {
  const index = familyIndex(p);
  return ELEKTRON_MACHINE_LIST.findIndex((entry) => entry.engine === p.engine && entry.index === index);
}
export const elektronMachine = (p: Patch) => ELEKTRON_MACHINES[elektronMachineIndex(p)];
export const ELEKTRON_PARAMS = Object.fromEntries(paramKeys.map((key) => [key, ELEKTRON_CONTROLS[key].range])) as
  Record<ElektronParam, (typeof ELEKTRON_CONTROLS)[ElektronParam]["range"]>;
export const ELEKTRON_DISCRETE = paramKeys.filter((key) => ELEKTRON_CONTROLS[key].options || key === "ddPhaseC");
const keysFor = ({ pages, advanced }: (typeof ELEKTRON_MACHINES)[number]): readonly ElektronParam[] => [...pages.flat(), ...advanced];
export const ELEKTRON_TARGETS = Object.fromEntries(paramKeys.map((id) => {
  const { label, trigger } = ELEKTRON_CONTROLS[id];
  const machines = ELEKTRON_MACHINES.filter((machine) => keysFor(machine).includes(id));
  const name = machines.length === 1 ? machines[0].name : id === "utilityMachine" ? "LKTRN Utility" : "LKTRN Tonal";
  return [id, { label: name + " · " + label, group: name, trigger: trigger === true }];
})) as Record<ElektronParam, { label: string; group: string; trigger: boolean }>;

/** Noise, unison and drift of the voice block. Tech Kick leaves them out:
 * it has its own noise layer, and unison would smear its phase-locked sub. */
export const hasElektronVoiceExtras = (p: Patch) => p.engine === "techKick" ? false : p.engine !== "utility" || p.utilityMachine === 0;
export function visibleElektronTarget(id: string, p: Patch, locks?: Partial<Numbers>) {
  const engine = p.engine;
  if ((engine === "techKick" || engine === "utility" && (locks?.utilityMachine ?? p.utilityMachine) !== 0)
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
/** Where an imported sample goes: a Twinshot slot or the Tech Kick sample layer. */
export type SampleSlot = TwinSlot | "tech";
export const twinSelection = (value: number) => twinSamples[Math.floor(value / 2)];
export const twinImportedIndex = (twinSamples.length - 1) * 2;
export const twinPayload = (p: Patch, slot: TwinSlot) => slot === 1 ? p.twinSample1 : p.twinSample2;
export const patchSamplePayloads = (p: Patch) =>
  [p.sample, p.twinSample1, p.twinSample2, p.techSample].filter((data): data is string => !!data);

// The machine envelopes control the lifetime of percussive sounds. Infinite
// decay and looping are held by PHASE's existing gate and release.
export function elektronOneShot(p: Patch, maxForLive = false): number | undefined {
  const varies = (key: ElektronParam) => maxForLive || p.mods.some((r) => r.target === key && r.amount);
  const upper = (key: ElektronParam) => varies(key) ? ELEKTRON_PARAMS[key][1] : p[key];
  // Tech Kick is always a one-shot: it lasts as long as its longest layer.
  if (p.engine === "techKick") return techKickLength(p, varies) + .015;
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
  if (p.engine === "techKick") return randomizeTechKick(p);
  const result: Partial<Patch> = {};
  const machine = elektronMachine(p);
  for (const id of keysFor(machine)) {
    if (id === "syEnvelopeMode") continue;
    const { range: [min, max, initial], options, unit } = ELEKTRON_CONTROLS[id];
    const spread = (machine.advanced as readonly ElektronParam[]).includes(id) ? .25 : .55;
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
  // Tech Kick has its own bank of sound designs (see tech-kick.ts).
  return ELEKTRON_MACHINE_LIST.filter(({ engine }) => engine !== "techKick").map(({ engine, index, machine: { name } }) => make({
    name,
    engine,
    tonalMachine: engine === "tonal" ? index : 0,
    utilityMachine: engine === "utility" ? index : 0,
    sub: 0, noise: 0, cutoff: 16000, resonance: .707, drive: 0, filterAmount: 0,
    attack: .001, decay: .4, sustain: 1, release: .08, level: .64, mods: [],
  }));
}
