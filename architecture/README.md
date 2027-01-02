# PHOSMA — Infinite Living Universe · Architecture & Technical Reference

This is the engineering companion to the player-facing [README](../README.md). PHOSMA is a calm, strictly two-dimensional cosmic cell game built on PixiJS 8 and WebGL 2. Its world is an effectively infinite, deterministically generated ecosystem rather than a bounded arena.

The player starts as a small luminous organism, ejects part of its own mass to move, absorbs smaller organisms and avoids larger ones. Sectors stream in and out around the player, populations recover slowly through bounded primary production, and the camera continuously moves through ecological scales that range from microscopic life to giants and beyond.

## Run and verify

Requirements: Node.js `20.19+` or `22.12+`, npm, and a current browser with WebGL 2.

```bash
npm install
npm run dev
npm run build
npm run preview
```

Verification entry points:

```bash
npm test
npm run test:browser
npm run capture:features
```

`npm test` runs 51 deterministic in-process checks. `npm run test:browser` drives the production bundle through Chrome/Edge via Playwright Core and currently covers the menu, infinite campaign start, telemetry, ejection, pause/settings, live EN/RU switching, IndexedDB save → reload → continue, victory continuation, Zen respawn and mobile touch input. Screenshots are written to `artifacts/`. After a build, `npm run capture:features` frames the five features, a medium cluster, a colossal planet and the before/after edge reference in the real game renderer.

## Architecture at a glance

```text
src/
  main.js                    boot, WebGL 2 check, resize, ticker, debug hooks
  config/gameConfig.js       physics, world streaming, generation, ecology, LOD, camera, rendering
  config/levels.js           chapter metadata (seeds, start masses, milestones, UI copy)
  core/
    Game.js                  frame orchestration, save slots, continue, victory milestones
    GameState.js             settings and campaign progress in localStorage
    Simulation.js            bodies, bonds, objectives, ejection, floating origin, AI entry
    WorldFactory.js          fresh infinite runs, ambient menu field, resumed runs
    WorldPersistence.js      IndexedDB/localStorage world store + memory test store
    Ecology.js               lightweight hunter AI using mass-costing ejection
    random.js                deterministic PRNG helpers
  world/
    sectorMath.js            integer sector coordinates and seeds
    SectorGenerator.js       deterministic blueprints and body expansion
    SectorManager.js         streaming, activation, LOD, regeneration, saving, culling
  physics/
    Body.js                  area mass/radius, source identity, LOD markers
    Physics.js               fixed-step integration, bonds, collisions, absorption
    Forces.js                drag and speed limits; finite-only soft bounds
    SpatialHash.js           grid for normal bodies + explicit large-body list
    Movement.js              ejection mass and physical speed ceilings
  rendering/
    Renderer.js              world container, camera, aggregate + sphere + effects layers
    Camera2D.js              continuous radius-driven zoom, follow, rebase-safe projection
    SphereRenderer.js        pooled full-shader sphere meshes for every visible planet
    bodyLod.js               screen-radius visibility and continuous internal-detail weight
    planetFeatures.js        deterministic one-feature identity and screen-size gating
    AggregateRenderer.js     visual-only far/sub-pixel population haze
    Background.js/shaders.js procedural cosmos and volumetric sphere shader
    Effects.js               pooled particles, absorption streams, trails
  input / audio / localization / ui    preserved unified systems
```

Important boundaries:

- **Physics has no PixiJS or DOM dependency.** `Simulation`, `Physics`, `SectorManager`, `SectorGenerator` and persistence data can run under Node.
- **Rendering only reads gameplay.** Sphere meshes, aggregate sprites and effects never write mass, positions, collisions or sector records.
- **Sector blueprints are deterministic pure data.** They can be regenerated, previewed and used for visual aggregation without creating live bodies.
- **A body's LOD is explicit.** `body.lod === 'active' | 'nearby' | 'distant'`. Only active bodies enter the fixed-step collision/AI paths. Render LOD is separate and never changes mass or collision radius.

