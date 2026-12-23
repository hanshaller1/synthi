import type { Cell, Section } from "./machine-ui";
import type { Param, Patch } from "./model";
import { UPRIGHT_MODEL, recordedModel } from "./keys";
import { MI_FAMILIES, isMiEngine, speechSupports } from "./mi-config";

/* Panel layout per machine. Column 01 holds the playing controls in the
   hardware page order; column 02 groups the remaining controls by what they
   shape. Every machine parameter appears exactly once (checked in dev). */

export type MachineSpec = { primary: readonly Cell[]; sections: readonly Section[]; tabs?: boolean; initialTab?: number };
const one = (title: string, cells: readonly Cell[], note?: string): Section => ({ title, groups: [{ cells }], note });
const sec = (title: string, ...groups: { title?: string; cells: readonly Cell[] }[]): Section => ({ title, groups });

/** Leads column 02 with the envelope mode, as for the LKTRN Tonal machines. */
const withEnvelope = (cell: Cell) => (spec: MachineSpec): MachineSpec => ({
  ...spec,
  sections: spec.sections.map((section, i) => i ? section : {
    ...section, groups: section.groups.map((group, j) => j ? group : { ...group, cells: [cell, ...group.cells] }),
  }),
});

const tune = ["kickTune", "Tune"] as const, kDrive = ["kickOverdrive", "Drive"] as const;
export const KICK_SPECS: readonly MachineSpec[] = ([
  { primary: [tune, ["kickSweep", "Sweep"], ["kickPunch", "Punch"], ["kickDecay", "Decay"], ["kickSquareMod", "Square"], ["kickTriangleMod", "Triangle"], ["kickModEnv", "Mod env"], kDrive],
    sections: [one("Pitch sweep", [["kickModernSweepTime", "Time"], ["kickModernSweepDepth", "Depth"], ["kickPhaseReset", "Phase"]]),
      one("Modulation envelope", [["kickModAttack", "Attack"], ["kickModDecay", "Decay"], ["kickModDepth", "Depth"], ["kickModernFeedback", "Feedback"]])] },
  { primary: [tune, ["kickSweepTime", "Sweep"], ["kickSnap", "Snap"], ["kickDecay", "Decay"], ["kickBasicWave", "Wave"], ["kickHold", "Hold"], ["kickTick", "Tick"], kDrive],
    sections: [one("Sweep · Snap", [["kickHardSweepDepth", "Depth"], ["kickSnapDecay", "Snap dec"], ["kickTransientPitch", "Snap pitch"], ["kickOscPhase", "Phase"]])] },
  { primary: [tune, ["kickSweepTime", "Sweep"], ["kickSweepDepth", "Depth"], ["kickDecay", "Decay"], ["kickBasicWave", "Wave"], ["kickHold", "Hold"], ["kickTransient", "Transient"], kDrive],
    sections: [one("Sweep · Transient", [["kickSweepCurve", "Curve"], ["kickTransientDecay", "Tr. decay"], ["kickTransientTone", "Tr. tone"], ["kickOscSaturation", "Saturate"]])] },
  { primary: [tune, ["kickSweepTime", "Sweep"], ["kickFmDecay", "FM decay"], ["kickDecay", "Decay"], ["kickFmTune", "FM tune"], ["kickFmSweepTime", "FM sweep"], ["kickFmAmount", "FM amt"], kDrive],
    sections: [one("FM operator", [["kickFmWave", "Wave"], ["kickFmSweepDepth", "Sweep dep"], ["kickFmFeedback", "Feedback"], ["kickFmPhase", "Phase"]])] },
  { primary: [tune, ["kickSweepTime", "Sweep"], ["kickSweepDepth", "Depth"], ["kickDecay", "Decay"], ["kickPlasticType", "Type"], ["kickPlasticMod", "Mod"], ["kickTick", "Tick"], kDrive],
    sections: [one("Modulator", [["kickPlasticRingMix", "FM/Ring"], ["kickModRatio", "Ratio"], ["kickSweepCurve", "Curve"], ["kickTickDuration", "Tick len"]])] },
  { primary: [tune, ["kickSweepTime", "Sweep"], ["kickSweepDepth", "Depth"], ["kickDecay", "Decay"], ["kickDust", "Dust"], ["kickHold", "Hold"], ["kickClick", "Click"], kDrive],
    sections: [one("Dust · Click", [["kickDustColor", "Color"], ["kickDustDecay", "Dust dec"], ["kickClickDuration", "Click len"], ["kickSaturationCharacter", "Saturate"]])] },
  { primary: [tune, ["kickSweepTime", "Sweep"], ["kickSweepDepth", "Depth"], ["kickDecay", "Decay"], ["kickPhaseWave", "Wave"], ["kickHold", "Hold"], ["kickTick", "Tick"], kDrive],
    sections: [one("Waveform · Tick", [["kickWaveSkew", "Skew"], ["kickPhaseStart", "Phase"], ["kickTickDecay", "Tick dec"], ["kickSweepCurve", "Curve"]])] },
  { primary: [tune, ["kickSweepTime", "Sweep"], ["kickSweepDepth", "Depth"], ["kickDecay", "Decay"], ["kickHold", "Hold"], ["kickImpact", "Impact"], ["kickPhaseWave", "Wave"], kDrive],
    sections: [one("Beater · Shell", [["kickImpactMix", "PCM/noise"], ["kickImpactDuration", "Impact len"], ["kickBodyResonance", "Resonance"], ["kickSweepCurve", "Curve"]])] },
] satisfies readonly MachineSpec[]).map(withEnvelope(["kickEnvelopeMode", "Env mode"]));

