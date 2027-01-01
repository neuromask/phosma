import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_CONFIG } from '../src/config/gameConfig.js';
import { CAMPAIGN_LEVELS } from '../src/config/levels.js';
import { Camera2D } from '../src/rendering/Camera2D.js';
import {
  createAmbientSimulation,
  createCampaignSimulation,
  createZenSimulation,
} from '../src/core/WorldFactory.js';

function circleOverlaps(sim) {
  const bodies = [...sim.bodies.values()];
  let overlaps = 0;
  for (let i = 0; i < bodies.length; i += 1) {
    for (let j = i + 1; j < bodies.length; j += 1) {
      const a = bodies[i];
      const b = bodies[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < a.radius + b.radius) overlaps += 1;
    }
  }
  return overlaps;
}

test('three hand-authored campaign levels have the intended dense populations', () => {
  const expectedCounts = [195, 262, 293];
  const referenceViewWidth = 1440 / GAME_CONFIG.camera.maxBaseZoom;
  const referenceViewHeight = 900 / GAME_CONFIG.camera.maxBaseZoom;

  for (let index = 0; index < 3; index += 1) {
    const level = CAMPAIGN_LEVELS[index];
    const sim = createCampaignSimulation(index);
    const player = sim.player;
    const others = [...sim.bodies.values()].filter((body) => body !== player);
    const near = others.filter(
      (body) => Math.hypot(body.x - player.x, body.y - player.y) <= 1000,
    );
    const threatsNear = others.filter(
      (body) =>
        Math.hypot(body.x - player.x, body.y - player.y) <= level.safeRadius &&
        body.radius >= player.radius * (1 + GAME_CONFIG.physics.absorption.radiusAdvantage),
    );

    assert.equal(others.length, expectedCounts[index], `level ${index + 1} population`);
    assert.ok(expectedCounts[index] >= 160 && expectedCounts[index] <= 300);
    assert.ok(near.length >= 40 && near.length <= 60, `near population: ${near.length}`);
    assert.equal(threatsNear.length, 0, 'no larger organism starts beside the player');
    assert.equal(circleOverlaps(sim), 0, 'seeded placement has no overlaps');
    const viewWidths = sim.world.width / referenceViewWidth;
    assert.ok(viewWidths >= 20 && viewWidths <= 30, `world is ${viewWidths.toFixed(1)} viewports wide`);
    assert.ok(sim.world.height >= 10 * 760, 'world has room for distant ecological regions');
    assert.equal(sim.targetMass, level.targetMass);
    assert.equal(sim.timeScale, 0.5);
    assert.ok(sim.player.active);
    assert.ok(sim.player.mass < sim.targetMass);

    const visible = others.filter(
      (body) =>
        Math.abs(body.x - player.x) <= referenceViewWidth * 0.5 &&
        Math.abs(body.y - player.y) <= referenceViewHeight * 0.5,
    );
    const edibleVisible = visible.filter(
      (body) =>
        body.radius <= player.radius / (1 + GAME_CONFIG.physics.absorption.radiusAdvantage),
    );
    assert.ok(visible.length >= 20 && visible.length <= 35, `initial screen population: ${visible.length}`);
    assert.ok(
      edibleVisible.length / visible.length >= 0.7,
      `most initial neighbours are edible (${edibleVisible.length}/${visible.length})`,
    );
    const nearRadius = 1000;
    const nearField = others.filter(
      (body) => Math.hypot(body.x - player.x, body.y - player.y) <= nearRadius,
    );
    assert.ok(
      nearField.length >= 40 && nearField.length <= 60,
      `near field (r=1000, about 2–3 screens of area): ${nearField.length}`,
    );
    const dangerousVisible = visible.filter(
      (body) =>
        body.radius >= player.radius * (1 + GAME_CONFIG.physics.absorption.radiusAdvantage),
    );
    assert.ok(dangerousVisible.length >= 1, 'some larger neighbours must be avoided from the start');

    for (const [tier, [minFactor, maxFactor]] of Object.entries(GAME_CONFIG.massTiers)) {
      const inTier = others.filter(
        (body) =>
          body.mass >= level.player.mass * minFactor - 1e-9 &&
          body.mass <= level.player.mass * maxFactor + 1e-9,
      );
      assert.ok(inTier.length > 0, `level ${index + 1} includes the ${tier} tier`);
    }
    const giants = others.filter(
      (body) => body.mass >= level.player.mass * GAME_CONFIG.massTiers.giant[0],
    );
    assert.ok(giants.length > 0);
    assert.ok(
      giants.every(
        (body) =>
          body.radius >
          sim.player.radius * Math.sqrt(GAME_CONFIG.massTiers.giant[0]) * 0.98,
      ),
      'giant radius is physical: sqrt(80) ≈ 8.9× the starting radius at minimum',
    );
    assert.ok(
      giants.every((body) => Math.hypot(body.x - player.x, body.y - player.y) > level.safeRadius * 4),
      'giants start in distant regions',
    );
  }
});

