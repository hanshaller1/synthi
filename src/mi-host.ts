import type { MiCore } from "./mi-core";
import type { MiPlaits } from "./mi-plaits";
import type { MiBraids } from "./mi-braids";
import type { MiRings } from "./mi-rings";
import type { ModuleTable } from "./mi-table";

/* One PHASE voice of a Plaits, Braids or Rings machine inside the Elektron
   worklet: renders the module's blocks at its own sample rate, resamples
   them to the context rate and hands out one frame at a time (mid plus the
   side signal for stereo machines). Self-contained: see mi-core.ts. */

export type MiFamily = "plaits" | "braids" | "rings";
export type MiVoiceOptions = { seed?: number; velocity?: number; slot?: number;
  /** An own table for Plaits Wavetable or Braids WLIN, in that family's form. */
  table?: ModuleTable };

export function createMiHost(core: MiCore, plaits: MiPlaits, braids: MiBraids, rings: MiRings) {
  type Engine = InstanceType<MiPlaits["PlaitsVoice"]> | InstanceType<MiBraids["BraidsVoice"]> | InstanceType<MiRings["RingsVoice"]>;
  const POLYPHONY = [1, 2, 4];
  // Output trim per machine: brings the modules' very different output
  // levels near the other PHASE machines (applied after the module's own
  // output stage, so it changes level, not character).
  const TRIM: Record<MiFamily, readonly number[]> = {
    plaits: [1.5, 1.8, 1.5, 2.4, 1, 1, 2],
    braids: [2.4, 1.3, 1.4, 1.2, 1, 1.2, 1.2, 1.5],
    rings: [2, 2, 1.8, 2],
  };

  class MiVoice {
    engine: Engine | null = null; resampler: InstanceType<MiCore["Resampler"]> | null = null;
    left = new Float32Array(24); right = new Float32Array(24); position = 24;
    hz = 261.63; gate = true; side = 0; done = false;
    quiet = 0; age = 0; frame = new Float64Array(2);
    rng: InstanceType<MiCore["Rng"]>; extra: InstanceType<MiCore["Rng"]>;
    constructor(public family: MiFamily, public machine: number, private p: Record<string, number>,
      private options: MiVoiceOptions, private outRate: number) {
      const seed = (options.seed ?? 10399843) >>> 0;
      this.rng = new core.Rng(seed);
      this.extra = new core.Rng((seed ^ 0x9e3779b9) >>> 0);
    }

    /** Called with fresh parameter values (every 16 frames). */
    update(hz: number, gate: boolean) {
      this.hz = hz > 0 && Number.isFinite(hz) ? hz : this.hz;
      this.gate = gate;
      if (!this.engine) this.create();
    }

    create() {
      const p = this.p;
      if (this.family === "plaits") this.engine = new plaits.PlaitsVoice(this.machine, this.rng, this.extra, p, this.options.table);
      else if (this.family === "braids") this.engine = new braids.BraidsVoice(this.machine, this.rng, this.extra, this.options.velocity ?? 1, this.options.table);
      else {
        const polyphony = POLYPHONY[core.clamp(Math.round(p.rgPoly ?? 0), 0, 2)];
        this.engine = new rings.RingsVoice(this.machine, polyphony, this.options.slot ?? 0, this.rng, this.extra);
      }
      this.left = new Float32Array(this.engine.blockSize);
      this.right = new Float32Array(this.engine.blockSize);
      this.position = this.engine.blockSize;
      this.resampler = new core.Resampler(this.engine.sampleRate, this.outRate, this.engine.mono);
    }

    renderBlock() {
      const p = this.p, e = this.engine!;
      const note = 69 + 12 * Math.log2(this.hz / 440);
      if (e instanceof plaits.PlaitsVoice)
        e.render(note, this.gate, p.plTimbre ?? 0.5, p.plMorph ?? 0.5, p.plHarmonics ?? 0.5, p.plOutMix ?? 0, this.left, this.right);
      else if (e instanceof braids.BraidsVoice)
        e.render(core.clamp(Math.round(note * 128), 0, 16383), p.brTimbre ?? 0.5, p.brColor ?? 0.5, p, this.left, this.right);
      else e.render(this.hz, this.gate, p.rgStructure ?? 0.25, p.rgBrightness ?? 0.5, p.rgDamping ?? 0.5, p.rgPosition ?? 0.25, p, this.left, this.right);
      this.position = 0;
      const trim = TRIM[this.family][this.machine] ?? 1;
      for (let i = 0; i < e.blockSize; i++) { this.left[i] *= trim; this.right[i] *= trim; }
      // Resonators and spoken words end by themselves: release the voice
      // after 0.3 s of silence so it stops costing CPU.
      const size = e.blockSize;
      this.age += size;
      const decays = e instanceof plaits.PlaitsVoice ? e.decays() : e instanceof rings.RingsVoice ? e.decays(p, this.gate) : false;
      let peak = 0;
      for (let i = 0; i < size; i++) peak = Math.max(peak, Math.abs(this.left[i]), Math.abs(this.right[i]));
      this.quiet = decays && peak < 0.00001 ? this.quiet + size : 0;
      if (this.quiet >= 0.3 * e.sampleRate && this.age >= 0.05 * e.sampleRate) this.done = true;
    }

    /** The next frame at the context rate: returns mid, sets side. */
    next() {
      if (!this.engine) this.create();
      const r = this.resampler!;
      for (let need = r.needed(); need > 0; need--) {
        if (this.position >= this.left.length) this.renderBlock();
        r.push(this.left[this.position], this.right[this.position]);
        this.position++;
      }
      r.pull(this.frame);
      this.side = 0.5 * (this.frame[0] - this.frame[1]);
      return 0.5 * (this.frame[0] + this.frame[1]);
    }
  }
  return { MiVoice };
}
export type MiHost = ReturnType<typeof createMiHost>;
