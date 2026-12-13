# Fixes applied — animation overlap, correctness, and developer experience

This documents the work done on branch `arena/9fb12c30-cs2game`. The plan was derived
from a full read of the repository plus measurements taken from the shipped assets, and
implemented following the `CloudAI-X/threejs-skills` guidance for three.js r186+.

## The plan, and why each item was on it

| #   | Problem                                                   | Root cause                                                                                                                      | Fix                                                                                                | Verified by                                                        |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| A1  | Auto-fire froze the rifle animation                       | `switchClip` only set `timeScale` when re-selecting the same clip; `Gunplay` (0.20 s) never restarted under a 0.105 s fire rate | `shouldRestartAction()` + `reset()` on finished one-shots (`animationState.ts`, `ThreeCanvas.tsx`) | `animationState.test.ts` "restarts a clamped one-shot loop"        |
| A2  | Fingers clipped through the handguard / clenched forever  | Finger curl ran **every frame** with no restore, and its "already gripping" clip list was inverted                              | Rest pose captured on load and restored every frame; curl is opt-in per clip                       | `fingerPose.test.ts` re-measures all 18 shipped clips              |
| A3  | Separately-maintained clip lists disagreed                | Five hand-written regexes (`Crouch Strafe Run Left` vs `Crouched Strafe Run Right`, reload treated as unarmed)                  | One measured classifier: `GRIPPING_CLIPS` / `UNARMED_CLIPS` / `WEAPON_MOUNTED_CLIPS`               | `animationState.test.ts` set-disjointness tests                    |
| A4  | Rifle floated while running                               | `Run Forward`/`Run Backward`/`Gunplay` were not weapon-mounted, so the prop was not parented to the hand                        | Added to `WEAPON_MOUNTED_CLIPS`; reload keeps the rifle mounted while IK is suppressed             | `gripBlendFor` tests                                               |
| A5  | Body/rifle swept through each other during crossfades     | Clip start poses differ by up to 59° in hip yaw (measured), faded in 160 ms                                                     | `retargetHipsYaw()` normalizes every clip onto the `Rifle Idle` yaw at load                        | `modelLoader.test.ts` "collapses the measured 33–59 degree spread" |
| B1  | Winning could be un-won                                   | `isVictory: isVic` assigned instead of latched                                                                                  | `withVictoryLatched()` used by every transition                                                    | `gameStateTransitions.test.ts` regression test                     |
| B2  | Objective totals could drift from the level               | `totalGems: 8` / `totalTargets: 6` hand-copied next to the spawn arrays                                                         | Derived from `GEM_POSITIONS` / `DRONE_ORIGINS`                                                     | `arena.test.ts`                                                    |
| B3  | Upload button did nothing on the guide page               | `document.querySelector('input[type=file]')` ran while `ThreeCanvas` was unmounted                                              | File input ref owned by `App` and passed down                                                      | typecheck + manual trace                                           |
| B4  | Every shot re-rendered the whole HUD                      | `hitMarkerTicks` in shared game state                                                                                           | Isolated `HitMarker` leaf component                                                                | code review                                                        |
| C1  | `Clock` deprecated, `PCFSoftShadowMap` removed            | three r183/r182 changes                                                                                                         | `THREE.Timer` + `connect(document)`, `PCFShadowMap`                                                | build warnings, r187 source                                        |
| C2  | Manually-scheduled loop ignored WebXR/pauses              | `requestAnimationFrame`                                                                                                         | `renderer.setAnimationLoop` (software-GL path keeps its GPU-fence gate)                            | build                                                              |
| C3  | GPU memory leaked on unmount                              | Renderer disposed, geometries/materials/textures were not                                                                       | `disposeObject()` with documented ownership rules                                                  | review; caught the shared-geometry trap below                      |
| C4  | Pointer lock survived leaving the game                    | No `exitPointerLock` in cleanup                                                                                                 | Added                                                                                              | code review                                                        |
| C5  | Keyboard input stolen from form fields                    | Global `keydown` wrote state before the mode check                                                                              | Ignores `input`/`textarea`/`select` targets                                                        | code review                                                        |
| C6  | Per-frame GC churn in the IK path                         | ~39 `new THREE.Vector3()` per frame                                                                                             | Module-scope scratch objects                                                                       | skill: "threejs-performance"                                       |
| D1  | No tests, no CI                                           | —                                                                                                                               | Vitest (101 tests) + GitHub Actions                                                                | `npm test`, `.github/workflows/ci.yml`                             |
| D2  | `strict` off in a 2,300-line render file                  | tsconfig                                                                                                                        | `strict` + `noUnusedLocals/Parameters` enabled                                                     | `npm run typecheck`                                                |
| E1  | `npm install` failed                                      | `esbuild@^0.25` pinned against Vite 8's `^0.27\|\|^0.28`                                                                        | Removed; committed `package-lock.json`; `npm ci` works                                             | clean install test                                                 |
| E2  | 5 unused deps, advertised server capability, `.obj` claim | Stale AI-Studio scaffolding                                                                                                     | Removed `@google/genai`, `express`, `dotenv`, `tsx`, `esbuild`, `motion`; fixed metadata/docs      | `npm ci` shows 99 packages (was 189)                               |
| E3  | 792 MB of dead FBX in git                                 | FBX sources committed alongside derived `.bin`                                                                                  | Deleted; added `.gitattributes` (LFS for binary assets)                                            | working tree 883 MB → 521 MB                                       |
| E4  | Preview/proxy host got HTTP 403                           | Vite 8 `server.allowedHosts`                                                                                                    | `allowedHosts: true` + dead plugin removed                                                         | `curl` with foreign Host → 200                                     |
| E5  | One 1 MB bundle                                           | No code splitting                                                                                                               | `manualChunks` (rolldown function form) → app 93 kB / react 218 kB / three 727 kB                  | build output                                                       |

