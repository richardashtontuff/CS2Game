import * as THREE from 'three';

/**
 * Lighting rig for the lumber camp.
 *
 * The references are all overcast, fog-bound forest with a low, heavily diffused sun and
 * strong atmospheric depth. That is a fundamentally different problem from a sunny scene:
 * there are almost no hard shadows, contrast comes from ambient occlusion and material
 * variation rather than direct light, and the eye reads distance almost entirely from fog.
 *
 * The stack implemented here, in order of contribution:
 *
 * 1. **Sky/ground hemisphere** — the dominant light in an overcast scene. Cool grey-blue
 *    from above, warm brown bounce from the mud below.
 * 2. **Low key sun** — weak, warm, and angled low so it grazes tree trunks and rakes across
 *    the log stacks rather than lighting the ground flatly.
 * 3. **Shadow-casting sun** kept separate from the visual key so shadow resolution can be
 *    spent on the play area only.
 * 4. **Fill** — very soft, cool, opposite the key to keep shadowed sides from crushing.
 * 5. **Practical lights** — the warm lantern on the cabin, plus a couple of subtle
 *    fire/lamp points around the compound to give the fog something to glow through.
 * 6. **Fog + god-ray cards** — exponential fog tinted to the sky, plus soft volumetric
 *    shafts under the canopy.
 */

export type TimeOfDay = 'overcast' | 'dawn' | 'dusk' | 'night';

export interface AtmospherePreset {
  name: TimeOfDay;
  label: string;
  /** Sky/fog colour. */
  skyColor: number;
  /** Ground bounce colour. */
  groundColor: number;
  /** Hemisphere intensity — the workhorse. */
  hemiIntensity: number;
  /** Key sun colour + intensity. */
  keyColor: number;
  keyIntensity: number;
  /** Key elevation in radians. */
  keyElevation: number;
  /** Key azimuth in radians. */
  keyAzimuth: number;
  /** Fill colour + intensity. */
  fillColor: number;
  fillIntensity: number;
  /** Exponential fog density. */
  fogDensity: number;
  /** Tone-mapping exposure. */
  exposure: number;
  /** Strength of the god-ray cards, 0 disables them. */
  godRayOpacity: number;
  /** Strength of the emissive practical lights (lanterns). */
  practicalIntensity: number;
}

export const ATMOSPHERE_PRESETS: Record<TimeOfDay, AtmospherePreset> = {
  /** Reference 1 and 2: flat white-grey overcast, high fog, almost no shadow. */
  overcast: {
    name: 'overcast',
    label: 'Overcast Forest',
    skyColor: 0xb9c4c4,
    groundColor: 0x3b3527,
    hemiIntensity: 1.55,
    keyColor: 0xf2f0e6,
    keyIntensity: 1.15,
    keyElevation: 0.95,
    keyAzimuth: -0.7,
    fillColor: 0xa8bcc4,
    fillIntensity: 0.55,
    fogDensity: 0.034,
    exposure: 1.02,
    godRayOpacity: 0.16,
    practicalIntensity: 0.6,
  },
  /** Cold blue-grey before sunrise, mist on the ground. */
  dawn: {
    name: 'dawn',
    label: 'Dawn Mist',
    skyColor: 0x8fa3ae,
    groundColor: 0x2e2c26,
    hemiIntensity: 1.2,
    keyColor: 0xffd9a8,
    keyIntensity: 1.05,
    keyElevation: 0.18,
    keyAzimuth: 0.4,
    fillColor: 0x8fa8be,
    fillIntensity: 0.62,
    fogDensity: 0.045,
    exposure: 1.06,
    godRayOpacity: 0.3,
    practicalIntensity: 0.9,
  },
  /** Reference 3: deep blue dusk with warm porch lantern. */
  dusk: {
    name: 'dusk',
    label: 'Dusk Lantern',
    skyColor: 0x3c4a58,
    groundColor: 0x1d1c18,
    hemiIntensity: 0.72,
    keyColor: 0xff9d5c,
    keyIntensity: 0.62,
    keyElevation: 0.12,
    keyAzimuth: -1.1,
    fillColor: 0x5c7a96,
    fillIntensity: 0.5,
    fogDensity: 0.052,
    exposure: 1.18,
    godRayOpacity: 0.1,
    practicalIntensity: 2.4,
  },
  /** Moonlit, very low ambient, strong practicals. */
  night: {
    name: 'night',
    label: 'Moonlit Camp',
    skyColor: 0x121a24,
    groundColor: 0x0d0f10,
    hemiIntensity: 0.34,
    keyColor: 0x9fb6d4,
    keyIntensity: 0.34,
    keyElevation: 0.62,
    keyAzimuth: 0.9,
    fillColor: 0x3a4c62,
    fillIntensity: 0.3,
    fogDensity: 0.05,
    exposure: 1.3,
    godRayOpacity: 0,
    practicalIntensity: 3.2,
  },
};

