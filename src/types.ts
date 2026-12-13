import * as THREE from 'three';
import { TOTAL_GEMS, TOTAL_TARGETS } from './game/arena';

export type AppMode = 'studio' | 'game' | 'guide';

export type CameraPerspective = 'fps' | 'tps';

export interface ModelAsset {
  id: string;
  name: string;
  sourceLabel?: string;
  type: 'fbx' | 'gltf' | 'glb' | 'obj' | 'procedural';
  object: THREE.Object3D;
  animations: THREE.AnimationClip[];
  mixer?: THREE.AnimationMixer;
  fileSize?: string;
  polygonCount: number;
  meshCount: number;
  boneCount?: number;
}

export interface LightingPreset {
  id: string;
  name: string;
  keyColor: string;
  fillColor: string;
  groundColor: string;
  ambientIntensity: number;
  background: string;
}

export interface GameState {
  score: number;
  health: number;
  level: number;
  isGameOver: boolean;
  isVictory: boolean;
  gemsCollected: number;
  totalGems: number;
  targetsDestroyed: number;
  totalTargets: number;
  activeAnimation: string;
  isAiming: boolean;
  isPointerLocked: boolean;
  nearLedge: boolean;
  /** Monotonic counter; the HUD flashes a hit marker whenever it changes. */
  hitMarkerTicks: number;
  ammo: number;
  maxAmmo: number;
  isReloading: boolean;
}

export const STARTING_AMMO = 30;
export const INITIAL_AMMO = STARTING_AMMO;

/**
 * Single source of truth for a fresh run. Objective totals are derived from the
 * arena spawn arrays so they can never drift from what is actually in the level.
 */
export const INITIAL_GAME_STATE: GameState = {
  score: 0,
  health: 100,
  level: 1,
  isGameOver: false,
  isVictory: false,
  gemsCollected: 0,
  totalGems: TOTAL_GEMS,
  targetsDestroyed: 0,
  totalTargets: TOTAL_TARGETS,
  activeAnimation: 'Idle',
  isAiming: false,
  isPointerLocked: false,
  nearLedge: false,
  hitMarkerTicks: 0,
  ammo: STARTING_AMMO,
  maxAmmo: STARTING_AMMO,
  isReloading: false,
};