## Infinite coordinates and floating origin

The universe is divided into logical sectors of **2048 world units**. Coordinates are integer pairs `(sx, sy)`; a global position is `(sx * 2048 + relX, sy * 2048 + relY)`. There is no world width, height, wall, circular arena or visible rim.

The canonical long-lived state uses:

- integer sector coordinates;
- a global floating origin (`originX`, `originY`);
- body-local physics coordinates relative to that origin.

The player starts at the centre of sector `(0, 0)`. The initial origin is `(1024, 1024)`, so the player's local position starts at `(0, 0)` and its global position is `(1024, 1024)`. Global position is always `local + origin`.

When the player moves more than `world.rebaseThreshold` (4096 units) from the current origin, `Simulation.rebaseIfNeeded()` subtracts the player's local position from every body and adds it to the origin. Velocities, masses, absorption bonds and relative geometry are untouched. A `rebase` event tells the renderer to shift the camera and free effects by the same amount. Because the procedural background derives its sky position from `origin + camera`, that sum is unchanged and the star field does not jump.

This keeps pairwise collision and AI arithmetic in a small local range even after travelling indefinitely. The background's decorative float precision is the only part that eventually degrades at astronomically large distances; gameplay coordinates do not.

## Deterministic sectors

Every sector seed is:

```text
sectorSeed = hash32("phosma|" + runSeed + "|" + sx + "|" + sy)
```

Sector seeds depend only on the run seed and integer coordinates. Returning to a sector without persisted changes therefore reproduces the original environment.

Generation has two deterministic stages:

1. **Blueprint** (`createSectorBlueprint`) — clusters, anchor tiers, approximate mass, safe circle for the starting sector.
2. **Expansion** (`generateSectorBodies`) — exact mass, radius, position, heading, colour, role and source id for each member.

The two stages use separate RNG streams. A blueprint's RNG does not depend on how many bodies are instantiated, so the same sector can be used for distant visual aggregation and later for full physics without changing its composition.

### Sector composition

Base sectors contain:

- 4–5 plankton clusters (micro/tiny),
- 2–4 shoal clusters (small + micro/tiny),
- 1–3 medium/small gardens,
- 1–2 large territories, each with smaller satellites,
- a huge territory with 65% probability,
- one apex-habitat roll: giant (50%), colossal (12%) or heavier-than-colossal apex (1.5%).

Giant habitats carry 30–50 satellites, colossal habitats 60–90 and apex habitats 100–160. All satellites are generated from the same lower tiers and use the same physical mass/radius formulas as every other organism. Because giant orbits may cross sector boundaries, the visual result is a continuous ecosystem rather than a grid-aligned set of cells.

The starting sector `(0, 0)` is a special ecological case: it has a deterministic nursery ring around the player clearing, a guaranteed garden with a pinned larger member, a separate guaranteed large sentinel, one huge organism, and no giant/colossal/apex anchor. Bodies from neighbouring sectors whose discs intersect the reference opening view are excluded so the first screen does not depend on how lucky a neighbour's anchor roll was. This gives the new player a safe but immediately populated opening while still being the same tier system used everywhere else.

Generated bodies are rejected if they would overlap an earlier body in the same sector or the starting clearing. Cross-sector anchor orbits are allowed to overlap slightly at distant boundaries; the soft collision solver resolves any residual contact without teleporting or mass loss.

## Sector lifecycle and streaming

`SectorManager` classifies sectors relative to the player's sector:

- **Active** — full physics, absorption, AI, collisions, normal rendering. It is a 3×3 sector bubble for ordinary player sizes and only grows (capped at 5×5) when the player's physical radius starts spanning logical sectors. Camera width and zoom never expand the physics bubble.
- **Nearby** — a render ring that follows the camera view, from a minimum 5×5 up to a capped 17×17 sectors. Bodies are retained and rendered, but only drift at reduced frequency; they are promoted to active instantly when the player approaches. This ring is also the pre-generation buffer.
- **Distant** — the sector's live bodies are detached into compact persistent overrides/removals. It contributes only deterministic aggregates when visible.
- **Unvisited** — no entities are allocated. A blueprint is produced only when the sector is needed for pre-generation or visual aggregation.

