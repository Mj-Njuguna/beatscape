// Rhythm: drum onsets (kick, snare, hats) and a beat clock locked to the music's tempo.
//
// Onsets come from a small, fast FFT (about 21 ms of audio, so attacks stay sharp). Each drum band is
// log-compressed and compared with its own recent history (median + k * MAD), so quiet and loud songs
// both trigger. The beat tracker estimates tempo by autocorrelating the onset strength of the last eight
// seconds, finds the beat phase with a comb, and runs a clock that is nudged toward the music. Its beats
// land on the grid even when a kick is soft or missing (breakdowns, busy mixes), and it keeps count of
// the bar so changes can happen on the downbeat.

const HISTORY = 96;

/** Onset detection for one frequency band. */
export class BandOnset {
  private prev = 0;
  private hist = new Float32Array(HISTORY);
  private sorted = new Float32Array(HISTORY);
  private idx = 0;
  private filled = 0;
  private last = -Infinity;
  /** positive change in log energy this frame */
  flux = 0;
  /** flux relative to the threshold (>1 on an onset) */
  ratio = 0;

  constructor(private refractory: number) {}

  /**
   * `energy`: mean linear magnitude of the band; `k`: how far above the usual flux a hit must rise;
   * `floor`: the smallest jump in log energy that counts (about x1.35 at 0.3), so ripples never fire.
   */
  step(energy: number, t: number, k: number, floor = 0.3): boolean {
    const e = Math.log1p(energy * 1000);
    const flux = Math.max(0, e - this.prev);
    this.prev = e;
    let thr = floor;
    if (this.filled >= 16) {
      const n = this.filled;
      this.sorted.set(this.hist.subarray(0, n));
      const s = this.sorted.subarray(0, n).sort();
      const med = s[n >> 1];
      for (let i = 0; i < n; i++) this.sorted[i] = Math.abs(s[i] - med);
      const mad = this.sorted.subarray(0, n).sort()[n >> 1];
      thr = Math.max(floor, med + k * mad);
    }
    this.hist[this.idx] = flux;
    this.idx = (this.idx + 1) % HISTORY;
    this.filled = Math.min(HISTORY, this.filled + 1);
    this.flux = flux;
    this.ratio = flux / thr;
    const on = this.filled >= 16 && flux > thr && t - this.last >= this.refractory;
    if (on) this.last = t;
    return on;
  }

  reset(): void { this.prev = 0; this.idx = 0; this.filled = 0; this.last = -Infinity; this.flux = 0; this.ratio = 0; }
}

/** Sums of linear magnitude per drum band from a dB spectrum. */
export class DrumBands {
  private ranges: [number, number][];
  readonly energy = new Float32Array(3);
  /** kick 40–140 Hz, snare body and crack 1.2–5 kHz, hats 7–16 kHz */
  constructor(sampleRate: number, fftSize: number) {
    const bin = (hz: number) => Math.max(1, Math.min(fftSize / 2 - 1, Math.round(hz / (sampleRate / fftSize))));
    this.ranges = [[40, 140], [1200, 5000], [7000, 16000]].map(([a, b]) => [bin(a), Math.max(bin(a), bin(b))]);
  }
  measure(db: Float32Array): Float32Array {
    this.ranges.forEach(([a, b], i) => {
      let s = 0;
      for (let k = a; k <= b; k++) { const v = db[k]; if (v > -160) s += Math.pow(10, v / 20); }
      this.energy[i] = s / (b - a + 1);
    });
    return this.energy;
  }
}

const RATE = 100; // onset-strength samples per second
const SPAN = 800; // eight seconds of them
const MIN_BPM = 70, MAX_BPM = 180;

/**
 * `confidence`: correlation of the onset strength with itself one beat later (0..1; noise stays near 0).
 * `phaseConfidence`: how much the best beat comb stands out over the last four seconds (silence: ~1).
 */
export interface TempoEstimate { period: number; confidence: number; lastBeat: number; phaseConfidence: number }

/**
 * Tempo from onset strength sampled at RATE: autocorrelation over 70–180 BPM, weighted toward
 * ~120 BPM to settle half/double-tempo ambiguity, then the phase that best fits a comb of beats.
 * `x` is chronological; `endTime` is the time of its last sample.
 */
