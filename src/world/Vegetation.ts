import * as THREE from 'three';

/**
 * Vegetation atlas + alpha-card system.
 *
 * The undergrowth was previously flat-coloured planes, which read as coloured paper at any
 * distance. This module draws a few real fern / grass-clump sprites into an atlas on a
 * canvas, then builds cross-card clusters that billboard toward the camera. It costs one
 * texture and one material for the whole camp.
 *
 * The sprites are generated (not authored art) so there is no binary asset to ship, but the
 * drawing routine deliberately mimics the silhouette of a woodland fern: a central rachis
 * with paired pinnae that shorten toward the tip, plus scattered grass tufts and broad
 * leaves for variety.
 */

let atlasCache: THREE.Texture | null = null;
let materialCache: THREE.MeshStandardMaterial | null = null;

const ATLAS_CELL = 256;
const ATLAS_COLS = 2;
const ATLAS_ROWS = 2;

/** Draws one fern frond into a canvas cell, pointing "up" from the base at (cx, by). */
function drawFern(ctx: CanvasRenderingContext2D, cx: number, by: number, h: number, hue: number) {
  const steps = 26;
  const sway = (Math.random() - 0.5) * 0.14;
  const dark = `hsl(${hue}, 34%, 16%)`;
  const mid = `hsl(${hue + 4}, 38%, 24%)`;
  const lite = `hsl(${hue + 8}, 42%, 33%)`;

  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const y = by - t * h;
    const x = cx + Math.sin(t * 1.5) * h * sway;
    // Pinnae shrink toward the tip
    const len = h * 0.30 * (1 - t * 0.82) * (0.85 + Math.random() * 0.3);
    for (const dir of [-1, 1]) {
      const ang = dir * (0.55 + t * 0.25);
      const ex = x + Math.sin(ang) * len * dir;
      const ey = y - Math.cos(ang) * len * 0.5;
      ctx.strokeStyle = t < 0.5 ? mid : lite;
      ctx.lineWidth = Math.max(0.8, (1 - t) * 3.2);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo((x + ex) / 2, (y + ey) / 2 - len * 0.12, ex, ey);
      ctx.stroke();
    }
  }

  // Rachis
  ctx.strokeStyle = dark;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx, by);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    ctx.lineTo(cx + Math.sin(t * 1.5) * h * sway, by - t * h);
  }
  ctx.stroke();
}

