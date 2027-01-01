import type { AudioFrame } from '../audio/analysis';
import type { RenderContext, Scene } from './types';

/**
 * Base for Canvas 2D scenes. Scenes draw into an offscreen buffer (`g`), which keeps their trails.
 * `present()` copies the buffer to the visible canvas and adds bloom on top — bloom never feeds back
 * into the buffer, so trails cannot accumulate glow and wash out to white.
 */
export abstract class Canvas2DScene implements Scene {
  readonly canvas = document.createElement('canvas');
  private out: CanvasRenderingContext2D;
  private buf = document.createElement('canvas');
  protected g: CanvasRenderingContext2D;
  protected w = 1;
  protected h = 1;
  protected pr = 1;
  private glowCanvas = document.createElement('canvas');
  private gg: CanvasRenderingContext2D;

  constructor() {
    this.out = this.canvas.getContext('2d', { alpha: false })!;
    this.g = this.buf.getContext('2d', { alpha: false })!;
    this.gg = this.glowCanvas.getContext('2d')!;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.pr = pixelRatio;
    this.w = Math.max(1, Math.round(width * pixelRatio));
    this.h = Math.max(1, Math.round(height * pixelRatio));
    for (const c of [this.canvas, this.buf]) { c.width = this.w; c.height = this.h; }
    this.glowCanvas.width = Math.max(1, Math.round(this.w / 4));
    this.glowCanvas.height = Math.max(1, Math.round(this.h / 4));
    this.onResize();
  }

  protected onResize(): void {}

  /** fills the background; `trail` 0..1 keeps that much of the previous frame */
  protected clear(rc: RenderContext, trail = 0): void {
    const [r, g, b] = rc.palette.bgRgb.map((v) => Math.round(v * 255));
    this.g.globalCompositeOperation = 'source-over';
    this.g.globalAlpha = 1;
    this.g.fillStyle = `rgba(${r},${g},${b},${1 - trail})`;
    this.g.fillRect(0, 0, this.w, this.h);
  }

  /** shows the buffer on screen with bloom; `extra` adds momentary glow (e.g. on beats) */
  protected present(rc: RenderContext, extra = 0): void {
    const o = this.out;
    o.globalCompositeOperation = 'copy';
    o.globalAlpha = 1;
    o.drawImage(this.buf, 0, 0);
    const amt = Math.min(1, rc.glow * 0.9 + extra);
    if (amt < 0.02) return;
    const gw = this.glowCanvas.width, gh = this.glowCanvas.height;
    this.gg.globalCompositeOperation = 'copy';
    this.gg.filter = `blur(${Math.max(2, Math.round(gw / 120))}px)`;
    this.gg.drawImage(this.buf, 0, 0, gw, gh);
    this.gg.filter = 'none';
    o.globalCompositeOperation = 'lighter';
    o.globalAlpha = amt * 0.8;
    o.imageSmoothingEnabled = true;
    o.drawImage(this.glowCanvas, 0, 0, this.w, this.h);
    o.globalAlpha = 1;
    o.globalCompositeOperation = 'source-over';
  }

  abstract render(frame: AudioFrame, rc: RenderContext): void;

  dispose(): void {
    this.canvas.remove();
    this.canvas.width = this.canvas.height = this.buf.width = this.buf.height = 1;
  }
}
