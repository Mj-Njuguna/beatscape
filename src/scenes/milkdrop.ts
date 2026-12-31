import type { AudioFrame } from '../audio/analysis';
import type { RenderContext, Scene, SceneDef, SceneHost } from './types';

// Butterchurn (MIT) is a WebGL port of the Milkdrop visualiser. It and its presets (~0.8 MB) are only
// downloaded when this scene is first opened.

interface Visualizer {
  connectAudio(node: AudioNode): void;
  disconnectAudio(node: AudioNode): void;
  loadPreset(preset: unknown, blendSeconds: number): void;
  setRendererSize(width: number, height: number): void;
  render(): void;
}

class Milkdrop implements Scene {
  private names: string[];
  private index: number;
  private sinceSwitch = 0;

  constructor(readonly canvas: HTMLCanvasElement, private host: SceneHost, private viz: Visualizer, private presets: Record<string, unknown>) {
    this.names = Object.keys(presets).sort((a, b) => a.localeCompare(b));
    this.index = Math.floor(Math.random() * this.names.length);
    viz.connectAudio(host.engine.input);
    this.load(0);
  }

  private load(blend: number): string {
    const name = this.names[this.index];
    this.viz.loadPreset(this.presets[name], blend);
    this.sinceSwitch = 0;
    return name;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.canvas.width = Math.max(1, Math.round(width * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(height * pixelRatio));
    this.viz.setRendererSize(this.canvas.width, this.canvas.height);
  }

  render(f: AudioFrame, rc: RenderContext): void {
    const every = rc.params.cycle as number;
    this.sinceSwitch += f.dt;
    if (every > 0 && this.sinceSwitch >= every) {
      this.index = Math.floor(Math.random() * this.names.length);
      this.host.notify(this.load(rc.params.blend as number));
    }
    this.viz.render();
  }

  action(kind: 'next' | 'previous'): string {
    this.index = (this.index + (kind === 'next' ? 1 : -1) + this.names.length) % this.names.length;
    return this.load(2);
  }

  dispose(): void {
    try { this.viz.disconnectAudio(this.host.engine.input); } catch { /* already disconnected */ }
    this.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    this.canvas.remove();
  }
}

async function createMilkdrop(host: SceneHost): Promise<Scene> {
  const [bcModule, presetModule] = await Promise.all([import('butterchurn'), import('butterchurn-presets')]);
  // these are CommonJS/UMD packages: depending on the bundler the export may be wrapped in one or two `default`s
  const unwrap = (m: unknown, key: string): unknown => {
    let cur = m as Record<string, unknown> | undefined;
    for (let i = 0; i < 3 && cur && !(key in cur); i++) cur = cur.default as Record<string, unknown> | undefined;
    if (!cur || !(key in cur)) throw new Error(`Milkdrop library did not load (${key} missing)`);
    return cur;
  };
  const butterchurn = unwrap(bcModule, 'createVisualizer');
  const presetPack = unwrap(presetModule, 'getPresets');
  const canvas = document.createElement('canvas');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const viz = (butterchurn as { createVisualizer: (ctx: AudioContext, c: HTMLCanvasElement, o: object) => Visualizer })
    .createVisualizer(host.engine.ctx, canvas, { width: canvas.width, height: canvas.height, pixelRatio: 1, textureRatio: 1 });
  const presets = (presetPack as { getPresets: () => Record<string, unknown> }).getPresets();
  return new Milkdrop(canvas, host, viz, presets);
}

export const milkdropScene: SceneDef = {
  id: 'milkdrop',
  name: 'Milkdrop',
  blurb: 'Hundreds of classic Milkdrop presets from the community',
  gel: ['#fff1c9', '#b5179e'],
  params: [
    { key: 'cycle', label: 'Change preset every', type: 'range', min: 0, max: 120, step: 5, default: 30, unit: 's' },
    { key: 'blend', label: 'Blend time', type: 'range', min: 0, max: 10, step: 0.5, default: 3, unit: 's' },
  ],
  create: createMilkdrop,
};
