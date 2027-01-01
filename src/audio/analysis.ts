// Pure audio-analysis building blocks. No Web Audio here so everything is unit-testable.

export const N_BANDS = 64;

export interface AudioFrame {
  /** seconds since start */
  t: number;
  /** seconds since previous frame */
  dt: number;
  /** 0..1 per log-spaced band, after auto-gain and smoothing */
  bands: Float32Array;
  /** time-domain samples, -1..1, left (or mono) */
  wave: Float32Array;
  /** time-domain samples, -1..1, right channel */
  waveR: Float32Array;
  bass: number;
  mid: number;
  treble: number;
  /** overall loudness 0..1 */
  energy: number;
  /** true on the frame a beat is detected */
  beat: boolean;
  /** 1 at a beat, decays toward 0 */
  pulse: number;
  bpm: number | null;
  /** false while nothing is playing */
  active: boolean;
  /** drum envelopes 0..1: jump on each hit, then fade (kick slowest, hats fastest) */
  kick: number;
  snare: number;
  hat: number;
  /** 0..1 through the current beat (0 on the beat); 0 while the beat clock is not locked */
  phase: number;
  /** position in the bar, 0 = downbeat .. 3 */
  barBeat: number;
  /** the beat clock has locked onto the music's tempo */
  locked: boolean;
}

export function emptyFrame(waveSize = 1024): AudioFrame {
  return {
    t: 0, dt: 0, bands: new Float32Array(N_BANDS), wave: new Float32Array(waveSize), waveR: new Float32Array(waveSize),
    bass: 0, mid: 0, treble: 0, energy: 0, beat: false, pulse: 0, bpm: null, active: false,
    kick: 0, snare: 0, hat: 0, phase: 0, barBeat: 0, locked: false,
  };
}

export function cloneFrame(f: AudioFrame): AudioFrame {
  return { ...f, bands: f.bands.slice(), wave: f.wave.slice(), waveR: f.waveR.slice() };
}

/** Maps FFT bins to `n` log-spaced bands between fMin and fMax. Returns [firstBin, lastBin] inclusive per band. */
export function makeBandMap(sampleRate: number, fftSize: number, n = N_BANDS, fMin = 30, fMax = 16000): Array<[number, number]> {
  const binHz = sampleRate / fftSize;
  const maxBin = fftSize / 2 - 1;
  const map: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const lo = fMin * Math.pow(fMax / fMin, i / n);
    const hi = fMin * Math.pow(fMax / fMin, (i + 1) / n);
    // low bands can be narrower than one bin: they simply share bins with their neighbours
    let a = Math.min(maxBin, Math.max(1, Math.floor(lo / binHz)));
    if (map.length) a = Math.max(a, map[map.length - 1][0]);
    const b = Math.min(maxBin, Math.max(a, Math.ceil(hi / binHz) - 1));
    map.push([a, b]);
  }
  return map;
}

/** Mean linear magnitude per band from dB spectrum (AnalyserNode.getFloatFrequencyData). */
export function bandsFromDb(db: Float32Array, map: Array<[number, number]>, out: Float32Array): Float32Array {
  for (let i = 0; i < map.length; i++) {
    const [a, b] = map[i];
    let s = 0;
    for (let k = a; k <= b; k++) {
      const v = db[k];
      s += v > -160 ? Math.pow(10, v / 20) : 0;
    }
    out[i] = s / (b - a + 1);
  }
  return out;
}

/** Follows the loudest recent value with a slow release so quiet and loud tracks both fill the range. */
export class AutoGain {
  private peak = 1e-4;
  constructor(private release = 0.996, private floor = 1e-4) {}
  normalise(v: number): number {
    this.peak = Math.max(v, this.peak * this.release, this.floor);
    return Math.min(1, v / this.peak);
  }
  get level(): number { return this.peak; }
  reset(): void { this.peak = this.floor; }
}