export interface AtmosphereHandle {
  group: THREE.Group;
  hemi: THREE.HemisphereLight;
  key: THREE.DirectionalLight;
  shadowSun: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  ambient: THREE.AmbientLight;
  godRayGroup: THREE.Group;
  practicals: THREE.PointLight[];
  setPreset: (preset: AtmospherePreset) => void;
  update: (elapsed: number, cameraPos: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Builds the lighting rig and adds it to the scene.
 *
 * `shadowFocus` is the point shadows are drawn around — normally the player. The shadow
 * camera is deliberately tight (a 40 m box) so the limited shadow map buys visible
 * contact shadows where the player actually is.
 */
export function createAtmosphere(
  scene: THREE.Scene,
  opts: {
    preset?: AtmospherePreset;
    shadowFocus?: THREE.Vector3;
    enableShadows?: boolean;
    practicalPositions?: Array<{ x: number; y: number; z: number; color?: number }>;
  } = {}
): AtmosphereHandle {
  const preset0 = opts.preset ?? ATMOSPHERE_PRESETS.overcast;
  const enableShadows = opts.enableShadows ?? true;
  const focus = opts.shadowFocus ?? new THREE.Vector3(0, 0, 0);

  const group = new THREE.Group();
  group.name = 'atmosphere';
  scene.add(group);

  /* --- Ambient floor --- */
  // Kept very low: the hemisphere light does most of the work. A high ambient term is
  // what makes overcast scenes look flat and washed out.
  const ambient = new THREE.AmbientLight(preset0.skyColor, 0.18);
  group.add(ambient);

  /* --- Hemisphere: sky above, mud bounce below --- */
  const hemi = new THREE.HemisphereLight(preset0.skyColor, preset0.groundColor, preset0.hemiIntensity);
  hemi.position.set(0, 40, 0);
  group.add(hemi);

  /* --- Key sun (visual) --- */
  const key = new THREE.DirectionalLight(preset0.keyColor, preset0.keyIntensity);
  key.castShadow = false;
  group.add(key);

  /* --- Shadow-casting sun: separate so only it pays for the map --- */
  const shadowSun = new THREE.DirectionalLight(preset0.keyColor, 0.0);
  shadowSun.castShadow = enableShadows;
  shadowSun.shadow.mapSize.set(2048, 2048);
  const sc = shadowSun.shadow.camera;
  sc.left = -26;
  sc.right = 26;
  sc.top = 26;
  sc.bottom = -26;
  sc.near = 1;
  sc.far = 110;
  shadowSun.shadow.bias = -0.0006;
  shadowSun.shadow.normalBias = 0.035;
  shadowSun.shadow.radius = 2.2;
  group.add(shadowSun);
  group.add(shadowSun.target);

  /* --- Fill from the opposite side, cool and soft --- */
  const fill = new THREE.DirectionalLight(preset0.fillColor, preset0.fillIntensity);
  fill.position.set(-24, 14, -18);
  group.add(fill);

  /* --- Practicals: lanterns and fires --- */
  const practicals: THREE.PointLight[] = [];
  const practicalPositions = opts.practicalPositions ?? [
    // Cabin porch lantern
    { x: -28.4, y: 2.4, z: 28.9, color: 0xffb45e },
    // Compound gate lamp
    { x: 0, y: 3.2, z: 8.6, color: 0xffa845 },
    // Shed work light
    { x: -5.2, y: 2.2, z: -4.0, color: 0xffc27a },
    // Oil-drum fire near the convoy
    { x: -8.5, y: 1.1, z: 38.0, color: 0xff7a2a },
  ];
  for (const p of practicalPositions) {
    const light = new THREE.PointLight(p.color ?? 0xffb45e, preset0.practicalIntensity, 16, 2);
    light.position.set(p.x, p.y, p.z);
    light.castShadow = false; // point-light shadows are far too expensive for this
    group.add(light);
    practicals.push(light);
  }

  /* --- God rays: soft additive cones under the canopy --- */
  const godRayGroup = new THREE.Group();
  godRayGroup.name = 'god-rays';
  const rayMat = new THREE.MeshBasicMaterial({
    color: 0xfff6df,
    transparent: true,
    opacity: preset0.godRayOpacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.4;
    const r = 16 + (i % 3) * 9;
    const shaft = new THREE.Mesh(new THREE.ConeGeometry(3.4 + (i % 2), 26, 7, 1, true), rayMat);
    shaft.position.set(Math.cos(a) * r, 13, Math.sin(a) * r);
    shaft.rotation.z = Math.cos(a) * 0.16;
    shaft.rotation.x = Math.sin(a) * 0.16;
    shaft.renderOrder = 5;
    godRayGroup.add(shaft);
  }
  group.add(godRayGroup);

  /* --- Sky dome: vertical gradient sphere so the horizon is atmosphere, not a flat
   *     background colour. Regenerated when the preset changes. --- */
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 4;
  skyCanvas.height = 256;
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(480, 24, 12), skyMat);
  skyDome.renderOrder = -10;
  skyDome.name = 'sky-dome';
  group.add(skyDome);

  const paintSky = (skyColor: number, groundColor: number) => {
    const ctx = skyCanvas.getContext('2d')!;
    const top = new THREE.Color(skyColor).multiplyScalar(0.82);
    const mid = new THREE.Color(skyColor);
    const hor = new THREE.Color(skyColor).lerp(new THREE.Color(groundColor), 0.35);
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, `#${top.getHexString()}`);
    g.addColorStop(0.45, `#${mid.getHexString()}`);
    g.addColorStop(0.62, `#${hor.getHexString()}`);
    g.addColorStop(1, `#${hor.getHexString()}`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 256);
    skyTex.needsUpdate = true;
  };
  paintSky(preset0.skyColor, preset0.groundColor);

  /* --- Preset application --- */
  const applyPreset = (p: AtmospherePreset) => {
    ambient.color.set(p.skyColor);
    ambient.intensity = p.hemiIntensity * 0.12;

    hemi.color.set(p.skyColor);
    hemi.groundColor.set(p.groundColor);
    hemi.intensity = p.hemiIntensity;

    key.color.set(p.keyColor);
    key.intensity = p.keyIntensity;

    shadowSun.color.set(p.keyColor);
    // Give the shadow caster a slice of the key so shadows are visible but not black.
    shadowSun.intensity = p.keyIntensity * 0.55;

    fill.color.set(p.fillColor);
    fill.intensity = p.fillIntensity;

    rayMat.opacity = p.godRayOpacity;
    for (const l of practicals) l.intensity = p.practicalIntensity;

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(p.skyColor);
      scene.fog.density = p.fogDensity;
    }
    if (scene.background instanceof THREE.Color) {
      scene.background.set(p.skyColor);
    }
    paintSky(p.skyColor, p.groundColor);
  };
  applyPreset(preset0);

