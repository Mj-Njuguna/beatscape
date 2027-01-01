import { describe, expect, it } from 'vitest';
import { parseFlac, parseId3, smartQuotes, titleFromFileName } from '../src/audio/metadata';
import { parseNowPlaying, validClientId } from '../src/audio/spotify';

describe('Spotify now playing', () => {
  it('maps a track, its progress and artwork at two sizes', () => {
    const np = parseNowPlaying({
      is_playing: true,
      progress_ms: 61_000,
      item: { name: 'Love Nwantiti', duration_ms: 145_000, artists: [{ name: 'CKay' }, { name: 'Joeboy' }], album: { name: 'CKay the First', images: [{ url: 'big', width: 640 }, { url: 'mid', width: 300 }, { url: 'small', width: 64 }] } },
    });
    expect(np).toEqual({ title: 'Love Nwantiti', artist: 'CKay, Joeboy', album: 'CKay the First', art: 'mid', artLarge: 'big', playing: true, progressMs: 61_000, durationMs: 145_000, id: null, device: '' });
  });
  it('handles podcasts and nothing playing', () => {
    expect(parseNowPlaying({ item: { name: 'Episode 12', show: { name: 'The Show', images: [] } } })?.artist).toBe('The Show');
    expect(parseNowPlaying(null)).toBeNull();
    expect(parseNowPlaying({ is_playing: false, item: null })).toBeNull();
  });
  it('validates client IDs', () => {
    expect(validClientId('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(validClientId('not-an-id')).toBe(false);
  });
});

const enc = new TextEncoder();
const synchsafe = (n: number) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
const be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

function id3(version: 3 | 4, frames: [string, number[]][]): Uint8Array {
  const body: number[] = [];
  for (const [id, data] of frames) body.push(...enc.encode(id), ...(version === 4 ? synchsafe(data.length) : be(data.length)), 0, 0, ...data);
  return new Uint8Array([0x49, 0x44, 0x33, version, 0, 0, ...synchsafe(body.length + 20), ...body, ...new Array(20).fill(0)]);
}
const textFrame = (s: string) => [3, ...enc.encode(s)];
const utf16Frame = (s: string) => {
  const out = [1, 0xff, 0xfe];
  for (const ch of s) { const c = ch.charCodeAt(0); out.push(c & 255, c >> 8); }
  return out;
};

describe('parseId3', () => {
  it('reads UTF-8 title, artist and album from ID3v2.4', () => {
    const t = parseId3(id3(4, [['TIT2', textFrame('Last Last')], ['TPE1', textFrame('Burna Boy')], ['TALB', textFrame('Love, Damini')]]));
    expect(t).toEqual({ title: 'Last Last', artist: 'Burna Boy', album: 'Love, Damini' });
  });

  it('reads UTF-16 frames from ID3v2.3', () => {
    const t = parseId3(id3(3, [['TIT2', utf16Frame('Mañana')], ['TPE1', utf16Frame('Sauti Sol')]]));
    expect(t?.title).toBe('Mañana');
    expect(t?.artist).toBe('Sauti Sol');
  });

  it('extracts embedded cover art', () => {
    const img = new Array(200).fill(7);
    const apic = [0, ...enc.encode('image/png'), 0, 3, ...enc.encode('cover'), 0, ...img];
    const t = parseId3(id3(3, [['APIC', apic]]));
    expect(t?.picture?.mime).toBe('image/png');
    expect(t?.picture?.data.length).toBe(200);
  });

  it('ignores files without ID3', () => {
    expect(parseId3(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))).toBeNull();
  });
});

describe('parseFlac', () => {
  it('reads Vorbis comments', () => {
    const vendor = enc.encode('ref');
    const comments = ['TITLE=Unavailable', 'ARTIST=Davido'].map((c) => enc.encode(c));
    const vc = [...le(vendor.length), ...vendor, ...le(comments.length), ...comments.flatMap((c) => [...le(c.length), ...c])];
    const buf = new Uint8Array([...enc.encode('fLaC'), 0x80 | 4, (vc.length >> 16) & 255, (vc.length >> 8) & 255, vc.length & 255, ...vc]);
    expect(parseFlac(buf)).toEqual({ title: 'Unavailable', artist: 'Davido' });
  });
});

describe('titleFromFileName', () => {
  it('splits artist and title and drops track numbers and underscores', () => {
    expect(titleFromFileName('03 - Burna_Boy - Last Last.mp3')).toEqual({ artist: 'Burna Boy', title: 'Last Last' });
    expect(titleFromFileName('07. Midnight City.flac')).toEqual({ artist: '', title: 'Midnight City' });
    expect(titleFromFileName('Sauti Sol – Suzanna.m4a')).toEqual({ artist: 'Sauti Sol', title: 'Suzanna' });
  });
  it('keeps titles that merely start with a number', () => {
    expect(titleFromFileName('1999.mp3').title).toBe('1999');
  });
});

describe('smartQuotes', () => {
  it('curls quotes and apostrophes', () => {
    expect(smartQuotes(`Don't say "never"`)).toBe('Don’t say “never”');
  });
});
