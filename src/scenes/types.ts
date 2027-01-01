import type { AudioFrame } from '../audio/analysis';
import type { AudioEngine } from '../audio/engine';
import type { Palette } from './palettes';

export type ParamValue = number | boolean;

export type ParamDef =
  | { key: string; label: string; type: 'range'; min: number; max: number; step: number; default: number; unit?: string }
  | { key: string; label: string; type: 'toggle'; default: boolean };

export interface RenderContext {
  palette: Palette;
  /** 0..1 */
  glow: number;
  /** 0..1 */
  speed: number;
  params: Record<string, ParamValue>;
}

export interface Scene {
  readonly canvas: HTMLCanvasElement;
  resize(width: number, height: number, pixelRatio: number): void;
  render(frame: AudioFrame, rc: RenderContext): void;
  dispose(): void;
  /** scene-specific next/previous (e.g. Milkdrop presets); returns a label to show, if any */
  action?(kind: 'next' | 'previous'): string | null;
}

export interface SceneHost {
  engine: AudioEngine;
  notify(message: string): void;
}

export interface SceneDef {
  id: string;
  name: string;
  /** one short line for the scene picker */
  blurb: string;
  /** two colours for the scene's gel strip in the picker */
  gel: [string, string];
  params: ParamDef[];
  create(host: SceneHost): Scene | Promise<Scene>;
}

export function paramValues(def: SceneDef, stored: Record<string, ParamValue> | undefined): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const p of def.params) {
    const v = stored?.[p.key];
    if (p.type === 'range') out[p.key] = typeof v === 'number' ? Math.min(p.max, Math.max(p.min, v)) : p.default;
    else out[p.key] = typeof v === 'boolean' ? v : p.default;
  }
  return out;
}