test('the player opens at rest and passive organisms start with a calm drift', () => {
  const scale = GAME_CONFIG.physics.initialDriftScale;
  for (let index = 0; index < 3; index += 1) {
    const level = CAMPAIGN_LEVELS[index];
    const sim = createCampaignSimulation(index);
    const player = sim.player;
    assert.equal(player.vx, 0, `level ${index + 1} player vx`);
    assert.equal(player.vy, 0, `level ${index + 1} player vy`);

    const ordinary = [...sim.bodies.values()].filter((body) => body.kind === 'ordinary');
    const speeds = ordinary.map((body) => Math.hypot(body.vx, body.vy));
    const authoredMax = Math.max(
      ...level.zones.flatMap((zone) => zone.members.map((member) => member.speeds[1])),
    );
    assert.ok(
      Math.max(...speeds) <= authoredMax * scale + 1e-9,
      `level ${index + 1} respects the initial drift scale`,
    );
    const mean = speeds.reduce((sum, speed) => sum + speed, 0) / speeds.length;
    assert.ok(mean >= 4 && mean <= 9, `level ${index + 1} starts calm (mean ${mean.toFixed(2)})`);
  }
});

test('camera growth is tied to radius and produces the intended wider views', () => {
  const camera = new Camera2D();
  camera.setViewport(1440, 900);
  const base = camera.baseZoom;
  const startMass = 20;
  const exponent = GAME_CONFIG.camera.growthExponent;

  for (const radiusRatio of [2, 4, 10]) {
    const zoom = camera.targetZoomFor({ mass: startMass * radiusRatio * radiusRatio }, startMass);
    const expectedZoom = base * Math.pow(radiusRatio, -exponent);
    assert.ok(Math.abs(zoom - expectedZoom) < 1e-9, 'zoom uses sqrt(mass), i.e. physical radius');
    assert.ok(Math.abs(base / zoom - Math.pow(radiusRatio, exponent)) < 1e-9);
  }
  assert.ok(Math.abs(base / camera.targetZoomFor({ mass: startMass * 4 }, startMass) / Math.pow(2, 0.8) - 1) < 1e-9);
  assert.ok(Math.abs(base / camera.targetZoomFor({ mass: startMass * 16 }, startMass) / 3.0 - 1) < 0.05);
  assert.ok(Math.abs(base / camera.targetZoomFor({ mass: startMass * 100 }, startMass) / 6.3 - 1) < 0.05);

  camera.setWorld({ width: 33000, height: 17500 });
  const player = { mass: startMass * 16, x: 5000, y: 5000, vx: 0, vy: 0 };
  camera.snapTo(5000, 5000, base);
  camera.follow(player, startMass, 0.05);
  assert.ok(camera.zoom < base && camera.zoom > camera.targetZoomFor(player, startMass));
  assert.equal(camera.targetZoomFor(player, startMass), camera.baseZoom * Math.pow(4, -exponent));
});

test('growth stages unlock larger prey tiers', () => {
  const expectedUnlockFactor = [3, 15, 80];
  for (let index = 0; index < 3; index += 1) {
    const level = CAMPAIGN_LEVELS[index];
    const sim = createCampaignSimulation(index);
    const player = sim.player;
    const others = [...sim.bodies.values()].filter((body) => body !== player);
    const edibleAt = (mass) => {
      player.setMass(mass);
      return others.filter(
        (body) =>
          body.radius <=
          player.radius / (1 + GAME_CONFIG.physics.absorption.radiusAdvantage),
      );
    };

    const early = edibleAt(level.player.mass);
    assert.ok(early.length > 0, 'there is edible life at the start');
    assert.equal(
      early.filter((body) => body.mass >= level.player.mass * 15 - 1e-9).length,
      0,
      'huge and giant organisms are not edible at the start',
    );

    const late = edibleAt(level.targetMass * 0.9);
    const newlyEdible = late.filter(
      (body) => body.mass >= level.player.mass * expectedUnlockFactor[index] - 1e-9,
    );
    assert.ok(
      newlyEdible.length > 0,
      `level ${index + 1} has an edible target from a higher tier near its goal`,
    );
    assert.ok(late.length > early.length, 'growth makes more organisms available');
  }
});

