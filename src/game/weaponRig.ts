import * as THREE from 'three';

/** Measured from `public/models/AK47_part*.bin` (raw FBX bounding box, metres). */
export const AK47_RAW_SIZE = { x: 0.8995, y: 0.2946, z: 0.1102 } as const;

/** Target length of the rifle once mounted in the character's hand, in metres. */
export const TPS_RIFLE_LENGTH = 0.98;

/**
 * The hand-pivot scale is derived from the measured prop length instead of a magic
 * `40/54`, so re-exporting AK47.fbx with different units cannot silently change the
 * rifle's on-screen size relative to the 2.4 m character.
 */
export function computePivotScale(targetLength = TPS_RIFLE_LENGTH): THREE.Vector3 {
  const uniform = targetLength / AK47_RAW_SIZE.x;
  // Slight extra Z widening keeps the rifle feeling beefy without changing its length.
  return new THREE.Vector3(uniform, uniform, uniform * 1.35);
}

/**
 * Quaternion that puts the pistol grip in the palm with the muzzle forward and the
 * buttstock angled up toward the shoulder pocket.
 */
export function createDefaultPivotQuaternion(): THREE.Quaternion {
  return new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.36)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.3))
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, -Math.PI / 2)));
}

function createMuzzleFlash(): THREE.Mesh {
  const flash = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.95 })
  );
  flash.visible = false;
  return flash;
}

/** First-person viewmodel parented to the camera. */
export function buildAkFpsViewmodel(template: THREE.Object3D | null): {
  group: THREE.Group;
  muzzleFlash: THREE.Mesh;
} {
  const holder = new THREE.Group();
  if (template) {
    const ak = template.clone();
    // Raw AK47.fbx points the muzzle along +X; +90deg about Y aims it forward along -Z.
    ak.scale.set(1.24, 1.24, 1.55);
    ak.rotation.y = Math.PI / 2;
    holder.add(ak);
  }

  const muzzleFlash = createMuzzleFlash();
  muzzleFlash.position.set(0, 0.115, -0.57);
  holder.add(muzzleFlash);
  return { group: holder, muzzleFlash };
}

/** Third-person attachment parented to an arm bone (or the back holster). */
export function buildAkTpsAttachment(
  template: THREE.Object3D | null,
  pivotQuat: THREE.Quaternion = createDefaultPivotQuaternion()
): {
  pivot: THREE.Group;
  muzzleFlash: THREE.Mesh;
  handguardMarker: THREE.Object3D;
} {
  const pivot = new THREE.Group();
  // Pivot origin sits inside the right palm, above the forearm sleeve.
  pivot.position.set(1.3, 2.2, 1.3);
  pivot.quaternion.copy(pivotQuat);
  pivot.scale.copy(computePivotScale());

  if (template) {
    const ak = template.clone();
    // Grip at the pivot origin so the buttstock does not jut into the shoulder.
    ak.position.set(0.24, 0.035, 0.01);
    pivot.add(ak);
  }

  const handguardMarker = new THREE.Object3D();
  handguardMarker.position.set(0.35, 0.08, -0.005);
  pivot.add(handguardMarker);

  const muzzleFlash = createMuzzleFlash();
  muzzleFlash.position.set(0.69, 0.125, 0.01);
  pivot.add(muzzleFlash);

  return { pivot, muzzleFlash, handguardMarker };
}

/** Builds the two geometric hit volumes used by the drone health bar and tests. */
export function createDroneMesh(): THREE.Group {
  const drone = new THREE.Group();

  const hull = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.62, 1),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3, metalness: 0.85 })
  );
  hull.castShadow = true;
  drone.add(hull);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.78, 0.07, 10, 24),
    new THREE.MeshStandardMaterial({ color: 0xf43f5e, roughness: 0.25, metalness: 0.8 })
  );
  ring.rotation.x = Math.PI / 2;
  drone.add(ring);

  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 14, 14),
    new THREE.MeshStandardMaterial({
      color: 0xfb7185,
      emissive: 0xf43f5e,
      emissiveIntensity: 1.1,
      roughness: 0.15,
    })
  );
  core.position.z = 0.48;
  drone.add(core);

  return drone;
}
