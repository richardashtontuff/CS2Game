# PolyVerse 3D — CS2Game Studio & FPS/TPS Arena

## Pinned Source Repository

- **GitHub Repository**: https://github.com/richardashtontuff/CS2Game/tree/main
- **Owner**: `richardashtontuff`
- **Branch**: `main`

## Synced FBX & Animation Assets

All character geometry, textures, skeleton rig (`33` Mixamo bones), and animation clips are sourced from the pinned `CS2Game` repository:

| Repo File | In-App Usage | Local Asset Path |
|---|---|---|
| `Running.fbx` | Base rigged character mesh + textures + `Running` sprint (`0.63s`) | `public/models/Running_part0.bin`, `Running_part1.bin`, `Running_part2.bin` |
| `AK47.fbx` | First-person & third-person AK-47 rifle model + textures | `public/models/AK47_part0.bin`–`part3.bin` |
| `Idle.fbx` | `Idle` handgun standing stance (`1.97s`) | `public/models/animations/idle.json` |
| `Rifle Idle.fbx` | `Rifle Idle` standing rifle low-ready stance (`10.63s`) | `public/models/animations/rifle_idle.json` |
| `Rifle Aiming Idle.fbx` | `Rifle Aiming Idle` standing ADS aim stance (`3.10s`) | `public/models/animations/rifle_aiming_idle.json` |
| `Idle Crouching Aiming.fbx` | `Idle Crouching Aiming` crouched ADS aim stance (`2.10s`) | `public/models/animations/idle_crouching_aiming.json` |
| `Run Forward.fbx` | `Run Forward` armed combat run (`0.50s`) | `public/models/animations/run_forward.json` |
| `Run Backward.fbx` | `Run Backward` tactical retreat (`0.50s`) | `public/models/animations/run_backward.json` |
| `Crouched Run.fbx` | `Crouched Run` ADS/crouch forward run (`0.77s`) | `public/models/animations/crouched_run.json` |
| `StrafeLeft.fbx` | `Strafe Left` sprint-strafe (`0.53s`) | `public/models/animations/strafe_left.json` |
| `StrafeRight.fbx` | `Strafe Right` sprint-strafe (`0.67s`) | `public/models/animations/strafe_right.json` |
| `Crouch Strafe Run Left.fbx` | `Crouch Strafe Run Left` ADS/crouch tactical strafe (`0.50s`) | `public/models/animations/strafe_run_left.json` |
| `Crouched Strafe Run Right.fbx` | `Crouched Strafe Run Right` ADS/crouch tactical strafe (`0.60s`) | `public/models/animations/strafe_run_right.json` |
| `Gunplay.fbx` | `Gunplay` firing weapon recoil animation (`0.20s`) | `public/models/animations/gunplay.json` |
| `Reloading.fbx` | `Reloading` moving magazine reload (`3.67s`) | `public/models/animations/reloading.json` |
| `ReloadIdle.fbx` | `Reload Idle` stationary magazine reload (`3.30s`) | `public/models/animations/reload_idle.json` |
| `Climbing.fbx` | `Climbing` (`ClimbLoop` + `ClimbMantle` ledge hang & swing over, `3.83s`) | `public/models/animations/climbing.json` |
| `Rifle Put Away.fbx` | `Rifle Put Away` holsters AK-47 on back before climbing (`2.30s`) | `public/models/animations/rifle_put_away.json` |
| `Rifle Pull Out.fbx` | `Rifle Pull Out` draws AK-47 from back after climbing (`2.03s`) | `public/models/animations/rifle_pull_out.json` |
| `Jump.fbx` | `Jump` aligned takeoff-to-landing subclip (`0.90s`) | `public/models/animations/jump.json` |

## Controls

- **Click Viewport**: Lock cursor for 1:1 FPS & Fortnite-style Third-Person camera pan (`ESC` to unlock)
- **W / A / S / D**: Move & Strafe (`Run Forward`, `Run Backward`, `Strafe Left`, `Strafe Right`, or `Crouched` variants while aiming/crouched)
- **Space**: Jump (`Jump`) or mantle onto a nearby ledge
- **W / C near amber-trimmed ledges**: Climb up onto crates and sniper towers (`Climbing`)
- **Left Click / F**: Fire weapon (`Gunplay`)
- **R**: Reload weapon (`Reloading`)
- **Right Click / Shift / Ctrl**: Aim Down Sights (ADS) or Crouch-Run
- **V**: Toggle between **First-Person (FPS)** and **Fortnite-style Over-the-Shoulder Third-Person (TPS)**
