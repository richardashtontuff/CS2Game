import * as THREE from 'three';
import { getMaterial, plainMaterials } from './MaterialLibrary';

/**
 * World prop kit.
 *
 * Modular factories that return a `THREE.Group` plus collision metadata. Everything is
 * built from shared geometry where possible and uses the shared material library, so a
 * camp of a few thousand meshes still batches down to a handful of materials.
 *
 * Art direction comes from the reference stills: a militia lumber camp in a fog-bound
 * pine forest. Weathered timber, rusted corrugated sheds, stacked sawlogs, olive military
 * trucks, palisade walls, a timber watchtower and sandbag barricades.
 */

export interface PropResult {
  root: THREE.Group;
  /** Axis-aligned collider hints for the gameplay layer. */
  colliders?: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; height: number }>;
  /** Approximate triangle count, for the render budget panel. */
  triangles?: number;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();

/**
 * Foliage material cache.
 *
 * Conifer crowns pick a colour from a small set of buckets rather than a continuous
 * random range. That keeps the variety while collapsing what was ~1500 unique materials
 * down to a handful — a very large win for draw-call state changes.
 */
const FOLIAGE_BUCKETS = 6;
const _foliageMats: THREE.MeshStandardMaterial[] = [];

function getFoliageMaterial(bucket: number): THREE.MeshStandardMaterial {
  const i = ((bucket % FOLIAGE_BUCKETS) + FOLIAGE_BUCKETS) % FOLIAGE_BUCKETS;
  if (_foliageMats[i]) return _foliageMats[i];
  const t = i / (FOLIAGE_BUCKETS - 1);
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setHSL(0.28 + t * 0.04, 0.30 + t * 0.06, 0.12 + t * 0.07),
    roughness: 0.94,
    metalness: 0,
    flatShading: true,
  });
  _foliageMats[i] = mat;
  return mat;
}

const _undergrowthMats: THREE.MeshStandardMaterial[] = [];
function getUndergrowthMaterial(bucket: number): THREE.MeshStandardMaterial {
  const i = ((bucket % 4) + 4) % 4;
  if (_undergrowthMats[i]) return _undergrowthMats[i];
  const t = i / 3;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setHSL(0.26 + t * 0.04, 0.35, 0.15 + t * 0.07),
    roughness: 0.95,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.96,
  });
  _undergrowthMats[i] = mat;
  return mat;
}

/** Deterministic pseudo-random so the camp lays out identically every load. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ------------------------------------------------------------------ *
 * Vegetation
 * ------------------------------------------------------------------ */

/**
 * Layered conifer.
 *
 * Reference trees are tall Norway spruce/pine with a bare lower trunk and a dense
 * conical crown. Built from a tapered trunk plus stacked cone "skirts", which reads far
 * better than a single cone and still costs only a handful of draw calls per tree.
 * Nearby trees are full detail; distant ones get fewer skirts.
 */
export function createConifer(opts: {
  height: number;
  radius?: number;
  lod?: 'near' | 'mid' | 'far';
  rng: () => number;
}): THREE.Group {
  const { height, rng } = opts;
  const lod = opts.lod ?? 'near';
  const group = new THREE.Group();
  const trunkR = Math.max(0.08, height * 0.011);

  const trunkGeo = new THREE.CylinderGeometry(trunkR * 0.55, trunkR, height, lod === 'far' ? 5 : 8, 1);
  const trunk = new THREE.Mesh(trunkGeo, getMaterial('bark_pine'));
  trunk.position.y = height / 2;
  trunk.castShadow = lod === 'near';
  trunk.receiveShadow = lod === 'near';
  group.add(trunk);

  // Crown: overlapping skirts from a wide base tapering to a spire.
  //
  // First attempt used tall narrow cones stacked with big vertical offsets, which rendered
  // as detached spikes ("witch hats") rather than a continuous canopy. Real spruce read as
  // one silhouette: each layer must overlap the one below by roughly half its height, and
  // the radius taper must be gentle (linear) rather than exponential.
  const skirts = lod === 'far' ? 3 : lod === 'mid' ? 5 : 7;
  const crownBase = height * 0.16;
  const crownHeight = height - crownBase;
  const maxR = opts.radius ?? height * 0.17;
  const layerH = crownHeight / (skirts * 0.62); // overlap factor

  for (let i = 0; i < skirts; i++) {
    const t = i / Math.max(1, skirts - 1);
    // Linear taper reads as a natural cone; slight jitter keeps it organic.
    const r = maxR * (1 - t * 0.88) * (0.94 + rng() * 0.12);
    const h = layerH * (0.95 + rng() * 0.1);
    const geo = new THREE.ConeGeometry(r, h, lod === 'far' ? 7 : 10, 1);
    const cone = new THREE.Mesh(geo, getFoliageMaterial((rng() * FOLIAGE_BUCKETS) | 0));
    // Sit each cone so its base tucks inside the layer beneath it
    cone.position.y = crownBase + t * (crownHeight - layerH * 0.55) + h * 0.5;
    cone.rotation.y = rng() * Math.PI * 2;
    cone.castShadow = lod === 'near';
    cone.receiveShadow = lod === 'near';
    group.add(cone);
  }
  return group;
}

