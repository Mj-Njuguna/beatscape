import { haloScene } from './halo';
import { milkdropScene } from './milkdrop';
import { ridgelinesScene } from './ridgelines';
import { scopeScene } from './scope';
import { kaleidoScene, nebulaScene, tunnelScene } from './shaders';
import { spectrumScene } from './spectrum';
import { swarmScene } from './swarm';
import type { SceneDef } from './types';

export const SCENES: SceneDef[] = [
  haloScene,
  ridgelinesScene,
  tunnelScene,
  nebulaScene,
  kaleidoScene,
  spectrumScene,
  swarmScene,
  scopeScene,
  milkdropScene,
];

export function sceneById(id: string): SceneDef {
  return SCENES.find((s) => s.id === id) ?? SCENES[0];
}
