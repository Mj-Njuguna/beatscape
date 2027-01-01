import { haloScene } from './halo';
import { milkdropScene } from './milkdrop';
import { ridgelinesScene } from './ridgelines';
import { scopeScene } from './scope';
import { kaleidoScene, lasersScene, nebulaScene, tunnelScene } from './shaders';
import { spectrumScene } from './spectrum';
import { swarmScene } from './swarm';
import type { SceneDef } from './types';
import { vinylScene } from './vinyl';

export const SCENES: SceneDef[] = [
  haloScene,
  ridgelinesScene,
  tunnelScene,
  nebulaScene,
  kaleidoScene,
  spectrumScene,
  swarmScene,
  scopeScene,
  lasersScene,
  vinylScene,
  milkdropScene,
];

/** The number key for a scene: 1 to 9, then 0 for the tenth; later scenes have none. */
export function sceneKey(index: number): string | null {
  return index < 9 ? String(index + 1) : index === 9 ? '0' : null;
}

export function sceneById(id: string): SceneDef {
  return SCENES.find((s) => s.id === id) ?? SCENES[0];
}
