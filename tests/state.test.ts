import { beforeEach, describe, expect, it } from 'vitest';
import { exportPresets, importPresets, loadPresets, mergePresets, savePresets, upsertPreset } from '../src/state/presets';
import { DEFAULTS, loadSettings, sanitize, saveSettings } from '../src/state/settings';

beforeEach(() => localStorage.clear());

describe('settings', () => {
  it('falls back to defaults when nothing is stored', () => {
    expect(loadSettings()).toEqual(DEFAULTS);
  });

  it('round-trips through localStorage', () => {
    const s = { ...DEFAULTS, scene: 'tunnel', palette: 'ember', sensitivity: 0.9, sceneParams: { tunnel: { segments: 20, twist: 0.1 } } };
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
  });

  it('survives corrupt storage', () => {
    localStorage.setItem('beatscape.settings.v1', '{not json');
    expect(loadSettings()).toEqual(DEFAULTS);
  });

  it('clamps and rejects bad values', () => {
    const s = sanitize({
      sensitivity: 5, smoothing: -1, delayMs: 99999, autoCycle: 'sometimes', glow: 'bright',
      customPalette: { colors: ['#123456', 'red', '#ABCDEF'], background: 'nope' },
      sceneParams: { halo: { bars: 32, evil: { nested: true }, spin: Infinity } },
    });
    expect(s.sensitivity).toBe(1);
    expect(s.smoothing).toBe(0);
    expect(s.delayMs).toBe(1000);
    expect(s.autoCycle).toBe('off');
    expect(s.glow).toBe(DEFAULTS.glow);
    expect(s.customPalette.colors).toEqual(['#123456', DEFAULTS.customPalette.colors[1], '#abcdef']);
    expect(s.customPalette.background).toBe(DEFAULTS.customPalette.background);
    expect(s.sceneParams.halo).toEqual({ bars: 32 });
  });
});

describe('presets', () => {
  it('saves newest first and replaces same names', () => {
    let list = upsertPreset([], 'Night drive', { ...DEFAULTS, palette: 'congo' });
    list = upsertPreset(list, 'Party', DEFAULTS);
    list = upsertPreset(list, 'night DRIVE', { ...DEFAULTS, palette: 'ember' });
    expect(list.map((p) => p.name)).toEqual(['night DRIVE', 'Party']);
    expect(list[0].settings.palette).toBe('ember');
  });

  it('ignores empty names', () => {
    expect(upsertPreset([], '   ', DEFAULTS)).toEqual([]);
  });

  it('persists to localStorage', () => {
    savePresets(upsertPreset([], 'Kept', DEFAULTS));
    expect(loadPresets().map((p) => p.name)).toEqual(['Kept']);
  });

  it('exports and imports a file', () => {
    const list = upsertPreset([], 'Shared', { ...DEFAULTS, scene: 'nebula' });
    const back = importPresets(exportPresets(list));
    expect(back).toHaveLength(1);
    expect(back[0].settings.scene).toBe('nebula');
  });

  it('rejects files that are not presets, with a readable message', () => {
    expect(() => importPresets('nope')).toThrow('not valid JSON');
    expect(() => importPresets('{"hello":1}')).toThrow('not a beatscape presets file');
    expect(() => importPresets('{"format":"beatscape-presets","presets":[{"name":""}]}')).toThrow('No presets');
  });

  it('merges with imported presets winning name clashes', () => {
    const a = upsertPreset([], 'One', { ...DEFAULTS, palette: 'mono' });
    const b = upsertPreset([], 'one', { ...DEFAULTS, palette: 'aurora' });
    const merged = mergePresets(a, b);
    expect(merged).toHaveLength(1);
    expect(merged[0].settings.palette).toBe('aurora');
  });
});
