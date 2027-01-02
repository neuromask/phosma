import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_CONFIG } from '../src/config/gameConfig.js';
import { SPHERE_FRAGMENT } from '../src/rendering/shaders.js';
import {
  BASE_SPHERE_EXTENT,
  PLANET_FEATURE,
  PLANET_FEATURE_DEFINITIONS,
  PLANET_FEATURE_WEIGHTS,
  ATMOSPHERE_HALO_EXTENT,
  OZONE_HALO_EXTENT,
  RING_FEATURE_EXTENT,
  featureDisplayOf,
  featureExtentOf,
  planetFeatureDataOf,
} from '../src/rendering/planetFeatures.js';
import {
  createSectorBlueprint,
  generateSectorBodies,
} from '../src/world/SectorGenerator.js';
import { createCampaignSimulation, createResumedSimulation } from '../src/core/WorldFactory.js';
import { MemoryWorldStore } from '../src/core/WorldPersistence.js';

function mediumBody(overrides = {}) {
  return {
    sourceId: '2:3:c0:m0',
    seed: 0.123456,
    tier: 'medium',
    kind: 'ordinary',
    colorIndex: 2,
    radius: 40,
    isPlayer: false,
    ...overrides,
  };
}

function saveMetaFor(sim, slot, runId) {
  return {
    version: 2,
    slot,
    runId,
    mode: sim.mode,
    levelIndex: sim.levelIndex,
    levelId: sim.levelId,
    seed: sim.seed,
    startMass: sim.startMass,
    targetMass: sim.targetMass,
    referenceMass: sim.referenceMass,
    time: sim.time,
    timeScale: sim.timeScale,
    targetTimeScale: sim.targetTimeScale,
    originX: sim.originX,
    originY: sim.originY,
    player: {
      x: sim.player.x,
      y: sim.player.y,
      vx: sim.player.vx,
      vy: sim.player.vy,
      mass: sim.player.mass,
    },
    stats: { ...sim.stats },
    savedAt: Date.now(),
  };
}

test('feature weights cover every primary feature and sum to one roll', () => {
  const total = Object.values(PLANET_FEATURE_WEIGHTS).reduce((sum, weight) => sum + weight, 0);
  assert.equal(total, 100);
  assert.equal(PLANET_FEATURE_DEFINITIONS.length, 5);
  assert.deepEqual(
    PLANET_FEATURE_DEFINITIONS.map((definition) => definition.key).sort(),
    ['atmosphere', 'belts', 'ozone', 'rings', 'storm'],
  );
});

test('one deterministic weighted feature is selected from stable body identity', () => {
  const a = planetFeatureDataOf(mediumBody());
  const b = planetFeatureDataOf(mediumBody());
  assert.deepEqual(a, b);
  assert.ok(a.feature >= PLANET_FEATURE.RINGS && a.feature <= PLANET_FEATURE.OZONE);
  assert.equal(
    PLANET_FEATURE_DEFINITIONS.filter((definition) => definition.id === a.feature).length,
    1,
  );
  // The assignment depends on the persisted stable seed/sourceId, not on the
  // player's radius, array position, rendering order or camera zoom.
  assert.deepEqual(
    a,
    planetFeatureDataOf({
      ...mediumBody(),
      radius: 5000,
      x: 999999,
      y: -42,
      id: 999,
    }),
  );
  assert.notDeepEqual(a, planetFeatureDataOf(mediumBody({ sourceId: '2:3:c0:m1' })));
  assert.notDeepEqual(a, planetFeatureDataOf(mediumBody({ seed: 0.987654 })));
});

test('player, ejected mass, small bodies and sub-medium mass receive no feature', () => {
  assert.equal(planetFeatureDataOf(mediumBody({ isPlayer: true })), null);
  assert.equal(planetFeatureDataOf(mediumBody({ kind: 'player' })), null);
  assert.equal(planetFeatureDataOf(mediumBody({ kind: 'ejected' })), null);
  for (const tier of ['micro', 'tiny', 'small']) {
    assert.equal(planetFeatureDataOf(mediumBody({ tier })), null, `${tier} stays simple`);
  }
  assert.equal(planetFeatureDataOf(mediumBody({ tier: null })), null);
  assert.equal(planetFeatureDataOf(null), null);

  // The ambient title field has no persisted tiers. Its larger bodies still
  // receive a stable identity through the fixed world reference mass, while
  // smaller ambient bodies keep the base path.
  const ambient = {
    sourceId: null,
    seed: 0.314159,
    tier: null,
    kind: 'ordinary',
    colorIndex: 3,
    mass: 20,
    referenceMass: null,
  };
  const ambientFeature = planetFeatureDataOf(ambient);
  assert.ok(ambientFeature);
  assert.deepEqual(ambientFeature, planetFeatureDataOf({ ...ambient }));
  assert.equal(planetFeatureDataOf({ ...ambient, mass: 5 }), null);
});

