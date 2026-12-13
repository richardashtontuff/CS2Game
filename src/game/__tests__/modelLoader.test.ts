import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import {
  createClimbingSubclips,
  normalizeClipTracks,
  retargetHipsYaw,
  yawOnly,
} from '../../utils/modelLoader';

const ANIM_DIR = path.resolve(process.cwd(), 'public/models/animations');

function loadClip(file: string): THREE.AnimationClip {
  return THREE.AnimationClip.parse(JSON.parse(fs.readFileSync(path.join(ANIM_DIR, file), 'utf8')));
}

function hipsQuatAtStart(clip: THREE.AnimationClip): THREE.Quaternion {
  const track = clip.tracks.find((t) => /hips.*\.quaternion$/i.test(t.name));
  if (!track) throw new Error(`no hips track in ${clip.name}`);
  return new THREE.Quaternion(track.values[0], track.values[1], track.values[2], track.values[3]);
}

function yawDegrees(q: THREE.Quaternion): number {
  return yawOnly(q).angleTo(new THREE.Quaternion()) * (180 / Math.PI);
}

/** The shipped clip set the game loads in `App.tsx`. */
const CLIP_FILES = [
  'idle.json',
  'rifle_idle.json',
  'rifle_aiming_idle.json',
  'idle_crouching_aiming.json',
  'run_forward.json',
  'run_backward.json',
  'crouched_run.json',
  'strafe_left.json',
  'strafe_right.json',
  'strafe_run_left.json',
  'strafe_run_right.json',
  'gunplay.json',
  'reloading.json',
  'reload_idle.json',
  'jump.json',
  'climbing.json',
  'rifle_put_away.json',
  'rifle_pull_out.json',
];

describe('shipped animation clips', () => {
  it('all parse and contain a hips rotation track', () => {
    for (const file of CLIP_FILES) {
      const clip = loadClip(file);
      expect(clip.duration, file).toBeGreaterThan(0);
      expect(
        clip.tracks.some((t) => /hips.*\.quaternion$/i.test(t.name)),
        file
      ).toBe(true);
    }
  });

  it('every clip animates the arm and hand bones the IK drives', () => {
    const required = ['RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftHand'];
    for (const file of CLIP_FILES) {
      const names = loadClip(file).tracks.map((t) => t.name);
      for (const bone of required) {
        expect(
          names.some((n) => new RegExp(`${bone}\\.quaternion$`, 'i').test(n)),
          `${file} missing ${bone}`
        ).toBe(true);
      }
    }
  });
});

