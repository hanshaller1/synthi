import { getParameter } from "./parameter-spec";
import { STRIP_MODULES, stripControls } from "./strip-spec";
import { loadedPlugin } from "./plugin-host";
import { pluginParameterId } from "./plugin-parameters";
import { FX_CONTROLS, fxValues } from "./fx-spec";
import { FM_ALGORITHMS, FM_OP_KEYS, FM_OPERATORS } from "./fm-config";
import { hasElektronVoiceExtras, isElektronEngine } from "./elektron-config";
import { isDrumEngine } from "./engine-config";
import { LFO_FIELDS } from "./modulation-spec";
import type { LfoField } from "./modulation-spec";
import { controlDef } from "./machine-ui";
import { TECH_SAMPLE_SECTION, TWIN_SAMPLE_SECTIONS, machineSelectors, machineSpec } from "./machine-layouts";
import type { Cell } from "./machine-ui";
import { KICK_MACHINES } from "./kick-config";
import { MI_FAMILIES, isMiEngine } from "./mi-config";
import { SNARE_MACHINES } from "./snare-config";
import { HAT_MACHINES } from "./hat-config";
import { ENGINES, MOD_TARGETS, PARAMS } from "./model";
import type { FxSlot, ModTarget, Param, Patch } from "./model";

/* One target catalog for every place that picks a destination: LFO, mod
   envelope, macro and random routes in the matrix, and parameter locks.
   Category = UI module, section = group or tab inside it, label = the name of
   the control. Only targets the current machine and panel actually show are
   listed, so every entry has a control on screen. */

export type Target = { id: ModTarget; label: string; trigger: boolean };
export type TargetSection = { label?: string; targets: Target[] };
export type TargetCategory = { label: string; short: string; sections: TargetSection[] };
type Entry = ModTarget | readonly [ModTarget, string] | false | undefined;

const target = (id: ModTarget, label = MOD_TARGETS[id].label): Target => ({ id, label, trigger: MOD_TARGETS[id].trigger });
const section = (label: string | undefined, entries: readonly Entry[]): TargetSection => ({
  label,
  targets: entries.filter((entry): entry is Exclude<Entry, false | undefined> => !!entry)
    .map((entry) => typeof entry === "string" ? target(entry) : target(entry[0], entry[1])),
});
const category = (label: string, sections: TargetSection[], short = label): TargetCategory =>
  ({ label, short, sections: sections.filter((s) => s.targets.length > 0) });

