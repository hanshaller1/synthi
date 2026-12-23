import { SY_CONTROLS, TONAL_MACHINES, UTILITY_MACHINES, decodeTwinChoice, encodeTwinChoice, isTwinLoop, twinSamples } from "./elektron-syntakt";
import { DN_CONTROLS, DN_MACHINES } from "./elektron-digitone";
import { oneShotDecay } from "./elektron-controls";
import { TECH_KICK_MACHINE, TK_CONTROLS, randomizeTechKick, techKickLength } from "./tech-kick";
import { RISER_MACHINE, RS_CONTROLS, randomizeRiser, riserLength } from "./riser";
import { ACOUSTIC_MACHINE, AC_CONTROLS, acousticPlayers, randomizeAcoustic } from "./acoustic";
import { KEYS_MACHINE, KY_CONTROLS, keysControl, keysLayerCost, randomizeKeys } from "./keys";
import { MI_CONTROLS, MI_FAMILIES, isMiEngine, miMaxUnison, miVoiceCost } from "./mi-config";
import type { MiEngine } from "./mi-config";
import type { Engine, Numbers, Patch } from "./model";
import { voicePayloads } from "./voice-model";

export const ELEKTRON_CONTROLS = { ...SY_CONTROLS, ...DN_CONTROLS, ...TK_CONTROLS, ...RS_CONTROLS, ...AC_CONTROLS, ...KY_CONTROLS, ...MI_CONTROLS };
export type ElektronParam = keyof typeof ELEKTRON_CONTROLS;
export type ElektronEngine = "tonal" | "utility" | keyof typeof DN_MACHINES | "techKick" | "riser" | "acoustic" | "keys" | MiEngine;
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
  { engine: "riser" as ElektronEngine, index: 0, machine: RISER_MACHINE },
  { engine: "acoustic" as ElektronEngine, index: 0, machine: ACOUSTIC_MACHINE },
  { engine: "keys" as ElektronEngine, index: 0, machine: KEYS_MACHINE },
  // Plaits, Braids and Rings: one family each, machines in module order.
  ...(Object.keys(MI_FAMILIES) as MiEngine[]).flatMap((engine) =>
    MI_FAMILIES[engine].machines.map((machine, index) => ({ engine: engine as ElektronEngine, index, machine }))),
];
export const ELEKTRON_MACHINES = ELEKTRON_MACHINE_LIST.map(({ machine }) => machine);
const paramKeys = Object.keys(ELEKTRON_CONTROLS) as ElektronParam[];
export const isElektronParameter = (id: string): id is ElektronParam => Object.hasOwn(ELEKTRON_CONTROLS, id);
export const isElektronEngine = (id: Engine): id is ElektronEngine =>
  id === "tonal" || id === "utility" || id === "techKick" || id === "riser" || id === "acoustic" || id === "keys" || Object.hasOwn(DN_MACHINES, id) || isMiEngine(id);
/** The control that selects the machine of a family with several machines. */
export const familySelect = (engine: Engine): ElektronParam | undefined => engine === "tonal" ? "tonalMachine"
  : engine === "utility" ? "utilityMachine" : isMiEngine(engine) ? MI_FAMILIES[engine].select : undefined;
const familyIndex = (p: Patch) => { const select = familySelect(p.engine); return select ? Math.round(p[select]) : 0; };
/** The machine's position in ELEKTRON_MACHINE_LIST, or -1. */
export function elektronMachineIndex(p: Patch) {
  const index = familyIndex(p);
  return ELEKTRON_MACHINE_LIST.findIndex((entry) => entry.engine === p.engine && entry.index === index);
}
export const elektronMachine = (p: Patch) => ELEKTRON_MACHINES[elektronMachineIndex(p)];
export const ELEKTRON_PARAMS = Object.fromEntries(paramKeys.map((key) => [key, ELEKTRON_CONTROLS[key].range])) as
  Record<ElektronParam, (typeof ELEKTRON_CONTROLS)[ElektronParam]["range"]>;