describe('retargetHipsYaw', () => {
  it('collapses the measured 33-59 degree start-pose spread onto the reference', () => {
    const reference = yawOnly(hipsQuatAtStart(loadClip('rifle_idle.json')));
    const spreadBefore: number[] = [];
    const spreadAfter: number[] = [];

    for (const file of ['gunplay.json', 'idle.json', 'rifle_aiming_idle.json', 'run_forward.json']) {
      const clip = loadClip(file);
      spreadBefore.push(Math.abs(yawDegrees(hipsQuatAtStart(clip)) - yawDegrees(reference)));

      const retargeted = clip.clone();
      retargetHipsYaw(retargeted, reference);
      const after = yawOf(retargeted);
      spreadAfter.push(Math.abs(after - yawDegrees(reference)));
    }

    // Regression: the original clips start up to 59 degrees apart, which a 0.16 s
    // crossfade sweeps the torso (and the hand-parented rifle) through.
    expect(Math.max(...spreadBefore)).toBeGreaterThan(30);
    // After retargeting every clip starts within a couple of degrees of the reference.
    expect(Math.max(...spreadAfter)).toBeLessThan(2);
  });

  it('preserves quaternion normality', () => {
    const clip = loadClip('gunplay.json');
    retargetHipsYaw(clip, yawOnly(hipsQuatAtStart(loadClip('rifle_idle.json'))));
    const track = clip.tracks.find((t) => /hips.*\.quaternion$/i.test(t.name))!;
    for (let i = 0; i < track.values.length; i += 4) {
      const q = new THREE.Quaternion(
        track.values[i],
        track.values[i + 1],
        track.values[i + 2],
        track.values[i + 3]
      );
      expect(q.length()).toBeCloseTo(1, 5);
    }
  });

  it('is a no-op for clips without a hips track', () => {
    const clip = new THREE.AnimationClip('empty', 1, [
      new THREE.QuaternionKeyframeTrack('Bone.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    expect(() => retargetHipsYaw(clip, new THREE.Quaternion())).not.toThrow();
  });
});

function yawOf(clip: THREE.AnimationClip): number {
  return (yawOnly(hipsQuatAtStart(clip)).angleTo(new THREE.Quaternion()) * 180) / Math.PI;
}

describe('normalizeClipTracks', () => {
  it('zeroes horizontal hip motion so clips play in place', () => {
    const clip = normalizeClipTracks(loadClip('run_forward.json'));
    const track = clip.tracks.find((t) => t.name.endsWith('.position') && /hips/i.test(t.name));
    expect(track).toBeDefined();
    for (let i = 0; i < track!.values.length; i += 3) {
      expect(track!.values[i]).toBe(0);
      expect(track!.values[i + 2]).toBe(0);
    }
  });

  it('does not mutate the source clip', () => {
    const source = loadClip('run_forward.json');
    const before = source.tracks.find((t) => /hips.*\.position/i.test(t.name))!.values.slice();
    normalizeClipTracks(source);
    const after = source.tracks.find((t) => /hips.*\.position/i.test(t.name))!.values;
    expect(Array.from(after)).toEqual(Array.from(before));
  });

  it('trims Jump to roughly one second of takeoff-to-landing', () => {
    const jump = normalizeClipTracks(loadClip('jump.json'));
    expect(jump.duration).toBeGreaterThan(0.7);
    expect(jump.duration).toBeLessThan(1.2);
  });

  it('clamps the Jump hip height into the takeoff arc', () => {
    const jump = normalizeClipTracks(loadClip('jump.json'));
    const track = jump.tracks.find((t) => t.name.endsWith('.position') && /hips/i.test(t.name))!;
    for (let i = 1; i < track.values.length; i += 3) {
      expect(track.values[i]).toBeGreaterThanOrEqual(43.5);
      expect(track.values[i]).toBeLessThanOrEqual(58);
    }
  });
});

describe('createClimbingSubclips', () => {
  it('splits Climbing into a loop and a mantle', () => {
    const [loop, mantle] = createClimbingSubclips(loadClip('climbing.json'));
    expect(loop.name).toBe('ClimbLoop');
    expect(mantle.name).toBe('ClimbMantle');
    expect(loop.duration).toBeGreaterThan(0);
    expect(mantle.duration).toBeGreaterThan(loop.duration);
  });

  it('starts the mantle below the ledge and ends it standing on top', () => {
    const [, mantle] = createClimbingSubclips(loadClip('climbing.json'));
    const track = mantle.tracks.find((t) => t.name.endsWith('.position') && /hips/i.test(t.name))!;
    const ys: number[] = [];
    for (let i = 1; i < track.values.length; i += 3) ys.push(track.values[i]);

    // The mantle begins hanging below the lip (negative hip offset) ...
    expect(ys[0]).toBeLessThan(0);
    // ... and rises monotonically to a standing hip height by the last frame.
    expect(ys[ys.length - 1]).toBeGreaterThan(0);
    expect(ys[ys.length - 1]).toBeLessThan(44.5);
    expect(Math.max(...ys)).toBeLessThan(44.5);
    const rises = ys.filter((y, i) => i > 0 && y > ys[i - 1]).length;
    expect(rises).toBeGreaterThan(ys.length * 0.6);
  });

  it('keeps the climb loop in place horizontally', () => {
    const [loop] = createClimbingSubclips(loadClip('climbing.json'));
    const track = loop.tracks.find((t) => t.name.endsWith('.position') && /hips/i.test(t.name))!;
    for (let i = 0; i < track.values.length; i += 3) {
      expect(track.values[i]).toBe(0);
      expect(track.values[i + 2]).toBe(0);
    }
  });
});