/* ------------------------------------------------------------ sound sources */
const sub = (title = "Sub Oscillator") => section(title, [["sub", "Sub level"], ["subWave", "Sub waveform"], ["subOctave", "Sub octave"]]);
function classicCategory(p: Patch): TargetCategory | undefined {
  const name = ENGINES.find((engine) => engine.id === p.engine)?.label ?? p.engine;
  switch (p.engine) {
    case "subtractive": return category(name, [
      section("Oscillators", [["wave", "Oscillator 1 waveform"], ["wave2", "Oscillator 2 waveform"], ["detune", "Detune"], ["mix", "Osc mix"],
        ["sub", "Sub level"], ["osc2Tune", "Osc 2 tune"], ["pulseWidth", "OSC 1 pulse width"]]),
      section("Sync / Pulse", [["syncAmount", "Hard sync"], ["pulseWidth2", "OSC 2 pulse width"]]),
      section("Phase / Sub", [["osc1Phase", "OSC 1 phase"], ["osc2Phase", "OSC 2 phase"], ["oscPhaseReset", "Oscillator phase"],
        ["subWave", "Sub waveform"], ["subOctave", "Sub octave"]]),
    ]);
    // An own table is chosen in the source column only, and the controls that
    // shape the partials of the built-in ones do not apply to it.
    case "wavetable": return category(name, [
      section("Wavetable", [!p.wtTable && ["wavetable", "Wavetable"], ["shape", "Position"], ["detune", "Detune"], !p.wtTable && ["brightness", "Brightness"],
        ["wtWarp", "Warp amount"], !p.wtTable && ["wtFormant", "Formant"], ["sub", "Sub level"]]),
      section("Warp / Spectrum", [["wtWarpMode", "Warp mode"], ["wtSpread", "Table spread"], ["wtMorphSkew", "Morph skew"], !p.wtTable && ["wtBlur", "Spectral blur"]]),
      section("Phase", [["wtPhase", "Start phase"], ["wtPhaseReset", "Phase reset"], ["wtRandomPhase", "Random phase"]]),
      section("Sub Oscillator", [["subWave", "Sub waveform"], ["subOctave", "Sub octave"]]),
    ]);
    case "fm": {
      const algorithm = FM_ALGORITHMS.find((a) => a.id === p.fmAlgorithm) ?? FM_ALGORITHMS[0];
      return category(name, [
        ...FM_OPERATORS.map((op) => {
          const k = FM_OP_KEYS[op], fixed = p[k.mode] >= .5;
          return section(`Operator ${op}`, [[k.wave, `OP ${op} waveform`], [k.mode, `OP ${op} frequency mode`],
            fixed ? [k.hz, `OP ${op} fixed Hz`] : [k.ratio, `OP ${op} ratio`], [k.fine, `OP ${op} fine`],
            [k.level, `OP ${op} level`], [k.feedback, `OP ${op} feedback`],
            ...algorithm.edges.filter(([source]) => source === op).map(([source, destination, key]): Entry => [key, `OP ${source} → OP ${destination}`])]);
        }),
        section("Routing", [["fmAlgorithm", "Algorithm"]]),
        section("Operator Envelope", FM_OPERATORS.flatMap((op): Entry[] => {
          const k = FM_OP_KEYS[op];
          return [[k.attack, `OP ${op} attack`], [k.decay, `OP ${op} decay`], [k.sustain, `OP ${op} sustain`], [k.release, `OP ${op} release`],
            [k.attackCurve, `OP ${op} attack curve`], [k.decayCurve, `OP ${op} decay curve`], [k.releaseCurve, `OP ${op} release curve`]];
        })),
        sub(),
      ]);
    }
    case "additive": return category(name, [
      section("Additive", [["harmonics", "Partials"], ["brightness", "Brightness"], ["shape", "Odd / even"], ["spectralTilt", "Spectral tilt"],
        ["spectralPeak", "Peak partial"], ["spectralResonance", "Peak boost"], ["inharmonicity", "Inharmonic"]]),
      section("Bands", ([1, 2, 3, 4, 5, 6, 7, 8] as const).map((band): Entry => [`addBand${band}`, `Partials ${band * 4 - 3}–${band * 4}`])),
      section("Partials", [["addSpectralDecay", "Spectral decay"], ["addPartialDetune", "Partial detune"], ["addPartialDrift", "Partial drift"],
        ["addBlur", "Spectral blur"], ["addRandomPhase", "Random phase"]]),
      sub("Sub Osc"),
    ]);
    case "ring": {
      const fixed = p.ringModMode >= .5;
      return category(name, [
        section("Ring / AM", [["wave", "Carrier waveform"], ["wave2", "Modulator waveform"], fixed ? ["ringModHz", "Modulator Hz"] : ["fmRatio", "Mod ratio"],
          ["shape", "AM / Ring"], ["ringDepth", "Depth"], ["ringDry", "Dry carrier"], ["ringBias", "DC bias"], ["ringOffset", "Mod offset"]]),
        section("Mod Osc", [["ringModMode", "Frequency mode"], ["ringModPhase", "Modulator phase"], ["ringPhaseReset", "Phase reset"],
          ["ringBiasMode", "Bias routing"], ["ringSidebandTilt", "Sideband tilt"], ["ringSidebandCutoff", "Sideband LP"]]),
        section("Pitch", [["ringPitchDepth", "Pitch env depth"], ["ringPitchAttack", "Pitch attack"], ["ringPitchDecay", "Pitch decay"],
          ["ringPitchSustain", "Pitch sustain"], ["ringPitchRelease", "Pitch release"]]),
        section("Depth", [["ringEnvEnabled", "Modulation envelope"], ["ringEnvAttack", "Depth attack"], ["ringEnvDecay", "Depth decay"],
          ["ringEnvSustain", "Depth sustain"], ["ringEnvRelease", "Depth release"]]),
        sub("Sub Osc"),
      ]);
    }
    case "granular": return category(name, [
      section("Granular", [["grainSampleId", "Texture"], ["grainSize", "Grain size"], ["grainDensity", "Density"], ["position", "Position"]]),
      section("Scatter", [["spread", "Position jitter"], ["grainPitch", "Pitch scatter"], ["grainScan", "Scan speed"], ["grainReverse", "Reverse chance"],
        ["grainPan", "Stereo scatter"], ["grainWindow", "Window attack"]]),
      section("Window", [["grainWindowShape", "Window shape"], ["grainAttack", "Grain attack"], ["grainRelease", "Grain release"]]),
      section("Pitch", [["grainQuantize", "Pitch quantize"], ["grainScaleRoot", "Scale root"], ["grainSync", "Grain sync"], ["grainSyncDivision", "Grain division"]]),
      section("Cloud", [["grainFreeze", "Cloud freeze"], ["grainStereoMotion", "Stereo motion"], ["grainMotionRate", "Motion rate"], ["grainDrift", "Stereo drift"]]),
    ]);
    case "sampler": return category(name, [
      section("Sampler", [["sampleId", "Sample"], ["sampleStart", "Start"], ["sampleEnd", "End"], ["sampleFine", "Fine tune"],
        ["sampleLoopStart", "Loop start"], ["sampleLoopEnd", "Loop end"], ["sampleFade", "Edge fade"], ["sampleRoot", "Root note"]]),
      section("Loop / Reverse", [["sampleLoop", "Loop"], ["sampleReverse", "Reverse"]]),
      section("Playback / Slices", [["samplePlayback", "Playback mode"], ["sampleSlices", "Slices"], ["sampleSlice", "Slice"], ["sampleVelocityStart", "Velocity → start"]]),
      section("Loop / Stretch", [["sampleLoopCrossfade", "Loop crossfade"], ["samplePingPong", "Loop direction"], ["sampleStretchMode", "Time stretch mode"], ["sampleStretch", "Duration"]]),
    ]);
    case "voice": return category(name, [
      section("DA_VOICE", [["voiceSlice", "Slice"], ["voiceTake", "Take"], ["sampleFine", "Fine tune"], ["sampleFade", "Edge fade"], ["sampleRoot", "Root note"]]),
      section("Wiedergabe", [["voiceSource", "Source"], ["voiceKeys", "Key mode"], ["voiceTakeMode", "Take mode"], ["voiceSliceMode", "Slice mode"], ["samplePlayback", "Playback mode"],
        ["sampleVelocityStart", "Velocity → start"], ["sampleReverse", "Reverse"]]),
      section("Rhythmus", [["voiceStutter", "Stutter window"], ["voiceStutterStart", "Stutter start"], ["voiceFit", "Fit to steps"]]),
      section("Vocoder", [["voiceVocoder", "Vocoder"], ["voiceVocoderCarrier", "Vocoder carrier"], ["voiceVocoderNote", "Vocoder note"]]),
      Math.round(p.voiceSource) === 2 ? section("Grain", [["grainSize", "Grain size"], ["grainDensity", "Density"], ["position", "Position"], ["spread", "Position jitter"],
        ["grainPitch", "Pitch scatter"], ["grainScan", "Scan speed"], ["grainFreeze", "Cloud freeze"]]) : section(undefined, []),
      section("Slice Loop", [["sampleLoopStart", "Loop start"], ["sampleLoopEnd", "Loop end"]]),
      section("Loop / Stretch", [["sampleLoopCrossfade", "Loop crossfade"], ["samplePingPong", "Loop direction"], ["sampleStretchMode", "Time stretch mode"], ["sampleStretch", "Duration"]]),
    ]);
    case "physical": {
      const pick = p.excitation === "pick", bow = p.excitation === "bow";
      return category(name, [
        section("Physical", [["excitation", "Excitation type"], ["damping", "Damping"], ["brightness", "Excitation"], ["stringDecay", "Decay"]]),
        section("Body / String", [["bodySize", "Body"], ["pluckPosition", pick ? "Pick position" : "Attack position"], ["dispersion", "Dispersion"],
          ["pickHardness", pick ? "Pick hardness" : "Attack hardness"], ["pickupPosition", "Pickup position"], ["excitationDuration", "Excitation length"],
          ["stringStiffness", "String stiffness"], ["stringCoupling", "String coupling"]]),
        section("Body Resonance", [["bodyFrequency", "Body frequency"], ["bodyQ", "Body Q"]]),
        bow ? section("Bow", [["bowMode", "Bow mode"], p.bowMode >= .5 && ["bowPressure", "Bow pressure"], p.bowMode >= .5 && ["bowSpeed", "Bow speed"]]) : section(undefined, []),
      ]);
    }
    default: return undefined;
  }
}

