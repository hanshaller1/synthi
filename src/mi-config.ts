import { choice, ctl, pct, phase, raw, signed } from "./elektron-controls";
import type { ElektronControl } from "./elektron-controls";

/* Plaits, Braids and Rings: controls and machines. They join the Elektron
   machine framework (elektron-config.ts), which gives every control a
   worklet parameter, a modulation target, parameter locks, MIDI learn,
   randomization and patch storage. Source controls are the module's own
   (Harmonics/Timbre/Morph, Timbre/Color, Structure/Brightness/Damping/
   Position) plus the output mix; the Character controls only reach
   coefficients the original DSP already computes and leave the original
   sound unchanged at their default values. */

export const PLAITS_NAMES = ["Wave Terrain", "Speech", "Modal Resonator", "Granular Formant", "Particle Noise", "Granular Cloud", "Wavetable"] as const;
export const BRAIDS_NAMES = ["BLOW", "FLUTE", "TOY", "QPSK", "WTBL", "WMAP", "WLIN", "WTx4"] as const;
export const RINGS_NAMES = ["Modal Resonator", "Inharmonic Strings", "Sympathetic Strings", "Karplusverb"] as const;
export const RINGS_POLYPHONY = [1, 2, 4] as const;
/** Western chords of Rings (STRUCTURE selects one): names of the chord
 * tables for polyphony 1 and 2, and of the two-string table for 4. */
export const RINGS_CHORD_NAMES = ["Octave", "m7", "m", "m9", "m11", "Fifth", "M add11", "M add9", "M", "M7", "sus4"] as const;
/** The wave banks HARMONICS of Plaits Wavetable runs through, then back. */
export const PLAITS_BANK_NAMES = ["Additive", "Formant", "Shruthi", "Mix"] as const;
/** The tables COLOR of Braids WTBL selects, as named in the module's source. */
export const BRAIDS_TABLE_NAMES = ["Male", "Female", "Choir", "Space voice", "Tampura", "Shamus", "Swept string", "Bowed", "Cello", "Vibes",
  "Slap", "Piano", "Organ", "Waves", "Digital", "Drone 1", "Drone 2", "Metallic", "Fantasy", "Bell"] as const;
/** The chords COLOR of Braids WTx4 runs through. */
export const BRAIDS_CHORD_NAMES = ["Unison", "Detune", "sus2", "m7", "m", "m add9", "m add11", "5th", "5th detuned", "M add11", "M add9", "M",
  "M7", "sus4", "Power", "Octaves"] as const;
export const RINGS_DYAD_NAMES = ["Octave down", "Unison", "2nd", "m3", "M3", "4th", "5th", "m7", "M7", "Octave", "±Octave"] as const;

const hint = (control: ElektronControl, text: string): ElektronControl => ({ ...control, hint: text });