test('weighted assignment is well distributed across many stable identities', () => {
  const counts = Object.fromEntries(
    PLANET_FEATURE_DEFINITIONS.map((definition) => [definition.key, 0]),
  );
  const tiers = ['medium', 'large', 'huge', 'giant', 'colossal', 'apex'];
  const total = 6000;
  for (let i = 0; i < total; i += 1) {
    const data = planetFeatureDataOf({
      sourceId: `${i % 17}:${Math.floor(i / 17)}:c${i % 7}:m${i % 13}`,
      seed: (i * 0.61803398875) % 1,
      tier: tiers[i % tiers.length],
      kind: 'ordinary',
      colorIndex: i % 5,
    });
    counts[data.key] += 1;
  }
  for (const definition of PLANET_FEATURE_DEFINITIONS) {
    const expected = (definition.weight / 100) * total;
    const tolerance = 120;
    assert.ok(
      Math.abs(counts[definition.key] - expected) <= tolerance,
      `${definition.key}: ${counts[definition.key]} vs expected ${expected}`,
    );
  }
});

test('feature visibility fades with screen size and never depends on the player', () => {
  let data = null;
  // Find a deterministic ringed planet so the screen gate is predictable.
  for (let i = 0; i < 1000 && !data; i += 1) {
    const candidate = planetFeatureDataOf(mediumBody({ sourceId: `gate:${i}` }));
    if (candidate.feature === PLANET_FEATURE.RINGS) data = candidate;
  }
  assert.ok(data, 'a ringed test planet should exist');
  const atZero = featureDisplayOf(data, 0);
  assert.equal(atZero.feature, PLANET_FEATURE.NONE);
  assert.equal(atZero.strength, 0);
  const atSmall = featureDisplayOf(data, 20);
  const atMedium = featureDisplayOf(data, 40);
  const atLarge = featureDisplayOf(data, 80);
  const atHuge = featureDisplayOf(data, 1000);
  assert.ok(atSmall.strength > 0 && atSmall.feature === PLANET_FEATURE.RINGS);
  assert.ok(atMedium.strength > atSmall.strength);
  assert.ok(atLarge.strength > atMedium.strength);
  assert.equal(atLarge.feature, PLANET_FEATURE.RINGS, 'one primary feature');
  assert.ok(atHuge.strength >= atLarge.strength);
  assert.ok(atHuge.strength <= 1 && atHuge.detail <= 1);
  assert.equal(atHuge.detail, 1, 'detail saturates once the effect is large');
});

test('feature quads grow only where a shared feature needs them', () => {
  assert.equal(featureExtentOf(PLANET_FEATURE.NONE).extent, BASE_SPHERE_EXTENT);
  assert.equal(featureExtentOf(PLANET_FEATURE.RINGS).extent, RING_FEATURE_EXTENT);
  assert.equal(featureExtentOf(PLANET_FEATURE.RINGS).haloExtent, BASE_SPHERE_EXTENT);
  assert.equal(featureExtentOf(PLANET_FEATURE.ATMOSPHERE).extent, ATMOSPHERE_HALO_EXTENT);
  assert.equal(featureExtentOf(PLANET_FEATURE.ATMOSPHERE).haloExtent, ATMOSPHERE_HALO_EXTENT);
  assert.equal(featureExtentOf(PLANET_FEATURE.OZONE).extent, OZONE_HALO_EXTENT);
  assert.equal(featureExtentOf(PLANET_FEATURE.OZONE).haloExtent, OZONE_HALO_EXTENT);
  assert.equal(featureExtentOf(PLANET_FEATURE.STORM).extent, BASE_SPHERE_EXTENT);
});