export const ELEKTRON_DISCRETE = paramKeys.filter((key) => ELEKTRON_CONTROLS[key].options || key === "ddPhaseC");
const keysFor = (machine: (typeof ELEKTRON_MACHINES)[number]): readonly ElektronParam[] =>
  [...machine.pages.flat(), ...machine.advanced, ..."native" in machine ? machine.native : []];
export const ELEKTRON_TARGETS = Object.fromEntries(paramKeys.map((id) => {
  const { label, trigger } = ELEKTRON_CONTROLS[id];
  const machines = ELEKTRON_MACHINE_LIST.filter(({ machine }) => keysFor(machine).includes(id));
  // Controls shared by the machines of one Plaits, Braids or Rings family
  // (and their machine menus) carry the family's name.
  const family = (Object.keys(MI_FAMILIES) as MiEngine[]).find((engine) => MI_FAMILIES[engine].select === id
    || machines.length > 1 && machines.every((entry) => entry.engine === engine));
  const name = family ? MI_FAMILIES[family].label : machines.length === 1 ? machines[0].machine.name
    : id === "utilityMachine" ? "LKTRN Utility" : "LKTRN Tonal";
  return [id, { label: name + " · " + label, group: name, trigger: trigger === true }];
})) as Record<ElektronParam, { label: string; group: string; trigger: boolean }>;

/** Highest unison setting a voice plays: the Plaits and Rings resonator and
 * cloud models stop at four (see miMaxUnison). */
export const maxElektronUnison = (p: Patch) => isMiEngine(p.engine) ? miMaxUnison(p.engine, familyIndex(p)) : 8;
/** Unison layers a voice plays. */
export const elektronUnison = (p: Patch) => hasElektronVoiceExtras(p) ? Math.min(Math.round(p.unison), maxElektronUnison(p)) : 1;
/** What a voice costs against the shared machine layer budget: its layers,
 * weighted by the model's CPU load for Plaits and Rings; an Acoustic
 * Instruments voice counts its ensemble players, by their measured load
 * (a player costs about two Tonal layers, one of bowed metal four). */
export const elektronLayerCost = (p: Patch) => p.engine === "acoustic" ? acousticPlayers(p) * (Math.round(p.acModel) === 4 ? 4 : 2)
  : p.engine === "keys" ? keysLayerCost(p)
  : elektronUnison(p) * (isMiEngine(p.engine) ? miVoiceCost(p.engine, familyIndex(p), Math.round(p.rgPoly)) : DN_LAYER_COST[p.engine] ?? 1);
/** Measured load of a DN II layer against a Tonal layer (offline, unison 8). */
const DN_LAYER_COST: Partial<Record<Engine, number>> = { dnTone: 2.5, dnWavetone: 1.5, dnSwarmer: 1.25 };

/** Noise, unison and drift of the voice block. Tech Kick leaves them out:
 * it has its own noise layer, and unison would smear its phase-locked sub. */
export const hasElektronVoiceExtras = (p: Patch) => p.engine === "techKick" || p.engine === "riser" || p.engine === "acoustic" || p.engine === "keys" ? false
  : p.engine !== "utility" || p.utilityMachine === 0;
export function visibleElektronTarget(id: string, p: Patch, locks?: Partial<Numbers>) {
  const engine = p.engine;
  if ((engine === "techKick" || engine === "riser" || engine === "acoustic" || engine === "keys" || engine === "utility" && (locks?.utilityMachine ?? p.utilityMachine) !== 0)
    && ["noise", "noiseColor", "unison", "unisonDetune", "unisonWidth"].includes(id)) return false;
  if (!isElektronParameter(id)) return true;
  if (!isElektronEngine(engine)) return false;
  const select = familySelect(engine);
  if (id === select) return true;
  if (engine === "keys" && !keysControl(locks?.kyModel ?? p.kyModel, id)) return false;
  const family = engine === "tonal" ? TONAL_MACHINES : engine === "utility" ? UTILITY_MACHINES
    : isMiEngine(engine) ? MI_FAMILIES[engine].machines : undefined;
  const machine = select && family && locks?.[select] !== undefined ? family[Math.round(locks[select]!)] : elektronMachine(p);
  return !!machine && keysFor(machine).includes(id);
}