/** LKTRN and DN II: the machine column, then Character in panel order. */
function machineCategory(p: Patch): TargetCategory | undefined {
  if (!isDrumEngine(p.engine) && !isElektronEngine(p.engine)) return undefined;
  const engine = ENGINES.find((e) => e.id === p.engine)!.label;
  const spec = machineSpec(p);
  const name = p.engine === "kicks" ? KICK_MACHINES[Math.round(p.kickMachine)].name
    : p.engine === "snare" ? SNARE_MACHINES[Math.round(p.snareMachine)].name
    : p.engine === "hats" ? HAT_MACHINES[Math.round(p.hatMachine)].name
    : p.engine === "tonal" || p.engine === "utility" ? (controlDef(p.engine === "tonal" ? "tonalMachine" : "utilityMachine")?.options?.[Math.round(p[p.engine === "tonal" ? "tonalMachine" : "utilityMachine"])] ?? "")
    : isMiEngine(p.engine) ? controlDef(MI_FAMILIES[p.engine].select)?.options?.[Math.round(p[MI_FAMILIES[p.engine].select])] ?? ""
    : "";
  const label = name ? `${engine} · ${name}` : engine;
  const entry = (cell: Cell): Entry => {
    if (typeof cell !== "string" && cell.length === 3) return [cell[0], cell[2]];
    const id = typeof cell === "string" ? cell : cell[0];
    return [id, controlDef(id)?.label ?? MOD_TARGETS[id].label];
  };
  const twin = p.engine === "utility" && Math.round(p.utilityMachine) === 0;
  // Menus that the editor shows above a section's first group.
  const menus: Readonly<Record<string, Param>> = twin ? TWIN_SAMPLE_SECTIONS : p.engine === "techKick" ? TECH_SAMPLE_SECTION : {};
  return category(label, [
    section("Machine", [...machineSelectors(p), ...spec.primary].map(entry)),
    ...spec.sections.flatMap((s) => s.groups.map((group, i) => section(group.title ? `${s.title} · ${group.title}` : s.title, [
      ...(i === 0 && menus[s.title] ? [entry(menus[s.title])] : []),
      ...group.cells.map(entry),
    ]))),
  ], name || engine);
}