/** Irregular faceted boulder built from a perturbed icosahedron. */
export function createBoulder(opts: { size: number; rng: () => number }): THREE.Mesh {
  const { size, rng } = opts;
  const geo = new THREE.IcosahedronGeometry(size, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i);
    // Squash vertically and rough up the silhouette
    const n = 0.72 + rng() * 0.52;
    _v.multiplyScalar(n);
    _v.y *= 0.62 + rng() * 0.2;
    pos.setXYZ(i, _v.x, _v.y, _v.z);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, getMaterial('rock_granite'));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.rotation.y = rng() * Math.PI * 2;
  return mesh;
}

/** Crossed alpha cards standing in for ferns / undergrowth clumps. */
export function createUndergrowthClump(opts: { size: number; rng: () => number }): THREE.Group {
  const { size, rng } = opts;
  const g = new THREE.Group();
  const cardGeo = new THREE.PlaneGeometry(size, size * 0.7);
  const mat = getUndergrowthMaterial((rng() * 4) | 0);
  const count = 3;
  for (let i = 0; i < count; i++) {
    const card = new THREE.Mesh(cardGeo, mat);
    card.position.y = size * 0.3;
    card.rotation.y = (i / count) * Math.PI * 2 + rng() * 0.5;
    card.castShadow = false;
    g.add(card);
  }
  return g;
}

/* ------------------------------------------------------------------ *
 * Timber
 * ------------------------------------------------------------------ */

/**
 * A single sawlog: cylinder with bark on the side and end-grain caps.
 *
 * Logs are the visual signature of the reference (huge stacked piles), so the ends need
 * their own material — a bark texture wrapped around the cap looks immediately wrong.
 */
export function createLog(opts: { length: number; radius: number; rng: () => number }): THREE.Group {
  const { length, radius } = opts;
  const g = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * (0.9 + opts.rng() * 0.12), length, 10, 1, true),
    getMaterial('bark_pine')
  );
  body.rotation.z = Math.PI / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // End-grain mapping.
  //
  // The authored log_endgrain is a photograph of a sawn face: bark rim, growth rings
  // centred, radial drying checks. CircleGeometry UVs are 0..1 across the inscribed
  // square, so the rim lands exactly on the circumference — but only if the texture is
  // clamped (no tiling). The loader handles that; the important part here is orienting
  // both caps so the rings are not mirrored on the far end.
  const capGeo = new THREE.CircleGeometry(radius, 16);
  const capMat = getMaterial('log_endgrain');
  for (const dir of [1, -1]) {
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.x = (dir * length) / 2;
    cap.rotation.y = (dir * Math.PI) / 2;
    // Reverse the winding on the far end so the normal faces outward and the grain reads
    // the same way round as the near end.
    if (dir < 0) cap.rotation.z = Math.PI;
    cap.castShadow = false;
    g.add(cap);
  }
  return g;
}

/**
 * Stacked log pile.
 *
 * Reference shows hexagonal-ish ricks of logs with the ends facing the road. Logs are
 * offset row to row so the pile interlocks instead of looking like a grid.
 */
export function createLogStack(opts: {
  count: number;
  length: number;
  radius: number;
  rng: () => number;
  rows?: number;
}): THREE.Group {
  const { count, length, radius, rng } = opts;
  const rows = opts.rows ?? Math.max(2, Math.round(Math.sqrt(count)));
  const g = new THREE.Group();
  const perRow = Math.ceil(count / rows);
  let placed = 0;

  for (let r = 0; r < rows && placed < count; r++) {
    const inRow = Math.min(perRow, count - placed);
    for (let i = 0; i < inRow; i++) {
      const log = createLog({ length, radius, rng });
      const jitter = (rng() - 0.5) * 0.06;
      log.position.set(
        (rng() - 0.5) * 0.12,
        radius + r * radius * 1.82,
        (i - (inRow - 1) / 2) * radius * 2.05 + (r % 2 ? radius : 0) + jitter
      );
      log.rotation.y = (rng() - 0.5) * 0.05;
      g.add(log);
      placed++;
    }
  }
  return g;
}

/** Sawn timber / plank bundle. */
export function createPlankBundle(opts: { count: number; rng: () => number }): THREE.Group {
  const { count, rng } = opts;
  const g = new THREE.Group();
  const mat = getMaterial('wood_planks');
  const layers = Math.ceil(count / 5);
  for (let l = 0; l < layers; l++) {
    for (let i = 0; i < 5; i++) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.09, 0.22), mat);
      plank.position.set(
        (rng() - 0.5) * 0.1,
        0.05 + l * 0.1,
        (i - 2) * 0.24 + (l % 2 ? 0.06 : 0)
      );
      plank.rotation.y = (rng() - 0.5) * 0.02;
      plank.castShadow = true;
      plank.receiveShadow = true;
      g.add(plank);
    }
  }
  return g;
}

