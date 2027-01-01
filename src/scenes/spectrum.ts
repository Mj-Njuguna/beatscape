import type { AudioFrame } from '../audio/analysis';
import { Canvas2DScene } from './canvas2d';
import { css } from './palettes';
import type { RenderContext, SceneDef } from './types';

class Spectrum extends Canvas2DScene {
  private peaks = new Float32Array(64);

  render(f: AudioFrame, rc: RenderContext): void {
    const { g, w, h, pr } = this;
    const p = rc.params;
    this.clear(rc);
    const n = f.bands.length;
    const mirror = p.mirror as boolean;
    const count = mirror ? n * 2 : n;
    const gap = (p.gap as number) * pr;
    const bw = w / count;
    const mid = mirror ? h * 0.62 : h * 0.9;
    const maxH = h * (mirror ? 0.5 : 0.8);
    for (let i = 0; i < count; i++) {
      const k = mirror ? Math.abs(i - n + 0.5) - 0.5 : i;
      const v = f.bands[Math.max(0, Math.min(n - 1, Math.round(k)))];
      const bh = 2 * pr + v * maxH;
      const x = i * bw + gap / 2;
      const t = k / n;
      const grad = g.createLinearGradient(0, mid - bh, 0, mid);
      grad.addColorStop(0, css(rc.palette, 0.55 + t * 0.45, 1, f.kick * 0.25 + f.hat * t * 0.3));
      grad.addColorStop(1, css(rc.palette, 0.2 + t * 0.4, 0.95));
      g.fillStyle = grad;
      g.fillRect(x, mid - bh, Math.max(1, bw - gap), bh);
      // reflection
      g.fillStyle = css(rc.palette, 0.2 + t * 0.4, 0.18);
      g.fillRect(x, mid + 3 * pr, Math.max(1, bw - gap), bh * 0.35);
      if (p.peaks) {
        const pi = Math.round(k);
        this.peaks[pi] = Math.max(v, this.peaks[pi] - f.dt * 0.35);
        g.fillStyle = css(rc.palette, 0.95, 0.9);
        g.fillRect(x, mid - (2 * pr + this.peaks[pi] * maxH) - 4 * pr, Math.max(1, bw - gap), 2.5 * pr);
      }
    }
    this.present(rc);
  }
}

export const spectrumScene: SceneDef = {
  id: 'spectrum',
  name: 'Spectrum',
  blurb: 'Classic mirrored equaliser bars with reflections',
  gel: ['#e8467c', '#7a3dff'],
  params: [
    { key: 'mirror', label: 'Mirror from the centre', type: 'toggle', default: true },
    { key: 'peaks', label: 'Falling peak caps', type: 'toggle', default: true },
    { key: 'gap', label: 'Gap between bars', type: 'range', min: 0, max: 10, step: 1, default: 3, unit: 'px' },
  ],
  create: () => new Spectrum(),
};