const sTune = ["snareTune", "Tune"] as const, sDrive = ["snareOverdrive", "Drive"] as const, sDecay = ["snareDecay", "Decay"] as const;
export const SNARE_SPECS: readonly MachineSpec[] = ([
  { primary: [sTune, ["snareSweep", "Sweep"], ["snarePunch", "Punch"], sDecay, ["snareInharmonicity", "Inharm"], ["snareModFeedback", "Mod/FB"], ["snareModEnvelope", "Mod env"], sDrive],
    sections: [sec("FM body", { cells: [["snareBasicFmAmount", "FM amt"], ["snareBasicFeedback", "FM fb"], ["snareModWave", "Wave"], ["snareDigitalSweepTime", "Sweep t"]] }),
      one("Noise", [["snareBasicNoiseDecay", "Decay"], ["snareNoiseColor", "Color"]])] },
  { primary: [sTune, ["snareSweep", "Sweep"], ["snarePunch", "Punch"], sDecay, ["snareInharmonicity", "Inharm"], ["snareComplexity", "Complex"], ["snareModEnvelope", "Mod env"], sDrive],
    sections: [one("Resonant modes", [["snareModeFrequency", "Mode"], ["snareModeDensity", "Density"], ["snarePartialDecay", "Partials"], ["snareDigitalSweepTime", "Sweep t"]]),
      one("Noise", [["snareNoiseTexture", "Texture"]])] },
  { primary: [sTune, ["snareFmTune", "FM tune"], ["snareFmDecay", "FM dec"], sDecay, ["snareFmAmount", "FM amt"], ["snareNoiseDecay", "N decay"], ["snareNoiseLevel", "N level"], sDrive],
    sections: [one("Modulator", [["snareModWave", "Wave"]]),
      one("Noise filter", [["snareFmNoiseHighpass", "Highpass"], ["snareFmNoiseResonance", "Reso"], ["snareNoiseColor", "Color"], ["snareNoiseAttack", "Attack"]])] },
  { primary: [sTune, ["snareNoiseDecay", "N decay"], ["snareNoiseBalance", "Balance"], sDecay, ["snareNoiseHighpass", "Highpass"], ["snareNoiseLowpass", "Lowpass"], ["snareResonance", "Reso"], sDrive],
    sections: [one("Membrane", [["snareBodySweep", "Sweep"], ["snareMembraneResonance", "Resonance"]]),
      one("Noise", [["snareNoiseTexture", "Texture"], ["snareNoiseAttack", "Attack"]])] },
  { primary: [sTune, ["snareDetune", "Detune"], ["snareOscBalance", "Balance"], sDecay, ["snareSnap", "Snap"], ["snareNoiseDecay", "N decay"], ["snareNoiseLevel", "N level"], sDrive],
    sections: [one("Oscillators", [["snareOsc1Decay", "Decay 1"], ["snareOsc2Decay", "Decay 2"], ["snareMembraneDamping", "Damping"]]),
      one("Snap · Noise", [["snareSnapDecay", "Snap dec"], ["snareNoiseColor", "Color"]])] },
  { primary: [sTune, ["snareSweepTime", "Sweep"], ["snareSweepDepth", "Depth"], sDecay, ["snareTick", "Tick"], ["snareNoiseDecay", "N decay"], ["snareNoiseLevel", "N level"], sDrive],
    sections: [one("Body", [["snareOscInterval", "Interval"], ["snareSweepCurve", "Curve"]]),
      one("Tick · Noise", [["snareTickDuration", "Tick len"], ["snareNoiseFilter", "Filter"]])] },
  { primary: [sTune, ["snareNoiseDecay", "N decay"], ["snareNoiseLevel", "N level"], ["snareBodyDecay", "Body dec"], ["snareHold", "Hold"], ["snareImpact", "Impact"], ["snareSweepDepth", "Sweep"], sDrive],
    sections: [one("Stick · Shell", [["snareImpactMix", "PCM/noise"], ["snareBodyResonance", "Resonance"]]),
      one("Snare wires", [["snareRattleDensity", "Rattle"], ["snareNoiseAttack", "Attack"]])] },
  { primary: [sTune, ["snareSweepTime", "Sweep"], ["snareSweepDepth", "Depth"], sDecay, ["snareTick", "Tick"], ["snareNoiseLevel", "N level"], sDrive],
    sections: [one("Rim · Noise", [["snareRimNoiseDecay", "N decay"], ["snareNoiseColor", "Color"], ["snareTickDuration", "Tick len"], ["snareRimPhaseStart", "Phase"]])] },
  { primary: [["snareRimTune1", "Tune 1"], ["snareRimTune2", "Tune 2"], ["snareOscBalance", "Balance"], sDecay, ["snareTick", "Tick"], ["snareNoiseLevel", "N level"], sDrive],
    sections: [sec("Oscillators", { title: "Osc 1 · Osc 2", cells: [["snareRimWave1", "Wave 1"], ["snareRimWave2", "Wave 2"], ["snareOsc1Decay", "Decay 1"], ["snareOsc2Decay", "Decay 2"]] },
      { cells: [["snareRimPhaseOffset", "Phase"], ["snareRimNoiseDecay", "N decay"]] })] },
  { primary: [sTune, ["snareClapSpacing", "Crunch"], ["snarePunch", "Punch"], sDecay, ["snareClapBalance", "N/body"], ["snareClapBody", "Body"], ["snareClapBodyEnv", "Body env"], sDrive],
    sections: [one("Hands", [["snareClapHits", "Hits"], ["snareClapHitSpacing", "Spacing"], ["snareClapJitter", "Jitter"], ["snareClapStereo", "Stereo"]]),
      one("Body · Noise", [["snareClapBodyPitch", "Pitch"], ["snareNoiseColor", "Color"]])] },
] satisfies readonly MachineSpec[]).map(withEnvelope(["snareEnvelopeMode", "Env mode"]));

const hTune = ["hatTune", "Tune"] as const, hDecay = ["hatDecay", "Decay"] as const, hDrive = ["hatOverdrive", "Drive"] as const;
export const HAT_SPECS: readonly MachineSpec[] = ([
  { primary: [hTune, hDecay, ["hatNoiseColor", "Color"], hDrive],
    sections: [one("Metal · Noise", [["hatSpread", "Spread"], ["hatMix", "Metal/nse"], ["hatTransientDuration", "Transient"], ["hatPhaseRandom", "Phase rnd"]])] },
  { primary: [hTune, hDecay, hDrive],
    sections: [one("Ring metal", [["hatInharmonicity", "Inharm"], ["hatRingDepth", "Ring"], ["hatNoiseMix", "Noise"], ["hatReset", "Reset"]])] },
  { primary: [hTune, hDecay, ["hatNoiseColor", "Color"], hDrive],
    sections: [one("Metal · Noise", [["hatSpread", "Spread"], ["hatMix", "Metal/nse"], ["hatTailDamping", "Tail damp"], ["hatPhaseRandom", "Phase rnd"]])] },
  { primary: [hTune, hDecay, hDrive],
    sections: [one("Ring metal", [["hatRatios", "Ratios"], ["hatRingDepth", "Ring"], ["hatBeating", "Beating"], ["hatHighDamping", "HF damp"]])] },
  { primary: [hTune, ["hatTone", "Tone"], ["hatTransientDecay", "Tr. decay"], hDecay, ["hatReset", "Reset"], hDrive],
    sections: [one("Oscillators · Noise", [["hatSpread", "Spread"], ["hatDistribution", "Distrib."], ["hatOscNoiseMix", "Osc/noise"], ["hatTransientBrightness", "Tr. bright"]])] },
  { primary: [["hatOsc1", "Osc 1"], ["hatOsc2", "Osc 2"], ["hatOsc3", "Osc 3"], ["hatOsc4", "Osc 4"], ["hatOsc5", "Osc 5"], ["hatOsc6", "Osc 6"], hDecay, hDrive],
    sections: [one("Oscillator levels", [["hatLevel1", "Level 1"], ["hatLevel2", "Level 2"], ["hatLevel3", "Level 3"], ["hatLevel4", "Level 4"], ["hatLevel5", "Level 5"], ["hatLevel6", "Level 6"], ["hatPairBalance", "Pairs"], ["hatNoiseLayer", "Noise"]]),
      one("Strike", [["hatLabTransient", "Transient"], ["hatLabReset", "Reset"]])] },
  { primary: [hTune, ["hatShimmer", "Shimmer"], ["hatPunch", "Punch"], hDecay, ["hatRadio", "Radio"], ["hatMod", "Mod"], ["hatModEnvelope", "Mod env"], hDrive],
    sections: [sec("Operators", { cells: [["hatOpAWave", "Wave A"], ["hatOpBWave", "Wave B"], ["hatOpADecay", "Decay A"], ["hatOpBDecay", "Decay B"]] }),
      one("Spectrum", [["hatSpectralTilt", "Tilt"], ["hatPartialDetune", "Detune"]])] },
  { primary: [hTune, ["hatTone", "Tone"], hDecay, ["hatNoiseColor", "Color"], hDrive],
    sections: [one("Cymbal", [["hatRatios", "Ratios"], ["hatPartialDamping", "Damping"], ["hatStrikeHardness", "Hardness"], ["hatMetalNoiseBalance", "Metal/nse"]])] },
  { primary: [hTune, ["hatTone", "Tone"], ["hatTransientDecay", "Tr. decay"], hDecay, hDrive],
    sections: [one("Ring metal", [["hatRingDepth", "Ring"], ["hatRatios", "Ratios"], ["hatNoiseMix", "Noise"], ["hatPartialDecay", "Partials"]])] },
  { primary: [hTune, ["hatRideType", "Type"], ["hatHitDecay", "Hit dec"], hDecay, ["hatHit", "Hit"], ["hatTimbre", "Timbre"], ["hatWash", "Wash"], hDrive],
    sections: [one("Ride", [["hatStrikeHardness", "Hardness"], ["hatBellBody", "Bell/body"], ["hatPartialDamping", "Damping"], ["hatWashMotion", "Motion"], ["hatTypeFineTune", "Fine"]])] },
  { primary: [hTune, hDecay, ["hatDetune", "Detune"], hDrive],
    sections: [sec("Bell oscillators", { title: "Osc 1", cells: [["hatBellWave1", "Wave"], ["hatBellLevel1", "Level"], ["hatBellDecay1", "Decay"]] },
      { title: "Osc 2", cells: [["hatBellWave2", "Wave"], ["hatBellLevel2", "Level"], ["hatBellDecay2", "Decay"], ["hatBellReset", "Reset"]] })] },
  { primary: [hTune, hDecay, ["hatDetune", "Detune"], hDrive],
    sections: [one("Bell metal", [["hatRingDepth", "Ring"], ["hatPartialTilt", "Tilt"], ["hatBellDecay1", "Decay 1"], ["hatBellDecay2", "Decay 2"], ["hatExcitationTick", "Tick"]])] },
  { primary: [hTune, ["hatSweep", "Sweep"], ["hatPunch", "Punch"], hDecay, ["hatInharmonicity", "Inharm"], ["hatMod", "Mod"], ["hatModEnvelope", "Mod env"], hDrive],
    sections: [one("Strike · Body", [["hatExcitationHardness", "Hardness"], ["hatPartialDamping", "Damping"], ["hatModulatorRatio", "Mod ratio"], ["hatResonance", "Reso"], ["hatSweepCurve", "Curve"]])] },
] satisfies readonly MachineSpec[]).map(withEnvelope(["hatEnvelopeMode", "Env mode"]));