/** Logging crane / forwarder arm seen in the log yard. */
export function createLoggingCrane(): THREE.Group {
  const g = new THREE.Group();
  const metal = plainMaterials.rustyMetal();
  const dark = plainMaterials.darkMetal();

  // Cab
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 3.4), getMaterial('truck_paint'));
  cab.position.set(0, 1.1, 0);
  cab.castShadow = true;
  cab.receiveShadow = true;
  g.add(cab);

  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x1a2126,
    roughness: 0.16,
    metalness: 0.7,
  });
  const win = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 1.3), windowMat);
  win.position.set(1.21, 1.5, 0.4);
  g.add(win);

  // Turret + main boom
  const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 0.5, 10), dark);
  turret.position.set(-0.2, 2.45, -0.6);
  g.add(turret);

  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 5.6), metal);
  boom.position.set(-0.2, 4.0, -2.4);
  boom.rotation.x = -0.52;
  boom.castShadow = true;
  g.add(boom);

  const stick = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 4.2), metal);
  stick.position.set(-0.2, 5.35, -5.0);
  stick.rotation.x = 0.34;
  stick.castShadow = true;
  g.add(stick);

  // Hydraulic ram
  const ram = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 2.4, 8), dark);
  ram.position.set(-0.2, 3.1, -1.9);
  ram.rotation.x = 0.9;
  g.add(ram);

  // Grapple + hanging logs
  const grapple = new THREE.Group();
  const jaw = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.085, 6, 12, Math.PI), metal);
  jaw.rotation.y = Math.PI / 2;
  grapple.add(jaw);
  grapple.position.set(-0.2, 3.25, -6.6);
  g.add(grapple);

  for (let i = 0; i < 3; i++) {
    const log = createLog({ length: 3.0, radius: 0.19, rng: () => 0.5 });
    log.position.set(-0.2, 3.0 - i * 0.04, -6.6 + (i - 1) * 0.4);
    log.rotation.y = Math.PI / 2 + (i - 1) * 0.06;
    g.add(log);
  }

  // Cables
  const cableMat = new THREE.LineBasicMaterial({ color: 0x1b1b1b });
  const pts = [
    new THREE.Vector3(-0.2, 5.9, -6.4),
    new THREE.Vector3(-0.2, 3.4, -6.6),
  ];
  g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cableMat));

  return g;
}

/* ------------------------------------------------------------------ *
 * Structures
 * ------------------------------------------------------------------ */

/**
 * Palisade wall segment: vertical posts of varying height with a pointed top.
 *
 * Reference walls are made of round timber driven into the ground, tightly packed and
 * weathered grey. Varying the height per post is what stops it reading as a fence.
 */
export function createPalisadeSegment(opts: {
  length: number;
  height: number;
  rng: () => number;
}): THREE.Group {
  const { length, height, rng } = opts;
  const g = new THREE.Group();
  const postR = 0.13;
  const step = postR * 1.95;
  const count = Math.max(2, Math.floor(length / step));

  for (let i = 0; i < count; i++) {
    const h = height * (0.9 + rng() * 0.22);
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(postR, postR * 1.06, h, 6, 1),
      getMaterial('bark_pine')
    );
    post.position.set((i - (count - 1) / 2) * step, h / 2, (rng() - 0.5) * 0.05);
    post.rotation.z = (rng() - 0.5) * 0.04;
    post.castShadow = true;
    post.receiveShadow = true;
    g.add(post);

    // Pointed cap
    const cap = new THREE.Mesh(
      new THREE.ConeGeometry(postR * 1.02, postR * 2.4, 6),
      getMaterial('bark_pine')
    );
    cap.position.copy(post.position);
    cap.position.y = h + postR * 1.0;
    g.add(cap);
  }

  // Horizontal rail behind the posts
  const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.16, 0.16), getMaterial('wood_planks'));
  rail.position.set(0, height * 0.55, -postR * 1.1);
  rail.castShadow = true;
  g.add(rail);

  return g;
}

/**
 * Timber watchtower — the centrepiece of the reference.
 *
 * Four splayed legs, cross-bracing, a railed platform and a pyramidal shingle roof, with
 * a ladder up one face. Kept intentionally chunky and hand-built looking.
 */