export const MI_CONTROLS = {
  /* ------------------------------------------------------------- Plaits */
  plMachine: choice("Machine", PLAITS_NAMES),
  plHarmonics: hint(pct("Harmonics", .5), "Originalregler HARMONICS: Funktion je Machine siehe Hilfe."),
  plTimbre: hint(pct("Timbre", .5), "Originalregler TIMBRE."),
  plMorph: hint(pct("Morph", .5), "Originalregler MORPH."),
  plOutMix: hint(pct("Output mix", 0), "Überblendung zwischen OUT (0 %) und AUX (100 %) des Moduls."),
  ptwX: hint(signed("X offset"), "Verschiebt die Bahn zusätzlich zu MORPH waagerecht über das Terrain."),
  ptwY: hint(signed("Y offset"), "Verschiebt die Bahn senkrecht; 0 = Originalbahn."),
  ptwEllipse: hint(signed("Path ellipticity"), "Staucht die Kreisbahn zur Ellipse (negativ waagerecht, positiv senkrecht)."),
  ptwRotate: hint(ctl("Path rotation", [-.5, .5, 0], "phase"), "Dreht die Bahn um ihren Mittelpunkt."),
  ptwDepth: hint(ctl("Terrain depth", [0, 2, 1]), "Skaliert die Höhe des Terrains (100 % = Original); wirkt auf beide Ausgänge."),
  ptwPhase: hint(phase("Phase offset"), "Startphase der Bahn beim Note-On."),
  pspFine: hint(ctl("Formant shift fine", [-.1, .1, 0]), "Feinverschiebung von TIMBRE (Formant-Shift) um bis zu ±10 %."),
  pspRate: hint(signed("Speech rate"), "Sprechtempo der Wortbanken (MORPH-Attenuverter des Moduls), ±2 Oktaven Zeitdehnung."),
  pspIntonation: hint(signed("Intonation"), "Übernahme der gespeicherten Sprachmelodie (FM-Attenuverter des Moduls); negativ kehrt sie um."),
  pspBright: hint(signed("Voice brightness"), "Färbung der Puls-Anregung: Formant-Synthese (800 Hz ± 2 Oktaven) und SAM-Anregung am AUX-Ausgang."),
  pspBreath: hint(pct("Breathiness"), "Rauschen unter stimmhaften LPC-Frames."),
  pmdPosition: hint(pct("Excitation position", .015), "Anregungsposition der Moden (Original 1,5 %)."),
  pmdBright: hint(signed("Excitation brightness offset"), "Helligkeit nur des Anregungsfilters, unabhängig von TIMBRE."),
  pmdDust: hint(signed("Dust density offset"), "Dichte der Staubimpulse im Modus Continuous, unabhängig von TIMBRE."),
  pmdLevel: hint(pct("Excitation level", .8), "Anregungsstärke (Accent des Moduls, Original 80 %): Pegel, Helligkeit und Ausklang."),
  pmdHf: hint(signed("High-frequency damping"), "Zusätzliche Dämpfung hoher Moden (Q-Verlust je Mode)."),
  pmdMode: hint(choice("Excitation mode", ["Strike", "Continuous"]), "Strike: Anschlag beim Note-On. Continuous: fortlaufende Staubimpulse (Trigger-Eingang offen)."),
  pgfF1: hint(ctl("Formant 1 frequency offset", [-24, 24, 0], "st"), "Verschiebt Formant 1 (OUT) und den Formanten des AUX-Algorithmus."),
  pgfF2: hint(ctl("Formant 2 frequency offset", [-24, 24, 0], "st"), "Verschiebt Formant 2 (OUT)."),
  pgfL1: hint(pct("Formant 1 level", 1), "Pegel von Formant 1 im OUT-Algorithmus."),
  pgfL2: hint(pct("Formant 2 level", 1), "Pegel von Formant 2 im OUT-Algorithmus."),
  pgfKey: hint(pct("Formant key tracking"), "Formanten folgen der Tonhöhe (Bezug C4); 0 = feste Formanten wie im Original."),
  pgfPhase: hint(ctl("Formant phase offset", [0, 1, 0], "phase"), "Phase, mit der die Formant-Oszillatoren bei jeder Periode neu starten."),
  pptAmp: hint(pct("Particle amplitude randomization", 1), "Zufällige Partikellautstärke (100 % = Original, 0 % = gleich laut)."),
  pptReso: hint(signed("Resonance offset"), "Verschiebt die Resonanz der Partikel-Bandpässe um ±24 Halbtöne Güte."),
  pptDiff: hint(signed("Diffusion amount"), "Zusätzliche Diffusion des Allpassnetzes."),
  pptDamp: hint(signed("Resonator damping"), "Dämpfung und Ausklang des Diffusionsnetzes (aktiv bei MORPH unter 50 % oder Diffusion über 0)."),
  pptStereo: hint(pct("Stereo scatter"), "Verteilt jedes Partikel zufällig im Stereobild."),
  pswDuration: hint(signed("Grain duration offset"), "Grain-Dauer ±2 Oktaven gegenüber TIMBRE."),
  pswOverlap: hint(signed("Grain overlap offset"), "Überlappung ±3 Oktaven gegenüber MORPH; volle Überlappung ergibt den Swarm-Klang."),
  pswJitter: hint(ctl("Density jitter", [0, 2, 1]), "Zufällige Streuung der Grain-Raten (100 % = Original)."),
  pswDist: hint(signed("Pitch distribution"), "Verteilt die acht Grain-Stimmen näher an (positiv) oder weiter von (negativ) der Mitte."),
  pswPhase: hint(ctl("Phase randomization", [0, 1, 0], undefined, true), "Zufällige Startphasen der acht Oszillatoren beim Note-On."),
  pswStereo: hint(pct("Stereo spread"), "Verteilt die acht Grain-Stimmen im Stereobild."),
  pswTrigger: hint(choice("Note-on", ["Burst", "Free running"]), "Burst: Note-On startet einen Grain-Schauer (Trigger gepatcht). Free running: fortlaufende Grains."),

  pwtStep: hint(pct("Stepping"), "Schaltet die Wellen in TIMBRE und MORPH stufig statt überblendet um (0 % = Original); in der oberen Hälfte von HARMONICS ohnehin stufig."),
  pwtSlew: hint(pct("Position slew"), "Gleitzeit für TIMBRE, MORPH und HARMONICS, 2 ms bis 1 s (0 % = Original)."),
  pwtBright: hint(signed("Brightness"), "Grenzfrequenz des Ausgangsfilters, ±3 Oktaven (0 = Original)."),
  pwtBits: hint(ctl("AUX resolution", [1, 8, 5], "bits"), "Bittiefe des AUX-Ausgangs (5 Bit = Original)."),
  pwtPhase: hint(phase("Start phase"), "Startphase der Welle beim Note-On."),

  /* ------------------------------------------------------------- Braids */
  brMachine: choice("Machine", BRAIDS_NAMES),
  brTimbre: hint(pct("Timbre", .5), "Originalregler TIMBRE."),
  brColor: hint(pct("Color", .5), "Originalregler COLOR."),
  brBreath: hint(ctl("Breath noise", [0, 2, 1]), "Stärke des Atemgeräuschs (100 % = Original)."),
  brDamping: hint(pct("Tube damping"), "Zusätzliche Tiefpassdämpfung im Rohr."),
  brReflection: hint(ctl("Reflection amount", [0, 1.05, 1]), "Stärke der Reflexion am Rohrende (100 % = Original)."),
  brVelocity: hint(pct("Velocity → pressure"), "Anschlagsdynamik steuert den Blasdruck; 0 = konstanter Druck wie im Original."),
  bblStiff: hint(signed("Reed stiffness"), "Steifigkeit des Rohrblatts (Steigung der Rohrblatt-Kennlinie, ±1 Oktave)."),
  bblOpen: hint(signed("Reed opening"), "Ruheöffnung des Rohrblatts."),
  bflJet: hint(signed("Jet delay"), "Länge des Luftstrahls relativ zum Rohr (±½ Oktave)."),
  bflOffset: hint(signed("Jet offset"), "Arbeitspunkt der Luftstrahl-Kennlinie."),
  btyBits: hint(ctl("Bit depth", [1, 8, 8], "bits"), "Bits der Phase, aus denen TOY seine Samples bildet."),
  btyJitter: hint(pct("Clock jitter"), "Zufällige Schwankung des Sample-Takts."),
  btyMask: hint(raw("Bit mask", 0, 255), "Löscht die gesetzten Bits jedes gehaltenen Samples (0 = aus)."),
  btyFlip: hint(pct("Bit flip probability"), "Wahrscheinlichkeit, mit der jedes Bit eines neuen Samples kippt."),
  btySmooth: hint(pct("Output smoothing", .5), "50 % = Original-FIR; darunter roher, darüber zusätzlich geglättet."),
  bqpPhase: hint(ctl("Carrier phase offset", [-.5, .5, 0], "phase"), "Phasenversatz des Quadraturträgers gegenüber dem In-Phase-Träger."),
  bqpJitter: hint(pct("Bit-rate jitter"), "Zufällige Schwankung der Symbolrate."),
  bqpDepth: hint(ctl("Phase modulation depth", [0, 2, 1]), "Winkel der vier Symbole (100 % = QPSK, 0 % = reiner Träger)."),
  bqpRandom: hint(pct("Data randomization"), "Ersetzt Datenbytes zufällig."),
  bqpSync: hint(choice("Sync frame", ["Off", "On"], 1), "Synchronisationssequenz (0x00, 0x99, 0xCC) vor jedem Datenblock."),
  bqpKeytrack: hint(pct("Bit-rate key tracking"), "0 = Bitrate unabhängig von der Note (Bezug C4), 100 % = Bitrate folgt der Note wie im Modul."),

  bwtStep: hint(pct("Stepping"), "Schaltet benachbarte Wellen stufig statt überblendet um (0 % = Original)."),
  bwtBits: hint(ctl("Table resolution", [2, 8, 8], "bits"), "Adressbits der Wellentabelle: 8 = Original mit Interpolation, darunter 128 bis 4 Stufen je Periode."),
  bwtSlew: hint(pct("Position slew"), "Gleitzeit der Wellenposition, 2 ms bis 1 s (0 % = Original)."),
  bwtPhase: hint(phase("Start phase"), "Startphase der Welle beim Note-On."),
  bwxDetune: hint(ctl("Voice detune", [0, 50, 0], "cents"), "Verstimmt die drei Akkordstimmen gegen den Grundton (0 = Original)."),
  bwxLevel: hint(pct("Chord level", 1), "Pegel der drei Akkordstimmen; 0 % lässt nur den Grundton."),
  bwxPhase: hint(ctl("Phase randomization", [0, 1, 1], undefined, true), "Zufällige Startphasen der vier Stimmen beim Note-On (100 % = Original, 0 % = gleiche Phase)."),
  bwxStereo: hint(pct("Stereo spread"), "Verteilt die vier Stimmen im Stereobild. Von 0 % aus ab der nächsten Note."),

  /* -------------------------------------------------------------- Rings */
  rgMachine: choice("Machine", RINGS_NAMES),
  rgStructure: hint(pct("Structure", .25), "Originalregler STRUCTURE."),
  rgBrightness: hint(pct("Brightness", .55), "Originalregler BRIGHTNESS."),
  rgDamping: hint(pct("Damping", .6), "Originalregler DAMPING."),
  rgPosition: hint(pct("Position", .3), "Originalregler POSITION."),
  rgOutMix: hint(pct("Output mix (odd ↔ even)", .5), "0 % = ODD, 100 % = EVEN, 50 % = beide Ausgänge."),
  rgPoly: hint(choice("Polyphony", ["1", "2", "4"]), "Stimmen je Track wie am Modul: 1 = 60 Moden / 8 Saiten, 2 = 28 / 4, 4 = 12 / 2 je Stimme. Mehrere Stimmen wechseln zwischen ODD und EVEN."),
  rgStereo: hint(pct("Stereo spread", 1), "100 % = ODD links, EVEN rechts (wie zwei Kabel), 0 % = beide mittig."),
  rgLevel: hint(ctl("Excitation level", [0, 2, 1]), "Stärke des internen Exciters (100 % = Original); treibt den Limiter."),
  rmdHf: hint(signed("High-frequency damping"), "Zusätzliche Dämpfung hoher Moden (Q-Verlust je Mode)."),
  rmdDetune: hint(pct("Mode detune"), "Verstimmt die Moden um bis zu ±50 Cent nach einem festen Muster."),
  rmdBright: hint(signed("Excitation brightness offset"), "Helligkeit nur des Anregungsfilters."),
  rmdMode: hint(choice("Excitation mode", ["Strike", "Continuous"]), "Strike: Anschlag beim Note-On. Continuous: Staubimpulse, solange die Note gehalten wird."),
  rstStiff: hint(signed("String stiffness"), "Anteil der Dispersions-Allpasskette an der Saitenlänge."),
  rstDisp: hint(signed("Dispersion"), "Koeffizient der Allpass-Dispersion; öffnet bei Bedarf einen Allpass-Abschnitt."),
  rstBridge: hint(signed("Bridge nonlinearity"), "Nichtlinearer, gekrümmter Steg (Sitar-Charakter)."),
  rstMod: hint(signed("Delay modulation depth"), "Rauschmodulation der Saitenlänge."),
  rsyMode: hint(choice("Mode", ["Original", "Western chords"]), "Western chords: STRUCTURE wählt einen von elf Akkorden (Rings-Modus)."),
  rsyDetune: hint(ctl("String detune", [0, 4, 1]), "Skaliert die Verstimmung der Saitenpaare (100 % = Original)."),
  rsyResonance: hint(ctl("Resonance level", [0, 2, 1]), "Kopplung der angeschlagenen Saite in die mitschwingenden Saiten."),
  rsyHf: hint(signed("High-frequency damping"), "Zusätzliche Höhendämpfung aller Saiten."),
  rkvAmount: hint(signed("Reverb amount"), "Versatz des Hallanteils (gekoppelt an DAMPING)."),
  rkvDecay: hint(signed("Reverb decay offset"), "Versatz der Nachhallzeit."),
  rkvDamp: hint(signed("Reverb damping offset"), "Versatz der Hall-Höhendämpfung (gekoppelt an BRIGHTNESS)."),
  rkvMod: hint(ctl("Reverb modulation depth", [0, 2, 1]), "Tiefe der LFO-Modulation im Hallnetz (100 % = Original)."),
} satisfies Record<string, ElektronControl>;
export type MiParam = keyof typeof MI_CONTROLS;