  /* --- Per-frame update: keep sun angle stable, follow player for shadows --- */
  const sunDir = new THREE.Vector3();
  let currentPreset = preset0;
  let lastShadowFocus = new THREE.Vector3(1e9, 0, 0);

  const update = (elapsed: number, cameraPos: THREE.Vector3) => {
    const p = currentPreset;
    const ce = Math.cos(p.keyElevation);
    sunDir.set(
      Math.cos(p.keyAzimuth) * ce,
      Math.sin(p.keyElevation),
      Math.sin(p.keyAzimuth) * ce
    ).normalize();

    // Key sits far out along the sun direction (position only defines direction).
    key.position.copy(sunDir).multiplyScalar(70);

    // Shadow sun follows the player so the tight shadow frustum stays useful.
    const sx = Math.round(cameraPos.x / 4) * 4;
    const sz = Math.round(cameraPos.z / 4) * 4;
    if (sx !== lastShadowFocus.x || sz !== lastShadowFocus.z) {
      lastShadowFocus.set(sx, 0, sz);
      shadowSun.position.set(sx + sunDir.x * 45, sunDir.y * 45 + 12, sz + sunDir.z * 45);
      shadowSun.target.position.set(sx, 0, sz);
      shadowSun.target.updateMatrixWorld();
    }

    // Very slow drift of the ray cards so the shafts feel alive
    godRayGroup.rotation.y = Math.sin(elapsed * 0.03) * 0.06;
    rayMat.opacity = p.godRayOpacity * (0.86 + Math.sin(elapsed * 0.31) * 0.14);

    // Practicals flicker slightly, as fire would
    for (let i = 0; i < practicals.length; i++) {
      const f = 0.9 + Math.sin(elapsed * (5.1 + i * 1.7) + i) * 0.07;
      practicals[i].intensity = p.practicalIntensity * f;
    }
  };

  const setPreset = (p: AtmospherePreset) => {
    currentPreset = p;
    applyPreset(p);
  };

  const dispose = () => {
    rayMat.dispose();
    skyMat.dispose();
    skyTex.dispose();
    skyDome.geometry.dispose();
    godRayGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if ((m as unknown as { isMesh?: boolean }).isMesh) m.geometry.dispose();
    });
    scene.remove(group);
  };

  return { group, hemi, key, shadowSun, fill, ambient, godRayGroup, practicals, setPreset, update, dispose };
}