export function createWatchtower(opts: { height?: number } = {}): PropResult {
  const H = opts.height ?? 9.2;
  const g = new THREE.Group();
  const wood = getMaterial('wood_planks');
  const bark = getMaterial('bark_pine');
  const shingle = getMaterial('roof_shingle');

  const legSpread = 2.5;
  const legTop = 1.15;
  const legGeo = new THREE.CylinderGeometry(0.19, 0.24, H, 8);

  // Splayed legs
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, bark);
      leg.position.set(sx * legSpread, H / 2, sz * legSpread);
      // Tilt inward toward the top
      leg.rotation.z = -sx * 0.055;
      leg.rotation.x = sz * 0.055;
      leg.castShadow = true;
      leg.receiveShadow = true;
      g.add(leg);
    }
  }

  // Cross bracing on all four faces, two bands
  for (const level of [0.32, 0.62]) {
    const y = H * level;
    const span = legSpread * 2;
    for (let face = 0; face < 4; face++) {
      const a = face * (Math.PI / 2);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(span * 1.02, 0.13, 0.13), wood);
      brace.position.set(Math.sin(a) * legSpread, y, Math.cos(a) * legSpread);
      brace.rotation.y = a;
      brace.rotation.z = (face % 2 ? 1 : -1) * 0.42;
      brace.castShadow = true;
      g.add(brace);
    }
  }

  // Platform
  const deckY = H * 0.78;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(legSpread * 2 + 1.0, 0.24, legSpread * 2 + 1.0), wood);
  deck.position.y = deckY;
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  // Railing
  const railTop = deckY + 1.05;
  const railW = legSpread * 2 + 1.0;
  for (let face = 0; face < 4; face++) {
    const a = face * (Math.PI / 2);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(railW, 0.11, 0.11), wood);
    rail.position.set(Math.sin(a) * (railW / 2), railTop, Math.cos(a) * (railW / 2));
    rail.rotation.y = a;
    g.add(rail);

    // Balusters
    for (let i = 0; i < 7; i++) {
      const t = (i / 6 - 0.5) * railW;
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.0, 0.07), wood);
      b.position.set(
        Math.sin(a) * (railW / 2) + Math.cos(a) * t,
        deckY + 0.6,
        Math.cos(a) * (railW / 2) - Math.sin(a) * t
      );
      b.rotation.y = a;
      g.add(b);
    }
  }

  // Roof posts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), wood);
      p.position.set(sx * (railW / 2 - 0.1), railTop + 0.7, sz * (railW / 2 - 0.1));
      g.add(p);
    }
  }

  // Pyramidal shingle roof
  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(railW * 0.82, 1.35, 4),
    shingle
  );
  roof.position.y = railTop + 1.85;
  roof.rotation.y = Math.PI / 4;
  roof.castShadow = true;
  g.add(roof);

  // Ladder
  const ladder = new THREE.Group();
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, deckY, 0.09), wood);
    rail.position.set(sx * 0.34, deckY / 2, 0);
    ladder.add(rail);
  }
  for (let i = 1; i < 12; i++) {
    const rung = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.06, 0.06), wood);
    rung.position.set(0, (i / 12) * deckY, 0);
    ladder.add(rung);
  }
  ladder.position.set(0, 0, legSpread + 0.16);
  ladder.rotation.x = -0.06;
  g.add(ladder);

  return {
    root: g,
    colliders: [
      {
        minX: -legSpread - 0.3,
        maxX: legSpread + 0.3,
        minZ: -legSpread - 0.3,
        maxZ: legSpread + 0.3,
        height: 0.6,
      },
    ],
  };
}

