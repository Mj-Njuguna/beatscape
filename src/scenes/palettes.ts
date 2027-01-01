// Colour palettes, named like the coloured gels used in stage lighting.
import type { CustomPalette } from '../state/settings';

export interface Palette {
  id: string;
  name: string;
  /** five stops, dark to light */
  colors: string[];
  background: string;
  /** precomputed 0..1 RGB for each stop */
  rgb: [number, number, number][];
  bgRgb: [number, number, number];
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function make(id: string, name: string, background: string, colors: string[]): Palette {
  return { id, name, background, colors, rgb: colors.map(hexToRgb), bgRgb: hexToRgb(background) };
}

export const PALETTES: Palette[] = [
  make('sodium', 'Sodium', '#140b20', ['#3b0a2a', '#b3243b', '#ff6a2b', '#ffb547', '#fff1c9']),
  make('congo', 'Congo blue', '#05061a', ['#1a0f5c', '#3b5bff', '#7a3dff', '#3fd5e0', '#e6f6ff']),
  make('surprise', 'Surprise pink', '#16051b', ['#4a0b45', '#b5179e', '#e8467c', '#ff8fb1', '#ffe3ee']),
  make('aurora', 'Aurora', '#031216', ['#063b3b', '#0f9d78', '#46e39a', '#7a5cff', '#d9c8ff']),
  make('ember', 'Ember', '#130604', ['#3a0702', '#9b1d0a', '#ff4d12', '#ffa21f', '#fff0a8']),
  make('daylight', 'Daylight', '#0e1420', ['#3a4a66', '#7f96bd', '#c6d4ec', '#ffe9c2', '#ffffff']),
  make('mono', 'Follow spot', '#060608', ['#2e2e36', '#6c6c78', '#b4b4c0', '#e4e4ec', '#ffffff']),
];

function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a), y = hexToRgb(b);
  const c = x.map((v, i) => Math.round((v + (y[i] - v) * t) * 255));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

export function customPalette(c: CustomPalette): Palette {
  const [a, b, d] = c.colors;
  return make('custom', 'Your colours', c.background, [mix(c.background, a, 0.55), a, b, d, mix(d, '#ffffff', 0.7)]);
}

export function resolvePalette(id: string, custom: CustomPalette): Palette {
  if (id === 'custom') return customPalette(custom);
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}

/** Samples the palette at t in 0..1 (wraps), returning 0..255 RGB. */
export function sample(p: Palette, t: number): [number, number, number] {
  const x = ((t % 1) + 1) % 1 * (p.rgb.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = p.rgb[i], b = p.rgb[Math.min(i + 1, p.rgb.length - 1)];
  return [(a[0] + (b[0] - a[0]) * f) * 255, (a[1] + (b[1] - a[1]) * f) * 255, (a[2] + (b[2] - a[2]) * f) * 255];
}

export function css(p: Palette, t: number, alpha = 1, lift = 0): string {
  const [r, g, b] = sample(p, t);
  const l = (v: number) => Math.round(Math.min(255, v + (255 - v) * lift));
  return `rgba(${l(r)},${l(g)},${l(b)},${alpha})`;
}
