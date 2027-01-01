import type { AudioFrame } from '../audio/analysis';
import { Canvas2DScene } from './canvas2d';
import { css } from './palettes';
import type { RenderContext, SceneDef } from './types';

/** Stacked spectrum history in perspective, like a mountain range scrolling toward you. */
class Ridgelines extends Canvas2DScene {
  private rows: Float32Array[] = [];
  private acc = 0;

  render(f: AudioFrame, rc: RenderContext): void {
    const { g, w, h, pr } = this;
    const p = rc.params;
    const n = Math.round(p.rows as number);
    this.acc += f.dt;
    const interval = 0.06 - rc.speed * 0.045;
    while (this.acc >= interval) {
      this.acc -= interval;
      const row = new Float32Array(36);
      for (let i = 0; i < 36; i++) {
        // mirror so bass sits in the middle of each ridge
        const k = Math.abs(i - 17.5) / 18;
        row[i] = f.bands[Math.min(f.bands.length - 1, Math.floor(k * 40))];
      }
      this.rows.unshift(row);
    }
    if (this.rows.length > n) this.rows.length = n;

    this.clear(rc);
    const horizon = h * 0.22;
    const base = h * 0.94;
    const amp = h * 0.32 * (p.height as number);
    const [br, bg, bb] = rc.palette.bgRgb.map((v) => Math.round(v * 255));
    g.lineJoin = 'bevel';
    for (let r = this.rows.length - 1; r >= 0; r--) {
      const z = r / Math.max(1, n - 1); // 0 front .. 1 back
      const persp = 1 - z * 0.72;
      const y0 = horizon + (base - horizon) * (1 - z) ** 1.35;
      const halfW = (w * 0.48) * persp;
      const row = this.rows[r];
      g.beginPath();
      g.moveTo(w / 2 - halfW, y0);
      for (let i = 0; i < row.length; i++) {
        const x = w / 2 - halfW + (i / (row.length - 1)) * halfW * 2;
        const edge = Math.sin((i / (row.length - 1)) * Math.PI);
        g.lineTo(x, y0 - row[i] * amp * persp * edge);
      }
      g.lineTo(w / 2 + halfW, y0);
      if (p.solid) {
        g.fillStyle = `rgb(${br},${bg},${bb})`;
        g.fill();
      }
      g.strokeStyle = css(rc.palette, 0.35 + (1 - z) * 0.6, 0.25 + (1 - z) * 0.75, r === 0 ? f.pulse * 0.4 : 0);
      g.lineWidth = Math.max(1, (1 + 1.6 * (1 - z)) * pr);
      g.stroke();
    }
    this.present(rc);
  }
}

export const ridgelinesScene: SceneDef = {
  id: 'ridgelines',
  name: 'Ridgelines',
  blurb: 'The spectrum as a range of hills rolling toward you',
  gel: ['#3fd5e0', '#3b5bff'],
  params: [
    { key: 'rows', label: 'Ridges', type: 'range', min: 20, max: 80, step: 2, default: 44 },
    { key: 'height', label: 'Peak height', type: 'range', min: 0.3, max: 1.6, step: 0.05, default: 1 },
    { key: 'solid', label: 'Hide lines behind ridges', type: 'toggle', default: true },
  ],
  create: () => new Ridgelines(),
};