Every frame the manager computes the desired active/near rings, promotes loaded sectors, populates queued nearby sectors incrementally, and unloads sectors outside the nearby ring. Candidates are prioritised by distance minus a look-ahead term along the player's velocity, so upcoming sectors are generated before they become physically relevant. The loader processes up to 12 queued nearby sectors per update when the view is large, so a zoom-out fills without a long square-bounded gap.

Active sectors load synchronously because they are at most 25 (normally 9) and must not pop; nearby sectors fill incrementally. Because the near ring is populated before it becomes active, normal exploration does not create a visible pause.

`SectorManager` keeps a bounded resident-record window. Unmodified distant records are discarded. Modified records are serialised and passed to the asynchronous persistence layer before eviction; a small recently-evicted cache supports an immediate return, while older sector overlays can be rehydrated by `loadSector`.

## Continuous mass hierarchy

`GAME_CONFIG.massTiers` expresses tiers as multiples of the run's starting player mass:

| Tier | Relative mass |
|---|---:|
| micro | 0.01–0.1× |
| tiny | 0.1–0.3× |
| small | 0.3–0.7× |
| medium | 0.8–1.5× |
| large | 3–8× |
| huge | 15–40× |
| giant | 80–200× |
| colossal | 500–2000× |
| apex | heavy Pareto tail above colossal |

There is no final maximum mass class. Apex mass is sampled as `minimum × U^(-1/2.4)`, where `minimum` is `2000 × referenceMass`. The heavy tail is unbounded; the generator only guards against non-finite values. The player likewise has no maximum mass. Campaign goals are milestones: **Continue drifting** raises the next target (at least 4× the previous or 2× current mass) and keeps the same universe.

For every body, including giants:

```text
radius = sqrt(mass / (π × density))
```

The same radius is used for rendering, collision detection, momentum exchange and absorption. No rendering-only scale multiplier exists.

The player's reference mass is its starting mass, so ejection pulse mass scales with growth. Ordinary organisms use their current mass as the reference for AI pulses, keeping the same mass-costing ejection equations.

## Opening density and scale behaviour

Measured from the campaign starts in the current configuration:

- **visible** (within the reference 1440×900 view): 23–30 organisms, most of them edible;
- **near field** within 1000 units: 38–58 organisms across the campaign seeds;
- **loaded active bubble** at start: roughly 800–900 bodies across nine sectors, plus a small pre-generated nearby ring;
- **tier coverage** in the opening nine sectors: micro through giant, including physically sized giants; colossal and heavier habitats are found as the stream expands (rarer per sector, and not guaranteed in the first nine).

The origin-sector nursery, nearby pre-generation ring and apex habitats keep density alive as the camera zooms out. When individual bodies become sub-pixel, `AggregateRenderer` draws a deterministic luminous haze for their clusters. If the visible area covers more than 720 logical sectors, a hierarchical macro-grid substitutes deterministic visual blobs so the renderer never scans millions of sectors.

The aggregate layer is purely visual. It has no collision radius, no mass, no influence on AI and no entry in persistence.

## Population ecology, AI and regeneration

### Lightweight AI

Only a minority of each tier are hunters. `Ecology` iterates active bodies at a low-frequency tick (0.22 s) and asks only hunters to act. Each hunter:

- looks for the nearest smaller free organism (prey);
- looks for the nearest larger organism inside a danger radius;
- prioritises fleeing when threatened, otherwise pursues prey;
- makes a real mass-costing ejection pulse if it is not already moving fast enough in the desired direction.

Ordinary organisms use the same `Simulation._ejectAlong` path as the player, so they pay mass, conserve momentum with the resulting droplet and remain subject to the same absorption, collision and speed rules. Most organisms never pulse at all. Nearby sectors get only drift integration; distant sectors get no individual AI.