export function estimateTempo(x: Float32Array, endTime: number): TempoEstimate | null {
  const n = x.length;
  const minLag = Math.floor((RATE * 60) / MAX_BPM), maxLag = Math.ceil((RATE * 60) / MIN_BPM);
  if (n < maxLag * 3) return null;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  if (mean < 1e-4) return null;
  const acf = (lag: number) => {
    let s = 0;
    for (let i = lag; i < n; i++) s += (x[i] - mean) * (x[i - lag] - mean);
    return s / (n - lag);
  };
  const scores: number[] = [];
  let best = -Infinity, bestLag = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (RATE * 60) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.7) ** 2);
    const s = (acf(lag) + (2 * lag < n ? 0.5 * acf(2 * lag) : 0)) * prior;
    scores.push(s);
    if (s > best) { best = s; bestLag = lag; }
  }
  if (best <= 0) return null;
  const refine = (around: number, reach: number) => {
    let peak = around, pv = -Infinity;
    for (let l = around - reach; l <= around + reach; l++) { const v = acf(l); if (v > pv) { pv = v; peak = l; } }
    const a = acf(peak - 1), c = acf(peak + 1);
    const denom = a - 2 * pv + c;
    return peak + (denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0);
  };
  const lag = 4 * bestLag + 3 < n * 0.7 ? refine(4 * bestLag, 3) / 4 : refine(bestLag, 0);
  const variance = acf(0);
  const confidence = variance > 0 ? Math.max(0, acf(bestLag)) / variance : 0;
  // phase: which offset into the last beat-period lines up the most onset strength across the last 4 s
  const period = lag;
  const beats = Math.max(2, Math.floor((4 * RATE) / period));
  void scores;
  let bestOff = 0, bestSum = -Infinity, sumAll = 0, offs = 0;
  for (let off = 0; off < Math.ceil(period); off++) {
    let sum = 0;
    for (let k = 0; k < beats; k++) {
      const j = Math.round(n - 1 - off - k * period);
      if (j < 1) break;
      sum += x[j] + 0.5 * (x[j - 1] + x[j + 1 < n ? j + 1 : j]);
    }
    sumAll += sum; offs++;
    if (sum > bestSum) { bestSum = sum; bestOff = off; }
  }
  const phaseConfidence = bestSum / (sumAll / offs + 1e-9);
  return { period: period / RATE, confidence, lastBeat: endTime - bestOff / RATE, phaseConfidence };
}

export interface BeatTick { beat: boolean; phase: number; barBeat: number; locked: boolean; bpm: number | null }

/** A beat clock that locks onto the tempo and phase of the music and keeps time through gaps. */
export class BeatTracker {
  private buf = new Float32Array(SPAN);
  private linear = new Float32Array(SPAN);
  private lastBin = -1;
  private firstT: number | null = null;
  private lastAnalysis = 0;
  private period = 0.5;
  private nextBeat = Infinity;
  private beatIdx = 0;
  private lastBeatT = -Infinity;
  private weakFor = 0;
  private candidate = 0;
  private candidateHits = 0;
  private accent = new Float32Array(4);
  private down = 0;
  locked = false;

  /** onset strength for the frame at time t */
  add(t: number, strength: number): void {
    const bin = Math.floor(t * RATE);
    if (this.firstT === null) this.firstT = t;
    if (this.lastBin < 0 || bin - this.lastBin > SPAN) this.lastBin = bin - 1;
    for (let b = this.lastBin + 1; b <= bin; b++) this.buf[((b % SPAN) + SPAN) % SPAN] = 0;
    const slot = ((bin % SPAN) + SPAN) % SPAN;
    this.buf[slot] = Math.max(this.buf[slot], strength);
    this.lastBin = Math.max(this.lastBin, bin);
  }

  /** Accent for finding the downbeat: kicks count for it, snares (on 2 and 4) against it. */
  accentHit(t: number, amount: number): void {
    if (!this.locked) return;
    const idx = t - this.lastBeatT < this.period / 2 ? this.beatIdx : this.beatIdx + 1;
    this.accent[idx % 4] += amount;
  }

  step(t: number): BeatTick {
    if (this.firstT !== null && t - this.lastAnalysis >= 0.25 && t - this.firstT >= 3) {
      this.lastAnalysis = t;
      this.analyse(t);
    }
    let beat = false;
    if (this.locked && t >= this.nextBeat) {
      // a correction can pull the next beat to just after one that already fired: treat that as the same beat
      const tooSoon = t - this.lastBeatT < this.period * 0.5;
      while (this.nextBeat <= t) this.nextBeat += this.period;
      if (!tooSoon) beat = true;
    }
    if (beat) {
      this.beatIdx++;
      this.lastBeatT = t;
      if (this.beatIdx % 4 === 0) {
        // settle the downbeat on the accent pattern, then let old bars fade
        let best = 0;
        for (let i = 1; i < 4; i++) if (this.accent[i] > this.accent[best]) best = i;
        this.down = best;
        for (let i = 0; i < 4; i++) this.accent[i] *= 0.85;
      }
    }
    const phase = this.locked ? Math.min(1, Math.max(0, 1 - (this.nextBeat - t) / this.period)) : 0;
    return { beat, phase, barBeat: (((this.beatIdx - this.down) % 4) + 4) % 4, locked: this.locked, bpm: this.locked ? Math.round(60 / this.period) : null };
  }

