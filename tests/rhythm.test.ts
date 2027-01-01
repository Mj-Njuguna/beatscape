import { describe, expect, it } from 'vitest';
import { BandOnset, BeatTracker } from '../src/audio/rhythm';

/**
 * Feeds the tracker 60 fps frames for `seconds`. `hits(t)` gives the onset strength of the frame at t.
 * Returns the times of the beats it emitted and its last tick.
 */
function drive(tr: BeatTracker, seconds: number, hits: (t: number, dt: number) => number, start = 0) {
  const beats: number[] = [];
  let tick = tr.step(start);
  for (let t = start; t < start + seconds; t += 1 / 60) {
    tr.add(t, hits(t, 1 / 60));
    tick = tr.step(t);
    if (tick.beat) beats.push(t);
  }
  return { beats, tick };
}

/** A drum hit lands in the frame that contains time `at` (beats at `period`, with `offset`). */
const grid = (period: number, offset = 0, strength = 1, skip: (i: number) => boolean = () => false) => (t: number, dt: number) => {
  const i = Math.round((t - offset) / period);
  const at = offset + i * period;
  return at >= 0 && at > t - dt && at <= t && !skip(i) ? strength : 0.02;
};

/** distance from each beat to the nearest true beat, in seconds */
const errors = (beats: number[], period: number, offset: number) => beats.map((b) => {
  const d = (((b - offset) % period) + period) % period;
  return Math.min(d, period - d);
});

describe('beat tracker', () => {
  it('locks onto 120 BPM and lands beats on the grid', () => {
    const tr = new BeatTracker();
    const { beats, tick } = drive(tr, 16, grid(0.5, 0.13));
    expect(tick.locked).toBe(true);
    expect(tick.bpm).toBe(120);
    const late = beats.filter((b) => b > 10);
    expect(late.length).toBeGreaterThanOrEqual(11);
    // within about one frame of the true beat
    expect(Math.max(...errors(late, 0.5, 0.13))).toBeLessThan(0.025);
  });

  it('measures tempo precisely (122 BPM reads 122, not 120 or 121)', () => {
    const tr = new BeatTracker();
    const { tick } = drive(tr, 14, grid(60 / 122, 0.2));
    expect(tick.bpm).toBe(122);
  });

  it('fires every beat, evenly spaced, with none skipped or doubled', () => {
    const p = 60 / 122;
    const tr = new BeatTracker();
    const jitter = (t: number, dt: number) => grid(p, 0.1)(t + Math.sin(t * 7) * 0.008, dt); // hits a little loose
    const { beats } = drive(tr, 30, jitter);
    const iv = beats.slice(1).map((b, i) => b - beats[i]).filter((_, i) => beats[i] > 8);
    expect(Math.max(...iv)).toBeLessThan(p * 1.3);
    expect(Math.min(...iv)).toBeGreaterThan(p * 0.7);
  });

  it('prefers the beat over half or double time (128 BPM with a stronger 2 and 4)', () => {
    const p = 60 / 128;
    const tr = new BeatTracker();
    const backbeat = (t: number, dt: number) => grid(p)(t, dt) * (Math.round(t / p) % 2 ? 1.6 : 1);
    const { tick } = drive(tr, 16, backbeat);
    expect(tick.bpm).toBe(128);
  });

  it('keeps time through missing kicks and a four-second breakdown', () => {
    const tr = new BeatTracker();
    drive(tr, 12, grid(0.5, 0.05, 1, (i) => i % 7 === 3)); // every seventh kick is missing
    const gap = drive(tr, 4, () => 0.02, 12);
    expect(gap.tick.locked).toBe(true);
    expect(gap.beats.length).toBeGreaterThanOrEqual(7);
    expect(Math.max(...errors(gap.beats, 0.5, 0.05))).toBeLessThan(0.03);
  });

  it('follows a tempo change', () => {
    const tr = new BeatTracker();
    drive(tr, 12, grid(0.5));
    const { tick } = drive(tr, 14, grid(60 / 100, 12), 12);
    expect(tick.bpm).toBe(100);
  });

  it('does not invent a beat from noise', () => {
    const tr = new BeatTracker();
    let seed = 7;
    const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 0.3; };
    const { tick } = drive(tr, 12, noise);
    expect(tick.locked).toBe(false);
  });
});

describe('drum onsets', () => {
  it('fires on hits against a steady background, not on the background', () => {
    const on = new BandOnset(0.1);
    let fired = 0, falseHits = 0;
    for (let f = 0; f < 600; f++) {
      const t = f / 60;
      const hit = f % 30 === 0; // two hits a second
      const energy = 0.004 + (hit ? 0.05 : 0) + 0.0005 * Math.sin(f);
      if (on.step(energy, t, 2)) { if (hit) fired++; else falseHits++; }
    }
    expect(fired).toBeGreaterThanOrEqual(18);
    expect(falseHits).toBe(0);
  });
});
