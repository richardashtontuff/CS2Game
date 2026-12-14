# Texture Manifest — Lumber Camp

Everything the camp surfaces need. Each slot below currently renders with a procedurally
generated placeholder so the world is never untextured; dropping a real image in replaces
it everywhere that surface appears, at once.

Total slots: **13**

## How to drop textures in

1. Author (or source) an image at the resolution below, **tileable** (seamless left-to-right
   and top-to-bottom) unless noted otherwise.
2. Save it as `public/textures/<slot>.jpg` — the filename must match the slot id exactly.
3. Tell me it's in and I'll wire the loader so every mesh using that slot updates.
   Nothing else needs to change: all props already share one material per slot.

If you'd rather hand over a folder, put images in `public/textures/` named by slot id and
I'll take it from there.

## Quick reference

| Slot | Surface | Resolution | Tile size | Where it appears |
| --- | --- | --- | --- | --- |
| `mud_ground` | Mud / packed earth | `2048x2048` | 6 m | Camp floor, Compound yard, Log yard apron |
| `dirt_road` | Dirt track | `2048x2048` | 4 m | Camp roads, Courtyard loop, Approach track |
| `bark_pine` | Pine bark | `1024x2048 (tall)` | 2 m | All conifers, Standing dead trees, Watchtower posts |
| `grass_forest` | Forest floor litter | `2048x2048` | 5 m | Forest fringe, Understory, Compound perimeter |
| `rock_granite` | Granite boulder | `2048x2048` | 3 m | Boulder fields, Roadside outcrops, Pond shore |
| `wood_planks` | Weathered plank timber | `2048x2048` | 2 m | Palisade wall, Tower decking, Cabin walls, Crate siding |
| `log_endgrain` | Log end grain | `1024x1024` | 1 m | Log stacks, Log yard piles, Sawbuck ends |
| `corrugated_metal` | Corrugated metal | `2048x2048` | 2 m | Tool sheds, Cabin roof sheets, Container walls |
| `sandbag_burlap` | Sandbag burlap | `1024x1024` | 1 m | Perimeter barricades, Defensive emplacements |
| `canvas_tarp` | Canvas tarp | `1024x1024` | 2 m | Tarped crates, Covered stacks, Tent roofs |
| `truck_paint` | Military truck paint | `1024x1024` | 2 m | Trucks, Trailer beds, Wreck shells |
| `roof_shingle` | Roof shingles | `2048x2048` | 3 m | Cabin roof, Shed roofs, Ruined house |
| `moss_overlay` | Moss decal overlay | `1024x1024` | 2 m | Boulders, Log stacking, Ground transitions |

## Details per slot

### `mud_ground`

**Mud / packed earth** — 2048x2048, tiles every 6 m

Dark damp earth with tyre ruts, scattered gravel and shallow puddles. This is the base layer of the whole camp floor.

- Material: MeshStandardMaterial, roughness ~0.96, metalness ~0
- Used in: Camp floor, Compound yard, Log yard apron
- Drop file at: `public/textures/mud_ground.jpg`

### `dirt_road`

**Dirt track** — 2048x2048, tiles every 4 m

Compacted brown track with two deep wheel ruts and a gravel crown down the middle. Used as ribbons between the mud base.

- Material: MeshStandardMaterial, roughness ~0.94
- Used in: Camp roads, Courtyard loop, Approach track
- Drop file at: `public/textures/dirt_road.jpg`

### `bark_pine`

**Pine bark** — 1024x2048 (tall), tiles every 2 m

Deeply fissured vertical pine bark, dark brown with greyish weathered ridges. Wraps every conifer trunk and the peeled log bodies.

- Material: MeshStandardMaterial, roughness ~0.92
- Used in: All conifers, Standing dead trees, Watchtower posts
- Drop file at: `public/textures/bark_pine.jpg`

### `grass_forest`

**Forest floor litter** — 2048x2048, tiles every 5 m

Dense pine-needle litter with moss patches, fern fronds and scattered twigs. Reads best with a strong normal map.

- Material: MeshStandardMaterial, roughness ~0.97
- Used in: Forest fringe, Understory, Compound perimeter
- Drop file at: `public/textures/grass_forest.jpg`

### `rock_granite`

**Granite boulder** — 2048x2048, tiles every 3 m

Pale faceted granite with hard angular planes, grey-tan, with lichen and moss in the crevices.

- Material: MeshStandardMaterial, roughness ~0.88, metalness ~0.04
- Used in: Boulder fields, Roadside outcrops, Pond shore
- Drop file at: `public/textures/rock_granite.jpg`