type Machine = { name: string; pages: readonly (readonly MiParam[])[]; advanced: readonly MiParam[]; stereo: boolean };
const plaits = (index: number, advanced: readonly MiParam[], stereo = false): Machine =>
  ({ name: "Plaits " + PLAITS_NAMES[index], pages: [["plHarmonics", "plTimbre", "plMorph", "plOutMix"]], advanced, stereo });
const braids = (index: number, advanced: readonly MiParam[], stereo = false): Machine =>
  ({ name: "Braids " + BRAIDS_NAMES[index], pages: [["brTimbre", "brColor"]], advanced, stereo });
const rings = (index: number, advanced: readonly MiParam[]): Machine =>
  ({ name: "Rings " + RINGS_NAMES[index], pages: [["rgStructure", "rgBrightness", "rgDamping", "rgPosition", "rgOutMix", "rgPoly"]], advanced, stereo: true });

export const PLAITS_MACHINES: readonly Machine[] = [
  plaits(0, ["ptwX", "ptwY", "ptwEllipse", "ptwRotate", "ptwDepth", "ptwPhase"]),
  plaits(1, ["pspFine", "pspRate", "pspIntonation", "pspBright", "pspBreath"]),
  plaits(2, ["pmdPosition", "pmdBright", "pmdDust", "pmdLevel", "pmdHf", "pmdMode"]),
  plaits(3, ["pgfF1", "pgfF2", "pgfL1", "pgfL2", "pgfKey", "pgfPhase"]),
  plaits(4, ["pptAmp", "pptReso", "pptDiff", "pptDamp", "pptStereo"], true),
  plaits(5, ["pswDuration", "pswOverlap", "pswJitter", "pswDist", "pswPhase", "pswStereo", "pswTrigger"], true),
  plaits(6, ["pwtStep", "pwtSlew", "pwtBright", "pwtBits", "pwtPhase"]),
];
export const BRAIDS_MACHINES: readonly Machine[] = [
  braids(0, ["bblStiff", "bblOpen", "brBreath", "brDamping", "brReflection", "brVelocity"]),
  braids(1, ["bflJet", "bflOffset", "brBreath", "brDamping", "brReflection", "brVelocity"]),
  braids(2, ["btyBits", "btyJitter", "btyMask", "btyFlip", "btySmooth"]),
  braids(3, ["bqpPhase", "bqpJitter", "bqpDepth", "bqpRandom", "bqpSync", "bqpKeytrack"]),
  braids(4, ["bwtStep", "bwtBits", "bwtSlew", "bwtPhase"]),
  braids(5, ["bwtStep", "bwtBits", "bwtSlew", "bwtPhase"]),
  braids(6, ["bwtBits", "bwtSlew", "bwtPhase"]),
  braids(7, ["bwxDetune", "bwxLevel", "bwxPhase", "bwxStereo", "bwtStep", "bwtBits", "bwtSlew"], true),
];
export const RINGS_MACHINES: readonly Machine[] = [
  rings(0, ["rmdHf", "rmdDetune", "rmdBright", "rgLevel", "rmdMode", "rgStereo"]),
  rings(1, ["rstStiff", "rstDisp", "rstBridge", "rstMod", "rgLevel", "rgStereo"]),
  rings(2, ["rsyMode", "rsyDetune", "rsyResonance", "rsyHf", "rgLevel", "rgStereo"]),
  rings(3, ["rkvAmount", "rkvDecay", "rkvDamp", "rkvMod", "rgLevel", "rgStereo"]),
];
export type MiEngine = "plaits" | "braids" | "rings";
export const MI_FAMILIES = {
  plaits: { label: "Plaits", select: "plMachine", machines: PLAITS_MACHINES },
  braids: { label: "Braids", select: "brMachine", machines: BRAIDS_MACHINES },
  rings: { label: "Rings", select: "rgMachine", machines: RINGS_MACHINES },
} as const satisfies Record<MiEngine, { label: string; select: MiParam; machines: readonly Machine[] }>;
export const isMiEngine = (engine: string): engine is MiEngine => engine === "plaits" || engine === "braids" || engine === "rings";

