<div align="center">
  <img src="public/favicon.svg" width="88" height="88" alt="PHOSMA">
  <h1>PHOSMA</h1>
  <p><em>A slow drift through living light.</em></p>
  <p>A calm cosmic game about mass, inertia and patient growth in an endless living universe.</p>
  <p>
    <a href="https://neuromask.github.io/phosma/"><img src="https://img.shields.io/badge/PLAY%20ONLINE-49c9ff?style=for-the-badge&logo=githubpages&logoColor=071a2b" alt="Play online"></a>
    <a href="architecture/README.md"><img src="https://img.shields.io/badge/ARCHITECTURE-8ce8ff?style=for-the-badge&logo=readme&logoColor=071a2b" alt="Architecture"></a>
    <img src="https://img.shields.io/badge/INFINITE-WORLD-8ff1d2?style=for-the-badge" alt="Infinite world">
  </p>
  <sub>Browser · no install · mouse or touch</sub>
</div>

<br>

<a href="https://neuromask.github.io/phosma/">
  <img src="artifacts/menu.png" alt="PHOSMA — main menu" width="100%">
</a>
<p align="center"><sub>One click to play — settings, progress and the universe itself are saved right in your browser.</sub></p>

## What is PHOSMA?

You are a luminous organism in an immense, procedurally generated 2D universe where everything is made of mass. There are no walls, no outer rim and no final map. The world streams in deterministic sectors as you travel, keeping a dense local ecosystem around you while remembering what you consumed and where you have been.

Eject mass to move, absorb those smaller than you and keep your distance from those that are larger. Every absorption changes your velocity, size and appetite. A mistake costs mass; patience opens new scales — from microscopic shoals and medium gardens to leviathans, giants and colossi that were practically invisible when you began.

<a href="https://neuromask.github.io/phosma/"><img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20NOW-49c9ff?style=for-the-badge&logo=githubpages&logoColor=071a2b" alt="Play now"></a>

## Why it's worth a look

- 🌌 **No borders, no loading screens.** The old finite arenas are gone. The player travels through an effectively infinite 2D coordinate space; deterministic 2048-unit sectors are generated incrementally ahead of movement and promoted without a visible grid or transition.
- 🫧 **Dense at every scale.** The opening screen holds roughly 23–30 organisms, most of them edible, with a denser local ring around them. Every sector contains clustered micro-life, shoals, medium gardens, large territories and — with increasing rarity — huge, giant, colossal and heavier-than-colossal habitats, each carrying its own satellites.
- ⚖️ **Real mass hierarchy.** Mass is area and radius always follows `r = sqrt(m / (π × density))`. The ecology runs from micro organisms at `0.01–0.1×` the starting mass through giants at `80–200×` and colossi at `500–2000×`, then continues through a heavy Pareto tail with no fixed final mass class. Giants are not enlarged sprites: their collision radius, momentum and absorption are physical.
- 🚀 **Movement is earned.** A small cell accelerates slowly and pays dearly for every pulse. As you grow, so do the mass per ejection and the absolute kick, while inertia lets you coast. Growth never gives free velocity or a higher speed ceiling. Ejected droplets peel off tangent to the player's shrunken surface, so each pulse reads as leaving the body itself instead of the shockwave edge.
- 🧭 **Milestones, not an ending.** Campaign objectives are chapters in the same living universe. Reaching one unlocks the next, and **Continue drifting** raises a new goal while keeping your ecosystem alive. Zen has no goal at all.
- 🔭 **A camera for every scale.** Zoom is a continuous nonlinear function of your physical radius: it pulls back as you grow and pushes in as you shrink, with no fixed zoom levels. Every planet visible above the sub-pixel threshold is a full volumetric shader mesh; distant populations are represented by a soft aggregated haze. The physics bubble follows the player's actual body while the nearby render ring follows the visible view, so a wide screen or a huge mass never leaves a small square of planets surrounded by emptiness.
- 🪐 **Every larger planet has a story.** Medium planets and upward receive exactly one deterministic identity — a tilted ring system, a slow cyclonic storm, layered atmosphere, flowing gas belts or a two-layer Earth-like ozone envelope. Planets stay self-luminous with no dark cast shadow, brightness and saturation vary deterministically so some stay vivid while others are quieter, atmospheric halos drift faster and more visibly, and detail scales with size and zoom. Additive halos never darken the sky, ejection rings render behind bodies so expelled mass remains visible, and pulse feedback scales with the player so the release burst stays readable from the first drift to five-digit mass. The assignment stays stable across travel, reloads and refreshes; the player keeps its own appearance.
- 🌌 **A sky with several kinds of galaxies.** The procedural backdrop mixes face-on spirals, Milky-Way-like barred spirals, smooth ellipticals, irregular star-forming clumps and ring/lenticular galaxies across three parallax depth layers.
- 💾 **The universe remembers.** Player state, seed, origin, consumed organisms and modified sectors are saved asynchronously to IndexedDB. Close the browser and choose **Continue** to return to the same drift.
- 🛰 **A cockpit without clutter.** Live telemetry shows global coordinates, a local sector map, sector index, local biomass, velocity, mass, radius, ecosystem counts, flow and time adrift. There is no “distance to rim” because there is no rim.
- 🎧 **A cosmos that sounds alive.** Quiet procedural ambience, absorption chimes, pentatonic ejection droplets and dedicated themes for growth, victory and return. Everything is generated in the browser — no audio files. Absorption sound, halo rings and feeding streams appear only for meals at least 20% of the player's radius; smaller prey is still absorbed physically but stays silent.