/* LKTRN Tonal: the envelope mode leads column 02 for every machine. */
const env = ["syEnvelopeMode", "Env mode"] as const, yTune = ["syTune", "Tune"] as const, yDrive = ["syDrive", "Drive"] as const, yDecay = ["syDecay", "Decay"] as const;
export const TONAL_SPECS: readonly MachineSpec[] = [
  { primary: [yTune, ["syRatio", "Ratio"], ["syPunch", "Punch"], yDecay, ["syFeedback", "Feedback"], ["syMod", "Mod"], ["syModEnv", "Mod env"], yDrive],
    sections: [one("Operators", [env, ["syCarrier", "Carrier"], ["syModWave", "Modulator"], ["syFineRatio", "Fine"]]),
      one("Modulation envelope", [["syModAttack", "Attack"], ["syModDecay", "Decay"], ["syModDepth", "Depth"]])] },
  { primary: [yTune, ["syDetune", "Detune"], ["syDecay1", "Decay 1"], ["syDecay2", "Decay 2"], ["syBend", "Bend"], ["syDualBalance", "Balance"], yDrive],
    sections: [one("Oscillators", [env, ["syPhase", "Phase"], ["sySkew", "Skew"], ["syBendTime", "Bend time"]]),
      one("Interaction", [["syFmDepth", "FM depth"], ["syRing", "Ring"]])] },
  { primary: [yTune, ["syDetune", "Detune"], ["syOsc2Level", "Level 2"], ["syDecay2", "Decay 2"], ["syRawWave1", "Wave 1"], ["syRawWave2", "Wave 2"], ["syNoiseLevel", "Noise"], yDrive],
    sections: [one("Oscillators", [env, ["syDecay1", "Decay 1"], ["syPhase", "Phase"], ["sySync", "Sync"]]),
      one("Ring · Noise", [["syRing", "Ring"], ["syNoiseColor", "Color"]])] },
  { primary: [yTune, ["syDetune", "Detune"], ["syBitsBalance", "Osc/noise"], yDecay, ["syBitsWave", "Wave/PW"], ["sySampleReduce", "Rate"], ["syBitDepth", "Bits"], yDrive],
    sections: [sec("Oscillators", { cells: [env, ["syBitsReset", "Reset"]] },
      { title: "Osc 1 · Osc 2", cells: [["syBitsWave1", "Wave 1"], ["syPulse1", "PW 1"], ["syBitsWave2", "Wave 2"], ["syPulse2", "PW 2"]] }),
      one("Crusher · Noise", [["syCrusherPosition", "Position"], ["syNoiseColor", "Color"]])] },
  { primary: [yTune, yDecay, ["syOf2", "Step 2"], ["syOf3", "Step 3"], ["syOf4", "Step 4"], yDrive],
    sections: [one("Arpeggio", [env, ["syArpOrder", "Order"], ["syArpGate", "Gate"], ["syAccent", "Accent"], ["syTempoSync", "Sync"]]),
      one("Pulse", [["syChipPulse", "Width"], ["syChipReset", "Reset"]])] },
  { primary: [yTune, ["sySwarmDetune", "Detune"], ["sySwarmMix", "Mix"], yDecay, ["sySwarmNoise", "Noise"], ["sySwarmAnim", "Anim"], ["sySubOct", "Octave"], yDrive],
    sections: [one("Swarm", [env, ["sySwarmWave", "Wave"], ["syDistribution", "Distrib."], ["syPhaseSpread", "Phase"], ["sySwarmStereo", "Stereo"]]),
      one("Animation rates", [["syPair1", "Pair 1"], ["syPair2", "Pair 2"], ["syPair3", "Pair 3"]])] },
  { primary: [yTune, ["syChordWave", "Wave pos"], ["syPunch", "Punch"], yDecay, ["syChordBalance", "Balance"], ["syChordFilter", "Filter env"], yDrive],
    sections: [one("Voicing", [env, ["syInversion", "Inversion"], ["syStrum", "Strum"], ["syChordSpread", "Spread"], ["syChordPhase", "Phase"]]),
      one("Voice levels", [["syChordLevel1", "Voice 1"], ["syChordLevel2", "Voice 2"], ["syChordLevel3", "Voice 3"], ["syChordLevel4", "Voice 4"]])] },
  { primary: [yTune, ["syForm", "Form"], ["syPunch", "Punch"], yDecay, ["syImpact", "Impact"], ["syBrightness", "Bright"], ["syPartial", "Partial"], yDrive],
    sections: [one("Strike", [env, ["syHardness", "Hardness"], ["syImpactTime", "Duration"]]),
      one("Material", [["syDamping", "Damping"], ["syPartialDetune", "Detune"], ["syResonance", "Reso"]])] },
];
/** Selects shown under the display for the tonal machines with long menus. */
export const TONAL_SELECTS: Partial<Record<number, readonly Param[]>> = { 1: ["syDualMode"], 4: ["syChipWave", "syChipSpeed"], 6: ["syChordType"] };

export const UTILITY_SPECS: readonly MachineSpec[] = [
  { tabs: true, primary: [["twTune1", "Tune 1"], ["twFilter1", "Filter 1"], ["twDecay1", "Decay 1"], ["twMix", "Mix"], ["twTune2", "Tune 2"], ["twFilter2", "Filter 2"], ["twDecay2", "Decay 2"], ["syDrive", "Drive"]],
    sections: [one("Slot 1", [["twStart1", "Start"], ["twEnd1", "End"], ["twLoop1", "Loop"], ["twCross1", "X-fade"], ["twPan1", "Pan"]]),
      one("Slot 2", [["twStart2", "Start"], ["twEnd2", "End"], ["twLoop2", "Loop"], ["twCross2", "X-fade"], ["twPan2", "Pan"], ["twOffset", "Offset"]],
        "Offset verschiebt Slot 2 gegenüber Slot 1.")] },
  { primary: [["utSweep", "Sweep"], ["utSweepTime", "Sweep t"], ["utAttack", "Attack"], ["utNoiseDecay", "Decay"], ["utHP", "Highpass"], ["utLP", "Lowpass"], ["utRes", "Reso"], ["utLevel", "Level"]],
    sections: [one("Noise", [["utNoiseType", "Type"], ["utDensity", "Density"], ["utCorrelation", "Stereo"]]),
      one("Motion", [["utRandomRate", "Random"], ["utCurve", "Curve"]])] },
  { primary: [["utAttack", "Attack"], ["utImpulseDecay", "Decay"], ["utPolarity", "Polarity"], ["utLevel", "Level"]],
    sections: [one("Impulse", [["utWidth", "Width"], ["utShape", "Shape"]]),
      one("Second impulse", [["utSecondDelay", "Delay"], ["utSecondLevel", "Level"]])] },
];

