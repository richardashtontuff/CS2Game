import * as THREE from 'three';
import { getMaterial } from './MaterialLibrary';
import { createFoliageClump } from './Vegetation';
import { applyDetailNormal } from './DetailNormal';
import { createTextureMarkers, MarkerHandle, SurfaceSlot } from './TexturePlaceholders';
import {
  createBarrel,
  createBoulder,
  createCabin,
  createConifer,
  createDebrisScatter,
  createUtilityPole,
  createWireSpan,
  createFallenLog,
  createJerseyBarrier,
  createLogStack,
  createLoggingCrane,
  createPalisadeSegment,
  createPallet,
  createPlankBundle,
  createSandbagBarricade,
  createShed,
  createTarpedCrate,
  createTarpedStack,
  createTruck,
  createWatchtower,
  seeded,
} from './WorldPropKit';

/**
 * Lumber camp world builder.
 *
 * Layout is taken directly from the reference aerial: a central palisaded compound with
 * a timber watchtower at its heart, a log yard with a crane to the north-west, a ruined
 * cabin to the north-east, a truck convoy staged on the south approach, a murky pond with
 * plank bridges to the south-east, and a dense spruce wall closing every sightline.
 *
 * Design decisions:
 * - The playable area is deliberately kept clear of props. Decorative geometry is pushed
 *   outside the gameplay radius so it never fights the movement/collision system.
 * - Everything is registered with the texture-placeholder system so unfinished surfaces
 *   can be flagged in-world.
 */

export interface CampOptions {
  /** Radius of the playable clearing that props must stay out of. */
  playRadius?: number;
  /** Overall world radius for forest fringing. */
  worldRadius?: number;
  /** Show the texture place-marker overlay. */
  showTextureMarkers?: boolean;
}

export interface CampResult {
  root: THREE.Group;
  markerHandle: MarkerHandle;
  stats: { meshes: number; triangles: number; materials: number };
  /** Named anchor points, useful for spawning players or bookmarks. */
  anchors: Record<string, THREE.Vector3>;
}

const MARKER_BOXES: Array<{ slot: SurfaceSlot; box: THREE.Box3; note: string }> = [];

function registerMarker(slot: SurfaceSlot, box: THREE.Box3, note: string) {
  MARKER_BOXES.push({ slot, box, note });
}

