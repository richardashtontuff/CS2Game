import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ModelAsset } from '../types';

/** Normalized character height in metres, and the value every rig constant assumes. */
export const TARGET_MODEL_HEIGHT = 2.4;

/** Hip height of the raw Mixamo rig (metres*100) after FBX import. */
const RIG_HIP_HEIGHT = 44.5;

/** Kicks in only for genuinely large meshes so small props stay exact. */
const BOUNDS_SAMPLE_LIMIT = 50_000;

/**
 * Rewrites clip tracks so Mixamo/FBX clips play cleanly in-place, and fixes vertical
 * hip alignment for Jump and Climbing.
 *
 * All clips are retargeted onto the canonical `Rig` hip yaw so crossfades no longer
 * swing the body and the rifle through each other. The offsets are measured from the
 * clip data at runtime rather than being hard-coded per clip.
 */
export function normalizeClipTracks(
  clip: THREE.AnimationClip,
  referenceHipsQuat?: THREE.Quaternion
): THREE.AnimationClip {
  let working = clip.clone();

  // Jump.fbx: trim the 0.6s crouch windup and 1.1s post-land recovery
  // so Spacebar plays the takeoff -> apex -> landing arc (~0.90s).
  if (working.name === 'Jump' && working.duration > 2.0) {
    working = THREE.AnimationUtils.subclip(working, 'Jump', 18, 45, 30);
  }

  working.tracks = working.tracks.map((track) => {
    if (track.name.endsWith('.position') && /hips|root/i.test(track.name) && track.values.length >= 3) {
      const newValues = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += 3) {
        newValues[i] = 0;
        newValues[i + 2] = 0;
        let yVal = track.values[i + 1];
        if (working.name === 'Jump') {
          yVal = Math.max(43.5, Math.min(58, yVal));
        } else if (working.name === 'Climbing') {
          yVal = RIG_HIP_HEIGHT + (yVal - 60) * 0.14;
        } else if (working.name === 'Idle Crouching Aiming') {
          yVal += 3.55;
        }
        newValues[i + 1] = yVal;
      }
      const nextTrack = track.clone();
      nextTrack.values = newValues;
      return nextTrack;
    }
    return track;
  });

  if (referenceHipsQuat && working.name !== 'Jump') {
    retargetHipsYaw(working, referenceHipsQuat);
  }

  return working;
}

/**
 * Re-targets a clip's hips yaw onto the reference pose.
 *
 * Mixamo clips are authored independently: the hip yaw at t=0 differs by up to 59°
 * between `Rifle Idle` and `Gunplay`. A 0.16 s crossfade between two such poses
 * rotates the whole torso (and the rifle parented to `RightHand`) through the body.
 * Removing the yaw difference once, at load time, keeps every clip facing the same
 * way and makes short fades safe.
 */
export function retargetHipsYaw(clip: THREE.AnimationClip, referenceHipsQuat: THREE.Quaternion): void {
  const track = clip.tracks.find((t) => /hips.*\.quaternion$/i.test(t.name));
  if (!track || track.values.length < 4) return;

  const exportQ = track.values;
  const first = new THREE.Quaternion(exportQ[0], exportQ[1], exportQ[2], exportQ[3]);
  if (first.lengthSq() < 1e-8) return;

  // Yaw about Y that takes the clip's start orientation onto the reference yaw.
  const delta = yawOnly(referenceHipsQuat).multiply(yawOnly(first).invert());

  const q = new THREE.Quaternion();
  for (let i = 0; i < exportQ.length; i += 4) {
    q.set(exportQ[i], exportQ[i + 1], exportQ[i + 2], exportQ[i + 3]).premultiply(delta);
    exportQ[i] = q.x;
    exportQ[i + 1] = q.y;
    exportQ[i + 2] = q.z;
    exportQ[i + 3] = q.w;
  }
}

/** Extracts only the yaw component of a quaternion. */
export function yawOnly(q: THREE.Quaternion): THREE.Quaternion {
  const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(0, e.y, 0, 'YXZ'));
}

/**
 * Computes a world-space bounding box that respects the current SkinnedMesh bone
 * transforms (unlike THREE.Box3.setFromObject, which measures the unskinned bind pose).
 *
 * Large meshes are sampled: for a 1.3M-vertex prop the exact pass costs seconds on the
 * main thread, and the sampled box is within a fraction of a centimetre.
 */