export const DN_SPECS = {
  dnSwarmer: {
    primary: [["syTune", "Tune"], ["sySwarmDetune", "Detune"], ["sySwarmMix", "Mix"], ["sySubOct", "Octave"], ["sySwarmAnim", "Anim"], ["sySwarmNoise", "Noise"]],
    sections: [one("Swarm voices", [["dnSwarmLevel1", "Voice 1"], ["dnSwarmLevel2", "Voice 2"], ["dnSwarmLevel3", "Voice 3"], ["dnSwarmLevel4", "Voice 4"],
      ["dnSwarmLevel5", "Voice 5"], ["dnSwarmLevel6", "Voice 6"], ["dnStereo", "Stereo"], ["dnVoiceWidth", "Width"]]),
    one("Animation", [["syPair1", "Pair 1"], ["syPair2", "Pair 2"], ["syPair3", "Pair 3"], ["syDistribution", "Distrib."], ["dnSwarmReset", "Reset"]])],
  },
  dnWavetone: {
    primary: [["wtTune1", "Tune 1"], ["wtWave1", "Wave 1"], ["wtPd1", "PD 1"], ["wtLevel1", "Level 1"], ["wtTune2", "Tune 2"], ["wtWave2", "Wave 2"], ["wtPd2", "PD 2"], ["wtLevel2", "Level 2"]],
    tabs: true,
    sections: [
      sec("Osc", { cells: [["wtMod", "Mod"], ["wtReset", "Reset"], ["wtDrift", "Drift"], ["wtCrossFm", "Cross FM"]] },
        { title: "Osc 1 · Osc 2", cells: [["wtOffset1", "Offset 1"], ["wtPhase1", "Phase 1"], ["wtFold1", "Fold 1"], ["wtStereo", "Stereo"], ["wtOffset2", "Offset 2"], ["wtPhase2", "Phase 2"], ["wtFold2", "Fold 2"]] }),
      sec("Env", { title: "Pitch envelope", cells: [["wtPitchDepth1", "Depth 1"], ["wtPitchTime1", "Decay 1"], ["wtPitchDepth2", "Depth 2"], ["wtPitchTime2", "Decay 2"]] },
        { title: "Phase distortion envelope", cells: [["wtPdDepth1", "Depth 1"], ["wtPdTime1", "Decay 1"], ["wtPdDepth2", "Depth 2"], ["wtPdTime2", "Decay 2"]] }),
      sec("Noise", { cells: [["wtNoiseType", "Type"], ["wtNoiseLevel", "Level"], ["wtNoiseBase", "Base"], ["wtNoiseWidth", "Width"]] },
        { title: "Envelope · Character", cells: [["wtNoiseAttack", "Attack"], ["wtNoiseHold", "Hold"], ["wtNoiseDecay", "Decay"], ["wtNoiseChar", "Character"]] }),
    ],
  },
  dnDrum: {
    primary: [["ddTune", "Tune"], ["ddSweepTime", "Sweep"], ["ddSweepDepth", "Depth"], ["ddFeedback", "Feedback"], ["ddWaveC", "Wave C"], ["ddWaveAB", "Wave A·B"], ["ddFold", "Fold"], ["ddBodyLevel", "Body"]],
    tabs: true,
    sections: [
      sec("Op A", { cells: [["ddRatioA", "Ratio"], ["ddModA", "Mod"], ["ddWaveA", "Wave"], ["ddPhaseA", "Phase"], ["ddAttackA", "Attack"], ["ddDecayA", "Decay"], ["ddEndA", "End"]] }),
      sec("Op B", { cells: [["ddRatioB", "Ratio"], ["ddModB", "Mod"], ["ddWaveB", "Wave"], ["ddPhaseB", "Phase"], ["ddAttackB", "Attack"], ["ddDecayB", "Decay"], ["ddEndB", "End"]] }),
      sec("Body", { cells: [["ddBodyHold", "Hold"], ["ddBodyDecay", "Decay"], ["ddPhaseC", "Phase C"], ["ddFoldMix", "Fold mix"], ["ddSaturation", "Saturate"]] }),
      sec("Noise", { cells: [["ddNoiseHold", "Hold"], ["ddNoiseDecay", "Decay"], ["ddNoiseLevel", "Level"], ["ddGrain", "Grain"], ["ddNoiseBase", "Base"], ["ddNoiseWidth", "Width"], ["ddNoiseStereo", "Stereo"]] },
        { title: "Phase · Ring", cells: [["ddNoiseReset", "Reset"], ["ddNoiseRing", "Ring mod"]] }),
      sec("Hit", { cells: [["ddTransientLevel", "Level"], ["ddTransientPitch", "Pitch"], ["ddTransientLength", "Length"]] }),
    ],
  },
  dnTone: {
    primary: [["dtRatioC", "Ratio C"], ["dtRatioA", "Ratio A"], ["dtRatioB", "Ratio B"], ["dtHarm", "Harm"], ["dtDetune", "Detune"], ["dtFeedback", "Feedback"], ["dtMix", "X / Y"], ["dtPhaseReset", "Reset"]],
    tabs: true,
    sections: [
      sec("A", { title: "Envelope", cells: [["dtDelayA", "Delay"], ["dtAttackA", "Attack"], ["dtDecayA", "Decay"], ["dtEndA", "End"], ["dtCurveAA", "Atk curve"], ["dtCurveAD", "Dec curve"], ["dtTrigA", "Trigger"], ["dtResetA", "Reset"]] },
        { title: "Operator", cells: [["dtLevelA", "Level"], ["dtOffsetA", "Offset"], ["dtTrackA", "Keytrack"]] }),
      sec("B", { title: "Shared envelope B1 · B2", cells: [["dtDelayB", "Delay"], ["dtAttackB", "Attack"], ["dtDecayB", "Decay"], ["dtEndB", "End"], ["dtLevelB", "B1 → B2"], ["dtTrigB", "Trigger"], ["dtResetB", "Reset"]] }),
      sec("B1", { title: "Envelope offset", cells: [["dtAttackB1", "Attack Δ"], ["dtDecayB1", "Decay Δ"], ["dtEndB1", "End Δ"], ["dtLevelB1", "Level Δ"], ["dtCurveB1A", "Atk curve"], ["dtCurveB1D", "Dec curve"]] },
        { title: "Operator", cells: [["dtRatioB1", "Ratio"], ["dtOffsetB1", "Offset"], ["dtTrackB1", "Keytrack"]] }),
      sec("B2", { title: "Envelope offset", cells: [["dtAttackB2", "Attack Δ"], ["dtDecayB2", "Decay Δ"], ["dtEndB2", "End Δ"], ["dtLevelB2", "Level Δ"], ["dtCurveB2A", "Atk curve"], ["dtCurveB2D", "Dec curve"]] },
        { title: "Operator", cells: [["dtRatioB2", "Ratio"], ["dtOffsetB2", "Offset"], ["dtTrackB2", "Keytrack"]] }),
      // Operator matrix: the same four tone controls for each operator, row by row.
      sec("Tone", { title: "C · Carrier", cells: [["dtProfileC", "Profile"], ["dtFeedbackC", "Feedback"], ["dtPhaseC", "Phase"], ["dtVelocityC", "Velocity"], ["dtOffsetC", "Offset"]] },
        { title: "A", cells: [["dtProfileA", "Profile"], ["dtFeedbackA", "Feedback"], ["dtPhaseA", "Phase"], ["dtVelocityA", "Velocity"]] },
        { title: "B1", cells: [["dtProfileB1", "Profile"], ["dtFeedbackB1", "Feedback"], ["dtPhaseB1", "Phase"], ["dtVelocityB1", "Velocity"]] },
        { title: "B2", cells: [["dtProfileB2", "Profile"], ["dtFeedbackB2", "Feedback"], ["dtPhaseB2", "Phase"], ["dtVelocityB2", "Velocity"]] }),
    ],
  },
} satisfies Record<string, MachineSpec>;

/* Tech Kick: column 01 holds the layer mixer and the drive macros, the
   Character column one tab per layer plus the drive chain. The sample menu
   sits above the Sample tab's controls (TECH_SAMPLE_SECTION). */
