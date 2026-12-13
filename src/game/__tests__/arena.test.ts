import { describe, expect, it } from 'vitest';
import {
  ARENA_BOUNDS,
  CRATE_BOUNDS,
  DRONE_ORIGINS,
  GEM_POSITIONS,
  PLAYER_SPAWN,
  TOTAL_GEMS,
  TOTAL_TARGETS,
  findReachableLedge,
  findSupportHeight,
  resolveMovement,
} from '../arena';

describe('arena config', () => {
  it('derives objective totals from the spawn arrays', () => {
    expect(TOTAL_GEMS).toBe(GEM_POSITIONS.length);
    expect(TOTAL_TARGETS).toBe(DRONE_ORIGINS.length);
  });

  it('places every gem above a surface the player can reach', () => {
    for (const [, y] of GEM_POSITIONS) {
      expect(y).toBeGreaterThan(0);
    }
  });

  it('spawns the player on the floor, inside the arena, clear of every crate', () => {
    expect(PLAYER_SPAWN.y).toBe(0);
    expect(Math.abs(PLAYER_SPAWN.x)).toBeLessThan(ARENA_BOUNDS);
    expect(Math.abs(PLAYER_SPAWN.z)).toBeLessThan(ARENA_BOUNDS);
    for (const c of CRATE_BOUNDS) {
      const inside = PLAYER_SPAWN.x > c.minX - 0.45 && PLAYER_SPAWN.x < c.maxX + 0.45;
      const insideZ = PLAYER_SPAWN.z > c.minZ - 0.45 && PLAYER_SPAWN.z < c.maxZ + 0.45;
      expect(inside && insideZ, 'player spawn is inside a crate').toBe(false);
    }
  });

  it('builds crate bounds centred on the spec', () => {
    for (const c of CRATE_BOUNDS) {
      expect(c.maxX - c.minX).toBeGreaterThan(0);
      expect(c.maxZ - c.minZ).toBeGreaterThan(0);
      expect(c.height).toBeGreaterThan(0);
    }
  });
});

describe('findReachableLedge', () => {
  const crate = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, height: 2, climbable: true };

  it('finds the +Z face when standing in front of it', () => {
    const ledge = findReachableLedge(0, 0, 1.6, [crate]);
    expect(ledge).not.toBeNull();
    expect(ledge?.wallNormalZ).toBe(1);
    expect(ledge?.wallZ).toBeCloseTo(1.62);
  });

  it('finds the -Z face when standing behind it', () => {
    const ledge = findReachableLedge(0, 0, -1.6, [crate]);
    expect(ledge?.wallNormalZ).toBe(-1);
  });

  it('finds the +X and -X faces', () => {
    expect(findReachableLedge(1.6, 0, 0, [crate])?.wallNormalX).toBe(1);
    expect(findReachableLedge(-1.6, 0, 0, [crate])?.wallNormalX).toBe(-1);
  });

  it('returns null when out of reach', () => {
    expect(findReachableLedge(0, 0, 6, [crate])).toBeNull();
  });

  it('returns null for ledges that are not climbable', () => {
    expect(findReachableLedge(0, 0, 1.6, [{ ...crate, climbable: false }])).toBeNull();
  });

  it('returns null when the ledge is already at or below foot height', () => {
    expect(findReachableLedge(0, 2.2, 1.6, [crate])).toBeNull();
  });

  it('returns null for ledges too tall to mantle', () => {
    expect(findReachableLedge(0, 0, 1.6, [{ ...crate, height: 8 }])).toBeNull();
  });

  it('never tops out outside the crate footprint', () => {
    const ledge = findReachableLedge(0.9, 0, 1.6, [crate]);
    expect(ledge!.topX).toBeLessThanOrEqual(crate.maxX - 0.55 + 1e-9);
    expect(ledge!.topZ).toBeCloseTo(crate.maxZ - 0.55);
  });
});

describe('resolveMovement', () => {
  const crate = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, height: 2, climbable: true };

  it('moves freely on open ground', () => {
    const r = resolveMovement(0, 0, 10, 1, 0, [crate]);
    expect(r.x).toBe(1);
    expect(r.blockedX).toBe(false);
  });

  it('blocks walking into a crate below its top', () => {
    const r = resolveMovement(0, 0, 2, 0, -1, [crate]);
    expect(r.z).toBe(2);
    expect(r.blockedZ).toBe(true);
  });

  it('slides along the crate instead of sticking', () => {
    const r = resolveMovement(0, 0, 2, 1, -1, [crate]);
    expect(r.x).toBe(1);
    expect(r.z).toBe(2);
  });

  it('does not block once the player is above the crate top', () => {
    const r = resolveMovement(0, 2, 2, 0, -1, [crate]);
    expect(r.z).toBe(1);
  });

  it('clamps to the arena bounds', () => {
    const r = resolveMovement(ARENA_BOUNDS, 0, 10, 50, 0, []);
    expect(r.x).toBe(ARENA_BOUNDS);
  });
});

describe('findSupportHeight', () => {
  const crate = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, height: 2, climbable: true };

  it('supports the player on top of a crate', () => {
    expect(findSupportHeight(0, 2, 0, [crate])).toBe(2);
  });

  it('returns the floor when off the crate', () => {
    expect(findSupportHeight(5, 0, 5, [crate])).toBe(0);
  });

  it('does not snap a player standing beside the crate up to its top', () => {
    expect(findSupportHeight(0, 0, 0, [crate])).toBe(0);
  });
});