test('the real sector generator produces a varied, stable medium-plus population', () => {
  const config = GAME_CONFIG;
  const counts = Object.fromEntries(
    PLANET_FEATURE_DEFINITIONS.map((definition) => [definition.key, 0]),
  );
  let eligible = 0;
  for (let sy = -3; sy <= 3; sy += 1) {
    for (let sx = -3; sx <= 3; sx += 1) {
      const plan = createSectorBlueprint({
        runSeed: 20270102,
        sx,
        sy,
        config,
        referenceMass: 20,
        isOrigin: sx === 0 && sy === 0,
      });
      const again = createSectorBlueprint({
        runSeed: 20270102,
        sx,
        sy,
        config,
        referenceMass: 20,
        isOrigin: sx === 0 && sy === 0,
      });
      const bodies = generateSectorBodies(plan, config);
      const bodiesAgain = generateSectorBodies(again, config);
      for (let i = 0; i < bodies.length; i += 1) {
        const data = planetFeatureDataOf(bodies[i]);
        const repeated = planetFeatureDataOf(bodiesAgain[i]);
        if (!data) continue;
        eligible += 1;
        counts[data.key] += 1;
        assert.deepEqual(data, repeated, 'regenerating the sector keeps feature identity');
      }
    }
  }
  assert.ok(eligible > 300, `representative area contains eligible planets (${eligible})`);
  for (const definition of PLANET_FEATURE_DEFINITIONS) {
    assert.ok(counts[definition.key] > 0, `${definition.key} appears in generated space`);
  }
  assert.ok(counts.rings > 0 && counts.storm > 0);
});

test('sphere silhouette uses screen-space fwidth coverage instead of radius feathering', () => {
  assert.match(SPHERE_FRAGMENT, /fwidth\(r\)/);
  assert.match(SPHERE_FRAGMENT, /1\.0 - smoothstep\(1\.0 - edge \* 0\.55/);
  assert.doesNotMatch(SPHERE_FRAGMENT, /smoothstep\(0\.975,\s*1\.005,\s*r\)/);
});

test('sector unload/reload recreates the same planetary feature', () => {
  const sim = createCampaignSimulation(0);
  const target = [...sim.bodies.values()].find(
    (body) => body.sectorKey === '0,0' && body.kind === 'ordinary' && planetFeatureDataOf(body),
  );
  assert.ok(target, 'the origin sector should contain a feature planet');
  const sourceId = target.sourceId;
  const before = planetFeatureDataOf(target);
  const player = sim.player;

  player.x = 60000;
  player.y = 40000;
  sim.update(1 / 60, null);
  assert.equal(sim.sectorManager.records.get('0,0').loaded, false, 'the sector was unloaded');

  player.x = 1024 - sim.originX;
  player.y = 1024 - sim.originY;
  sim.update(1 / 60, null);
  const reloaded = [...sim.bodies.values()].find((body) => body.sourceId === sourceId);
  assert.ok(reloaded, 'the same source planet is regenerated');
  assert.deepEqual(planetFeatureDataOf(reloaded), before);
});

test('save/continue preserves the planetary feature through a persisted sector', async () => {
  const sim = createCampaignSimulation(0);
  const target = [...sim.bodies.values()].find(
    (body) => body.sectorKey === '0,0' && body.kind === 'ordinary' && planetFeatureDataOf(body),
  );
  assert.ok(target, 'the origin sector should contain a feature planet');
  const victim = [...sim.bodies.values()].find(
    (body) =>
      body.sectorKey === '0,0' &&
      body.kind === 'ordinary' &&
      body.id !== target.id &&
      !body.isPlayer,
  );
  assert.ok(victim, 'a different body is available to dirty the sector');
  const sourceId = target.sourceId;
  const before = planetFeatureDataOf(target);
  sim.removeBody(victim);

  const store = new MemoryWorldStore();
  await store.init();
  const runId = 'feature-test-run';
  const meta = saveMetaFor(sim, 'campaign-0', runId);
  const entries = sim.sectorManager.collectSaveBatch();
  assert.ok(entries.length >= 1);
  await store.saveWorld({
    slot: 'campaign-0',
    runId,
    meta,
    sectors: entries.map((entry) => entry.record),
  });

  const loadedMeta = await store.loadMeta('campaign-0');
  const records = await store.loadSectors('campaign-0', runId);
  const resumed = createResumedSimulation(loadedMeta, records);
  const resumedTarget = [...resumed.bodies.values()].find((body) => body.sourceId === sourceId);
  assert.ok(resumedTarget, 'the saved sector restores the feature planet');
  assert.deepEqual(planetFeatureDataOf(resumedTarget), before);
});
