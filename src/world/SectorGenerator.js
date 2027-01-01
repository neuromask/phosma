import { radiusForMass } from '../physics/Body.js';
import {
  hashString,
  mulberry32,
  randomInt,
  randomLogRange,
  randomRange,
} from '../core/random.js';
import { sectorSeedFor } from './sectorMath.js';

const TAU = Math.PI * 2;
const PALETTE_COUNT = 5;
const DRIFT_TIERS = ['micro', 'tiny', 'small', 'medium', 'large', 'huge', 'giant', 'colossal', 'apex'];

const FIELD_COMPOSITIONS = {
  plankton: { micro: 0.66, tiny: 0.34 },
  shoal: { micro: 0.33, tiny: 0.25, small: 0.42 },
  garden: { micro: 0.18, tiny: 0.12, small: 0.34, medium: 0.36 },
  large: { micro: 0.34, tiny: 0.3, small: 0.36 },
  huge: { micro: 0.3, tiny: 0.28, small: 0.28, medium: 0.14 },
  habitat: { micro: 0.44, tiny: 0.28, small: 0.2, medium: 0.08 },
  titan: { micro: 0.48, tiny: 0.29, small: 0.17, medium: 0.06 },
};

function weightedTier(rng, weights) {
  const entries = Object.entries(weights);
  let total = 0;
  for (const [, weight] of entries) total += weight;
  let roll = rng() * total;
  for (const [tier, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return tier;
  }
  return entries[entries.length - 1][0];
}

function makeMembers(rng, count, weights) {
  const members = [];
  for (let i = 0; i < count; i += 1) members.push(weightedTier(rng, weights));
  return members;
}

function tierMeanMass(tier, referenceMass, config) {
  if (tier === 'apex') {
    return referenceMass * config.world.generation.apex.minimumMass * 1.35;
  }
  const [min, max] = config.massTiers[tier];
  return referenceMass * Math.sqrt(min * max);
}

function tierRadius(tier, referenceMass, config, density) {
  return radiusForMass(tierMeanMass(tier, referenceMass, config), density);
}

/** Continuous Pareto tail above the colossal band. There is no final tier. */
export function sampleApexMass(rng, referenceMass, config) {
  const apex = config.world.generation.apex;
  const minimum = referenceMass * apex.minimumMass;
  // Keep the random draw away from exact zero so the returned value stays
  // finite even though the distribution itself is unbounded.
  const u = Math.max(1e-9, rng());
  const mass = minimum * Math.pow(u, -1 / apex.tailExponent);
  if (!Number.isFinite(mass)) return minimum;
  return mass;
}

export function sampleTierMass(tier, rng, referenceMass, config) {
  if (tier === 'apex') return sampleApexMass(rng, referenceMass, config);
  const [min, max] = config.massTiers[tier];
  if (!min || !max) throw new RangeError(`Unknown mass tier: ${tier}`);
  return referenceMass * randomLogRange(rng, min, max);
}

function pickSafeCenter(rng, margin, sectorSize, safeCircle, safeExclusion = 0) {
  const low = Math.min(margin, sectorSize * 0.42);
  const high = sectorSize - low;
  for (let attempt = 0; attempt < 48; attempt += 1) {
    const x = randomRange(rng, low, high);
    const y = randomRange(rng, low, high);
    if (
      safeCircle &&
      Math.hypot(x - safeCircle.x, y - safeCircle.y) < safeCircle.r + safeExclusion
    ) {
      continue;
    }
    return { x, y };
  }
  // The fallback lies outside the starting clearing, even if a very large
  // anchor has to sit near the edge of its logical sector.
  if (safeCircle) {
    const angle = rng() * TAU;
    const distance = safeCircle.r + safeExclusion + 70;
    return {
      x: Math.max(low, Math.min(high, safeCircle.x + Math.cos(angle) * distance)),
      y: Math.max(low, Math.min(high, safeCircle.y + Math.sin(angle) * distance)),
    };
  }
  return { x: randomRange(rng, low, high), y: randomRange(rng, low, high) };
}

function addFieldCluster(
  clusters,
  rng,
  config,
  definition,
  composition,
  color,
  safeCircle,
  kind,
  ring = null,
) {
  const count = randomInt(rng, definition.clusters[0], definition.clusters[1]);
  for (let clusterIndex = 0; clusterIndex < count; clusterIndex += 1) {
    const bodyCount = randomInt(rng, definition.bodies[0], definition.bodies[1]);
    const radius = randomRange(rng, definition.radius[0], definition.radius[1]);
    let center;
    if (ring) {
      const angle = rng() * TAU;
      const distance = randomRange(rng, ring.distance[0], ring.distance[1]);
      center = {
        x: config.world.sectorSize * 0.5 + Math.cos(angle) * distance,
        y: config.world.sectorSize * 0.5 + Math.sin(angle) * distance,
      };
    } else {
      center = pickSafeCenter(
        rng,
        Math.min(radius * 0.55, 220),
        config.world.sectorSize,
        safeCircle,
      );
    }
    clusters.push({
      kind,
      centerX: center.x,
      centerY: center.y,
      radius,
      anchorTier: null,
      members: makeMembers(rng, bodyCount, composition),
      colorIndex: color ?? randomInt(rng, 0, PALETTE_COUNT - 1),
    });
  }
}

function addAnchorCluster(
  clusters,
  rng,
  config,
  referenceMass,
  anchorTier,
  satellitesRange,
  composition,
  color,
  safeCircle,
  density,
) {
  const anchorRadius = tierRadius(anchorTier, referenceMass, config, density);
  const sectorSize = config.world.sectorSize;
  const margin = Math.min(anchorRadius * 0.35, sectorSize * 0.28);
  const center = pickSafeCenter(
    rng,
    margin,
    sectorSize,
    safeCircle,
    safeCircle ? anchorRadius : 0,
  );
  const satellites = randomInt(rng, satellitesRange[0], satellitesRange[1]);
  const members = [anchorTier];
  members.push(...makeMembers(rng, satellites, composition));
  clusters.push({
    kind: 'anchor',
    centerX: center.x,
    centerY: center.y,
    // The visible aggregate of a habitat is the anchor plus its orbit of
    // smaller life. Actual body positions may extend beyond this marker.
    radius: anchorRadius * 2.15 + 60,
    anchorTier,
    members,
    colorIndex: color,
  });
}

/**
 * Deterministic, cheap-to-produce description of one sector. It contains no
 * live Body references: the same data can drive distant visual aggregation,
 * physical instantiation and persistence after a reload.
 */
export function createSectorBlueprint({
  runSeed,
  sx,
  sy,
  config,
  referenceMass,
  isOrigin = false,
}) {
  const sectorSize = config.world.sectorSize;
  const density = config.physics.density;
  const seed = sectorSeedFor(runSeed, sx, sy);
  const rng = mulberry32(hashString(`${seed}|plan`));
  const generation = config.world.generation;
  const safeCircle = isOrigin
    ? { x: sectorSize * 0.5, y: sectorSize * 0.5, r: config.world.startSafeRadius }
    : null;
  const clusters = [];
  const originSettings = generation.origin;
  let apexTier = null;

  if (!isOrigin) {
    const roll = rng();
    const apexChance = generation.apex.chance;
    const colossalChance = generation.colossal.chance;
    const giantChance = generation.giant.chance;
    if (roll < apexChance) apexTier = 'apex';
    else if (roll < apexChance + colossalChance) apexTier = 'colossal';
    else if (roll < apexChance + colossalChance + giantChance) apexTier = 'giant';
  }

  if (apexTier) {
    const settings =
      apexTier === 'apex'
        ? generation.apex
        : generation[apexTier];
    addAnchorCluster(
      clusters,
      rng,
      config,
      referenceMass,
      apexTier,
      settings.satellites,
      apexTier === 'apex' ? FIELD_COMPOSITIONS.titan : FIELD_COMPOSITIONS.habitat,
      randomInt(rng, 0, PALETTE_COUNT - 1),
      safeCircle,
      density,
    );
  }

  const hugeCount = isOrigin ? 1 : rng() < generation.huge.chance ? 1 : 0;
  for (let i = 0; i < hugeCount; i += 1) {
    addAnchorCluster(
      clusters,
      rng,
      config,
      referenceMass,
      'huge',
      isOrigin ? originSettings.hugeSatellites : generation.huge.satellites,
      FIELD_COMPOSITIONS.huge,
      randomInt(rng, 0, PALETTE_COUNT - 1),
      safeCircle,
      density,
    );
  }

  const largeCount = isOrigin
    ? originSettings.largeTerritories
    : randomInt(rng, generation.large.territories[0], generation.large.territories[1]);
  for (let i = 0; i < largeCount; i += 1) {
    addAnchorCluster(
      clusters,
      rng,
      config,
      referenceMass,
      'large',
      isOrigin ? originSettings.largeSatellites : generation.large.satellites,
      FIELD_COMPOSITIONS.large,
      randomInt(rng, 0, PALETTE_COUNT - 1),
      safeCircle,
      density,
    );
  }

  if (isOrigin) {
    // A deterministic nursery ring frames the starting clearing. This is not
    // a separate map zone: it is simply the local ecology of the first sector
    // and uses the same tiers, physics and eventual regeneration as anywhere
    // else in the universe.
    const nursery = originSettings.nursery;
    for (let i = 0; i < nursery.clusters; i += 1) {
      const bodyCount = randomInt(rng, nursery.bodies[0], nursery.bodies[1]);
      const radius = randomRange(rng, nursery.radius[0], nursery.radius[1]);
      const angle = (i / nursery.clusters) * TAU + rng() * 0.55;
      const distance = safeCircle.r + randomRange(rng, nursery.distance[0], nursery.distance[1]);
      clusters.push({
        kind: 'nursery',
        centerX: safeCircle.x + Math.cos(angle) * distance,
        centerY: safeCircle.y + Math.sin(angle) * distance,
        radius,
        anchorTier: null,
        members: makeMembers(rng, bodyCount, FIELD_COMPOSITIONS.plankton),
        colorIndex: randomInt(rng, 0, PALETTE_COUNT - 1),
      });
    }
  }

  if (isOrigin) {
    // One familiar-sized garden is always within the first few screens, so
    // the opening is not a nursery of food alone. It uses the same medium
    // tier and physics as every other sector.
    const angle = (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.9;
    const distance = safeCircle.r + randomRange(rng, 250, 380);
    clusters.push({
      kind: 'garden',
      centerX: safeCircle.x + Math.cos(angle) * distance,
      centerY: safeCircle.y + Math.sin(angle) * distance,
      radius: randomRange(rng, 150, 230),
      anchorTier: null,
      members: ['large', 'medium', 'medium', 'small', 'micro'],
      pinnedFirst: true,
      colorIndex: randomInt(rng, 0, PALETTE_COUNT - 1),
    });
  } else {
    addFieldCluster(
      clusters,
      rng,
      config,
      generation.garden,
      FIELD_COMPOSITIONS.garden,
      undefined,
      safeCircle,
      'garden',
    );
  }
  addFieldCluster(
    clusters,
    rng,
    config,
    isOrigin ? originSettings.shoal : generation.shoal,
    FIELD_COMPOSITIONS.shoal,
    undefined,
    safeCircle,
    'shoal',
    isOrigin ? originSettings.outerRing : null,
  );
  addFieldCluster(
    clusters,
    rng,
    config,
    isOrigin ? originSettings.plankton : generation.plankton,
    FIELD_COMPOSITIONS.plankton,
    undefined,
    safeCircle,
    'plankton',
    isOrigin ? originSettings.outerRing : null,
  );

  const extraPlankton = isOrigin ? generation.originExtraPlanktonClusters : 0;
  for (let i = 0; i < extraPlankton; i += 1) {
    const bodyCount = randomInt(
      rng,
      generation.plankton.bodies[0],
      generation.plankton.bodies[1],
    );
    const radius = randomRange(
      rng,
      generation.plankton.radius[0],
      generation.plankton.radius[1],
    );
    let center;
    if (safeCircle) {
      // The starting clearing is surrounded by a deliberately rich nursery
      // ring so the first screen is immediately alive without placing
      // anything on top of the player.
      const angle = rng() * TAU;
      const distance = safeCircle.r + randomRange(rng, 150, 250);
      center = {
        x: safeCircle.x + Math.cos(angle) * distance,
        y: safeCircle.y + Math.sin(angle) * distance,
      };
    } else {
      center = pickSafeCenter(rng, radius * 0.3, sectorSize, safeCircle);
    }
    clusters.push({
      kind: 'plankton',
      centerX: center.x,
      centerY: center.y,
      radius,
      anchorTier: null,
      members: makeMembers(rng, bodyCount, FIELD_COMPOSITIONS.plankton),
      colorIndex: randomInt(rng, 0, PALETTE_COUNT - 1),
    });
  }

  if (isOrigin) {
    // A visible, guaranteed larger neighbour. It is placed before every other
    // body during expansion, so the opening can never collapse into a field
    // of harmless food even on an unlucky seed.
    const sentinel = originSettings.sentinel;
    const sentinelRng = mulberry32(hashString(`${seed}|sentinel`));
    const angle =
      (sentinelRng() < 0.5 ? 0 : Math.PI) +
      (sentinelRng() - 0.5) * sentinel.angleJitter;
    const distance =
      safeCircle.r + randomRange(sentinelRng, sentinel.distance[0], sentinel.distance[1]);
    clusters.push({
      kind: 'sentinel',
      centerX: safeCircle.x + Math.cos(angle) * distance,
      centerY: safeCircle.y + Math.sin(angle) * distance,
      radius: tierRadius('large', referenceMass, config, density) * 2.2 + 40,
      anchorTier: 'large',
      members: ['large'],
      colorIndex: randomInt(sentinelRng, 0, PALETTE_COUNT - 1),
    });
  }

  let baselineCount = 0;
  let approximateMass = 0;
  for (const cluster of clusters) {
    for (const tier of cluster.members) {
      baselineCount += 1;
      approximateMass += tierMeanMass(tier, referenceMass, config);
    }
  }

  return {
    seed,
    sx,
    sy,
    referenceMass,
    sectorSize,
    isOrigin,
    safeCircle,
    clusters,
    baselineCount,
    approximateMass,
    apexTier,
  };
}

function sourceIdFor(plan, clusterIndex, memberIndex) {
  return `${plan.sx}:${plan.sy}:c${clusterIndex}:m${memberIndex}`;
}

function bodyRole(tier, rng, config) {
  const chance = config.world.ecology.hunterChance[tier] ?? 0;
  if (rng() < chance) return 'hunter';
  return DRIFT_TIERS.indexOf(tier) >= 4 ? 'wanderer' : 'drift';
}

function bodyColor(cluster, rng) {
  // Most of a cluster shares a hue; a minority drifts to a neighbouring
  // palette entry so dense shoals do not look mechanically uniform.
  if (rng() < 0.16) return randomInt(rng, 0, PALETTE_COUNT - 1);
  return cluster.colorIndex;
}

function isTooClose(placed, x, y, radius, separation) {
  for (const other of placed) {
    const dx = other.x - x;
    const dy = other.y - y;
    const gap = other.radius + radius + separation;
    if (dx * dx + dy * dy < gap * gap) return true;
  }
  return false;
}

function insideSafeCircle(safeCircle, x, y, radius) {
  if (!safeCircle) return false;
  const dx = x - safeCircle.x;
  const dy = y - safeCircle.y;
  const reach = safeCircle.r + radius;
  return dx * dx + dy * dy < reach * reach;
}

/**
 * Expand a blueprint into deterministic body descriptions. The manager then
 * applies persistent removals/overrides before attaching them to a simulation.
 */
export function generateSectorBodies(plan, config) {
  const generation = config.world.generation;
  const density = config.physics.density;
  const separation = generation.separation;
  const maxAttempts = generation.maxPlacementAttempts;
  const sectorSize = plan.sectorSize;
  const bodies = [];
  const placed = [];

  function add(descriptor) {
    placed.push({ x: descriptor.x, y: descriptor.y, radius: descriptor.radius });
    bodies.push(descriptor);
  }

  const sentinelIndex = plan.clusters.findIndex((cluster) => cluster.kind === 'sentinel');
  if (sentinelIndex >= 0) {
    const cluster = plan.clusters[sentinelIndex];
    const rng = mulberry32(hashString(`${plan.seed}|cluster|${sentinelIndex}|bodies`));
    const tier = cluster.members[0];
    const mass = sampleTierMass(tier, rng, plan.referenceMass, config);
    const radius = radiusForMass(mass, density);
    const x = cluster.centerX;
    const y = cluster.centerY;
    if (
      !insideSafeCircle(plan.safeCircle, x, y, radius) &&
      !isTooClose(placed, x, y, radius, separation)
    ) {
      const heading = rng() * TAU;
      const speeds = generation.driftSpeeds[tier] ?? generation.driftSpeeds.micro;
      const speed = randomRange(rng, speeds[0], speeds[1]) * generation.driftScale;
      add({
        sourceId: sourceIdFor(plan, sentinelIndex, 0),
        clusterIndex: sentinelIndex,
        tier,
        mass,
        radius,
        x,
        y,
        vx: Math.cos(heading) * speed,
        vy: Math.sin(heading) * speed,
        colorIndex: bodyColor(cluster, rng),
        role: bodyRole(tier, rng, config),
        seed: rng(),
        spawned: false,
      });
    }
  }

  for (let clusterIndex = 0; clusterIndex < plan.clusters.length; clusterIndex += 1) {
    const cluster = plan.clusters[clusterIndex];
    if (clusterIndex === sentinelIndex) continue;
    const rng = mulberry32(hashString(`${plan.seed}|cluster|${clusterIndex}|bodies`));
    const isAnchor = cluster.kind === 'anchor';

    if (isAnchor) {
      const anchorTier = cluster.members[0];
      const anchorMass = sampleTierMass(anchorTier, rng, plan.referenceMass, config);
      const anchorRadius = radiusForMass(anchorMass, density);
      const anchorX = cluster.centerX;
      const anchorY = cluster.centerY;
      if (
        insideSafeCircle(plan.safeCircle, anchorX, anchorY, anchorRadius) ||
        isTooClose(placed, anchorX, anchorY, anchorRadius, separation)
      ) {
        // An anchor that would sit on top of an existing giant or the starting
        // clearing is omitted; the rest of the sector remains deterministic.
        continue;
      }

      const anchorHeading = rng() * TAU;
      const anchorSpeeds =
        generation.driftSpeeds[anchorTier] ?? generation.driftSpeeds.huge;
      const anchorSpeed =
        randomRange(rng, anchorSpeeds[0], anchorSpeeds[1]) * generation.driftScale;
      add({
        sourceId: sourceIdFor(plan, clusterIndex, 0),
        clusterIndex,
        tier: anchorTier,
        mass: anchorMass,
        radius: anchorRadius,
        x: anchorX,
        y: anchorY,
        vx: Math.cos(anchorHeading) * anchorSpeed,
        vy: Math.sin(anchorHeading) * anchorSpeed,
        colorIndex: bodyColor(cluster, rng),
        role: bodyRole(anchorTier, rng, config),
        seed: rng(),
        spawned: false,
      });

      for (let memberIndex = 1; memberIndex < cluster.members.length; memberIndex += 1) {
        const tier = cluster.members[memberIndex];
        const mass = sampleTierMass(tier, rng, plan.referenceMass, config);
        const radius = radiusForMass(mass, density);
        let placedBody = null;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          const angle = rng() * TAU;
          const orbital = (anchorRadius + radius + separation) * (1.08 + 1.65 * rng());
          const x = anchorX + Math.cos(angle) * orbital;
          const y = anchorY + Math.sin(angle) * orbital;
          if (insideSafeCircle(plan.safeCircle, x, y, radius)) continue;
          if (isTooClose(placed, x, y, radius, separation)) continue;
          placedBody = { x, y };
          break;
        }
        if (!placedBody) continue;
        const heading = rng() * TAU;
        const speeds = generation.driftSpeeds[tier] ?? generation.driftSpeeds.micro;
        const speed = randomRange(rng, speeds[0], speeds[1]) * generation.driftScale;
        add({
          sourceId: sourceIdFor(plan, clusterIndex, memberIndex),
          clusterIndex,
          tier,
          mass,
          radius,
          x: placedBody.x,
          y: placedBody.y,
          vx: Math.cos(heading) * speed,
          vy: Math.sin(heading) * speed,
          colorIndex: bodyColor(cluster, rng),
          role: bodyRole(tier, rng, config),
          seed: rng(),
          spawned: false,
        });
      }
      continue;
    }

    for (let memberIndex = 0; memberIndex < cluster.members.length; memberIndex += 1) {
      const tier = cluster.members[memberIndex];
      const mass = sampleTierMass(tier, rng, plan.referenceMass, config);
      const radius = radiusForMass(mass, density);
      let placedBody = null;
      if (cluster.pinnedFirst && memberIndex === 0) {
        const x = cluster.centerX;
        const y = cluster.centerY;
        if (
          !insideSafeCircle(plan.safeCircle, x, y, radius) &&
          !isTooClose(placed, x, y, radius, separation)
        ) {
          placedBody = { x, y };
        }
      }
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (placedBody) break;
        const angle = rng() * TAU;
        const radial = Math.sqrt(rng()) * cluster.radius;
        const x = cluster.centerX + Math.cos(angle) * radial;
        const y = cluster.centerY + Math.sin(angle) * radial;
        // Keep small pelagic shoals loosely inside their own logical sector.
        // Anchor habitats are allowed to span sectors; they are the local
        // ecosystem of a giant, not a grid-aligned cage.
        const edgeGap = radius + separation * 0.5;
        if (
          x < edgeGap ||
          y < edgeGap ||
          x > sectorSize - edgeGap ||
          y > sectorSize - edgeGap
        ) {
          continue;
        }
        if (insideSafeCircle(plan.safeCircle, x, y, radius)) continue;
        if (isTooClose(placed, x, y, radius, separation)) continue;
        placedBody = { x, y };
        break;
      }
      if (!placedBody) continue;
      const heading = rng() * TAU;
      const speeds = generation.driftSpeeds[tier] ?? generation.driftSpeeds.micro;
      const speed = randomRange(rng, speeds[0], speeds[1]) * generation.driftScale;
      add({
        sourceId: sourceIdFor(plan, clusterIndex, memberIndex),
        clusterIndex,
        tier,
        mass,
        radius,
        x: placedBody.x,
        y: placedBody.y,
        vx: Math.cos(heading) * speed,
        vy: Math.sin(heading) * speed,
        colorIndex: bodyColor(cluster, rng),
        role: bodyRole(tier, rng, config),
        seed: rng(),
        spawned: false,
      });
    }
  }

  return bodies;
}

export function sectorTierFor(mass, referenceMass, config) {
  const ratio = mass / Math.max(referenceMass, 1e-12);
  for (const tier of ['micro', 'tiny', 'small', 'medium', 'large', 'huge', 'giant', 'colossal']) {
    const [min, max] = config.massTiers[tier];
    if (ratio >= min && ratio <= max) return tier;
  }
  if (ratio < config.massTiers.micro[0]) return 'micro';
  return 'apex';
}