## Take a closer look

<table>
  <tr>
    <td width="50%" valign="top"><img src="artifacts/gameplay.png" width="100%" alt="PHOSMA opening ecosystem"><br><sub><b>An opening field.</b> Dense micro-life, a huge neighbour to avoid and a local sector map that scrolls with you.</sub></td>
    <td width="50%" valign="top"><img src="artifacts/infinite-scale.png" width="100%" alt="Zoomed-out infinite ecosystem"><br><sub><b>Further out.</b> The continuous camera reveals more sectors; small populations become luminous aggregation while real bodies remain physical near the player.</sub></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="artifacts/ejection.png" width="100%" alt="Ejecting mass and recoiling"><br><sub><b>Drop by drop.</b> Ejected mass flies toward the aim while you recoil the other way. Every droplet stays a real physical body.</sub></td>
    <td width="50%" valign="top"><img src="artifacts/zen.png" width="100%" alt="Zen mode"><br><sub><b>Zen.</b> An endless drift with no milestone — simply breathe, grow and explore.</sub></td>
  </tr>
  <tr>
    <td colspan="2" valign="top"><img src="artifacts/mass-17000.png" width="100%" alt="PHOSMA at mass 17,000"><br><sub><b>Mass 17,000.</b> The view ring streams planets edge to edge while the physics bubble stays small. Every visible planet is a full volumetric shader mesh; only sub-pixel populations become aggregate haze.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="artifacts/mobile-game.png" width="300" alt="PHOSMA on a phone">
  <br><sub>On a phone it is the same universe, the same cockpit and touch controls.</sub>
</p>

## How to play

| Action | Control |
|---|---|
| Move | Point at a spot and hold — ejected mass flies toward it while you recoil the opposite way |
| Change time flow | `Q` / `E` or the `−` / `+` buttons in telemetry (starts at normal `1×`; slow `0.1×` to accelerated `2.0×`) |
| Pause | `Space` or the pause button |
| Collapse / expand telemetry | Arrow in the top-right panel header |
| Change thrust direction | Settings → Normal / Inverted |
| Return to your last universe | Continue on the main menu |

**The main rule:** you can absorb only organisms clearly smaller than you — with an 8% radius advantage. Anything larger may eat you. You can drain several small neighbours at once while a meal is already in progress.

On mobile, point with your finger and hold; the telemetry panel starts collapsed to keep your view clear.

## Worlds and goals

| Chapter | Your mass | First milestone | Character |
|---|---:|---:|---|
| **First Drift** | 20 | 260 | A dense nursery, the first gardens and a huge neighbour to read from a distance |
| **Inertia** | 22 | 900 | Room to coast, larger territories and a wider range of feeding clusters |
| **Predator and Prey** | 25 | 3 000 | Hunting giants inside ecosystems of their own |
| **Zen** | 18 | no goal | Endless drift, growth and automatic return after a mistake |

After a milestone, **Continue drifting** raises the next target and keeps the same universe, origin and consumed sectors alive. The campaign therefore never imposes a final player mass.

The organism scale is continuous: `micro 0.01–0.1× → tiny 0.1–0.3× → small 0.3–0.7× → medium 0.8–1.5× → large 3–8× → huge 15–40× → giant 80–200× → colossal 500–2000×`, followed by a heavy-tailed population of still larger organisms. The same organism can be lethal at the start of a chapter and become fair prey later.

## Run it locally

You need Node.js `20.19+` or `22.12+` and a browser with WebGL 2.

```bash
git clone https://github.com/neuromask/phosma.git
cd phosma
npm ci
npm run dev
```

Production build:

```bash
npm run build
npm run preview
```

The build uses relative asset paths and is automatically published to GitHub Pages on every push to `main`.

## Under the hood

PHOSMA is built on **PixiJS 8** and **WebGL 2** with custom GLSL shaders for its volumetric spheres, procedural nebulae, layered stars and mixed galaxy morphologies. Movement, collisions, absorption, ecology, sector streaming and world generation are pure JavaScript; sound is synthesized through the Web Audio API. There are no external image, font or audio assets.

[![Architecture docs](https://img.shields.io/badge/ARCHITECTURE%20%26%20TECHNICAL%20REFERENCE-8ce8ff?style=for-the-badge&logo=readme&logoColor=071a2b)](architecture/README.md)

The [architecture docs](architecture/README.md) cover the deterministic sector grammar, streaming lifecycle, render/physics LOD, floating origin, mass hierarchy, ecology, regeneration and persistence. In short:

- **51** deterministic unit tests cover physics, tangent ejection spawn, sector generation, scale, streaming, persistence, camera, Zen, localization, UI state, planetary feature identity through unload and save/continue, screen gating, sphere silhouette coverage, absorption-feedback gating, debug-flow override, the wide-viewport physics-bubble regression and full-screen planet streaming at mass 17,000;
- a browser smoke test covers menu, campaign, ejection, pause/settings, EN/RU switching, save → reload → continue, victory continuation, Zen respawn and mobile touch;
- source: [github.com/neuromask/phosma](https://github.com/neuromask/phosma);
- play: [neuromask.github.io/phosma](https://neuromask.github.io/phosma/).

---

<p align="center">
  <a href="https://github.com/neuromask/phosma">GitHub</a> · <a href="https://t.me/neuromask">neuromask</a> · © 2027
</p>
<p align="center"><sub>An infinite living universe. Made with love for slow games and the big quiet spaces where life can grow.</sub></p>
