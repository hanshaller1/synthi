import { choice, ctl, hz, pct, phase, ratio, raw, reset, signed, time, tune, waves } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";
import { SY_CONTROLS } from "./elektron-syntakt";

// Routing tables are shared by the audio worklet and the editor displays.
// FM Drum: [B modulates A, A modulates B, A and B modulate C in parallel,
// feedback operator (1 = A, 2 = B)]. Algorithms 5–7 also send B directly out.
export const DN_DRUM_ROUTES = [
  [true, false, false, 1], [false, true, false, 2], [false, false, true, 1], [true, false, true, 2],
  [false, false, false, 1], [false, false, false, 2], [false, false, true, 1],
] as const;
// FM Tone operators are C, A, B1, B2. Each row lists the evaluation order,
// the modulation inputs per operator, the feedback operator, the Y output and
// whether Y follows its operator envelope. C is always output X.
export const DN_TONE_ROUTES = [
  [[1,3,2,0], [[1,2],[],[3],[]], 1, 1, false],
  [[1,3,2,0], [[1,2],[],[3],[]], 3, 2, false],
  [[1,3,2,0], [[1,3],[],[1,3],[]], 1, 2, true],
  [[3,2,1,0], [[1],[2],[3],[]], 3, 1, false],
  [[3,2,1,0], [[1],[2,3],[],[]], 2, 3, true],
  [[1,3,2,0], [[3],[],[1],[]], 1, 2, false],
  [[1,3,2,0], [[1,3],[],[1,3],[]], 3, 2, false],
  [[1,3,2,0], [[1],[],[],[]], 1, 2, true],
] as const;
export const DN_TONE_RATIO_SERIES = [.25, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const;

const algorithms = (count: number) => Array.from({ length: count }, (_, i) => "Algorithm " + (i + 1));
const groups = ["Sine", "Triangle", "Sawtooth", "Square", "Folded sine", "Sine + 2nd", "Sine + 3rd", "Pulse"];
const waveOverride = ["Linked", ...groups];
const operatorOffset = (label: string) => ctl(label, [-8, 8, 0], "ratio");
const independentRatio = (label: string) => ctl(label, [0, 16, 0], "ratio");

export const DN_CONTROLS = {
  dnSwarmWave: choice("Swarm waveform", waves, 2), dnMainWave: choice("Main waveform", waves),
  dnSwarmLevel1: pct("Swarm voice 1 level", 1), dnSwarmLevel2: pct("Swarm voice 2 level", 1),
  dnSwarmLevel3: pct("Swarm voice 3 level", 1), dnSwarmLevel4: pct("Swarm voice 4 level", 1),
  dnSwarmLevel5: pct("Swarm voice 5 level", 1), dnSwarmLevel6: pct("Swarm voice 6 level", 1),
  dnStereo: pct("Stereo distribution"), dnVoiceWidth: signed("Voice width"),
  dnSwarmReset: choice("Phase reset", reset, 1),

  wtTune1: tune("Oscillator 1 tune"), wtWave1: pct("Oscillator 1 waveform", .15),
  wtPd1: signed("Oscillator 1 phase distortion"), wtLevel1: pct("Oscillator 1 level", .7),
  wtTune2: tune("Oscillator 2 tune", 7), wtWave2: pct("Oscillator 2 waveform", .54),
  wtPd2: signed("Oscillator 2 phase distortion"), wtLevel2: pct("Oscillator 2 level", .34),
  wtOffset1: ctl("Oscillator 1 linear offset", [-100, 100, 0], "hz"),
  wtTable1: choice("Oscillator 1 wavetable", ["Primary", "Harmonic"]),
  wtMod: choice("Oscillator modulation", ["Off", "Ring", "Fixed ring", "Hard sync"]),
  wtReset: choice("Oscillator reset", ["Free", "Reset", "Random"], 1),
  wtOffset2: ctl("Oscillator 2 linear offset", [-100, 100, 0], "hz"),
  wtTable2: choice("Oscillator 2 wavetable", ["Primary", "Harmonic"]),
  wtDrift: pct("Oscillator drift"),
  wtNoiseAttack: time("Noise attack", .002), wtNoiseHold: raw("Noise hold (127 = note)", 127),
  wtNoiseDecay: time("Noise decay", .3, 5, .003), wtNoiseLevel: pct("Machine noise level"),
  wtNoiseBase: hz("Noise base", 140), wtNoiseWidth: ctl("Noise width", [0, 12, 6], "number"),
  wtNoiseType: choice("Noise type", ["Grain", "Tuned", "Sample & hold"]),
  wtNoiseChar: pct("Noise character", .36),
  wtPitchDepth1: tune("Oscillator 1 pitch envelope depth"), wtPitchTime1: time("Oscillator 1 pitch envelope decay", .12, 3, .002),
  wtPitchDepth2: tune("Oscillator 2 pitch envelope depth"), wtPitchTime2: time("Oscillator 2 pitch envelope decay", .12, 3, .002),
  wtPdDepth1: signed("Oscillator 1 PD envelope depth"), wtPdTime1: time("Oscillator 1 PD envelope decay", .15, 3, .002),
  wtPdDepth2: signed("Oscillator 2 PD envelope depth"), wtPdTime2: time("Oscillator 2 PD envelope decay", .15, 3, .002),
  wtCrossFm: pct("Cross FM"), wtPhase1: phase("Oscillator 1 phase offset"), wtPhase2: phase("Oscillator 2 phase offset"),
  wtFold1: pct("Oscillator 1 wavefold"), wtFold2: pct("Oscillator 2 wavefold"), wtStereo: pct("Stereo spread"),

  ddTune: tune("Tune"), ddSweepTime: time("Sweep time", .023, .8, .001), ddSweepDepth: tune("Sweep depth", 22),
  ddAlgorithm: choice("Algorithm", algorithms(7)), ddWaveC: choice("Operator C waveform", groups),
  ddWaveAB: choice("Operator A/B waveforms", groups), ddFeedback: pct("Feedback", .15), ddFold: pct("Body fold"),
  ddRatioA: ratio("Operator A ratio", 1.5), ddDecayA: time("Operator A decay", .09, 3, .002),
  ddEndA: pct("Operator A end level"), ddModA: pct("Operator A modulation", .49),
  ddRatioB: ratio("Operator B ratio", 3.25), ddDecayB: time("Operator B decay", .076, 3, .002),
  ddEndB: pct("Operator B end level"), ddModB: pct("Operator B modulation", .38),
  ddBodyHold: time("Body hold", .003, 1.8), ddBodyDecay: raw("Body decay (127 = infinite)", 71),
  ddPhaseC: ctl("Operator C phase (91 = free)", [0, 91, 0], "number", true), ddBodyLevel: pct("Body level", .8),
  ddNoiseReset: choice("Noise reset", reset, 1), ddNoiseRing: choice("Noise ring modulation", ["Off", "On"]),
  ddNoiseHold: time("Noise hold", .004, 1.8), ddNoiseDecay: raw("Noise decay (127 = infinite)", 66),
  ddTransient: choice("Transient", ["Off", "Click", "Snap", "Tick", "Pop", "Metal", "Burst", "Impact"], 2),
  ddTransientLevel: pct("Transient level", .46), ddNoiseBase: hz("Noise base", 400),
  ddNoiseWidth: ctl("Noise width", [0, 12, 5], "number"), ddGrain: pct("Noise grain"), ddNoiseLevel: pct("Machine noise level", .21),
  ddAttackA: time("Operator A attack", 0), ddAttackB: time("Operator B attack", 0),
  ddWaveA: choice("Operator A waveform", waveOverride), ddWaveB: choice("Operator B waveform", waveOverride),
  ddPhaseA: phase("Operator A phase offset"), ddPhaseB: phase("Operator B phase offset"),
  ddTransientPitch: tune("Transient pitch"), ddTransientLength: time("Transient length", .019, .3, .001),
  ddNoiseStereo: pct("Noise stereo spread"), ddFoldMix: pct("Wavefold mix", 1), ddSaturation: pct("Layer saturation"),

  dtAlgorithm: choice("Algorithm", algorithms(8)), dtRatioC: ratio("Operator C ratio", 1),
  dtRatioA: ratio("Operator A ratio", 1), dtRatioB: raw("Operator B1 / B2 ratios", 32),
  dtHarm: ctl("Harmonics", [-26, 26, 0], "number"),
  dtDetune: raw("Detune", 12), dtFeedback: pct("Algorithm feedback", .14),
  dtMix: ctl("X / Y mix", [-64, 63, 24], "number"),
  dtAttackA: time("Operator A attack", 0), dtDecayA: time("Operator A decay", .46, 7, .003),
  dtEndA: pct("Operator A end level", .33), dtLevelA: raw("Operator A level", 56),
  dtAttackB: time("Operator B attack", 0), dtDecayB: time("Operator B decay", .39, 7, .003),
  dtEndB: pct("Operator B end level", .2), dtLevelB: raw("Operator B level", 51),
  dtDelayA: time("Operator A envelope delay", 0), dtTrigA: choice("Operator A envelope trigger", ["Gated", "Triggered"], 1),
  dtResetA: choice("Operator A envelope reset", ["Continue", "Reset"], 1),
  dtPhaseReset: choice("Operator phase reset", ["Free", "All", "C", "A + B", "A + B2"], 1),
  dtDelayB: time("Operator B envelope delay", 0), dtTrigB: choice("Operator B envelope trigger", ["Gated", "Triggered"], 1),
  dtResetB: choice("Operator B envelope reset", ["Continue", "Reset"], 1),
  dtOffsetC: operatorOffset("Operator C ratio offset"), dtOffsetA: operatorOffset("Operator A ratio offset"),
  dtOffsetB1: operatorOffset("Operator B1 ratio offset"), dtOffsetB2: operatorOffset("Operator B2 ratio offset"),
  dtTrackA: pct("Operator A key track"), dtTrackB1: pct("Operator B1 key track"), dtTrackB2: pct("Operator B2 key track"),
  dtRatioB1: independentRatio("B1 ratio (0 = macro)"), dtRatioB2: independentRatio("B2 ratio (0 = macro)"),
  dtAttackB1: signed("B1 attack offset"), dtDecayB1: signed("B1 decay offset"), dtEndB1: signed("B1 end level offset"),
  dtLevelB1: signed("B1 level offset"), dtAttackB2: signed("B2 attack offset"), dtDecayB2: signed("B2 decay offset"),
  dtEndB2: signed("B2 end level offset"), dtLevelB2: signed("B2 level offset"),
  dtProfileC: signed("Operator C harmonic profile"), dtProfileA: signed("Operator A harmonic profile"),
  dtProfileB1: signed("Operator B1 harmonic profile"), dtProfileB2: signed("Operator B2 harmonic profile"),
  dtFeedbackC: pct("Operator C feedback"), dtFeedbackA: pct("Operator A feedback"),
  dtFeedbackB1: pct("Operator B1 feedback"), dtFeedbackB2: pct("Operator B2 feedback"),
  dtPhaseC: phase("Operator C phase offset"), dtPhaseA: phase("Operator A phase offset"),
  dtPhaseB1: phase("Operator B1 phase offset"), dtPhaseB2: phase("Operator B2 phase offset"),
  dtVelocityC: signed("Velocity → C level"), dtVelocityA: signed("Velocity → A level"),
  dtVelocityB1: signed("Velocity → B1 level"), dtVelocityB2: signed("Velocity → B2 level"),
  dtCurveAA: signed("A attack curve"), dtCurveAD: signed("A decay curve"),
  dtCurveB1A: signed("B1 attack curve"), dtCurveB1D: signed("B1 decay curve"),
  dtCurveB2A: signed("B2 attack curve"), dtCurveB2D: signed("B2 decay curve"),
} satisfies Record<string, ElektronControl>;

type Key = keyof typeof DN_CONTROLS | keyof typeof SY_CONTROLS;
const machine = (name: string, pages: readonly (readonly Key[])[], advanced: readonly Key[], stereo = false) =>
  ({ name, pages, advanced, stereo });
export const DN_MACHINES = {
  dnSwarmer: machine("DN II Swarmer", [["syTune","dnSwarmWave","sySwarmDetune","sySwarmMix","sySubOct","dnMainWave","sySwarmAnim","sySwarmNoise"]],
    ["dnSwarmLevel1","dnSwarmLevel2","dnSwarmLevel3","dnSwarmLevel4","dnSwarmLevel5","dnSwarmLevel6","dnStereo","syPair1","syPair2","syPair3","dnSwarmReset","dnVoiceWidth","syDistribution"], true),
  dnWavetone: machine("DN II Wavetone", [
    ["wtTune1","wtWave1","wtPd1","wtLevel1","wtTune2","wtWave2","wtPd2","wtLevel2"],
    ["wtOffset1","wtTable1","wtMod","wtReset","wtOffset2","wtTable2","wtDrift"],
    ["wtNoiseAttack","wtNoiseHold","wtNoiseDecay","wtNoiseLevel","wtNoiseBase","wtNoiseWidth","wtNoiseType","wtNoiseChar"],
  ], ["wtPitchDepth1","wtPitchTime1","wtPitchDepth2","wtPitchTime2","wtPdDepth1","wtPdTime1","wtPdDepth2","wtPdTime2","wtCrossFm","wtPhase1","wtPhase2","wtFold1","wtFold2","wtStereo"], true),
  dnDrum: machine("DN II FM Drum", [
    ["ddTune","ddSweepTime","ddSweepDepth","ddAlgorithm","ddWaveC","ddWaveAB","ddFeedback","ddFold"],
    ["ddRatioA","ddDecayA","ddEndA","ddModA","ddRatioB","ddDecayB","ddEndB","ddModB"],
    ["ddBodyHold","ddBodyDecay","ddPhaseC","ddBodyLevel","ddNoiseReset","ddNoiseRing"],
    ["ddNoiseHold","ddNoiseDecay","ddTransient","ddTransientLevel","ddNoiseBase","ddNoiseWidth","ddGrain","ddNoiseLevel"],
  ], ["ddAttackA","ddAttackB","ddWaveA","ddWaveB","ddPhaseA","ddPhaseB","ddTransientPitch","ddTransientLength","ddNoiseStereo","ddFoldMix","ddSaturation"], true),
  dnTone: machine("DN II FM Tone", [
    ["dtAlgorithm","dtRatioC","dtRatioA","dtRatioB","dtHarm","dtDetune","dtFeedback","dtMix"],
    ["dtAttackA","dtDecayA","dtEndA","dtLevelA","dtAttackB","dtDecayB","dtEndB","dtLevelB"],
    ["dtDelayA","dtTrigA","dtResetA","dtPhaseReset","dtDelayB","dtTrigB","dtResetB"],
    ["dtOffsetC","dtOffsetA","dtOffsetB1","dtOffsetB2","dtTrackA","dtTrackB1","dtTrackB2"],
  ], ["dtRatioB1","dtRatioB2","dtAttackB1","dtDecayB1","dtEndB1","dtLevelB1","dtAttackB2","dtDecayB2","dtEndB2","dtLevelB2",
    "dtProfileC","dtProfileA","dtProfileB1","dtProfileB2","dtFeedbackC","dtFeedbackA","dtFeedbackB1","dtFeedbackB2",
    "dtPhaseC","dtPhaseA","dtPhaseB1","dtPhaseB2","dtVelocityC","dtVelocityA","dtVelocityB1","dtVelocityB2",
    "dtCurveAA","dtCurveAD","dtCurveB1A","dtCurveB1D","dtCurveB2A","dtCurveB2D"]),
} as const;
