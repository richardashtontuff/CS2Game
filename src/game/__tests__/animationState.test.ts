import { describe, expect, it } from 'vitest';
import {
  CLIPS,
  GRIPPING_CLIPS,
  UNARMED_CLIPS,
  WEAPON_MOUNTED_CLIPS,
  adaptiveFade,
  fadeFor,
  gripBlendFor,
  resolveGameClip,
  shouldRestartAction,
  type GameAnimInput,
} from '../animationState';

const ALL_CLIPS = Object.values(CLIPS) as string[];

function input(overrides: Partial<GameAnimInput> = {}): GameAnimInput {
  return {
    available: ALL_CLIPS,
    isMantling: false,
    mantlePhase: 'ledge_mantle',
    isJumping: false,
    isReloading: false,
    isMoving: false,
    forwardInput: 0,
    strafeInput: 0,
    isCrouching: false,
    isAiming: false,
    gunplayTimer: 0,
    activeKey: CLIPS.rifleIdle,
    ...overrides,
  };
}

describe('clip sets', () => {
  it('never classifies one clip as both gripping and unarmed', () => {
    for (const clip of GRIPPING_CLIPS) {
      expect(UNARMED_CLIPS.has(clip), `${clip} is in both sets`).toBe(false);
    }
  });

  it('keeps reload mounted so the rifle does not float', () => {
    expect(WEAPON_MOUNTED_CLIPS.has(CLIPS.reloading)).toBe(true);
    expect(WEAPON_MOUNTED_CLIPS.has(CLIPS.reloadIdle)).toBe(true);
    expect(GRIPPING_CLIPS.has(CLIPS.reloading)).toBe(false);
  });

  it('regression: both crouch-strafe variants are classified identically', () => {
    // The old code listed `Crouch Strafe Run *Left*` as gripping but animated the
    // *Right* one, so finger curl ran on the wrong clip.
    expect(GRIPPING_CLIPS.has(CLIPS.crouchStrafeRunLeft)).toBe(true);
    expect(GRIPPING_CLIPS.has(CLIPS.crouchedStrafeRunRight)).toBe(true);
  });

  it('regression: open-handed rifle clips are NOT in the gripping set', () => {
    // Measured: these have ~30 degree finger deviation from the reference grip, so
    // skipping the curl left the palm open around the handguard.
    for (const clip of [CLIPS.gunplay, CLIPS.idleCrouchingAiming, CLIPS.runForward, CLIPS.runBackward]) {
      expect(GRIPPING_CLIPS.has(clip), clip).toBe(false);
    }
  });
});

describe('resolveGameClip', () => {
  it('returns null only when the mixer has no clips', () => {
    expect(resolveGameClip(input({ available: [] }))).toBeNull();
  });

  it('prioritises mantle phases over everything else', () => {
    const decision = resolveGameClip(
      input({ isMantling: true, mantlePhase: 'unequip', isJumping: true, gunplayTimer: 1 })
    );
    expect(decision?.key).toBe(CLIPS.riflePutAway);
  });

  it('falls through to ClimbMantle when a phase clip is missing', () => {
    const decision = resolveGameClip(
      input({ isMantling: true, mantlePhase: 'reequip', available: [CLIPS.climbMantle] })
    );
    expect(decision?.key).toBe(CLIPS.climbMantle);
  });

  it('plays jump before reload', () => {
    const decision = resolveGameClip(input({ isJumping: true, isReloading: true }));
    expect(decision?.key).toBe(CLIPS.jump);
  });

  it('uses the stationary reload while idle and the moving reload while running', () => {
    expect(resolveGameClip(input({ isReloading: true }))?.key).toBe(CLIPS.reloadIdle);
    expect(resolveGameClip(input({ isReloading: true, isMoving: true, forwardInput: 1 }))?.key).toBe(
      CLIPS.reloading
    );
  });

  it('loops gunplay so it restarts during automatic fire', () => {
    const decision = resolveGameClip(input({ gunplayTimer: 0.1 }));
    expect(decision?.key).toBe(CLIPS.gunplay);
    expect(decision?.loopOnce).toBe(false);
  });

  it('prefers strafe clips when strafe dominates', () => {
    expect(resolveGameClip(input({ isMoving: true, strafeInput: -1, forwardInput: 0.2 }))?.key).toBe(
      CLIPS.strafeLeft
    );
    expect(resolveGameClip(input({ isMoving: true, strafeInput: 1, forwardInput: 0.2 }))?.key).toBe(
      CLIPS.strafeRight
    );
  });

  it('mirrors the left strafe when the right clip is missing', () => {
    const available = ALL_CLIPS.filter((c) => c !== CLIPS.strafeRight && c !== CLIPS.crouchedStrafeRunRight);
    const decision = resolveGameClip(input({ available, isMoving: true, strafeInput: 1 }));
    expect(decision?.key).toBe(CLIPS.strafeLeft);
    expect(decision?.timeScale).toBeLessThan(0);
  });

  it('runs backwards on negative forward input', () => {
    expect(resolveGameClip(input({ isMoving: true, forwardInput: -1 }))?.key).toBe(CLIPS.runBackward);
  });

  it('prefers the crouched run while aiming', () => {
    expect(resolveGameClip(input({ isMoving: true, forwardInput: 1, isAiming: true }))?.key).toBe(
      CLIPS.crouchedRun
    );
  });

  it('idles into crouch, then aim, then rifle idle', () => {
    expect(resolveGameClip(input({ isCrouching: true }))?.key).toBe(CLIPS.idleCrouchingAiming);
    expect(resolveGameClip(input({ isAiming: true }))?.key).toBe(CLIPS.rifleAimingIdle);
    expect(resolveGameClip(input())?.key).toBe(CLIPS.rifleIdle);
  });

  it('degrades to Idle when there are no rifle clips', () => {
    expect(resolveGameClip(input({ available: [CLIPS.idle] }))?.key).toBe(CLIPS.idle);
  });
});

