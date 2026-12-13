/**
 * Pure animation-state logic for the game loop.
 *
 * Everything here is deliberately side-effect free and framework free so it can be
 * unit tested in Node without a WebGL context. `ThreeCanvas` is the only caller that
 * wires these decisions to the `AnimationMixer`.
 */

/** Clip names the codebase relies on, kept in one place so regexes cannot drift. */
export const CLIPS = {
  idle: 'Idle',
  running: 'Running',
  rifleIdle: 'Rifle Idle',
  rifleAimingIdle: 'Rifle Aiming Idle',
  idleCrouchingAiming: 'Idle Crouching Aiming',
  runForward: 'Run Forward',
  runBackward: 'Run Backward',
  crouchedRun: 'Crouched Run',
  strafeLeft: 'Strafe Left',
  strafeRight: 'Strafe Right',
  crouchStrafeRunLeft: 'Crouch Strafe Run Left',
  crouchedStrafeRunRight: 'Crouched Strafe Run Right',
  gunplay: 'Gunplay',
  reloading: 'Reloading',
  reloadIdle: 'Reload Idle',
  jump: 'Jump',
  climbing: 'Climbing',
  climbLoop: 'ClimbLoop',
  climbMantle: 'ClimbMantle',
  riflePutAway: 'Rifle Put Away',
  riflePullOut: 'Rifle Pull Out',
} as const;

/**
 * Clips whose finger pose already matches the rifle grip.
 *
 * Measured, not guessed: each clip's `HandIndex1-3` quaternions at t=0 were compared
 * with `Rifle Idle` (the reference grip). Clips below ~18 degrees mean deviation keep
 * the procedural curl off so it cannot stack; clips above ~25 degrees are authored with
 * an open hand and *do* need the curl to close around the pistol grip and handguard.
 *
 * `src/game/__tests__/fingerPose.test.ts` re-measures this from the shipped JSON, so a
 * re-exported clip set fails the build instead of silently clipping.
 */
export const GRIPPING_CLIPS: ReadonlySet<string> = new Set<string>([
  CLIPS.rifleIdle,
  CLIPS.rifleAimingIdle,
  CLIPS.crouchedRun,
  CLIPS.strafeLeft,
  CLIPS.strafeRight,
  CLIPS.crouchStrafeRunLeft,
  CLIPS.crouchedStrafeRunRight,
]);

/**
 * Maximum mean finger deviation (degrees) from the reference grip for a clip to be
 * considered "already gripping". Anything further away gets the procedural curl.
 */
export const GRIP_POSE_TOLERANCE_DEG = 20;

/**
 * Clips where the rifle is out of the hands (unarmed locomotion, climbing, reload,
 * holster transitions). Grip IK must fade out so the arm track owns the pose.
 */
export const UNARMED_CLIPS: ReadonlySet<string> = new Set<string>([
  CLIPS.idle,
  CLIPS.running,
  CLIPS.jump,
  CLIPS.climbing,
  CLIPS.climbLoop,
  CLIPS.climbMantle,
  CLIPS.reloading,
  CLIPS.reloadIdle,
  CLIPS.riflePutAway,
  CLIPS.riflePullOut,
]);

/**
 * Clips that keep the rifle mounted in the hand (the prop stays parented to
 * `RightHand`) while grip IK may be suppressed.
 *
 * This is every rifle-carrying locomotion/combat clip *plus* the reloads. Unarmed
 * clips (idle, jump, climb) and the holster transitions are deliberately excluded:
 * during those the rifle belongs on the back holster, not in the palm.
 */
export const WEAPON_MOUNTED_CLIPS: ReadonlySet<string> = new Set<string>([
  ...GRIPPING_CLIPS,
  // Rifle-authored but open-handed: the prop still has to follow the hand.
  CLIPS.gunplay,
  CLIPS.idleCrouchingAiming,
  CLIPS.runForward,
  CLIPS.runBackward,
  // Reloads keep the rifle in hand while the arm animates the magazine change.
  CLIPS.reloading,
  CLIPS.reloadIdle,
]);

export type GameAnimInput = {
  /** Clip keys currently registered on the mixer. */
  available: readonly string[];
  isMantling: boolean;
  mantlePhase: 'unequip' | 'climb_wall' | 'ledge_mantle' | 'reequip';
  isJumping: boolean;
  isReloading: boolean;
  isMoving: boolean;
  forwardInput: number;
  strafeInput: number;
  isCrouching: boolean;
  isAiming: boolean;
  /** Seconds of leftover gun-play recoil timer. */
  gunplayTimer: number;
  /** Currently playing clip key, used for fade tuning. */
  activeKey: string;
};

