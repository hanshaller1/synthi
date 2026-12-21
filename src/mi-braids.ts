import type { MiCore } from "./mi-core";

/* Braids by Emilie Gillet, MIT license: the BLOW, FLUTE, TOY and QPSK shapes
   of braids/digital_oscillator.cc. The module renders 16-bit integers at
   96 kHz in blocks of 24 samples; the integer arithmetic (shifts, 32-bit
   wrap-around, int8/int16 stores) is reproduced as written. MiHost resamples
   to the context rate.

   Character controls scale constants the shapes already use; at their
   defaults the shapes render the original code. Their randomness comes from
   a second generator. Self-contained: see mi-core.ts. */

export type BraidsCharacter = Record<string, number>;

export function createMiBraids(core: MiCore) {
  type Rng = InstanceType<MiCore["Rng"]>;
  const res = core.resources.braids;
  const SAMPLE_RATE = 96000, BLOCK = 24;
  const increments = core.uint32(res.oscillatorIncrements);
  const delays = core.uint32(res.oscillatorDelays);
  const fluteBodyFilter = core.uint16(res.fluteBodyFilter);
  const blowingEnvelope = core.uint16(res.blowingEnvelope);
  const blowingJet = core.int16(res.blowingJet);
  const wavSine = core.int16(res.sine);

  const HIGHEST_NOTE = 140 * 128, PITCH_TABLE_START = 128 * 128, OCTAVE = 12 * 128;
  const FIR4 = [10530, 14751, 16384, 14751], FIR4_DC = 28208;
  const BORE = 2048, FLUTE_BORE = 4096, JET = 1024;
  const CONSTELLATION_Q = [23100, -23100, -23100, 23100], CONSTELLATION_I = [23100, 23100, -23100, -23100];
  const int16 = (x: number) => (x << 16) >> 16;
  const int8 = (x: number) => (x << 24) >> 24;
  const clip = (x: number) => x < -32767 ? -32767 : x > 32767 ? 32767 : x;
  const mix = (a: number, b: number, balance: number) => (a * (65535 - balance) + b * balance) >> 16;
  const interpolate824 = (table: Int16Array, phase: number) => {
    const i = phase >>> 24, a = table[i], b = table[i + 1];
    return a + (((b - a) * ((phase >>> 8) & 0xffff)) >> 16);
  };

  function phaseIncrement(pitch: number) {
    if (pitch >= PITCH_TABLE_START) pitch = PITCH_TABLE_START - 1;
    let ref = pitch - PITCH_TABLE_START, shifts = 0;
    while (ref < 0) { ref += OCTAVE; ++shifts; }
    const a = increments[ref >> 4], b = increments[(ref >> 4) + 1];
    const value = a + Math.floor((b - a) * (ref & 0xf) / 16);
    return Math.floor(value / Math.pow(2, shifts)) >>> 0;
  }
  function delayFor(pitch: number) {
    if (pitch >= HIGHEST_NOTE - OCTAVE) pitch = HIGHEST_NOTE - OCTAVE;
    let ref = pitch - PITCH_TABLE_START, shifts = 0;
    while (ref < 0) { ref += OCTAVE; ++shifts; }
    const a = delays[ref >> 4], b = delays[(ref >> 4) + 1];
    const value = a + Math.floor((b - a) * (ref & 0xf) / 16);
    return Math.floor(value / Math.pow(2, 12 - shifts)) >>> 0;
  }

  /** One DigitalOscillator restricted to the four shapes. */
  class BraidsVoice {
    readonly blockSize = BLOCK; readonly sampleRate = SAMPLE_RATE;
    phase = 0; phaseIncrement = 0; delay = 0; pitch = 0; strike = true;
    // PhysicalModellingState
    delayPtr = 0; excitationPtr = 0; lpState = 0; filterState = [0, 0]; dampState = 0;
    bore = new Int16Array(BORE); fluteBore = new Int8Array(FLUTE_BORE); jet = new Int8Array(JET);
    // ToyState
    heldSample = 0; decimationCounter = 0; decimationThreshold = -1; smooth = 0;
    // DigitalModulationState
    symbolPhase = 0; symbolCount = 0; dmdFilter = 0; dataByte = 0; symbolIncrement = 0;
    depth = NaN; tableQ = new Int32Array(4); tableI = new Int32Array(4);
    buffer = new Int16Array(BLOCK);
    constructor(public machine: number, private rng: Rng, private extra: Rng, private velocity: number) {}

    render(pitch: number, timbre: number, color: number, c: BraidsCharacter, left: Float32Array, right: Float32Array) {
      this.pitch = pitch;
      this.phaseIncrement = phaseIncrement(pitch);
      this.delay = delayFor(pitch);
      if (this.pitch > HIGHEST_NOTE) this.pitch = HIGHEST_NOTE; else if (this.pitch < 0) this.pitch = 0;
      const p0 = Math.round(core.clamp(timbre, 0, 1) * 32767), p1 = Math.round(core.clamp(color, 0, 1) * 32767);
      switch (this.machine) {
        case 0: this.blown(p0, p1, c); break;
        case 1: this.fluted(p0, p1, c); break;
        case 2: this.toy(p0, p1, c); break;
        default: this.digitalModulation(p0, p1, c);
      }
      for (let i = 0; i < BLOCK; i++) left[i] = right[i] = this.buffer[i] / 32768;
    }

    /** Velocity → pressure: 0 keeps the constant breath of the module. */
    pressureScale(c: BraidsCharacter) {
      const amount = c.brVelocity ?? 0;
      return 1 - amount + amount * this.velocity;
    }

    blown(p0: number, p1: number, c: BraidsCharacter) {
      const dl = this.bore;
      if (this.strike) { dl.fill(0); this.strike = false; this.dampState = 0; }
      let delay = ((this.delay >>> 1) - (1 << 16)) >>> 0;
      while (delay > ((BORE - 1) << 16)) delay >>>= 1;
      const integral = delay >>> 16, fractional = delay & 0xffff;
      // Character: breath noise, reed stiffness and opening, reflection,
      // a damping pole in the bore and velocity → pressure.
      const parameter = Math.trunc((28000 - (p0 >> 1)) * (c.brBreath ?? 1));
      const breathConstant = Math.trunc(26214 * this.pressureScale(c));
      const reflectionCoefficient = Math.round(-3891 * (c.brReflection ?? 1));
      const reedSlope = Math.round(-1229 * Math.pow(2, c.bblStiff ?? 0));
      const reedOffset = core.clamp(Math.round(22938 + 9800 * (c.bblOpen ?? 0)), 0, 32767);
      const damping = c.brDamping ?? 0, dampCoefficient = 1 - 0.85 * damping;
      let filterState = this.filterState[0], lpState = this.lpState, ptr = this.delayPtr;
      let normalized = (this.pitch - 8192 + (p1 >> 1)) >> 7;
      normalized = normalized < 0 ? 0 : normalized > 127 ? 127 : normalized;
      const coefficient = fluteBodyFilter[normalized];
      for (let i = 0; i < BLOCK; i++) {
        this.phase = (this.phase + this.phaseIncrement) >>> 0;
        let breath = (this.rng.sample() * parameter) >> 15;
        breath = (breath * 26214) >> 15;
        breath += breathConstant;
        const borePtr = (ptr + 2 * BORE - integral) & 0xffff;
        const value = mix(dl[borePtr % BORE], dl[(borePtr - 1) & (BORE - 1)], fractional);
        let pressure = (value >> 1) + lpState;
        lpState = value >> 1;
        if (damping > 0) { this.dampState += dampCoefficient * (pressure - this.dampState); pressure = Math.trunc(this.dampState); }
        pressure = Math.imul(reflectionCoefficient, pressure) >> 12;
        pressure -= breath;
        const reed = clip((Math.imul(pressure, reedSlope) >> 12) + reedOffset);
        let out = Math.imul(pressure, reed) >> 15;
        out = clip(out + breath);
        dl[ptr % BORE] = out;
        ptr = (ptr + 1) & 0xffff;
        filterState = int16((coefficient * out + (4096 - coefficient) * filterState) >> 12);
        this.buffer[i] = filterState;
      }
      this.filterState[0] = filterState;
      this.delayPtr = ptr % BORE;
      this.lpState = lpState;
    }

    fluted(p0: number, p1: number, c: BraidsCharacter) {
      const dlB = this.fluteBore, dlJ = this.jet;
      if (this.strike) {
        this.excitationPtr = 0; dlB.fill(0); dlJ.fill(0); this.lpState = 0; this.strike = false;
      }
      // Character "Jet delay": ±½ octave on the jet/bore ratio of COLOR.
      const jetRatio = Math.max(1, Math.round((48 + (p1 >> 10)) * Math.pow(2, 0.5 * (c.bflJet ?? 0))));
      let boreDelay = ((this.delay << 1) - (2 << 16)) >>> 0;
      let jetDelay = Math.imul(boreDelay >>> 8, jetRatio) >>> 0;
      boreDelay = (boreDelay - jetDelay) >>> 0;
      while (boreDelay > ((FLUTE_BORE - 1) << 16) || jetDelay > ((JET - 1) << 16)) { boreDelay >>>= 1; jetDelay >>>= 1; }
      const boreIntegral = boreDelay >>> 16, boreFractional = boreDelay & 0xffff;
      const jetIntegral = jetDelay >>> 16, jetFractional = jetDelay & 0xffff;
      const intensity = Math.trunc((2100 - (p0 >> 4)) * (c.brBreath ?? 1));
      // Character "Tube damping" lowers the bore's low-pass coefficient.
      const coefficient = Math.round(fluteBodyFilter[Math.min(127, this.pitch >> 7)] * (1 - 0.85 * (c.brDamping ?? 0)));
      const reflectionScale = c.brReflection ?? 1, jetOffset = Math.round(16384 * (c.bflOffset ?? 0));
      const pressureScale = this.pressureScale(c);
      let ptr = this.delayPtr, excitation = this.excitationPtr, lpState = this.lpState;
      let x0 = this.filterState[0], y0 = this.filterState[1];
      for (let i = 0, size = BLOCK; size--; i++) {
        this.phase = (this.phase + this.phaseIncrement) >>> 0;
        const borePtr = (ptr + 2 * FLUTE_BORE - boreIntegral) & 0xffff;
        const jetPtr = (ptr + 2 * JET - jetIntegral) & 0xffff;
        const boreValue = mix(dlB[borePtr % FLUTE_BORE], dlB[(borePtr - 1) & (FLUTE_BORE - 1)], boreFractional) << 9;
        const jetValue = mix(dlJ[jetPtr % JET], dlJ[(jetPtr - 1) & (JET - 1)], jetFractional) << 9;
        let breath = blowingEnvelope[excitation] << 1;
        if (pressureScale !== 1) breath = Math.trunc(breath * pressureScale);
        let random = (this.rng.sample() * intensity) >> 12;
        random = Math.imul(random, breath) >> 15;
        breath += random;
        lpState = (Math.imul(-coefficient, boreValue) + Math.imul(4096 - coefficient, lpState)) >> 12;
        let reflection = reflectionScale === 1 ? lpState : Math.trunc(lpState * reflectionScale);
        y0 = Math.imul(4055, y0) >> 12;
        y0 += reflection - x0;
        x0 = reflection;
        reflection = y0;
        let pressure = breath - (reflection >> 1);
        dlJ[ptr % JET] = int8(pressure >> 9);
        let index = jetValue + jetOffset;
        index = index < 0 ? 0 : index > 65535 ? 65535 : index;
        pressure = blowingJet[index >> 8] + (reflection >> 1);
        dlB[ptr % FLUTE_BORE] = int8(pressure >> 9);
        ptr = (ptr + 1) & 0xffff;
        this.buffer[i] = clip(boreValue >> 1);
        if (size & 3) ++excitation;
      }
      if (excitation >= 392 - 32) excitation = 392 - 32;
      this.delayPtr = ptr; this.excitationPtr = excitation; this.lpState = lpState;
      this.filterState[0] = x0; this.filterState[1] = y0;
    }

    toy(p0: number, p1: number, c: BraidsCharacter) {
      // 4 times oversampling.
      const increment = this.phaseIncrement >>> 2;
      let phase = this.phase, counter = this.decimationCounter, held = this.heldSample;
      const count = 512 - (p0 >> 6);
      // Character: the bit depth of the phase byte, a mask and random bit
      // flips on the held sample, jitter of the sample clock and output smoothing.
      const bits = core.clamp(Math.round(c.btyBits ?? 8), 1, 8), depthMask = (0xff << (8 - bits)) & 0xff;
      const mask = ~Math.round(c.btyMask ?? 0) & 0xff, flip = c.btyFlip ?? 0, jitter = c.btyJitter ?? 0;
      const smoothing = c.btySmooth ?? 0.5;
      if (this.decimationThreshold < 0 || jitter === 0) this.decimationThreshold = count;
      const x = p1 >> 8;
      for (let i = 0; i < BLOCK; i++) {
        let filtered = 0;
        for (let tap = 0; tap < 4; tap++) {
          phase = (phase + increment) >>> 0;
          if (counter >= this.decimationThreshold) {
            held = (((((phase >>> 24) & depthMask) ^ (x << 1)) & ~x) + (x >> 1)) & 0xff;
            held &= mask;
            if (flip > 0) for (let bit = 0; bit < 8; bit++) if (this.extra.float() < flip) held ^= 1 << bit;
            counter = 0;
            this.decimationThreshold = jitter > 0
              ? Math.max(1, Math.round(count * (1 + jitter * (this.extra.float() - 0.5)))) : count;
          }
          filtered += FIR4[tap] * held;
          ++counter;
        }
        let out = (filtered >> 8) - FIR4_DC;
        if (smoothing !== 0.5) {
          const raw = ((held * 56416) >> 8) - FIR4_DC;
          if (smoothing < 0.5) out = Math.round(raw + (out - raw) * smoothing * 2);
          else { this.smooth += (1 - (smoothing - 0.5) * 1.8) * (out - this.smooth); out = Math.round(this.smooth); }
        } else this.smooth = out;
        this.buffer[i] = int16(out);
      }
      this.heldSample = held;
      this.decimationCounter = counter & 0xffff;
      this.phase = phase;
    }

    digitalModulation(p0: number, p1: number, c: BraidsCharacter) {
      let phase = this.phase;
      const increment = this.phaseIncrement;
      // The bit rate follows TIMBRE around C4; "Bit-rate key tracking" = 1
      // restores the module's pitch-relative bit rate.
      const reference = 60 * 128;
      const ratePitch = Math.round(reference + (c.bqpKeytrack ?? 0) * (this.pitch - reference));
      const baseIncrement = phaseIncrement(ratePitch - 1536 + ((p0 - 32767) >> 3));
      const sync = (c.bqpSync ?? 1) >= 0.5, jitter = c.bqpJitter ?? 0, randomize = c.bqpRandom ?? 0;
      if (this.symbolIncrement === 0 || jitter === 0) this.symbolIncrement = baseIncrement;
      let symbolPhase = this.symbolPhase, dataByte = this.dataByte;
      if (this.strike) { this.symbolCount = sync ? 0 : 64; this.strike = false; }
      // Character: phase-modulation depth (angle of the four symbols) and a
      // phase offset of the quadrature carrier.
      const depth = c.bqpDepth ?? 1, quadrature = Math.round((c.bqpPhase ?? 0) * 4294967296);
      if (depth !== this.depth) {
        this.depth = depth;
        for (let k = 0; k < 4; k++) {
          if (depth === 1) { this.tableQ[k] = CONSTELLATION_Q[k]; this.tableI[k] = CONSTELLATION_I[k]; continue; }
          const angle = depth * Math.atan2(CONSTELLATION_Q[k], CONSTELLATION_I[k]);
          this.tableQ[k] = Math.round(23100 * Math.SQRT2 * Math.sin(angle));
          this.tableI[k] = Math.round(23100 * Math.SQRT2 * Math.cos(angle));
        }
      }
      const tableQ = this.tableQ, tableI = this.tableI;
      for (let n = 0; n < BLOCK; n++) {
        phase = (phase + increment) >>> 0;
        const step = this.symbolIncrement;
        symbolPhase = (symbolPhase + step) >>> 0;
        if (symbolPhase < step) {
          this.symbolCount = (this.symbolCount + 1) & 0xffff;
          if (!(this.symbolCount & 3)) {
            if (this.symbolCount >= 64 + 4 * 256) this.symbolCount = sync ? 0 : 64;
            if (this.symbolCount < 32) dataByte = 0x00;
            else if (this.symbolCount < 48) dataByte = 0x99;
            else if (this.symbolCount < 64) dataByte = 0xcc;
            else {
              this.dmdFilter = (this.dmdFilter * 3 + p1) >> 2;
              dataByte = (this.dmdFilter >> 7) & 0xff;
              if (randomize > 0 && this.extra.float() < randomize) dataByte = (this.extra.word() >>> 24) & 0xff;
            }
          } else dataByte >>= 2;
          if (jitter > 0) this.symbolIncrement = Math.max(1, Math.round(baseIncrement * (1 + jitter * (this.extra.float() - 0.5)))) >>> 0;
        }
        const i = interpolate824(wavSine, phase);
        const q = interpolate824(wavSine, (phase + (1 << 30) + quadrature) >>> 0);
        this.buffer[n] = int16(((tableQ[dataByte & 3] * q) >> 15) + ((tableI[dataByte & 3] * i) >> 15));
      }
      this.phase = phase;
      this.symbolPhase = symbolPhase;
      this.dataByte = dataByte;
    }
  }

  return { BraidsVoice, SAMPLE_RATE, BLOCK };
}
export type MiBraids = ReturnType<typeof createMiBraids>;