export function buildLumberCamp(opts: CampOptions = {}): CampResult {
  const playRadius = opts.playRadius ?? 22;
  const worldRadius = opts.worldRadius ?? 90;
  const rng = seeded(20240613);

  const root = new THREE.Group();
  root.name = 'lumber-camp';

  /* ---------------- Terrain shell ---------------- */

  // Base mud plane. Slightly dished in the centre would be nicer, but a flat plane keeps
  // the character controller and collision predictable — detail comes from the texture.
  const groundGeo = new THREE.PlaneGeometry(worldRadius * 2.4, worldRadius * 2.4, 1, 1);
  // The shared mud texture tiles every ~6 m. This plane is ~430 m across, so scale the
  // geometry's UVs rather than the material's repeat: cloning the material to change the
  // repeat lost the generated canvas and rendered the ground white.
  const groundRepeat = (worldRadius * 2.4) / 6;
  {
    const uv = groundGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * groundRepeat, uv.getY(i) * groundRepeat);
    }
    uv.needsUpdate = true;
  }
  // The ground is the one surface the player stands on and looks at hard, so it gets its
  // own material instance with a detail normal blended in. Sharing the slot material here
  // would impose the same extra sampler on every mud surface in the scene.
  const groundMat = getMaterial('mud_ground').clone();
  groundMat.name = 'ground-mud-detail';
  applyDetailNormal(groundMat, 28, 0.6);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  ground.name = 'ground-mud';
  root.add(ground);

  registerMarker('mud_ground', new THREE.Box3(
    new THREE.Vector3(-worldRadius, -0.1, -worldRadius),
    new THREE.Vector3(worldRadius, 0.05, worldRadius)
  ), 'Whole camp floor');

  // Main roads: a ring around the compound plus spurs out to each quadrant.
  const roadMat = getMaterial('dirt_road');
  const roadY = 0.008;

  /**
   * Builds a flat road ribbon that follows a curve.
   *
   * A TubeGeometry squashed on Y was the first attempt and it looked wrong in preview:
   * squashing a tube does not flatten its cross-section into a plane, it just produces a
   * long dark wedge with near-horizontal faces that catch light badly. This samples the
   * curve and extrudes a proper flat strip with a width perpendicular to the tangent.
   */
  const addRoad = (points: Array<[number, number]>, width: number, name: string) => {
    const curve = new THREE.CatmullRomCurve3(
      points.map(([x, z]) => new THREE.Vector3(x, 0, z))
    );
    const divisions = Math.max(24, points.length * 8);
    const frames = curve.computeFrenetFrames(divisions, false);

    const half = width / 2;
    const verts: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const p = new THREE.Vector3();
    const left = new THREE.Vector3();

    for (let i = 0; i <= divisions; i++) {
      const t = i / divisions;
      curve.getPoint(t, p);
      // In the XZ plane the "normal" for a ground ribbon is simply perpendicular to the
      // tangent, so derive it directly rather than trusting Frenet normals (which flip).
      const tangent = frames.tangents[Math.min(i, divisions - 1)];
      left.set(-tangent.z, 0, tangent.x).normalize();

      verts.push(p.x + left.x * half, roadY, p.z + left.z * half);
      verts.push(p.x - left.x * half, roadY, p.z - left.z * half);
      uvs.push(0, t * 6, 1, t * 6);

      if (i < divisions) {
        const a = i * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, roadMat);
    mesh.receiveShadow = true;
    mesh.name = name;
    root.add(mesh);
  };

  // Ring road around the compound
  addRoad(
    [
      [-26, 6], [-16, 20], [0, 24], [16, 20], [26, 6], [24, -10],
      [8, -20], [-8, -20], [-24, -10], [-26, 6],
    ],
    6.4,
    'road-ring'
  );
  // North spur through the log yard
  addRoad([[-16, 20], [-24, 30], [-30, 40]], 5.2, 'road-nw');
  // South approach (where the convoy is staged)
  addRoad([[0, 24], [-2, 34], [-6, 46]], 6.0, 'road-south');
  // East spur toward the pond
  addRoad([[26, 6], [36, 12], [46, 18]], 4.6, 'road-east');

  registerMarker('dirt_road', new THREE.Box3(
    new THREE.Vector3(-30, 0, -22),
    new THREE.Vector3(46, 0.06, 46)
  ), 'Ring road + spurs');

  /* ---------------- Textured detail patches ---------------- */

  // Forest floor aprons outside the clearing, so the mud does not tile to the horizon.
  const grassMat = getMaterial('grass_forest');
  for (const [cx, cz, r] of [[0, -58, 46], [-56, -20, 40], [58, -6, 42], [0, 60, 40]] as const) {
    const patch = new THREE.Mesh(new THREE.CircleGeometry(r, 20), grassMat);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(cx, 0.004, cz);
    patch.receiveShadow = true;
    root.add(patch);
  }

  /* ---------------- Pond (south-east) ---------------- */

  const pondGroup = new THREE.Group();
  const pondMat = new THREE.MeshStandardMaterial({
    color: 0x2c3a33,
    roughness: 0.08,
    metalness: 0.75,
    transparent: true,
    opacity: 0.9,
  });
  const pond = new THREE.Mesh(new THREE.CircleGeometry(11, 24), pondMat);
  pond.rotation.x = -Math.PI / 2;
  pond.position.set(34, 0.02, 24);
  pond.receiveShadow = true;
  pondGroup.add(pond);
  // Muddy bank ring
  const bank = new THREE.Mesh(new THREE.RingGeometry(10.6, 13.4, 24), getMaterial('mud_ground'));
  bank.rotation.x = -Math.PI / 2;
  bank.position.set(34, 0.015, 24);
  bank.receiveShadow = true;
  pondGroup.add(bank);
  root.add(pondGroup);

  // Plank footbridges over the pond (two, as in the reference)
  for (const [bx, bz, rot] of [[30, 20, 0.5], [38, 29, 0.42]] as const) {
    const bridge = new THREE.Group();
    for (let i = 0; i < 9; i++) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.07, 0.32), getMaterial('wood_planks'));
      plank.position.set(0, 0.18 + Math.sin(i * 0.5) * 0.015, (i - 4) * 0.36);
      plank.rotation.y = (rng() - 0.5) * 0.05;
      plank.castShadow = true;
      bridge.add(plank);
    }
    bridge.position.set(bx, 0, bz);
    bridge.rotation.y = rot;
    root.add(bridge);
  }

  /* ---------------- Central compound ---------------- */

  const compoundRadius = 9.5;
  const compoundCenter = new THREE.Vector3(0, 0, 0);

  // Palisade ring with a gate gap facing the south road
  const segments = 12;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    // Leave a gap for the gate (south-east quadrant)
    const deg = (a * 180) / Math.PI;
    if (deg > 60 && deg < 100) continue;

    const seg = createPalisadeSegment({ length: 5.2, height: 2.35, rng });
    seg.position.set(
      compoundCenter.x + Math.sin(a) * compoundRadius,
      0,
      compoundCenter.z + Math.cos(a) * compoundRadius
    );
    seg.rotation.y = a;
    root.add(seg);
  }

  // Watchtower at the heart of the compound
  const tower = createWatchtower({ height: 9.2 });
  tower.root.position.set(0, 0, 0);
  root.add(tower.root);

  // Gate posts + lintel
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.22, 3.0, 8),
      getMaterial('bark_pine')
    );
    post.position.set(sx * 2.6, 1.5, compoundRadius * 0.92);
    post.castShadow = true;
    root.add(post);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.28, 0.3), getMaterial('wood_planks'));
  lintel.position.set(0, 3.05, compoundRadius * 0.92);
  lintel.castShadow = true;
  root.add(lintel);

  // Sheds inside/near the compound
  const shedA = createShed({ width: 3.2, depth: 2.6, height: 2.3 });
  shedA.root.position.set(-5.2, 0, -4.2);
  shedA.root.rotation.y = 0.4;
  root.add(shedA.root);

  const shedB = createShed({ width: 4.4, depth: 3.0, height: 2.6 });
  shedB.root.position.set(5.4, 0, -5.0);
  shedB.root.rotation.y = -0.28;
  root.add(shedB.root);

  /* ---------------- Log yard (north-west) ---------------- */

  const logYard = new THREE.Group();
  logYard.position.set(-26, 0, -20);
  logYard.rotation.y = 0.36;

  const yardSpecs = [
    { x: -6, z: 2, count: 22, length: 6.0, radius: 0.34, rows: 4 },
    { x: -1.5, z: 5, count: 18, length: 5.4, radius: 0.30, rows: 3 },
    { x: 2.5, z: 0, count: 26, length: 7.0, radius: 0.36, rows: 5 },
    { x: 6.0, z: 6, count: 14, length: 4.8, radius: 0.28, rows: 3 },
    { x: 1.0, z: 10, count: 20, length: 6.4, radius: 0.32, rows: 4 },
  ];
  for (const spec of yardSpecs) {
    const stack = createLogStack({
      count: spec.count,
      length: spec.length,
      radius: spec.radius,
      rng,
      rows: spec.rows,
    });
    stack.position.set(spec.x, 0, spec.z);
    stack.rotation.y = (rng() - 0.5) * 0.18;
    logYard.add(stack);
  }

  registerMarker('log_endgrain', new THREE.Box3(
    new THREE.Vector3(-26 - 12, 0, -20 - 8),
    new THREE.Vector3(-26 + 12, 3.2, -20 + 14)
  ), 'Log stack ends');

  const crane = createLoggingCrane();
  crane.position.set(-2, 0, -4);
  crane.rotation.y = 0.8;
  logYard.add(crane);

  // Sawn plank bundles
  for (let i = 0; i < 6; i++) {
    const bundle = createPlankBundle({ count: 12, rng });
    bundle.position.set(-9 + rng() * 3, 0, 6 + i * 2.1);
    bundle.rotation.y = (rng() - 0.5) * 0.3;
    logYard.add(bundle);
  }

  root.add(logYard);

  /* ---------------- Ruined cabin (north-east) ---------------- */

  const ruin = createCabin({ width: 8.0, depth: 6.0, wallHeight: 3.0, ruin: true });
  ruin.root.position.set(24, 0, -24);
  ruin.root.rotation.y = -0.72;
  root.add(ruin.root);

  // Fallen timbers around the ruin
  for (let i = 0; i < 5; i++) {
    const f = createFallenLog({ length: 4 + rng() * 3, radius: 0.3 + rng() * 0.12, rng });
    f.position.set(18 + rng() * 12, 0, -30 + rng() * 8);
    f.rotation.y = rng() * Math.PI;
    root.add(f);
  }

  /* ---------------- Cabin with porch light (south-west) ---------------- */

  const cabin = createCabin({ width: 7.5, depth: 5.5, wallHeight: 2.9 });
  cabin.root.position.set(-30, 0, 26);
  cabin.root.rotation.y = 0.62;
  root.add(cabin.root);

  // Log stacks around that cabin, per the third reference
  for (let i = 0; i < 4; i++) {
    const stack = createLogStack({ count: 12, length: 4.6, radius: 0.28, rng, rows: 3 });
    stack.position.set(-24 + i * 2.6, 0, 34 - i * 0.6);
    stack.rotation.y = 0.2 + rng() * 0.2;
    root.add(stack);
  }
  for (let i = 0; i < 3; i++) {
    const bundle = createPlankBundle({ count: 10, rng });
    bundle.position.set(-21 + i * 2.2, 0, 30 + rng());
    bundle.rotation.y = (rng() - 0.5) * 0.4;
    root.add(bundle);
  }
  for (let i = 0; i < 3; i++) {
    const b = createJerseyBarrier();
    b.position.set(-18 + i * 3.4, 0, 28 + rng() * 2);
    b.rotation.y = (rng() - 0.5) * 0.3;
    root.add(b);
  }
  for (let i = 0; i < 4; i++) {
    const barrel = createBarrel();
    barrel.position.set(-26 + rng() * 3, 0, 29 + rng() * 3);
    root.add(barrel);
  }

  /* ---------------- Truck convoy (south approach) ---------------- */

  const convoy = new THREE.Group();
  const truckSpecs: Array<{ x: number; z: number; rot: number; wreck?: boolean }> = [
    { x: -6, z: 40, rot: 0.2, wreck: true },
    { x: -2.5, z: 44, rot: 0.34, wreck: true },
    { x: -9, z: 36, rot: -0.2, wreck: true },
    { x: 2, z: 38, rot: 0.9 },
  ];
  for (const spec of truckSpecs) {
    const truck = createTruck({ variant: spec.wreck ? 'wreck' : 'flatbed', rng });
    truck.root.position.set(spec.x, 0, spec.z);
    truck.root.rotation.y = spec.rot;
    convoy.add(truck.root);
  }
  root.add(convoy);

  // Tarped crates + pallets staged beside the road
  for (let i = 0; i < 7; i++) {
    const crate = createTarpedCrate({ size: 1.1 + rng() * 0.4, rng });
    crate.position.set(-14 + rng() * 4, 0, 34 + rng() * 8);
    crate.rotation.y = (rng() - 0.5) * 0.6;
    root.add(crate);
  }
  for (let i = 0; i < 6; i++) {
    const pallet = createPallet({ rng });
    pallet.position.set(-11 + rng() * 6, 0, 30 + rng() * 6);
    pallet.rotation.y = (rng() - 0.5) * 1.2;
    root.add(pallet);
  }

  // Covered bulk timber stacks — the tarp artwork at its correct physical scale.
  for (const [tx, tz, rot] of [[-14, -14, 0.4], [4.5, -13, -0.3], [-20, -27, 1.1]] as const) {
    const stack = createTarpedStack({ rng });
    stack.position.set(tx, 0, tz);
    stack.rotation.y = rot;
    root.add(stack);
  }

  /* ---------------- Barricades ---------------- */

  // Sandbag + barbed wire line flanking the south approach
  const barricadeA = createSandbagBarricade({ length: 9, rng, wire: true });
  barricadeA.root.position.set(8, 0, 33);
  barricadeA.root.rotation.y = 0.32;
  root.add(barricadeA.root);

  const barricadeB = createSandbagBarricade({ length: 6, rng, wire: true });
  barricadeB.root.position.set(-4, 0, 30.5);
  barricadeB.root.rotation.y = -0.2;
  root.add(barricadeB.root);

  registerMarker('sandbag_burlap', new THREE.Box3(
    new THREE.Vector3(2, 0, 29),
    new THREE.Vector3(13, 0.9, 37)
  ), 'Sandbag barricades');

  /* ---------------- Moss decals ---------------- */

  // Moss overlay patches.
  //
  // The authored moss atlas is a scatter of irregular patches, so it is used the way it
  // was drawn: a handful of large quads laid flat just above the ground, positioned where
  // damp shade would actually collect — under the tree line, along the pond bank, and in
  // the lee of the boulders. `polygonOffset` on the material keeps them from z-fighting
  // with the ground plane.
  const mossMat = getMaterial('moss_overlay');
  const mossSpots: Array<[number, number, number]> = [
    // [x, z, size]
    [-18, -30, 11], [12, -32, 9], [30, 6, 10], [-34, 4, 9],
    [40, 26, 13], [-14, 44, 8], [20, 40, 9], [-2, -16, 7],
    [34, -18, 8], [-40, -12, 10], [8, 52, 9], [-26, 20, 7],
  ];
  for (const [mx, mz, ms] of mossSpots) {
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(ms, ms), mossMat);
    patch.rotation.x = -Math.PI / 2;
    patch.rotation.z = rng() * Math.PI * 2;
    patch.position.set(mx, 0.012 + rng() * 0.004, mz);
    patch.renderOrder = 1;
    patch.receiveShadow = true;
    root.add(patch);
  }

  /* ---------------- Site detail ---------------- */

  // Debris scatters: heaviest in the log yard, lighter around the compound and road.
  root.add(createDebrisScatter({ count: 120, radius: 14, center: [-26, -20], rng }));
  root.add(createDebrisScatter({ count: 60, radius: 10, center: [0, 0], rng }));
  root.add(createDebrisScatter({ count: 45, radius: 9, center: [-6, 40], rng }));
  root.add(createDebrisScatter({ count: 35, radius: 8, center: [22, -22], rng }));

  // Utility poles marching down the approach road, wired together.
  const polePts: THREE.Vector3[] = [];
  const polePath: Array<[number, number]> = [[-2, 12], [-3, 22], [-5, 32], [-7, 42], [-9, 52]];
  for (const [px, pz] of polePath) {
    const h = 7.5 + rng() * 1.2;
    const pole = createUtilityPole({ height: h, rng });
    pole.position.set(px, 0, pz);
    pole.rotation.y = (rng() - 0.5) * 0.2;
    root.add(pole);
    polePts.push(new THREE.Vector3(px, h - 0.45, pz));
  }
  for (let i = 0; i < polePts.length - 1; i++) {
    for (const off of [-0.8, 0, 0.8]) {
      const a = polePts[i].clone(); a.x += off;
      const b = polePts[i + 1].clone(); b.x += off;
      root.add(createWireSpan(a, b, 0.55 + rng() * 0.2));
    }
  }

  /* ---------------- Forest fringe ---------------- */

  const forest = new THREE.Group();
  forest.name = 'forest';

  // Dense conifer wall outside the play area, thinning with distance to fake depth
  const treeCount = 340;
  for (let i = 0; i < treeCount; i++) {
    const a = rng() * Math.PI * 2;
    const dist = playRadius + 4 + Math.pow(rng(), 0.6) * (worldRadius - playRadius);
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;

    // Keep the roads and the pond readable
    if (Math.abs(x) < 7 && z > 20 && z < 50) continue;
    if (Math.hypot(x - 34, z - 24) < 15) continue;
    if (Math.hypot(x + 26, z + 20) < 18) continue;
    if (Math.hypot(x - 24, z + 24) < 14) continue;
    if (Math.hypot(x + 30, z - 26) < 13) continue;

    const near = dist < playRadius + 22;
    const tree = createConifer({
      height: 12 + rng() * 12,
      lod: near ? 'near' : dist < playRadius + 45 ? 'mid' : 'far',
      rng,
    });
    tree.position.set(x, 0, z);
    tree.rotation.y = rng() * Math.PI * 2;
    forest.add(tree);
  }
  root.add(forest);

  // Boulder outcrops
  const rocks = new THREE.Group();
  for (let i = 0; i < 46; i++) {
    const a = rng() * Math.PI * 2;
    const dist = playRadius + rng() * 34;
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;
    if (Math.hypot(x, z) < playRadius) continue;
    const b = createBoulder({ size: 0.9 + rng() * 2.6, rng });
    b.position.set(x, (0.2 + rng() * 0.3) * 2, z);
    rocks.add(b);
  }
  // A couple of hero boulders inside the visible middle distance
  for (const [x, z, s] of [[-16, 12, 2.4], [17, 14, 2.0], [-13, -14, 1.8]] as const) {
    const b = createBoulder({ size: s, rng });
    b.position.set(x, s * 0.42, z);
    rocks.add(b);
  }
  root.add(rocks);

  registerMarker('rock_granite', new THREE.Box3(
    new THREE.Vector3(-22, 0, -22),
    new THREE.Vector3(22, 3, 22)
  ), 'Boulders / outcrops');

  // Undergrowth: real alpha-cutout fern / grass clusters instead of coloured planes.
  // Denser and smaller near the play area, sparser and larger further out, which reads as
  // natural falloff rather than a uniform scatter.
  const undergrowth = new THREE.Group();
  undergrowth.name = 'undergrowth';
  for (let i = 0; i < 260; i++) {
    const a = rng() * Math.PI * 2;
    const near = rng() > 0.45;
    const dist = near
      ? playRadius + 0.5 + rng() * 16
      : playRadius + 16 + rng() * 34;
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;

    // Keep clear of the roads and the pond
    if (Math.abs(x) < 4 && z > 18 && z < 50) continue;
    if (Math.hypot(x - 34, z - 24) < 12) continue;

    const clump = createFoliageClump({
      size: near ? 0.55 + rng() * 0.75 : 0.9 + rng() * 1.2,
      rng,
    });
    clump.position.set(x, 0, z);
    clump.rotation.y = rng() * Math.PI * 2;
    undergrowth.add(clump);
  }
  root.add(undergrowth);

  /* ---------------- Distance haze / backdrop ridge ---------------- */

  // Layered silhouette ridges so the horizon is not empty beyond the fog.
  for (let layer = 0; layer < 3; layer++) {
    const r = worldRadius * 2 + 120 + layer * 90;
    const ridgeH = 16 + layer * 8;
    const ridge = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, ridgeH, 28, 1, true),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x1b2a24).lerp(new THREE.Color(0x33413a), layer * 0.4),
        side: THREE.BackSide,
        fog: true,
      })
    );
    ridge.position.y = ridgeH / 2 - 3;
    ridge.name = `backdrop-ridge-${layer}`;
    root.add(ridge);
  }

  /* ---------------- Place markers ---------------- */

  const markerHandle = createTextureMarkers({ visible: opts.showTextureMarkers ?? false });
  for (const m of MARKER_BOXES) markerHandle.add(m.slot, m.box, m.note);
  root.add(markerHandle.group);

  /* ---------------- Stats ---------------- */

  let meshes = 0;
  let triangles = 0;
  const matSet = new Set<THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
    meshes++;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const idx = geo.index;
    triangles += idx ? idx.count / 3 : (geo.attributes.position?.count ?? 0) / 3;
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((mm) => matSet.add(mm));
    }
  });

  return {
    root,
    markerHandle,
    stats: { meshes, triangles: Math.round(triangles), materials: matSet.size },
    anchors: {
      spawn: new THREE.Vector3(0, 0, 16),
      tower: new THREE.Vector3(0, 0, 0),
      logYard: new THREE.Vector3(-26, 0, -20),
      pond: new THREE.Vector3(34, 0, 24),
      cabin: new THREE.Vector3(-30, 0, 26),
      ruin: new THREE.Vector3(24, 0, -24),
      convoy: new THREE.Vector3(-6, 0, 42),
    },
  };
}