/** Whether a section of the engine's category sits in the source column
 * (machine or synth): the first one, for FM the three operators. The others
 * make up the Character column. `index` counts the category's sections. */
export const isSourceColumnSection = (p: Patch, label: string | undefined, index: number) =>
  p.engine === "fm" ? /^Operator \d/.test(label ?? "") : index === 0;

/* ------------------------------------------------------------ shared modules */
function globalCategory(p: Patch): TargetCategory {
  const voice = !isElektronEngine(p.engine) || hasElektronVoiceExtras(p);
  return category("Global", [
    section("Noise", voice ? [["noise", "Noise level"], ["noiseColor", "Noise color"]] : []),
    // Detune and width appear with the second voice, as in the voice block.
    section("Unison", voice ? [["unison", "Unison voices"], Math.round(p.unison) > 1 && ["unisonDetune", "Unison detune"],
      Math.round(p.unison) > 1 && ["unisonWidth", "Unison width"]] : []),
    section("Pitch", [["pitch", "Pitch"], voice && ["drift", "Analog drift"], ["glide", "Portamento"]]),
    section("Voice", [["accent", "Accent"]]),
  ]);
}
function filterCategory(p: Patch): TargetCategory {
  const comb = p.filterType === "comb", multimode = p.filterType === "multimode", peak = multimode && p.multimodeType === "peak";
  return category("Filter", [
    section("Filter", [["filterType", "Filter model"], multimode && ["multimodeType", "Multimode type"],
      ["cutoff", comb ? "Comb frequency" : "Cutoff"],
      comb ? ["combFeedback", p.combMode >= .5 ? "Comb feedforward" : "Comb feedback"] : peak ? ["filterPeakGain", "Peak gain"] : ["resonance", "Resonance"],
      ["filterAmount", "Env depth"]]),
    section("Filter Envelope", [["filterAttack", "Attack"], ["filterDecay", "Decay"], ["filterSustain", "Sustain"], ["filterRelease", "Release"],
      ["filterAttackCurve", "Attack curve"], ["filterDecayCurve", "Decay curve"], ["filterReleaseCurve", "Release curve"], ["filterVelocity", "Velocity → depth"]]),
    section("Main Character", comb ? [["combMode", "Comb mode"], ["combPolarity", "Comb polarity"], ["combInterpolation", "Comb interpolation"],
      ["drivePosition", "Drive position"], ["combDamping", "Comb damping"], ["combMix", "Comb mix"], ["combGain", "Wet gain"], ["combKeytrack", "Comb keytrack"],
      ["combFine", "Comb fine tune"], ["combSpread", "Comb stereo spread"], p.combMode < .5 && ["combHighpass", "Feedback HP"],
      p.combMode < .5 && ["combSaturation", "Feedback saturation"], ["filterMix", "Filter mix"], ["drive", "Drive"]]
      : [["filterCharacter", "Character"], [2, 4].includes(p.filterCharacter) && !(multimode && ["peak", "notch"].includes(p.multimodeType)) && ["filterOversampling", "Oversampling"],
        ["drivePosition", "Drive position"], peak && p.filterCharacter > 0 && ["resonance", "Resonance"], multimode && p.multimodeType === "morph" && ["filterMorph", "Morph"],
        ["filterKeytrack", "Keytrack"], ["filterCompensation", "Resonance compensation"], ["filterMix", "Filter mix"], ["drive", "Drive"]]),
    section("Base-Width", [["baseWidthEnabled", "Base-Width on"], ["baseWidthBase", "Base-Width base"], ["baseWidthWidth", "Base-Width width"]]),
  ]);
}
const amplifierCategory = () => category("Amplifier", [
  section("Amp Envelope", [["attack", "Attack"], ["decay", "Decay"], ["sustain", "Sustain"], ["release", "Release"]]),
  section("Envelope Shape", [["ampHold", "Hold"], ["ampAttackCurve", "Attack curve"], ["ampDecayCurve", "Decay curve"], ["ampReleaseCurve", "Release curve"]]),
  section("Output", [["level", "Level"], ["pan", "Pan"], ["tune", "Transpose"], ["panSpread", "Pan spread"], ["amplitude", "Amplitude"]]),
  section("Sends", [["send1", "Send 1"], ["send2", "Send 2"]]),
]);
function lfoCategory(p: Patch, index: 1 | 2 | 3): TargetCategory {
  const l = p.lfos[index - 1];
  const repeat = (l.shape === "random" || l.shape === "smooth") && l.mode !== "free" && l.mode !== "hold";
  const fields: LfoField[] = ["shape", "mode", "sync", "polarity", ...(l.sync ? ["division" as const] : []), ...(repeat ? ["randomRepeat" as const] : []),
    ...(l.sync ? [] : ["rate" as const]), "depth", "phase", "delay", "fade", "fadeOut", "skew", "slew", "pulseWidth"];
  return category(`LFO ${index}`, [section(undefined, fields.map((key): Entry => [`lfo.${index}.${key}`, LFO_FIELDS[key].label]))]);
}
const envelopeCategory = (index: 1 | 2) => category(`Mod envelope ${index}`, [section(undefined,
  (["Attack", "Decay", "Sustain", "Release", "AttackCurve", "DecayCurve", "ReleaseCurve"] as const)
    .map((suffix): Entry => [`modEnv${index}${suffix}`, suffix.replace("Curve", " curve")]))]);
