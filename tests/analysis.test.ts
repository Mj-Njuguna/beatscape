import { describe, expect, it } from 'vitest';
import { AutoGain, BeatDetector, BpmEstimator, FrameDelay, N_BANDS, bandsFromDb, emptyFrame, makeBandMap } from '../src/audio/analysis';

describe('makeBandMap', () => {
  const map = makeBandMap(48000, 4096);

  it('produces one entry per band', () => {
    expect(map).toHaveLength(N_BANDS);
  });

  it('stays inside the FFT and is ordered low to high', () => {
    for (let i = 0; i < map.length; i++) {
      const [a, b] = map[i];
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(2048);
      expect(b).toBeGreaterThanOrEqual(a);
      if (i > 0) expect(a).toBeGreaterThanOrEqual(map[i - 1][0]);
    }
  });

  it('reaches close to the top frequency', () => {
    const topHz = (map[map.length - 1][1] * 48000) / 4096;
    expect(topHz).toBeGreaterThan(14000);
  });
});

describe('bandsFromDb', () => {
  it('converts decibels to linear magnitude and ignores silence', () => {
    const db = new Float32Array(16).fill(-Infinity);
    db[2] = 0; // 1.0 linear
    db[3] = -20; // 0.1 linear
    const out = bandsFromDb(db, [[2, 3], [5, 6]], new Float32Array(2));
    expect(out[0]).toBeCloseTo(0.55, 5);
    expect(out[1]).toBe(0);
  });
});

describe('AutoGain', () => {
  it('normalises to the recent peak and slowly forgets it', () => {
    const g = new AutoGain(0.5);
    expect(g.normalise(2)).toBe(1);
    expect(g.normalise(1)).toBe(1); // peak decayed to 1
    expect(g.normalise(0.25)).toBeCloseTo(0.5, 5);
  });
});

/** Synthesise band frames: steady noise floor with a kick every `period` seconds. */
function runKicks(bpm: number, seconds: number, fps = 60) {
  const det = new BeatDetector(0.5);
  const est = new BpmEstimator();
  const period = 60 / bpm;
  const bands = new Float32Array(N_BANDS);
  let beats = 0;
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps;
    const phase = t % period;
    const kick = Math.exp(-phase * 25);
    for (let b = 0; b < N_BANDS; b++) bands[b] = 0.05 + (b < 10 ? kick : 0) + Math.random() * 0.01;
    if (det.step(bands, t)) { beats++; est.addBeat(t); }
  }
  return { beats, bpm: est.bpm };
}

describe('BeatDetector + BpmEstimator', () => {
  it('finds each kick at 120 BPM and estimates the tempo', () => {
    const { beats, bpm } = runKicks(120, 10);
    expect(beats).toBeGreaterThanOrEqual(17); // ~20 kicks, allow warm-up
    expect(beats).toBeLessThanOrEqual(21);
    expect(bpm).not.toBeNull();
    expect(Math.abs((bpm ?? 0) - 120)).toBeLessThanOrEqual(3);
  });

  it('works at a faster tempo', () => {
    const { bpm } = runKicks(150, 10);
    expect(Math.abs((bpm ?? 0) - 150)).toBeLessThanOrEqual(4);
  });

  it('stays quiet on silence and on a steady tone', () => {
    const det = new BeatDetector(1);
    const silent = new Float32Array(N_BANDS);
    const tone = new Float32Array(N_BANDS).fill(0.3);
    let beats = 0;
    for (let i = 0; i < 600; i++) if (det.step(i < 300 ? silent : tone, i / 60)) beats++;
    expect(beats).toBeLessThanOrEqual(1); // at most the one onset when the tone starts
  });

  it('folds tempo into a musical range', () => {
    const est = new BpmEstimator();
    for (let i = 0; i < 8; i++) est.addBeat(i * 1.2); // 50 BPM
    expect(est.bpm).toBe(100);
  });
});

describe('FrameDelay', () => {
  it('returns frames only once they are old enough and carries skipped beats', () => {
    const d = new FrameDelay();
    const mk = (t: number, beat = false) => ({ ...emptyFrame(8), t, beat });
    d.push(mk(0.0));
    d.push(mk(0.05, true));
    d.push(mk(0.1));
    d.push(mk(0.15));
    expect(d.take(0.15, 200)).toBeNull(); // nothing is 200 ms old yet
    const f = d.take(0.32, 200); // cutoff 0.12 -> newest eligible is t=0.1, beat at 0.05 skipped
    expect(f?.t).toBeCloseTo(0.1);
    expect(f?.beat).toBe(true);
  });

  it('passes the newest frame straight through with no delay', () => {
    const d = new FrameDelay();
    d.push({ ...emptyFrame(8), t: 1 });
    d.push({ ...emptyFrame(8), t: 2 });
    expect(d.take(2, 0)?.t).toBe(2);
  });
});