/** Simple gabled cabin with porch — the building from the third still. */
export function createCabin(opts: {
  width?: number;
  depth?: number;
  wallHeight?: number;
  ruin?: boolean;
}): PropResult {
  const w = opts.width ?? 7.5;
  const d = opts.depth ?? 5.5;
  const h = opts.wallHeight ?? 2.9;
  const g = new THREE.Group();
  const wood = getMaterial('wood_planks');
  const bark = getMaterial('bark_pine');
  const shingle = getMaterial('roof_shingle');
  const metal = getMaterial('corrugated_metal');

  // Walls as thin boxes so the plank texture reads
  const wallThickness = 0.16;
  const walls: Array<[number, number, number, number, number, number]> = [
    [w, h, wallThickness, 0, h / 2, -d / 2],
    [w, h, wallThickness, 0, h / 2, d / 2],
    [wallThickness, h, d, -w / 2, h / 2, 0],
    [wallThickness, h, d, w / 2, h / 2, 0],
  ];
  for (const [bw, bh, bd, x, y, z] of walls) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), wood);
    wall.position.set(x, y, z);
    wall.castShadow = true;
    wall.receiveShadow = true;
    g.add(wall);
  }

  // Gable ends (triangular prisms approximated with a rotated box)
  for (const sz of [-1, 1]) {
    const gable = new THREE.Mesh(new THREE.ConeGeometry(w * 0.72, 1.5, 3), wood);
    gable.position.set(0, h + 0.75, (sz * d) / 2);
    gable.rotation.y = Math.PI / 2;
    gable.castShadow = true;
    g.add(gable);
  }

  // Roof: two pitched slabs
  const roofPitch = 0.42;
  for (const sz of [-1, 1]) {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w + 1.0, 0.12, d * 0.62), shingle);
    slab.position.set(0, h + 0.95, (sz * d) / 4.2);
    slab.rotation.x = sz * roofPitch;
    slab.castShadow = true;
    slab.receiveShadow = true;
    g.add(slab);
  }

  // Rusted corrugated sheets pegged onto one roof pitch
  for (let i = 0; i < 3; i++) {
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 1.9), metal);
    sheet.position.set(-w * 0.28 + i * 1.45, h + 1.16, -d * 0.22);
    sheet.rotation.x = -roofPitch;
    sheet.rotation.z = (i - 1) * 0.02;
    g.add(sheet);
  }

  // Door + window openings (dark insets rather than holes, to stay cheap)
  const dark = new THREE.MeshStandardMaterial({ color: 0x120e0a, roughness: 1 });
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.0, 0.06), dark);
  door.position.set(0, 1.0, d / 2 + 0.02);
  g.add(door);

  for (const [x, y] of [[-w * 0.3, 1.75], [w * 0.3, 1.75]]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.8, 0.06), dark);
    win.position.set(x, y, d / 2 + 0.02);
    g.add(win);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.9, 0.04), wood);
    frame.position.set(x, y, d / 2 + 0.01);
    g.add(frame);
  }

  // Porch
  const porchDepth = 1.9;
  const porch = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, 0.14, porchDepth), wood);
  porch.position.set(0, 0.42, d / 2 + porchDepth / 2);
  porch.receiveShadow = true;
  porch.castShadow = true;
  g.add(porch);

  // Porch posts + roof
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 2.3, 7), bark);
    post.position.set(sx * (w * 0.42), 1.55, d / 2 + porchDepth - 0.15);
    post.castShadow = true;
    g.add(post);
  }
  const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.95, 0.1, porchDepth + 0.4), shingle);
  porchRoof.position.set(0, 2.72, d / 2 + porchDepth / 2);
  porchRoof.rotation.x = 0.1;
  porchRoof.castShadow = true;
  g.add(porchRoof);

  // Railing
  for (let i = 0; i < 6; i++) {
    const bal = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.8, 0.06), wood);
    bal.position.set(-w * 0.42 + (i / 5) * w * 0.28, 0.92, d / 2 + porchDepth);
    g.add(bal);
  }

  // Porch lantern (the warm glow in the reference)
  const lanternBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.26, 0.18),
    plainMaterials.lanternGlow()
  );
  lanternBody.position.set(-w * 0.3, 2.35, d / 2 + 0.12);
  g.add(lanternBody);

  const lantern = new THREE.PointLight(0xffb861, 2.6, 9, 1.8);
  lantern.position.copy(lanternBody.position);
  lantern.castShadow = false;
  g.add(lantern);

  // Chimney
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.6, 0.55), getMaterial('corrugated_metal'));
  chimney.position.set(w * 0.3, h + 1.5, -d * 0.2);
  chimney.castShadow = true;
  g.add(chimney);

  // Ruin variant: strip the roof sheets, add broken wall gaps
  if (opts.ruin) {
    porchRoof.visible = false;
  }

  return {
    root: g,
    colliders: [{ minX: -w / 2, maxX: w / 2, minZ: -d / 2, maxZ: d / 2, height: h }],
  };
}

/** Corrugated tool shed / container seen around the compound. */
export function createShed(opts: { width?: number; depth?: number; height?: number } = {}): PropResult {
  const w = opts.width ?? 3.2;
  const d = opts.depth ?? 2.6;
  const h = opts.height ?? 2.3;
  const g = new THREE.Group();
  const metal = getMaterial('corrugated_metal');
  const wood = getMaterial('wood_planks');

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), metal);
  body.position.y = h / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.09, d + 0.25), metal);
  roof.position.y = h + 0.03;
  roof.rotation.z = 0.03;
  roof.castShadow = true;
  g.add(roof);

  const door = new THREE.Mesh(new THREE.BoxGeometry(w * 0.5, h * 0.82, 0.05), wood);
  door.position.set(0, h * 0.41, d / 2 + 0.03);
  g.add(door);

  return {
    root: g,
    colliders: [{ minX: -w / 2, maxX: w / 2, minZ: -d / 2, maxZ: d / 2, height: h }],
  };
}

/**
 * Sandbag barricade with optional barbed-wire posts.
 *
 * Bags are squashed spheres laid in running-bond courses, which matches how the
 * reference barricades are stacked far better than boxes do.
 */
export function createSandbagBarricade(opts: {
  length: number;
  rng: () => number;
  wire?: boolean;
}): PropResult {
  const { length, rng } = opts;
  const g = new THREE.Group();
  const bagMat = getMaterial('sandbag_burlap');
  const bagGeo = new THREE.SphereGeometry(0.26, 8, 6);

  const bagW = 0.52;
  const perCourse = Math.max(1, Math.floor(length / bagW));
  const courses = 3;

  for (let c = 0; c < courses; c++) {
    for (let i = 0; i < perCourse; i++) {
      const bag = new THREE.Mesh(bagGeo, bagMat);
      bag.scale.set(1.0, 0.52, 0.72);
      bag.position.set(
        (i - (perCourse - 1) / 2) * bagW + (c % 2 ? bagW * 0.5 : 0),
        0.19 + c * 0.2,
        (rng() - 0.5) * 0.04
      );
      bag.rotation.y = (rng() - 0.5) * 0.22;
      bag.rotation.z = (rng() - 0.5) * 0.1;
      bag.castShadow = true;
      bag.receiveShadow = true;
      g.add(bag);
    }
  }

  if (opts.wire) {
    const postMat = getMaterial('bark_pine');
    for (let i = 0; i <= 2; i++) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.1, 6), postMat);
      post.position.set((i - 1) * (length / 2.4), 0.75, 0.18);
      post.rotation.z = (rng() - 0.5) * 0.12;
      g.add(post);
    }
    // Barbed wire: thin twisted lines between posts
    const wireMat = new THREE.LineBasicMaterial({ color: 0x2c2c2c });
    for (let band = 0; band < 2; band++) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        pts.push(
          new THREE.Vector3((t - 0.5) * (length * 0.86), 0.95 - band * 0.16 + Math.sin(t * 40) * 0.012, 0.18)
        );
      }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
    }
  }

  return {
    root: g,
    colliders: [{ minX: -length / 2, maxX: length / 2, minZ: -0.3, maxZ: 0.3, height: 0.7 }],
  };
}

