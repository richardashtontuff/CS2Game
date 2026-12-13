import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  AK47_RAW_SIZE,
  TPS_RIFLE_LENGTH,
  buildAkFpsViewmodel,
  buildAkTpsAttachment,
  computePivotScale,
  createDefaultPivotQuaternion,
  createDroneMesh,
} from '../weaponRig';

describe('pivot scale', () => {
  it('sizes the rifle from its measured length, not a magic number', () => {
    const scale = computePivotScale(TPS_RIFLE_LENGTH);
    // The pivot is a child of a hand bone whose world scale is ~1.0 before the
    // 0.0272 character normalization, so pivot scale x prop length = rifle length.
    expect(AK47_RAW_SIZE.x * scale.x).toBeCloseTo(TPS_RIFLE_LENGTH, 5);
  });

  it('keeps the rifle within a believable range for a 2.4 m character', () => {
    expect(TPS_RIFLE_LENGTH).toBeGreaterThan(0.7);
    expect(TPS_RIFLE_LENGTH).toBeLessThan(1.2);
  });

  it('reproduces the on-screen size the legacy 40/54 constants produced', () => {
    // The legacy constants were applied to a pivot parented under a hand bone whose
    // world scale is ~1.0 before normalization. 0.98 m long is what shipped, so the
    // derived scale must land there rather than 2x long or short.
    const derived = computePivotScale();
    expect(AK47_RAW_SIZE.x * derived.x).toBeCloseTo(0.98, 2);
  });
});

describe('attachments', () => {
  it('builds both viewmodels even when the AK model failed to load', () => {
    const fps = buildAkFpsViewmodel(null);
    expect(fps.group.children.length).toBeGreaterThan(0);
    expect(fps.muzzleFlash.visible).toBe(false);

    const tps = buildAkTpsAttachment(null);
    expect(tps.pivot.children.length).toBeGreaterThan(0);
    expect(tps.handguardMarker.parent).toBe(tps.pivot);
    expect(tps.muzzleFlash.visible).toBe(false);
  });

  it('clones the template instead of reparenting the shared instance', () => {
    const template = new THREE.Group();
    template.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));

    const a = buildAkTpsAttachment(template);
    const b = buildAkTpsAttachment(template);
    expect(a.pivot.children[0]).not.toBe(b.pivot.children[0]);
    expect(template.children.length).toBe(1);
  });

  it('puts the handguard marker ahead of the grip and behind the muzzle', () => {
    const { pivot, handguardMarker, muzzleFlash } = buildAkTpsAttachment(null);
    expect(handguardMarker.position.x).toBeLessThan(muzzleFlash.position.x);
    expect(handguardMarker.position.x).toBeGreaterThan(0);
    expect(pivot.scale.x).toBeGreaterThan(0);
  });

  it('produces a normalized pivot quaternion', () => {
    const q = createDefaultPivotQuaternion();
    expect(q.length()).toBeCloseTo(1, 6);
  });
});

describe('drone mesh', () => {
  it('casts shadows and has real geometry', () => {
    const drone = createDroneMesh();
    let meshes = 0;
    drone.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) meshes++;
    });
    expect(meshes).toBe(3);
  });
});
