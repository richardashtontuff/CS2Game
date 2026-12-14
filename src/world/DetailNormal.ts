import * as THREE from 'three';

/**
 * Detail-normal injection for ground and large tiled surfaces.
 *
 * ## Why this matters
 *
 * A 1024² albedo stretched over a 6 m tile looks soft when the player is standing on it:
 * the texel density is roughly 170 px/m, which is fine at 10 m and mush at 1 m. The standard
 * fix is a *detail normal* — a high-frequency normal map tiled at a much smaller world size
 * and blended into the base normal in the fragment shader.
 *
 * three.js does not expose a detail-normal slot on MeshStandardMaterial, so this patches
 * the shader with `onBeforeCompile`. It adds a second sampler and, after the standard normal
 * has been computed, perturbs it with the detail normal in tangent space.
 *
 * The detail normal itself is generated procedurally (a tileable noise bump) so there is no
 * extra asset to ship and it costs no texture budget beyond one small canvas.
 */

let detailNormalTex: THREE.Texture | null = null;

/** Builds a seamless, tileable high-frequency bump normal from value noise. */
function buildDetailNormal(size = 256): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  // Tileable value noise: sample a lattice with wrap-around, sum octaves.
  const octave = (period: number, seed: number) => {
    const g: number[] = [];
    let s = seed;
    for (let i = 0; i < period * period; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      g.push(s / 4294967296);
    }
    return (x: number, y: number) => {
      const fx = (x / size) * period;
      const fy = (y / size) * period;
      const x0 = Math.floor(fx) % period;
      const y0 = Math.floor(fy) % period;
      const x1 = (x0 + 1) % period;
      const y1 = (y0 + 1) % period;
      const tx = fx - Math.floor(fx);
      const ty = fy - Math.floor(fy);
      // smoothstep
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const a = g[y0 * period + x0];
      const b = g[y0 * period + x1];
      const cc = g[y1 * period + x0];
      const d = g[y1 * period + x1];
      const top = a + (b - a) * sx;
      const bot = cc + (d - cc) * sx;
      return top + (bot - top) * sy;
    };
  };

  const o1 = octave(8, 11);
  const o2 = octave(16, 97);
  const o3 = octave(32, 313);

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      height[y * size + x] =
        o1(x, y) * 0.55 + o2(x, y) * 0.3 + o3(x, y) * 0.15;
    }
  }

  // Sobel -> tangent-space normal
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  const strength = 2.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      // Normalise (-dx, -dy, 1)
      const nx = -dx;
      const ny = -dy;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      img.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function getDetailNormal(): THREE.Texture {
  if (!detailNormalTex) detailNormalTex = buildDetailNormal();
  return detailNormalTex;
}

/**
 * Patches a material to blend a tiled detail normal into its base normal.
 *
 * @param mat        Material to patch (must be unique — do not patch a shared material
 *                   unless every user wants the detail).
 * @param detailRepeat  How many times the detail tiles across one UV unit. Higher = finer.
 * @param strength   How strongly the detail perturbs the base normal (0..1 typical).
 */
export function applyDetailNormal(
  mat: THREE.MeshStandardMaterial,
  detailRepeat = 12,
  strength = 0.55
) {
  const detail = getDetailNormal().clone();
  detail.needsUpdate = true;
  detail.repeat.set(detailRepeat, detailRepeat);
  detail.wrapS = THREE.RepeatWrapping;
  detail.wrapT = THREE.RepeatWrapping;

  mat.userData.detailNormal = detail;
  mat.userData.detailStrength = strength;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetailNormal = { value: detail };
    shader.uniforms.uDetailRepeat = { value: detailRepeat };
    shader.uniforms.uDetailStrength = { value: strength };

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform sampler2D uDetailNormal;
         uniform float uDetailRepeat;
         uniform float uDetailStrength;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         {
           // Sample the high-frequency normal and blend it into the tangent-space normal.
           vec3 dN = texture2D( uDetailNormal, vNormalMapUv * uDetailRepeat ).xyz * 2.0 - 1.0;
           vec3 tN = normal;                       // current tangent-space normal
           dN.xy *= uDetailStrength;
           tN = normalize( tN + dN );
           normal = tN;
         }`
      );
  };
  // Changing onBeforeCompile requires a recompile.
  mat.needsUpdate = true;
}

export function disposeDetailNormals() {
  detailNormalTex?.dispose();
  detailNormalTex = null;
}