/* ------------------------------------------------------------------ *
 * Vehicles
 * ------------------------------------------------------------------ */

/**
 * Olive military truck / flatbed (the convoy of wrecked trucks bottom-left of the reference).
 * Deliberately blocky — read at gameplay distance, the silhouette and colour do the work.
 */
export function createTruck(opts: { variant?: 'flatbed' | 'wreck'; rng: () => number }): PropResult {
  const wreck = opts.variant === 'wreck';
  const rng = opts.rng;
  const g = new THREE.Group();
  const paint = getMaterial('truck_paint');
  const dark = plainMaterials.darkMetal();
  const glass = new THREE.MeshStandardMaterial({
    color: 0x141a1c,
    roughness: 0.2,
    metalness: 0.6,
    transparent: true,
    opacity: wreck ? 0.35 : 0.9,
  });

  const chassisY = 0.78;

  // Cab
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.5, 2.0), paint);
  cab.position.set(0, chassisY + 0.82, 1.5);
  cab.castShadow = true;
  cab.receiveShadow = true;
  g.add(cab);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.85, 1.3), paint);
  hood.position.set(0, chassisY + 0.45, 2.85);
  hood.castShadow = true;
  g.add(hood);

  // Windscreen
  const screen = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.62, 0.06), glass);
  screen.position.set(0, chassisY + 1.24, 2.5);
  screen.rotation.x = -0.16;
  g.add(screen);

  // Grille + bumper
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 0.1), dark);
  grille.position.set(0, chassisY + 0.42, 3.52);
  g.add(grille);
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.16), dark);
  bumper.position.set(0, chassisY + 0.06, 3.56);
  g.add(bumper);

  // Bed
  const bedLength = wreck ? 3.4 : 3.9;
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.22, bedLength), paint);
  bed.position.set(0, chassisY + 0.42, -1.6);
  bed.castShadow = true;
  bed.receiveShadow = true;
  g.add(bed);

  // Bed side walls
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.55, bedLength), paint);
    side.position.set(sx * 1.06, chassisY + 0.7, -1.6);
    side.castShadow = true;
    g.add(side);
  }
  const tail = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 0.09), paint);
  tail.position.set(0, chassisY + 0.7, -1.6 - bedLength / 2);
  g.add(tail);

  // Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.32, 12);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x161514, roughness: 0.95 });
  const wheelPositions: Array<[number, number]> = [
    [-1.0, 2.3], [1.0, 2.3], [-1.0, -1.3], [1.0, -1.3], [-1.0, -2.4], [1.0, -2.4],
  ];
  for (const [x, z] of wheelPositions) {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(x, 0.46, z);
    wheel.castShadow = true;
    g.add(wheel);
  }

  // Cargo in the bed
  if (!wreck) {
    const bundle = createPlankBundle({ count: 10, rng });
    bundle.position.set(0, chassisY + 0.55, -1.6);
    g.add(bundle);
  }

  // Wrecks lean and sag
  if (wreck) {
    g.rotation.z = (rng() - 0.5) * 0.16;
    g.rotation.x = (rng() - 0.5) * 0.08;
    g.position.y = -0.1;
  }

  return {
    root: g,
    colliders: [{ minX: -1.2, maxX: 1.2, minZ: -3.6, maxZ: 3.6, height: 1.6 }],
  };
}

/** Wooden pallet. */
export function createPallet(opts: { rng: () => number }): THREE.Group {
  const g = new THREE.Group();
  const wood = getMaterial('wood_planks');
  for (let i = 0; i < 5; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.05, 0.16), wood);
    slat.position.set(0, 0.16, (i - 2) * 0.22);
    slat.castShadow = true;
    g.add(slat);
  }
  for (const sx of [-1, 0, 1]) {
    const bearer = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.12), wood);
    bearer.position.set(0, 0.07, sx * 0.42);
    g.add(bearer);
  }
  return g;
}