export type GameAnimDecision = {
  key: string;
  timeScale: number;
  loopOnce: boolean;
  fade: number;
};

const has = (available: readonly string[], key: string) => available.includes(key);

/** Crossfade duration, lengthened when leaving a pose that sits far from locomotion. */
export function fadeFor(activeKey: string): number {
  return activeKey === CLIPS.climbMantle || activeKey === CLIPS.riflePullOut ? 0.24 : 0.16;
}

/**
 * Chooses the clip that should be playing this frame.
 *
 * Precedence: mantle phases -> jump -> reload -> gunplay -> strafe -> locomotion -> idle.
 * Returns `null` when the mixer has no clips at all.
 */
export function resolveGameClip(input: GameAnimInput): GameAnimDecision | null {
  const a = input.available;
  const fade = fadeFor(input.activeKey);

  if (input.isMantling) {
    switch (input.mantlePhase) {
      case 'unequip':
        if (has(a, CLIPS.riflePutAway)) {
          return { key: CLIPS.riflePutAway, timeScale: 2.6, loopOnce: true, fade: 0.12 };
        }
        break;
      case 'climb_wall':
        if (has(a, CLIPS.climbLoop)) {
          return { key: CLIPS.climbLoop, timeScale: 1.45, loopOnce: false, fade: 0.14 };
        }
        break;
      case 'reequip':
        if (has(a, CLIPS.riflePullOut)) {
          return { key: CLIPS.riflePullOut, timeScale: 2.4, loopOnce: true, fade: 0.2 };
        }
        break;
      case 'ledge_mantle':
        break;
    }
    if (has(a, CLIPS.climbMantle)) {
      return { key: CLIPS.climbMantle, timeScale: 1.75, loopOnce: true, fade: 0.14 };
    }
    if (has(a, CLIPS.climbing)) {
      return { key: CLIPS.climbing, timeScale: 1.8, loopOnce: false, fade: 0.14 };
    }
    return null;
  }

  if (input.isJumping && has(a, CLIPS.jump)) {
    return { key: CLIPS.jump, timeScale: 1.0, loopOnce: true, fade };
  }

  if (input.isReloading) {
    // Stationary reload uses the dedicated idle clip; moving reload keeps the legs moving.
    const useIdleReload = !input.isMoving && has(a, CLIPS.reloadIdle);
    const key = useIdleReload ? CLIPS.reloadIdle : CLIPS.reloading;
    if (has(a, key)) {
      const timeScale = useIdleReload ? 2.0 : 2.2;
      return { key, timeScale, loopOnce: true, fade: 0.14 };
    }
  }

  if (
    input.gunplayTimer > 0 &&
    !input.isMoving &&
    !input.isCrouching &&
    !input.isAiming &&
    has(a, CLIPS.gunplay)
  ) {
    return { key: CLIPS.gunplay, timeScale: 1.15, loopOnce: false, fade: 0.08 };
  }

  const crouchedOrAiming = input.isCrouching || input.isAiming;

  if (Math.abs(input.strafeInput) > Math.abs(input.forwardInput)) {
    if (input.strafeInput < 0) {
      if (crouchedOrAiming && has(a, CLIPS.crouchStrafeRunLeft)) {
        return { key: CLIPS.crouchStrafeRunLeft, timeScale: 0.9, loopOnce: false, fade };
      }
      if (has(a, CLIPS.strafeLeft)) {
        return { key: CLIPS.strafeLeft, timeScale: 0.95, loopOnce: false, fade };
      }
    } else {
      if (crouchedOrAiming && has(a, CLIPS.crouchedStrafeRunRight)) {
        return { key: CLIPS.crouchedStrafeRunRight, timeScale: 0.9, loopOnce: false, fade };
      }
      if (has(a, CLIPS.strafeRight)) {
        return { key: CLIPS.strafeRight, timeScale: 0.95, loopOnce: false, fade };
      }
      if (has(a, CLIPS.strafeLeft)) {
        // Mirror the left strafe when the right clip is missing.
        return { key: CLIPS.strafeLeft, timeScale: -0.95, loopOnce: false, fade };
      }
    }
  } else if (input.isMoving) {
    if (input.forwardInput < 0 && has(a, CLIPS.runBackward)) {
      return { key: CLIPS.runBackward, timeScale: 0.82, loopOnce: false, fade };
    }
    if (crouchedOrAiming && has(a, CLIPS.crouchedRun)) {
      return { key: CLIPS.crouchedRun, timeScale: 0.88, loopOnce: false, fade };
    }
    if (has(a, CLIPS.runForward)) {
      return { key: CLIPS.runForward, timeScale: 0.82, loopOnce: false, fade };
    }
    if (has(a, CLIPS.running)) {
      return {
        key: CLIPS.running,
        timeScale: input.forwardInput >= 0 ? 1.0 : -0.85,
        loopOnce: false,
        fade,
      };
    }
  } else if (input.isCrouching && has(a, CLIPS.idleCrouchingAiming)) {
    return { key: CLIPS.idleCrouchingAiming, timeScale: 1.0, loopOnce: false, fade };
  } else if (input.isAiming && has(a, CLIPS.rifleAimingIdle)) {
    return { key: CLIPS.rifleAimingIdle, timeScale: 1.0, loopOnce: false, fade };
  } else if (has(a, CLIPS.rifleIdle)) {
    return { key: CLIPS.rifleIdle, timeScale: 1.0, loopOnce: false, fade };
  } else if (has(a, CLIPS.idle)) {
    return { key: CLIPS.idle, timeScale: 1.0, loopOnce: false, fade };
  } else if (has(a, CLIPS.running)) {
    return { key: CLIPS.running, timeScale: 1.0, loopOnce: false, fade };
  }

  return null;
}