export const TECH_KICK_SPEC: MachineSpec = {
  tabs: true,
  primary: [["tkKickLevel", "Kick"], ["tkMatLevel", "Material"], ["tkSampleLevel", "Sample"], ["tkNoiseLevel", "Noise"],
    ["tkKickMute", "Kick M"], ["tkMatMute", "Material M"], ["tkSampleMute", "Sample M"], ["tkNoiseMute", "Noise M"], ["tkSolo", "Solo"],
    ["tkDrive", "Drive"], ["tkFocus", "Focus"], ["tkTailDrive", "Tail drive"], ["tkSubProtect", "Sub prot."], ["tkOutput", "Output"]],
  sections: [
    sec("Kick", { title: "Pitch", cells: [["tkPitchMode", "Mode"], ["tkFreq", "Freq"], ["tkTune", "Tune"], ["tkWave", "Wave"], ["tkPhase", "Phase"]] },
      { title: "Pitch envelope", cells: [["tkPunchDepth", "Punch"], ["tkPunchTime", "Punch t"], ["tkDropDepth", "Tail"], ["tkDropTime", "Tail t"]] },
      { title: "Amp · Drive", cells: [["tkKickHold", "Hold"], ["tkKickDecay", "Decay"], ["tkKickSend", "→ Drive"]] }),
    sec("Material", { title: "Body", cells: [["tkMaterial", "Material"], ["tkSize", "Size"], ["tkDamping", "Damping"], ["tkMatTune", "Tune"], ["tkMatTrack", "Pitch"]] },
      { title: "Strike", cells: [["tkMatHammer", "Hammer"], ["tkHardness", "Hardness"], ["tkMatPosition", "Position"], ["tkMatRoom", "Room"]] },
      { title: "Grit · Unison", cells: [["tkMatGrit", "Grit"], ["tkMatVoices", "Unison"], ["tkMatDetune", "Detune"], ["tkMatWidth", "Width"], ["tkMatSend", "→ Drive"]] }),
    sec("Sample", { title: "Region", cells: [["tkSampleStart", "Start"], ["tkSampleEnd", "End"], ["tkSampleFadeIn", "Fade in"], ["tkSampleFadeOut", "Fade out"],
      ["tkSampleReverse", "Direction"]] },
      { title: "Tone · Time", cells: [["tkSampleTune", "Tune"], ["tkSampleHp", "Highpass"], ["tkSamplePolarity", "Polarity"], ["tkSampleOffset", "Offset"], ["tkSampleSend", "→ Drive"]] },
      { title: "Unison", cells: [["tkSampleVoices", "Unison"], ["tkSampleDetune", "Detune"], ["tkSampleWidth", "Width"]] }),
    sec("Noise", { title: "Envelope", cells: [["tkNoiseDelay", "Delay"], ["tkNoiseAttack", "Attack"], ["tkNoiseDecay", "Decay"], ["tkNoiseSeed", "Seed"]] },
      { title: "Color", cells: [["tkNoiseFilter", "Filter"], ["tkNoiseColor", "Color"], ["tkNoiseReso", "Reso"], ["tkNoiseSend", "→ Drive"]] }),
    sec("Drive", { title: "Chain", cells: [["tkDriveType", "Type"], ["tkPreFilter", "Pre filter"], ["tkTailTime", "Onset"], ["tkFocusGain", "Focus res"],
      ["tkClip", "Clip 2"], ["tkPostFilter", "Post LP"]] },
      { title: "Dirt", cells: [["tkCrush", "Bit crush"], ["tkDownsample", "Downsample"]] },
      { title: "Rumble", cells: [["tkRumble", "Level"], ["tkRumbleDecay", "Decay"], ["tkRumbleTone", "Tone"], ["tkRumbleDrive", "Drive"], ["tkRumbleDuck", "Duck"]] },
      { title: "Retrigger", cells: [["tkChoke", "Retrigger"]] }),
  ],
};
export const TECH_SAMPLE_SECTION: Readonly<Record<string, Param>> = { Sample: "tkSample" };

/* Siren & Riser: column 01 holds what the shared curve does (pitch, curve,
   rate, filter and volume range, width) and the drive, the Character tabs
   the sound source, filter and noise, the pulse and the timing: length in
   bars or seconds and the amplitude. The mode menu sits under the display
   (machineSelectors). */
export const RISER_SPEC: MachineSpec = {
  tabs: true,
  primary: [["rsTune", "Tune"], ["rsRange", "Range"], ["rsShape", "Curve"], ["rsRate", "Rate"],
    ["rsFilterRange", "Filter"], ["rsAmpCurve", "Volume"], ["rsWidth", "Width"], ["rsDrive", "Drive"]],
  sections: [
    sec("Osc", { title: "Oscillator", cells: [["rsWave", "Wave"], ["rsTimbre", "Timbre"], ["rsTimbreCurve", "Timbre ↗"], ["rsOsc", "Level"]] },
      { title: "Stack", cells: [["rsVoices", "Unison"], ["rsDetune", "Detune"], ["rsWidthCurve", "Width ↗"], ["rsSub", "Sub"]] }),
    sec("Filter", { title: "Filter", cells: [["rsFilterType", "Type"], ["rsCutoff", "Cutoff"], ["rsReso", "Reso"]] },
      { title: "Noise", cells: [["rsNoise", "Level"], ["rsNoiseColor", "Color"]] }),
    sec("Pulse", { title: "Pulse", cells: [["rsPulseRate", "Rate"], ["rsPulseDepth", "Depth"], ["rsPulseShape", "Shape"], ["rsPulseAccel", "Accel"]] },
      { title: "Drive", cells: [["rsDriveType", "Type"]] }),
    sec("Time", { title: "Length", cells: [["rsSync", "Mode"], ["rsLength", "Length"], ["rsSeconds", "Seconds"], ["rsAccel", "Rate accel"]] },
      { title: "Amp", cells: [["rsAttack", "Attack"], ["rsRelease", "Release"], ["rsLevel", "Level"], ["rsRetrigger", "Retrigger"]] }),
  ],
};

/* Acoustic Instruments: column 01 holds what the player does with the
   chosen model (pressure, bow or breath, its tone and vibrato); the tabs the
   articulation, the instrument's own parts (bore, material, preparation),
   body and ensemble, and the output. Only the controls the model uses are
   shown, each once. */
function acousticSpec(p: Patch): MachineSpec {
  const model = Math.round(p.acModel);
  const layouts: readonly (readonly Cell[])[] = [
    [
      ["acPressure", "Force", "Bow force"], ["acSpeed", "Speed", "Bow speed"], ["acPosition", "Bow pos", "Bow position"], ["acBright", "Bright"],
      ["acDecay", "Ring", "Decay after the bow"], ["acNoise", "Rosin"], ["acVibrato", "Vibrato"], ["acBodyMix", "Body"],
    ],
    [
      ["acPressure", "Breath"], ["acReed", "Reed", "Reed stiffness"], ["acBright", "Bright"], ["acNoise", "Air"], ["acGrowl", "Growl"],
      ["acVibrato", "Vibrato"], ["acPosition", "Mouth", "Mouthpiece position"], ["acDrive", "Drive"],
    ],
    [
      ["acPressure", "Breath"], ["acJet", "Jet", "Jet length / overblow"], ["acBright", "Bright"], ["acNoise", "Air"],
      ["acGrowl", "Flutter", "Flutter tongue"], ["acVibrato", "Vibrato"], ["acDrive", "Drive"],
    ],
    [
      ["acPressure", "Breath"], ["acLip", "Lip", "Lip tension"], ["acMute", "Mute"], ["acBright", "Bell", "Bell brightness"],
      ["acNoise", "Air"], ["acGrowl", "Growl"], ["acVibrato", "Vibrato"], ["acDrive", "Drive"],
    ],
    [
      ["acPressure", "Force", "Bow force"], ["acSpeed", "Speed", "Bow speed"], ["acPosition", "Contact", "Contact point"], ["acBright", "Bright"],
      ["acDecay", "Ring", "Ring time"], ["acNoise", "Scrape"], ["acVibrato", Math.round(p.acMaterial) === 8 ? "Wobble" : "Vibrato"], ["acDrive", "Drive"],
    ],
    [
      ["acPressure", "Force", "Hammer / e-bow force"], ["acPosition", "Strike", "Strike position"], ["acPrepAmount", "Amount", "Preparation amount"],
      ["acPrepPos", "Prep pos", "Preparation position"], ["acBright", "Bright"], ["acDecay", "Ring"], ["acBodyMix", "Body"], ["acDrive", "Drive"],
    ],
  ];
  const primary = layouts[model] ?? [];
  const shown = new Set(primary.map((cell) => typeof cell === "string" ? cell : cell[0]));
  const rest = (cells: readonly Cell[]) => cells.filter((cell) => !shown.has(typeof cell === "string" ? cell : cell[0]));
  const instrument: Cell[] = model === 1 ? [["acBore", "Bore"]] : model === 4 ? [["acMaterial", "Material"]] : model === 5 ? [["acPrep", "Object", "Preparation"]] : [];
  return {
    tabs: true,
    primary,
    sections: [
      sec("Play", { title: "Articulation", cells: [["acArtic", "Mode"], ["acTremRate", "Tremolo"], ["acVelocity", "Velocity"], ...instrument] },
        { title: "Envelope", cells: [["acAttack", "Attack"], ["acRelease", "Release"]] }),
      sec("Vibrato", { title: model === 4 && Math.round(p.acMaterial) === 8 ? "Wobble" : "Vibrato", cells: [["acVibRate", "Rate"], ["acVibDelay", "Delay"]] }),
      sec("Body", { title: "Body", cells: rest([["acBody", "Type"], ["acBodyMix", "Mix"], ["acBodySize", "Size"]]) },
        { title: "Ensemble", cells: [["acEnsemble", "Players"], ["acDetune", "Detune"], ["acWidth", "Width"]] }),
      sec("Out", { title: "Drive", cells: rest([["acDrive", "Drive"], ["acDriveType", "Type"], ["acLevel", "Level"]]) }),
    ],
  };
}