const macroCategory = () => category("Macros / Random", [section(undefined,
  [["macro1", "Macro 1"], ["macro2", "Macro 2"], ["macro3", "Macro 3"], ["macro4", "Macro 4"], ["randomRate", "Random rate"], ["randomSlew", "Random slew"]])], "Macros");
const fxCategories = [
  ["saturationMode", "Track FX Saturation"],
  ["modulationMode", "Track FX Modulation"],
  ["delayMode", "Track FX Delay"],
  ["reverbMode", "Track FX Reverb"],
] as const satisfies readonly (readonly [FxSlot, string])[];

/** The catalog for a patch; pass the patch with its step locks applied. */
/** Targets only a parameter lock can set: DA_VOICE's slice and take are ids,
 * not values a modulation could move through. */
export const LOCK_ONLY_TARGETS = new Set<ModTarget>(["voiceSlice", "voiceTake"]);
export function modulationTargetCategories(patch: Patch, forLocks = false) {
  const source = machineCategory(patch) ?? classicCategory(patch);
  const own = source && !forLocks ? { ...source, sections: source.sections.map((s) => ({ ...s, targets: s.targets.filter((t) => !LOCK_ONLY_TARGETS.has(t.id)) })) } : source;
  const categories: TargetCategory[] = [
    ...[own].filter((c): c is TargetCategory => !!c),
    globalCategory(patch), filterCategory(patch), amplifierCategory(),
    lfoCategory(patch, 1), lfoCategory(patch, 2), lfoCategory(patch, 3),
    envelopeCategory(1), envelopeCategory(2), macroCategory(),
  ].filter((c) => c.sections.length > 0);
  const fxAliases = new Map<ModTarget, TargetCategory>();
  for (const [slot, label] of fxCategories) {
    const plugin = patch.fxPlugins?.[slot] && loadedPlugin(patch.fxPlugins[slot]!.id);
    if (plugin) {
      // An effect plugin in the slot: its manifest's controls instead of the
      // built-in mode's (the same Sync rule as the built-in effects).
      const id = (key: string) => pluginParameterId(plugin.manifest.id, key);
      const synced = getParameter(patch, id("sync")) >= .5;
      const controls = plugin.manifest.parameters.filter(({ key }) =>
        synced ? !["rate", "time"].includes(key) : key !== "division");
      categories.push(category(label, [section(undefined, [
        [`fx.${slot}.bypass`, "Bypass"],
        ...controls.map(({ key, label: text }): Entry => [id(key), text]),
      ])], label.replace("Track FX ", "")));
      continue;
    }
    const mode = patch[slot], values = fxValues(patch, mode);
    // As in the rack: tempo-synced effects show divisions instead of times.
    const controls = FX_CONTROLS[mode].filter(({ key }) =>
      values.sync >= .5 ? !["rate", "time", "rightTime"].includes(key) : !["division", "rightDivision"].includes(key));
    const fx = category(label, [section(undefined, [
      [`fx.${slot}.mode`, "Algorithm"], [`fx.${slot}.bypass`, "Bypass"],
      ...controls.map(({ key, label: text }): Entry => [`fx.${slot}.${mode}.${key}`, text]),
    ])], label.replace("Track FX ", ""));
    categories.push(fx);
    // Older routes can use a parameter shared across several variants of the slot.
    for (const { param } of FX_CONTROLS[mode]) if (param) fxAliases.set(param, fx);
  }
  categories.push(category("Mix", STRIP_MODULES.map((module) => section(module.title,
    stripControls(module).map(([id, control]): Entry => [id, control.label])))));
  const byTarget = new Map(fxAliases);
  for (const c of categories) for (const { targets } of c.sections) for (const { id } of targets) byTarget.set(id, c);
  return { categories, byTarget, fxAliases };
}
export type TargetCatalog = ReturnType<typeof modulationTargetCategories>;

