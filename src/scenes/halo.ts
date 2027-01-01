import type { AudioFrame } from '../audio/analysis';
import { Canvas2DScene } from './canvas2d';
import { css } from './palettes';
import type { RenderContext, SceneDef } from './types';

interface Spark { x: number; y: number; vx: number; vy: number; life: number; hue: number }

class Halo extends Canvas2DScene {
  private sparks: Spark[] = [];
  private angle = 0;
  private bassS = 0;

  render(f: AudioFrame, rc: RenderContext): void {
    const { g, w, h, pr } = this;
    const p = rc.params;
    const cx = w / 2, cy = h / 2;
    const m = Math.min(w, h);
    this.clear(rc, 0.25);
    this.bassS += (f.bass - this.bassS) * (f.bass > this.bassS ? 0.5 : 0.1);
    this.angle += f.dt * (0.05 + (p.spin as number) * (0.2 + f.energy * 0.6)) * (0.4 + rc.speed * 1.2);

    const bars = Math.round(p.bars as number);
    const r0 = m * 0.15 * (1 + 0.3 * this.bassS + 0.12 * f.kick); // the orb punches with the kick
    const maxLen = m * 0.3;
    const width = Math.max(1.5 * pr, ((Math.PI * r0) / bars) * 0.62);
    g.lineCap = 'round';
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < bars; i++) {
        const v = f.bands[Math.floor((i / bars) * f.bands.length)];
        const a = this.angle - Math.PI / 2 + side * (Math.PI * (i + 0.5)) / bars;
        const ca = Math.cos(a), sa = Math.sin(a);
        const len = 3 * pr + v * maxLen;
        g.strokeStyle = css(rc.palette, 0.25 + (i / bars) * 0.75, 0.95, v * 0.3);
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(cx + ca * (r0 + 8 * pr), cy + sa * (r0 + 8 * pr));
        g.lineTo(cx + ca * (r0 + 8 * pr + len), cy + sa * (r0 + 8 * pr + len));
        g.stroke();
      }
    }

    // orb
    const grad = g.createRadialGradient(cx, cy, r0 * 0.1, cx, cy, r0);
    grad.addColorStop(0, css(rc.palette, 0.95, 0.95));
    grad.addColorStop(0.55, css(rc.palette, 0.6, 0.65 + 0.3 * this.bassS));
    grad.addColorStop(1, css(rc.palette, 0.3, 0.25));
    g.fillStyle = grad;
    g.beginPath(); g.arc(cx, cy, r0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = css(rc.palette, 0.85, 0.9, f.snare * 0.6); // its rim flashes on the snare
    g.lineWidth = Math.max(2, r0 * 0.04);
    g.beginPath(); g.arc(cx, cy, r0, 0, Math.PI * 2); g.stroke();

    if (p.sparks && f.beat) {
      for (let i = 0; i < 36; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = (0.25 + Math.random() * 0.6) * m;
        this.sparks.push({ x: cx + Math.cos(a) * r0, y: cy + Math.sin(a) * r0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, hue: Math.random() });
      }
    }
    const alive: Spark[] = [];
    for (const s of this.sparks) {
      s.x += s.vx * f.dt; s.y += s.vy * f.dt; s.vx *= 0.97; s.vy *= 0.97; s.life -= f.dt * 0.8;
      if (s.life <= 0) continue;
      g.fillStyle = css(rc.palette, 0.6 + s.hue * 0.4, s.life);
      g.beginPath(); g.arc(s.x, s.y, (1.5 + 2.5 * s.life) * pr, 0, Math.PI * 2); g.fill();
      alive.push(s);
    }
    this.sparks = alive.slice(-800);
    this.present(rc, f.pulse * 0.25);
  }
}

export const haloScene: SceneDef = {
  id: 'halo',
  name: 'Halo',
  blurb: 'A ring of frequencies around a bass-driven orb',
  gel: ['#ffb547', '#e8467c'],
  params: [
    { key: 'bars', label: 'Bars per side', type: 'range', min: 24, max: 96, step: 4, default: 64 },
    { key: 'spin', label: 'Spin', type: 'range', min: 0, max: 1, step: 0.05, default: 0.3 },
    { key: 'sparks', label: 'Sparks on beats', type: 'toggle', default: true },
  ],
  create: () => new Halo(),
};
