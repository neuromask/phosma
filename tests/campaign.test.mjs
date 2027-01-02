import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_CONFIG } from '../src/config/gameConfig.js';
import { CAMPAIGN_LEVELS } from '../src/config/levels.js';
import { Camera2D } from '../src/rendering/Camera2D.js';
import { internalDetailOf } from '../src/rendering/bodyLod.js';
import { radiusForMass } from '../src/physics/Body.js';
import { MemoryWorldStore } from '../src/core/WorldPersistence.js';
import {
  createAmbientSimulation,
  createCampaignSimulation,
  createResumedSimulation,
  createZenSimulation,
} from '../src/core/WorldFactory.js';
import {
  createSectorBlueprint,
  generateSectorBodies,
  sampleApexMass,
} from '../src/world/SectorGenerator.js';
import { mulberry32 } from '../src/core/random.js';

const REFERENCE_VIEW_WIDTH = 1440 / GAME_CONFIG.camera.maxBaseZoom;
const REFERENCE_VIEW_HEIGHT = 900 / GAME_CONFIG.camera.maxBaseZoom;
const ADVANTAGE = GAME_CONFIG.physics.absorption.radiusAdvantage;

function visibleStats(sim) {
  const player = sim.player;
  let visible = 0;
  let near = 0;
  let dangerous = 0;
  let edible = 0;
  for (const body of sim.bodies.values()) {
    if (body.isPlayer || body.kind !== 'ordinary') continue;
    const dx = body.x - player.x;
    const dy = body.y - player.y;
    if (
      Math.abs(dx) <= REFERENCE_VIEW_WIDTH * 0.5 &&
      Math.abs(dy) <= REFERENCE_VIEW_HEIGHT * 0.5
    ) {
      visible += 1;
      if (body.radius >= player.radius * (1 + ADVANTAGE)) dangerous += 1;
      if (body.radius <= player.radius / (1 + ADVANTAGE)) edible += 1;
    }
    if (Math.hypot(dx, dy) <= 1000) near += 1;
  }
  return { visible, near, dangerous, edible };
}

function countTiers(sim) {
  const counts = {};
  for (const body of sim.bodies.values()) {
    if (body.kind !== 'ordinary') continue;
    counts[body.tier] = (counts[body.tier] ?? 0) + 1;
  }
  return counts;
}