/** Names for places without a category heading (lock chips, the matrix
 * strip): the control name, prefixed only where it would be ambiguous. */
export function targetNames(catalog: TargetCatalog) {
  const all = catalog.categories.flatMap((c) => c.sections.flatMap((s) => s.targets.map((t) => ({ c, s, t }))));
  const tally = (key: (entry: (typeof all)[number]) => string) => {
    const count = new Map<string, number>();
    for (const entry of all) count.set(key(entry), (count.get(key(entry)) ?? 0) + 1);
    return (entry: (typeof all)[number]) => (count.get(key(entry)) ?? 0) > 1;
  };
  const shared = tally(({ t }) => t.label), sharedInArea = tally(({ c, t }) => `${c.label}\u0000${t.label}`);
  return new Map(all.map((entry) => {
    const { c, s, t } = entry;
    return [t.id, !shared(entry) ? t.label : !sharedInArea(entry) ? `${c.short} · ${t.label}` : `${c.short} · ${s.label} · ${t.label}`];
  }));
}
export function targetName(catalog: TargetCatalog, id: ModTarget) {
  return targetNames(catalog).get(id) ?? MOD_TARGETS[id]?.label ?? id;
}
/** Parameter locks use the same catalog, limited to numeric parameters. */
export function lockCatalog(catalog: TargetCatalog): TargetCatalog {
  const categories = catalog.categories.map((c) => ({ ...c, sections: c.sections
    .map((s) => ({ ...s, targets: s.targets.filter(({ id }) => Object.hasOwn(PARAMS, id)) }))
    .filter((s) => s.targets.length > 0) })).filter((c) => c.sections.length > 0);
  const byTarget = new Map<ModTarget, TargetCategory>();
  for (const c of categories) for (const { targets } of c.sections) for (const { id } of targets) byTarget.set(id, c);
  return { categories, byTarget, fxAliases: new Map() };
}
export const lockableTarget = (id: string): id is Param => Object.hasOwn(PARAMS, id);