export function computeSkinnedBoundingBox(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();
  let hasSkinnedMesh = false;

  root.traverse((child) => {
    const skinned = child as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh && skinned.geometry?.attributes?.position) {
      hasSkinnedMesh = true;
      skinned.skeleton?.update();
      const posAttr = skinned.geometry.attributes.position;
      const stride = Math.max(1, Math.floor(posAttr.count / BOUNDS_SAMPLE_LIMIT));
      for (let i = 0; i < posAttr.count; i += stride) {
        vertex.fromBufferAttribute(posAttr, i);
        skinned.applyBoneTransform(i, vertex);
        vertex.applyMatrix4(skinned.matrixWorld);
        box.expandByPoint(vertex);
      }
    }
  });

  if (!hasSkinnedMesh || box.isEmpty()) {
    box.setFromObject(root);
  }
  return box;
}

/**
 * Derives two aligned climbing subclips from the raw Climbing clip:
 * 1) ClimbLoop (wall ascent cycle)
 * 2) ClimbMantle (hang -> grab -> swing over onto the top)
 */
export function createClimbingSubclips(rawClimbClip: THREE.AnimationClip): THREE.AnimationClip[] {
  const climbLoop = THREE.AnimationUtils.subclip(rawClimbClip, 'ClimbLoop', 12, 46, 30);
  climbLoop.tracks = climbLoop.tracks.map((track) => {
    if (track.name.endsWith('.position') && /hips|root/i.test(track.name) && track.values.length >= 3) {
      const firstY = track.values[1];
      const newValues = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += 3) {
        newValues[i] = 0;
        newValues[i + 1] = RIG_HIP_HEIGHT + (track.values[i + 1] - firstY) * 0.25;
        newValues[i + 2] = 0;
      }
      const next = track.clone();
      next.values = newValues;
      return next;
    }
    return track;
  });

  // Phase 2: hang -> grab -> swing over. Ends with feet flush on the ledge top.
  const climbMantle = THREE.AnimationUtils.subclip(rawClimbClip, 'ClimbMantle', 48, 115, 30);
  climbMantle.tracks = climbMantle.tracks.map((track) => {
    if (track.name.endsWith('.position') && /hips|root/i.test(track.name) && track.values.length >= 3) {
      const lastIdx = track.values.length - 3;
      const endX = track.values[lastIdx];
      const newValues = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += 3) {
        newValues[i] = track.values[i] - endX;
        newValues[i + 1] = track.values[i + 1] - 122;
        newValues[i + 2] = track.values[i + 2] - 15.0;
      }
      const next = track.clone();
      next.values = newValues;
      return next;
    }
    return track;
  });

  return [climbLoop, climbMantle];
}

/**
 * Measures geometry stats, enables shadows, and preserves the original materials.
 */
function analyzeAndPrepareObject(root: THREE.Object3D): {
  polygonCount: number;
  meshCount: number;
  boneCount: number;
} {
  let polygonCount = 0;
  let meshCount = 0;
  let boneCount = 0;

  root.traverse((child) => {
    if ((child as THREE.Bone).isBone) {
      boneCount++;
    }
    if ((child as THREE.Mesh).isMesh) {
      meshCount++;
      const mesh = child as THREE.Mesh & { isSkinnedMesh?: boolean };
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // A skinned mesh posed far from its bind pose can be culled at the screen edge
      // because the bounding sphere is computed once. Disable culling for skinned meshes.
      if (mesh.isSkinnedMesh) {
        mesh.frustumCulled = false;
      }

      if (mesh.geometry) {
        if (mesh.geometry.index) {
          polygonCount += mesh.geometry.index.count / 3;
        } else if (mesh.geometry.attributes.position) {
          polygonCount += mesh.geometry.attributes.position.count / 3;
        }
      }

      if (mesh.material && !mesh.userData.originalMaterial) {
        mesh.userData.originalMaterial = Array.isArray(mesh.material)
          ? mesh.material.map((m) => m.clone())
          : mesh.material.clone();
      }
    }
  });

  return {
    polygonCount: Math.round(polygonCount),
    meshCount,
    boneCount,
  };
}

/**
 * Normalizes a loaded 3D object into a wrapper Group scaled to ~2.4 units tall with
 * its bottom-centre resting flush at y = 0.
 */
