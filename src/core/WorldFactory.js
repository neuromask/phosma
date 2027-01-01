import {
  AMBIENT_SCENE,
  CAMPAIGN_LEVELS,
} from '../config/levels.js';
import { GAME_CONFIG } from '../config/gameConfig.js';
import { radiusForMass } from '../physics/Body.js';
import {
  pick,
  randomLogRange,
  randomRange,
} from './random.js';
import { Simulation } from './Simulation.js';
import { SectorManager } from '../world/SectorManager.js';

const TAU = Math.PI * 2;

function tooCloseToPlayer(candidate, radius, player, threshold, safeRadius) {
  if (!player) return false;
  const dx = candidate.x - player.x;
  const dy = candidate.y - player.y;
  const distance = Math.hypot(dx, dy);
  const canAbsorbPlayer = radius >= player.radius * (1 + threshold);

  if (canAbsorbPlayer) {
    return distance < safeRadius + radius;
  }
  return distance < player.radius + radius + 34;
}

/**
 * Seeded rejection sampling inside authored elliptical clusters. The cluster
 * author sets the composition and geography; the seed only jitters the exact
 * positions, masses and headings within those bounds.
 */
function populateClusters(sim, scene, { player = null, safeRadius = 0, separation = 22 } = {}) {
  const rng = sim.rng;
  const density = sim.config.physics.density;
  const threshold = sim.config.physics.absorption.radiusAdvantage;
  const placed = [];

  for (const cluster of scene.clusters) {
    const centerX = cluster.center[0] * sim.world.width;
    const centerY = cluster.center[1] * sim.world.height;

    for (let index = 0; index < cluster.count; index += 1) {
      let created = false;

      for (let attempt = 0; attempt < 360 && !created; attempt += 1) {
        const angle = rng() * TAU;
        const radial = Math.sqrt(rng());
        const x = centerX + Math.cos(angle) * radial * cluster.rx;
        const y = centerY + Math.sin(angle) * radial * cluster.ry;

        const mass = randomLogRange(rng, cluster.mass[0], cluster.mass[1]);
        const radius = radiusForMass(mass, density);
        const edgePadding = radius + 28;
        if (
          x < edgePadding ||
          y < edgePadding ||
          x > sim.world.width - edgePadding ||
          y > sim.world.height - edgePadding
        ) {
          continue;
        }

        if (tooCloseToPlayer({ x, y }, radius, player, threshold, safeRadius)) {
          continue;
        }

        let overlaps = false;
        for (const other of placed) {
          const dx = other.x - x;
          const dy = other.y - y;
          const gap = radius + other.radius + separation;
          if (dx * dx + dy * dy < gap * gap) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        const heading =
          cluster.angle === undefined
            ? rng() * TAU
            : cluster.angle + (rng() - 0.5) * 2 * (cluster.angleJitter ?? 0.35);
        const speed = randomRange(rng, cluster.speeds[0], cluster.speeds[1]);

        const body = sim.addBody({
          kind: 'ordinary',
          role: cluster.role ?? 'wanderer',
          x,
          y,
          vx: Math.cos(heading) * speed,
          vy: Math.sin(heading) * speed,
          mass,
          colorIndex: pick(rng, cluster.colors),
          seed: rng(),
        });
        placed.push(body);
        created = true;
      }
    }
  }

  return placed;
}

/**
 * Create one infinite run. The player always begins at the centre of sector
 * (0, 0), with the floating origin chosen so the local simulation coordinate
 * is also zero. The origin is advanced later without changing relative state.
 */
function createInfiniteSimulation({
  mode,
  seed,
  startMass,
  targetMass,
  levelIndex = -1,
  levelId = null,
  config = GAME_CONFIG,
  loadSector = null,
  onEvict = null,
}) {
  const sectorSize = config.world.sectorSize;
  const originX = sectorSize * 0.5;
  const originY = sectorSize * 0.5;
  const sim = new Simulation({
    world: { infinite: true, sectorSize },
    mode,
    seed,
    config,
    allowAbsorption: true,
    levelIndex,
    levelId,
    enableAI: true,
    originX,
    originY,
    referenceMass: startMass,
  });

  sim.addBody({
    kind: 'player',
    role: 'phosma',
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    mass: startMass,
    colorIndex: -1,
    seed: sim.rng(),
    referenceMass: startMass,
  });

  sim.startMass = startMass;
  sim.targetMass = targetMass;
  sim.setTimeScaleImmediate(config.timeScale.default);
  sim.sectorManager = new SectorManager({
    simulation: sim,
    runSeed: seed,
    referenceMass: startMass,
    config,
    loadSector,
    onEvict,
  });
  sim.sectorManager.update({
    simDt: 0,
    viewWidth: config.camera.baseWidth,
    viewHeight: config.camera.baseHeight,
  });
  return sim;
}

export function createCampaignSimulation(
  levelIndex,
  { config = GAME_CONFIG, loadSector = null, onEvict = null } = {},
) {
  const level = CAMPAIGN_LEVELS[levelIndex];
  if (!level) throw new RangeError(`Unknown campaign level index: ${levelIndex}`);

  return createInfiniteSimulation({
    mode: 'campaign',
    seed: level.seed,
    startMass: level.player.mass,
    targetMass: level.targetMass,
    levelIndex,
    levelId: level.id,
    config,
    loadSector,
    onEvict,
  });
}

export function createZenSimulation({
  seed = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0,
  config = GAME_CONFIG,
  loadSector = null,
  onEvict = null,
} = {}) {
  return createInfiniteSimulation({
    mode: 'zen',
    seed,
    startMass: config.zen.startMass,
    targetMass: null,
    config,
    loadSector,
    onEvict,
  });
}

/**
 * Resume a saved infinite run. The deterministic blueprint is regenerated on
 * demand; only consumed/changed sectors are supplied as persisted overlays.
 */
export function createResumedSimulation(
  meta,
  persistedRecords = [],
  { config = GAME_CONFIG, loadSector = null, onEvict = null } = {},
) {
  if (!meta || !Number.isFinite(meta.seed)) {
    throw new TypeError('A saved world needs a finite generation seed.');
  }
  const mode = meta.mode === 'zen' ? 'zen' : 'campaign';
  const level = mode === 'campaign' ? CAMPAIGN_LEVELS[meta.levelIndex] : null;
  if (mode === 'campaign' && !level) {
    throw new RangeError(`Unknown saved chapter: ${meta.levelIndex}`);
  }
  const sectorSize = config.world.sectorSize;
  const originX = Number.isFinite(meta.originX) ? meta.originX : sectorSize * 0.5;
  const originY = Number.isFinite(meta.originY) ? meta.originY : sectorSize * 0.5;
  const startMass = Number.isFinite(meta.startMass)
    ? meta.startMass
    : level?.player.mass ?? config.zen.startMass;
  const targetMass = mode === 'campaign'
    ? Number.isFinite(meta.targetMass)
      ? meta.targetMass
      : level.targetMass
    : null;

  const sim = new Simulation({
    world: { infinite: true, sectorSize },
    mode,
    seed: meta.seed,
    config,
    allowAbsorption: true,
    levelIndex: mode === 'campaign' ? meta.levelIndex : -1,
    levelId: meta.levelId ?? level?.id ?? null,
    enableAI: true,
    originX,
    originY,
    referenceMass: startMass,
  });

  const playerState = meta.player ?? {};
  const player = sim.addBody({
    kind: 'player',
    role: 'phosma',
    x: Number.isFinite(playerState.x) ? playerState.x : 0,
    y: Number.isFinite(playerState.y) ? playerState.y : 0,
    vx: Number.isFinite(playerState.vx) ? playerState.vx : 0,
    vy: Number.isFinite(playerState.vy) ? playerState.vy : 0,
    mass: Number.isFinite(playerState.mass) && playerState.mass > 0
      ? playerState.mass
      : startMass,
    colorIndex: -1,
    seed: sim.rng(),
    referenceMass: startMass,
  });
  sim.startMass = startMass;
  sim.targetMass = targetMass;
  sim.time = Number.isFinite(meta.time) ? meta.time : 0;
  sim.stats = {
    ejections: Math.max(0, Number(meta.stats?.ejections) || 0),
    ejectedMass: Math.max(0, Number(meta.stats?.ejectedMass) || 0),
    npcEjections: Math.max(0, Number(meta.stats?.npcEjections) || 0),
    absorbed: Math.max(0, Number(meta.stats?.absorbed) || 0),
    absorbedMass: Math.max(0, Number(meta.stats?.absorbedMass) || 0),
    respawns: Math.max(0, Number(meta.stats?.respawns) || 0),
    time: sim.time,
  };
  sim.accumulator = 0;
  sim.ejectionCooldown = 0;
  sim.playerDefeated = false;
  sim.finished = false;
  sim.victory = false;
  sim.setTimeScaleImmediate(
    Number.isFinite(meta.timeScale) ? meta.timeScale : config.timeScale.default,
  );
  if (Number.isFinite(meta.targetTimeScale)) {
    sim.setTimeScaleTarget(meta.targetTimeScale);
  }
  sim._lastPlayerPosition = { x: player.x, y: player.y };

  sim.sectorManager = new SectorManager({
    simulation: sim,
    runSeed: sim.seed,
    referenceMass: startMass,
    config,
    persistedRecords,
    loadSector,
    onEvict,
  });
  sim.sectorManager.update({
    simDt: 0,
    viewWidth: config.camera.baseWidth,
    viewHeight: config.camera.baseHeight,
  });
  return sim;
}

export function createAmbientSimulation({ config = GAME_CONFIG } = {}) {
  const sim = new Simulation({
    world: AMBIENT_SCENE.world,
    mode: 'ambient',
    seed: AMBIENT_SCENE.seed,
    config,
    allowAbsorption: false,
    timeScale: config.ambient.timeScale,
  });

  populateClusters(sim, AMBIENT_SCENE, {
    separation: AMBIENT_SCENE.separation,
  });

  return sim;
}
