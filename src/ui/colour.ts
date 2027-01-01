import { hexToRgb, type Palette } from '../scenes/palettes';

type RGB = [number, number, number];

const lum = ([r, g, b]: RGB) => {
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const chroma = ([r, g, b]: RGB) => Math.max(r, g, b) - Math.min(r, g, b);
const toHex = (c: RGB) => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

/** Mixes toward white until the colour reads on the night background (luminance ≥ `min`). */
function lift(c: RGB, min: number): RGB {
  let out = c;
  for (let t = 0; lum(out) < min && t < 1; t += 0.05) out = c.map((v) => v + (1 - v) * t) as RGB;
  return out;
}

export interface Accent { accent: string; ink: string }

/**
 * The interface accent follows the scene's colours: the most vivid stop of the palette, lifted until
 * it reads on the dark background. `ink` is the text colour to put on top of it.
 */
export function paletteAccent(p: Palette): Accent {
  const stops = p.colors.slice(1).map(hexToRgb);
  const best = stops.reduce((a, b) => (chroma(b) * (0.4 + lum(b)) > chroma(a) * (0.4 + lum(a)) ? b : a));
  const c = lift(best, 0.3);
  // whichever text colour stands out more from the accent
  const L = lum(c);
  const onDark = (L + 0.05) / (lum(hexToRgb('#14101f')) + 0.05);
  const onLight = (lum(hexToRgb('#f2eefb')) + 0.05) / (L + 0.05);
  return { accent: toHex(c), ink: onDark >= onLight ? '#14101f' : '#f2eefb' };
}

const tints = new Map<string, Promise<string | null>>();

/**
 * The cover's signature colour: the average of its vivid pixels, lifted to read on the dark
 * background. Needs a CORS-enabled image (Spotify's CDN and local blob URLs both are).
 */
export function artTint(url: string): Promise<string | null> {
  let p = tints.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 24;
          const g = c.getContext('2d', { willReadFrequently: true })!;
          g.drawImage(img, 0, 0, 24, 24);
          const d = g.getImageData(0, 0, 24, 24).data;
          let r = 0, gr = 0, b = 0, w = 0;
          for (let i = 0; i < d.length; i += 4) {
            const px: RGB = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
            const weight = chroma(px) ** 2 * (0.2 + lum(px)) + 0.002; // vivid pixels count most
            r += px[0] * weight; gr += px[1] * weight; b += px[2] * weight; w += weight;
          }
          resolve(toHex(lift([r / w, gr / w, b / w], 0.22)));
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    tints.set(url, p);
    if (tints.size > 40) tints.delete(tints.keys().next().value!);
  }
  return p;
}