  private analyse(t: number): void {
    const n = Math.min(SPAN, this.lastBin - Math.floor((this.firstT ?? t) * RATE) + 1);
    if (n < 300) return;
    for (let i = 0; i < n; i++) this.linear[i] = this.buf[(((this.lastBin - n + 1 + i) % SPAN) + SPAN) % SPAN];
    const est = estimateTempo(this.linear.subarray(0, n), this.lastBin / RATE);
    if (!est || est.confidence < (this.locked ? 0.12 : 0.2)) {
      this.weakFor += 0.25;
      if (this.weakFor > 3) this.locked = false; // lost the thread (a long break or free time)
      return;
    }
    this.weakFor = 0;
    const phaseOk = est.phaseConfidence > 2;
    if (!this.locked) {
      if (!phaseOk) return;
      this.period = est.period;
      this.nextBeat = est.lastBeat + this.period * Math.ceil((t - est.lastBeat) / this.period + 1e-6);
      this.locked = true;
      return;
    }
    // tempo: follow small drifts; a different tempo must be seen a few times before the clock jumps
    const rel = Math.abs(est.period - this.period) / this.period;
    if (rel < 0.06) { this.period += (est.period - this.period) * 0.2; this.candidateHits = 0; }
    else {
      if (Math.abs(est.period - this.candidate) / est.period < 0.04) this.candidateHits++;
      else { this.candidate = est.period; this.candidateHits = 1; }
      if (this.candidateHits >= 4) { this.period = est.period; this.candidateHits = 0; }
    }
    // phase: pull the next beat toward the measured grid, but only when the last seconds have a grid
    // to measure (in a breakdown the clock simply keeps going)
    if (!phaseOk) return;
    const predicted = this.nextBeat - this.period * Math.round((this.nextBeat - est.lastBeat) / this.period);
    let err = est.lastBeat - predicted;
    if (err > this.period / 2) err -= this.period;
    if (err < -this.period / 2) err += this.period;
    // a beat pulled into the past simply fires on the next frame (it is not skipped)
    this.nextBeat += err * 0.35;
  }

  reset(): void {
    this.buf.fill(0); this.lastBin = -1; this.firstT = null; this.lastAnalysis = 0; this.locked = false;
    this.nextBeat = Infinity; this.beatIdx = 0; this.lastBeatT = -Infinity; this.weakFor = 0; this.accent.fill(0); this.down = 0;
  }
}

export interface RhythmFrame { kick: boolean; snare: boolean; hat: boolean; kickRatio: number; snareRatio: number; hatRatio: number; tick: BeatTick }

/** Drum onsets plus the beat clock, fed once per animation frame. */
export class Rhythm {
  readonly drums: DrumBands;
  private kick = new BandOnset(0.18);
  private snare = new BandOnset(0.1);
  private hat = new BandOnset(0.06);
  readonly tracker = new BeatTracker();

  constructor(sampleRate: number, fftSize: number) { this.drums = new DrumBands(sampleRate, fftSize); }

  /** `sensitivity` 0..1: higher catches softer hits. */
  step(db: Float32Array, t: number, sensitivity: number): RhythmFrame {
    const [ek, es, eh] = this.drums.measure(db);
    const sens = Math.min(1, Math.max(0, sensitivity));
    const k = 3.4 - 2.4 * sens;
    const floor = 0.45 - 0.25 * sens;
    const kick = this.kick.step(ek, t, k, floor);
    const snare = this.snare.step(es, t, k, floor);
    const hat = this.hat.step(eh, t, k + 0.4, floor + 0.05);
    this.tracker.add(t, this.kick.flux + 0.6 * this.snare.flux + 0.25 * this.hat.flux);
    if (kick) this.tracker.accentHit(t, Math.min(3, this.kick.ratio));
    if (snare) this.tracker.accentHit(t, -0.7 * Math.min(3, this.snare.ratio));
    return { kick, snare, hat, kickRatio: this.kick.ratio, snareRatio: this.snare.ratio, hatRatio: this.hat.ratio, tick: this.tracker.step(t) };
  }

  reset(): void { this.kick.reset(); this.snare.reset(); this.hat.reset(); this.tracker.reset(); }
}