/** Broad-leaf clump (like a low woodland weed cluster). */
function drawLeafClump(ctx: CanvasRenderingContext2D, cx: number, by: number, h: number) {
  const leaves = 14;
  for (let i = 0; i < leaves; i++) {
    const a = (i / leaves) * Math.PI * 2;
    const spread = h * (0.34 + Math.random() * 0.18);
    const ex = cx + Math.cos(a) * spread;
    const ey = by - Math.abs(Math.sin(a)) * h * 0.55 - h * 0.1;
    const g = ctx.createLinearGradient(cx, by, ex, ey);
    g.addColorStop(0, `hsl(${96 + Math.random() * 20}, 40%, 18%)`);
    g.addColorStop(1, `hsl(${100 + Math.random() * 22}, 46%, 34%)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx, by);
    ctx.quadraticCurveTo((cx + ex) / 2, ey - h * 0.1, ex, ey);
    ctx.quadraticCurveTo((cx + ex) / 2, ey + h * 0.05, cx, by);
    ctx.fill();
  }
}

/** Grass tuft: thin blades fanning from a point. */
function drawGrassTuft(ctx: CanvasRenderingContext2D, cx: number, by: number, h: number) {
  const blades = 30;
  for (let i = 0; i < blades; i++) {
    const spread = (Math.random() - 0.5) * h * 0.7;
    const height = h * (0.45 + Math.random() * 0.55);
    const lean = spread * 0.5;
    ctx.strokeStyle = `hsl(${84 + Math.random() * 28}, ${38 + Math.random() * 18}%, ${20 + Math.random() * 18}%)`;
    ctx.lineWidth = 1 + Math.random() * 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, by);
    ctx.quadraticCurveTo(cx + lean * 0.4, by - height * 0.6, cx + lean, by - height);
    ctx.stroke();
  }
}

/** Builds (once) the RGBA vegetation atlas. */
export function getVegetationAtlas(): THREE.Texture {
  if (atlasCache) return atlasCache;

  const c = document.createElement('canvas');
  c.width = ATLAS_CELL * ATLAS_COLS;
  c.height = ATLAS_CELL * ATLAS_ROWS;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  // Cell 0,0 fern | 1,0 broadleaf | 0,1 grass | 1,1 fern variant
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, ATLAS_CELL, ATLAS_CELL); ctx.clip();
  drawFern(ctx, ATLAS_CELL * 0.5, ATLAS_CELL * 0.98, ATLAS_CELL * 0.9, 92);
  ctx.restore();

  ctx.save(); ctx.beginPath(); ctx.rect(ATLAS_CELL, 0, ATLAS_CELL, ATLAS_CELL); ctx.clip();
  drawLeafClump(ctx, ATLAS_CELL * 1.5, ATLAS_CELL * 0.97, ATLAS_CELL * 0.85);
  ctx.restore();

  ctx.save(); ctx.beginPath(); ctx.rect(0, ATLAS_CELL, ATLAS_CELL, ATLAS_CELL); ctx.clip();
  drawGrassTuft(ctx, ATLAS_CELL * 0.5, ATLAS_CELL * 1.98, ATLAS_CELL * 0.9);
  ctx.restore();

  ctx.save(); ctx.beginPath(); ctx.rect(ATLAS_CELL, ATLAS_CELL, ATLAS_CELL, ATLAS_CELL); ctx.clip();
  drawFern(ctx, ATLAS_CELL * 1.5, ATLAS_CELL * 1.98, ATLAS_CELL * 0.8, 104);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  atlasCache = tex;
  return tex;
}

/**
 * Shared vegetation material.
 *
 * `alphaTest` rather than `transparent: true` — cutout foliage should write depth, and
 * alpha-tested cards avoid the sorting artefacts that plague transparent foliage.
 */
export function getVegetationMaterial(): THREE.MeshStandardMaterial {
  if (materialCache) return materialCache;
  materialCache = new THREE.MeshStandardMaterial({
    map: getVegetationAtlas(),
    transparent: false,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0,
    color: 0xffffff,
  });
  return materialCache;
}

/**
 * A vegetation cluster made of 2–3 intersecting cutout cards.
 *
 * Each card uses a different atlas cell so the cluster does not read as an obvious repeat,
 * and the whole cluster is randomly rotated. Returns a group whose cards share one material.
 */
export function createFoliageClump(opts: {
  size: number;
  rng: () => number;
  cards?: number;
}): THREE.Group {
  const { size, rng } = opts;
  const g = new THREE.Group();
  const cards = opts.cards ?? (rng() > 0.6 ? 3 : 2);
  const mat = getVegetationMaterial();

  for (let i = 0; i < cards; i++) {
    const geo = new THREE.PlaneGeometry(size, size * 0.85);
    // Pick one of the four atlas cells
    const cell = (rng() * 4) | 0;
    const cx = cell % ATLAS_COLS;
    const cy = (cell / ATLAS_COLS) | 0;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let v = 0; v < uv.count; v++) {
      const u = uv.getX(v) / ATLAS_COLS + cx / ATLAS_COLS;
      // Canvas rows run top-down, UV origin is bottom-left
      const vv = 1 - (1 - uv.getY(v)) / ATLAS_ROWS - cy / ATLAS_ROWS;
      uv.setXY(v, u, vv);
    }
    uv.needsUpdate = true;

    const card = new THREE.Mesh(geo, mat);
    card.position.y = size * 0.36;
    card.rotation.y = (i / cards) * Math.PI + rng() * 0.5;
    card.rotation.z = (rng() - 0.5) * 0.12;
    card.castShadow = false;
    card.receiveShadow = true;
    g.add(card);
  }

  // Occasional small ground rosette to hide the card bases
  if (rng() > 0.5) {
    const rosette = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.9, size * 0.9), mat);
    rosette.rotation.x = -Math.PI / 2;
    rosette.position.y = 0.03;
    g.add(rosette);
  }

  return g;
}

export function disposeVegetation() {
  atlasCache?.dispose();
  materialCache?.dispose();
  atlasCache = null;
  materialCache = null;
}