export type GripBlend = {
  /** Weight of the two-bone arm IK that pins the hands to the rifle. */
  ik: number;
  /** Weight that keeps the rifle parented into the palm. */
  grip: number;
  /** Whether the per-frame procedural finger curl should run. */
  curlFingers: boolean;
};

/**
 * Decides the per-frame grip/IK weights for a clip.
 *
 * Fixes the two overlap classes:
 *  - reload keeps the rifle mounted (`grip` high) while IK is off;
 *  - procedural finger curl is skipped whenever the clip already animates fingers,
 *    and is idempotent (never accumulates) because the caller restores the pose first.
 */
export function gripBlendFor(activeKey: string, isGame: boolean, isAimingOrFiring: boolean): GripBlend {
  const mounted = WEAPON_MOUNTED_CLIPS.has(activeKey);
  const gripping = GRIPPING_CLIPS.has(activeKey);

  if (!mounted) {
    return { ik: 0, grip: 0, curlFingers: false };
  }

  // Reload keeps the rifle in the hand but must NOT get the procedural curl: the
  // reload clip already animates the fingers around the magazine, and stacking a
  // curl on top is what drove the hand through the receiver.
  const isReload = activeKey === CLIPS.reloading || activeKey === CLIPS.reloadIdle;
  const curlFingers = !gripping && !isReload;

  // Aiming/firing pins the hands to the crosshair. Otherwise the clip pose leads and
  // the hand only needs to stay wrapped around the pistol grip / handguard.
  const ik = isGame ? (isAimingOrFiring || gripping ? 1 : 0) : gripping && isAimingOrFiring ? 1 : 0;
  return { ik, grip: 1, curlFingers };
}

/**
 * `switchClip` restart policy.
 *
 * One-shot actions that already finished must be rewound, otherwise a clip shorter
 * than its re-trigger interval (Gunplay is 0.20 s and auto-fire repeats every
 * 0.105 s) clamps on its last frame and desyncs from the weapon recoil.
 */
export function shouldRestartAction(
  action: { time: number; getClip(): { duration: number }; paused: boolean },
  loopOnce: boolean
): boolean {
  if (loopOnce) return true;
  const duration = action.getClip().duration;
  if (!Number.isFinite(duration) || duration <= 0) return false;
  // 1e-3 tolerance so "== duration" after clampWhenFinished still counts as finished.
  return action.time >= duration - 1e-3;
}

/**
 * Shortens the perceptible pose pop when a long crossfade starts from a clip whose
 * hips face a very different direction. Kept as a pure curve so it is testable and
 * cannot be accidentally regressed into "always max fade".
 */
export function adaptiveFade(baseFade: number, startPoseDeltaRad: number): number {
  const DEG = Math.PI / 180;
  const delta = Math.abs(startPoseDeltaRad);
  if (delta < 15 * DEG) return baseFade;
  if (delta > 60 * DEG) return Math.max(baseFade * 0.55, 0.08);
  const t = (delta - 15 * DEG) / (45 * DEG);
  return baseFade * (1 - 0.45 * t);
}
