import { type GameState, INITIAL_GAME_STATE, INITIAL_AMMO } from '../types';

type Updater = (prev: GameState) => GameState;

/**
 * Pure game-state transitions.
 *
 * These used to live inline inside the rAF loop, where two of them were subtly wrong:
 * victory was assigned instead of latched, so picking up a gem after killing every
 * drone could clear an already-won game. Keeping the transitions pure makes each rule
 * reviewable and testable.
 */

/** Victory must latch: both objectives done, and never un-earnable once won. */
export function withVictoryLatched(state: GameState, justWon: boolean): GameState {
  const isVictory = state.isVictory || justWon;
  return isVictory === state.isVictory ? state : { ...state, isVictory };
}

export function isObjectiveComplete(state: GameState): boolean {
  return state.gemsCollected >= state.totalGems && state.targetsDestroyed >= state.totalTargets;
}

/** Apply a drone hit worth `points`, killing it when it drops to zero HP. */
export function applyDroneHit(state: GameState, points: number, killed: boolean): GameState {
  const nextScore = state.score + points + (killed ? 150 : 0);
  const nextTargets = killed ? state.targetsDestroyed + 1 : state.targetsDestroyed;
  const next: GameState = {
    ...state,
    score: nextScore,
    targetsDestroyed: nextTargets,
    hitMarkerTicks: state.hitMarkerTicks + 1,
  };
  return withVictoryLatched(next, isObjectiveComplete(next));
}

/** Collect a gem worth `points`. */
export function applyGemCollect(state: GameState, points: number): GameState {
  const next: GameState = {
    ...state,
    gemsCollected: state.gemsCollected + 1,
    score: state.score + points,
  };
  return withVictoryLatched(next, isObjectiveComplete(next));
}

/** Damage from a drone body-check. */
export function applyPlayerDamage(state: GameState, amount: number): GameState {
  const health = Math.max(0, state.health - amount);
  return { ...state, health, isGameOver: health <= 0 };
}

/** A hard reset must clear the *animation* state too, not just the counters. */
export function resetGameState(): GameState {
  return {
    ...INITIAL_GAME_STATE,
    ammo: INITIAL_AMMO,
    maxAmmo: INITIAL_AMMO,
    isReloading: false,
    activeAnimation: INITIAL_GAME_STATE.activeAnimation,
  };
}

/** Only write if the value actually changed, to avoid a re-render per frame. */
export function withField<K extends keyof GameState>(
  state: GameState,
  key: K,
  value: GameState[K]
): GameState {
  return state[key] === value ? state : { ...state, [key]: value };
}

export type { Updater };
