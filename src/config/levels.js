/**
 * Campaign metadata. Each chapter is a milestone in the same infinite,
 * procedurally generated universe: it contributes a run seed, a starting mass
 * and a first growth target. The old hand-authored finite arenas have been
 * replaced by deterministic sectors (see src/world/SectorGenerator.js).
 */

export const CAMPAIGN_LEVELS = Object.freeze([
  {
    id: 'first-drift',
    seed: 0x51f7a11,
    nameKey: 'level.1.name',
    descriptionKey: 'level.1.description',
    objectiveKey: 'level.1.objective',
    tutorialKey: 'level.1.tutorial',
    accent: '#ffd08a',
    player: { mass: 20 },
    targetMass: 260,
  },
  {
    id: 'inertia',
    seed: 0x1a2e17,
    nameKey: 'level.2.name',
    descriptionKey: 'level.2.description',
    objectiveKey: 'level.2.objective',
    tutorialKey: 'level.2.tutorial',
    accent: '#8ce8ff',
    player: { mass: 22 },
    targetMass: 900,
  },
  {
    id: 'predator-and-prey',
    seed: 0x9e3779b9,
    nameKey: 'level.3.name',
    descriptionKey: 'level.3.description',
    objectiveKey: 'level.3.objective',
    tutorialKey: 'level.3.tutorial',
    accent: '#ff9cba',
    player: { mass: 25 },
    targetMass: 3000,
  },
]);

/**
 * The title screen remains a hand-authored, non-interactive constellation.
 * It is presentation only; the playable modes use the infinite sector world.
 */
export const AMBIENT_SCENE = Object.freeze({
  seed: 0xa113c0de,
  world: { width: 5200, height: 3200 },
  separation: 30,
  clusters: [
    {
      id: 'inner-bloom',
      center: [0.5, 0.5],
      rx: 520,
      ry: 340,
      count: 12,
      mass: [3.5, 17],
      speeds: [20, 30],
      colors: [4, 1, 0, 1, 4],
      role: 'drift',
    },
    {
      id: 'left-amber',
      center: [0.31, 0.56],
      rx: 350,
      ry: 310,
      count: 7,
      mass: [1.2, 7],
      speeds: [22, 32],
      colors: [0, 1, 0],
      role: 'drift',
    },
    {
      id: 'right-lapis',
      center: [0.69, 0.43],
      rx: 350,
      ry: 300,
      count: 7,
      mass: [2, 11],
      speeds: [21, 32],
      colors: [4, 1, 4],
      role: 'wanderer',
    },
    {
      id: 'high-violet',
      center: [0.56, 0.25],
      rx: 400,
      ry: 240,
      count: 5,
      mass: [14, 30],
      speeds: [20, 28],
      colors: [3, 2],
      role: 'wanderer',
    },
    {
      id: 'low-jade',
      center: [0.4, 0.76],
      rx: 420,
      ry: 220,
      count: 5,
      mass: [6, 18],
      speeds: [20, 28],
      colors: [1, 4],
      role: 'wanderer',
    },
    {
      id: 'far-giants',
      center: [0.82, 0.72],
      rx: 300,
      ry: 220,
      count: 4,
      mass: [38, 72],
      speeds: [18, 25],
      colors: [2, 3],
      role: 'hunter',
    },
  ],
});