/* Keys: column 01 holds what defines the chosen instrument (the drawbars of
   an organ, hammer, pickup and dampers of an electric piano, the piano's
   strings); the tabs the model's own parts, tremolo and rotary speaker, and
   the output. Only the controls the model uses are shown, each once. */
const FOOTAGE_CELLS: readonly Cell[] = (["kyDb1", "kyDb2", "kyDb3", "kyDb4", "kyDb5", "kyDb6", "kyDb7", "kyDb8", "kyDb9"] as const)
  .map((id, i) => [id, ["16′", "5⅓′", "8′", "4′", "2⅔′", "2′", "1⅗′", "1⅓′", "1′"][i], `Drawbar ${["16′", "5⅓′", "8′", "4′", "2⅔′", "2′", "1⅗′", "1⅓′", "1′"][i]}`] as const);
function keysSpec(p: Patch): MachineSpec {
  const model = Math.round(p.kyModel);
  const electric = (pickup: string): Cell[] => [
    ["kyHardness", "Hammer", "Hammer hardness"], ["kyPickup", pickup, "Pickup distance"], ["kyBell", "Bell", "Bell / attack partial"], ["kyTone", "Tone"],
    ["kyDecay", "Decay"], ["kyRelease", "Damper", "Damper time"], ["kyTrem", "Tremolo"], ["kyDrive", "Drive"],
  ];
  const layouts: readonly (readonly Cell[])[] = [
    electric("Bark"),
    electric("Growl"),
    [["kyHardness", "Strike", "Tangent strike"], ["kyPickups", "Pickups"], ["kyMute", "Mute"], ["kyTone", "Tone"],
      ["kyDecay", "Decay"], ["kyRelease", "Damper", "Yarn damper time"], ["kyNoise", "Snap", "Release snap"], ["kyDrive", "Drive"]],
    FOOTAGE_CELLS,
    FOOTAGE_CELLS,
    FOOTAGE_CELLS,
    [["kyDb1", "16′", "16′ reeds"], ["kyDb3", "8′", "8′ reeds"], ["kyDb4", "4′", "4′ reeds"], ["kyDetune", "Musette", "Musette tuning"],
      ["kyPressure", "Bellows", "Bellows pressure"], ["kyHardness", "Response", "Reed response"], ["kyTone", "Tone"], ["kyNoise", "Air"]],
    [["kyRegister", "Register"], ["kyHardness", "Quill", "Quill hardness"], ["kyTone", "Tone"], ["kyDecay", "Decay"],
      ["kyRelease", "Damper"], ["kyNoise", "Mechanics"], ["kyDetune", "Detune", "Detune of the second 8′"], ["kyWidth", "Width"]],
    [["kyMallet", "Instrument"], ["kyHardness", "Mallet", "Mallet hardness"], ["kyTone", "Tone"], ["kyDecay", "Decay"],
      ["kyRelease", "Damper", "Celesta damper"], ["kyNoise", "Knock"], ["kyVelocity", "Velocity"], ["kyWidth", "Width"]],
    [["kyPiano", "Piano"], ["kyHardness", "Hammer", "Hammer hardness"], ["kyTone", "Tone"], ["kyDecay", "Decay"],
      ["kyResonance", "Resonance", "String resonance"], ["kyUnaCorda", "Una corda"], ["kyDetune", "Detune", "String detune"], ["kyNoise", "Mechanics"]],
  ];
  // The recorded pianos: hammer, instrument and dampers; their strings, where
  // they stand and what they run through behind the tabs.
  if (recordedModel(model)) return {
    tabs: true,
    primary: [["kyHardness", "Hammer", "Hammer hardness"], ["kyTone", "Tone"], ["kyColor", "Size", "Size of the instrument"], ["kyFelt", "Felt", "Felt strip on the strings"],
      ["kyDecay", "Decay"], ["kyRelease", "Damper", "Damper time"], model === UPRIGHT_MODEL ? ["kyUnaCorda", "Soft pedal"] : ["kyUnaCorda", "Una corda"], ["kyPedal", "Pedal", "Sustain pedal"]],
    sections: [
      sec("Play", { title: "Strings", cells: [["kyResonance", "Resonance", "String resonance"], ["kyPedalMode", "Pedal mode"], ["kyDetune", "Detune", "String detune"], ["kyStretch", "Stretch", "Stretch tuning"]] },
        { title: "Keys", cells: [["kyVelocity", "Velocity"], ["kyNoise", "Mechanics", "Key, damper and pedal noise"]] }),
      sec("Room", { title: "Lid and microphones", cells: [["kyLid", "Lid", "Lid: closed to open"], ["kyDistance", "Distance", "Distance of the microphones"], ["kyWidth", "Width"]] }),
      sec("Out", { title: "Output", cells: [["kyDrive", "Drive"], ["kyDriveType", "Type"], ["kyLevel", "Level"]] }),
    ],
  };
  const primary = layouts[model] ?? [];
  const shown = new Set(primary.map((cell) => typeof cell === "string" ? cell : cell[0]));
  const rest = (cells: readonly Cell[]) => cells.filter((cell) => !shown.has(typeof cell === "string" ? cell : cell[0]));
  const play: Cell[] = rest([["kyVelocity", "Velocity"], ["kyRelease", model >= 3 && model <= 6 ? "Release" : "Damper"], ["kyHardness", "Hardness"], ["kyTone", "Tone"],
    ...(model <= 1 ? [["kyNoise", "Mechanics", "Hammer and damper knock"] as const] : [])]);
  const parts: Section[] = model === 3 ? [
    sec("Organ", { title: "Percussion", cells: [["kyPerc", "Harmonic"], ["kyPercDecay", "Decay"], ["kyPercVolume", "Volume"]] },
      { title: "Wheels", cells: [["kyClick", "Click"], ["kyLeak", "Leakage"], ["kyScanner", "Vib / Cho", "Scanner vibrato / chorus"]] },
      { title: "Keys", cells: play }),
  ] : model === 4 ? [
    sec("Organ", { title: "Voice", cells: [["kyStop", "Voice"], ["kyScanner", "Vib / Cho", "Vibrato / chorus"], ["kyClick", "Click"]] },
      { title: "Keys", cells: play }),
  ] : model === 5 ? [
    sec("Pipes", { title: "Pipes", cells: [["kyStop", "Stop"], ["kyChiff", "Chiff"], ["kyNoise", "Wind"], ["kyDetune", "Detune", "Pipe detune"]] },
      { title: "Speech", cells: [["kyHardness", "Speech", "Pipe speech"], ["kyScanner", "Vib / Cho", "Vibrato / chorus"], ...rest([["kyTone", "Tone"], ["kyVelocity", "Velocity"], ["kyRelease", "Release"]])] }),
  ] : [sec("Play", { title: "Keys", cells: play })];
  return {
    tabs: true,
    primary,
    sections: [
      ...parts,
      sec("Amp", { title: "Tremolo", cells: rest([["kyTrem", "Depth"], ["kyTremRate", "Rate"], ["kyTremMode", "Mode"]]) },
        { title: "Rotary speaker", cells: [["kyRotary", "Rotary"], ["kyRotor", "Speed", "Rotor speed"], ["kyRotorMix", "Horn / drum"]] }),
      sec("Out", { title: "Output", cells: rest([["kyDrive", "Drive"], ["kyDriveType", "Type"], ["kyWidth", "Width"], ["kyLevel", "Level"]]) }),
    ],
  };
}