/** The word bank (0–4) a Plaits Speech HARMONICS value plays, -1 below the
 * word banks (formant, SAM and LPC vowels). Ignores the module's hysteresis. */
export function speechWordBank(harmonics: number) {
  const group = harmonics * 6;
  if (group <= 2) return -1;
  return Math.min(5, Math.max(0, Math.trunc((group - 2) * 0.275 * 6 - 0.5 + 0.5))) - 1;
}
/** Speech controls that apply to the algorithm a HARMONICS value selects:
 * brightness colours the formant synth's pulse and SAM's excitation (heard
 * on AUX), breathiness the LPC frames, rate and intonation the words. */
export const speechSupports = (harmonics: number, outMix: number) => ({
  brightness: harmonics * 6 <= 1 || harmonics * 6 < 2 && outMix > 0,
  breath: harmonics * 6 > 1,
  words: speechWordBank(harmonics) >= 0,
});

/** Layers (notes × unison) one voice costs against the shared machine
 * budget, and the unison limit of the heavy resonator models. */
export function miVoiceCost(engine: MiEngine, machine: number, polyphony = 0) {
  if (engine === "rings") return machine === 0 ? [4, 2, 1][polyphony] ?? 4 : machine === 2 ? [3, 2, 1][polyphony] ?? 3 : 2;
  if (engine === "plaits") return machine === 2 ? 2 : machine === 5 || machine === 4 ? 2 : 1;
  return 1;
}
export function miMaxUnison(engine: MiEngine, machine: number) {
  if (engine === "rings") return 4;
  if (engine === "plaits" && (machine === 2 || machine === 4 || machine === 5)) return 4;
  return 8;
}
