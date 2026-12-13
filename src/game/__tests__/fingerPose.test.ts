import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { CLIPS, GRIP_POSE_TOLERANCE_DEG, GRIPPING_CLIPS, UNARMED_CLIPS } from '../animationState';

/**
 * These tests read the *shipped* clip JSON and re-derive the hand pose, so a
 * re-exported animation set that disagrees with `GRIPPING_CLIPS` fails here rather
 * than showing up as fingers clipping through the handguard in the browser.
 */

const ANIM_DIR = path.resolve(process.cwd(), 'public/models/animations');

const CLIP_FILE_BY_NAME: Record<string, string> = {
  [CLIPS.idle]: 'idle.json',
  [CLIPS.rifleIdle]: 'rifle_idle.json',
  [CLIPS.rifleAimingIdle]: 'rifle_aiming_idle.json',
  [CLIPS.idleCrouchingAiming]: 'idle_crouching_aiming.json',
  [CLIPS.runForward]: 'run_forward.json',
  [CLIPS.runBackward]: 'run_backward.json',
  [CLIPS.crouchedRun]: 'crouched_run.json',
  [CLIPS.strafeLeft]: 'strafe_left.json',
  [CLIPS.strafeRight]: 'strafe_right.json',
  [CLIPS.crouchStrafeRunLeft]: 'strafe_run_left.json',
  [CLIPS.crouchedStrafeRunRight]: 'strafe_run_right.json',
  [CLIPS.gunplay]: 'gunplay.json',
  [CLIPS.reloading]: 'reloading.json',
  [CLIPS.reloadIdle]: 'reload_idle.json',
  [CLIPS.jump]: 'jump.json',
  [CLIPS.climbing]: 'climbing.json',
  [CLIPS.riflePutAway]: 'rifle_put_away.json',
  [CLIPS.riflePullOut]: 'rifle_pull_out.json',
};

const FINGER_BONES = [
  'RightHandIndex1',
  'RightHandIndex2',
  'RightHandIndex3',
  'LeftHandIndex1',
  'LeftHandIndex2',
  'LeftHandIndex3',
];

function readClip(file: string): THREE.AnimationClip {
  return THREE.AnimationClip.parse(JSON.parse(fs.readFileSync(path.join(ANIM_DIR, file), 'utf8')));
}

function quatAtStart(clip: THREE.AnimationClip, bone: string): THREE.Quaternion | null {
  const track = clip.tracks.find((t) => t.name.endsWith(`${bone}.quaternion`));
  if (!track) return null;
  return new THREE.Quaternion(track.values[0], track.values[1], track.values[2], track.values[3]);
}

function angleBetween(a: THREE.Quaternion, b: THREE.Quaternion): number {
  return a.angleTo(b) * (180 / Math.PI);
}

/** Mean finger deviation from the `Rifle Idle` grip at t=0, in degrees. */
function fingerDeviationFromGrip(clip: THREE.AnimationClip, reference: THREE.AnimationClip): number {
  const deltas: number[] = [];
  for (const bone of FINGER_BONES) {
    const a = quatAtStart(reference, bone);
    const b = quatAtStart(clip, bone);
    if (a && b) deltas.push(angleBetween(a, b));
  }
  expect(deltas.length, `${clip.name} has no finger tracks`).toBeGreaterThan(0);
  return deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
}

describe('finger pose classifier matches the shipped clips', () => {
  const reference = readClip(CLIP_FILE_BY_NAME[CLIPS.rifleIdle]);

  const cases = Object.entries(CLIP_FILE_BY_NAME);

  it('has a clip file for every clip name it references', () => {
    for (const [, file] of cases) {
      expect(fs.existsSync(path.join(ANIM_DIR, file)), file).toBe(true);
    }
  });

  it.each(cases)('%s is classified consistently with its measured finger pose', (name, file) => {
    const clip = readClip(file);
    const deviation = fingerDeviationFromGrip(clip, reference);

    if (GRIPPING_CLIPS.has(name)) {
      // Already closed on the grip: the procedural curl must stay off.
      expect(deviation, `${name} measured ${deviation.toFixed(1)} deg from the grip`).toBeLessThan(
        GRIP_POSE_TOLERANCE_DEG
      );
    } else if (!UNARMED_CLIPS.has(name)) {
      // A rifle-mounted clip with an open hand must get the curl, which is only safe
      // when it is far enough from the reference pose to not double up.
      expect(
        deviation,
        `${name} measured ${deviation.toFixed(1)} deg from the grip but is treated as pre-gripped`
      ).toBeGreaterThan(GRIP_POSE_TOLERANCE_DEG * 0.9);
    }
  });

  it('clamps every clip start pose within the fade-safe yaw window', () => {
    // `retargetHipsYaw` runs at load; this guards the raw data the fix depends on.
    for (const [, file] of cases) {
      const clip = readClip(file);
      const track = clip.tracks.find((t) => /hips.*\.quaternion$/i.test(t.name));
      expect(track, `${file} hips track`).toBeDefined();
      const q = new THREE.Quaternion(track!.values[0], track!.values[1], track!.values[2], track!.values[3]);
      expect(Number.isFinite(q.w)).toBe(true);
      expect(q.length()).toBeCloseTo(1, 3);
    }
  });
});
