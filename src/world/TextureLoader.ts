import * as THREE from 'three';
import { getMaterial, textureSlots } from './MaterialLibrary';
import type { SurfaceSlot } from './MaterialLibrary';

/**
 * Authored-texture loader.
 *
 * Loads real PBR texture sets dropped into `public/textures/` and swaps them onto the
 * shared per-slot materials. Because every prop shares one material per slot, replacing a
 * slot updates every surface that uses it across the whole camp in one operation.
 *
 * ## File naming
 *
 * ```
 * public/textures/<slot>_albedo.jpg      // base colour  (sRGB)
 * public/textures/<slot>_normal.jpg      // tangent-space normal (linear)
 * public/textures/<slot>_roughness.jpg   // roughness, greyscale (linear)
 * public/textures/<slot>_ao.jpg          // ambient occlusion, greyscale (linear)
 * ```
 *
 * Every file is optional and independent. Missing maps fall back to the procedural
 * placeholder, so dropping in only `mud_ground_albedo.jpg` works, and adding the normal map
 * later needs no code change.
 *
 * ## Why this exists
 *
 * Albedo alone cannot make a surface look real — it carries colour but no relief, no
 * specular breakup and no contact darkening. Normal + roughness maps are what sell mud as
 * mud rather than a flat brown picture.
 */

export interface SlotMaps {
  albedo: THREE.Texture;
  normal?: THREE.Texture;
  roughness?: THREE.Texture;
  ao?: THREE.Texture;
}

export type LoadReport = {
  slot: SurfaceSlot;
  loaded: string[];
  missing: string[];
};

/** Per-slot tiling in world metres, mirrored from the manifest. */
const TILE_METRES: Record<string, number> = {
  mud_ground: 6,
  dirt_road: 4,
  bark_pine: 2,
  grass_forest: 5,
  rock_granite: 3,
  wood_planks: 2,
  log_endgrain: 1,
  corrugated_metal: 2,
  sandbag_burlap: 1,
  canvas_tarp: 2,
  truck_paint: 2,
  roof_shingle: 3,
  moss_overlay: 2,
};

/**
 * Slots that must NOT tile.
 *
 * `canvas_tarp` is authored as a single tarp panel — stitched hem and brass grommets all
 * the way around the border. Tiling it would repeat that border across the face of a crate
 * twenty times over, which reads as a mistake immediately. It is mapped once per surface
 * instead (`ClampToEdgeWrapping`, repeat 1), which is what the artwork is for.
 *
 * `log_endgrain` is already mapped 1:1 onto a circular cap, so it is clamped too.
 */
const NON_TILING: Record<string, boolean> = {
  canvas_tarp: true,
  log_endgrain: true,
};

const BASE = '/textures';

/** Tries each extension in turn; resolves null if the file does not exist. */
function tryLoad(url: string, srgb: boolean): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      () => resolve(null)
    );
  });
}

async function loadChannel(
  slot: string,
  channel: 'albedo' | 'normal' | 'roughness' | 'ao',
  srgb: boolean
): Promise<THREE.Texture | null> {
  for (const ext of ['jpg', 'jpeg', 'png']) {
    const tex = await tryLoad(`${BASE}/${slot}_${channel}.${ext}`, srgb);
    if (tex) return tex;
  }
  return null;
}

/** Applies a texture set to a slot's shared material. */
function applySet(slot: SurfaceSlot, maps: SlotMaps) {
  const mat = textureSlots.get(slot);
  if (!mat) return;

  const tile = TILE_METRES[slot] ?? 2;
  const tiling = !NON_TILING[slot];
  for (const tex of [maps.albedo, maps.normal, maps.roughness, maps.ao]) {
    if (tex) {
      tex.wrapS = tiling ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      tex.wrapT = tiling ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      tex.anisotropy = 8;
      tex.repeat.set(tiling ? 1 / tile : 1, tiling ? 1 / tile : 1);
    }
  }
  // The tarp canvas is laid out in UV space (0..1 across the panel), so its mesh must not
  // carry its own repeat or the border would still multiply.
  if (NON_TILING[slot]) {
    const mat0 = textureSlots.get(slot);
    if (mat0) {
      mat0.userData.tilesOnce = true;
    }
  }

  const prevMap = mat.map;
  mat.map = maps.albedo;
  if (maps.normal) mat.normalMap = maps.normal;
  if (maps.roughness) {
    mat.roughnessMap = maps.roughness;
    // With a roughness map the scalar becomes a multiplier; keep it at 1 so the map drives.
    mat.roughness = 1;
  }
  if (maps.ao) {
    mat.aoMap = maps.ao;
    // aoMap needs a second UV channel; geometry here only has uv0, so this only takes
    // effect if the mesh supplies uv1. Harmless if absent.
    mat.aoMapIntensity = 1;
  }
  mat.userData.authoredTexture = true;
  mat.needsUpdate = true;

  // The generated placeholder is no longer referenced by this material.
  if (prevMap && prevMap !== maps.albedo) prevMap.dispose?.();
}

/**
 * Scans `public/textures/` for authored sets and applies every one it finds.
 *
 * Safe to call on startup: slots with no files are left on their procedural placeholder.
 * Returns a per-slot report so the UI (or console) can show what is still outstanding.
 */
export async function loadAuthoredTextures(): Promise<LoadReport[]> {
  const slots = Array.from(textureSlots.keys()) as SurfaceSlot[];
  const report: LoadReport[] = [];

  await Promise.all(
    slots.map(async (slot) => {
      const [albedo, normal, roughness, ao] = await Promise.all([
        loadChannel(slot, 'albedo', true),
        loadChannel(slot, 'normal', false),
        loadChannel(slot, 'roughness', false),
        loadChannel(slot, 'ao', false),
      ]);

      const loaded: string[] = [];
      const missing: string[] = [];
      (['albedo', 'normal', 'roughness', 'ao'] as const).forEach((ch, i) => {
        (([albedo, normal, roughness, ao] as const)[i] ? loaded : missing).push(ch);
      });

      if (!albedo) {
        report.push({ slot, loaded: [], missing });
        return;
      }

      // A normal map is meaningless without a base colour, so albedo gates the set.
      applySet(slot, { albedo, normal: normal ?? undefined, roughness: roughness ?? undefined, ao: ao ?? undefined });
      report.push({ slot, loaded, missing });
    })
  );

  const done = report.filter((r) => r.loaded.includes('albedo')).length;
  // eslint-disable-next-line no-console
  console.info(
    `[textures] ${done}/${report.length} slots using authored textures. ` +
      `Missing: ${report.filter((r) => !r.loaded.includes('albedo')).map((r) => r.slot).join(', ') || 'none'}`
  );
  return report;
}

/** Human-readable summary of what is still needed, for the UI. */
export function outstandingTextures(report: LoadReport[]): string[] {
  return report.filter((r) => !r.loaded.includes('albedo')).map((r) => r.slot);
}