Background predation is intentionally quiet in presentation: NPC feeding is fully simulated in the mass economy, but absorption rings, bursts, streams, energy flashes and drain sounds are generated only for the player's own bonds. Player feedback is further restricted to meals where the victim's radius is at least 20% of the player's radius (`physics.absorption.feedbackSizeRatio`). Tiny prey is still absorbed physically and counted, but it emits no sound, halo ring, burst, stream or energy flash. NPC exhaust droplets remain solid physical bodies, but their wake trails are not emitted. In a dense sector this removes the largest source of visual particles and overlapping Web Audio voices without changing the ecosystem.

### Bounded regeneration

Each populated sector stores its generated baseline mass/count, current biomass and a `production` budget. When a sector is depleted:

```text
production += dtSim × baselineMass × rate × (0.35 + 0.65 × deficit)
production = min(production, baselineMass × 0.08)
```

`rate` is `0.00028` for active sectors and 35% of that for nearby sectors. Production is consumed to spawn microscopic/tiny bodies, with a per-sector spawn counter that makes the sequence deterministic and persistent. Count is capped at `baselineCount × 1.35`, and no production accumulates when the sector is healthy. Consumed giants are not instantly replaced with equivalent mass; their biomass is recovered only slowly as smaller life, preserving a real distinction between depleted and healthy regions.

The production budget and spawn counter are stored with the sector, so closing and reopening the game cannot turn regeneration into unlimited free mass.

## Physics and numerical stability

The existing 2D model is preserved:

- fixed step `1/120 s`, accumulator, clamped frame delta, at most 12 steps per frame;
- soft collisions with restitution `0.22` and positional correction `0.82`;
- gradual absorption with exact mass transfer and momentum-weighted velocity;
- momentum-conserving ejection (mass and recoil use the same `q`, `u` and `M`);
- constant physical speed ceilings independent of mass.

`Physics` only steps bodies whose `lod === 'active'`. `SectorManager` handles nearby drift and never passes a body into the collision hash while it is distant.

The spatial hash splits bodies at `4 × cellSize` (256-unit cells → 1024-unit threshold). Smaller bodies use the uniform grid; larger bodies are stored in an explicit list and checked against the active set. This keeps a colossal organism from creating enormous 2D grid queries and prevents a single giant from degrading every neighbour's broad phase.

In infinite mode, `Physics` has no finite-boundary code. A non-finite position, velocity, mass or radius is repaired deterministically beside the player rather than propagating into the hash. Absorption and collision checks re-validate active state and LOD before use.

The floating origin keeps all local coordinates close to the active simulation bubble. Velocities and relative positions are preserved bit-for-bit at rebase (apart from the subtraction of a common value). The physics/persistence split also means huge global sector integers never enter collision arithmetic.

### Ejection and absorption

Player and ordinary ejection share:

```text
v_body'     = v - (q / M) · u · d
v_particle' = v + ((M - q) / M) · u · d
```

Ejected droplets remain real physical bodies. Each droplet is placed tangent to the shrunken player surface — `newPlayerRadius + dropletRadius + 2.5` — rather than at the old plus new player radii, which previously put the visual origin near the outer edge of the expanding shockwave. The player's mass cost, cooldown, minimum-mass floor and budget of 72 live droplets are unchanged from the previous economy. The absorption advantage remains 8% radius, with persistent multi-victim feeding for the player.

## Camera and rendering LOD

The camera's zoom is continuous:

```text
zoom = viewportZoom × framingScale × (startMass / currentMass) ^ 0.4
     = viewportZoom × framingScale × (startRadius / currentRadius) ^ 0.8
```

