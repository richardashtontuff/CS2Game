import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AppMode, CameraPerspective, ModelAsset, LightingPreset, GameState } from '../types';
import { soundManager } from '../utils/audio';
import {
  cloneModelObject,
  disposeObject,
  loadChunkedRawObject,
  loadModelFromUrl,
} from '../utils/modelLoader';
import {
  CLIPS,
  gripBlendFor,
  resolveGameClip,
  shouldRestartAction,
  type GameAnimDecision,
} from '../game/animationState';
import {
  CRATE_BOUNDS,
  CRATE_SPECS,
  DRONE_ORIGINS,
  GEM_POSITIONS,
  PLAYER_SPAWN,
  findReachableLedge,
  findSupportHeight,
  resolveMovement,
  type LedgeMatch,
} from '../game/arena';
import { applyDroneHit, applyGemCollect, applyPlayerDamage, withField } from '../game/gameStateTransitions';
import {
  buildAkFpsViewmodel,
  buildAkTpsAttachment,
  createDefaultPivotQuaternion,
  createDroneMesh,
} from '../game/weaponRig';

interface ThreeCanvasProps {
  mode: AppMode;
  cameraPerspective: CameraPerspective;
  onTogglePerspective: () => void;
  currentModel: ModelAsset;
  onModelLoaded: (model: ModelAsset) => void;
  currentAnimationIndex: number;
  isPlayingAnimation: boolean;
  currentLighting: LightingPreset;
  overrideMaterial: boolean;
  materialColor: string;
  roughness: number;
  metalness: number;
  wireframe: boolean;
  onUpdateGameState: (updater: (prev: GameState) => GameState) => void;
  gameState: GameState;
  gameResetNonce: number;
  initialLoadingProgress: number | null;
  /** Shared with the navbar so "Upload" works from the guide page too. */
  fileInputRef?: React.RefObject<HTMLInputElement | null>;
}

interface MantleState {
  active: boolean;
  phase: 'unequip' | 'climb_wall' | 'ledge_mantle' | 'reequip';
  nextClimbPhase: 'climb_wall' | 'ledge_mantle';
  targetY: number;
  hangY: number;
  wallX: number;
  wallZ: number;
  targetX: number;
  targetZ: number;
  blendStartX: number;
  blendStartY: number;
  blendStartZ: number;
  faceAngle: number;
  mantleTime: number;
  mantleDuration: number;
  climbMantleDuration: number;
}

interface TargetDrone {
  group: THREE.Group;
  origin: THREE.Vector3;
  phase: number;
  speed: number;
  hp: number;
  alive: boolean;
  respawnTimer: number;
}

interface TracerBolt {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
}

const DEFAULT_PIVOT_QUAT = createDefaultPivotQuaternion();
const MANTLE_FADE = 0.14;
const PUT_AWAY_DURATION = 0.72;
const RELOAD_DURATION = 1.65;
const FIRE_COOLDOWN = 0.105;

// ---------------------------------------------------------------------------
// Per-frame scratch objects.
//
// The IK/aim path runs up to ~200 times per frame across two arms and the camera.
// Allocating a Vector3 there hands the GC megabytes of garbage per second, which the
// threejs-performance guidance calls out as periodic frame spikes. These are reused
// and never stored, so they must not be shared across canvases — the component keeps
// one instance each.
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);

const PLAYER_EYE_HEIGHT = 1.92;
const PLAYER_CROUCH_EYE_HEIGHT = 1.48;
const GRAVITY = 23;
const JUMP_VELOCITY = 10.2;

/** Frame-rate-independent blend factor. */
const rate = (lambda: number, delta: number) => 1 - Math.exp(-lambda * delta);

/**
 * Renders the arena game and the 3D studio.
 *
 * Scene-graph mutation lives in refs and a single animation loop; React state is only
 * written when a value the HUD displays actually changes.
 */
