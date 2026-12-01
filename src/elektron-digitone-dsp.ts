export const elektronDigitoneDsp = `
const elKeyRatio = (note, amount) => 2 ** (-Math.max(0, note - 48) * amount / 22);
const elBandUpper = (base, octaves) => Math.min(drumMaxHz, base * 2 ** octaves);
const elDrumPart = (time, hold, decay) => decay >= 127 ? 1 : elEnv(Math.max(0, time - hold) / elOneShotDecay(decay));
const elAd = (t, a, d, end) => t < a ? t / Math.max(.00001, a)
  : elMix(end, 1, elEnv((t - a) / d));
const elPhaseDistort = (phase, amount) => {
  const pivot = .5 + .47 * amount;
  return phase < pivot ? .5 * phase / pivot : .5 + .5 * (phase - pivot) / (1 - pivot);
};
const elHarmonicShape = (phase, advance, shape) => {
  const fundamental = elSine(phase);
  if (!shape) return fundamental;
  const x = Math.abs(shape);
  const harmonics = elSine(phase * 2) * elClamp((.45 - advance * 2) * 21, 0, 1) * (shape > 0 ? .49 - .41 * x : .2)
    + elSine(phase * 3) * elClamp((.45 - advance * 3) * 21, 0, 1) * (.21 + .12 * x)
    + elSine(phase * (shape > 0 ? 5 : 6)) * elClamp((.45 - advance * 6) * 21, 0, 1) * .19 * x;
  return (fundamental + harmonics * x) / (1 + x * .2);
};
const elPrimaryTable = (phase, advance, position) => {
  const index = Math.min(2, Math.floor(position * 3));
  const x = position * 3 - index;
  return elMix(elWave(index, phase, advance), elWave(index + 1, phase, advance), x);
};
const elWavetone = {
  update(t) {
    const p = this.p, c = this.c;
    const drift = this.pole(0, this.white(), .055) * p.wtDrift * 15;
    const pitch1 = p.wtPitchDepth1 * drumExp(t, p.wtPitchTime1);
    const pitch2 = p.wtPitchDepth2 * drumExp(t, p.wtPitchTime2);
    const second = p.wtMod === 2 ? 130.81 : this.hz;
    this.steps[0] = elStep(this.hz * drumRatio(p.wtTune1 + pitch1 + drift / 100) + p.wtOffset1);
    this.steps[1] = elStep(second * drumRatio(p.wtTune2 + pitch2 - drift / 130) + p.wtOffset2);
    c.pd1 = elClamp(p.wtPd1 + p.wtPdDepth1 * drumExp(t, p.wtPdTime1), -1, 1);
    c.pd2 = elClamp(p.wtPd2 + p.wtPdDepth2 * drumExp(t, p.wtPdTime2), -1, 1);
    c.low = elFilterG(elBandUpper(p.wtNoiseBase, p.wtNoiseWidth));
    c.high = elFilterG(p.wtNoiseBase);
    c.noiseRate = p.wtNoiseType === 0 ? Math.max(.003, (1 - p.wtNoiseChar) ** 3)
      : elStep((p.wtNoiseType === 1 ? this.hz / 130.81 : 1) * (35 * 390 ** p.wtNoiseChar));
    c.noiseHold = p.wtNoiseHold >= 127 ? -1 : .001 * 4700 ** (p.wtNoiseHold / 126) - .001;
    c.crossFm = Math.min(1, .34 / (this.steps[1] * 5 + .01)) * p.wtCrossFm;
  },
  start(frame) {
    this.phaseReset(0, this.p.wtReset, frame, this.p.wtPhase1);
    this.phaseReset(1, this.p.wtReset, frame, this.p.wtPhase2);
  },
  sample(t) {
    const p = this.p, c = this.c;
    const aPhase = elPhaseDistort(this.phase[0], c.pd1);
    const bPhase = elPhaseDistort(this.phase[1], c.pd2);
    const advA = Math.min(.42, this.steps[0] / (1 - .93 * Math.abs(c.pd1)));
    const advB = Math.min(.42, this.steps[1] / (1 - .93 * Math.abs(c.pd2)));
    let b = p.wtTable2 ? elHarmonicShape(bPhase, advB, p.wtWave2 * 2 - 1) : elPrimaryTable(bPhase, advB, p.wtWave2);
    b = elFold(b, p.wtFold2, advB);
    let a = p.wtTable1 ? elHarmonicShape(aPhase, advA, p.wtWave1 * 2 - 1) : elPrimaryTable(aPhase, advA, p.wtWave1);
    a = elFold(a, p.wtFold1, advA);
    const wrapped = this.phase[1] + this.steps[1] >= 1;
    this.step(0, elClamp(this.steps[0] + c.crossFm * this.steps[1] * b, -.43, .43));
    this.step(1);
    if (p.wtMod === 3 && wrapped) {
      this.phase[0] = elFract(p.wtPhase1 + this.phase[1] / this.steps[1] * this.steps[0]);
      const next = elPhaseDistort(this.phase[0], c.pd1);
      this.last[0] = a - (p.wtTable1 ? elHarmonicShape(next, advA, p.wtWave1 * 2 - 1) : elPrimaryTable(next, advA, p.wtWave1));
    }
    a = (a + this.last[0]) * p.wtLevel1 * (p.wtMod === 1 || p.wtMod === 2 ? b : 1);
    this.last[0] *= .46;
    b *= p.wtLevel2;
    let noise = 0;
    if (p.wtNoiseLevel > 0) {
      if (p.wtNoiseType === 0) {
        const white = this.white();
        noise = (this.otherWhite() + 1) * .5 <= c.noiseRate ? white : 0;
      } else {
        this.step(2, c.noiseRate);
        if (this.phase[2] < c.noiseRate || this.frames === 0) this.values[2] = this.white();
        noise = this.values[2];
      }
      const startDecay = c.noiseHold < 0 ? this.release < 0 ? Infinity : Math.max(p.wtNoiseAttack, this.release)
        : p.wtNoiseAttack + c.noiseHold;
      const env = (p.wtNoiseAttack ? Math.min(1, t / p.wtNoiseAttack) : 1)
        * elEnv(Math.max(0, t - startDecay) / p.wtNoiseDecay);
      noise = this.filter(2, this.filter(0, noise, c.high, Math.SQRT2, true), c.low, Math.SQRT2)
        * env * p.wtNoiseLevel;
    }
    this.side = (b - a) * .65 * p.wtStereo;
    return .85 * (elPan(a, p.wtStereo) + elPan(b, p.wtStereo)) + noise;
  },
};

// The FM Drum has a separate direct B output in algorithms 5 through 7
// and keeps the transient/noise path outside of the body wavefolder.
const elDrumRouting = [
  [true, false, false, 1], [false, true, false, 2], [false, false, true, 1], [true, false, true, 2],
  [false, false, false, 1], [false, false, false, 2], [false, false, true, 1],
];
const elDnDrum = {
  update(t) {
    const p = this.p, c = this.c;
    const base = drumSweep(this.hz * .65 * drumRatio(p.ddTune), p.ddSweepDepth, t, p.ddSweepTime);
    this.steps[0] = elStep(base);
    this.steps[1] = elStep(base * p.ddRatioA);
    this.steps[2] = elStep(base * p.ddRatioB);
    c.a = p.ddModA * elAd(t, p.ddAttackA, p.ddDecayA, p.ddEndA) * Math.min(1.2, .4 / (this.steps[1] * 5 + .015));
    c.b = p.ddModB * elAd(t, p.ddAttackB, p.ddDecayB, p.ddEndB) * Math.min(1.2, .4 / (this.steps[2] * 5 + .015));
    c.route = elDrumRouting[p.ddAlgorithm];
    c.body = elDrumPart(t, p.ddBodyHold, p.ddBodyDecay);
    c.noise = elDrumPart(t, p.ddNoiseHold, p.ddNoiseDecay);
    c.low = elFilterG(elBandUpper(p.ddNoiseBase, p.ddNoiseWidth));
    c.high = elFilterG(p.ddNoiseBase);
    c.grain = Math.max(.004, (1 - p.ddGrain) ** 3);
    c.hitStep = elStep((625 + 355 * p.ddTransient) * drumRatio(p.ddTransientPitch));
    c.hitLength = p.ddTransientLength;
    c.hitWave = p.ddTransient === 5 ? 2 : p.ddTransient === 3 ? 5 : 0;
    c.hitNoise = p.ddTransient === 6 ? .97 : p.ddTransient === 4 ? .10 : .48;
  },
  start(i) {
    const p = this.p;
    this.phaseReset(0, p.ddPhaseC >= 91 ? 0 : 1, i, p.ddPhaseC >= 91 ? 0 : p.ddPhaseC / 360);
    this.phaseReset(1, 1, i, p.ddPhaseA);
    this.phaseReset(2, 1, i, p.ddPhaseB);
    if (p.ddNoiseReset) { this.seed = 61282773; this.otherSeed = 9127541; }
  },
  sample(t) {
    const p = this.p, c = this.c;
    const [chainBA, chainAB, parallel, feedback] = c.route;
    const aWave = p.ddWaveA ? p.ddWaveA - 1 : p.ddWaveAB;
    const bWave = p.ddWaveB ? p.ddWaveB - 1 : p.ddWaveAB;
    const fb = .31 * p.ddFeedback;
    const aPhase = this.phase[1] + (feedback === 1 ? fb * this.last[1] : 0);
    const bPhase = this.phase[2] + (feedback === 2 ? fb * this.last[2] : 0);
    let a, b;
    if (chainBA) {
      b = elWave(bWave, elFract(bPhase), this.steps[2]);
      a = elWave(aWave, elFract(aPhase + b * c.b), this.steps[1]);
    } else {
      a = elWave(aWave, elFract(aPhase), this.steps[1]);
      b = elWave(bWave, elFract(bPhase + (chainAB ? a * c.a : 0)), this.steps[2]);
    }
    this.last[1] = a; this.last[2] = b;
    const carrier = elWave(p.ddWaveC, elFract(this.phase[0] + (chainAB ? 0 : a * c.a)
      + (chainAB || parallel ? b * c.b : 0)), this.steps[0]);
    this.step(0); this.step(1); this.step(2);
    const body = elMix(carrier, elFold(carrier, p.ddFold, this.steps[0]), p.ddFoldMix)
      * p.ddBodyLevel * c.body;
    const direct = p.ddAlgorithm >= 4 ? b * c.b * .58 : 0;
    const noise = this.white(), other = this.otherWhite();
    const ring = p.ddNoiseRing ? carrier : 1;
    const flight = (other + 1) * .5 < c.grain ? noise : 0;
    const hit = p.ddTransient && t < c.hitLength
      ? elMix(elWave(c.hitWave, this.phase[3], c.hitStep), noise, c.hitNoise)
        * elEnv(t / c.hitLength) * p.ddTransientLevel : 0;
    this.step(3, c.hitStep);
    const air = (flight * p.ddNoiseLevel * ring + hit) * c.noise;
    const mid = this.filter(2, this.filter(0, air, c.high, Math.SQRT2, true), c.low, Math.SQRT2);
    this.side = p.ddNoiseStereo > 0
      ? .48 * p.ddNoiseStereo * this.filter(6, this.filter(4, other * (p.ddNoiseLevel + Math.abs(hit)) * c.noise,
        c.high, Math.SQRT2, true), c.low, Math.SQRT2) : 0;
    return drumDrive(body + direct + mid, p.ddSaturation);
  },
  done(t) {
    const p = this.p;
    return this.c.body === 0 && this.c.noise === 0 && t >= this.c.hitLength
      && (p.ddAlgorithm < 4 || this.c.b < 1e-4);
  },
};

// Operator ordering here is C, A, B1, B2. Each row gives the topological
// evaluation order, incoming modulation edges, the feedback operator, and Y.
const elFmToneRoutes = [
  [[1,3,2,0], [[1,2],[],[3],[]],1,1,false],
  [[1,3,2,0], [[1,2],[],[3],[]],3,2,false],
  [[1,3,2,0], [[1,3],[],[1,3],[]],1,2,true],
  [[3,2,1,0], [[1],[2],[3],[]],3,1,false],
  [[3,2,1,0], [[1],[2,3],[],[]],2,3,true],
  [[1,3,2,0], [[3],[],[1],[]],1,2,false],
  [[1,3,2,0], [[1,3],[],[1,3],[]],3,2,false],
  [[1,3,2,0], [[1],[],[],[]],1,2,true],
];
const elToneRatioSeries = [.25,.5,1,1.5,2,2.5,3,3.5,4,5,6,7,8,9,10,11,12,13,14,15,16];
const elToneHarmKeys = ["dtProfileC","dtProfileA","dtProfileB1","dtProfileB2"];
const elToneFbKeys = ["dtFeedbackC","dtFeedbackA","dtFeedbackB1","dtFeedbackB2"];
const elTonePhaseKeys = ["dtPhaseC","dtPhaseA","dtPhaseB1","dtPhaseB2"];
const elToneVelKeys = ["dtVelocityC","dtVelocityA","dtVelocityB1","dtVelocityB2"];
const elToneResetGroups = [[], [0,1,2,3], [0], [1,2,3], [1,3]];
const elToneTimeOffset = (base, offset, min, max) => offset < 0
  ? elMix(base, min, -offset) : elMix(base, max, offset);

function elToneEnvelope(t, release, delay, attack, decay, end, trig, attackCurve, decayCurve, initial = 0) {
  const time = t - delay;
  if (time < 0) return initial;
  if (time < attack) return elMix(initial, 1, elPower(time / Math.max(attack, .00001), attackCurve));
  const begin = trig ? delay + attack : release < 0 ? Infinity : Math.max(delay + attack, release);
  const amount = elClamp((t - begin) / decay, 0, 1);
  return elMix(1, end, elPower(amount, decayCurve));
}
const elDnTone = {
  update(t) {
    const p = this.p, c = this.c;
    c.route = elFmToneRoutes[p.dtAlgorithm];
    const combined = Math.round(p.dtRatioB / 127 * 440);
    const b1 = p.dtRatioB1 > 0 ? p.dtRatioB1 : elToneRatioSeries[Math.floor(combined / 21)];
    const b2 = p.dtRatioB2 > 0 ? p.dtRatioB2 : elToneRatioSeries[combined % 21];
    const detune = p.dtDetune <= 64 ? p.dtDetune * .105 : 6.72 + (p.dtDetune - 64) ** 2 * .019;
    this.steps[0] = elStep(this.hz * Math.max(.01, p.dtRatioC + p.dtOffsetC));
    this.steps[1] = elStep(this.hz * Math.max(.01, p.dtRatioA + p.dtOffsetA) * 2 ** (-detune / 1200));
    this.steps[2] = elStep(this.hz * Math.max(.01, b1 + p.dtOffsetB1));
    this.steps[3] = elStep(this.hz * Math.max(.01, b2 + p.dtOffsetB2) * 2 ** (detune / 1200));
    const b = p.dtLevelB;
    const b1Level = b <= 43 ? b / 43 : b <= 85 ? (85 - b) / 42 : (b - 85) / 42;
    const b2Level = elClamp((b - 43) / 42, 0, 1);
    c.gains ??= new Float64Array(4);
    c.vel ??= new Float64Array(4);
    c.operators ??= [
      [0,0,1,1,1,1,0,0,0], [0,0,1,1,1,1,0,0,0], [0,0,1,1,1,1,0,0,0],
    ];
    const a = c.operators[0], first = c.operators[1], second = c.operators[2];
    a[0]=p.dtDelayA; a[1]=p.dtAttackA; a[2]=p.dtDecayA; a[3]=p.dtEndA; a[4]=p.dtTrigA; a[5]=p.dtResetA; a[6]=p.dtCurveAA; a[7]=p.dtCurveAD;
    first[0]=p.dtDelayB; first[1]=elToneTimeOffset(p.dtAttackB,p.dtAttackB1,0,4); first[2]=elToneTimeOffset(p.dtDecayB,p.dtDecayB1,.003,7);
    first[3]=elBias(p.dtEndB,p.dtEndB1); first[4]=p.dtTrigB; first[5]=p.dtResetB; first[6]=p.dtCurveB1A; first[7]=p.dtCurveB1D;
    second[0]=p.dtDelayB; second[1]=elToneTimeOffset(p.dtAttackB,p.dtAttackB2,0,4); second[2]=elToneTimeOffset(p.dtDecayB,p.dtDecayB2,.003,7);
    second[3]=elBias(p.dtEndB,p.dtEndB2); second[4]=p.dtTrigB; second[5]=p.dtResetB; second[6]=p.dtCurveB2A; second[7]=p.dtCurveB2D;
    const note = 69 + 12 * Math.log2(Math.max(1, this.hz) / 440);
    c.gains[0] = 1;
    c.gains[1] = 1.55 * p.dtLevelA / 127 * elKeyRatio(note, p.dtTrackA);
    c.gains[2] = 1.55 * elBias(b1Level, p.dtLevelB1) * elKeyRatio(note, p.dtTrackB1);
    c.gains[3] = 1.55 * elBias(b2Level, p.dtLevelB2) * elKeyRatio(note, p.dtTrackB2);
    for (let i = 0; i < 4; i++) c.vel[i] = Math.max(0, 1 + p[elToneVelKeys[i]] * ((this.o.velocity ?? 1) - 1));
    if (!this.frames) {
      const recent = this.o.previous;
      if (recent) for (const op of c.operators) {
        if (!op[5]) op[8] = elToneEnvelope(recent.age, recent.release, op[0], op[1], op[2], op[3], op[4], op[6], op[7]);
      }
    }
    c.a = elToneEnvelope(t, this.release, a[0],a[1],a[2],a[3],a[4],a[6],a[7],a[8]);
    c.b1 = elToneEnvelope(t, this.release, first[0],first[1],first[2],first[3],first[4],first[6],first[7],first[8]);
    c.b2 = elToneEnvelope(t, this.release, second[0],second[1],second[2],second[3],second[4],second[6],second[7],second[8]);
  },
  start(i) {
    const group = elToneResetGroups[this.p.dtPhaseReset];
    for (let j = 0; j < 4; j++) this.phaseReset(j, group.includes(j) ? 1 : 0, i, this.p[elTonePhaseKeys[j]]);
  },
  sample() {
    const p = this.p, c = this.c;
    const [order, inputs, feedback, outputY, yEnvelope] = c.route;
    for (const op of order) {
      let mod = 0;
      for (const from of inputs[op]) {
        const env = from === 1 ? c.a : from === 2 ? c.b1 : c.b2;
        mod += this.values[from] * c.gains[from] * env * Math.min(1, .4 / (this.steps[from] * 5 + .012));
      }
      const fb = Math.min(.39, .31 * (p[elToneFbKeys[op]] + (op === feedback ? p.dtFeedback : 0)));
      const macro = op === 0 ? Math.min(0, p.dtHarm) / 26 : op === 1 || op === 2 ? Math.max(0, p.dtHarm) / 26 : 0;
      const profile = elClamp(macro + p[elToneHarmKeys[op]], -1, 1);
      const phase = elFract(this.phase[op] + mod + this.last[op] * fb);
      const value = elHarmonicShape(phase, this.steps[op], profile) * c.vel[op];
      this.values[op] = value;
      this.last[op] = value;
      this.step(op);
    }
    const env = outputY === 1 ? c.a : outputY === 2 ? c.b1 : c.b2;
    let y = this.values[outputY];
    if (yEnvelope) y *= env * Math.min(1, c.gains[outputY]);
    return .93 * elMix(this.values[0], y, (p.dtMix + 64) / 127);
  },
};
const elDigitone = [elSwarm, elWavetone, elDnDrum, elDnTone];
`;
