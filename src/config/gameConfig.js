/**
 * Central tuning for PHOSMA.
 *
 * Physics values are expressed in world units and simulated seconds. The default
 * time scale of 0.5 means a body travelling at 40 u/s crosses a 1370 u viewport
 * in roughly 68 real seconds.
 */
export const GAME_CONFIG = Object.freeze({
  physics: {
    fixedStep: 1 / 120,
    maxFrameDelta: 0.05,
    maxSubStepsPerFrame: 12,
    // Chosen slightly below a "pixel" density so cells read as generous,
    // luminous bodies on a 1370 u wide view without changing mass ratios.
    density: 0.0048,
    worldPadding: 36,
    spatialHash: {
      // Large cells keep broad-phase searches cheap now that giant radii
      // reach several hundred world units.
      cellSize: 512,
    },
    absorption: {
      radiusAdvantage: 0.08,
      rate: 2.5,
      minFlow: 0.06,
      contactFactor: 0.78,
      completionEpsilon: 0.025,
    },
    collision: {
      restitution: 0.22,
      positionCorrection: 0.82,
      slop: 0.1,
    },
    drag: {
      // Deep-space coasting: velocity has a ~99–116 s half-life for player
      // and ordinary organisms. Only ejected droplets brake quickly.
      player: 0.006,
      ordinary: 0.007,
      ejected: 1.1,
    },
    // Authored level drift ranges are scaled at spawn so passive organisms
    // open calmly. Positions, populations, masses and tier ratios stay intact.
    initialDriftScale: 0.35,
    // Physical speed ceilings are constant. Growth changes the mass available
    // for ejection, not the ceiling and never the current velocity.
    softBounds: {
      margin: 300,
      strength: 46,
      maxAcceleration: 72,
    },
    speedLimits: {
      player: 98,
      ordinary: 56,
      ejected: 1300,
    },
  },

  ejection: {
    cooldown: 0.36,
    // q(M) = min(q0 * (M / M0)^massExponent, maxFraction * M), where
    // q0 = referenceMass * baseFraction. At the starting mass this is 0.15
    // mass and 2.25 u/s of recoil. Absolute pulse mass rises with growth,
    // but the player always pays mass for momentum: larger cells can make
    // more substantial manoeuvres from their reserve, never gain free speed.
    baseFraction: 0.0075,
    massExponent: 1.15,
    maxFraction: 0.02,
    minMass: 0.1,
    minPlayerMass: 4.5,
    relativeSpeed: 300,
    maxEjectedParticles: 72,
  },

  // Ecosystem mass tiers, expressed as multiples of the initial player mass.
  // Radius follows sqrt(mass), so these factors already produce real size
  // differences (sqrt(80) ≈ 8.9x radius for the first giants, up to 14.1x).
  massTiers: {
    micro: [0.1, 0.3],
    small: [0.3, 0.7],
    medium: [0.8, 1.5],
    large: [3, 8],
    huge: [15, 40],
    giant: [80, 200],
  },

  timeScale: {
    min: 0.1,
    max: 2.0,
    default: 0.5,
    presets: [0.1, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0],
    smoothingRate: 4.5,
  },

  camera: {
    followRate: 3.1,
    zoomRate: 1.55,
    lookAhead: 0.32,
    lookAheadLimit: 110,
    baseWidth: 1180,
    baseHeight: 760,
    minBaseZoom: 0.42,
    maxBaseZoom: 1.05,
    // zoom = baseZoom * (initialRadius / currentRadius) ^ growthExponent.
    // 0.8 gives ~1.74x wider view at 2x radius, 3.03x at 4x radius and
    // 6.31x at 10x radius. The floor leaves headroom for giants.
    growthExponent: 0.8,
    minGrowthZoom: 0.05,
    orbitOffsetX: 0.11,
    orbitOffsetY: 0.1,
  },

  ambient: {
    timeScale: 0.42,
    count: 40,
  },

  zen: {
    worldWidth: 16000,
    worldHeight: 10000,
    initialPopulation: 104,
    targetPopulation: 114,
    minPopulation: 96,
    hardCap: 124,
    startMass: 18,
    initialRadiusMin: 170,
    initialRadiusMax: 2450,
    spawnRadiusMin: 1300,
    spawnRadiusMax: 2600,
    dangerousSpawnRadiusMin: 1550,
    cleanupDistance: 3900,
    spawnInterval: 0.62,
    lowPopulationThreshold: 92,
    lowPopulationMultiplier: 0.55,
    separation: 24,
  },

  storage: {
    settingsKey: 'phosma.settings.v1',
    progressKey: 'phosma.progress.v1',
  },

  rendering: {
    maxDpr: 2,
    pixelBudget: 4_200_000,
    sphereExtent: 1.85,
    maxParticles: 420,
    maxRings: 26,
    flowRate: 34,
    trailInterval: 0.06,
    trailLifetime: 0.55,
    ambientMoteRate: 9,
    ambientMoteLifeMin: 4.5,
    ambientMoteLifeMax: 8.5,
    ambientMoteRadiusMin: 90,
    ambientMoteRadiusMax: 720,
    ejectedHaloBoost: 1.35,
  },
});

export const DEFAULT_SETTINGS = Object.freeze({
  language: 'en',
  masterVolume: 0.78,
  musicVolume: 0.55,
  sfxVolume: 0.7,
  muted: false,
  invertAim: false,
});

export const DEFAULT_PROGRESS = Object.freeze({
  unlocked: 1,
  completed: [],
  best: {},
});

export const PALETTE = Object.freeze([
  {
    name: 'amber',
    core: '#fff3c7',
    mid: '#ffb35a',
    edge: '#6f2d25',
    rim: '#ffd393',
    glow: '#ff9a45',
  },
  {
    name: 'jade',
    core: '#ecffe4',
    mid: '#6ee6ab',
    edge: '#0b4647',
    rim: '#9bffe4',
    glow: '#3fdab3',
  },
  {
    name: 'rose',
    core: '#ffe2e9',
    mid: '#df638c',
    edge: '#421431',
    rim: '#ff9bb9',
    glow: '#e44c91',
  },
  {
    name: 'violet',
    core: '#f1e2ff',
    mid: '#9d76f4',
    edge: '#26154e',
    rim: '#c5a8ff',
    glow: '#8760f0',
  },
  {
    name: 'lapis',
    core: '#e2faff',
    mid: '#57b8ef',
    edge: '#0b355c',
    rim: '#9ce5ff',
    glow: '#3d9fe8',
  },
]);

export const PLAYER_PALETTE = Object.freeze({
  name: 'phosma',
  core: '#ffffff',
  mid: '#7af1ff',
  edge: '#0a456f',
  rim: '#c1fdff',
  glow: '#53d9ff',
});
