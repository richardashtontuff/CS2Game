/**
 * Pure level/movement geometry shared by the arena, the collision checks and the
 * ledge-mantle search. Kept free of three.js side effects so it is unit testable.
 */

export interface CrateSpec {
  x: number;
  z: number;
  /** Width (X). */
  w: number;
  /** Height (Y). */
  h: number;
  /** Depth (Z). */
  d: number;
  climbable: boolean;
}

export interface CrateBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  climbable: boolean;
}

export interface LedgeMatch {
  crate: CrateBounds;
  wallNormalX: number;
  wallNormalZ: number;
  wallX: number;
  wallZ: number;
  topX: number;
  topZ: number;
}

export const ARENA_BOUNDS = 34;
export const PLAYER_BODY_RADIUS = 0.45;

/** Parkour ledges, walls and sniper towers. Single source of truth for spawn + totals. */
export const CRATE_SPECS: readonly CrateSpec[] = [
  { x: -6, z: 2, w: 2.8, h: 1.8, d: 2.8, climbable: true },
  { x: 6, z: 2, w: 2.8, h: 2.4, d: 2.8, climbable: true },
  { x: 0, z: -6, w: 5.0, h: 2.6, d: 3.4, climbable: true },
  { x: 0, z: -10.5, w: 4.2, h: 4.2, d: 3.6, climbable: true },
  { x: -12, z: -8, w: 3.4, h: 2.2, d: 3.4, climbable: true },
  { x: 12, z: -8, w: 3.4, h: 2.8, d: 3.4, climbable: true },
];

/** Collectible energy gems, positioned above the ledges and around the courtyard. */
export const GEM_POSITIONS: readonly [number, number, number][] = [
  [-6, 2.7, 2],
  [6, 3.3, 2],
  [0, 3.5, -6],
  [0, 5.1, -10.5],
  [-12, 3.1, -8],
  [12, 3.7, -8],
  [-10, 1.0, 6],
  [10, 1.0, 6],
];

/** Patrol drone origins. */
export const DRONE_ORIGINS: readonly [number, number, number][] = [
  [-8, 2.2, -2],
  [8, 2.2, -2],
  [0, 3.2, -15],
  [-15, 2.4, -3],
  [15, 2.4, -3],
  [0, 4.8, -20],
];

/**
 * Objective totals are derived, never hand-maintained. A drift between the spawn
 * arrays and `GameState.totalGems` / `totalTargets` silently makes victory
 * unreachable, so the spawn lists are the only source of truth.
 */
export const TOTAL_GEMS = GEM_POSITIONS.length;
export const TOTAL_TARGETS = DRONE_ORIGINS.length;

export const PLAYER_SPAWN = { x: 0, y: 0, z: 10 } as const;

export function crateBounds(spec: CrateSpec): CrateBounds {
  return {
    minX: spec.x - spec.w / 2,
    maxX: spec.x + spec.w / 2,
    minZ: spec.z - spec.d / 2,
    maxZ: spec.z + spec.d / 2,
    height: spec.h,
    climbable: spec.climbable,
  };
}

export const CRATE_BOUNDS: readonly CrateBounds[] = CRATE_SPECS.map(crateBounds);

/**
 * Finds the nearest reachable ledge adjacent to (px, py, pz) for automatic or manual
 * mantling.
 */
export function findReachableLedge(
  px: number,
  py: number,
  pz: number,
  crates: readonly CrateBounds[]
): LedgeMatch | null {
  const reachDist = 0.95;
  for (const c of crates) {
    if (!c.climbable) continue;
    if (c.height <= py + 0.4 || c.height > py + 4.4) continue;

    const withinX = px >= c.minX - 0.35 && px <= c.maxX + 0.35;
    const withinZ = pz >= c.minZ - 0.35 && pz <= c.maxZ + 0.35;
    const clampedX = Math.min(Math.max(px, c.minX + 0.55), c.maxX - 0.55);
    const clampedZ = Math.min(Math.max(pz, c.minZ + 0.55), c.maxZ - 0.55);

    if (withinX && Math.abs(pz - c.maxZ) < reachDist && pz >= c.maxZ - 0.25) {
      return {
        crate: c,
        wallNormalX: 0,
        wallNormalZ: 1,
        wallX: clampedX,
        wallZ: c.maxZ + 0.62,
        topX: clampedX,
        topZ: c.maxZ - 0.55,
      };
    }
    if (withinX && Math.abs(pz - c.minZ) < reachDist && pz <= c.minZ + 0.25) {
      return {
        crate: c,
        wallNormalX: 0,
        wallNormalZ: -1,
        wallX: clampedX,
        wallZ: c.minZ - 0.62,
        topX: clampedX,
        topZ: c.minZ + 0.55,
      };
    }
    if (withinZ && Math.abs(px - c.maxX) < reachDist && px >= c.maxX - 0.25) {
      return {
        crate: c,
        wallNormalX: 1,
        wallNormalZ: 0,
        wallX: c.maxX + 0.62,
        wallZ: clampedZ,
        topX: c.maxX - 0.55,
        topZ: clampedZ,
      };
    }
    if (withinZ && Math.abs(px - c.minX) < reachDist && px <= c.minX + 0.25) {
      return {
        crate: c,
        wallNormalX: -1,
        wallNormalZ: 0,
        wallX: c.minX - 0.62,
        wallZ: clampedZ,
        topX: c.minX + 0.55,
        topZ: clampedZ,
      };
    }
  }
  return null;
}

export interface MoveResult {
  x: number;
  z: number;
  blockedX: boolean;
  blockedZ: boolean;
}

/**
 * Axis-separated collision so sliding along a crate face still works when one axis
 * is blocked. Boxes are only solid while the player's feet are below their top.
 */
export function resolveMovement(
  px: number,
  py: number,
  pz: number,
  deltaX: number,
  deltaZ: number,
  crates: readonly CrateBounds[]
): MoveResult {
  const clamp = (v: number) => Math.min(Math.max(v, -ARENA_BOUNDS), ARENA_BOUNDS);
  const nextX = clamp(px + deltaX);
  const nextZ = clamp(pz + deltaZ);
  const r = PLAYER_BODY_RADIUS;

  let blockedX = false;
  let blockedZ = false;
  for (const c of crates) {
    if (py < c.height - 0.35) {
      if (nextX > c.minX - r && nextX < c.maxX + r && pz > c.minZ - r && pz < c.maxZ + r) {
        blockedX = true;
      }
      if (px > c.minX - r && px < c.maxX + r && nextZ > c.minZ - r && nextZ < c.maxZ + r) {
        blockedZ = true;
      }
    }
  }

  return {
    x: blockedX ? px : nextX,
    z: blockedZ ? pz : nextZ,
    blockedX,
    blockedZ,
  };
}

/** Highest crate top the player is standing on (or overlapping) at this XZ. */
export function findSupportHeight(
  px: number,
  py: number,
  pz: number,
  crates: readonly CrateBounds[]
): number {
  let supportY = 0;
  for (const c of crates) {
    if (px >= c.minX - 0.3 && px <= c.maxX + 0.3 && pz >= c.minZ - 0.3 && pz <= c.maxZ + 0.3) {
      if (py >= c.height - 0.45) {
        supportY = Math.max(supportY, c.height);
      }
    }
  }
  return supportY;
}