`viewportZoom` is the viewport fit. `Camera2D` stores the gameplay baseline as `baseZoom = viewportZoom × framingScale` and keeps the unframed `orbitZoom` for the title screen. `framingScale` is `2.0` for gameplay, so the player and the whole streamed ecosystem are presented twice as large without changing any physical radius, mass, collision, sector or save data. The title-screen orbit keeps the viewport fit without the framing multiplier. The mass-dependent growth term is untouched: a player that shrinks still zooms in, and a player that grows still zooms out across thousands of times its starting radius. The zoom is purely visual; physics reads neither camera zoom nor projection. The previous exponential smoothing, follow rate, look-ahead and orbit-mode menu behaviour are preserved. There is no hard upper zoom cap and only a tiny floating-point safety floor (`1e-9`). The decorative floor is not an organism size cap.

Render LOD:

- **Full mesh shader** for every planet at or above `rendering.minSpherePixels` (0.85 px screen radius), including the player, NPC planets, ejected droplets and linked feeding bodies. There is no per-body sprite replacement: the planet you see is the volumetric mesh. At mass 17,000 this is about 3,300 visible meshes at 1440×900.
- **Aggregate haze** for sectors that are distant or when zoom is below `world.render.aggregateZoom` (0.36). Each cluster is a pooled additive sprite scaled by its cluster radius.
- **Macro aggregates** when the visible window exceeds 720 sectors, using a coarse deterministic grid. This is visual only.

The aggregate layer sits behind the pooled sphere meshes. It is rebuilt each frame from sector plans and cached blueprints (LRU up to 1024 plans). Aggregate instances are pooled; no new geometry, material or GPU resource is created per frame.

### Living interiors

The shared sphere shader accepts a continuous per-body `uDetail` weight computed from the body's radius relative to the player's current radius and from its projected screen radius. Tiny and sub-pixel organisms keep the original shader path. Player-sized organisms fade in wider translucent currents and a slowly breathing core (roughly 15–21 s periods); large organisms additionally gain slow internal filaments and sparse drifting inclusions, all evaluated in sphere-local GLSL and faded before the membrane. The player's core is slightly more expressive and keeps a warm identity. Detail gates are smooth and placed behind uniform branches, so extra noise and hash work is only paid for where it is visible. No extra draw call, display object, geometry or particle system is created per organism.

### Planetary identity

Each generated body with tier `medium` or larger receives exactly one primary feature. The selection is a weighted hash of the body's persisted `sourceId` and `seed` (`planetFeatures.js`), with five equal weights of 20%: rings, storm, atmosphere, belts and ozone. Because both identifiers already stream, persist and regenerate deterministically, the feature survives sector unload/reload, save/continue, browser refresh, zoom changes and renderer recreation without a save migration. The player, ejected droplets and small tiers keep the original path. The title-screen ambient field has no persisted tiers; its larger bodies use a deterministic fallback classification against the fixed world reference mass, while sub-medium ambient bodies stay on the base path.

The five features are shared-shader surface programs or, for rings, a tilted ring plane composited inside the same sphere mesh:

- **rings** use a shared unit quad with a per-body extent and front/back depth against the opaque sphere; no extra mesh or draw call is created;
- **storm and belts** are sphere-local 3D patterns evaluated in the existing sphere shader;
- **distinctive atmosphere** adds layered external scattering to the halo only, leaving the body silhouette opaque;
- **ozone** adds two separated translucent shells around the body — a thin Earth-like blue inner envelope and a broader outer veil — plus a restrained cool limb tint inside the opaque sphere.

Feature structure scales with the planet's physical size class, and feature visibility/detail fades with projected screen radius. Below each feature's screen gate the shader branch is skipped; the body does not request the larger ring/atmosphere quad while a feature is invisible. Feature identity is cached per body object (WeakMap) to avoid re-hashing, while material, geometry, shader program and draw count remain shared.

All ordinary planets also receive a faster, low-cost angular flow on their common halo (the player and ejected droplets keep their own recognizable halos). The distinctive atmosphere and ozone shells animate faster and with greater contrast than the previous atmosphere pass, while remaining gated by the same screen-size and feature branches.