test('campaign layouts are deterministic for a given level seed', () => {
  const first = createCampaignSimulation(2);
  const second = createCampaignSimulation(2);
  const snapshot = (sim) =>
    [...sim.bodies.values()].map((body) => [
      body.id,
      body.x.toFixed(6),
      body.y.toFixed(6),
      body.mass.toFixed(6),
      body.colorIndex,
    ]);
  assert.deepEqual(snapshot(first), snapshot(second));
});

test('campaign speed presets cover slow, normal and accelerated flow and ease smoothly', () => {
  const sim = createCampaignSimulation(0);
  const seen = [sim.targetTimeScale];
  for (let i = 0; i < 3; i += 1) seen.push(sim.changeTimeScale(1));
  assert.deepEqual(seen, [0.5, 0.75, 1, 1.5]);
  assert.equal(sim.timeScale, 0.5, 'target changes are not instant');
  sim.update(1 / 30, null);
  assert.ok(sim.timeScale > 0.5 && sim.timeScale < 1.5, 'time scale eases toward target');
  sim.changeTimeScale(1);
  assert.equal(sim.targetTimeScale, 2, 'accelerated flow is available');
  sim.changeTimeScale(-1);
  assert.equal(sim.targetTimeScale, 1.5);
  for (let i = 0; i < 10; i += 1) sim.changeTimeScale(-1);
  assert.equal(sim.targetTimeScale, 0.1);
  sim.update(1 / 30, null);
  assert.ok(sim.timeScale >= 0.1 && sim.timeScale <= 2);
});

test('Zen opens with a bounded population and hard population cap', () => {
  const sim = createZenSimulation({ seed: 12345 });
  const count = sim._countOrdinary();
  assert.ok(count >= 100 && count <= 124, `Zen population ${count}`);
  assert.equal(count, GAME_CONFIG.zen.initialPopulation);
  assert.equal(sim.player.mass, GAME_CONFIG.zen.startMass);
  assert.equal(circleOverlaps(sim), 0, 'Zen entry field has no overlaps');
  assert.equal(sim.targetMass, null, 'Zen has no mandatory objective');
  assert.equal(sim.zen.hardCap, GAME_CONFIG.zen.hardCap);
  assert.ok(sim.zen.hardCap <= 130);
});

test('Zen refills gradually, cleans distant bodies and never exceeds its cap', () => {
  const config = structuredClone(GAME_CONFIG);
  config.zen.spawnInterval = 0.05;
  config.zen.lowPopulationMultiplier = 1;
  const sim = createZenSimulation({ seed: 987, config });
  const countBefore = sim._countOrdinary();

  // Remove a few bodies to make room, then let the manager refill step by step.
  const remove = [...sim.bodies.values()]
    .filter((body) => body.kind === 'ordinary')
    .slice(0, 5);
  for (const body of remove) sim.removeBody(body);
  assert.equal(sim._countOrdinary(), countBefore - 5);

  sim.step(1 / 120);
  const afterOneStep = sim._countOrdinary();
  assert.ok(afterOneStep <= countBefore - 4, 'spawns are trickled, not batched');
  for (let i = 0; i < 4000; i += 1) sim.step(1 / 120);
  assert.ok(sim._countOrdinary() <= sim.zen.hardCap, 'hard cap respected');
  assert.ok(sim.zenSpawned > 0, 'manager spawns replacement life');

  // Teleport the player far away. Distant bodies are cleaned and replaced.
  sim.player.x = sim.world.width - 3000;
  sim.player.y = sim.world.height - 3000;
  for (let i = 0; i < 500; i += 1) sim.step(1 / 120);
  assert.ok(sim.zenCleaned > 0, 'distant organisms are cleaned up');
  assert.ok(sim._countOrdinary() <= sim.zen.hardCap);
});

test('Zen respawns a consumed player into a safe pocket without resetting the field', () => {
  const sim = createZenSimulation({ seed: 555 });
  const player = sim.player;
  const survivorId = [...sim.bodies.values()].find((b) => b.kind === 'ordinary').id;
  player.setMass(0.05);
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
  assert.ok(sim.stats.respawns === 1);

  const threatClearance = Math.min(
    ...[...sim.bodies.values()]
      .filter((body) => body.id !== respawned.id)
      .map(
        (body) =>
          Math.hypot(body.x - respawned.x, body.y - respawned.y) -
          body.radius -
          respawned.radius,
      ),
  );
  assert.ok(threatClearance > 30, `respawn clearance ${threatClearance}`);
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