function snapshotBodies(sim) {
  return [...sim.bodies.values()]
    .map((body) => [
      body.id,
      body.sourceId,
      body.sectorKey,
      body.x.toFixed(6),
      body.y.toFixed(6),
      body.mass.toFixed(6),
    ])
    .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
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

test('infinite campaign worlds open dense, deterministic fields with the full mass hierarchy', () => {
  for (let index = 0; index < CAMPAIGN_LEVELS.length; index += 1) {
    const level = CAMPAIGN_LEVELS[index];
    const sim = createCampaignSimulation(index);
    const player = sim.player;

    assert.equal(sim.infinite, true);
    assert.equal(sim.world.infinite, true);
    assert.equal(Number.isFinite(sim.world.width), false, 'no final world width');
    assert.equal(Number.isFinite(sim.world.height), false, 'no final world height');
    assert.equal(sim.timeScale, 1);
    assert.equal(sim.targetMass, level.targetMass);
    assert.equal(player.mass, level.player.mass);
    assert.equal(player.vx, 0);
    assert.equal(player.vy, 0);
    assert.ok(sim.sectorManager, 'infinite starts with a sector manager');
    assert.deepEqual(sim.sectorManager.getHudState().sectorX, 0);
    assert.deepEqual(sim.sectorManager.getHudState().sectorY, 0);
    assert.ok(sim.bodies.size > 500, 'a dense local bubble is already instantiated');

    const stats = visibleStats(sim);
    assert.ok(
      stats.visible >= 20 && stats.visible <= 35,
      `level ${index + 1} initial screen population: ${stats.visible}`,
    );
    assert.ok(
      stats.near >= 35 && stats.near <= 65,
      `level ${index + 1} near-field population (r=1000): ${stats.near}`,
    );
    assert.ok(stats.dangerous >= 1, 'there is a larger neighbour to avoid');
    assert.ok(
      stats.edible / stats.visible >= 0.7,
      `most initial neighbours are edible (${stats.edible}/${stats.visible})`,
    );

    const tiers = countTiers(sim);
    for (const tier of ['micro', 'tiny', 'small', 'medium', 'large', 'huge', 'giant']) {
      assert.ok((tiers[tier] ?? 0) > 0, `level ${index + 1} includes the ${tier} tier`);
    }

    // Colossal and heavier habitats are rarer than the opening view can
    // guarantee on every seed. Search the deterministic neighbourhood instead
    // of requiring one specific lucky roll in the first nine sectors.
    let colossalFound = false;
    for (let ring = 2; ring <= 18 && !colossalFound; ring += 1) {
      for (const [sx, sy] of [
        [ring, 0],
        [-ring, 0],
        [0, ring],
        [0, -ring],
        [ring, ring],
        [-ring, ring],
        [ring, -ring],
        [-ring, -ring],
      ]) {
        const plan = createSectorBlueprint({
          runSeed: level.seed,
          sx,
          sy,
          config: GAME_CONFIG,
          referenceMass: level.player.mass,
          isOrigin: false,
        });
        if (plan.apexTier === 'colossal') {
          const bodies = generateSectorBodies(plan, GAME_CONFIG);
          if (bodies.some((body) => body.tier === 'colossal')) {
            colossalFound = true;
            break;
          }
        }
      }
    }
    assert.ok(colossalFound, `level ${index + 1} has colossal habitats in its deterministic universe`);

    for (const body of sim.bodies.values()) {
      if (body.kind !== 'ordinary') continue;
      const distance = Math.hypot(body.x - player.x, body.y - player.y);
      assert.ok(
        distance > GAME_CONFIG.world.startSafeRadius,
        'no generated organism starts inside the opening clearing',
      );
      if (body.tier === 'giant' || body.tier === 'colossal') {
        assert.ok(
          body.radius >= radiusForMass(
            GAME_CONFIG.massTiers[body.tier][0] * level.player.mass,
            GAME_CONFIG.physics.density,
          ) * 0.98,
          `${body.tier} radius is real physics, not a rendering multiplier`,
        );
      }
    }

    const originBodies = [...sim.bodies.values()].filter(
      (body) => body.kind === 'ordinary' && body.sectorKey === '0,0',
    );
    for (let i = 0; i < originBodies.length; i += 1) {
      for (let j = i + 1; j < originBodies.length; j += 1) {
        const a = originBodies[i];
        const b = originBodies[j];
        assert.ok(
          Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius - 1e-6,
          'the opening field is seeded without accidental overlaps',
        );
      }
    }
  }
});

test('a seed reproduces the same streamed universe, while another seed differs', () => {
  const first = createCampaignSimulation(1);
  const second = createCampaignSimulation(1);
  const different = createCampaignSimulation(2);
  assert.deepEqual(snapshotBodies(first), snapshotBodies(second));
  assert.notDeepEqual(snapshotBodies(first), snapshotBodies(different));

  const planA = createSectorBlueprint({
    runSeed: 0x12345678,
    sx: 7,
    sy: -4,
    config: GAME_CONFIG,
    referenceMass: 20,
    isOrigin: false,
  });
  const planB = createSectorBlueprint({
    runSeed: 0x12345678,
    sx: 7,
    sy: -4,
    config: GAME_CONFIG,
    referenceMass: 20,
    isOrigin: false,
  });
  assert.deepEqual(
    generateSectorBodies(planA, GAME_CONFIG).map((body) => [body.sourceId, body.x, body.y, body.mass]),
    generateSectorBodies(planB, GAME_CONFIG).map((body) => [body.sourceId, body.x, body.y, body.mass]),
  );
});

test('mass hierarchy is continuous and has no fixed final category', () => {
  const rng = mulberry32(0xfeed);
  const samples = [];
  for (let i = 0; i < 80; i += 1) samples.push(sampleApexMass(rng, 20, GAME_CONFIG));
  assert.ok(samples.every((mass) => Number.isFinite(mass) && mass > 0));
  assert.ok(
    samples.some((mass) => mass > 20 * GAME_CONFIG.massTiers.colossal[1]),
    'the Pareto tail extends beyond the colossal band',
  );
  assert.ok(
    sampleApexMass(() => 1e-7, 20, GAME_CONFIG) >
      20 * GAME_CONFIG.massTiers.colossal[1] * 4,
    'no artificial upper bound truncates the heavy tail',
  );
});

test('growth opens new prey tiers without a hard transition', () => {
  for (let index = 0; index < CAMPAIGN_LEVELS.length; index += 1) {
    const sim = createCampaignSimulation(index);
    const player = sim.player;
    const others = [...sim.bodies.values()].filter((body) => body.kind === 'ordinary');
    const edibleAt = (mass) => {
      player.setMass(mass);
      return others.filter(
        (body) => body.radius <= player.radius / (1 + ADVANTAGE),
      );
    };

    const early = edibleAt(sim.startMass);
    assert.ok(early.length > 0);
    assert.equal(
      early.filter(
        (body) => body.mass >= sim.startMass * GAME_CONFIG.massTiers.huge[0],
      ).length,
      0,
      'huge and larger organisms are not edible at the start',
    );
    const late = edibleAt(sim.targetMass * 0.9);
    assert.ok(late.length > early.length, 'growth makes more of the same world available');
    assert.ok(
      late.some(
        (body) => body.mass >= sim.startMass * GAME_CONFIG.massTiers.large[0],
      ),
      'previously dangerous larger prey becomes edible',
    );
  }
});

test('floating-origin rebasing preserves relative geometry and velocities', () => {
  const sim = createCampaignSimulation(0);
  const player = sim.player;
  const other = [...sim.bodies.values()].find((body) => body.kind === 'ordinary');
  const before = {
    globalX: player.x + sim.originX,
    globalY: player.y + sim.originY,
    relX: other.x - player.x,
    relY: other.y - player.y,
    vx: other.vx,
    vy: other.vy,
    originX: sim.originX,
    originY: sim.originY,
  };
  for (const body of sim.bodies.values()) {
    if (!body.active) continue;
    body.x += 6000;
    body.y -= 5000;
  }
  const event = sim.rebaseIfNeeded();
  assert.ok(event);
  assert.equal(player.x, 0);
  assert.equal(player.y, 0);
  assert.equal(player.x + sim.originX, before.globalX + 6000);
  assert.equal(player.y + sim.originY, before.globalY - 5000);
  assert.equal(
    (other.x - player.x).toFixed(6),
    before.relX.toFixed(6),
    'relative x is unchanged by the origin shift',
  );
  assert.equal(
    (other.y - player.y).toFixed(6),
    before.relY.toFixed(6),
    'relative y is unchanged by the origin shift',
  );
  assert.equal(other.vx, before.vx);
  assert.equal(other.vy, before.vy);
  assert.ok(sim.originX > before.originX);
  for (const body of sim.bodies.values()) {
    assert.ok(Number.isFinite(body.x) && Math.abs(body.x) < 1e6);
    assert.ok(Number.isFinite(body.y) && Math.abs(body.y) < 1e6);
  }
});

test('the player can travel far beyond the old map bounds while sectors stream', () => {
  const sim = createCampaignSimulation(0);
  const player = sim.player;
  player.x = 60000;
  player.y = 40000;
  sim.update(1 / 60, null);
  assert.equal(player.x, 0, 'the origin rebased around the traveller');
  assert.ok(sim.sectorManager.playerSector.sx > 10);
  assert.ok(sim.sectorManager.playerSector.sy > 10);
  assert.ok(sim.sectorManager.activeKeys.size >= 9);
  assert.ok(sim.bodies.size > 500);

  // Flood a few frames so the nearby pre-generation ring fills. It must stay
  // bounded by sectors, not by the lifetime of the session.
  for (let i = 0; i < 40; i += 1) sim.update(1 / 60, null);
  assert.ok(sim.sectorManager.records.size < 200, 'inactive sectors are not all resident');
  assert.ok(sim.bodies.size < 5000, 'the active memory bubble stays bounded');
  for (const body of sim.bodies.values()) {
    assert.ok(Number.isFinite(body.x) && Number.isFinite(body.y));
  }
});

test('a wide viewport does not turn the camera view into a larger physics bubble', () => {
  const sim = createCampaignSimulation(0);
  sim.player.setMass(200);
  // At 1920x1080 and mass 200 the camera view is about 4800 world units wide.
  // The old viewport-driven logic promoted 25 sectors to full physics here.
  for (let i = 0; i < 30; i += 1) {
    sim.sectorManager.update({ simDt: 0, viewWidth: 4800, viewHeight: 2700 });
  }
  assert.equal(sim.sectorManager.activeKeys.size, 9, 'only the 3x3 physics bubble is active');
  assert.equal(sim.sectorManager.loadedKeys.size <= 25, true, 'the nearby render ring stays bounded');
  assert.equal(sim.bodies.size < 3500, true, 'wide views do not instantiate the whole streamed universe');
});

test('a huge player view streams real planets across the whole screen', () => {
  const sim = createCampaignSimulation(0);
  sim.player.setMass(17000);
  // Our 1440x900 browser view at mass 17000 is about 21,244 world units wide.
  for (let i = 0; i < 30; i += 1) {
    sim.sectorManager.update({ simDt: 0, viewWidth: 21244, viewHeight: 13278 });
  }
  assert.equal(sim.sectorManager.activeKeys.size, 9, 'full physics stays in the small bubble');
  assert.equal(sim.sectorManager.loadedKeys.size, 169, 'the 13x13 render ring covers the whole view');
  assert.equal(sim.bodies.size > 12000, true, 'planets are streamed all the way to the screen edges');
});

test('a consumed organism stays consumed after its sector is unloaded and revisited', () => {
  const sim = createCampaignSimulation(0);
  const player = sim.player;
  const victim = [...sim.bodies.values()].find(
    (body) => body.kind === 'ordinary' && body.sectorKey === '0,0' && !body.isPlayer,
  );
  assert.ok(victim);
  const sourceId = victim.sourceId;
  sim.removeBody(victim);
  const record = sim.sectorManager.records.get('0,0');
  assert.equal(record.removed.has(sourceId), true);

  player.x = 60000;
  player.y = 40000;
  sim.update(1 / 60, null);
  assert.equal(record.loaded, false, 'the old sector is distant now');
  assert.equal(sim.sectorManager.records.get('0,0'), record);

  // Return to the original global position. The sector regenerates from its
  // deterministic plan plus the persistent removal overlay.
  player.x = 1024 - sim.originX;
  player.y = 1024 - sim.originY;
  sim.update(1 / 60, null);
  assert.equal(record.loaded, true);
  assert.equal(
    [...sim.bodies.values()].some((body) => body.sourceId === sourceId),
    false,
    'the consumed organism is not regenerated',
  );
});

test('save/load preserves player, seed, origin and modified sectors', async () => {
  const sim = createCampaignSimulation(0);
  const player = sim.player;
  const victim = [...sim.bodies.values()].find(
    (body) => body.kind === 'ordinary' && body.sectorKey === '0,0' && !body.isPlayer,
  );
  assert.ok(victim);
  const victimId = victim.sourceId;
  player.setMass(137.25);
  player.vx = 4.5;
  sim.removeBody(victim);

  const store = new MemoryWorldStore();
  await store.init();
  const runId = 'test-run';
  const meta = saveMetaFor(sim, 'campaign-0', runId);
  const entries = sim.sectorManager.collectSaveBatch();
  await store.saveWorld({
    slot: 'campaign-0',
    runId,
    meta,
    sectors: entries.map((entry) => entry.record),
  });

  const loadedMeta = await store.loadMeta('campaign-0');
  const records = await store.loadSectors('campaign-0', runId);
  assert.equal(loadedMeta.seed, sim.seed);
  assert.equal(loadedMeta.originX, sim.originX);
  assert.equal(records.length >= 1, true);

  const resumed = createResumedSimulation(loadedMeta, records);
  assert.equal(resumed.seed, sim.seed);
  assert.equal(resumed.player.mass, 137.25);
  assert.equal(resumed.player.vx, 4.5);
  assert.equal(resumed.originX, sim.originX);
  assert.equal(resumed.originY, sim.originY);
  assert.equal(
    [...resumed.bodies.values()].some((body) => body.sourceId === victimId),
    false,
    'persisted removals survive a full reload',
  );
});

test('camera zoom is continuous, radius-driven and never artificially capped', () => {
  const camera = new Camera2D();
  camera.setViewport(1440, 900);
  const base = camera.baseZoom;
  const startMass = 20;
  const exponent = GAME_CONFIG.camera.growthExponent;
  assert.ok(
    Math.abs(base - camera.orbitZoom * GAME_CONFIG.camera.framingScale) < 1e-9,
    'gameplay framing doubles the viewport-fit baseline while the menu keeps its own',
  );

  for (const radiusRatio of [2, 4, 10, 100]) {
    const zoom = camera.targetZoomFor(
      { mass: startMass * radiusRatio * radiusRatio },
      startMass,
    );
    const expectedZoom = base * Math.pow(radiusRatio, -exponent);
    assert.ok(Math.abs(zoom - expectedZoom) < 1e-9, 'zoom uses physical radius');
  }
  assert.ok(
    camera.targetZoomFor({ mass: startMass * 0.5 }, startMass) > base,
    'the camera zooms in continuously as the player shrinks',
  );
  assert.ok(
    camera.targetZoomFor({ mass: startMass * 1e9 }, startMass) > 0,
    'extreme growth still has a finite, continuous view',
  );

  camera.setWorld({ infinite: true, sectorSize: GAME_CONFIG.world.sectorSize });
  const player = { mass: startMass * 16, x: 5000, y: -5000, vx: 0, vy: 0 };
  camera.snapTo(5000, -5000, base);
  camera.follow(player, startMass, 0.05);
  assert.ok(camera.x > 0 && camera.y < 0, 'infinite camera is not clamped to a box');
  assert.ok(camera.zoom < base);
});

test('internal shader detail is continuous, screen-gated and grows with size', () => {
  const reference = 36;
  const zoom = 2.1;
  const detail = (radius, extraZoom = zoom) =>
    internalDetailOf({ radius }, extraZoom, reference);

  assert.equal(detail(reference * 0.2), 0, 'tiny organisms keep the original shader path');
  const medium = detail(reference);
  const large = detail(reference * 2);
  const giant = detail(reference * 9);
  assert.ok(medium > 0, 'player-sized organisms receive visible internal life');
  assert.ok(medium < large && large < giant, 'complexity rises continuously with size');
  assert.equal(detail(reference * 30), 1, 'colossal organisms reach full complexity');
  assert.equal(
    detail(reference * 30, 0.001),
    0,
    'a body that is only a few pixels wide never pays for extra detail',
  );
  assert.ok(
    detail(reference * 2, 0.5) < detail(reference * 2, zoom),
    'the same body gains detail as its projected screen size grows',
  );
});

test('a campaign objective is a milestone, not a final mass', () => {
  const sim = createCampaignSimulation(0);
  const oldTarget = sim.targetMass;
  sim.player.setMass(oldTarget + 1);
  sim.step(1 / 120);
  assert.equal(sim.victory, true);
  assert.equal(sim.finished, false, 'the universe remains alive after a milestone');
  assert.ok(sim.takeEvents().some((event) => event.type === 'victory'));
  assert.equal(sim.continueAfterVictory(), true);
  assert.equal(sim.victory, false);
  assert.ok(sim.targetMass > oldTarget, 'the next goal extends the same universe');
  assert.equal(sim.player.mass > oldTarget, true);
  sim.step(1 / 120);
  assert.equal(sim.finished, false);
});

test('Zen shares the infinite ecology and respawns without resetting the field', () => {
  const sim = createZenSimulation({ seed: 12345 });
  assert.equal(sim.mode, 'zen');
  assert.equal(sim.targetMass, null);
  assert.equal(sim.infinite, true);
  assert.ok(sim.bodies.size > 500);
  assert.equal(sim.sectorManager.records.size < 100, true);
  const player = sim.player;
  const survivor = [...sim.bodies.values()].find(
    (body) => body.kind === 'ordinary' && body !== player,
  );
  const survivorId = survivor.id;
  player.setMass(0.005);
  sim.playerDefeated = true;
  sim._lastPlayerPosition = { x: player.x, y: player.y };
  sim.removeBody(player);
  const respawned = sim.respawnPlayer();
  assert.ok(respawned);
  assert.equal(sim.player, respawned);
  assert.equal(sim.playerDefeated, false);
  assert.equal(sim.finished, false);
  assert.equal(respawned.mass, GAME_CONFIG.zen.startMass);
  assert.ok(sim.bodies.has(survivorId), 'the existing ecosystem is preserved');
  assert.equal(sim.stats.respawns, 1);

  let clearance = Infinity;
  for (const body of sim.bodies.values()) {
    if (body === respawned) continue;
    clearance = Math.min(
      clearance,
      Math.hypot(body.x - respawned.x, body.y - respawned.y) -
        body.radius -
        respawned.radius,
    );
  }
  assert.ok(clearance > 30, `respawn clearance ${clearance}`);
});

test('campaign speed presets cover slow, normal and accelerated flow and ease smoothly', () => {
  const sim = createCampaignSimulation(0);
  const seen = [sim.targetTimeScale];
  for (let i = 0; i < 3; i += 1) seen.push(sim.changeTimeScale(1));
  assert.deepEqual(seen, [1, 1.5, 2, 2]);
  assert.equal(sim.timeScale, 1, 'target changes are not instant');
  sim.update(1 / 30, null);
  assert.ok(sim.timeScale > 1 && sim.timeScale < 2, 'time scale eases toward target');
  sim.changeTimeScale(1);
  assert.equal(sim.targetTimeScale, 2, 'accelerated flow is available');
  sim.changeTimeScale(-1);
  assert.equal(sim.targetTimeScale, 1.5);
  for (let i = 0; i < 10; i += 1) sim.changeTimeScale(-1);
  assert.equal(sim.targetTimeScale, 0.1);
  sim.update(1 / 30, null);
  assert.ok(sim.timeScale >= 0.1 && sim.timeScale <= 2);
});

test('debug flow can exceed the normal 2x cap but stays bounded', () => {
  const sim = createCampaignSimulation(0);
  sim.setDebugTimeScale(7.5);
  assert.equal(sim.timeScale, 7.5);
  assert.equal(sim.targetTimeScale, 7.5);
  sim.setDebugTimeScale(1000);
  assert.equal(sim.targetTimeScale, GAME_CONFIG.timeScale.debugMax);
  sim.setTimeScaleTarget(1000);
  assert.equal(sim.targetTimeScale, 2, 'normal controls stay capped at 2x');
});

test('ambient menu scene is alive, non-interactive and deterministic', () => {
  const sim = createAmbientSimulation();
  assert.equal(sim.bodies.size, GAME_CONFIG.ambient.count);
  assert.equal(sim.player, null);
  assert.equal(sim.mode, 'ambient');
  const positions = [...sim.bodies.values()].map((body) => [body.x, body.y]);
  for (let i = 0; i < 40; i += 1) sim.update(1 / 60, null);
  const after = [...sim.bodies.values()];
  assert.equal(after.length, GAME_CONFIG.ambient.count, 'ambient bodies are never consumed');
  assert.ok(after.some((body, index) => body.x !== positions[index][0]), 'ambient bodies drift');
});