Ordinary planets are self-luminous: their base shadow-side colour is lifted toward the palette mid-tone and the directional lighting swing is narrowed, removing the old dark cast shadow. The player and ejected droplets retain their original contrast.

Each ordinary planet also receives a deterministic tone grade derived from its visual seed: brightness in the 0.66–1.0 range and saturation in the 0.52–1.0 range. The current bright look is the upper bound, while some planets fall toward quieter, cooler tones. The grade is applied to the finished premultiplied body/feature/halo/ring result, so the whole planet stays coherent; the player and ejected droplets keep their original tone.

Only the opaque body (and the translucent ring plane where present) carries coverage. Halos, atmosphere and ozone layers are additive light, so a dark or strongly tone-graded planet can never alpha-blend the sky into a black drop shadow. Ring effects such as the expanding player ejection ring live in a dedicated layer behind the sphere meshes, while bursts, streams and trails stay in front; expelled mass is therefore never covered by its own feedback ring. Ejection burst sizes and particle speeds scale with the player's radius relative to the run's starting radius (never below 1×), compensating for the radius-driven camera zoom-out so the release animation remains legible at five-digit mass. Only the single shockwave around the player is drawn; the droplet itself no longer emits a separate small ring.

The sphere silhouette now uses `fwidth(r)` to keep its antialiasing transition near one screen pixel at every zoom. The previous `smoothstep(0.975, 1.005, r)` was expressed in sphere-radius units, so its edge feather grew with projected radius and made large planets look blurred. The halo and atmosphere remain separate layers outside the opaque body.

The sphere layer, background, effects and aggregate layer all use the same camera transform. During a floating-origin rebase, camera and free particles shift with the world; sphere positions come from body data each frame.

### Procedural sky and galaxy types

The background remains one full-screen shader. Its three independent galaxy depth layers deterministically select one of five morphologies per occupied cell: face-on spiral, Milky-Way-like barred spiral, elliptical, irregular and ring/lenticular. Bars, dust lanes, elliptical halos, irregular star-forming clumps and rings all live in the existing parallax layer space, so they travel with the star fields and add no texture, display object or draw call.

## Persistence

The settings/progress mechanism remains in `localStorage`. World state is separate:

- `WorldPersistence` opens IndexedDB `phosma-world` with a `worlds` store and a `sectors` store.
- One run slot exists per campaign chapter (`campaign-0`…`campaign-2`) plus `zen`.
- The meta record stores run id, mode, level, seed, start/target mass, origin, player state, time, time scale, stats and a timestamp.
- Sector records are written only when dirty. They store removed source ids, live overrides in sector-relative coordinates, baseline count/mass, production, spawn counter, summary and modification flag.
- Saves are captured synchronously but written asynchronously. The game serialises writes through a chained promise, does not block rendering and does not save every frame.
- Autosave runs every 8 real seconds while playing, on pause, when leaving to the menu, when the page is hidden and on `pagehide`.
- `Continue` on the main menu loads the last slot. Starting a fresh chapter clears that slot first.

On resume, the game reconstructs the deterministic sector, applies persisted removals/overrides, restores the player/origin and then resumes streaming. Consumed organisms stay consumed; modified populations do not reset.

If IndexedDB is unavailable (private mode, blocked storage, Node tests), the store falls back to localStorage, then to an in-memory store. Persistence failure never interrupts gameplay.

## UI, telemetry and localization

All visible copy remains English-first with a complete Russian dictionary. The UI preserves the existing Pixi canvas, menu, chapter select, HUD, pause/settings/victory/defeat modals, sound controls and touch/keyboard input.

Changes forced by the infinite world:

- the finite “rim distance” readout is replaced by a **Sector** index plus a local biomass bar;
- the HUD sector map is a local window around the player, retains its player marker, risk colours, viewport rectangle and scanning wave, and draws the logical sector lattice only inside the HUD schematic;
- coordinates are signed global coordinates, while the physics origin remains local;
- the main menu adds **Continue** when a saved universe exists;
- the victory screen adds **Continue drifting** and raises the next milestone.