describe('gripBlendFor', () => {
  it('leaves the arms alone for unarmed clips', () => {
    expect(gripBlendFor(CLIPS.idle, true, false)).toEqual({ ik: 0, grip: 0, curlFingers: false });
    expect(gripBlendFor(CLIPS.climbMantle, true, true)).toEqual({ ik: 0, grip: 0, curlFingers: false });
  });

  it('keeps the rifle mounted during a reload but drops IK', () => {
    const blend = gripBlendFor(CLIPS.reloading, true, false);
    expect(blend.grip).toBe(1);
    expect(blend.ik).toBe(0);
    expect(blend.curlFingers).toBe(false);
  });

  it('never curls fingers on clips that already animate them', () => {
    for (const clip of GRIPPING_CLIPS) {
      expect(gripBlendFor(clip, true, false).curlFingers, clip).toBe(false);
    }
  });

  it('curls fingers on rifle poses authored with open hands', () => {
    // Measured ~30 degrees from the reference grip: the palm must close around the gun.
    for (const clip of [CLIPS.runForward, CLIPS.gunplay, CLIPS.idleCrouchingAiming]) {
      expect(gripBlendFor(clip, true, false).curlFingers, clip).toBe(true);
    }
  });

  it('pins the arms when aiming on a clip that is already gripping', () => {
    expect(gripBlendFor(CLIPS.rifleAimingIdle, true, true).ik).toBe(1);
    expect(gripBlendFor(CLIPS.strafeLeft, true, true).ik).toBe(1);
  });

  it('leaves the arm track alone when moving with an open hand', () => {
    // Run Forward is authored with an open palm; the clip must own the arm swing and
    // only the fingers get curled, otherwise the IK fights the run cycle.
    expect(gripBlendFor(CLIPS.runForward, true, false)).toEqual({ ik: 0, grip: 1, curlFingers: true });
  });
});

describe('shouldRestartAction', () => {
  const action = (time: number, duration: number) => ({
    time,
    paused: false,
    getClip: () => ({ duration }),
  });

  it('always restarts one-shot actions', () => {
    expect(shouldRestartAction(action(0, 1), true)).toBe(true);
  });

  it('regression: restarts a clamped one-shot loop so Gunplay resyncs with recoil', () => {
    // Gunplay is 0.20 s; auto-fire re-triggers every 0.105 s and the old code
    // left the action clamped on its final frame.
    expect(shouldRestartAction(action(0.2, 0.2), false)).toBe(true);
  });

  it('does not restart a clip that is still mid-play', () => {
    expect(shouldRestartAction(action(0.05, 0.2), false)).toBe(false);
  });

  it('is safe for zero-duration clips', () => {
    expect(shouldRestartAction(action(0, 0), false)).toBe(false);
  });
});

describe('fades', () => {
  it('uses a longer fade when leaving a mantle', () => {
    expect(fadeFor(CLIPS.climbMantle)).toBeGreaterThan(fadeFor(CLIPS.rifleIdle));
  });

  it('shortens the fade for clips whose start pose differs a lot', () => {
    const base = 0.16;
    expect(adaptiveFade(base, 0)).toBe(base);
    expect(adaptiveFade(base, (59 * Math.PI) / 180)).toBeLessThan(base);
    expect(adaptiveFade(base, (59 * Math.PI) / 180)).toBeGreaterThanOrEqual(0.08);
  });
});