/** Tarped crate — the covered boxes beside the road in the second still. */
export function createTarpedCrate(opts: { size: number; rng: () => number }): THREE.Group {
  const { size, rng } = opts;
  const g = new THREE.Group();

  const crate = new THREE.Mesh(
    new THREE.BoxGeometry(size, size * 0.8, size * 0.9),
    getMaterial('wood_planks')
  );
  crate.position.y = (size * 0.8) / 2;
  crate.castShadow = true;
  crate.receiveShadow = true;
  g.add(crate);

  // Tarp: draped over the top of the crate.
  //
  // The authored canvas_tarp is a single panel (stitched hem + grommets around the border)
  // rather than a tiling fabric, so it is applied as one sheet draped over the lid — a
  // narrow box would put that border on a 0.34 m rail and repeat it absurdly. A
  // subdivided plane sagging under its own weight reads far better and uses the artwork
  // the way it was drawn.
  const panelGeo = new THREE.PlaneGeometry(size * 1.12, size * 1.02, 6, 6);
  {
    const pos = panelGeo.attributes.position as THREE.BufferAttribute;
    const foldFreq = 2.2 + rng() * 1.6;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i) / (size * 1.12);
      const py = pos.getY(i) / (size * 1.02);
      // Sag toward the middle, with a couple of diagonal folds
      const sag = -0.055 * size * (1 - px * px) * (1 - py * py);
      const fold = 0.012 * size * Math.sin(px * foldFreq * Math.PI) * Math.cos(py * foldFreq * 0.8 * Math.PI);
      pos.setZ(i, sag + fold);
    }
    pos.needsUpdate = true;
    panelGeo.computeVertexNormals();
  }
  const tarp = new THREE.Mesh(panelGeo, getMaterial('canvas_tarp'));
  tarp.rotation.x = -Math.PI / 2;
  tarp.position.y = size * 0.8 + 0.01;
  tarp.rotation.z = (rng() - 0.5) * 0.06;
  tarp.castShadow = true;
  tarp.receiveShadow = true;
  g.add(tarp);

  // A short skirt hanging over one edge, using the same panel so the hem lines up
  const skirt = new THREE.Mesh(
    new THREE.PlaneGeometry(size * 1.12, size * 0.42),
    getMaterial('canvas_tarp')
  );
  skirt.position.set(0, size * 0.62, size * 0.5);
  skirt.rotation.x = 0.16;
  skirt.rotation.z = (rng() - 0.5) * 0.05;
  skirt.castShadow = true;
  g.add(skirt);

  // Rope tie
  const rope = new THREE.Mesh(
    new THREE.TorusGeometry(size * 0.42, 0.022, 5, 12),
    plainMaterials.rope()
  );
  rope.position.y = size * 0.52;
  rope.rotation.x = Math.PI / 2;
  g.add(rope);

  return g;
}

/** Oil drum. */
export function createBarrel(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.29, 0.29, 0.86, 12),
    getMaterial('corrugated_metal')
  );
  body.position.y = 0.43;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  for (const y of [0.24, 0.62]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.022, 5, 14), plainMaterials.rustyMetal());
    ring.position.y = y;
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
  }
  return g;
}

/** Concrete jersey barrier. */
export function createJerseyBarrier(): THREE.Mesh {
  const concrete = new THREE.MeshStandardMaterial({ color: 0x8d8b84, roughness: 0.9, metalness: 0.02 });
  const m = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.85, 0.55), concrete);
  m.position.y = 0.42;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Fallen mossy log lying across the ground. */
export function createFallenLog(opts: { length: number; radius: number; rng: () => number }): THREE.Group {
  const { length, radius, rng } = opts;
  const g = new THREE.Group();
  const log = createLog({ length, radius, rng });
  log.position.y = radius * 0.8;
  log.rotation.y = rng() * 0.3;
  g.add(log);

  // Uprooted root plate
  const root = new THREE.Mesh(new THREE.CylinderGeometry(radius * 3.2, radius * 2.4, 0.18, 9), getMaterial('bark_pine'));
  root.rotation.z = Math.PI / 2;
  root.position.set(-length / 2, radius * 1.6, 0);
  root.castShadow = true;
  g.add(root);

  return g;
}

/* ------------------------------------------------------------------ *
 * Site debris and infrastructure
 * ------------------------------------------------------------------ */

/**
 * Scattered ground debris — offcut boards, bark chunks and rocks.
 *
 * The reference stills are full of this: the log yard in particular has broken boards,
 * bark slabs and splintered offcuts everywhere. Uniform ground reads as unfinished; a
 * scatter of small irregular forms at varying angles is what makes a yard look worked in.
 * Everything is merged into one geometry to keep the draw call count sane.
 */
