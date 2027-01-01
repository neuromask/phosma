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

const ZONE_ROLES = {
  micro: 'drift',
  small: 'drift',
  medium: 'wanderer',
  large: 'wanderer',
  huge: 'hunter',
  giant: 'hunter',
};

/**
 * Stage-scale campaign ecology. Each zone is anchored relative to the player's
 * starting position and contains several mass tiers, so small cells naturally
 * gather around medium hosts, medium cells around large hosts, and so on.
 * Masses are multiples of the level's initial player mass. The seeded RNG
 * only picks exact positions, masses within the authored range, and headings.
 */
function populateZones(sim, level, { player, safeRadius = 0, separation = 22 } = {}) {
  const rng = sim.rng;
  const density = sim.config.physics.density;
  const threshold = sim.config.physics.absorption.radiusAdvantage;
  const driftScale = sim.config.physics.initialDriftScale ?? 1;
  const tiers = sim.config.massTiers;
  const startMass = level.player.mass;
  const startX = level.player.position[0] * sim.world.width;
  const startY = level.player.position[1] * sim.world.height;
  const placed = [];

  for (const zone of level.zones) {
    const centerX = zone.anchor ? startX + zone.anchor[0] : zone.center[0] * sim.world.width;
    const centerY = zone.anchor ? startY + zone.anchor[1] : zone.center[1] * sim.world.height;

    for (const member of zone.members) {
      const factors = member.factor ?? member.factors ?? tiers[member.tier];
      if (!factors) throw new RangeError(`Unknown mass tier: ${member.tier}`);
      const factorMin = Math.max(0.01, factors[0]);
      const factorMax = Math.max(factorMin, factors[1]);
      const massMin = startMass * factorMin;
      const massMax = startMass * factorMax;

      for (let index = 0; index < member.count; index += 1) {
        let created = false;

        for (let attempt = 0; attempt < 480 && !created; attempt += 1) {
          const angle = rng() * TAU;
          const radial = Math.sqrt(rng());
          const x = centerX + Math.cos(angle) * radial * zone.rx;
          const y = centerY + Math.sin(angle) * radial * zone.ry;

          const mass = randomLogRange(rng, massMin, massMax);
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

          const heading = rng() * TAU;
          const speed = randomRange(rng, member.speeds[0], member.speeds[1]) * driftScale;
          const body = sim.addBody({
            kind: 'ordinary',
            role: member.role ?? ZONE_ROLES[member.tier] ?? 'wanderer',
            x,
            y,
            vx: Math.cos(heading) * speed,
            vy: Math.sin(heading) * speed,
            mass,
            colorIndex: pick(rng, member.colors),
            seed: rng(),
          });
          placed.push(body);
          created = true;
        }
      }
    }
  }

  return placed;
}

export function createCampaignSimulation(levelIndex, { config = GAME_CONFIG } = {}) {
  const level = CAMPAIGN_LEVELS[levelIndex];
  if (!level) throw new RangeError(`Unknown campaign level index: ${levelIndex}`);

  const sim = new Simulation({
    world: level.world,
    mode: 'campaign',
    seed: level.seed,
    config,
    allowAbsorption: true,
    levelIndex,
    levelId: level.id,
  });

  const player = sim.addBody({
    kind: 'player',
    role: 'phosma',
    x: level.player.position[0] * level.world.width,
    y: level.player.position[1] * level.world.height,
    vx: 0,
    vy: 0,
    mass: level.player.mass,
    colorIndex: -1,
    seed: sim.rng(),
  });

  sim.startMass = level.player.mass;
  sim.targetMass = level.targetMass;

  populateZones(sim, level, {
    player,
    safeRadius: level.safeRadius,
    separation: level.separation,
  });

  sim.setTimeScaleImmediate(config.timeScale.default);
  return sim;
}

export function createZenSimulation({
  seed = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0,
  config = GAME_CONFIG,
} = {}) {
  const source = config.zen;
  const sim = new Simulation({
    world: { width: source.worldWidth, height: source.worldHeight },
    mode: 'zen',
    seed,
    config,
    allowAbsorption: true,
  });

  sim.zen = {
    initialPopulation: source.initialPopulation,
    targetPopulation: source.targetPopulation,
    minPopulation: source.minPopulation,
    hardCap: source.hardCap,
    initialRadiusMin: source.initialRadiusMin,
    initialRadiusMax: source.initialRadiusMax,
    spawnRadiusMin: source.spawnRadiusMin,
    spawnRadiusMax: source.spawnRadiusMax,
    dangerousSpawnRadiusMin: source.dangerousSpawnRadiusMin,
    cleanupDistance: source.cleanupDistance,
    spawnInterval: source.spawnInterval,
    lowPopulationThreshold: source.lowPopulationThreshold,
    lowPopulationMultiplier: source.lowPopulationMultiplier,
    separation: source.separation,
  };

  const player = sim.addBody({
    kind: 'player',
    role: 'phosma',
    x: source.worldWidth * 0.5,
    y: source.worldHeight * 0.5,
    vx: 0,
    vy: 0,
    mass: source.startMass,
    colorIndex: -1,
    seed: sim.rng(),
  });

  sim.startMass = source.startMass;
  sim.populateZenInitial(source.initialPopulation);
  sim.setTimeScaleImmediate(config.timeScale.default);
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