export function buildNormalizedAsset(
  id: string,
  name: string,
  type: ModelAsset['type'],
  rawObject: THREE.Object3D,
  rawAnimations: THREE.AnimationClip[],
  options?: { sourceLabel?: string; fileSize?: string }
): ModelAsset {
  // Measure the canonical hip yaw once so every clip can be retargeted onto it.
  const referenceHipsQuat = measureReferenceHipsYaw(rawAnimations);

  const animations: THREE.AnimationClip[] = [];
  for (const clip of rawAnimations || []) {
    if (clip.name === 'Climbing' && clip.duration > 3.0) {
      const normalized = normalizeClipTracks(clip, referenceHipsQuat);
      animations.push(normalized);
      animations.push(...createClimbingSubclips(normalized));
    } else {
      animations.push(normalizeClipTracks(clip, referenceHipsQuat));
    }
  }

  // Measure the upright box in an idle pose (never the bind/T-pose).
  const measureClip =
    animations.find((c) => c.name === 'Rifle Idle') ||
    animations.find((c) => c.name === 'Idle') ||
    animations[0];

  let tempMixer: THREE.AnimationMixer | null = null;
  if (measureClip) {
    tempMixer = new THREE.AnimationMixer(rawObject);
    const action = tempMixer.clipAction(measureClip);
    action.play();
    tempMixer.update(0.01);
  }

  const box = computeSkinnedBoundingBox(rawObject);
  if (tempMixer) {
    tempMixer.stopAllAction();
    tempMixer.uncacheRoot(rawObject);
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxAxis = Math.max(size.y, size.x, size.z, 0.001);
  const scaleFactor = size.y > 0.001 ? TARGET_MODEL_HEIGHT / size.y : TARGET_MODEL_HEIGHT / maxAxis;

  const normalizedWrapper = new THREE.Group();
  rawObject.scale.multiplyScalar(scaleFactor);
  rawObject.position.set(-center.x * scaleFactor, -box.min.y * scaleFactor, -center.z * scaleFactor);
  normalizedWrapper.add(rawObject);

  const stats = analyzeAndPrepareObject(normalizedWrapper);

  return {
    id,
    name,
    sourceLabel: options?.sourceLabel,
    type,
    object: normalizedWrapper,
    animations,
    fileSize: options?.fileSize,
    polygonCount: stats.polygonCount,
    meshCount: stats.meshCount,
    boneCount: stats.boneCount,
  };
}

/** Reads the hip yaw from `Rifle Idle` (the canonical rifle stance) or the first clip. */
function measureReferenceHipsYaw(clips: THREE.AnimationClip[]): THREE.Quaternion | undefined {
  const reference =
    clips.find((c) => c.name === 'Rifle Idle') || clips.find((c) => c.name === 'Idle') || clips[0];
  if (!reference) return undefined;
  const track = reference.tracks.find((t) => /hips.*\.quaternion$/i.test(t.name));
  if (!track || track.values.length < 4) return undefined;
  const q = new THREE.Quaternion(track.values[0], track.values[1], track.values[2], track.values[3]);
  return q.lengthSq() < 1e-8 ? undefined : yawOnly(q);
}

/**
 * Safely clones any ModelAsset object, preserving SkinnedMesh skeleton bindings.
 * Uses the SkeletonUtils namespace form so the clone is never mistaken for the
 * skeleton-sharing `Object3D.clone()`.
 */
export function cloneModelObject(object: THREE.Object3D): THREE.Object3D {
  let hasSkinned = false;
  object.traverse((c) => {
    if ((c as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinned = true;
    }
  });
  const cloned = hasSkinned ? SkeletonUtils.clone(object) : object.clone();

  const origMaterials: Array<THREE.Material | THREE.Material[] | undefined> = [];
  object.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      origMaterials.push((c as THREE.Mesh).userData.originalMaterial);
    }
  });
  let idx = 0;
  cloned.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      const orig = origMaterials[idx++];
      if (orig) {
        (c as THREE.Mesh).userData.originalMaterial = orig;
      }
    }
  });

  return cloned;
}

/**
 * Releases geometry, materials and textures for a subtree.
 *
 * IMPORTANT: `SkeletonUtils.clone` / `Object3D.clone` *share* geometry and material
 * instances with the source object. Disposing a clone therefore destroys the GPU
 * buffers of the `ModelAsset` it came from, and re-selecting that model in the studio
 * would render nothing. Only pass objects this canvas created itself (arena props,
 * particles, weapon clones) — never an object cloned from `ModelAsset.object`.
 *
 * @param disposeGeometry also free geometry; set false when geometry may be shared.
 * @param disposeSharedTextures also free the textures referenced by the materials.
 */