## Measured facts the fixes rest on

These were measured from the shipped assets, not assumed:

- **Rig**: 28 bones, bind height ≈ 88 units, normalized to 2.4 m (×0.0272).
- **AK-47**: 0.8995 × 0.2946 × 0.1102, 1 mesh, 1.39 M vertices. The legacy
  `pivot.scale.set(40, 40, 54)` produced a ~0.98 m rifle, so `computePivotScale()` derives
  that from `TPS_RIFLE_LENGTH` instead of hard-coding it.
- **Finger pose vs. the `Rifle Idle` grip**: `Rifle Idle`, `Rifle Put Away`,
  `Strafe Left`, `Strafe Run Left/Right`, `Crouched Run`, `Reload Idle`,
  `Rifle Aiming Idle`, `Strafe Right` are within 18°; `Gunplay`,
  `Idle Crouching Aiming`, `Run Forward/Backward`, `Reloading` are ~30° (open hand).
  The old code curled fingers on the _closed_ ones and skipped the _open_ ones.
- **Hip yaw spread at t=0** vs `Rifle Idle`: `Gunplay` 59°, `Idle` 40°,
  `Rifle Aiming Idle` 37°, `Run Forward` 33°.

## A bug introduced and caught during this work

`SkeletonUtils.clone` shares geometry and material instances with its source. The first
version of the cleanup called `disposeObject()` on the character clone, which would have
freed the `ModelAsset`'s GPU buffers and made re-selecting that model render nothing.
`disposeObject` now documents this and exposes `disposeGeometry` / `disposeSharedTextures`
flags; clones are detached, never disposed.

## Verification

```
npm run typecheck   # strict, no errors
npm test            # 101 tests, 6 files
npm run build       # 6 chunks, app 93 kB gzip 28 kB
```

Also checked: no import cycles (`types → arena` is the only downward edge), dev server
serves every module (200), and `npm ci` works from a clean tree.

## Not done (deliberately)

- **Draco/GLB conversion** of `public/models/*.bin`. It is the largest remaining win
  (~88 MB → single digits) but it rewrites the asset pipeline and needs a verified
  re-export; the README documents it as the next step.
- **Browser automation.** Playwright's Chromium download is blocked in this sandbox, so
  the render loop was verified by static analysis, unit tests and measurement rather than
  pixels. The animation fixes are covered by tests that read the real clip data.
