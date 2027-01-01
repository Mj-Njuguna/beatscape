import type { AudioFrame } from '../audio/analysis';
import { nowPlaying } from '../state/nowplaying';
import { Canvas2DScene } from './canvas2d';
import { css } from './palettes';
import type { RenderContext, SceneDef } from './types';

const RPM = 33.333;
interface Ring { r: number; life: number }

/**
 * A record spinning under a spotlight. Its grooves light up band by band, the label is the song's
 * cover (when there is one), and each beat sends a ring out across the room.
 */
class Vinyl extends Canvas2DScene {
  private angle = 0;
  private bassS = 0;
  private rings: Ring[] = [];
  private art: HTMLImageElement | null = null;
  private artUrl: string | null = null;
  private arm = 0;

  private syncArt(): void {
    const url = nowPlaying.get()?.art ?? null;
    if (url === this.artUrl) return;
    this.artUrl = url;
    this.art = null;
    if (!url) return;
    const img = new Image();
    img.crossOrigin = 'anonymous'; // keeps the canvas clean, so clips can still be recorded
    img.decoding = 'async';
    img.onload = () => { if (this.artUrl === url) this.art = img; };
    img.src = url;
  }

  render(f: AudioFrame, rc: RenderContext): void {
    const { g, w, h, pr } = this;
    const p = rc.params;
    this.syncArt();
    this.clear(rc, 0.35);
    this.bassS += (f.bass - this.bassS) * (f.bass > this.bassS ? 0.5 : 0.08);
    this.angle += f.dt * ((RPM / 60) * Math.PI * 2) * (p.spin as number) * (0.7 + rc.speed * 0.6);

    const m = Math.min(w, h);
    const cx = w / 2, cy = h / 2;
    const R = m * 0.36 * (1 + 0.025 * this.bassS + 0.02 * f.kick);

    // spotlight pool on the floor
    const pool = g.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 2.1);
    pool.addColorStop(0, css(rc.palette, 0.55, 0.16 + 0.18 * f.energy));
    pool.addColorStop(1, css(rc.palette, 0.1, 0));
    g.fillStyle = pool;
    g.fillRect(0, 0, w, h);

    // beat rings travel outward from the rim
    if (f.beat) this.rings.push({ r: R * 1.02, life: 1 });
    this.rings = this.rings.filter((ring) => {
      ring.r += f.dt * m * 0.45;
      ring.life -= f.dt * 0.9;
      if (ring.life <= 0) return false;
      g.strokeStyle = css(rc.palette, 0.75, ring.life * 0.55, 0.2);
      g.lineWidth = Math.max(1, 3 * pr * ring.life);
      g.beginPath(); g.arc(cx, cy, ring.r, 0, Math.PI * 2); g.stroke();
      return true;
    });

    // the disc
    g.fillStyle = '#0a090e';
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
    const grooves = 56;
    const inner = R * 0.38, outer = R * 0.97;
    const step = (outer - inner) / grooves;
    for (let i = 0; i < grooves; i++) {
      const v = f.bands[Math.floor((1 - i / grooves) * 63)]; // bass at the centre, treble at the rim
      const r = inner + (i + 0.5) * step;
      g.strokeStyle = p.glowGrooves ? css(rc.palette, 0.25 + 0.7 * (i / grooves), 0.08 + v * 0.85, v * 0.25) : `rgba(255,255,255,${0.04 + v * 0.05})`;
      g.lineWidth = step * (0.35 + v * 0.45);
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    }
    // light catching the vinyl: two fixed highlights, so the grooves seem to turn under them
    if ('createConicGradient' in g) {
      const sheen = g.createConicGradient(-Math.PI / 4, cx, cy);
      sheen.addColorStop(0, 'rgba(255,255,255,0)');
      sheen.addColorStop(0.08, 'rgba(255,255,255,0.10)');
      sheen.addColorStop(0.16, 'rgba(255,255,255,0)');
      sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
      sheen.addColorStop(0.58, 'rgba(255,255,255,0.07)');
      sheen.addColorStop(0.66, 'rgba(255,255,255,0)');
      sheen.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = sheen;
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.arc(cx, cy, inner * 0.98, 0, Math.PI * 2, true); g.fill();
    }

    // the label turns with the record
    const lr = inner * 0.92;
    g.save();
    g.translate(cx, cy);
    g.rotate(this.angle);
    g.beginPath(); g.arc(0, 0, lr, 0, Math.PI * 2); g.clip();
    if (this.art) g.drawImage(this.art, -lr, -lr, lr * 2, lr * 2);
    else {
      const lg = g.createLinearGradient(-lr, -lr, lr, lr);
      lg.addColorStop(0, css(rc.palette, 0.35));
      lg.addColorStop(1, css(rc.palette, 0.8));
      g.fillStyle = lg;
      g.fillRect(-lr, -lr, lr * 2, lr * 2);
      g.fillStyle = 'rgba(10,9,14,0.75)';
      g.font = `800 ${Math.round(lr * 0.26)}px 'Bricolage Grotesque Variable', sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('beatscape', 0, -lr * 0.42);
    }
    g.restore();
    g.fillStyle = '#0a090e';
    g.beginPath(); g.arc(cx, cy, Math.max(2, R * 0.018), 0, Math.PI * 2); g.fill(); // spindle hole

    // tonearm: pivots off the top right, needle riding the grooves and bouncing on the bass
    if (p.tonearm) {
      this.arm += ((0.62 + 0.03 * this.bassS + 0.04 * f.kick) - this.arm) * Math.min(1, f.dt * 6);
      const px = cx + R * 1.12, py = cy - R * 0.92;
      const tx = cx + Math.cos(-0.35) * R * this.arm * 1.05, ty = cy + Math.sin(-0.35) * R * this.arm * 1.05 + R * 0.25;
      g.lineCap = 'round';
      g.strokeStyle = 'rgba(230,226,240,0.85)';
      g.lineWidth = Math.max(2, R * 0.022);
      g.beginPath(); g.moveTo(px, py); g.lineTo(tx, ty); g.stroke();
      g.fillStyle = 'rgba(230,226,240,0.9)';
      g.beginPath(); g.arc(px, py, R * 0.05, 0, Math.PI * 2); g.fill();
      g.fillStyle = css(rc.palette, 0.9, 1);
      g.fillRect(tx - R * 0.03, ty - R * 0.015, R * 0.06, R * 0.03);
    }
    this.present(rc, f.pulse * 0.2);
  }
}

export const vinylScene: SceneDef = {
  id: 'vinyl',
  name: 'Vinyl',
  blurb: 'A record spinning in the spotlight, labelled with the song’s cover',
  gel: ['#e8467c', '#ffb547'],
  params: [
    { key: 'spin', label: 'Spin', type: 'range', min: 0, max: 2, step: 0.1, default: 1 },
    { key: 'glowGrooves', label: 'Grooves light up', type: 'toggle', default: true },
    { key: 'tonearm', label: 'Tonearm', type: 'toggle', default: true },
  ],
  create: () => new Vinyl(),
};