/** Asymmetric smoothing: fast attack, slower release. smoothing 0..1 (0 = raw). */
export function smoothInto(prev: Float32Array, target: Float32Array, smoothing: number): void {
  const attack = 1 - 0.55 * smoothing;
  const release = 1 - 0.93 * smoothing;
  for (let i = 0; i < prev.length; i++) {
    const t = target[i];
    const p = prev[i];
    prev[i] = p + (t - p) * (t > p ? attack : release);
  }
}

/**
 * Beat detector using spectral flux on the low bands with an adaptive threshold
 * (mean + k * stddev of recent flux). sensitivity 0..1 maps to k 2.2 .. 0.6.
 */
export class BeatDetector {
  private prev: Float32Array | null = null;
  private hist: number[] = [];
  private lastBeat = -Infinity;
  constructor(public sensitivity = 0.5, private historyLen = 43, private minInterval = 0.26, private lowBands = 10) {}

  /** `bands` are raw (un-normalised) band magnitudes; `t` in seconds. */
  step(bands: Float32Array, t: number): boolean {
    const n = Math.min(this.lowBands, bands.length);
    let flux = 0;
    let level = 0;
    if (this.prev) {
      for (let i = 0; i < n; i++) {
        const d = bands[i] - this.prev[i];
        if (d > 0) flux += d;
        level += bands[i];
      }
    }
    if (!this.prev) this.prev = new Float32Array(n);
    for (let i = 0; i < n; i++) this.prev[i] = bands[i];

    const h = this.hist;
    let mean = 0;
    for (const v of h) mean += v;
    mean = h.length ? mean / h.length : 0;
    let varc = 0;
    for (const v of h) varc += (v - mean) * (v - mean);
    const std = h.length ? Math.sqrt(varc / h.length) : 0;
    h.push(flux);
    if (h.length > this.historyLen) h.shift();

    const k = 2.2 - 1.6 * Math.min(1, Math.max(0, this.sensitivity));
    const isBeat = h.length >= 8 && level > 1e-4 && flux > mean + k * std && flux > mean * 1.3 && t - this.lastBeat >= this.minInterval;
    if (isBeat) this.lastBeat = t;
    return isBeat;
  }

  reset(): void { this.prev = null; this.hist = []; this.lastBeat = -Infinity; }
}

/** Estimates tempo from recent beat times: median inter-beat interval folded into 70..180 BPM. */
export class BpmEstimator {
  private beats: number[] = [];
  constructor(private window = 10) {}
  addBeat(t: number): void {
    this.beats.push(t);
    while (this.beats.length && t - this.beats[0] > this.window) this.beats.shift();
  }
  get bpm(): number | null {
    if (this.beats.length < 5) return null;
    const iv: number[] = [];
    for (let i = 1; i < this.beats.length; i++) iv.push(this.beats[i] - this.beats[i - 1]);
    iv.sort((a, b) => a - b);
    const med = iv[Math.floor(iv.length / 2)];
    if (med <= 0) return null;
    let bpm = 60 / med;
    while (bpm < 70) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    return Math.round(bpm);
  }
  reset(): void { this.beats = []; }
}

/** Holds recent frames so visuals can be shown later, matching speaker latency (e.g. Bluetooth). */
export class FrameDelay {
  private q: AudioFrame[] = [];
  push(f: AudioFrame): void { this.q.push(cloneFrame(f)); }
  /** Returns the newest frame at least `delayMs` old; beats skipped while catching up are carried forward. */
  take(now: number, delayMs: number): AudioFrame | null {
    if (!this.q.length) return null;
    if (delayMs <= 0) { const last = this.q[this.q.length - 1]; this.q = []; return last; }
    const cutoff = now - delayMs / 1000;
    let missedBeat = false;
    while (this.q.length > 1 && this.q[1].t <= cutoff) missedBeat = this.q.shift()!.beat || missedBeat;
    const f = this.q[0];
    if (f.t > cutoff) return null;
    this.q.shift();
    if (missedBeat) f.beat = true;
    return f;
  }
  clear(): void { this.q = []; }
}

export function average(a: Float32Array, from: number, to: number): number {
  let s = 0;
  const end = Math.min(to, a.length);
  for (let i = from; i < end; i++) s += a[i];
  return end > from ? s / (end - from) : 0;
}
