import type { AudioFrame } from './analysis';
import type { Analysis } from './spotify';

/** Index of the first value greater than `x` in a sorted array. */
export function upperBound(a: Float32Array, x: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const gauss = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

/**
 * Visuals for music playing on another device. No audio reaches this browser, so this builds the
 * frame a real analysis would: a kick on every beat, snare on 2 and 4, hats on the off-beats and a
 * slowly changing pad, following the song's position, play and pause. With Spotify's beat data
 * (only some apps still get it) the beats land exactly; otherwise it keeps a steady tempo per song.
 */
export class RemoteGroove {
  playing = false;
  private bpm = 112;
  private analysis: Analysis | null = null;
  private seed = 0;
  private pos = 0;
  private beatIdx = -1;
  private needsSeek = true;
  private beatNo = 0;
  private sinceBeat = 9;
  private level = 0;
  private t = 0;

  get tempo(): number { return this.bpm; }
  get synced(): boolean { return this.analysis !== null; }

  setTrack(id: string | null, analysis: Analysis | null): void {
    this.analysis = analysis;
    this.seed = hash(id ?? '');
    // without beat data: a plausible, steady tempo that differs from song to song
    this.bpm = analysis?.tempo ?? 92 + (this.seed % 37);
    this.beatIdx = -1;
    this.needsSeek = true;
  }

  /** `position`: seconds into the song, or null when unknown. */
  fill(f: AudioFrame, dt: number, position: number | null, sensitivity: number): void {
    this.t += dt;
    this.level += ((this.playing ? 1 : 0) - this.level) * Math.min(1, dt * (this.playing ? 3 : 1.2));
    const pos = position ?? this.pos + (this.playing ? dt : 0);
    const jumped = Math.abs(pos - this.pos - (this.playing ? dt : 0)) > 0.75; // a seek or a new song
    let beat = false;
    if (this.playing) {
      if (this.analysis) {
        const b = this.analysis.beats;
        if (jumped || this.needsSeek) { this.beatIdx = upperBound(b, pos) - 1; this.needsSeek = false; }
        else while (this.beatIdx + 1 < b.length && b[this.beatIdx + 1] <= pos) { this.beatIdx++; beat = true; }
      } else {
        const period = 60 / this.bpm;
        beat = !jumped && Math.floor(pos / period) > Math.floor(this.pos / period);
      }
    }
    this.pos = pos;
    if (beat) { this.sinceBeat = 0; this.beatNo++; } else this.sinceBeat += dt;

    const period = 60 / this.bpm;
    const kick = Math.exp(-this.sinceBeat * 7);
    const snare = this.beatNo % 2 === 1 ? Math.exp(-this.sinceBeat * 9) * 0.85 : 0;
    const half = this.sinceBeat % (period / 2);
    const hat = Math.exp(-half * 28) * 0.55;
    let loud = 0.78 + 0.18 * Math.sin(pos * 0.13 + this.seed);
    if (this.analysis?.segLoud.length) {
      const i = Math.max(0, upperBound(this.analysis.segStart, pos) - 1);
      loud = 0.35 + 0.65 * this.analysis.segLoud[i];
    }
    const bar = Math.floor(this.beatNo / 4);
    const gain = loud * this.level * (0.7 + 0.6 * sensitivity);
    const n = f.bands.length;
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      const pad = 0.28 + 0.2 * Math.sin(i * 0.31 + bar * 1.7 + (this.seed % 97) + this.t * 0.6);
      const v = (kick * gauss(x, 0.05, 0.08) + snare * 0.7 * gauss(x, 0.42, 0.16) + hat * gauss(x, 0.82, 0.1) + pad * 0.6 * gauss(x, 0.3, 0.25)) * gain;
      const cur = f.bands[i];
      f.bands[i] = cur + (Math.min(1, v) - cur) * (v > cur ? 0.6 : 0.18);
    }
    const avg = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += f.bands[i]; return s / (b - a); };
    f.bass = avg(0, 10); f.mid = avg(10, 40); f.treble = avg(40, n);
    f.energy = Math.min(1, gain * (0.55 + 0.45 * kick));
    f.beat = beat && this.level > 0.3;
    f.pulse = f.beat ? 1 : Math.max(0, f.pulse - dt * 3.2);
    f.bpm = this.bpm;
    // a wave for the oscilloscope-style scenes: a thump on the kick over a slow tone
    for (let j = 0; j < f.wave.length; j++) {
      const w = gain * (0.55 * kick * Math.sin(j * 0.045 + this.t * 20) + 0.2 * Math.sin(j * 0.011 + this.t * 3));
      f.wave[j] = w;
      f.waveR[j] = w * 0.9 + 0.1 * gain * Math.sin(j * 0.07 + this.t * 5);
    }
    f.active = this.level > 0.05;
    // the generated groove knows its own drums and grid exactly
    f.kick = kick * this.level;
    f.snare = snare * this.level;
    f.hat = hat * this.level;
    f.phase = this.playing ? Math.min(1, this.sinceBeat / period) : 0;
    f.barBeat = this.beatNo % 4;
    f.locked = this.playing;
  }
}