export type TwinSlot = 1 | 2;
// Preserve the old sample boundaries (floor of the doubled index / 2).
// Allow for floating-point error when scaling the old modulation amounts.
export const twinSelection = (value: number) => twinSamples[Math.floor(value + 1e-9)];
export const twinImportedIndex = twinSamples.length - 1;
export const twinPayload = (p: Patch, slot: TwinSlot) => slot === 1 ? p.twinSample1 : p.twinSample2;
export const patchSamplePayloads = (p: Patch) =>
  [p.sample, p.twinSample1, p.twinSample2, p.techSample, ...(p.engine === "voice" ? voicePayloads(p.voiceBank) : [])]
    .filter((data): data is string => !!data);

// The machine envelopes control the lifetime of percussive sounds. Infinite
// decay and looping are held by PHASE's existing gate and release.
export function elektronOneShot(p: Patch, maxForLive = false, tempo = 120): number | undefined {
  const varies = (key: ElektronParam) => maxForLive || p.mods.some((r) => r.target === key && r.amount);
  const upper = (key: ElektronParam) => varies(key) ? ELEKTRON_PARAMS[key][1] : p[key];
  // Tech Kick is always a one-shot: it lasts as long as its longest layer.
  if (p.engine === "techKick") return techKickLength(p, varies) + .015;
  // Siren & Riser: its length in bars follows the tempo; live voices end themselves.
  if (p.engine === "riser") return riserLength(p, tempo, maxForLive, varies) + .015;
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
      if (decodeTwinChoice(p.twLoop1).mode !== 0 || decodeTwinChoice(p.twLoop2).mode !== 0) return undefined;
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
  if (p.engine === "riser") return randomizeRiser(p);
  if (p.engine === "acoustic") return randomizeAcoustic(p);
  if (p.engine === "keys") return randomizeKeys(p);
  const result: Partial<Patch> = {};
  const machine = elektronMachine(p);
  for (const id of keysFor(machine)) {
    if (id === "syEnvelopeMode") continue;
    const { range: [min, max, initial], options, unit } = ELEKTRON_CONTROLS[id];
    const spread = (machine.advanced as readonly ElektronParam[]).includes(id) ? .25 : .55;
    if (id === "twSample1" || id === "twSample2") result[id] = Math.floor(Math.random() * twinImportedIndex);
    else if (isTwinLoop(id)) {
      const { mode, reverse } = decodeTwinChoice(p[id]);
      result[id] = encodeTwinChoice(Math.random() < spread / 2 ? Math.floor(Math.random() * 3) : mode, reverse);
    }
    else if (options) result[id] = Math.random() < spread / 2 ? Math.floor(Math.random() * options.length) : p[id];
    else if (min > 0 && (unit === "time" || unit === "hz" || unit === "ratio"))
      result[id] = Math.max(min, Math.min(max, initial * 2 ** ((Math.random() * 2 - 1) * spread * 2.5)));
    else result[id] = initial + (min + Math.random() * (max - min) - initial) * spread;
    if (id === "ddPhaseC") result[id] = Math.round(result[id]!);
  }
  return result;
}

export function makeElektronSoundBank(make: (recipe: Partial<Patch>) => Patch): Patch[] {
  // Tech Kick, Siren & Riser, Acoustic Instruments, Keys, Plaits, Braids and
  // Rings have banks of their own (tech-kick.ts, riser.ts, acoustic.ts,
  // keys.ts, mi-presets.ts).
  return ELEKTRON_MACHINE_LIST.filter(({ engine }) => engine !== "techKick" && engine !== "riser" && engine !== "acoustic" && engine !== "keys" && !isMiEngine(engine)).map(({ engine, index, machine: { name } }) => make({
    name,
    engine,
    tonalMachine: engine === "tonal" ? index : 0,
    utilityMachine: engine === "utility" ? index : 0,
    sub: 0, noise: 0, cutoff: 16000, resonance: .707, drive: 0, filterAmount: 0,
    attack: .001, decay: .4, sustain: 1, release: .08, level: .64, mods: [],
  }));
}
