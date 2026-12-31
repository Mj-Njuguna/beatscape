import type { AudioFrame } from '../audio/analysis';
import { Canvas2DScene } from './canvas2d';
import { css } from './palettes';
import type { RenderContext, SceneDef } from './types';

/** Thousands of particles drifting through a flow field; the beat throws them outward. */
class Swarm extends Canvas2DScene {
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private t = 0;

  private ensure(n: number): void {
    if (this.px.length === n) return;
    this.px = new Float32Array(n); this.py = new Float32Array(n);
    this.vx = new Float32Array(n); this.vy = new Float32Array(n);
    for (let i = 0; i < n; i++) { this.px[i] = Math.random() * this.w; this.py[i] = Math.random() * this.h; }
  }

  protected override onResize(): void { this.px = new Float32Array(0); }

  render(f: AudioFrame, rc: RenderContext): void {
    const { g, w, h, pr } = this;
    const p = rc.params;
    const n = Math.round(p.count as number);
    this.ensure(n);
    this.t += f.dt * (0.2 + rc.speed * 0.8);
    this.clear(rc, p.trails as number);
    const cx = w / 2, cy = h / 2;
    const scale = 2.6 / Math.min(w, h);
    const drive = (40 + 260 * f.energy) * pr;
    const kick = f.beat ? (220 + 420 * f.bass) * pr : 0;
    const pull = 0.0012 * (60 * f.dt); // gentle spring back toward the centre so the swarm doesn't pile up at the edges
    const groups = 6;
    for (let c = 0; c < groups; c++) {
      g.fillStyle = css(rc.palette, 0.4 + (c / groups) * 0.6, 0.75, 0.1);
      g.beginPath();
      for (let i = c; i < n; i += groups) {
        let x = this.px[i], y = this.py[i];
        const nx = (x - cx) * scale, ny = (y - cy) * scale;
        const a = Math.sin(nx * 1.7 + this.t) + Math.cos(ny * 2.1 - this.t * 0.7) + Math.sin((nx + ny) * 0.9 + this.t * 0.4);
        const band = f.bands[(i * 7) % f.bands.length];
        this.vx[i] = this.vx[i] * 0.9 + Math.cos(a * 1.4) * drive * (0.4 + band) * f.dt;
        this.vy[i] = this.vy[i] * 0.9 + Math.sin(a * 1.4) * drive * (0.4 + band) * f.dt;
        if (kick) {
          const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) + 1;
          this.vx[i] += (dx / d) * kick * f.dt * (0.5 + Math.random());
          this.vy[i] += (dy / d) * kick * f.dt * (0.5 + Math.random());
        }
        this.vx[i] -= (x - cx) * pull;
        this.vy[i] -= (y - cy) * pull;
        x += this.vx[i]; y += this.vy[i];
        if (x < 0) x += w; else if (x > w) x -= w;
        if (y < 0) y += h; else if (y > h) y -= h;
        this.px[i] = x; this.py[i] = y;
        const r = (1.4 + band * 3.2) * pr;
        g.rect(x - r / 2, y - r / 2, r, r);
      }
      g.fill();
    }
    this.present(rc, f.pulse * 0.2);
  }
}

export const swarmScene: SceneDef = {
  id: 'swarm',
  name: 'Swarm',
  blurb: 'Particles riding a flow field, scattered by every beat',
  gel: ['#7a5cff', '#46e39a'],
  params: [
    { key: 'count', label: 'Particles', type: 'range', min: 500, max: 6000, step: 250, default: 2500 },
    { key: 'trails', label: 'Trails', type: 'range', min: 0, max: 0.95, step: 0.05, default: 0.8 },
  ],
  create: () => new Swarm(),
};