export const ThreeCanvas: React.FC<ThreeCanvasProps> = ({
  mode,
  cameraPerspective,
  onTogglePerspective,
  currentModel,
  onModelLoaded,
  currentAnimationIndex,
  isPlayingAnimation,
  currentLighting,
  overrideMaterial,
  materialColor,
  roughness,
  metalness,
  wireframe,
  onUpdateGameState,
  gameState,
  gameResetNonce,
  initialLoadingProgress,
  fileInputRef: externalFileInputRef,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const localFileInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = externalFileInputRef ?? localFileInputRef;
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Scene & light refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const ambientLightRef = useRef<THREE.AmbientLight | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const fillLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);

  // Active model & animation refs
  const characterGroupRef = useRef<THREE.Object3D | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionsMapRef = useRef<Record<string, THREE.AnimationAction>>({});
  const activeClipKeyRef = useRef<string>('');
  const studioActionRef = useRef<THREE.AnimationAction | null>(null);
  const timerRef = useRef<THREE.Timer | null>(null);

  // Weapon refs
  const akTemplateRef = useRef<THREE.Object3D | null>(null);
  const fpsWeaponRef = useRef<THREE.Group | null>(null);
  const fpsMuzzleFlashRef = useRef<THREE.Mesh | null>(null);
  const tpsWeaponPivotRef = useRef<THREE.Group | null>(null);
  const tpsBackHolsterRef = useRef<THREE.Group | null>(null);
  const tpsHandguardRef = useRef<THREE.Object3D | null>(null);
  const tpsMuzzleFlashRef = useRef<THREE.Mesh | null>(null);
  const rightArmBoneRef = useRef<THREE.Bone | null>(null);
  const rightForeArmBoneRef = useRef<THREE.Bone | null>(null);
  const rightHandBoneRef = useRef<THREE.Bone | null>(null);
  const leftArmBoneRef = useRef<THREE.Bone | null>(null);
  const leftForeArmBoneRef = useRef<THREE.Bone | null>(null);
  const leftHandBoneRef = useRef<THREE.Bone | null>(null);
  const rightFingerBonesRef = useRef<THREE.Bone[]>([]);
  const leftFingerBonesRef = useRef<THREE.Bone[]>([]);
  const fingerRestQuatsRef = useRef<THREE.Quaternion[]>([]);
  const spine1BoneRef = useRef<THREE.Bone | null>(null);
  const spine2BoneRef = useRef<THREE.Bone | null>(null);

  // Recoil / bob / blend state
  const muzzleTimerRef = useRef(0);
  const recoilRef = useRef(0);
  const charRecoilRef = useRef(0);
  const camRecoilPitchRef = useRef(0);
  const camRecoilYawRef = useRef(0);
  const walkBobPhaseRef = useRef(0);
  const tpsArmLengthRef = useRef(3.25);
  const tpsShoulderRef = useRef(1.18);
  const tpsActualShoulderRef = useRef(1.18);
  const tpsActualArmRef = useRef(3.25);
  const tpsPivotHeightRef = useRef(1.68);
  const aimWorldTargetRef = useRef(new THREE.Vector3(0, 1.6, -35));
  const ikBlendRef = useRef(0);
  const gripBlendRef = useRef(0);
  const isMovingRef = useRef(false);
  const isWeaponHolsteredRef = useRef(false);

  // Live props for the rAF loop (assigned every render; no effect re-subscription)
  const modeRef = useRef(mode);
  const perspectiveRef = useRef(cameraPerspective);
  const isPlayingRef = useRef(isPlayingAnimation);
  const gameStateRef = useRef(gameState);
  const onUpdateGameStateRef = useRef(onUpdateGameState);
  const onTogglePerspectiveRef = useRef(onTogglePerspective);
  modeRef.current = mode;
  perspectiveRef.current = cameraPerspective;
  isPlayingRef.current = isPlayingAnimation;
  gameStateRef.current = gameState;
  onUpdateGameStateRef.current = onUpdateGameState;
  onTogglePerspectiveRef.current = onTogglePerspective;

  // Player & aim state
  const playerPosRef = useRef(new THREE.Vector3(PLAYER_SPAWN.x, PLAYER_SPAWN.y, PLAYER_SPAWN.z));
  const playerVelYRef = useRef(0);
  const isJumpingRef = useRef(false);
  const isAimingRef = useRef(false);
  const mantleRef = useRef<MantleState>({
    active: false,
    phase: 'climb_wall',
    nextClimbPhase: 'climb_wall',
    targetY: 0,
    hangY: 0,
    wallX: 0,
    wallZ: 0,
    targetX: 0,
    targetZ: 0,
    blendStartX: 0,
    blendStartY: 0,
    blendStartZ: 0,
    faceAngle: 0,
    mantleTime: 0,
    mantleDuration: 1.28,
    climbMantleDuration: 1.28,
  });
  const yawRef = useRef(0);
  const pitchRef = useRef(-0.06);
  const hitCooldownRef = useRef(0);
  const fireCooldownRef = useRef(0);
  const isFiringHeldRef = useRef(false);
  const gunplayTimerRef = useRef(0);
  const reloadTimerRef = useRef(0);
  const pointerLockTimestampRef = useRef(0);
  const keysPressedRef = useRef<Record<string, boolean>>({});

  // Arena entities
  const arenaGroupRef = useRef<THREE.Group | null>(null);
  const solidCollidersRef = useRef<THREE.Object3D[]>([]);
  const gemsRef = useRef<THREE.Mesh[]>([]);
  const dronesRef = useRef<TargetDrone[]>([]);
  const boltsRef = useRef<TracerBolt[]>([]);
  const sparksRef = useRef<SparkParticle[]>([]);

  // 1. Build the scene once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return false;
      }
    })();

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    scene.background = new THREE.Color(currentLighting.background);
    scene.fog = new THREE.FogExp2(currentLighting.background, 0.011);

    const camera = new THREE.PerspectiveCamera(
      68,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.1,
      500
    );
    camera.rotation.order = 'YXZ';
    camera.position.set(0, 3.2, 7.5);
    cameraRef.current = camera;
    scene.add(camera);

    // First-person viewmodel parented to the camera.
    const { group: fpsWeapon, muzzleFlash } = buildAkFpsViewmodel(akTemplateRef.current);
    fpsWeapon.position.set(0.24, -0.24, -0.46);
    fpsWeapon.visible = false;
    camera.add(fpsWeapon);
    fpsWeaponRef.current = fpsWeapon;
    fpsMuzzleFlashRef.current = muzzleFlash;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    // r182 removed PCFSoftShadowMap; PCFShadowMap is the soft-filtered default now.
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    try {
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envRT.texture;
      pmremGenerator.dispose();
    } catch {
      // Environment map is optional; lighting rig below still works.
    }

    const ambientLight = new THREE.AmbientLight(currentLighting.keyColor, currentLighting.ambientIntensity);
    scene.add(ambientLight);
    ambientLightRef.current = ambientLight;

    const keyLight = new THREE.DirectionalLight(currentLighting.keyColor, 2.2);
    keyLight.position.set(14, 24, 16);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -35;
    keyLight.shadow.camera.right = 35;
    keyLight.shadow.camera.top = 35;
    keyLight.shadow.camera.bottom = -35;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);
    keyLightRef.current = keyLight;

    const fillLight = new THREE.DirectionalLight(currentLighting.fillColor, 1.0);
    fillLight.position.set(-14, 10, -14);
    scene.add(fillLight);
    fillLightRef.current = fillLight;

    const hemiLight = new THREE.HemisphereLight(currentLighting.keyColor, currentLighting.groundColor, 0.85);
    scene.add(hemiLight);
    hemiLightRef.current = hemiLight;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.target.set(0, 1.2, 0);
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 2;
    controls.maxDistance = 45;
    controlsRef.current = controls;

    const gridHelper = new THREE.GridHelper(120, 60, 0x4f46e5, 0x1e293b);
    gridHelper.position.y = 0.005;
    scene.add(gridHelper);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(180, 180),
      new THREE.MeshStandardMaterial({ color: 0x0b1120, roughness: 0.85, metalness: 0.15 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const arenaGroup = new THREE.Group();
    scene.add(arenaGroup);
    arenaGroupRef.current = arenaGroup;

    // Scene-wide raycasters, allocated once.
    const shootRaycaster = new THREE.Raycaster();
    const camRaycaster = new THREE.Raycaster();
    const screenCenter = new THREE.Vector2(0, 0);

    // Shared particle geometry/material: one box for every spark and tracer body.
    const sparkGeometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const tracerGeometry = new THREE.SphereGeometry(0.08, 8, 8);

    const spawnSparks = (pos: THREE.Vector3, colorHex: number) => {
      const material = new THREE.MeshBasicMaterial({ color: colorHex });
      for (let i = 0; i < 8; i++) {
        const mesh = new THREE.Mesh(sparkGeometry, material);
        mesh.position.copy(pos);
        scene.add(mesh);
        sparksRef.current.push({
          mesh,
          velocity: new THREE.Vector3(
            (Math.random() - 0.5) * 10,
            Math.random() * 6 + 1,
            (Math.random() - 0.5) * 10
          ),
          life: 0.38,
        });
      }
    };

    const setState = (updater: Parameters<typeof onUpdateGameStateRef.current>[0]) =>
      onUpdateGameStateRef.current(updater);

    const startReload = () => {
      if (modeRef.current !== 'game') return;
      const gs = gameStateRef.current;
      if (
        gs.isGameOver ||
        gs.isVictory ||
        reloadTimerRef.current > 0 ||
        gs.ammo >= gs.maxAmmo ||
        mantleRef.current.active
      ) {
        return;
      }
      reloadTimerRef.current = RELOAD_DURATION;
      setState((prev) => ({ ...prev, isReloading: true }));
    };

    const fireWeapon = () => {
      if (modeRef.current !== 'game') return;
      const gs = gameStateRef.current;
      if (
        gs.isGameOver ||
        gs.isVictory ||
        fireCooldownRef.current > 0 ||
        reloadTimerRef.current > 0 ||
        isWeaponHolsteredRef.current ||
        (mantleRef.current.active && mantleRef.current.phase !== 'reequip')
      ) {
        return;
      }
      if (mantleRef.current.active && mantleRef.current.phase === 'reequip') {
        mantleRef.current.active = false;
      }
      if (gs.ammo <= 0) {
        startReload();
        return;
      }

      const isCrouchedShot = Boolean(
        keysPressedRef.current['ControlLeft'] || keysPressedRef.current['ControlRight']
      );
      fireCooldownRef.current = FIRE_COOLDOWN;
      gunplayTimerRef.current = 0.18;
      recoilRef.current = Math.min(0.095, recoilRef.current + 0.048);
      charRecoilRef.current = Math.min(0.24, charRecoilRef.current + (isCrouchedShot ? 0.08 : 0.12));
      camRecoilPitchRef.current = Math.min(
        0.14,
        camRecoilPitchRef.current + (isCrouchedShot ? 0.011 : 0.019)
      );
      camRecoilYawRef.current = THREE.MathUtils.clamp(
        camRecoilYawRef.current + (Math.random() - 0.5) * 0.016,
        -0.05,
        0.05
      );
      muzzleTimerRef.current = 0.05;
      if (fpsMuzzleFlashRef.current) fpsMuzzleFlashRef.current.visible = true;
      if (tpsMuzzleFlashRef.current) tpsMuzzleFlashRef.current.visible = true;
      soundManager.playShoot();

      const nextAmmo = Math.max(0, gs.ammo - 1);
      setState((prev) => ({ ...prev, ammo: Math.max(0, prev.ammo - 1) }));
      if (nextAmmo === 0) {
        reloadTimerRef.current = RELOAD_DURATION;
        setState((prev) => ({ ...prev, isReloading: true }));
      }

      // Hitscan from the camera through the crosshair; both perspectives agree.
      shootRaycaster.setFromCamera(screenCenter, camera);
      const rayDir = shootRaycaster.ray.direction.clone().normalize();

      const boltStart = new THREE.Vector3();
      if (perspectiveRef.current === 'fps' && fpsMuzzleFlashRef.current) {
        fpsMuzzleFlashRef.current.getWorldPosition(boltStart);
      } else if (tpsMuzzleFlashRef.current) {
        tpsMuzzleFlashRef.current.getWorldPosition(boltStart);
      } else {
        boltStart
          .copy(playerPosRef.current)
          .add(new THREE.Vector3(0, 1.4, 0))
          .addScaledVector(rayDir, 0.8);
      }

      const boltMesh = new THREE.Mesh(tracerGeometry, new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
      boltMesh.position.copy(boltStart);
      scene.add(boltMesh);
      boltsRef.current.push({
        mesh: boltMesh,
        velocity: rayDir.clone().multiplyScalar(90),
        life: 0.45,
      });

      const aliveGroups = dronesRef.current.filter((d) => d.alive).map((d) => d.group);
      const hits = shootRaycaster.intersectObjects(aliveGroups, true);
      if (hits.length > 0) {
        const hitPoint = hits[0].point;
        let hitObj: THREE.Object3D | null = hits[0].object;
        while (hitObj && !aliveGroups.includes(hitObj as THREE.Group)) {
          hitObj = hitObj.parent;
        }
        const drone = dronesRef.current.find((d) => d.group === hitObj);
        if (drone && drone.alive) {
          drone.hp -= 1;
          const killed = drone.hp <= 0;
          soundManager.playTargetHit();
          spawnSparks(hitPoint, killed ? 0xf43f5e : 0x38bdf8);

          if (killed) {
            drone.alive = false;
            drone.group.visible = false;
            drone.respawnTimer = 6.0;
          }
          setState((prev) => applyDroneHit(prev, 50, killed));
        }
      }
    };

    const canvas = renderer.domElement;

    const requestCursorLock = () => {
      if (document.pointerLockElement === canvas) return;
      try {
        const result = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Drag-look remains available as a fallback.
      }
    };

    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      pointerLockTimestampRef.current = performance.now();
      if (!locked) isFiringHeldRef.current = false;
      setState((prev) => withField(prev, 'isPointerLocked', locked));
    };

    const isGameMode = () => modeRef.current === 'game';

    const handleMouseDown = (e: MouseEvent) => {
      if (!isGameMode()) return;

      const wasLocked = document.pointerLockElement === canvas;
      if (!wasLocked) requestCursorLock();

      if (e.button === 2) {
        isAimingRef.current = true;
        setState((prev) => withField(prev, 'isAiming', true));
        return;
      }

      if (e.button === 0 && (wasLocked || perspectiveRef.current === 'fps')) {
        isFiringHeldRef.current = true;
        fireWeapon();
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0) isFiringHeldRef.current = false;
      if (e.button === 2 && isAimingRef.current) {
        isAimingRef.current = false;
        setState((prev) => withField(prev, 'isAiming', false));
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (isGameMode()) e.preventDefault();
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isGameMode()) return;
      const isLocked = document.pointerLockElement === canvas;
      const isDragging = (e.buttons & 1) !== 0 || (e.buttons & 2) !== 0;
      if (!isLocked && !isDragging) return;

      // Guard against pointer-lock transition spikes.
      if (isLocked && performance.now() - pointerLockTimestampRef.current < 65) return;
      if (Math.abs(e.movementX) > 180 || Math.abs(e.movementY) > 180) return;

      const dx = THREE.MathUtils.clamp(e.movementX, -70, 70);
      const dy = THREE.MathUtils.clamp(e.movementY, -70, 70);
      const sensitivity = isAimingRef.current ? 0.0016 : 0.0024;
      yawRef.current -= dx * sensitivity;
      const maxPitch = perspectiveRef.current === 'fps' ? 1.25 : 0.95;
      const minPitch = perspectiveRef.current === 'fps' ? -1.25 : -0.82;
      pitchRef.current = THREE.MathUtils.clamp(pitchRef.current - dy * sensitivity, minPitch, maxPitch);
    };

    const startMantle = (ledge: LedgeMatch) => {
      const hangY = Math.max(0, ledge.crate.height - 2.38);
      const startInHangPose = playerPosRef.current.y >= hangY - 0.15;
      const nextClimbPhase: 'climb_wall' | 'ledge_mantle' = startInHangPose ? 'ledge_mantle' : 'climb_wall';
      const hasPutAway = Boolean(actionsMapRef.current[CLIPS.riflePutAway]);

      const mantleClip = actionsMapRef.current[CLIPS.climbMantle]?.getClip();
      const climbMantleDuration = mantleClip ? mantleClip.duration / 1.75 : 1.28;

      if (reloadTimerRef.current > 0) {
        reloadTimerRef.current = 0;
        setState((prev) => withField(prev, 'isReloading', false));
      }
      isWeaponHolsteredRef.current = !hasPutAway;

      mantleRef.current = {
        active: true,
        phase: hasPutAway ? 'unequip' : nextClimbPhase,
        nextClimbPhase,
        targetY: ledge.crate.height,
        hangY,
        wallX: ledge.wallX,
        wallZ: ledge.wallZ,
        targetX: ledge.topX,
        targetZ: ledge.topZ,
        blendStartX: playerPosRef.current.x,
        blendStartY: playerPosRef.current.y,
        blendStartZ: playerPosRef.current.z,
        faceAngle: Math.atan2(-ledge.wallNormalX, -ledge.wallNormalZ),
        mantleTime: 0,
        mantleDuration: hasPutAway ? PUT_AWAY_DURATION : climbMantleDuration,
        climbMantleDuration,
      };
      isJumpingRef.current = false;
      playerVelYRef.current = 0;
    };

    /** Space / C / W: jump, or mantle when a climbable ledge is in reach. */
    const tryJumpOrMantle = () => {
      const ledge = findReachableLedge(
        playerPosRef.current.x,
        playerPosRef.current.y,
        playerPosRef.current.z,
        CRATE_BOUNDS
      );
      if (
        ledge &&
        !mantleRef.current.active &&
        (isJumpingRef.current || ledge.crate.height > playerPosRef.current.y + 1.1)
      ) {
        startMantle(ledge);
        return;
      }
      if (!isJumpingRef.current && !mantleRef.current.active) {
        isJumpingRef.current = true;
        playerVelYRef.current = JUMP_VELOCITY;
        soundManager.playJump();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore keystrokes aimed at form controls (the studio has range/colour inputs).
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;

      keysPressedRef.current[e.code] = true;
      if (!isGameMode()) return;

      if (e.code === 'KeyV') {
        onTogglePerspectiveRef.current();
      } else if (e.code === 'KeyF') {
        isFiringHeldRef.current = true;
        fireWeapon();
      } else if (e.code === 'KeyR') {
        startReload();
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        if (!isAimingRef.current) {
          isAimingRef.current = true;
          setState((prev) => withField(prev, 'isAiming', true));
        }
      } else if (e.code === 'KeyC') {
        const ledge = findReachableLedge(
          playerPosRef.current.x,
          playerPosRef.current.y,
          playerPosRef.current.z,
          CRATE_BOUNDS
        );
        if (ledge && !mantleRef.current.active) startMantle(ledge);
      } else if (e.code === 'Space') {
        e.preventDefault();
        tryJumpOrMantle();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      keysPressedRef.current[e.code] = false;
      if (e.code === 'KeyF') isFiringHeldRef.current = false;
      if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && isAimingRef.current) {
        isAimingRef.current = false;
        setState((prev) => withField(prev, 'isAiming', false));
      }
    };

    const handleWindowBlur = () => {
      isFiringHeldRef.current = false;
      keysPressedRef.current = {};
      if (isAimingRef.current) {
        isAimingRef.current = false;
        setState((prev) => withField(prev, 'isAiming', false));
      }
    };

    document.addEventListener('pointerlockchange', handlePointerLockChange);
    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    canvas.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    const handleResize = () => {
      const width = container.clientWidth;
      const height = Math.max(container.clientHeight, 1);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    /**
     * Plays `decision`, crossfading from the previous clip only when the target
     * actually changed. A one-shot that already finished is rewound so a clip shorter
     * than its re-trigger interval (Gunplay: 0.20 s, auto-fire: 0.105 s) restarts.
     */
    const switchClip = (decision: GameAnimDecision) => {
      const actions = actionsMapRef.current;
      const nextAction = actions[decision.key];
      if (!nextAction) return;

      const isNewClip = activeClipKeyRef.current !== decision.key;
      if (isNewClip) {
        nextAction.reset();
        nextAction.paused = false;
        nextAction.setLoop(
          decision.loopOnce ? THREE.LoopOnce : THREE.LoopRepeat,
          decision.loopOnce ? 1 : Infinity
        );
        nextAction.clampWhenFinished = decision.loopOnce;
        nextAction.setEffectiveWeight(1);
        nextAction.setEffectiveTimeScale(decision.timeScale);
        nextAction.play();
        const prevAction = actions[activeClipKeyRef.current];
        if (prevAction && prevAction !== nextAction) {
          prevAction.crossFadeTo(nextAction, decision.fade, false);
        }
        activeClipKeyRef.current = decision.key;
      } else {
        nextAction.paused = false;
        nextAction.setEffectiveTimeScale(decision.timeScale);
        // Restart a finished one-shot so repeated triggers are visually distinct.
        if (shouldRestartAction(nextAction, decision.loopOnce)) {
          nextAction.reset();
          nextAction.setLoop(
            decision.loopOnce ? THREE.LoopOnce : THREE.LoopRepeat,
            decision.loopOnce ? 1 : Infinity
          );
          nextAction.clampWhenFinished = decision.loopOnce;
          nextAction.play();
        }
      }

      if (gameStateRef.current.activeAnimation !== decision.key) {
        setState((prev) => withField(prev, 'activeAnimation', decision.key));
      }
    };

    const updateGameTick = (delta: number) => {
      const char = characterGroupRef.current;
      const gs = gameStateRef.current;
      const pos = playerPosRef.current;
      if (!char || gs.isGameOver || gs.isVictory) return;

      fireCooldownRef.current = Math.max(0, fireCooldownRef.current - delta);
      gunplayTimerRef.current = Math.max(0, gunplayTimerRef.current - delta);
      hitCooldownRef.current = Math.max(0, hitCooldownRef.current - delta);

      if (reloadTimerRef.current > 0) {
        reloadTimerRef.current = Math.max(0, reloadTimerRef.current - delta);
        if (reloadTimerRef.current <= 0) {
          setState((prev) => ({ ...prev, ammo: prev.maxAmmo, isReloading: false }));
        }
      }

      if (
        isFiringHeldRef.current &&
        fireCooldownRef.current <= 0 &&
        reloadTimerRef.current <= 0 &&
        !isWeaponHolsteredRef.current &&
        (!mantleRef.current.active || mantleRef.current.phase === 'reequip') &&
        gs.ammo > 0
      ) {
        fireWeapon();
      }

      if (muzzleTimerRef.current > 0) {
        muzzleTimerRef.current -= delta;
        if (muzzleTimerRef.current <= 0) {
          if (fpsMuzzleFlashRef.current) fpsMuzzleFlashRef.current.visible = false;
          if (tpsMuzzleFlashRef.current) tpsMuzzleFlashRef.current.visible = false;
        }
      }

      recoilRef.current = THREE.MathUtils.damp(recoilRef.current, 0, 16, delta);
      charRecoilRef.current = THREE.MathUtils.damp(charRecoilRef.current, 0, 13, delta);
      camRecoilPitchRef.current = THREE.MathUtils.damp(camRecoilPitchRef.current, 0, 10, delta);
      camRecoilYawRef.current = THREE.MathUtils.damp(camRecoilYawRef.current, 0, 10, delta);

      const keys = keysPressedRef.current;
      const isCrouching = Boolean(keys['ControlLeft'] || keys['ControlRight']);
      const isCrouchedOrAiming = isAimingRef.current || isCrouching;
      if (keys['ArrowLeft']) yawRef.current += 2.4 * delta;
      if (keys['ArrowRight']) yawRef.current -= 2.4 * delta;

      let forwardInput = 0;
      let strafeInput = 0;
      if (keys['KeyW'] || keys['ArrowUp']) forwardInput += 1;
      if (keys['KeyS'] || keys['ArrowDown']) forwardInput -= 1;
      if (keys['KeyD']) strafeInput += 1;
      if (keys['KeyA']) strafeInput -= 1;

      const yaw = yawRef.current;
      const pitch = pitchRef.current;

      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);

      const nearLedge = findReachableLedge(pos.x, pos.y, pos.z, CRATE_BOUNDS);
      if (Boolean(nearLedge) !== gs.nearLedge) {
        setState((prev) => withField(prev, 'nearLedge', Boolean(nearLedge)));
      }

      // Running into a climbable ledge auto-mantles.
      if (!mantleRef.current.active && nearLedge && forwardInput > 0) {
        const pushingIntoWall = forwardX * -nearLedge.wallNormalX + forwardZ * -nearLedge.wallNormalZ > 0.35;
        if (pushingIntoWall && (isJumpingRef.current || nearLedge.crate.height > pos.y + 0.5)) {
          startMantle(nearLedge);
        }
      }

      let isMoving = false;
      let camAnchorX = pos.x;
      let camAnchorY = pos.y;
      let camAnchorZ = pos.z;

      if (mantleRef.current.active) {
        const m = mantleRef.current;
        if (m.phase === 'unequip') {
          m.mantleTime += delta;
          pos.x = THREE.MathUtils.lerp(pos.x, m.wallX, rate(10, delta));
          pos.z = THREE.MathUtils.lerp(pos.z, m.wallZ, rate(10, delta));
          char.position.copy(pos);
          char.rotation.y = shortestAngleLerp(char.rotation.y, m.faceAngle, rate(18, delta));
          camAnchorX = pos.x;
          camAnchorY = pos.y;
          camAnchorZ = pos.z;

          // ~48% through Rifle Put Away the AK is on the back holster.
          if (m.mantleTime >= 0.42) isWeaponHolsteredRef.current = true;
          if (m.mantleTime >= m.mantleDuration) {
            isWeaponHolsteredRef.current = true;
            m.phase = m.nextClimbPhase;
            m.mantleTime = 0;
            m.mantleDuration = m.climbMantleDuration;
            m.blendStartX = pos.x;
            m.blendStartY = pos.y;
            m.blendStartZ = pos.z;
          }
        } else if (m.phase === 'climb_wall') {
          isWeaponHolsteredRef.current = true;
          pos.x = THREE.MathUtils.lerp(pos.x, m.wallX, rate(16, delta));
          pos.z = THREE.MathUtils.lerp(pos.z, m.wallZ, rate(16, delta));
          pos.y = Math.min(m.hangY, pos.y + 3.6 * delta);
          char.position.copy(pos);
          char.rotation.y = shortestAngleLerp(char.rotation.y, m.faceAngle, rate(18, delta));
          camAnchorX = pos.x;
          camAnchorY = pos.y;
          camAnchorZ = pos.z;

          if (pos.y >= m.hangY - 0.03) {
            m.phase = 'ledge_mantle';
            m.mantleTime = 0;
            m.mantleDuration = m.climbMantleDuration;
            m.blendStartX = pos.x;
            m.blendStartY = pos.y;
            m.blendStartZ = pos.z;
          }
        } else if (m.phase === 'ledge_mantle') {
          isWeaponHolsteredRef.current = true;
          m.mantleTime += delta;
          const blendU = THREE.MathUtils.clamp(m.mantleTime / MANTLE_FADE, 0, 1);
          const rawT = THREE.MathUtils.clamp(m.mantleTime / m.mantleDuration, 0, 1);
          const smoothT = rawT * rawT * (3 - 2 * rawT);

          char.position.set(
            THREE.MathUtils.lerp(m.blendStartX, m.targetX, blendU),
            THREE.MathUtils.lerp(m.blendStartY, m.targetY, blendU),
            THREE.MathUtils.lerp(m.blendStartZ, m.targetZ, blendU)
          );
          char.rotation.y = shortestAngleLerp(char.rotation.y, m.faceAngle, rate(18, delta));

          camAnchorX = THREE.MathUtils.lerp(m.blendStartX, m.targetX, smoothT);
          camAnchorY = THREE.MathUtils.lerp(m.blendStartY, m.targetY, smoothT);
          camAnchorZ = THREE.MathUtils.lerp(m.blendStartZ, m.targetZ, smoothT);

          if (rawT >= 1) {
            pos.set(m.targetX, m.targetY, m.targetZ);
            char.position.copy(pos);
            if (actionsMapRef.current[CLIPS.riflePullOut]) {
              m.phase = 'reequip';
              m.mantleTime = 0;
              m.mantleDuration = 0.85;
            } else {
              isWeaponHolsteredRef.current = false;
              m.active = false;
            }
          }
        } else {
          m.mantleTime += delta;
          char.position.copy(pos);
          char.rotation.y = shortestAngleLerp(char.rotation.y, yaw + Math.PI, rate(12, delta));
          camAnchorX = pos.x;
          camAnchorY = pos.y;
          camAnchorZ = pos.z;

          if (m.mantleTime >= 0.25) isWeaponHolsteredRef.current = false;
          const wantsEarlyCancel =
            (forwardInput !== 0 || strafeInput !== 0 || isAimingRef.current) && m.mantleTime >= 0.36;
          if (wantsEarlyCancel || m.mantleTime >= m.mantleDuration) {
            isWeaponHolsteredRef.current = false;
            m.active = false;
          }
        }
      } else {
        isMoving = forwardInput !== 0 || strafeInput !== 0;
        if (isMoving) {
          const moveX = forwardX * forwardInput + rightX * strafeInput;
          const moveZ = forwardZ * forwardInput + rightZ * strafeInput;
          const len = Math.hypot(moveX, moveZ) || 1;
          const moveSpeed = (isCrouchedOrAiming ? 5.2 : 8.2) * delta;
          const result = resolveMovement(
            pos.x,
            pos.y,
            pos.z,
            (moveX / len) * moveSpeed,
            (moveZ / len) * moveSpeed,
            CRATE_BOUNDS
          );
          pos.x = result.x;
          pos.z = result.z;
        }

        const supportY = findSupportHeight(pos.x, pos.y, pos.z, CRATE_BOUNDS);
        if (isJumpingRef.current || pos.y > supportY) {
          pos.y += playerVelYRef.current * delta;
          playerVelYRef.current -= GRAVITY * delta;
          if (pos.y <= supportY) {
            pos.y = supportY;
            isJumpingRef.current = false;
            playerVelYRef.current = 0;
          }
        }

        char.position.copy(pos);
        // Compensate Mixamo's bladed rifle stance so the character faces the crosshair.
        let stanceYawOffset = 0;
        if (gunplayTimerRef.current > 0 || isAimingRef.current || isCrouching) {
          stanceYawOffset = isMoving ? -0.22 : -0.34;
        } else if (isMoving) {
          stanceYawOffset = -0.14;
        }
        char.rotation.y = shortestAngleLerp(
          char.rotation.y,
          yaw + Math.PI + stanceYawOffset,
          rate(18, delta)
        );
        camAnchorX = pos.x;
        camAnchorY = pos.y;
        camAnchorZ = pos.z;
      }
      isMovingRef.current = isMoving;

      // Animation state machine (pure decision, single switch effect).
      const decision = resolveGameClip({
        available: Object.keys(actionsMapRef.current),
        isMantling: mantleRef.current.active,
        mantlePhase: mantleRef.current.phase,
        isJumping: isJumpingRef.current,
        isReloading: reloadTimerRef.current > 0,
        isMoving,
        forwardInput,
        strafeInput,
        isCrouching,
        isAiming: isAimingRef.current,
        gunplayTimer: gunplayTimerRef.current,
        activeKey: activeClipKeyRef.current,
      });
      if (decision) switchClip(decision);

      const isFps = perspectiveRef.current === 'fps';
      char.visible = !isFps;

      // First-person viewmodel bob, ADS and reload sway.
      if (fpsWeaponRef.current) {
        fpsWeaponRef.current.visible = isFps && !isWeaponHolsteredRef.current;
        if (isFps) {
          if (isMoving && !isJumpingRef.current) walkBobPhaseRef.current += delta * 11;
          const isReloadingNow = reloadTimerRef.current > 0;
          const bobX = isMoving ? Math.cos(walkBobPhaseRef.current * 0.5) * 0.012 : 0;
          const bobY = isMoving ? Math.sin(walkBobPhaseRef.current) * 0.014 : 0;
          const targetX = (isAimingRef.current && !isReloadingNow ? 0.0 : 0.23) + bobX;
          const targetY = (isReloadingNow ? -0.36 : isAimingRef.current ? -0.165 : -0.255) + bobY;
          const targetZ = (isAimingRef.current && !isReloadingNow ? -0.34 : -0.44) + recoilRef.current;
          const targetRotX = isReloadingNow ? -0.55 : recoilRef.current * 1.65;
          const weapon = fpsWeaponRef.current;
          weapon.position.x = THREE.MathUtils.damp(weapon.position.x, targetX, 16, delta);
          weapon.position.y = THREE.MathUtils.damp(weapon.position.y, targetY, 16, delta);
          weapon.position.z = THREE.MathUtils.damp(weapon.position.z, targetZ, 24, delta);
          weapon.rotation.x = THREE.MathUtils.damp(weapon.rotation.x, targetRotX, 20, delta);
        }
      }

      const targetFov = isFps ? (isAimingRef.current ? 48 : 72) : isAimingRef.current ? 44 : 60;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 15, delta);
        camera.updateProjectionMatrix();
      }

      const effectiveYaw = yaw + camRecoilYawRef.current;
      const effectivePitch = THREE.MathUtils.clamp(
        pitch + camRecoilPitchRef.current,
        isFps ? -1.25 : -0.82,
        isFps ? 1.25 : 0.95
      );
      const eyeOffsetY = isCrouching ? PLAYER_CROUCH_EYE_HEIGHT : PLAYER_EYE_HEIGHT;
      if (isFps) {
        camera.position.set(camAnchorX, camAnchorY + eyeOffsetY, camAnchorZ);
        camera.rotation.set(effectivePitch, effectiveYaw, 0, 'YXZ');
      } else {
        const targetArm = isAimingRef.current ? 1.95 : 3.25;
        const targetShoulder = isAimingRef.current ? 0.86 : 1.18;
        const targetPivotY = isCrouching ? 1.22 : 1.68;
        tpsArmLengthRef.current = THREE.MathUtils.damp(tpsArmLengthRef.current, targetArm, 16, delta);
        tpsShoulderRef.current = THREE.MathUtils.damp(tpsShoulderRef.current, targetShoulder, 16, delta);
        tpsPivotHeightRef.current = THREE.MathUtils.damp(tpsPivotHeightRef.current, targetPivotY, 14, delta);

        const cosPitch = Math.cos(effectivePitch);
        const lookDirX = -Math.sin(effectiveYaw) * cosPitch;
        const lookDirY = Math.sin(effectivePitch);
        const lookDirZ = -Math.cos(effectiveYaw) * cosPitch;

        const pivotX = camAnchorX;
        const pivotY = camAnchorY + tpsPivotHeightRef.current;
        const pivotZ = camAnchorZ;

        // Shoulder offset, pulled in when a wall is on the right.
        let desiredShoulder = tpsShoulderRef.current;
        camRaycaster.set(new THREE.Vector3(pivotX, pivotY, pivotZ), new THREE.Vector3(rightX, 0, rightZ));
        camRaycaster.far = desiredShoulder + 0.25;
        const shoulderHits = camRaycaster.intersectObjects(solidCollidersRef.current, false);
        if (shoulderHits.length > 0) desiredShoulder = Math.max(0.25, shoulderHits[0].distance - 0.25);
        const shoulderSpeed = desiredShoulder < tpsActualShoulderRef.current ? 24 : 10;
        tpsActualShoulderRef.current = THREE.MathUtils.damp(
          tpsActualShoulderRef.current,
          desiredShoulder,
          shoulderSpeed,
          delta
        );

        const offsetPivot = new THREE.Vector3(
          pivotX + rightX * tpsActualShoulderRef.current,
          pivotY,
          pivotZ + rightZ * tpsActualShoulderRef.current
        );

        // Camera boom, shortened when a wall is behind the camera.
        let desiredArm = tpsArmLengthRef.current;
        camRaycaster.set(offsetPivot, new THREE.Vector3(-lookDirX, -lookDirY, -lookDirZ));
        camRaycaster.far = desiredArm + 0.25;
        const camHits = camRaycaster.intersectObjects(solidCollidersRef.current, false);
        if (camHits.length > 0) desiredArm = Math.max(0.65, camHits[0].distance - 0.25);
        const armSpeed = desiredArm < tpsActualArmRef.current ? 24 : 10;
        tpsActualArmRef.current = THREE.MathUtils.damp(tpsActualArmRef.current, desiredArm, armSpeed, delta);

        const camDesired = offsetPivot
          .clone()
          .addScaledVector(new THREE.Vector3(lookDirX, lookDirY, lookDirZ), -tpsActualArmRef.current);
        camDesired.y = Math.max(0.35, camDesired.y);
        const lookTarget = offsetPivot
          .clone()
          .addScaledVector(new THREE.Vector3(lookDirX, lookDirY, lookDirZ), 35);

        camera.position.copy(camDesired);
        camera.lookAt(lookTarget);
        camera.updateMatrixWorld();

        // Track the world point under the crosshair so the IK targets never jerk.
        shootRaycaster.setFromCamera(screenCenter, camera);
        const aimTargets: THREE.Object3D[] = [
          ...dronesRef.current.filter((d) => d.alive).map((d) => d.group),
          ...solidCollidersRef.current,
        ];
        const aimHits = shootRaycaster.intersectObjects(aimTargets, true);
        const rawAimPoint = aimHits.length > 0 && aimHits[0].distance >= 4.5 ? aimHits[0].point : lookTarget;
        aimWorldTargetRef.current.lerp(rawAimPoint, rate(24, delta));
      }

      // Gem pickups.
      for (const gem of gemsRef.current) {
        if (!gem.visible) continue;
        gem.rotation.y += delta * 2.2;
        const dx = gem.position.x - pos.x;
        const dz = gem.position.z - pos.z;
        const dy = gem.position.y - (pos.y + 1.1);
        if (dx * dx + dy * dy + dz * dz < 1.9 * 1.9) {
          gem.visible = false;
          soundManager.playCollect();
          setState((prev) => applyGemCollect(prev, 100));
        }
      }

      // Patrol drones.
      const elapsed = timerRef.current?.getElapsed() ?? 0;
      for (const drone of dronesRef.current) {
        if (!drone.alive) {
          drone.respawnTimer -= delta;
          if (
            drone.respawnTimer <= 0 &&
            gameStateRef.current.targetsDestroyed < gameStateRef.current.totalTargets
          ) {
            drone.alive = true;
            drone.hp = 2;
            drone.group.visible = true;
          }
          continue;
        }
        drone.group.position.x = drone.origin.x + Math.sin(elapsed * drone.speed + drone.phase) * 3.5;
        drone.group.position.y = drone.origin.y + Math.sin(elapsed * 2.4 + drone.phase) * 0.35;
        drone.group.lookAt(pos.x, pos.y + 1.4, pos.z);

        const dx = drone.group.position.x - pos.x;
        const dz = drone.group.position.z - pos.z;
        const dy = drone.group.position.y - (pos.y + 1.1);
        if (hitCooldownRef.current <= 0 && dx * dx + dy * dy + dz * dz < 1.5 * 1.5) {
          hitCooldownRef.current = 0.9;
          soundManager.playHit();
          setState((prev) => applyPlayerDamage(prev, 20));
        }
      }

      // Tracer bolts.
      for (let i = boltsRef.current.length - 1; i >= 0; i--) {
        const b = boltsRef.current[i];
        b.mesh.position.addScaledVector(b.velocity, delta);
        b.life -= delta;
        if (b.life <= 0) {
          scene.remove(b.mesh);
          (b.mesh.material as THREE.Material).dispose();
          boltsRef.current.splice(i, 1);
        }
      }

      // Sparks: shared geometry, per-burst material.
      for (let i = sparksRef.current.length - 1; i >= 0; i--) {
        const s = sparksRef.current[i];
        s.mesh.position.addScaledVector(s.velocity, delta);
        s.velocity.y -= 18 * delta;
        s.life -= delta;
        s.mesh.scale.setScalar(Math.max(0.01, s.life / 0.38));
        if (s.life <= 0) {
          scene.remove(s.mesh);
          (s.mesh.material as THREE.Material).dispose();
          sparksRef.current.splice(i, 1);
        }
      }
    };

    /**
     * Two-bone analytic arm IK plus hand orientation.
     *
     * Runs after `mixer.update()` so it never fights the clip; the weight comes from
     * `gripBlendFor` which also decides whether the finger curl is allowed to run.
     */
    const applyWeaponAndGripRig = (delta: number, isGame: boolean) => {
      const char = characterGroupRef.current;
      const pivot = tpsWeaponPivotRef.current;
      const holster = tpsBackHolsterRef.current;
      const guard = tpsHandguardRef.current;
      const ra = rightArmBoneRef.current;
      const rfa = rightForeArmBoneRef.current;
      const rh = rightHandBoneRef.current;
      const la = leftArmBoneRef.current;
      const lfa = leftForeArmBoneRef.current;
      const lh = leftHandBoneRef.current;
      if (!char || !pivot || !rh) return;

      const isHolstered = isGame && isWeaponHolsteredRef.current && Boolean(holster);
      if (isHolstered && holster) {
        if (pivot.parent !== holster) holster.add(pivot);
        pivot.position.set(-9.6, -1.4, -0.54);
        pivot.quaternion.identity();
        ikBlendRef.current = 0;
        gripBlendRef.current = 0;
        restoreFingerPose();
        return;
      }

      if (pivot.parent !== rh) rh.add(pivot);

      const activeKey = activeClipKeyRef.current;
      const isAimingOrFiring = isGame && (isAimingRef.current || gunplayTimerRef.current > 0);
      const blend = gripBlendFor(activeKey, isGame, isAimingOrFiring);

      if (isGame) {
        ikBlendRef.current = THREE.MathUtils.damp(ikBlendRef.current, blend.ik, 11, delta);
        gripBlendRef.current = THREE.MathUtils.damp(gripBlendRef.current, blend.grip, 14, delta);
      } else {
        ikBlendRef.current = blend.ik;
        gripBlendRef.current = blend.grip;
      }
      const ikW = ikBlendRef.current;
      const gripW = gripBlendRef.current;

      const recoilDrop = isGame ? charRecoilRef.current * 3.2 : 0;
      pivot.position.set(1.3, 2.2 - recoilDrop, 1.3);

      // Restore first: the curl below must be idempotent, never cumulative.
      restoreFingerPose();

      if (gripW <= 0.01) {
        pivot.quaternion.copy(DEFAULT_PIVOT_QUAT);
        return;
      }

      if (isGame && ikW > 0.01) {
        if (spine1BoneRef.current?.parent) {
          const isCrouchPose = /crouch/i.test(activeKey);
          const twistAngle = (isMovingRef.current || isCrouchPose ? -0.24 : -0.06) * ikW;
          if (Math.abs(twistAngle) > 0.002) {
            char.updateMatrixWorld(true);
            const parentWorldQ = spine1BoneRef.current.parent.getWorldQuaternion(new THREE.Quaternion());
            const worldQ = spine1BoneRef.current.getWorldQuaternion(new THREE.Quaternion());
            const deltaQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), twistAngle);
            const newWorldQ = deltaQ.multiply(worldQ);
            spine1BoneRef.current.quaternion.copy(parentWorldQ.invert().multiply(newWorldQ));
          }
        }
        if (spine2BoneRef.current) {
          const aimLean = THREE.MathUtils.clamp(-pitchRef.current * 0.42, -0.3, 0.3) * ikW;
          spine2BoneRef.current.rotateX(aimLean - charRecoilRef.current * 0.85);
        }

        char.updateMatrixWorld(true);
        if (ra && rfa && spine2BoneRef.current) {
          aimRightArm(ra, rfa, rh, ikW);
        }

        // Barrel-to-crosshair orientation for the mounted rifle.
        const gripWorld = pivot.getWorldPosition(new THREE.Vector3());
        const desiredFwd = aimWorldTargetRef.current.clone().sub(gripWorld).normalize();
        if (charRecoilRef.current > 0.001) {
          desiredFwd.y += charRecoilRef.current * 0.34;
          desiredFwd.normalize();
        }
        const worldUp = new THREE.Vector3(0, 1, 0);
        let side = new THREE.Vector3().crossVectors(desiredFwd, worldUp);
        if (side.lengthSq() < 1e-5) side.set(1, 0, 0);
        else side.normalize();
        const gunUp = new THREE.Vector3().crossVectors(side, desiredFwd).normalize();
        const basis = new THREE.Matrix4().makeBasis(desiredFwd, gunUp, side);
        const desiredQ = new THREE.Quaternion().setFromRotationMatrix(basis);

        const worldQ = rh.getWorldQuaternion(new THREE.Quaternion());
        const localQ = worldQ.clone().invert().multiply(desiredQ);
        if (ikW >= 0.995) {
          pivot.quaternion.copy(localQ);
        } else {
          pivot.quaternion.copy(DEFAULT_PIVOT_QUAT);
          if (pivot.quaternion.dot(localQ) < 0) localQ.set(-localQ.x, -localQ.y, -localQ.z, -localQ.w);
          pivot.quaternion.slerp(localQ, ikW);
        }
      } else {
        pivot.quaternion.copy(DEFAULT_PIVOT_QUAT);
      }

      // Left hand onto the handguard.
      pivot.updateMatrixWorld(true);
      if (guard && la && lfa && lh) {
        aimLeftArmToHandguard(pivot, guard, la, lfa, lh, gripW);
      }

      // Fingers: only for clips whose hands are authored open, and only once per frame.
      if (blend.curlFingers && gripW > 0.05) {
        for (let i = 0; i < rightFingerBonesRef.current.length; i++) {
          rightFingerBonesRef.current[i].rotateZ((i === 0 ? -0.08 : -0.14) * gripW);
        }
        for (let i = 0; i < leftFingerBonesRef.current.length; i++) {
          leftFingerBonesRef.current[i].rotateX((i === 0 ? 0.1 : 0.16) * gripW);
        }
      }
    };

    const restoreFingerPose = () => {
      const rest = fingerRestQuatsRef.current;
      if (rest.length === 0) return;
      let idx = 0;
      for (const bone of rightFingerBonesRef.current) {
        const q = rest[idx++];
        if (q) bone.quaternion.copy(q);
      }
      for (const bone of leftFingerBonesRef.current) {
        const q = rest[idx++];
        if (q) bone.quaternion.copy(q);
      }
    };

    const aimRightArm = (ra: THREE.Bone, rfa: THREE.Bone, rh: THREE.Bone, weight: number) => {
      const rArmPos = ra.getWorldPosition(new THREE.Vector3());
      const spine2Pos = spine2BoneRef.current!.getWorldPosition(new THREE.Vector3());
      const worldUp = new THREE.Vector3(0, 1, 0);

      const aimDir = aimWorldTargetRef.current.clone().sub(rArmPos).normalize();
      aimDir.y = THREE.MathUtils.clamp(aimDir.y + charRecoilRef.current * 0.3, -0.42, 0.42);
      aimDir.normalize();

      let rightSide = new THREE.Vector3().crossVectors(aimDir, worldUp);
      if (rightSide.lengthSq() < 1e-5) rightSide.set(1, 0, 0);
      else rightSide.normalize();
      const gunUp = new THREE.Vector3().crossVectors(rightSide, aimDir).normalize();

      const baseFwd = rArmPos.dot(aimDir) + 0.42;
      const baseRight = Math.max(rArmPos.dot(rightSide) + 0.2, spine2Pos.dot(rightSide) + 0.43);
      const baseUp = rArmPos.dot(gunUp) - 0.14;

      const desiredGrip = new THREE.Vector3()
        .addScaledVector(aimDir, baseFwd)
        .addScaledVector(rightSide, baseRight)
        .addScaledVector(gunUp, baseUp);

      const toGrip = desiredGrip.clone().sub(rArmPos);
      if (toGrip.length() > 0.62) desiredGrip.copy(rArmPos).addScaledVector(toGrip.normalize(), 0.62);

      const rhFwd = aimDir.clone().multiplyScalar(0.88).addScaledVector(gunUp, 0.47).normalize();
      const rhUp = new THREE.Vector3().crossVectors(rightSide, rhFwd).normalize();
      const basis = new THREE.Matrix4().makeBasis(rhUp, rhFwd, rightSide.clone().negate());
      const desiredHandQ = new THREE.Quaternion().setFromRotationMatrix(basis);

      const handScale = rh.getWorldScale(new THREE.Vector3());
      const wristOffset = pivotWorldOffset().multiply(handScale).applyQuaternion(desiredHandQ);
      const wristTarget = desiredGrip.clone().sub(wristOffset);

      const poleHint = rightSide
        .clone()
        .multiplyScalar(0.75)
        .addScaledVector(gunUp, -0.85)
        .addScaledVector(aimDir, -0.25)
        .normalize();

      solveTwoBoneArmIK(ra, rfa, rh, wristTarget, poleHint, weight);
      alignForeArmRoll(rfa, rh, desiredHandQ, _zAxis, 0.65 * weight);

      if (rh.parent) {
        const parentQ = rh.parent.getWorldQuaternion(new THREE.Quaternion());
        const local = parentQ.invert().multiply(desiredHandQ);
        slerpShortestLocal(rh, local, weight);
        rh.updateMatrixWorld(true);
      }
    };

    const aimLeftArmToHandguard = (
      pivot: THREE.Group,
      guard: THREE.Object3D,
      la: THREE.Bone,
      lfa: THREE.Bone,
      lh: THREE.Bone,
      weight: number
    ) => {
      const guardWorld = guard.getWorldPosition(new THREE.Vector3());
      const pivotQ = pivot.getWorldQuaternion(new THREE.Quaternion());
      const m = new THREE.Matrix4().makeRotationFromQuaternion(pivotQ);
      const desiredFwd = new THREE.Vector3().setFromMatrixColumn(m, 0).normalize();
      const gunUp = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize();
      const rightSide = new THREE.Vector3().setFromMatrixColumn(m, 2).normalize();

      const handY = desiredFwd.clone().multiplyScalar(0.68).addScaledVector(rightSide, 0.73).normalize();
      const handZ = gunUp.clone().normalize();
      const handX = new THREE.Vector3().crossVectors(handY, handZ).normalize();
      const basis = new THREE.Matrix4().makeBasis(handX, handY, handZ);
      const desiredHandQ = new THREE.Quaternion().setFromRotationMatrix(basis);

      const wristTarget = guardWorld
        .clone()
        .addScaledVector(rightSide, -0.052)
        .addScaledVector(gunUp, -0.048)
        .addScaledVector(desiredFwd, -0.02);

      const poleHint = rightSide
        .clone()
        .multiplyScalar(-0.35)
        .addScaledVector(gunUp, -0.9)
        .addScaledVector(desiredFwd, -0.2)
        .normalize();

      solveTwoBoneArmIK(la, lfa, lh, wristTarget, poleHint, weight);
      alignForeArmRoll(lfa, lh, desiredHandQ, _xAxis, 0.65 * weight);

      if (lh.parent) {
        const parentQ = lh.parent.getWorldQuaternion(new THREE.Quaternion());
        const local = parentQ.invert().multiply(desiredHandQ);
        slerpShortestLocal(lh, local, 0.85 * weight);
        lh.updateMatrixWorld(true);
      }
    };

    /** Palm offset in the hand bone's local space (pivot is parented to the hand). */
    const pivotWorldOffset = () => {
      const pivot = tpsWeaponPivotRef.current;
      return pivot ? pivot.position.clone() : new THREE.Vector3(1.3, 2.2, 1.3);
    };

    const tick = () => {
      if (disposed) return;
      const timer = timerRef.current;
      if (!timer) return;
      timer.update();
      const delta = Math.min(timer.getDelta(), 0.05);

      const currentMode = modeRef.current;

      // Outside the game the rifle always belongs in the hand: clear any leftover
      // holster/IK state so a mode switch cannot freeze the pose mid-transition.
      if (currentMode !== 'game') {
        isWeaponHolsteredRef.current = false;
        ikBlendRef.current = 0;
        gripBlendRef.current = 0;
        if (fpsWeaponRef.current) fpsWeaponRef.current.visible = false;
      }

      if (currentMode === 'studio') {
        if (characterGroupRef.current) characterGroupRef.current.visible = true;
        controls.enabled = true;
        controls.update();

        if (mixerRef.current) {
          const studioAction = studioActionRef.current;
          if (studioAction) {
            if (isPlayingRef.current) {
              studioAction.paused = false;
              mixerRef.current.update(delta);
            } else {
              // Re-evaluate one frozen frame so the IK and finger curl never accumulate.
              studioAction.paused = false;
              mixerRef.current.update(0);
              studioAction.paused = true;
            }
          } else {
            mixerRef.current.update(delta);
          }
          applyWeaponAndGripRig(delta, false);
        }
      } else if (currentMode === 'game') {
        controls.enabled = false;
        updateGameTick(delta);
        if (mixerRef.current) {
          mixerRef.current.update(delta);
          applyWeaponAndGripRig(delta, true);
        }
      }

      renderer.render(scene, camera);
    };

    let disposed = false;
    const timer = new THREE.Timer();
    timer.connect(document);
    timerRef.current = timer;

    if (isSoftwareGl) {
      // Software GL: gate frames on the GPU finishing, otherwise the page janks.
      const schedule = () => {
        if (disposed) return;
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
        if (!sync) {
          window.setTimeout(schedule, 80);
          return;
        }
        gl.flush();
        const poll = () => {
          if (disposed) {
            gl.deleteSync(sync);
            return;
          }
          if (gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.UNSIGNALED) {
            window.setTimeout(poll, 5);
          } else {
            gl.deleteSync(sync);
            tick();
            window.setTimeout(schedule, 0);
          }
        };
        window.setTimeout(poll, 5);
      };
      tick();
      schedule();
    } else {
      renderer.setAnimationLoop(tick);
    }

    return () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      timer.dispose();
      timerRef.current = null;
      resizeObserver.disconnect();
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      canvas.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      if (document.pointerLockElement === canvas) document.exitPointerLock?.();
      controls.dispose();

      // Release GPU resources for everything this canvas created. Everything still in
      // the scene at this point was built outside the ModelAsset, so it is ours to free.
      for (const bolt of boltsRef.current) {
        scene.remove(bolt.mesh);
        (bolt.mesh.material as THREE.Material).dispose();
      }
      for (const spark of sparksRef.current) {
        scene.remove(spark.mesh);
        (spark.mesh.material as THREE.Material).dispose();
      }
      boltsRef.current = [];
      sparksRef.current = [];
      sparkGeometry.dispose();
      tracerGeometry.dispose();
      disposeObject(scene);
      renderer.dispose();
      renderer.forceContextLoss?.();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // 2. Apply lighting preset changes.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.background = new THREE.Color(currentLighting.background);
    scene.fog = new THREE.FogExp2(currentLighting.background, 0.011);
    if (ambientLightRef.current) {
      ambientLightRef.current.color.set(currentLighting.keyColor);
      ambientLightRef.current.intensity = currentLighting.ambientIntensity;
    }
    if (keyLightRef.current) keyLightRef.current.color.set(currentLighting.keyColor);
    if (fillLightRef.current) fillLightRef.current.color.set(currentLighting.fillColor);
    if (hemiLightRef.current) {
      hemiLightRef.current.color.set(currentLighting.keyColor);
      hemiLightRef.current.groundColor.set(currentLighting.groundColor);
    }
  }, [currentLighting]);

  // 3. Build or tear down arena props when the mode or reset nonce changes.
  useEffect(() => {
    const arenaGroup = arenaGroupRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!arenaGroup) return;

    while (arenaGroup.children.length > 0) {
      arenaGroup.remove(arenaGroup.children[0]);
    }
    solidCollidersRef.current = [];
    gemsRef.current = [];
    dronesRef.current = [];

    playerPosRef.current.set(PLAYER_SPAWN.x, PLAYER_SPAWN.y, PLAYER_SPAWN.z);
    playerVelYRef.current = 0;
    isJumpingRef.current = false;
    mantleRef.current.active = false;
    isWeaponHolsteredRef.current = false;
    hitCooldownRef.current = 0;
    fireCooldownRef.current = 0;
    isFiringHeldRef.current = false;
    gunplayTimerRef.current = 0;
    reloadTimerRef.current = 0;
    recoilRef.current = 0;
    charRecoilRef.current = 0;
    camRecoilPitchRef.current = 0;
    camRecoilYawRef.current = 0;
    tpsActualShoulderRef.current = 1.18;
    tpsActualArmRef.current = 3.25;
    ikBlendRef.current = 0;
    gripBlendRef.current = 0;
    isMovingRef.current = false;
    aimWorldTargetRef.current.set(0, 1.6, -25);
    yawRef.current = 0;
    pitchRef.current = -0.06;

    if (mode === 'game') {
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.35 });
      const ledgeTrimMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
        emissiveIntensity: 0.4,
        roughness: 0.3,
      });

      for (const spec of CRATE_SPECS) {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(spec.w, spec.h, spec.d), crateMat);
        crate.position.set(spec.x, spec.h / 2, spec.z);
        crate.castShadow = true;
        crate.receiveShadow = true;
        arenaGroup.add(crate);
        solidCollidersRef.current.push(crate);

        if (spec.climbable) {
          const rim = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 0.06, 0.12, spec.d + 0.06), ledgeTrimMat);
          rim.position.set(spec.x, spec.h - 0.06, spec.z);
          arenaGroup.add(rim);
        }
      }

      const gemGeo = new THREE.OctahedronGeometry(0.45);
      const gemMat = new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        emissive: 0x0891b2,
        emissiveIntensity: 0.7,
        roughness: 0.15,
        metalness: 0.85,
      });

      for (const [gx, gy, gz] of GEM_POSITIONS) {
        const gem = new THREE.Mesh(gemGeo, gemMat);
        gem.position.set(gx, gy, gz);
        gem.castShadow = true;
        arenaGroup.add(gem);
        gemsRef.current.push(gem);
      }

      DRONE_ORIGINS.forEach(([dx, dy, dz], idx) => {
        const group = createDroneMesh();
        group.position.set(dx, dy, dz);
        arenaGroup.add(group);
        dronesRef.current.push({
          group,
          origin: new THREE.Vector3(dx, dy, dz),
          phase: idx * 1.3,
          speed: 1.2 + (idx % 3) * 0.4,
          hp: 2,
          alive: true,
          respawnTimer: 0,
        });
      });

      if (camera) {
        camera.fov = perspectiveRef.current === 'fps' ? 72 : 60;
        camera.updateProjectionMatrix();
      }
    } else if (camera && controls) {
      if (document.pointerLockElement === rendererRef.current?.domElement) {
        document.exitPointerLock?.();
      }
      camera.fov = 55;
      camera.updateProjectionMatrix();
      camera.position.set(0, 2.5, 5.8);
      controls.target.set(0, 1.2, 0);
    }

    return () => {};
  }, [mode, gameResetNonce]);

  // 4. Mount the active model, bind bones, attach the weapon, and build the action map.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (characterGroupRef.current) {
      // The clone shares geometry/materials with `currentModel.object`, so detaching it
      // is all that is safe here; disposing would break re-selecting this model.
      scene.remove(characterGroupRef.current);
      characterGroupRef.current = null;
    }
    // Drop the previous mixer's bindings before replacing them.
    if (mixerRef.current) {
      mixerRef.current.stopAllAction();
      mixerRef.current.uncacheRoot(mixerRef.current.getRoot());
      mixerRef.current = null;
    }

    const modelObj = cloneModelObject(currentModel.object);
    modelObj.name = 'ActiveCharacter';
    modelObj.position.copy(modeRef.current === 'game' ? playerPosRef.current : new THREE.Vector3(0, 0, 0));
    scene.add(modelObj);
    characterGroupRef.current = modelObj;

    // Locate the bones the grip rig drives.
    let ra: THREE.Bone | null = null;
    let rfa: THREE.Bone | null = null;
    let rh: THREE.Bone | null = null;
    let la: THREE.Bone | null = null;
    let lfa: THREE.Bone | null = null;
    let lh: THREE.Bone | null = null;
    let s1: THREE.Bone | null = null;
    let s2: THREE.Bone | null = null;
    const rightFingers: THREE.Bone[] = [];
    const leftFingers: THREE.Bone[] = [];

    modelObj.traverse((child) => {
      if (!(child as THREE.Bone).isBone) return;
      const bone = child as THREE.Bone;
      if (/RightArm$/i.test(bone.name)) ra = bone;
      else if (/RightForeArm$/i.test(bone.name)) rfa = bone;
      else if (/RightHand$/i.test(bone.name)) rh = bone;
      else if (/LeftArm$/i.test(bone.name)) la = bone;
      else if (/LeftForeArm$/i.test(bone.name)) lfa = bone;
      else if (/LeftHand$/i.test(bone.name)) lh = bone;
      else if (/Spine1$/i.test(bone.name)) s1 = bone;
      else if (/Spine2$/i.test(bone.name)) s2 = bone;
      else if (/RightHandIndex[123]$/i.test(bone.name)) rightFingers.push(bone);
      else if (/LeftHandIndex[123]$/i.test(bone.name)) leftFingers.push(bone);
    });

    rightArmBoneRef.current = ra;
    rightForeArmBoneRef.current = rfa;
    rightHandBoneRef.current = rh;
    leftArmBoneRef.current = la;
    leftForeArmBoneRef.current = lfa;
    leftHandBoneRef.current = lh;
    spine1BoneRef.current = s1;
    spine2BoneRef.current = s2;
    rightFingerBonesRef.current = rightFingers;
    leftFingerBonesRef.current = leftFingers;
    // Capture the rest pose once: every frame restores to it before curling so the
    // procedural rotation can never accumulate.
    fingerRestQuatsRef.current = [...rightFingers, ...leftFingers].map((b) => b.quaternion.clone());

    tpsMuzzleFlashRef.current = null;
    tpsWeaponPivotRef.current = null;
    tpsBackHolsterRef.current = null;
    tpsHandguardRef.current = null;

    if (s2) {
      const holster = new THREE.Group();
      holster.name = 'TpsBackHolster';
      holster.position.set(0.5, 2.0, -14.2);
      holster.rotation.set(0, 0, -0.78);
      (s2 as THREE.Bone).add(holster);
      tpsBackHolsterRef.current = holster;
    }
    if (rh) {
      const { pivot, muzzleFlash, handguardMarker } = buildAkTpsAttachment(akTemplateRef.current);
      (rh as THREE.Bone).add(pivot);
      tpsWeaponPivotRef.current = pivot;
      tpsHandguardRef.current = handguardMarker;
      tpsMuzzleFlashRef.current = muzzleFlash;
    }

    actionsMapRef.current = {};
    activeClipKeyRef.current = '';
    studioActionRef.current = null;

    if (currentModel.animations?.length > 0) {
      const mixer = new THREE.AnimationMixer(modelObj);
      mixerRef.current = mixer;

      for (const clip of currentModel.animations) {
        actionsMapRef.current[clip.name || 'Clip'] = mixer.clipAction(clip);
      }

      const clipIndex = Math.min(currentAnimationIndex, currentModel.animations.length - 1);
      const selectedClip = currentModel.animations[clipIndex];
      const action = mixer.clipAction(selectedClip);
      action.play();
      action.paused = modeRef.current === 'studio' ? !isPlayingAnimation : false;
      studioActionRef.current = action;
      activeClipKeyRef.current = selectedClip.name || '';
    }

    return () => {
      mixerRef.current?.stopAllAction();
    };
  }, [currentModel, currentAnimationIndex]);

  /**
   * (Re)builds the FPS viewmodel and the TPS hand attachment from the loaded template.
   *
   * Both are cloned from the shared AK template, so they are detached rather than
   * disposed — disposing would free geometry the template still uses.
   */
  const mountWeaponTemplate = useCallback(() => {
    const template = akTemplateRef.current;
    if (!template) return;

    const camera = cameraRef.current;
    if (camera) {
      const prevFps = fpsWeaponRef.current;
      const wasVisible = prevFps?.visible ?? false;
      if (prevFps) camera.remove(prevFps);
      const { group: nextFps, muzzleFlash } = buildAkFpsViewmodel(template);
      nextFps.position.set(0.24, -0.24, -0.46);
      nextFps.visible = wasVisible;
      camera.add(nextFps);
      fpsWeaponRef.current = nextFps;
      fpsMuzzleFlashRef.current = muzzleFlash;
    }

    const rh = rightHandBoneRef.current;
    if (rh) {
      if (tpsWeaponPivotRef.current) {
        tpsWeaponPivotRef.current.parent?.remove(tpsWeaponPivotRef.current);
      }
      const { pivot, muzzleFlash, handguardMarker } = buildAkTpsAttachment(template);
      const mountParent =
        isWeaponHolsteredRef.current && tpsBackHolsterRef.current ? tpsBackHolsterRef.current : rh;
      mountParent.add(pivot);
      tpsWeaponPivotRef.current = pivot;
      tpsHandguardRef.current = handguardMarker;
      tpsMuzzleFlashRef.current = muzzleFlash;
    }
  }, []);

  // 4b. Load AK47.fbx once, then mount it on the camera and the right hand.
  useEffect(() => {
    let cancelled = false;
    loadChunkedRawObject([
      '/models/AK47_part0.bin',
      '/models/AK47_part1.bin',
      '/models/AK47_part2.bin',
      '/models/AK47_part3.bin',
    ])
      .then((obj) => {
        if (cancelled) return;
        akTemplateRef.current = obj;
        // Mount immediately; the separate effects below are for late bindings.
        mountWeaponTemplate();
      })
      .catch((err) => {
        console.error('Failed to load AK47.fbx chunks:', err);
        setErrorMessage('Weapon model failed to load. Shooting still works, but the rifle is hidden.');
      });
    return () => {
      cancelled = true;
    };
  }, [mountWeaponTemplate]);

  // 5. Material overrides and wireframe (dispose replaced materials, per the skill).
  useEffect(() => {
    const modelObj = characterGroupRef.current;
    if (!modelObj) return;

    modelObj.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      const previous = mesh.material;

      if (overrideMaterial) {
        mesh.material = new THREE.MeshStandardMaterial({
          color: new THREE.Color(materialColor),
          roughness,
          metalness,
          wireframe,
        });
      } else if (mesh.userData.originalMaterial) {
        const orig = mesh.userData.originalMaterial as THREE.Material | THREE.Material[];
        const clone = (m: THREE.Material) => {
          const cloned = m.clone();
          if ('wireframe' in cloned) (cloned as THREE.MeshStandardMaterial).wireframe = wireframe;
          return cloned;
        };
        mesh.material = Array.isArray(orig) ? orig.map(clone) : clone(orig);
      }

      // Only dispose materials this effect created, never the shared originals.
      if (previous !== mesh.material && previous !== mesh.userData.originalMaterial) {
        for (const m of Array.isArray(previous) ? previous : [previous]) m?.dispose();
      }
    });
  }, [currentModel, overrideMaterial, materialColor, roughness, metalness, wireframe]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];
    const url = URL.createObjectURL(file);

    setUploadProgress(0);
    setErrorMessage(null);

    try {
      const newAsset = await loadModelFromUrl(url, file.name, {
        id: `uploaded_${Date.now()}`,
        sourceLabel: 'Local Upload',
        fileSize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
        onProgress: (pct) => setUploadProgress(pct),
      });
      onModelLoaded(newAsset);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load 3D model file.');
    } finally {
      URL.revokeObjectURL(url);
      setUploadProgress(null);
      e.target.value = '';
    }
  };

  const activeProgress = uploadProgress ?? initialLoadingProgress;

  return (
    <div className="relative w-full h-full flex-1 overflow-hidden">
      <div ref={containerRef} className="w-full h-full cursor-crosshair" />

      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileUpload}
        accept=".fbx,.glb,.gltf"
        className="hidden"
      />

      {activeProgress !== null && (
        <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center z-50">
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl max-w-sm w-full text-center shadow-2xl">
            <div className="w-10 h-10 rounded-full border-4 border-indigo-500 border-t-transparent animate-spin mx-auto mb-4" />
            <h3 className="text-white font-semibold mb-2">Loading Character &amp; Animations…</h3>
            <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
              <div
                className="bg-indigo-500 h-full transition-all duration-200"
                style={{ width: `${activeProgress}%` }}
              />
            </div>
            <p className="text-xs text-slate-400 mt-2 font-mono tabular-nums">{activeProgress}% completed</p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="absolute top-6 left-1/2 -translate-x-1/2 z-50 bg-rose-950/95 border border-rose-500/50 text-rose-200 px-6 py-3 rounded-xl shadow-2xl flex items-center gap-3 text-sm">
          <span>{errorMessage}</span>
          <button
            onClick={() => setErrorMessage(null)}
            className="text-rose-400 hover:text-white font-bold ml-2"
            aria-label="Dismiss error"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
};

/** Frame-rate-independent shortest-path angle interpolation. */
function shortestAngleLerp(current: number, target: number, t: number): number {
  const diff = THREE.MathUtils.euclideanModulo(target - current + Math.PI, Math.PI * 2) - Math.PI;
  return current + diff * t;
}

/** Slerps toward a local quaternion along the shortest arc. */
function slerpShortestLocal(bone: THREE.Bone, targetLocalQ: THREE.Quaternion, weight: number) {
  if (bone.quaternion.dot(targetLocalQ) < 0) {
    const negated = new THREE.Quaternion(-targetLocalQ.x, -targetLocalQ.y, -targetLocalQ.z, -targetLocalQ.w);
    bone.quaternion.slerp(negated, weight);
  } else {
    bone.quaternion.slerp(targetLocalQ, weight);
  }
}

/**
 * Analytic two-bone IK with an explicit anatomical pole vector, so elbows never flip
 * or jitter when clips swing the arms behind the torso.
 */
function solveTwoBoneArmIK(
  rootBone: THREE.Bone,
  midBone: THREE.Bone,
  endBone: THREE.Bone,
  targetWorldPos: THREE.Vector3,
  poleHintWorld: THREE.Vector3,
  blendWeight: number
) {
  if (blendWeight <= 0.005 || !rootBone.parent || !midBone.parent) return;

  rootBone.parent.updateMatrixWorld(true);
  const rootPos = rootBone.getWorldPosition(_v1);
  const midPos = midBone.getWorldPosition(_v2);
  const endPos = endBone.getWorldPosition(_v3);

  const l1 = rootPos.distanceTo(midPos);
  const l2 = midPos.distanceTo(endPos);
  if (l1 < 1e-4 || l2 < 1e-4) return;

  const toTarget = _v4.copy(targetWorldPos).sub(rootPos);
  const maxReach = (l1 + l2) * 0.965;
  const dist = THREE.MathUtils.clamp(toTarget.length(), 0.08, maxReach);
  const dir = toTarget.normalize();

  const pole = _v5.copy(poleHintWorld).addScaledVector(dir, -poleHintWorld.dot(dir));
  if (pole.lengthSq() < 1e-5) pole.set(0, -1, 0).addScaledVector(dir, dir.y);
  if (pole.lengthSq() < 1e-5) pole.set(1, 0, 0);
  else pole.normalize();

  const cosAlpha = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  const desiredMid = _v4.set(
    rootPos.x + dir.x * (l1 * cosAlpha) + pole.x * (l1 * sinAlpha),
    rootPos.y + dir.y * (l1 * cosAlpha) + pole.y * (l1 * sinAlpha),
    rootPos.z + dir.z * (l1 * cosAlpha) + pole.z * (l1 * sinAlpha)
  );

  applyWorldDelta(
    rootBone,
    _q1.setFromUnitVectors(
      _v2.copy(midPos).sub(rootPos).normalize(),
      _v3.copy(desiredMid).sub(rootPos).normalize()
    ),
    blendWeight
  );
  rootBone.updateMatrixWorld(true);

  const midNow = midBone.getWorldPosition(_v1);
  const curFore = _v2.copy(endBone.getWorldPosition(_v3)).sub(midNow).normalize();
  const desFore = _v3.copy(targetWorldPos).sub(midNow).normalize();
  applyWorldDelta(midBone, _q1.setFromUnitVectors(curFore, desFore), blendWeight);
  midBone.updateMatrixWorld(true);
}

/** Rotates a bone by a world-space delta, converted into its parent's local space. */
function applyWorldDelta(bone: THREE.Bone, worldDelta: THREE.Quaternion, weight: number) {
  if (!bone.parent) return;
  const worldQ = bone.getWorldQuaternion(_q1);
  const newWorldQ = _q2.copy(worldDelta).multiply(worldQ);
  const parentWorldQ = bone.parent.getWorldQuaternion(_q3);
  const local = parentWorldQ.invert().multiply(newWorldQ);
  if (weight >= 0.995) bone.quaternion.copy(local);
  else slerpShortestLocal(bone, local, weight);
}

/**
 * Aligns the forearm's axial roll toward the target hand so the wrist never twists
 * into a candy-wrapper pinch.
 */
function alignForeArmRoll(
  midBone: THREE.Bone,
  endBone: THREE.Bone,
  desiredHandWorldQ: THREE.Quaternion,
  handLocalAxis: THREE.Vector3,
  weight: number
) {
  if (weight <= 0.01 || !midBone.parent) return;
  const midPos = midBone.getWorldPosition(_v1);
  const endPos = endBone.getWorldPosition(_v2);
  const boneAxis = _v3.copy(endPos).sub(midPos);
  if (boneAxis.lengthSq() < 1e-6) return;
  boneAxis.normalize();

  const worldQ = midBone.getWorldQuaternion(_q1);
  const curSide = _v4.set(0, 0, 1).applyQuaternion(worldQ);
  curSide.addScaledVector(boneAxis, -curSide.dot(boneAxis));

  const desSide = _v5.copy(handLocalAxis).applyQuaternion(desiredHandWorldQ);
  desSide.addScaledVector(boneAxis, -desSide.dot(boneAxis));

  if (curSide.lengthSq() < 1e-5 || desSide.lengthSq() < 1e-5) return;
  curSide.normalize();
  desSide.normalize();

  applyWorldDelta(midBone, _q1.setFromUnitVectors(curSide, desSide), weight);
  midBone.updateMatrixWorld(true);
}
