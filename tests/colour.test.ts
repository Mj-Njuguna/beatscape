import { describe, expect, it } from 'vitest';
import { PALETTES, customPalette, hexToRgb } from '../src/scenes/palettes';
import { sceneKey, SCENES } from '../src/scenes/registry';
import { paletteAccent } from '../src/ui/colour';

const lum = (hex: string) => {
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe('interface accent from the scene palette', () => {
  it('always reads on the night background, with legible ink on top', () => {
    const dark = customPalette({ colors: ['#200010', '#100020', '#001010'], background: '#000000' });
    for (const p of [...PALETTES, dark]) {
      const { accent, ink } = paletteAccent(p);
      expect(contrast(accent, '#0e0c16'), p.name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent, ink), p.name).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('takes the vivid colour, not the pale one', () => {
    expect(paletteAccent(PALETTES[0]).accent).not.toBe('#fff1c9');
  });
});

describe('scene keys', () => {
  it('numbers the first nine 1 to 9, the tenth 0, and no more', () => {
    expect(SCENES.map((_, i) => sceneKey(i)).slice(0, 11)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', null].slice(0, SCENES.length));
  });
});