export function disposeObject(
  root: THREE.Object3D,
  {
    disposeGeometry = true,
    disposeSharedTextures = true,
  }: { disposeGeometry?: boolean; disposeSharedTextures?: boolean } = {}
): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (disposeGeometry) mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      if (disposeSharedTextures) {
        for (const value of Object.values(material)) {
          if ((value as THREE.Texture | undefined)?.isTexture) {
            (value as THREE.Texture).dispose();
          }
        }
      }
      material.dispose();
    }
  });
}

export async function loadModelFromUrl(
  url: string,
  fileName: string,
  options?: {
    id?: string;
    sourceLabel?: string;
    fileSize?: string;
    onProgress?: (pct: number) => void;
  }
): Promise<ModelAsset> {
  const lower = fileName.toLowerCase();
  const id = options?.id || `model_${Date.now()}`;
  const onProgress = (xhr: ProgressEvent<EventTarget>) => {
    if (xhr.total > 0) options?.onProgress?.(Math.round((xhr.loaded / xhr.total) * 100));
  };

  if (lower.endsWith('.fbx')) {
    const object = await new FBXLoader().loadAsync(url, onProgress);
    return buildNormalizedAsset(id, fileName, 'fbx', object, object.animations || [], options);
  }

  if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
    const gltf = await new GLTFLoader().loadAsync(url, onProgress);
    return buildNormalizedAsset(
      id,
      fileName,
      lower.endsWith('.glb') ? 'glb' : 'gltf',
      gltf.scene,
      gltf.animations || [],
      options
    );
  }

  throw new Error('Unsupported format. Please use .fbx, .glb, or .gltf.');
}

/** Assembles a byte range fetched as several chunks. */
async function fetchChunks(
  partUrls: readonly string[],
  onProgress?: (pct: number) => void
): Promise<ArrayBuffer> {
  const buffers: Uint8Array[] = [];
  let totalBytes = 0;

  for (let i = 0; i < partUrls.length; i++) {
    const res = await fetch(partUrls[i]);
    if (!res.ok) {
      throw new Error(`Failed to fetch model chunk ${i + 1}/${partUrls.length} (${res.status})`);
    }
    const u8 = new Uint8Array(await res.arrayBuffer());
    buffers.push(u8);
    totalBytes += u8.byteLength;
    onProgress?.(Math.round(((i + 1) / partUrls.length) * 80));
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of buffers) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

export interface ClipLoadFailure {
  name: string;
  url: string;
  reason: string;
}

export async function loadChunkedFbxFromUrls(
  partUrls: readonly string[],
  fileName: string,
  options?: {
    id?: string;
    sourceLabel?: string;
    fileSize?: string;
    baseClipName?: string;
    extraClips?: ReadonlyArray<{ url: string; name: string }>;
    onProgress?: (pct: number) => void;
    /** Receives every extra clip that failed to load instead of dropping it silently. */
    onClipFailures?: (failures: ClipLoadFailure[]) => void;
  }
): Promise<ModelAsset> {
  const buffer = await fetchChunks(partUrls, options?.onProgress);
  const object = new FBXLoader().parse(buffer, '/models/');

  const allClips: THREE.AnimationClip[] = [...(object.animations || [])];
  if (allClips[0] && options?.baseClipName) {
    allClips[0].name = options.baseClipName;
  }

  if (options?.extraClips?.length) {
    const failures: ClipLoadFailure[] = [];
    const extraLoaded = await Promise.all(
      options.extraClips.map(async (item) => {
        try {
          const res = await fetch(item.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          const clip = THREE.AnimationClip.parse(json);
          clip.name = item.name;
          return clip;
        } catch (error) {
          failures.push({
            name: item.name,
            url: item.url,
            reason: error instanceof Error ? error.message : String(error),
          });
          return null;
        }
      })
    );

    if (failures.length > 0) {
      // A missing clip silently removes a locomotion state, which reads as "the game
      // is broken" with no console trace. Surface it to the caller and the console.
      console.error('[modelLoader] Failed to load animation clips:', failures);
      options?.onClipFailures?.(failures);
    }

    for (const clip of extraLoaded) {
      if (clip) allClips.push(clip);
    }
  }

  options?.onProgress?.(100);

  return buildNormalizedAsset(options?.id || `model_${Date.now()}`, fileName, 'fbx', object, allClips, {
    sourceLabel: options?.sourceLabel,
    fileSize: options?.fileSize,
  });
}

/** Fetches and reassembles a multi-part binary FBX prop without normalizing its scale. */
export async function loadChunkedRawObject(partUrls: readonly string[]): Promise<THREE.Object3D> {
  const buffer = await fetchChunks(partUrls);
  const object = new FBXLoader().parse(buffer, '/models/');
  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return object;
}
