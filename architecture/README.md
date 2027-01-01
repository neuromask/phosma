# PHOSMA — Architecture & Technical Reference

This is the engineering companion to the player-facing landing page: physics, generation, architecture, balance and verification details for **Stage I** of PHOSMA. The playable landing page lives in [../README.md](../README.md); the game is available at [neuromask.github.io/phosma](https://neuromask.github.io/phosma/).

**A slow drift through living light.** PHOSMA is a calm, strictly two-dimensional cosmic cell game. You are a luminous biological sphere in a large, densely populated world: eject a little of your own mass to move, absorb smaller organisms, and give larger ones a wide berth.

This repository contains the **Stage I: complete playable 2D MVP** from the technical specification. It is a brand-new project: no Three.js, no 3D physics and no reused rendering architecture.


## Run it

Requirements: Node.js `20.19+` or `22.12+`, npm, and a current browser with WebGL 2.

```bash
npm install
npm run dev
```

Vite prints the local development URL (default `http://127.0.0.1:5173`).

```bash
npm run build
npm run preview
```

The production site is written to `dist/` and uses relative asset paths, so it can be served from any static host or subdirectory. `npm run preview` serves that build locally (default `http://127.0.0.1:4173`).

## How to play

- **Mouse / pen:** move the pointer to aim; press or hold to eject mass. The ejected spray flies toward the pointer and you recoil the other way. Release to stop repeating.
- **Touch:** press and hold on the playfield. A quick tap releases one pulse.
- **Change direction in the settings:** *Normal* sends mass toward the pointer; *Inverted* sends it away, so you are pushed toward the pointer instead.
- **Q / E:** step simulation speed down or up through `0.1×`, `0.25×`, `0.5×`, `0.75×`, `1.0×`, `1.5×`, `2.0×`. The default is `0.5×` and changes ease smoothly in real time. Slow time is for precise manoeuvres, `1.0×` is ordinary flow and `1.5–2.0×` is accelerated time for long inertial waits.
- **Space / P:** pause or resume. **R:** restart. **Escape:** pause / resume, or step back through menus.
- On-screen `−` and `+` buttons make the speed control available on touch screens too.

Absorb only spheres that are clearly smaller than you: a larger body needs at least an **8% radius advantage** to begin absorption, otherwise the two bodies softly bounce. During absorption the victim shrinks, the predator grows and both are held in contact until the transfer finishes. A sphere that is even slightly too large for you is dangerous if it touches you.

## What is in Stage I

- Three playable, hand-authored campaign chapters: **First Drift**, **Inertia**, **Predator and Prey**. Each is a **dense layered food web**: a plankton/small nursery around the start, medium hosts with small satellites, gardens around large organisms, huge-leviathan fields and giants that each carry their own miniature ecosystem. Worlds are about **24, 27 and 29 viewport widths** across at the 1440×900 reference view (the world dimensions themselves are unchanged from the previous pass).
- **196, 263 and 294 bodies** respectively including the player — **195, 262 and 293 surrounding organisms**. On the first 1440×900 screen there are **34 / 28 / 34** surrounding bodies, of which **31 / 26 / 31 are already edible**; one larger neighbour is deliberately visible to avoid. Within a radius of 1000 units — roughly 2.1 screen areas — there are **49 / 48 / 51** organisms. Microspheres and small cells dominate the opening, forming dense shoals with real gaps between them, while every larger tier has its own host-centred cluster rather than being spread evenly.
- **Zen mode:** a large seeded field that opens with 104 organisms and gradually settles around 114, with a hard cap of 124. Distant free organisms are cleaned up as you explore, nearby regions are repopulated one body at a time, and being absorbed respawns you into a safe pocket without resetting the ecosystem.
- Custom two-dimensional physics with a fixed **1/120 s** step, accumulator, clamped frame delta, spatial-hash broad phase, soft collisions and momentum-conserving mass transfer.
- Momentum-preserving mass ejection (see equations below), re-absorbable ejected droplets, and soft but persistent absorption bonds. **The player can hold several bonds at once while feeding**, draining every victim in contact instead of leaving the next one to bounce away.
- True 2D camera with real-time smoothing, velocity look-ahead, **radius-driven nonlinear growth zoom**, screen-to-world conversion, mouse/pen/touch input and responsive desktop/mobile layouts.
- PixiJS 8 WebGL renderer using a custom GLSL ES 3.00 sphere shader: procedural internal plasma, upper-left key light, soft internal shading, glossy highlights, Fresnel-like rim light, a slow membrane pulse, warm player nucleus and a breathing halo rendered in the same draw call. No flat placeholder circles.
- Procedural cosmos with real depth layers: **six star fields** at different scales (28 to 132 cells across the view), **three nebula layers** (far wide clouds, the main domain-warped indigo/teal/amber/violet body and near luminous veils/filaments) and **three sparse galaxy planes**. Every layer carries a different share of camera travel — from 2.2% for the farthest stars to 30% for the nearest, 3% to 17.5% for the nebulae and 4% to 15.5% for the galaxies — plus its own slow drift, so ordinary movement produces visible parallax while the field still breathes calmly when standing still. Galaxies are procedural tilted spirals with a soft warm or cool bulge, wound arms, a dust lane, clump noise and far/mid/near depth placement; they are deliberately kept low-contrast so they enrich the sky without competing with gameplay. The old large blurred dust/bokeh discs are removed. When you approach a campaign or Zen world edge, it becomes a living galactic rim: slow luminous cloud tides, a soft blue-violet seam, warm seams woven through darker folds and embedded star dust. The rim is mapped in 2D world coordinates with the correct Y direction, so it appears on the edge actually approached — including the bottom edge. There is no flat arena line or box; gameplay containment remains the gentle inward bias described below.
- Pooled additive effects: directional ejection jets, transient pulse rings (never a permanent outline), a subtle player wake, absorption energy streams, completion blooms, victory/defeat/respawn bursts, plus small sharp-drifting starlight motes. Large blurred bokeh discs are intentionally not emitted; the background stays clean so the living spheres remain the visual focus.
- Main menu over a living ambient field, level selection, HUD, pause, victory, defeat, retry, settings and a live EN/RU switch.
- **Live telemetry panel**, docked in the top-right corner: a **live sector map**, world X/Y coordinates, velocity with a live bar and VX/VY vector, radius, ecosystem count, absorbed count, active droplets, rim distance with a proximity bar, drift time and flow scale. The **mass readout and all gameplay controls** (time-flow −/+, pause) live inside this panel; the old top-right cluster was removed. The sector map is drawn into a small HUD canvas and shows world bounds, the current camera viewport, organisms colour-coded by role (amber/jade/lapis food dots, muted neutral bodies, glowing rose threats, pale droplets), and the player as a pulsing cyan marker with a heading line. It has a small You / Threat legend, a faint star-grid chart, corner brackets and a slow scanner wave. Because it is a true 2D schematic, the player's position always corresponds to the current world position. The rim gauge spans the whole inward approach — 0 at the centre of the shorter world axis and 1 at the boundary — so it already shows partial scale and keeps filling long before the glowing edge enters the viewport. It uses a dedicated cockpit-instrument layout (Bahnschrift labels, monospace tabular readouts, glow bars, a slow scanning line, pulsing LIVE dot and animated signal bars). Near a world edge the panel shifts its rim row and border to a warm violet glow. The header toggle retracts the body **upward** to its header bar: the chevron points up while expanded (the action is collapse upward) and points down once collapsed (the action is expand downward). Pause stays reachable in the compact header bar, immediately to the right of a sound mute toggle that mirrors the saved mute setting. The speed pill has a visible Flow title and a matching descriptive tooltip. The telemetry body never uses a scroll container: all readouts fit at supported viewports and the drawer clips content while it collapses. On mobile the panel starts collapsed just below the objective panel so it never covers it, and expands on tap. All labels and units are localized. Clicking back into the playfield returns keyboard focus to the game.
- Full English and Russian interface. English is always the fresh-install default; the browser language is never used to select it. The choice and all preferences persist in `localStorage` immediately.
- Procedural Web Audio soundscape: a slow warm pad progression with generated convolution room, sparse star chimes, glass-like absorption tones, growth swells, respawn, victory and defeat motifs. The ejection sound is now a tuned, airy droplet: a soft D-major-pentatonic pluck that shares its notes with the ambient harmony, an octave-below body, a low-passed breath and a barely-there low sine. Repeated pulses therefore sound like a quiet melodic phrase rather than a mechanical noise burst. No audio files and no audio context before a user gesture.
- A purposefully sci-fi interface typography stack: Bahnschrift / DIN Alternate / Futura / Avenir Next / Century Gothic with system sans fallbacks. The old serif Palatino direction is gone; headings are now geometric, lightly weighted and widely tracked to match the cosmic setting. No external web fonts are loaded.
- Settings for master/music/effects volume, mute, ejection direction and language. Preferences and campaign progress are stored locally.

### Stage I scope

The four special mechanics and levels 4–6 from the full specification belong to **Stage 2** and are intentionally not present: gravitational singularities, resonance spheres, energy currents and antimatter. Levels 4–6, colour-theme selection and graphics-quality presets belong to later stages as described in the brief and are not faked here. Zen mode uses the Stage I ordinary/danger-size ecology only.

## World and physics configuration

All tuning lives in [`src/config/gameConfig.js`](../src/config/gameConfig.js); campaign layouts live in [`src/config/levels.js`](../src/config/levels.js).

| Chapter | World (world units) | Viewport widths wide | Initial visible view at 1440×900 | Surrounding bodies | Start → target mass |
|---|---|---:|---:|---:|---:|
| First Drift | 33 000 × 17 500 | 24.1 | 1371 × 857 | 195 | 20 → 260 (13×) |
| Inertia | 36 500 × 19 500 | 26.6 | 1371 × 857 | 262 | 22 → 900 (41×) |
| Predator and Prey | 40 000 × 21 000 | 29.2 | 1371 × 857 | 293 | 25 → 3 000 (120×) |

Those worlds span roughly 24–29 visible widths (and 24–26 visible heights) at the reference viewport. On other aspect ratios the view is fitted by `clamp(min(width / 1180, height / 760), 0.42, 1.05)`; the camera zooms out gradually as the player grows and never pushes movement through a zoom transform.

### Dense six-tier ecosystem and camera

The six ecological mass classes are defined once in [`gameConfig.massTiers`](../src/config/gameConfig.js) as multiples of the chapter's initial player mass. Radius always follows `r = sqrt(mass / (π × density))`, so every tier difference is a real physics/collision size difference — bodies have no decorative scale multiplier.

| Tier | Mass ÷ initial mass | First Drift (M₀ = 20) | Predator and Prey (M₀ = 25) | Radius ÷ initial player radius |
|---|---:|---:|---:|---:|
| Microsphere | 0.1–0.3× | 2–6 | 2.5–7.5 | 0.32–0.55× |
| Small | 0.3–0.7× | 6–14 | 7.5–17.5 | 0.55–0.84× |
| Medium | 0.8–1.5× | 16–30 | 20–37.5 | 0.89–1.22× |
| Large | 3–8× | 60–160 | 75–200 | 1.73–2.83× |
| Huge | 15–40× | 300–800 | 375–1 000 | 3.87–6.32× |
| Giant | 80–200× | 1 600–4 000 | 2 000–5 000 | 8.94–14.14× |

Campaign zones are anchored relative to the player's start. The opening field is no longer a sparsely protected cradle: a dense plankton veil, western/eastern shoals and a southern pasture provide mostly edible microspheres and small cells, while a brown dwarf medium organism and other medium life give the player something larger to avoid immediately. The initial safety clearance is only 220 / 250 / 280 u, so larger neighbours are visible nearby but cannot start on top of the player. Further out, each medium garden centres medium hosts with small/micro shoals and a large guest; huge leviathan fields carry large/medium/small shoals; every giant territory is a complete local food web with 1 giant, 2 huge, 4 large, 6 medium, 8 small and 8 micro organisms. Giants are spread through three or four different interior regions per chapter (about 4.4–9k units from the start, not clustered at world edges).

Growth opens species step by step. In Predator and Prey at 0.9 × target mass (2700) one giant is already edible; at start none are. At 0.9 × target in Inertia (810) eleven huge organisms are edible; at start none are. In First Drift a mass of 80 already makes three large organisms edible, while the target (260) requires feeding on the large tier.

Zoom is tied to **physical radius**, not directly to mass:

```text
zoomTarget = baseZoom × (initialPlayerRadius / currentPlayerRadius) ^ 0.8
           = baseZoom × (initialMass / currentMass) ^ 0.4
```

The exponent is `camera.growthExponent = 0.8`; the floor is `minGrowthZoom = 0.05`, leaving room for giant-scale growth. At 2× player radius the view is ~1.74× wider, at 4× radius ~3.03× wider and at 10× radius ~6.31× wider. Zoom eases with `zoomRate = 1.55/s` using real frame delta only (`1 - exp(-dt × rate)`), so camera progression is smooth and completely independent of simulation `timeScale`. Ordinary rendering, collision and absorption all read the same radius and mass; camera projection never changes physics.

Key constants:

- ordinary density `0.0048` mass/u², so `r = sqrt(mass / (PI × density))` — area-based 2D mass, never 3D volume;
- fixed step `1/120 s`, frame delta clamped to `0.05 s`, at most 12 steps per frame, backlog dropped rather than spiralling;
- default time scale `0.5×`, smoothed at `4.5/s`; available range `0.1×…2.0×` (slow, normal and accelerated);
- **inertia:** player drag `0.006/s` (velocity half-life ~116 s), ordinary drift drag `0.007/s` (~99 s), ejected-droplet drag `1.1/s` (only exhaust brakes quickly). In open space a coasting organism keeps moving for well over a minute without thrust;
- **constant physical speed ceiling:** `limit = 98 world units/s` for the player, `56` for ordinary bodies and `1300` for droplets. It does not scale with mass; growth changes the ejectable mass reserve, never the ceiling or the current velocity. Squared-radius geometry already gives larger organisms their physical presence; they pay mass for every change of velocity exactly like a small cell;
- in campaign and Zen, passive organisms spawn at `initialDriftScale = 0.35` of their authored drift ranges, preserving the tier profile but making the opening calm: micro ≈`5.6–8.75 u/s`, small ≈`6.3–10.5`, medium ≈`4.2–7.7`, large ≈`2.8–4.9`, huge ≈`1.75–3.15`, giant ≈`0.7–1.23`. In every chapter the player starts at exactly `vx = vy = 0`; level layout, populations and masses are unchanged; the ambient menu uses its own authored drift;
- soft world containment: inward acceleration begins `300 u` from an edge, is capped at `72 u/s²`, and bodies are hard-clamped `36 u` outside;
- absorption radius advantage `8%`; transfer rate `2.5/s` of the victim's current mass plus `0.06/s`, finishing at `0.025 u` remaining. At `0.5×` a small meal typically takes a couple of real seconds and a very large one several;
- soft collisions use restitution `0.22` and positional correction `0.82`.
- visual budget: up to 420 pooled glow particles and 26 transient ring sprites; ambient motes emit at 9 per simulated second, flow particles at 34 per simulated second per absorption bond; the camera looks ahead by up to `0.32 s` of velocity, clamped to `110 u`, purely for composition.

### Ejection model

For player mass `M`, ejected mass `q`, old velocity `v`, relative ejection speed `u`, ejection direction `d`:

```text
v_player'   = v - (q / M) · u · d
v_particle' = v + ((M - q) / M) · u · d
```

The pulse mass now follows the mass-dependent relation in [`Movement.js`](../src/physics/Movement.js):

```text
q(M) = min( q0 × (M / M₀)^1.15 , 0.02 × M )      q0 = 0.0075 × M₀
```

At the starting mass `q = 0.15` and `u = 300 u/s`, giving `2.25 u/s` of recoil per pulse. At 4× start mass `q` rises to ~0.74 (`2.77 u/s`); at 100× it rises to ~29.9 (`4.49 u/s`), and the ejected share stays below the 2% cap throughout the giant range. Growth therefore adds a stronger absolute pulse and a larger mass reserve, but every change of velocity is still paid for with mass: reaching a given speed costs the same share `Δv / u` of the colony regardless of size. The cooldown is `0.36 s` of **simulation** time (proportional to flow): a three-second hold at `1.0×` makes nine pulses and removes roughly `6.5%` of initial mass; at `0.5×` the same real hold is only `1.5 s` of simulation and removes ~`3.7%`. A pulse is refused below mass `4.5`. Ejected droplets remain independent physical bodies with area-derived radii and drag; the hard budget of 72 live droplets only recycles the oldest free one after extremely long continuous ejection. Both ejection velocity equations above use the same `q` and `u`, so momentum is conserved exactly at every mass; mass gain never adds velocity.

### Movement economy measurements

Measured in an empty, non-absorbing world at the reference `1440×900` viewport (view width `1 371.4 u`; three viewports `4 114.3 u`) with the real simulation stack and cooldown, at normal flow `1.0×`. Reproduce with `npm run probe:movement`.

| Measurement | Before (`u = 900`) | After (`u = 300`) |
|---|---:|---:|
| Recoil from one pulse | `6.75 u/s` | `2.25 u/s` |
| Mass of one pulse | `0.15` (0.75%) | `0.15` (0.75%) |
| Coast distance 15 s after one pulse | `96.8 u` | `32.3 u` |
| Speed after 5 pulses / coast 15 s | `33.5 u/s` / `480.9 u` | `11.2 u/s` / `160.3 u` |
| Continuous hold 3 s: mass lost / distance | `6.52%` / `92.3 u` | `6.52%` / `30.8 u` |
| Continuous hold 10 s: mass lost / distance | `18.75%` / `732.3 u` | `18.75%` / `308.7 u` |
| Economical pulse + coast across 3 viewports within 120 s | `8` pulses, `5.82%` mass, `103.7 s` | `23` pulses, `15.72%` mass, `114.0 s` |
| Boost to the `98 u/s` ceiling, then coast across 3 viewports | `10.6%` mass, `50.1 s` | `29.17%` mass, `54.1 s` |
| Hold continuously until 3 viewports | `66.7%` mass | `74.68%` mass |

The economical route is the pulse + coast row: a deliberate short boost followed by a long inertial coast. It now needs **15.7%** of starting mass for three viewports, inside the 15–25% playtest target, while a full-speed boost and coast costs 29.2%. Holding the button continuously is intentionally wasteful because it keeps ejecting mass against drag. The same mass cost holds at both `0.5×` and `1.0×`: cooldown, physics and inertia all run on the simulation clock, so time manipulation changes pace, not movement economics.

### Absorption model

Overlap plus an 8% radius advantage starts a persistent bond. The player may hold several victim bonds at once (`absorbingVictimIds`); each victim still has exactly one `absorbedById`, so mass is never transferred twice. Ordinary predators keep the original single-bond feeding rhythm. Each fixed step drains every active victim with the same equation:

```text
predator.v' = (predator.m · predator.v + dm · victim.v) / (predator.m + dm)
```

`dm` is subtracted from the victim and added to the predator exactly; the victim's radius is recomputed from its new area mass. Predator and victim are tether-corrected towards a common contact distance, so a shrinking victim cannot simply drift free. At depletion the victim is removed and the predator's velocity is precisely the perfectly inelastic merge velocity of the two initial momenta. Bond links release cleanly if a body is removed.

Simultaneous player feeding works in two ways. A feeding player can start another direct bond with any free smaller organism that overlaps it. Also, when a free smaller organism touches one of the player's already bonded victims, contact with that victim's surface joins the same meal (the player must still have the 8% radius advantage over the newcomer). This "feeding-front capture" is why adjacent prey no longer rebounds off the first victim. Victims of the same predator skip collision against each other, and the feeding body is protected from becoming someone else's victim until its current meal finishes. Each bond gets its own visual absorption stream.

## Architecture

```text
src/
  main.js                  boot, WebGL 2 check, resize, ticker, fatal-context screen
  config/gameConfig.js     all physics, ejection, camera, Zen and rendering tuning
  config/levels.js         hand-authored zones for three chapters + ambient scene
  core/
    Game.js                phases, frame orchestration, input meaning, view models
    GameState.js           validated settings + progress persistence
    Simulation.js          bodies, ejection, objectives, bonds, Zen ecology/respawn
    WorldFactory.js        seeded placement inside authored cluster geometry
    random.js              deterministic PRNG helpers
  physics/
    Body.js                id, kind and state record; 2D area mass/radius
    Physics.js             fixed-step integration, bonds, collisions, hash stepping
    Forces.js              drag, speed caps, soft distant boundaries
    SpatialHash.js         uniform-grid broad phase, each pair visited once
  rendering/
    Renderer.js            render stack composition and world-container camera
    Camera2D.js            follow, growth zoom, orbit, coordinate conversion
    Background.js          fullscreen procedural cosmos
    SphereRenderer.js      pooled meshes, one shared GL program, culling
    shaders.js             GLSL ES 3.00 background and volumetric sphere shaders
    Effects.js             pooled additive particles and absorption energy streams
    colors.js              palette conversion helpers
  input/Controls.js        unified pointer/touch + keyboard intents
  audio/AudioEngine.js     procedural Web Audio music and sound effects
  localization/            en.js, ru.js and the tiny lookup/interpolation service
  ui/UIController.js       dynamically rendered, fully localized HTML interface
  styles/style.css         responsive cosmic glass interface
```

Important boundaries:

- **Physics has no PixiJS or DOM import.** It works in Node exactly as in the browser and is covered by deterministic tests.
- **Rendering never writes gameplay.** The renderer reads Body positions, radii and bond ids, and draws pools of meshes/sprites. It has no effect on simulation state.
- **Simulation emits plain events** (`ejected`, `absorbStart`, `absorbComplete`, `victory`, `playerDefeated`, `respawn`); `Game` translates them into UI, audio, effects and state changes.
- **One level description drives one simulation.** Zone data sets anchors, tier composition, factor bands, palettes and drift; the seed only jitters positions, masses inside each authored band, and headings. `WorldFactory.populateZones` converts tier factors into real simulation masses using the chapter's initial player mass.
- **One compiled sphere program.** Each pooled mesh has its own small UniformGroup, but all share one quad geometry and one `GlProgram`; there is no per-sphere filter or post-processing chain.
- **Renderer culling and pooling:** only bodies intersecting the camera rectangle own a visible mesh; particles and meshes are reused; render resolution is capped by DPR and a pixel budget.

## Verification

```bash
npm test
npm run build
npm run test:browser
npm run test:balance
npm run probe:movement
```

- `npm test` runs **32** fast in-process deterministic checks: area-derived mass, ejection equations and exact momentum transfer, a three-second normal-flow hold, release behaviour, minimum mass refusal, constant physical speed ceilings, ejected droplets feeding ordinary organisms, soft collisions, gradual absorption with momentum conservation, tether persistence, re-absorption of ejected mass, simultaneous direct multi-victim feeding, feeding-front capture through a bonded victim, inertia half-lives, spatial hash versus brute force, dense initial-screen and near-field population targets, at-rest player starts with calm scaled drift, all six mass tiers in every chapter, giant physical-radius checks, **early/late prey-tier unlock checks**, 20–30 viewport-wide worlds, radius-driven camera zoom targets (2×/4×/10× radius), slow/normal/accelerated flow presets and simulation-clock cooldown, Zen refill/cleanup/respawn, ambient scene, dictionary parity, preference persistence and progress unlocking.
- `npm run test:balance` runs a deterministic pilot through the player input path. After the movement-economy pass it completes **First Drift in 239.7 simulated seconds** (mass 261.2, 13 meals) at accelerated flow; its cautious steering is not yet calibrated for the new mass-priced approach in **Inertia** or **Predator and Prey** at the old 600/1200 s budgets. The pilot is a development balance aid, not part of the game; the movement probe above is the authoritative travel-economy measurement.
- `npm run test:browser` first needs a built `dist/`; it starts Vite's preview API on a free local port, launches locally installed Chrome/Edge via Playwright Core (or `CHROME_PATH`) and drives the production build. It checks fresh English default even under a `ru-RU` browser locale, menu → chapter selection, locked/unlocked cards, real telemetry coordinates/speed/mass, the pre-filled rim gauge, the top-right docking, a non-empty sector-map canvas (lit pixels proving the player marker, bodies and chart are actually drawn), mass and speed/pause controls living inside the panel, and the body retracting upward into its header. It also checks the sound-mute toggle (icon, label, `aria-pressed`, saved setting round-trip), the Flow title/tooltip, and that the expanded body fits its content with no scroll container. It checks the arrow logic explicitly: the computed chevron rotation points up while expanded and down once collapsed, matching the collapse-up / expand-down action and `aria-expanded`. It also asserts the collapsed drawer itself has **zero height**, so no empty bottom padding remains under the compact header. It then checks real click-to-eject and recoil, release-to-stop, pause freezing time, Q/E and on-screen speed steps, settings changes, live Russian translation, reload persistence, victory/next chapter, defeat/retry, Zen respawn and progress persistence. It also flies to the right and bottom world edges, measures screenshot luminance to ensure the galactic rim actually appears at the approached bottom edge (not mirrored to the top), then repeats mobile menu → touch tap ejection → pause at 390×844 with the telemetry starting collapsed below the objective panel. It captures review screenshots in `artifacts/` and fails on any console/page error.
- Browser smoke was run with headless Chrome and software WebGL (SwiftShader). The UI and game logic also need a quick manual pass on a hardware GPU for final feel/tuning; the project does not claim a physical-device performance benchmark.

The production build used for delivery was produced by `npm run build` into [`dist/`](../dist/) with Vite 8.4.6 and PixiJS 8.24.0 (WebGL preference, no WebGPU dependency). `package-lock.json` is committed for reproducible `npm install`/`npm ci`.

## Analytics

Production pages load **Google Tag Manager** container `GTM-TBKFJ3CC` (GTM account **Phosma**) via the snippet in [`index.html`](../index.html). The container's published version *Initial GA4 tracking for Phosma* runs the `phosma` **Google Analytics** tag on Initialization – All Pages. It is linked to the **Phosma Web** stream under the **Nuforms Design** Google Analytics account (`33566917`): measurement ID `G-SHWGD4HTNQ`, stream ID `16668947949`. The GTM snippet provides `window.dataLayer` and `gtag()`; no second direct `gtag.js` loader is added, so page views are not counted twice. Enhanced measurement is enabled on the stream.

## Known limitations (Stage I)

- Only the first three campaign chapters exist; the wider campaign and four special mechanics are Stage 2 as stated in the brief. Theme and quality selectors are Stage 3 and not present, so the Deep Ether palette and one fixed high-quality render path are used.
- The ecosystem is calm but not passive: the difficulty model is entirely size/radius and mass conservation. If the player is absorbed in a campaign chapter, that attempt ends; Zen is the mode with automatic safe respawn.
- Travel economics and initial drift are verified by the deterministic movement probe and unit tests on headless SwiftShader/Node. The cautious stage autopilot is still calibrated to the previous, much stronger recoil: it finishes First Drift but not the later chapters at the old budgets after this pass. Feel tuning (ejection speed, drift scale, cadence, target masses) is centralized in the config so it can be adjusted without touching physics code.
- The browser smoke uses installed Chrome/Edge through Playwright Core; set `CHROME_PATH` if the browser is in a non-standard location. It is a developer check and is not bundled into `dist/`.
- Audio is intentionally optional: if Web Audio is unavailable or blocked, the game continues silently. No external fonts, images or audio files are required; everything visible or audible is generated locally.