export function createDebrisScatter(opts: {
  count: number;
  radius: number;
  center: [number, number];
  rng: () => number;
}): THREE.Group {
  const { count, radius, center, rng } = opts;
  const g = new THREE.Group();

  const boardGeo = new THREE.BoxGeometry(1, 0.045, 0.16);
  const chunkGeo = new THREE.DodecahedronGeometry(0.16, 0);
  const plankMat = getMaterial('wood_planks');
  const barkMat = getMaterial('bark_pine');

  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const d = Math.pow(rng(), 0.6) * radius;
    const x = center[0] + Math.cos(a) * d;
    const z = center[1] + Math.sin(a) * d;

    if (rng() > 0.45) {
      // Offcut board
      const len = 0.4 + rng() * 1.6;
      const m = new THREE.Mesh(boardGeo, plankMat);
      m.scale.set(len, 1, 0.7 + rng() * 0.9);
      m.position.set(x, 0.03 + rng() * 0.02, z);
      m.rotation.y = rng() * Math.PI * 2;
      m.rotation.z = (rng() - 0.5) * 0.06;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    } else {
      // Bark chunk / stone
      const m = new THREE.Mesh(chunkGeo, barkMat);
      const sc = 0.4 + rng() * 1.5;
      m.scale.set(sc, sc * (0.4 + rng() * 0.4), sc * (0.7 + rng() * 0.6));
      m.position.set(x, 0.06 * sc, z);
      m.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
  }
  return g;
}

/**
 * Timber utility pole with crossarm and sagging wires.
 *
 * Visible along the approach road in the aerial reference — they break the skyline and
 * give the road a sense of following an established route rather than being painted on.
 */
export function createUtilityPole(opts: { height: number; rng: () => number }): THREE.Group {
  const { height } = opts;
  const g = new THREE.Group();
  const wood = getMaterial('bark_pine');
  const metal = plainMaterials.darkMetal();

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, height, 8), wood);
  pole.position.y = height / 2;
  pole.castShadow = true;
  g.add(pole);

  // Crossarm
  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.11, 0.11), wood);
  arm.position.y = height - 0.55;
  arm.castShadow = true;
  g.add(arm);

  // Insulators
  for (const sx of [-0.8, 0, 0.8]) {
    const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.14, 6), metal);
    ins.position.set(sx, height - 0.44, 0);
    g.add(ins);
  }

  // Transformer can on some poles
  if (opts.rng() > 0.55) {
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.7, 10), metal);
    can.position.set(0.28, height - 1.35, 0);
    can.castShadow = true;
    g.add(can);
  }

  return g;
}

/** Sagging catenary wire between two world-space points. */
export function createWireSpan(
  a: THREE.Vector3,
  b: THREE.Vector3,
  sag = 0.5
): THREE.Line {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const p = new THREE.Vector3().lerpVectors(a, b, t);
    // Parabolic sag
    p.y -= Math.sin(t * Math.PI) * sag;
    pts.push(p);
  }
  const mat = new THREE.LineBasicMaterial({ color: 0x1e1e1e, transparent: true, opacity: 0.85 });
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
}

/**
 * Large utility tarpaulin draped over stacked timber.
 *
 * The authored canvas_tarp is a full tarpaulin (stitched hem + brass grommets at roughly
 * 5% of the panel). At that ratio the physical grommet diameter equals `0.049 * span`, so
 * a 1.2 m crate cover would show 6 cm grommets — far too large. Used at 4-6 m span instead
 * the hardware lands at 2 cm, which is correct, so the tarp goes on bulk timber stacks
 * where it also matches the references (covered plank piles in the log yard).
 */
export function createTarpedStack(opts: { rng: () => number }): THREE.Group {
  const { rng } = opts;
  const g = new THREE.Group();
  const span = 4.6 + rng() * 1.2;

  // Stacked bundle underneath
  const bundle = createPlankBundle({ count: 16, rng });
  bundle.scale.set(1.7, 1, 3.4);
  g.add(bundle);

  // Draped tarp: subdivided plane sagging over the stack
  const geo = new THREE.PlaneGeometry(span, span * 0.78, 10, 10);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i) / span;
    const py = pos.getY(i) / (span * 0.78);
    // Ridge along the middle so it drapes over the stack rather than lying flat
    const ridge = 0.42 * (1 - Math.abs(px) * 2) * (1 - py * py);
    const sag = -0.10 * (1 - px * px);
    const fold = 0.03 * Math.sin(px * 7.3) * Math.cos(py * 5.1);
    pos.setZ(i, ridge + sag + fold);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const tarp = new THREE.Mesh(geo, getMaterial('canvas_tarp'));
  tarp.rotation.x = -Math.PI / 2;
  tarp.position.y = 0.62;
  tarp.castShadow = true;
  tarp.receiveShadow = true;
  g.add(tarp);

  // Two hem flaps hanging over the long edges
  for (const sz of [-1, 1]) {
    const flap = new THREE.Mesh(new THREE.PlaneGeometry(span, 0.42), getMaterial('canvas_tarp'));
    flap.position.set(0, 0.42, sz * (span * 0.78) / 2);
    flap.rotation.x = sz * 0.2;
    flap.castShadow = true;
    g.add(flap);
  }

  // Tie-down rope from grommet to a ground stake
  const ropeMat = plainMaterials.rope();
  for (const sx of [-1, 1]) {
    const rope = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 1.4, 5),
      ropeMat
    );
    rope.position.set(sx * span * 0.46, 0.45, span * 0.44);
    rope.rotation.z = sx * 0.35;
    rope.rotation.x = -0.4;
    g.add(rope);
  }

  return g;
}