/* Plaits, Braids and Rings: column 01 holds the module's own controls and
   the output mix, column 02 the character controls of the machine. Controls
   of another algorithm or mode stay hidden (speech algorithm, excitation
   mode, Western chords). */
const PLAITS_SOURCE: readonly (readonly [string, string, string, string])[] = [
  ["Terrain", "Radius", "Offset", "Height / PD"],
  ["Algo / bank", "Formant", "Phoneme", "Voice / exc."],
  ["Structure", "Bright", "Damping", "Res / exc."],
  ["Ratio", "Formant", "Width", "Grain / Z"],
  ["Freq rnd", "Density", "Filter", "Part / dust"],
  ["Pitch rnd", "Density", "Overlap", "Saw / sine"],
  ["Bank", "Column", "Row", "Clean / bits"],
];
const PLAITS_FULL: readonly (readonly [string, string, string, string])[] = [
  ["Harmonics · terrain selection", "Timbre · path radius", "Morph · path offset", "Output mix · terrain height / phase distortion"],
  ["Harmonics · algorithm / word bank", "Timbre · voice character / formant shift", "Morph · phoneme / word segment", "Output mix · filtered voice / raw vocal excitation"],
  ["Harmonics · resonator structure / material", "Timbre · excitation brightness / dust density", "Morph · damping / decay", "Output mix · resonator / raw exciter"],
  ["Harmonics · formant frequency ratio", "Timbre · formant frequency", "Morph · formant width / shape", "Output mix · granular formant / filtered waveform"],
  ["Harmonics · frequency randomization", "Timbre · particle density", "Morph · filter type / resonance", "Output mix · processed particles / raw dust"],
  ["Harmonics · pitch randomization", "Timbre · grain density", "Morph · grain duration / overlap", "Output mix · sawtooth cloud / sine cloud"],
  ["Harmonics · wave bank", "Timbre · column in the bank", "Morph · row in the bank", "Output mix · clean / reduced bit depth"],
];
function plaitsSpec(p: Patch): MachineSpec {
  const machine = Math.round(p.plMachine);
  const short = PLAITS_SOURCE[machine] ?? PLAITS_SOURCE[0], full = PLAITS_FULL[machine] ?? PLAITS_FULL[0];
  const keys = ["plHarmonics", "plTimbre", "plMorph", "plOutMix"] as const;
  const primary: Cell[] = keys.map((key, i) => [key, short[i], full[i]] as const);
  switch (machine) {
    case 0: return { primary, sections: [one("Terrain", [["ptwX", "X offset"], ["ptwY", "Y offset"], ["ptwEllipse", "Ellipse"], ["ptwRotate", "Rotation"], ["ptwDepth", "Depth"], ["ptwPhase", "Phase"]])] };
    case 1: {
      const supports = speechSupports(p.plHarmonics, p.plOutMix);
      if (supports.words) primary[2] = ["plMorph", "Word", "Morph · word segment"];
      return { primary, sections: [one("Voice / Articulation", [["pspFine", "Formant fine"], ["pspRate", "Rate"], ["pspIntonation", "Intonation"],
        ["pspBright", "Brightness"], ["pspBreath", "Breath"]],
        supports.words ? undefined : "Rate und Intonation wirken bei den Wortbanken (HARMONICS ab 44 %).")] };
    }
    case 2: {
      const continuous = p.pmdMode >= .5;
      if (continuous) primary[1] = ["plTimbre", "Density", "Timbre · dust density"];
      return { primary, sections: [one("Resonator / Exciter", [["pmdMode", "Mode"], ["pmdPosition", "Position"], ["pmdBright", "Exc. bright"],
        ["pmdDust", "Dust"], ["pmdLevel", "Level"], ["pmdHf", "HF damp"]])] };
    }
    case 3: return { primary, sections: [one("Formants", [["pgfF1", "F1 offset"], ["pgfF2", "F2 offset"], ["pgfL1", "F1 level"], ["pgfL2", "F2 level"], ["pgfKey", "Keytrack"], ["pgfPhase", "Phase"]])] };
    case 4: {
      // The damping acts on the diffusion network, which runs below MORPH 50 %
      // or with a diffusion offset.
      const diffusing = p.plMorph < .5 || p.pptDiff > 0;
      return { primary, sections: [one("Particles / Resonance", [["pptAmp", "Amp rnd"], ["pptReso", "Reso"], ["pptDiff", "Diffusion"],
        ["pptDamp", "Damping"], ["pptStereo", "Stereo"]],
        diffusing ? undefined : "Damping wirkt auf das Diffusionsnetz: MORPH unter 50 % oder Diffusion über 0.")] };
    }
    case 6: return { primary, sections: [one("Wavetable", [["pwtStep", "Stepping"], ["pwtSlew", "Slew"], ["pwtBright", "Brightness"], ["pwtBits", "AUX bits"], ["pwtPhase", "Phase"]],
      p.wtTable ? "Die eigene Wavetable spielt bei BANK von 43 bis 57 %, daneben liegen die eingebauten Bänke." : undefined)] };
    default: return { primary, sections: [one("Grains", [["pswTrigger", "Note-on"], ["pswDuration", "Duration"], ["pswOverlap", "Overlap"], ["pswJitter", "Jitter"],
      ["pswDist", "Pitch dist"], ["pswPhase", "Phase rnd"], ["pswStereo", "Stereo"]])] };
  }
}
const BRAIDS_SOURCE: readonly (readonly [string, string, string, string])[] = [
  ["Pressure", "Geometry", "Timbre · air pressure", "Color · instrument geometry"],
  ["Pressure", "Geometry", "Timbre · air pressure", "Color · instrument geometry"],
  ["Clock", "Glitch", "Timbre · clock rate / sample reduction", "Color · digital glitches / bit toggling"],
  ["Bit rate", "Data", "Timbre · bit rate", "Color · 8-bit data value"],
  ["Position", "Table", "Timbre · position in the wavetable", "Color · wavetable selection"],
  ["Map X", "Map Y", "Timbre · horizontal position on the wave map", "Color · vertical position on the wave map"],
  ["Wave", "Quality", "Timbre · position in the wave line", "Color · interpolation quality"],
  ["Wave", "Chord", "Timbre · position in the wave line", "Color · chord"],
];
const BRAIDS_SECTIONS: readonly Section[] = [
  one("Reed / Breath", [["bblStiff", "Stiffness"], ["bblOpen", "Opening"], ["brBreath", "Breath"], ["brDamping", "Damping"], ["brReflection", "Reflection"], ["brVelocity", "Vel → press"]]),
  one("Air Jet / Tube", [["bflJet", "Jet delay"], ["bflOffset", "Jet offset"], ["brBreath", "Breath"], ["brDamping", "Damping"], ["brReflection", "Reflection"], ["brVelocity", "Vel → press"]]),
  one("Digital", [["btyBits", "Bits"], ["btyJitter", "Jitter"], ["btyMask", "Mask"], ["btyFlip", "Bit flip"], ["btySmooth", "Smoothing"]]),
  one("Carrier / Data", [["bqpPhase", "Q phase"], ["bqpJitter", "Rate jitter"], ["bqpDepth", "PM depth"], ["bqpRandom", "Random"], ["bqpSync", "Sync"], ["bqpKeytrack", "Keytrack"]]),
  one("Wavetable", [["bwtStep", "Stepping"], ["bwtBits", "Table bits"], ["bwtSlew", "Slew"], ["bwtPhase", "Phase"]]),
  one("Wave Map", [["bwtStep", "Stepping"], ["bwtBits", "Table bits"], ["bwtSlew", "Slew"], ["bwtPhase", "Phase"]]),
  one("Wave Line", [["bwtBits", "Table bits"], ["bwtSlew", "Slew"], ["bwtPhase", "Phase"]]),
  one("Chord / Wave", [["bwxDetune", "Detune"], ["bwxLevel", "Chord level"], ["bwxPhase", "Phase rnd"], ["bwxStereo", "Stereo"], ["bwtStep", "Stepping"], ["bwtBits", "Table bits"], ["bwtSlew", "Slew"]]),
];
function braidsSpec(p: Patch): MachineSpec {
  const machine = Math.round(p.brMachine), s = BRAIDS_SOURCE[machine] ?? BRAIDS_SOURCE[0];
  return { primary: [["brTimbre", s[0], s[2]], ["brColor", s[1], s[3]]], sections: [BRAIDS_SECTIONS[machine] ?? BRAIDS_SECTIONS[0]] };
}
function ringsSpec(p: Patch): MachineSpec {
  const machine = Math.round(p.rgMachine);
  const chords = machine === 2 && p.rsyMode >= .5;
  const structure: Cell = machine === 0 ? ["rgStructure", "Structure", "Structure · harmonic structure / material"]
    : machine === 2 ? chords ? ["rgStructure", "Chord", "Structure · chord (Western chords)"] : ["rgStructure", "Ratios", "Structure · string frequency ratios"]
    : ["rgStructure", "Inharm", "Structure · inharmonicity / string modulation"];
  const damping: Cell = machine === 3 ? ["rgDamping", "Damping", "Damping · string / reverb damping"]
    : ["rgDamping", "Damping", machine === 0 ? "Damping · decay time" : "Damping · string decay"];
  const primary: Cell[] = [structure, ["rgBrightness", "Bright", "Brightness · spectral brightness"], damping,
    ["rgPosition", "Position", "Position · excitation position"], ["rgOutMix", "Odd / even", "Output mix · odd / even"],
    ["rgPoly", "Poly", "Polyphony"], ...(machine === 2 ? [["rsyMode", "Mode", "Mode · original / Western chords"] as const] : [])];
  const level = ["rgLevel", "Level"] as const, stereo = ["rgStereo", "Stereo"] as const;
  const sections = [
    one("Resonator / Exciter", [["rmdMode", "Mode"], ["rmdHf", "HF damp"], ["rmdDetune", "Detune"], ["rmdBright", "Exc. bright"], level, stereo]),
    one("String", [["rstStiff", "Stiffness"], ["rstDisp", "Dispersion"], ["rstBridge", "Bridge"], ["rstMod", "Delay mod"], level, stereo]),
    one("String Network", [["rsyDetune", "Detune"], ["rsyResonance", "Resonance"], ["rsyHf", "HF damp"], level, stereo]),
    one("Coupled Reverb", [["rkvAmount", "Amount"], ["rkvDecay", "Decay"], ["rkvDamp", "Damping"], ["rkvMod", "Mod depth"], level, stereo]),
  ];
  return { primary, sections: [sections[machine] ?? sections[0]] };
}