### `wood_planks`

**Weathered plank timber** — 2048x2048, tiles every 2 m

Greyed, sun-bleached pine boards with visible grain, knots and dark gaps between planks. Used for palisade, decks, crates and cabin siding.

- Material: MeshStandardMaterial, roughness ~0.86
- Used in: Palisade wall, Tower decking, Cabin walls, Crate siding
- Drop file at: `public/textures/wood_planks.jpg`

### `log_endgrain`

**Log end grain** — 1024x1024, tiles every 1 m

Concentric growth rings on a cut log face with radial drying checks and a dark bark rim. Applied to the circular caps of stacked logs.

- Material: MeshStandardMaterial, roughness ~0.9
- Used in: Log stacks, Log yard piles, Sawbuck ends
- Drop file at: `public/textures/log_endgrain.jpg`

### `corrugated_metal`

**Corrugated metal** — 2048x2048, tiles every 2 m

Ribbed galvanised sheet with heavy orange rust blooms and vertical orange drip streaks. Sheds and roof sheets.

- Material: MeshStandardMaterial, roughness ~0.62, metalness ~0.42
- Used in: Tool sheds, Cabin roof sheets, Container walls
- Drop file at: `public/textures/corrugated_metal.jpg`

### `sandbag_burlap`

**Sandbag burlap** — 1024x1024, tiles every 1 m

Coarse woven hessian with visible warp/weft threads and dirt staining. Each bag is a squashed capsule, so the weave should stay fine enough not to look noisy.

- Material: MeshStandardMaterial, roughness ~0.95
- Used in: Perimeter barricades, Defensive emplacements
- Drop file at: `public/textures/sandbag_burlap.jpg`

### `canvas_tarp`

**Canvas tarp** — 1024x1024, tiles every 2 m

Heavy olive canvas with stretched folds, water staining and a faint stencil. Draped over crates and equipment.

- Material: MeshStandardMaterial, roughness ~0.9, double-sided
- Used in: Tarped crates, Covered stacks, Tent roofs
- Drop file at: `public/textures/canvas_tarp.jpg`

### `truck_paint`

**Military truck paint** — 1024x1024, tiles every 2 m

Faded olive-drab enamel, chipped to rust along panel edges, with a dirt film along the lower body.

- Material: MeshStandardMaterial, roughness ~0.68, metalness ~0.28
- Used in: Trucks, Trailer beds, Wreck shells
- Drop file at: `public/textures/truck_paint.jpg`

### `roof_shingle`

**Roof shingles** — 2048x2048, tiles every 3 m

Overlapping dark shingle courses with moss growth in the laps and streaked weathering. Cabin and shed roofs.

- Material: MeshStandardMaterial, roughness ~0.88
- Used in: Cabin roof, Shed roofs, Ruined house
- Drop file at: `public/textures/roof_shingle.jpg`

### `moss_overlay`

**Moss decal overlay** — 1024x1024, tiles every 2 m

Sparse soft moss splotches on a transparent background, laid flat over rock and log surfaces to break up tiling.

- Material: Transparent MeshStandardMaterial, depthWrite off
- Used in: Boulders, Log stacking, Ground transitions
- Drop file at: `public/textures/moss_overlay.jpg`

## Priority order

If you're doing these in passes, this order buys the most visual improvement per texture:

1. `mud_ground` — covers the largest screen area in every shot
2. `bark_pine` — every tree trunk, log and the palisade
3. `wood_planks` — palisade, decking, cabin, crates, bridges
4. `grass_forest` — the forest floor aprons
5. `rock_granite` — boulder fields
6. `log_endgrain` — the log stacks, a signature of the reference
7. `dirt_road` — road ribbons
8. `corrugated_metal` — sheds and roof sheets
9. `roof_shingle` — cabin/tower roofs
10. `truck_paint`, `sandbag_burlap`, `canvas_tarp` — props
11. `moss_overlay` — optional finishing detail

## Notes on authoring

- **Normal maps are welcome.** All slots use `MeshStandardMaterial`; speak up and I'll add a
  `normalMap` + `roughnessMap` per slot so you can supply `_n` and `_r` variants.
- **Seamless matters most for** `mud_ground`, `dirt_road`, `grass_forest`, `bark_pine`.
  The rest are used on discrete props and can be non-tiling.
- **`log_endgrain`** is mapped to a circle, so the rings should be centred in the image.
- **`moss_overlay`** needs a transparent PNG (RGBA), not a JPG — it's an overlay decal.
