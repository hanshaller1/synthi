import { CLASSIC_SAMPLER_SAMPLES } from "./catalog";
import { analogWaves, choice, ctl, hz, pct, phase, ratio, raw, reset, signed, time, tune, waves } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";

export const TONAL_NAMES = ["SY TONE", "SY DUAL VCO", "SY RAW", "SY BITS", "SY CHIP", "SY SWARM", "SY CHORD", "SY TOY"] as const;
export const UTILITY_NAMES = ["SP TWINSHOT", "UT NOISE GEN", "UT IMPULSE"] as const;
/** Slot values are positions in this list of classic sounds and the import. */
export const twinSamples = [...CLASSIC_SAMPLER_SAMPLES.map((sample) => ({ id: sample.id, name: sample.name, root: sample.root })),
  { id: null, name: "Imported sample", root: 60 }];
const twinChoices = twinSamples.map(({ name }) => name);
const twinLoopChoices = ["One shot", "One shot reverse", "Loop", "Loop reverse", "Ping-pong", "Ping-pong reverse"];
export const decodeTwinChoice = (value: number) => {
  const index = Math.round(value);
  return { mode: Math.floor(index / 2), reverse: index % 2 === 1 };
};
export const encodeTwinChoice = (mode: number, reverse: boolean) => mode * 2 + Number(reverse);
export const isTwinLoop = (id: string): id is "twLoop1" | "twLoop2" => id === "twLoop1" || id === "twLoop2";
export const chordModes = [
  ["Unison × 2", [0, 0]], ["Unison × 3", [0, 0, 0]], ["Unison × 4", [0, 0, 0, 0]],
  ["Minor", [0, 3, 7]], ["Major", [0, 4, 7]], ["Sus2", [0, 2, 7]], ["Sus4", [0, 5, 7]],
  ["m7", [0, 3, 7, 10]], ["M7", [0, 4, 7, 10]], ["mMaj7", [0, 3, 7, 11]], ["Maj7", [0, 4, 7, 11]],
  ["7sus4", [0, 5, 7, 10]], ["dim7", [0, 3, 6, 9]], ["madd9", [0, 3, 7, 14]], ["Madd9", [0, 4, 7, 14]],
  ["m6", [0, 3, 7, 9]], ["M6", [0, 4, 7, 9]], ["mb5", [0, 3, 6]], ["Mb5", [0, 4, 6]],
  ["m7b5", [0, 3, 6, 10]], ["M7b5", [0, 4, 6, 10]], ["M#5", [0, 4, 8]], ["m7#5", [0, 3, 8, 10]],
  ["M7#5", [0, 4, 8, 10]], ["mb6", [0, 3, 7, 8]], ["m9no5", [0, 3, 10, 14]], ["M9no5", [0, 4, 10, 14]],
  ["Madd9b5", [0, 4, 6, 14]], ["Maj7b5", [0, 4, 6, 11]], ["M7b9no5", [0, 4, 10, 13]],
  ["sus4#5b9", [0, 5, 8, 13]], ["sus4add#5", [0, 5, 7, 8]], ["Maddb5", [0, 4, 6, 7]],
  ["M6add4no5", [0, 4, 5, 9]], ["Maj7/6no5", [0, 4, 9, 11]], ["Maj9no5", [0, 4, 11, 14]],
  ["Fourth", [0, 5]], ["Fifth", [0, 7]],
] as const;
export const dualModes = [0, 3].flatMap((a) => [0, 1, 2, 3, 4].flatMap((b) =>
  ["Mix", "Ring", "FM", "FM + Ring"].flatMap((mode, interaction) => [false, true].map((retrigger) =>
    ({ a, b, interaction, retrigger, label: analogWaves[a] + " / " + analogWaves[b] + " · " + mode + (retrigger ? " · Reset" : "") })))));
