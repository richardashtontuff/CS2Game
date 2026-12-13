import { describe, expect, it } from 'vitest';
import { INITIAL_GAME_STATE, type GameState } from '../../types';
import {
  applyDroneHit,
  applyGemCollect,
  applyPlayerDamage,
  isObjectiveComplete,
  resetGameState,
  withField,
  withVictoryLatched,
} from '../gameStateTransitions';

const fresh = (): GameState => ({ ...INITIAL_GAME_STATE });

describe('victory latch', () => {
  it('regression: collecting a gem after winning can no longer clear victory', () => {
    // The old code wrote `isVictory: isVic` on every gem, so grabbing one gem with
    // every drone dead re-evaluated to false and un-won the game.
    let state = fresh();
    state = { ...state, targetsDestroyed: state.totalTargets };
    state = applyGemCollect(state, 100);
    expect(state.isVictory).toBe(false); // gems not finished yet

    // Collect the remaining gems.
    while (state.gemsCollected < state.totalGems) {
      const before = state.isVictory;
      state = applyGemCollect(state, 100);
      expect(state.isVictory || !before).toBe(true);
    }
    expect(state.isVictory).toBe(true);

    // Any later transition must not clear it.
    state = applyPlayerDamage(state, 0);
    expect(state.isVictory).toBe(true);
  });

  it('regression: killing a drone after winning cannot clear victory either', () => {
    let state: GameState = { ...fresh(), gemsCollected: INITIAL_GAME_STATE.totalGems, isVictory: true };
    state = applyDroneHit(state, 50, true);
    expect(state.isVictory).toBe(true);
  });

  it('leaves the state object untouched when victory is already set', () => {
    const done: GameState = { ...fresh(), isVictory: true };
    expect(withVictoryLatched(done, false)).toBe(done);
  });
});

describe('objectives', () => {
  it('is complete only when both counters are done', () => {
    const base = fresh();
    expect(isObjectiveComplete(base)).toBe(false);
    expect(isObjectiveComplete({ ...base, gemsCollected: base.totalGems })).toBe(false);
    expect(
      isObjectiveComplete({ ...base, gemsCollected: base.totalGems, targetsDestroyed: base.totalTargets })
    ).toBe(true);
  });
});

describe('applyDroneHit', () => {
  it('awards points and kills the drone', () => {
    const state = applyDroneHit(fresh(), 50, true);
    expect(state.score).toBe(200); // 50 + 150 kill bonus
    expect(state.targetsDestroyed).toBe(1);
    expect(state.hitMarkerTicks).toBe(1);
  });

  it('does not count a non-lethal hit as a kill', () => {
    const state = applyDroneHit(fresh(), 50, false);
    expect(state.score).toBe(50);
    expect(state.targetsDestroyed).toBe(0);
  });

  it('does not mutate the previous state', () => {
    const before = fresh();
    applyDroneHit(before, 50, true);
    expect(before.score).toBe(0);
    expect(before.targetsDestroyed).toBe(0);
  });
});

describe('applyGemCollect', () => {
  it('awards points and counts the gem', () => {
    const state = applyGemCollect(fresh(), 100);
    expect(state.gemsCollected).toBe(1);
    expect(state.score).toBe(100);
    expect(state.isVictory).toBe(false);
  });
});

describe('applyPlayerDamage', () => {
  it('clamps health at zero and ends the run', () => {
    const state = applyPlayerDamage(fresh(), 250);
    expect(state.health).toBe(0);
    expect(state.isGameOver).toBe(true);
  });

  it('keeps playing while health remains', () => {
    const state = applyPlayerDamage(fresh(), 20);
    expect(state.health).toBe(80);
    expect(state.isGameOver).toBe(false);
  });
});

describe('resetGameState', () => {
  it('clears counters and transient HUD state', () => {
    const dirty: GameState = {
      ...fresh(),
      score: 999,
      ammo: 0,
      isReloading: true,
      isGameOver: true,
      isVictory: true,
      activeAnimation: 'Rifle Pull Out',
      nearLedge: true,
    };
    const reset = resetGameState();
    expect(reset.score).toBe(0);
    expect(reset.ammo).toBe(reset.maxAmmo);
    expect(reset.isReloading).toBe(false);
    expect(reset.isGameOver).toBe(false);
    expect(reset.isVictory).toBe(false);
    expect(reset.activeAnimation).toBe(INITIAL_GAME_STATE.activeAnimation);
    expect(reset.nearLedge).toBe(false);
    // Sanity: the dirty object is not the one returned.
    expect(dirty.score).toBe(999);
  });
});

describe('withField', () => {
  it('returns the same object when nothing changes', () => {
    const state = fresh();
    expect(withField(state, 'nearLedge', false)).toBe(state);
  });

  it('returns a new object when the value changes', () => {
    const state = fresh();
    const next = withField(state, 'nearLedge', true);
    expect(next).not.toBe(state);
    expect(next.nearLedge).toBe(true);
  });
});