/** Controls that stay on the panel but do nothing in the current setting,
 * with the reason: the panel shows them dimmed and locked instead of hiding
 * them, so the layout does not jump when a mode changes. */
export function inactiveControls(p: Patch): ReadonlyMap<Param, string> {
  const inactive = new Map<Param, string>();
  switch (p.engine) {
    case "plaits":
      switch (Math.round(p.plMachine)) {
        case 1: {
          const supports = speechSupports(p.plHarmonics, p.plOutMix);
          if (!supports.words) for (const id of ["pspRate", "pspIntonation"] as const) inactive.set(id, "wirkt nur bei den Wortbanken (HARMONICS ab 44 %)");
          if (!supports.brightness) inactive.set("pspBright", "wirkt bei Formant-Filter und SAM");
          if (!supports.breath) inactive.set("pspBreath", "wirkt bei SAM und LPC");
          break;
        }
        case 2: if (p.pmdMode < .5) inactive.set("pmdDust", "wirkt nur im Modus Continuous"); break;
        case 4: if (!(p.plMorph < .5 || p.pptDiff > 0)) inactive.set("pptDamp", "wirkt auf das Diffusionsnetz: MORPH unter 50 % oder Diffusion über 0"); break;
        case 6: if (p.plOutMix <= 0) inactive.set("pwtBits", "wirkt auf den AUX-Ausgang: Output mix über 0 %"); break;
      }
      break;
    case "riser":
      inactive.set(p.rsSync >= .5 ? "rsLength" : "rsSeconds", p.rsSync >= .5 ? "wirkt nur im Modus Bars" : "wirkt nur im Modus Seconds");
      // Riser and Fall run once over their length: no cycles to set or speed up.
      if (Math.round(p.rsMode) < 2) for (const id of ["rsRate", "rsAccel"] as const) inactive.set(id, "wirkt nur bei Sirenen und Alarmen");
      break;
    case "acoustic":
      if (Math.round(p.acModel) === 1 && Math.round(p.acBore) < 1) inactive.set("acPosition", "wirkt nur bei konischer Bohrung");
      if (Math.round(p.acArtic) !== 1) inactive.set("acTremRate", "wirkt nur bei Tremolo");
      break;
    case "keys": {
      const model = Math.round(p.kyModel);
      if (recordedModel(model)) {
        if (p.kyPedal <= .01) inactive.set("kyPedalMode", "wirkt nur mit Pedal über 0");
        break;
      }
      if (p.kyTrem <= 0) for (const id of ["kyTremRate", "kyTremMode"] as const) inactive.set(id, "wirkt erst mit Tremolo über 0");
      if (Math.round(p.kyRotary) < 1) for (const id of ["kyRotor", "kyRotorMix"] as const) inactive.set(id, "wirkt nur mit eingeschaltetem Rotary-Speaker");
      if (Math.round(p.kyPerc) < 1) for (const id of ["kyPercDecay", "kyPercVolume"] as const) inactive.set(id, "wirkt nur mit eingeschalteter Percussion");
      if (model === 8 && Math.round(p.kyMallet) !== 0) inactive.set("kyRelease", "nur die Celesta hat Dämpfer; die anderen klingen frei aus");
      if (model === 7 && Math.round(p.kyRegister) !== 1) inactive.set("kyDetune", "wirkt nur beim Register 8′ + 8′");
      break;
    }
  }
  return inactive;
}

export function machineSpec(p: Patch): MachineSpec {
  switch (p.engine) {
    case "kicks": return KICK_SPECS[Math.round(p.kickMachine)];
    case "snare": return SNARE_SPECS[Math.round(p.snareMachine)];
    case "hats": return HAT_SPECS[Math.round(p.hatMachine)];
    case "tonal": return TONAL_SPECS[Math.round(p.tonalMachine)];
    case "utility": return UTILITY_SPECS[Math.round(p.utilityMachine)];
    case "dnSwarmer": case "dnWavetone": case "dnDrum": case "dnTone": return DN_SPECS[p.engine];
    case "techKick": return TECH_KICK_SPEC;
    case "riser": return RISER_SPEC;
    case "acoustic": return acousticSpec(p);
    case "keys": return keysSpec(p);
    case "plaits": return plaitsSpec(p);
    case "braids": return braidsSpec(p);
    case "rings": return ringsSpec(p);
    default: return { primary: [], sections: [] };
  }
}
/** Menus under the machine display(s), in panel order. */
export function machineSelectors(p: Patch): readonly Param[] {
  switch (p.engine) {
    case "kicks": return ["kickMachine"];
    case "snare": return ["snareMachine"];
    case "hats": return ["hatMachine"];
    case "tonal": return ["tonalMachine", ...(TONAL_SELECTS[Math.round(p.tonalMachine)] ?? [])];
    case "utility": return ["utilityMachine"];
    case "dnSwarmer": return ["dnMainWave", "dnSwarmWave"];
    case "dnWavetone": return ["wtTable1", "wtTable2"];
    case "dnDrum": return ["ddAlgorithm", "ddTransient"];
    case "dnTone": return ["dtAlgorithm"];
    case "riser": return ["rsMode"];
    case "acoustic": return ["acModel"];
    case "keys": return ["kyModel"];
    default: return isMiEngine(p.engine) ? [MI_FAMILIES[p.engine].select] : [];
  }
}
/** Twinshot keeps each slot's sample menu at the top of its Character tab. */
export const TWIN_SAMPLE_SECTIONS: Readonly<Record<string, Param>> = { "Slot 1": "twSample1", "Slot 2": "twSample2" };
