import { describe, expect, it } from 'vitest';
import { emptyFrame } from '../src/audio/analysis';
import { RemoteGroove, upperBound } from '../src/audio/remote';
import { controlError, mayControl, parseAnalysis, parseNowPlaying } from '../src/audio/spotify';
import { sanitizeSession } from '../src/state/session';

/** Runs the groove for `seconds` at 60 fps from song position `from`, counting beats. */
function run(g: RemoteGroove, seconds: number, from = 0): number {
  const f = emptyFrame();
  let beats = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    g.fill(f, 1 / 60, from + t, 0.6);
    if (f.beat) beats++;
  }
  return beats;
}

describe('following Spotify on another device', () => {
  it('keeps a steady tempo without beat data, and stays quiet while paused', () => {
    const g = new RemoteGroove();
    g.setTrack('4uLU6hMCjMI75M1A2tKUQC', null);
    expect(g.tempo).toBeGreaterThanOrEqual(92);
    expect(g.tempo).toBeLessThanOrEqual(128);
    g.playing = true;
    const beats = run(g, 30);
    expect(Math.abs(beats - (g.tempo / 60) * 30)).toBeLessThanOrEqual(2);
    g.playing = false;
    expect(run(g, 10, 30)).toBe(0);
  });

  it('lands on Spotify’s own beats when it shares them', () => {
    const a = parseAnalysis({ track: { tempo: 120 }, beats: [0.5, 1.0, 1.5, 2.0, 2.5, 3.0].map((start) => ({ start })), segments: [{ start: 0, loudness_max: -8 }] })!;
    const g = new RemoteGroove();
    g.setTrack('x', a);
    g.playing = true;
    expect(g.synced).toBe(true);
    expect(run(g, 3.2)).toBe(6);
  });

  it('parses the player answer with its device', () => {
    const np = parseNowPlaying({ is_playing: true, progress_ms: 1000, device: { name: 'Kitchen speaker' }, item: { id: 'abc', name: 'Song', duration_ms: 2000, artists: [{ name: 'Artist' }] } });
    expect(np?.device).toBe('Kitchen speaker');
    expect(np?.id).toBe('abc');
  });

  it('finds positions in sorted beat lists', () => {
    const b = Float32Array.from([1, 2, 3]);
    expect(upperBound(b, 0)).toBe(0);
    expect(upperBound(b, 2)).toBe(2);
    expect(upperBound(b, 9)).toBe(3);
  });
});

describe('session kept across reloads', () => {
  it('keeps only known values', () => {
    expect(sanitizeSession({ screen: 'visual', source: 'spotify', npOpen: true })).toEqual({ screen: 'visual', source: 'spotify', npOpen: true });
    expect(sanitizeSession({ screen: 'x', source: 'radio', npOpen: 'yes' })).toEqual({ screen: 'home', source: null, npOpen: false });
    expect(sanitizeSession(null)).toEqual({ screen: 'home', source: null, npOpen: false });
  });
});

describe('Spotify playback controls', () => {
  it('tells apart the refusals a person can act on', () => {
    expect(controlError(403, '{"error":{"status":403,"message":"Player command failed: Premium required","reason":"PREMIUM_REQUIRED"}}')).toBe('premium');
    expect(controlError(401, '{"error":{"status":401,"message":"Permissions missing"}}')).toBe('scope');
    expect(controlError(403, '{"error":{"message":"Insufficient client scope"}}')).toBe('scope');
    expect(controlError(404, '{"error":{"reason":"NO_ACTIVE_DEVICE"}}')).toBe('nodevice');
    expect(controlError(502, '')).toBe('error');
  });
  it('knows when the sign-in lacks the control permission', () => {
    localStorage.setItem('beatscape.spotify.v1', JSON.stringify({ access: 'a', refresh: 'r', expires: Date.now() + 1e6, clientId: 'c' }));
    expect(mayControl()).toBe(false);
    localStorage.setItem('beatscape.spotify.v1', JSON.stringify({ access: 'a', refresh: 'r', expires: Date.now() + 1e6, clientId: 'c', scope: 'user-read-playback-state user-modify-playback-state' }));
    expect(mayControl()).toBe(true);
    localStorage.removeItem('beatscape.spotify.v1');
  });
});
