import type { MiCore } from "./mi-core";
import type { ModuleTable } from "./mi-table";

/* Braids by Emilie Gillet, MIT license: the BLOW, FLUTE, TOY, QPSK, WTBL,
   WMAP, WLIN and WTx4 shapes of braids/digital_oscillator.cc. The module renders 16-bit integers at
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
  // 256 waves of 129 bytes (128 samples and the first one again) and the
  // 16 × 16 map of WMAP.
  const WAVE = 129, waves = core.bytes(res.waves), waveMap = core.bytes(res.waveMap);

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

  // The 20 wavetables of WTBL: number of steps and their waves.
  const WAVETABLES: readonly (readonly [number, readonly number[]])[] = [
    [16, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 15]],
    [16, [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 31]],
    [16, [32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 47]],
    [16, [48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 63]],
    [16, [64, 65, 66, 67, 68, 68, 69, 70, 71, 72, 73, 73, 74, 75, 75, 76, 76]],
    [16, [77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 92]],
    [16, [93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 108]],
    [16, [109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 124]],
    [16, [125, 126, 127, 128, 129, 130, 131, 132, 132, 132, 132, 132, 132, 132, 132, 132, 132]],
    [16, [133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 144, 144, 145, 145, 145]],
    [16, [146, 147, 148, 149, 150, 151, 151, 151, 152, 152, 152, 152, 153, 153, 153, 153, 153]],
    [8, [154, 154, 154, 154, 154, 154, 155, 156, 156]],
    [16, [176, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 171]],
    [16, [172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 187]],
    [16, [176, 188, 189, 190, 191, 192, 193, 194, 195, 196, 197, 198, 199, 200, 201, 202, 202]],
    [16, [203, 205, 204, 205, 212, 206, 207, 208, 208, 209, 210, 210, 211, 211, 212, 212, 212]],
    [8, [213, 213, 213, 214, 215, 216, 217, 218, 219]],
    [16, [220, 221, 222, 223, 224, 225, 226, 227, 228, 229, 230, 231, 232, 233, 234, 235, 235]],
    [16, [236, 237, 238, 239, 240, 241, 242, 243, 244, 245, 246, 247, 248, 249, 250, 251, 251]],
    [4, [252, 253, 254, 255, 254]],
  ];
  // The wave lines of WLIN (64) and WTx4 (33). The module reads one entry
  // behind the first at full TIMBRE; the last wave stands there twice.
  const WAVE_LINE = [187, 179, 154, 155, 135, 134, 137, 19, 24, 3, 8, 66, 79, 25, 180, 174, 64, 127, 198, 15, 10, 7, 11, 0, 191, 192, 115,
    238, 237, 236, 241, 47, 70, 76, 235, 26, 133, 208, 34, 175, 183, 146, 147, 148, 150, 151, 152, 153, 117, 138, 32, 33, 35, 125, 199,
    201, 30, 31, 193, 27, 29, 21, 18, 182, 182];
  /** WLIN with an own table: its waves in order. */
  const OWN_LINE = Array.from({ length: 65 }, (_, i) => Math.min(63, i));
  const MINI_WAVE_LINE = [157, 161, 171, 188, 189, 191, 192, 193, 196, 198, 201, 234, 232, 229, 226, 224, 1, 2, 3, 4, 5, 8, 12, 32, 36,
    42, 47, 252, 254, 141, 139, 135, 174];
  // The chords of WTx4 in 1/128 semitones above the root.
  const SEMI = 128, CHORDS = [
    [2, 4, 6], [16, 32, 48], [2 * SEMI, 7 * SEMI, 12 * SEMI], [3 * SEMI, 7 * SEMI, 10 * SEMI], [3 * SEMI, 7 * SEMI, 12 * SEMI],
    [3 * SEMI, 7 * SEMI, 14 * SEMI], [3 * SEMI, 7 * SEMI, 17 * SEMI], [7 * SEMI, 12 * SEMI, 19 * SEMI],
    [7 * SEMI, 3 + 12 * SEMI, 5 + 19 * SEMI], [4 * SEMI, 7 * SEMI, 17 * SEMI], [4 * SEMI, 7 * SEMI, 14 * SEMI],
    [4 * SEMI, 7 * SEMI, 12 * SEMI], [4 * SEMI, 7 * SEMI, 11 * SEMI], [5 * SEMI, 7 * SEMI, 12 * SEMI], [4, 7 * SEMI, 12 * SEMI],
    [4, 4 + 12 * SEMI, 12 * SEMI], [4, 4 + 12 * SEMI, 12 * SEMI],
  ];
  const DETUNE = [-1, 0.6, 1], PAN = [0.3, -0.9, 0.9, -0.3];
  /** Interpolate824 of an 8-bit wave (`wave`: its first byte), as int16. */
  const readWave = (data: Uint8Array, wave: number, phase: number) => {
    const i = wave + (phase >>> 24), a = data[i], b = data[i + 1];
    return int16((a << 8) + ((b - a) * (phase & 0xffffff) >> 16) - 32768);
  };
  const crossfade = (data: Uint8Array, a: number, b: number, phase: number, balance: number) => {
    const x = readWave(data, a, phase);
    return int16(x + ((readWave(data, b, phase) - x) * balance >> 16));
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

  /** One DigitalOscillator restricted to the ported shapes. */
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
    // Wavetable shapes: smoothed TIMBRE and COLOR, WTBL's table with
    // hysteresis, WLIN's scan position, the four voices of WTx4.
    slewed = new Float64Array(2); previousColor = 0; previousScan = 0; smoothedScan = 0; piece = 0;
    phases = new Uint32Array(4); steps = new Uint32Array(4); side = new Float32Array(BLOCK); stereo = 0;
    buffer = new Int16Array(BLOCK);
    /** Whether left and right are always the same: only WTx4 spreads. */
    readonly mono: boolean;
    /** `own`: an own table for WLIN. */
    constructor(public machine: number, private rng: Rng, private extra: Rng, private velocity: number, private own?: ModuleTable) { this.mono = machine !== 7; }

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
        case 4: this.wavetables(p0, p1, c); break;
        case 5: this.waveMap(p0, p1, c); break;
        case 6: this.waveLine(p0, p1, c); break;
        case 7: this.waveParaphonic(p0, p1, c); break;
        default: this.digitalModulation(p0, p1, c);
      }
      for (let i = 0; i < BLOCK; i++) left[i] = right[i] = this.buffer[i] / 32768;
      if (this.stereo > 0) for (let i = 0; i < BLOCK; i++) { left[i] += this.side[i]; right[i] -= this.side[i]; }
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

    /** Character "Position slew": glides TIMBRE (0) or COLOR (1) to its new
     * value; 0 passes it on at once, as the module does. */
    slew(index: number, value: number, c: BraidsCharacter) {
      const amount = c.bwtSlew ?? 0;
      if (this.strike || amount <= 0) return this.slewed[index] = value;
      this.slewed[index] += (1 - Math.exp(-BLOCK / (SAMPLE_RATE * 0.002 * Math.pow(500, amount)))) * (value - this.slewed[index]);
      return Math.round(this.slewed[index]);
    }
    /** Character "Stepping": narrows the crossfade between two waves (16 bit)
     * until they switch. */
    stepping(balance: number, c: BraidsCharacter) {
      const amount = c.bwtStep ?? 0;
      if (amount <= 0) return balance;
      const x = balance / 65535, hard = core.clamp((x - 0.5) * 16, -0.5, 0.5) + 0.5;
      return Math.round((x + amount * (hard - x)) * 65535);
    }
    /** Character "Table resolution": keeps the upper bits of the seven-bit
     * position in the wave, without interpolation; 8 = the module's. */
    resolution(c: BraidsCharacter) {
      const bits = core.clamp(Math.round(c.bwtBits ?? 8), 1, 8);
      return bits > 7 ? -1 : -1 << (31 - bits);
    }
    startWave(c: BraidsCharacter) { this.phase = Math.floor((c.bwtPhase ?? 0) * 4294967296) >>> 0; this.strike = false; }

    wavetables(p0: number, p1: number, c: BraidsCharacter) {
      p0 = this.slew(0, p0, c);
      if (this.strike || p1 > this.previousColor + 64 || p1 < this.previousColor - 64) this.previousColor = p1;
      if (this.strike) this.startWave(c);
      const entry = WAVETABLES[(this.previousColor * 20) >> 15], count = entry[0], table = entry[1];
      const pointer = (p0 << 1) * count, index = pointer >> 16;
      const a = table[index] * WAVE, b = table[index + 1] * WAVE, balance = this.stepping(pointer & 0xffff, c);
      const increment = this.phaseIncrement >>> 1, mask = this.resolution(c);
      let phase = this.phase;
      for (let i = 0; i < BLOCK; i++) {
        // 2x naive oversampling.
        phase = (phase + increment) >>> 0;
        let sample = crossfade(waves, a, b, (phase >>> 1) & mask, balance) >> 1;
        phase = (phase + increment) >>> 0;
        sample += crossfade(waves, a, b, (phase >>> 1) & mask, balance) >> 1;
        this.buffer[i] = sample;
      }
      this.phase = phase;
    }

    waveMap(p0: number, p1: number, c: BraidsCharacter) {
      const x = this.slew(0, p0, c) * 15 >> 4, y = this.slew(1, p1, c) * 15 >> 4;
      if (this.strike) this.startWave(c);
      const corner = (x >> 11) * 16 + (y >> 11);
      const a = waveMap[corner] * WAVE, b = waveMap[corner + 1] * WAVE, d = waveMap[corner + 16] * WAVE, e = waveMap[corner + 17] * WAVE;
      const xBalance = this.stepping((x << 5) & 0xffff, c), yBalance = this.stepping((y << 5) & 0xffff, c);
      const increment = this.phaseIncrement >>> 1, mask = this.resolution(c);
      let phase = this.phase;
      for (let i = 0; i < BLOCK; i++) {
        let sample = 0;
        for (let pass = 0; pass < 2; pass++) {
          phase = (phase + increment) >>> 0;
          const at = (phase >>> 1) & mask;
          sample += mix(crossfade(waves, a, b, at, yBalance), crossfade(waves, d, e, at, yBalance), xBalance) >> 1;
        }
        this.buffer[i] = sample;
      }
      this.phase = phase;
    }

    waveLine(p0: number, p1: number, c: BraidsCharacter) {
      p0 = this.slew(0, p0, c);
      // Each note is a fresh voice: the scan starts at TIMBRE.
      if (this.strike) { this.startWave(c); this.smoothedScan = p0 << 1; this.previousScan = p0; }
      this.smoothedScan = (3 * this.smoothedScan + (p0 << 1)) >> 2;
      const scan = this.smoothedScan;
      // An own table takes the place of the line; `piece` counts the periods
      // of its waves.
      const { own } = this, data = own ? own.waves as Uint8Array : waves, line = own ? OWN_LINE : WAVE_LINE, pieces = own ? own.periods : 1;
      const at0 = line[this.previousScan >> 9] * pieces, at1 = line[scan >> 10] * pieces, at2 = line[(scan >> 10) + 1] * pieces;
      let piece = this.piece, w0 = (at0 + piece) * WAVE, w1 = (at1 + piece) * WAVE, w2 = (at2 + piece) * WAVE;
      const smoothFade = (scan << 6) & 0xffff, balance = (p1 << 3) & 0xffff;
      const roughStep = Math.trunc(32768 / BLOCK);
      const mask = this.resolution(c), half = mask & 0xfe000000, coarse = mask & 0xf8000000;
      const increment = this.phaseIncrement >>> 1;
      let phase = this.phase, roughFade = 0;
      for (let i = 0; i < BLOCK; i++) {
        let sample = 0;
        for (let pass = 0; pass < 2; pass++) {
          const at = phase >>> 1;
          // COLOR runs through four stages: coarse samples of the nearest
          // wave, all samples, blended waves, coarse again and coarser.
          if (p1 < 8192) sample += mix(crossfade(data, w0, w1, at & half, roughFade), crossfade(data, w0, w1, at & mask, roughFade), balance);
          else if (p1 < 16384) sample += mix(crossfade(data, w0, w1, at & mask, roughFade), crossfade(data, w1, w2, at & mask, smoothFade), balance);
          else if (p1 < 24576) sample += mix(crossfade(data, w1, w2, at & mask, smoothFade), crossfade(data, w1, w2, at & half, smoothFade), balance);
          else sample += mix(crossfade(data, w1, w2, at & half, smoothFade), crossfade(data, w1, w2, at & coarse, smoothFade), balance);
          phase = (phase + increment) >>> 0;
          if (pieces > 1 && phase < increment) {
            piece = (piece + 1) % pieces;
            w0 = (at0 + piece) * WAVE; w1 = (at1 + piece) * WAVE; w2 = (at2 + piece) * WAVE;
          }
          roughFade += roughStep;
        }
        this.buffer[i] = sample >> 1;
      }
      this.phase = phase;
      this.piece = piece;
      this.previousScan = scan >> 1;
    }

    waveParaphonic(p0: number, p1: number, c: BraidsCharacter) {
      p0 = this.slew(0, p0, c);
      const { phases, steps, side } = this;
      if (this.strike) {
        // Character "Phase randomization": 1 = the module's random phases.
        const random = c.bwxPhase ?? 1;
        for (let i = 0; i < 4; i++) { const word = this.rng.word(); phases[i] = random >= 1 ? word : Math.floor(word * random); }
        this.strike = false;
      }
      const chord = CHORDS[p1 >> 11], next = CHORDS[(p1 >> 11) + 1];
      let blend = (p1 << 5) & 0xffff;
      blend = blend < 30720 ? 0 : blend >= 34816 ? 65535 : (blend - 30720) * 16;
      // Character: detune of the three upper voices (cents), their level and
      // the stereo positions of all four.
      const detune = (c.bwxDetune ?? 0) * SEMI / 100, level = c.bwxLevel ?? 1, spread = this.stereo = c.bwxStereo ?? 0;
      steps[0] = this.phaseIncrement;
      for (let i = 0; i < 3; i++) {
        const interval = chord[i] + ((next[i] - chord[i]) * blend >> 16);
        steps[i + 1] = phaseIncrement(this.pitch + interval + Math.round(detune * DETUNE[i]));
      }
      const a = MINI_WAVE_LINE[p0 >> 10] * WAVE, b = MINI_WAVE_LINE[(p0 >> 10) + 1] * WAVE;
      const balance = this.stepping((p0 << 6) & 0xffff, c), mask = this.resolution(c);
      let ph0 = phases[0], ph1 = phases[1], ph2 = phases[2], ph3 = phases[3];
      const s0 = steps[0], s1 = steps[1], s2 = steps[2], s3 = steps[3];
      for (let i = 0; i < BLOCK; i++) {
        ph0 = (ph0 + s0) >>> 0; ph1 = (ph1 + s1) >>> 0; ph2 = (ph2 + s2) >>> 0; ph3 = (ph3 + s3) >>> 0;
        const v0 = crossfade(waves, a, b, (ph0 >>> 1) & mask, balance);
        const v1 = crossfade(waves, a, b, (ph1 >>> 1) & mask, balance) * level;
        const v2 = crossfade(waves, a, b, (ph2 >>> 1) & mask, balance) * level;
        const v3 = crossfade(waves, a, b, (ph3 >>> 1) & mask, balance) * level;
        this.buffer[i] = (v0 + v1 + v2 + v3) >> 2;
        if (spread > 0) side[i] = (PAN[0] * v0 + PAN[1] * v1 + PAN[2] * v2 + PAN[3] * v3) * spread / 131072;
      }
      phases[0] = ph0; phases[1] = ph1; phases[2] = ph2; phases[3] = ph3;
    }
  }

  return { BraidsVoice, SAMPLE_RATE, BLOCK };
}
export type MiBraids = ReturnType<typeof createMiBraids>;
