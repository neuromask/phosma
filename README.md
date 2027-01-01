<div align="center">
  <img src="public/favicon.svg" width="88" height="88" alt="PHOSMA">
  <h1>PHOSMA</h1>
  <p><em>A slow drift through living light.</em></p>
  <p>A calm cosmic game about mass, inertia and patient growth.</p>
  <p>
    <a href="https://neuromask.github.io/phosma/"><img src="https://img.shields.io/badge/PLAY%20ONLINE-49c9ff?style=for-the-badge&logo=githubpages&logoColor=071a2b" alt="Play online"></a>
    <a href="architecture/README.md"><img src="https://img.shields.io/badge/ARCHITECTURE-8ce8ff?style=for-the-badge&logo=readme&logoColor=071a2b" alt="Architecture"></a>
    <img src="https://img.shields.io/badge/STAGE%20I-PLAYABLE-ffd08a?style=for-the-badge" alt="Stage I">
  </p>
  <sub>Browser · no install · mouse or touch</sub>
</div>

<br>

<a href="https://neuromask.github.io/phosma/">
  <img src="artifacts/menu.png" alt="PHOSMA — main menu" width="100%">
</a>
<p align="center"><sub>One click to play — settings and progress are saved right in your browser.</sub></p>

## What is PHOSMA?

You are a luminous sphere in an immense world where everything is made of mass. No weapons, no timers, no rush: just you, a living ecosystem and a choice — spend a part of yourself to move toward the light, or wait for it to come to you.

Eject mass to move, absorb those smaller than you and keep your distance from those that are larger. Every absorption changes your velocity, size and appetite. A mistake costs mass; patience opens new worlds.

<a href="https://neuromask.github.io/phosma/"><img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20NOW-49c9ff?style=for-the-badge&logoColor=071a2b" alt="Play now"></a>

## Why it's worth a look

- 🫧 **Living food, not empty dots.** Every world is packed with shoals of microspheres, small cells, medium hosts, large wanderers, huge leviathans and true giants. The first screen already holds 28–34 neighbours, and most of them are edible from the very first seconds.
- ⚖️ **Physics you can see.** Mass is area; radius grows with the square root of mass, and absorption transfers momentum. A giant 80–200× heavier than your starting cell is genuinely enormous — no sprite-swapping tricks.
- 🚀 **Movement is earned.** A small cell accelerates slowly and pays dearly for every pulse. As you grow, so do the mass per ejection and the absolute kick, while inertia lets you coast for a long time. Growth never gives free velocity — or a higher speed ceiling.
- 🧭 **Progress you can taste.** First come microspheres and small cells; then medium, large, huge and finally giants. Each chapter's goal is not merely “get bigger” — it is reaching a new link in the food chain.
- 🛰 **A cockpit without clutter.** The top-right telemetry panel shows speed, mass, distance to the world edge and a live sector map. It folds away with one arrow and never covers the action.
- 🎧 **A cosmos that sounds alive.** Quiet procedural ambience, absorption chimes, pentatonic ejection droplets and dedicated themes for growth, victory and return. Everything is generated in the browser — no audio files.

## Take a closer look

<table>
  <tr>
    <td width="50%" valign="top"><img src="artifacts/ejection.png" width="100%" alt="Ejecting mass and absorbing prey"><br><sub><b>Drop by drop.</b> Ejected mass flies toward your aim while you recoil the other way.</sub></td>
    <td width="50%" valign="top"><img src="artifacts/boundary-bottom.png" width="100%" alt="The glowing galactic rim"><br><sub><b>A living galactic rim.</b> The edge of the world glows with nebulae and stardust.</sub></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="artifacts/zen.png" width="100%" alt="Zen mode"><br><sub><b>Zen.</b> An endless drift with no mandatory goal — simply breathe and grow.</sub></td>
    <td width="50%" valign="top"><img src="artifacts/levels.png" width="100%" alt="Campaign chapter selection"><br><sub><b>Three campaign chapters.</b> First Drift, Inertia and Predator and Prey, each with its own world and goals.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="artifacts/mobile-game.png" width="300" alt="PHOSMA on a phone">
  <br><sub>On a phone it is the same world, the same cockpit and touch controls.</sub>
</p>

## How to play

| Action | Control |
|---|---|
| Move | Point at a spot and hold — ejected mass flies toward it while you recoil the opposite way |
| Change time flow | `Q` / `E` or the `−` / `+` buttons in telemetry (slow `0.1×` to accelerated `2.0×`) |
| Pause | `Space` or the pause button |
| Collapse / expand telemetry | Arrow in the top-right panel header |
| Change thrust direction | Settings → Normal / Inverted |

**The main rule:** you can absorb only organisms clearly smaller than you — with an 8% radius advantage. Anything larger may eat you. You can drain several small neighbours at once while a meal is already in progress.

On mobile, point with your finger and hold; the telemetry panel starts collapsed to keep your view clear.

## Worlds and goals

| Chapter | World | Your mass | Character |
|---|---|---:|---|
| **First Drift** | 33,000 × 17,500 | 20 → 260 | First microspheres, dense shoals and the first large targets |
| **Inertia** | 36,500 × 19,500 | 22 → 900 | Room to coast, huge leviathans and patience |
| **Predator and Prey** | 40,000 × 21,000 | 25 → 3,000 | Hunting giants in ecosystems of their own |
| **Zen** | 16,000 × 10,000 | no goal | Endless drift, growth and automatic return after a mistake |

The life scale runs from **microspheres at 0.1–0.3×** the player's mass up to **giants at 80–200×**: `microspheres → small → medium → large → huge → giants`. The same organism can be lethal at the start of a chapter and become fair prey after a few good meals.

## Run it locally

You will need Node.js 20.19+ or 22.12+ and a browser with WebGL 2.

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

PHOSMA is built on **PixiJS 8** and **WebGL 2** with custom GLSL shaders for its volumetric spheres, procedural nebulae, stars and galaxies. Movement, collisions, absorption and world generation are pure JavaScript; sound is synthesized through the Web Audio API. There are no external image, font or audio assets.

[![Architecture docs](https://img.shields.io/badge/ARCHITECTURE%20%26%20TECHNICAL%20REFERENCE-8ce8ff?style=for-the-badge&logo=readme&logoColor=071a2b)](architecture/README.md)

The [architecture docs](architecture/README.md) cover the physics formulas, world structure, mass classes, ecosystem generation, camera parameters and verification reports. In short:

- **32** deterministic unit tests;
- a deterministic movement probe measures recoil, coasting, drift and mass cost per journey;
- a browser smoke test covers desktop and mobile;
- source: [github.com/neuromask/phosma](https://github.com/neuromask/phosma);
- play: [neuromask.github.io/phosma](https://neuromask.github.io/phosma/).

---

<p align="center">
  <a href="https://github.com/neuromask/phosma">GitHub</a> · <a href="https://t.me/neuromask">neuromask</a> · © 2027
</p>
<p align="center"><sub>Stage I — a playable MVP. Made with love for slow games and the big quiet spaces where life can grow.</sub></p>