The ambient menu scene remains an authored, finite, non-interactive field behind the title screen. It is presentation, not the playable campaign world.

## Verification summary

Current checks:

- 51 deterministic unit tests: area-derived mass, spatial hash correctness, ejection equations, tangent ejection spawn, momentum conservation, absorption, multi-victim feeding, player absorption-feedback gating, inertia, speed ceilings, debug-flow override, infinite campaign density, deterministic sector regeneration, mass hierarchy tail, growth unlocks, floating-origin geometry, streaming bounds, wide-viewport physics-bubble regression, full-screen planet streaming at mass 17,000, consumed-sector persistence after unload/revisit, save/load round-trip, continuous camera, framing scale, internal shader detail, deterministic planetary feature identity/weights/size gating, feature stability across sector unload and save/continue, sphere silhouette coverage, milestone continuation, Zen respawn, ambient scene, settings/progress and bilingual dictionary parity.
- A hardware-GPU probe at mass 200 on a 1920×1080 viewport showed that the actual cliff was simulation scope, not the planet shader: the old viewport-driven logic promoted 25 sectors to full physics. Capping the active bubble by the player's physical radius reduced resident bodies from about 4,600 to about 2,400 and active sectors from 25 to 9; an uncapped 2×-flow stress run rose from roughly 48 fps to roughly 776 fps on an RTX 5080.
- At mass 17,000 in a 1440×900 view, the old fixed near ring left only a small 5×5 square of detailed planets. The view-following render ring now loads 13×13 sectors (169 sectors, about 17,000 bodies, ~6,600 visible) while the active physics bubble stays at 9 sectors. Every visible planet above the sub-pixel threshold is a full shader mesh (about 3,300 meshes, zero planet sprites); a 3-second run measured about 117 fps on an RTX 5080 and about 100 fps on the integrated AMD Radeon.
- Those hardware FPS and sector-count probes predate the 2× gameplay framing multiplier. The closer view covers a quarter of the world area at a given mass and therefore requests a smaller view-following ring (about 7×7 around mass 17,000 at 1440×900), while the physics bubble and render LOD rules are unchanged. No new hardware FPS claim is made for this visual pass; the software-rendered browser smoke is a correctness check, not a benchmark.
- browser smoke: described at the top of this file. It uses the production `dist/` build and Chrome/Edge; headless software WebGL is sufficient for correctness checks, not a hardware benchmark.
- production build: `npm run build` with Vite 8.4.6 and PixiJS 8.24.0.

## Known limitations and trade-offs

- The inline active physics bubble is bounded (normally 3×3 sectors, at most 5×5 when the player's own radius spans sectors). The render ring follows the view up to 17×17 sectors; beyond that, distant populations are visually aggregated, not interactively simulated. Bodies become fully physical again as the active bubble reaches them.
- Only a small minority of organisms are active hunters. The ecology is intentionally lightweight, not a full population genetics or fluid simulation.
- Bounded primary production restores small life slowly; it does not replace consumed giant biomass one-for-one. A region can remain visibly depleted for a long time.
- The heavy apex tail can produce enormous physical radii. Those organisms are real physical bodies, so they can dominate a local view and collision queries; the large-body collision path keeps this bounded algorithmically, not by capping mass.
- The development autopilot in `scripts/playthrough.mjs` predates the living hunter ecology and is not a calibrated completion test for the infinite campaign; it is retained as a rough exploratory pilot, not part of `npm test`.
- A save slot loads sector overlays needed for resume and the manager's resident window is bounded in memory. A very long-lived save may contain many modified distant sectors; only the compact records are stored, not live `Body` objects.
- The decorative background parallax eventually reaches float precision limits at fantastically large global distances. The physics coordinate path is unaffected because of the floating origin.
- Browser verification runs on headless SwiftShader in CI-like environments. Real-device feel and GPU frame rate still deserve a manual pass on ordinary desktop hardware.
