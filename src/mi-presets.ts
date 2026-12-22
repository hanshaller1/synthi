import { BRAIDS_MACHINES, PLAITS_MACHINES, RINGS_MACHINES } from "./mi-config";
import type { Patch } from "./model";

/* Init presets of every Plaits, Braids and Rings machine (all character
   controls neutral, i.e. the original algorithm) and a few designs that
   show the character controls. Resonators and spoken words keep sustain 1
   and a long release so their own decay is heard; oscillators get a short
   release. The amplifier, filter and effects stay neutral. */

const neutral: Partial<Patch> = {
  sub: 0, noise: 0, unison: 1, cutoff: 18000, resonance: .707, drive: 0, filterAmount: 0,
  attack: .002, decay: .4, sustain: 1, chorus: 0, delay: 0, reverb: .08, level: .64, mods: [],
};

export function makeMiSoundBank(make: (recipe: Partial<Patch>) => Patch): Patch[] {
  const plaits = (index: number, recipe: Partial<Patch> = {}) => make({ ...neutral, name: PLAITS_MACHINES[index].name, engine: "plaits",
    plMachine: index, release: index === 1 || index === 2 ? 2.5 : .35, ...recipe });
  const braids = (index: number, recipe: Partial<Patch> = {}) => make({ ...neutral, name: BRAIDS_MACHINES[index].name, engine: "braids",
    brMachine: index, release: .3, ...recipe });
  const rings = (index: number, recipe: Partial<Patch> = {}) => make({ ...neutral, name: RINGS_MACHINES[index].name, engine: "rings",
    rgMachine: index, release: 3, ...recipe });
  return [
    ...PLAITS_MACHINES.map((_, i) => plaits(i)),
    ...BRAIDS_MACHINES.map((_, i) => braids(i)),
    ...RINGS_MACHINES.map((_, i) => rings(i)),
    // Designs.
    plaits(0, { name: "Terrain · tilted orbit", plHarmonics: .62, plTimbre: .7, plMorph: .35, ptwEllipse: .45, ptwRotate: .12, ptwDepth: 1.3, attack: .01, release: .6, cutoff: 9000, reverb: .18 }),
    plaits(1, { name: "Speech · spoken colors", plHarmonics: .5, plTimbre: .5, plMorph: .2, pspIntonation: .6, pspRate: -.1, reverb: .15 }),
    plaits(2, { name: "Modal · glass bowl", plHarmonics: .72, plTimbre: .42, plMorph: .78, pmdHf: -.35, pmdPosition: .09, release: 4, reverb: .22 }),
    plaits(3, { name: "Formant · vowel glide", plHarmonics: .58, plTimbre: .45, plMorph: .3, pgfKey: .5, pgfF2: 5, pgfPhase: .25, release: .5 }),
    plaits(4, { name: "Particles · rain on tin", plHarmonics: .45, plTimbre: .55, plMorph: .78, pptStereo: .8, pptReso: .25, release: 1.2, reverb: .2 }),
    plaits(5, { name: "Cloud · swarm pad", plHarmonics: .3, plTimbre: .45, plMorph: 1, pswTrigger: 1, pswStereo: .85, pswPhase: 1, attack: .45, release: 1.8, reverb: .25 }),
    plaits(6, { name: "Wavetable · slow glass", plHarmonics: .1, plTimbre: .35, plMorph: .6, pwtSlew: .45, pwtBright: -.15, mods: [{ source: "lfo1", target: "plMorph", amount: .2 }], attack: .05, release: 1.2, reverb: .22 }),
    braids(0, { name: "BLOW · breathy reed", brTimbre: .55, brColor: .35, brBreath: 1.4, bblStiff: .25, brVelocity: .5, attack: .03, release: .25 }),
    braids(1, { name: "FLUTE · soft wood", brTimbre: .4, brColor: .55, brBreath: 1.3, brDamping: .3, brVelocity: .6, attack: .02, release: .4, reverb: .2 }),
    braids(2, { name: "TOY · broken toy", brTimbre: .7, brColor: .45, btyFlip: .015, btyJitter: .35, btyBits: 6, release: .15 }),
    braids(3, { name: "QPSK · modem chatter", brTimbre: .62, brColor: .4, bqpRandom: .35, bqpJitter: .2, release: .1 }),
    braids(4, { name: "WTBL · choir drift", brTimbre: .35, brColor: .125, bwtSlew: .4, mods: [{ source: "lfo1", target: "brTimbre", amount: .2 }], attack: .08, release: .9, reverb: .25 }),
    braids(5, { name: "WMAP · stepped walk", brTimbre: .55, brColor: .3, bwtStep: .85, bwtBits: 6, release: .2 }),
    braids(6, { name: "WLIN · coarse lead", brTimbre: .42, brColor: .92, bwtSlew: .2, release: .15 }),
    braids(7, { name: "WTx4 · wide minor", brTimbre: .3, brColor: .25, bwxDetune: 8, bwxLevel: .8, bwxStereo: .7, attack: .03, release: .8, reverb: .2 }),
    rings(0, { name: "Rings · struck bars", rgStructure: .4, rgBrightness: .65, rgDamping: .7, rgPosition: .2, rmdDetune: .15, reverb: .15 }),
    rings(1, { name: "Rings · sitar bridge", rgStructure: .18, rgBrightness: .6, rgDamping: .72, rgPosition: .15, rstBridge: .55, reverb: .12 }),
    rings(2, { name: "Rings · western chords", rgStructure: .73, rgBrightness: .55, rgDamping: .75, rgPosition: .3, rsyMode: 1, rgPoly: 1, release: 4, reverb: .15 }),
    rings(3, { name: "Rings · karplusverb bloom", rgStructure: .3, rgBrightness: .7, rgDamping: .8, rgPosition: .6, rkvDecay: .2, release: 5 }),
  ];
}