const rawA = [...analogWaves, ...analogWaves.map((name) => name + " · Reset")];
export const chipModes = [...analogWaves, "SID noise", "Anim 1", "Anim 2", "Anim 3", "Anim 4", "Anim 5",
  "PWM+", "PWM−", ...["Sine", "Triangle", "Saw", "Square"].flatMap((wave) =>
    ["." + wave, "+" + wave, wave + "+", wave + "*"]), "TBL1", "TBL2", "TBL3",
  ...Array.from({ length: 99 }, (_, i) => "Pulse " + (i + 1) + "%")];
export const chipDivisions = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
export const chipRates = [1, 2, 4, 6, 8, 10, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512];
const chipSpeed = [...chipDivisions.map((value) => value + " × beat"),
  ...chipRates.map((value) => value + " Hz"), ...[4, 8, 16, 32, 64, 128].map((value) => value + " Hz · Single shot")];

export const SY_CONTROLS = {
  tonalMachine: choice("Machine", TONAL_NAMES),
  utilityMachine: choice("Machine", UTILITY_NAMES),
  syEnvelopeMode: choice("Envelope mode", ["Gate", "One shot"]),
  syTune: tune("Tune"), syRatio: ratio("Ratio", 2), syPunch: pct("Punch", .25),
  syDecay: time("Decay", .7, 7, .012), syFeedback: pct("Feedback", .15),
  syMod: pct("Modulation", .43), syModEnv: pct("Modulation envelope", .5), syDrive: pct("Overdrive"),
  syCarrier: choice("Carrier waveform", waves), syModWave: choice("Modulator waveform", waves),
  syModAttack: time("Mod envelope attack", 0), syModDecay: signed("Mod envelope decay"),
  syModDepth: signed("Mod envelope depth"), syFineRatio: ctl("Ratio fine tune", [-.24, .24, 0], "ratio"),
  syDetune: tune("Oscillator 2 detune", 7), syDecay1: time("Oscillator 1 decay", .85, 7, .012),
  syDecay2: time("Oscillator 2 decay", .72, 7, .012),
  syDualMode: choice("Oscillator configuration", dualModes.map((mode) => mode.label), 1),
  syBend: tune("Bend"), syDualBalance: signed("Oscillator balance"),
  syBendTime: time("Bend time", .038, .5, .001), syPhase: phase("Oscillator phase offset"),
  sySkew: signed("Waveform skew"), syFmDepth: signed("FM depth offset"), syRing: signed("Ring modulation depth"),
  syOsc2Level: pct("Oscillator 2 level", .55), syRawWave1: choice("Oscillator 1 waveform", rawA, 10),
  syRawWave2: choice("Oscillator 2 waveform", [...analogWaves, "Ring modulator"], 2),
  syNoiseLevel: pct("Machine noise level"), syNoiseColor: signed("Machine noise color"),
  sySync: pct("Hard sync"), syBitsBalance: raw("Oscillator / noise balance", 94),
  syBitsWave: raw("Wave / pulse width", 64),
  sySampleReduce: pct("Sample rate reduction", .22), syBitDepth: ctl("Bit resolution", [2, 16, 16], "bits"),
  syBitsWave1: choice("Oscillator 1 waveform", ["Linked", ...waves]),
  syBitsWave2: choice("Oscillator 2 waveform", ["Linked", ...waves]),
  syPulse1: signed("Oscillator 1 pulse width"), syPulse2: signed("Oscillator 2 pulse width"),
  syBitsReset: choice("Phase reset", reset, 1),
  syCrusherPosition: choice("Bitcrusher position", ["After mix", "Per oscillator"]),
  syChipWave: choice("Waveform", chipModes, 5), syChipSpeed: choice("Speed", chipSpeed, 18),
  syOf2: tune("Step 2 offset", 4), syOf3: tune("Step 3 offset", 7), syOf4: tune("Step 4 offset", 12),
  syArpOrder: choice("Arpeggiator step order", ["Forward", "Reverse", "Ping-pong", "Random"]),
  syArpGate: pct("Gate length", 1), syChipPulse: signed("Pulse width"), syChipReset: choice("Phase reset", reset, 1),
  syAccent: pct("Step accent"), syTempoSync: choice("Tempo sync", ["Speed setting", "Tempo sync"]),
  sySwarmDetune: ctl("Swarm detune", [0, 100, 19], "cents"), sySwarmMix: pct("Swarm mix", .61),
  sySwarmNoise: pct("Swarm noise modulation", .07), sySwarmAnim: pct("Swarm animation", .24),
  sySubOct: choice("Main octave", ["0", "−1", "−2"]), sySwarmWave: choice("Waveform", waves, 2),
  syDistribution: signed("Detune distribution"), syPair1: ctl("Pair 1 animation rate", [.03, 12, .21], "hz"),
  syPair2: ctl("Pair 2 animation rate", [.03, 12, .43], "hz"), syPair3: ctl("Pair 3 animation rate", [.03, 12, .79], "hz"),
  syPhaseSpread: phase("Phase spread"), sySwarmStereo: pct("Stereo spread"),
  syChordWave: pct("Wavetable position", .37), syChordType: choice("Chord / unison type", chordModes.map(([name]) => name), 3),
  syChordBalance: signed("Chord / oscillator balance"), syChordFilter: signed("Filter envelope depth", .3),
  syInversion: choice("Chord inversion", ["Root", "1st", "2nd", "3rd"]),
  syChordLevel1: pct("Voice 1 level", 1), syChordLevel2: pct("Voice 2 level", 1),
  syChordLevel3: pct("Voice 3 level", 1), syChordLevel4: pct("Voice 4 level", 1),
  syStrum: time("Strum time", 0, .35), syChordSpread: pct("Voice spread"), syChordPhase: phase("Waveform phase"),
  syForm: pct("Form / material", .35), syImpact: pct("Impact", .55), syBrightness: pct("Brightness", .5),
  syPartial: pct("Partial decay / end level", .39), syHardness: signed("Impact hardness"),
  syImpactTime: time("Impact duration", .044, .7, .002), syDamping: signed("Material damping"),
  syPartialDetune: tune("Partial detune"), syResonance: pct("Resonance"),
  twTune1: tune("Slot 1 tune"), twSample1: choice("Slot 1 sample", twinChoices, 0),
  // The maximum decay is infinite: a looping slot then holds as long as the note.
  twFilter1: signed("Slot 1 filter"), twDecay1: time("Slot 1 decay (max = infinite)", 1.15, 8, .01),
  twTune2: tune("Slot 2 tune"), twSample2: choice("Slot 2 sample", twinChoices, 12),
  twMix: pct("Slot mix", .45),
  twStart1: pct("Slot 1 start"), twEnd1: pct("Slot 1 end", 1),
  twStart2: pct("Slot 2 start"), twEnd2: pct("Slot 2 end", 1),
  twFilter2: signed("Slot 2 filter"), twDecay2: time("Slot 2 decay (max = infinite)", 1.15, 8, .01),
  twOffset: ctl("Slot timing offset", [-.5, .5, 0], "time"),
  twLoop1: choice("Slot 1 loop mode", twinLoopChoices),
  twLoop2: choice("Slot 2 loop mode", twinLoopChoices),
  twCross1: time("Slot 1 loop crossfade", 0, .25), twCross2: time("Slot 2 loop crossfade", 0, .25),
  twPan1: signed("Slot 1 pan"), twPan2: signed("Slot 2 pan"),
  utSweep: tune("Filter sweep depth"), utSweepTime: time("Filter sweep time", .17, 4, .001),
  utAttack: time("Attack", .003), utNoiseDecay: raw("Decay (127 = infinite)", 70),
  utHP: hz("High-pass cutoff", 100), utLP: hz("Low-pass cutoff", 8400),
  utRes: pct("Low-pass resonance", .16), utLevel: pct("Machine level", .8),
  utNoiseType: choice("Noise type", ["White", "Pink", "Brown", "Blue", "Violet"]),
  utDensity: pct("Noise density", 1), utRandomRate: ctl("Random modulation rate", [0, 40, 0], "hz"),
  utCorrelation: signed("Stereo correlation", 1), utCurve: signed("Sweep curve"),
  utImpulseDecay: time("Decay", .013, 1, .001), utPolarity: choice("Polarity", ["Positive", "Negative"]),
  utWidth: time("Impulse width", .001, .2, .0001),
  utShape: choice("Impulse shape", ["Pulse", "Triangle", "Hann", "Biphasic"]),
  utSecondDelay: time("Secondary impulse delay", .026, 1), utSecondLevel: pct("Secondary impulse level"),
} satisfies Record<string, ElektronControl>;

