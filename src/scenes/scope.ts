import type { AudioFrame } from '../audio/analysis';
import { Canvas2DScene } from './canvas2d';
import { css } from './palettes';
import type { RenderContext, SceneDef } from './types';

/** Oscilloscope: the raw waveform, or left-vs-right as an XY figure. */
class Scope extends Canvas2DScene {
  private hue = 0;

  render(f: AudioFrame, rc: RenderContext): void {
    const { g, w, h, pr } = this;
    const p = rc.params;
    this.clear(rc, p.persistence as number);
    this.hue = (this.hue + f.dt * 0.05 * (0.5 + rc.speed)) % 1;
    const gain = 0.9 + 2.2 * (1 - f.energy * 0.6);
    g.lineWidth = (p.thickness as number) * pr * (1 + f.pulse * 0.6);
    g.lineJoin = 'round';
    g.strokeStyle = css(rc.palette, 0.6 + this.hue * 0.4, 0.95, 0.15 + f.pulse * 0.3);
    g.beginPath();
    const n = f.wave.length;
    if (p.xy) {
      const s = Math.min(w, h) * 0.38;
      for (let i = 0; i < n; i++) {
        const x = w / 2 + f.wave[i] * s * gain;
        const y = h / 2 - f.waveR[i] * s * gain;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
    } else {
      // start at a rising zero crossing so the trace stands still
      let start = 0;
      for (let i = 1; i < n / 2; i++) if (f.wave[i - 1] < 0 && f.wave[i] >= 0) { start = i; break; }
      const len = Math.floor(n / 2);
      for (let i = 0; i < len; i++) {
        const x = (i / (len - 1)) * w;
        const y = h / 2 - f.wave[start + i] * h * 0.32 * gain;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
    }
    g.stroke();
    this.present(rc, 0.15);
  }
}

export const scopeScene: SceneDef = {
  id: 'scope',
  name: 'Scope',
  blurb: 'An oscilloscope trace of the sound itself',
  gel: ['#46e39a', '#3fd5e0'],
  params: [
    { key: 'xy', label: 'Left vs right (XY)', type: 'toggle', default: false },
    { key: 'persistence', label: 'Afterglow', type: 'range', min: 0, max: 0.95, step: 0.05, default: 0.6 },
    { key: 'thickness', label: 'Line thickness', type: 'range', min: 1, max: 8, step: 0.5, default: 2.5, unit: 'px' },
  ],
  create: () => new Scope(),
};