type Key = keyof typeof SY_CONTROLS;
const machine = (name: string, original: readonly Key[], advanced: readonly Key[], stereo = false) =>
  ({ name, pages: [original], advanced, stereo });
export const TONAL_MACHINES = [
  machine(TONAL_NAMES[0], ["syTune","syRatio","syPunch","syDecay","syFeedback","syMod","syModEnv","syDrive"],
    ["syCarrier","syModWave","syModAttack","syModDecay","syModDepth","syFineRatio"]),
  machine(TONAL_NAMES[1], ["syTune","syDetune","syDecay1","syDecay2","syDualMode","syBend","syDualBalance","syDrive"],
    ["syBendTime","syPhase","sySkew","syFmDepth","syRing"]),
  machine(TONAL_NAMES[2], ["syTune","syDetune","syOsc2Level","syDecay2","syRawWave1","syRawWave2","syNoiseLevel","syDrive"],
    ["syDecay1","syNoiseColor","syRing","syPhase","sySync"]),
  machine(TONAL_NAMES[3], ["syTune","syDetune","syBitsBalance","syDecay","syBitsWave","sySampleReduce","syBitDepth","syDrive"],
    ["syBitsWave1","syBitsWave2","syPulse1","syPulse2","syBitsReset","syNoiseColor","syCrusherPosition"]),
  machine(TONAL_NAMES[4], ["syTune","syChipWave","syChipSpeed","syDecay","syOf2","syOf3","syOf4","syDrive"],
    ["syArpOrder","syArpGate","syChipPulse","syChipReset","syAccent","syTempoSync"]),
  machine(TONAL_NAMES[5], ["syTune","sySwarmDetune","sySwarmMix","syDecay","sySwarmNoise","sySwarmAnim","sySubOct","syDrive"],
    ["sySwarmWave","syDistribution","syPair1","syPair2","syPair3","syPhaseSpread","sySwarmStereo"], true),
  machine(TONAL_NAMES[6], ["syTune","syChordWave","syPunch","syDecay","syChordType","syChordBalance","syChordFilter","syDrive"],
    ["syInversion","syChordLevel1","syChordLevel2","syChordLevel3","syChordLevel4","syStrum","syChordSpread","syChordPhase"], true),
  machine(TONAL_NAMES[7], ["syTune","syForm","syPunch","syDecay","syImpact","syBrightness","syPartial","syDrive"],
    ["syHardness","syImpactTime","syDamping","syPartialDetune","syResonance"]),
].map((definition) => ({ ...definition, advanced: ["syEnvelopeMode", ...definition.advanced] as readonly Key[] }));
export const UTILITY_MACHINES = [
  machine(UTILITY_NAMES[0], ["twTune1","twSample1","twFilter1","twDecay1","twTune2","twSample2","twMix","syDrive"],
    ["twStart1","twEnd1","twStart2","twEnd2","twFilter2","twDecay2","twOffset","twLoop1","twLoop2","twCross1","twCross2","twPan1","twPan2"], true),
  machine(UTILITY_NAMES[1], ["utSweep","utSweepTime","utAttack","utNoiseDecay","utHP","utLP","utRes","utLevel"],
    ["utNoiseType","utDensity","utRandomRate","utCorrelation","utCurve"], true),
  machine(UTILITY_NAMES[2], ["utAttack","utImpulseDecay","utPolarity","utLevel"],
    ["utWidth","utShape","utSecondDelay","utSecondLevel"]),
];
