import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_CONFIG } from '../src/config/gameConfig.js';
import { massForRadius, radiusForMass } from '../src/physics/Body.js';
import { ejectionMassFor, playerSpeedLimitFor } from '../src/physics/Movement.js';
import { transferMass } from '../src/physics/Physics.js';
import { SpatialHash } from '../src/physics/SpatialHash.js';
import { mulberry32, randomRange } from '../src/core/random.js';
import {
  assertClose,
  makeSim,
  makeTestConfig,
  totalMass,
  totalMomentum,
} from './helpers.mjs';

test('ordinary body mass follows two-dimensional circle area', () => {
  const density = GAME_CONFIG.physics.density;
  const mass = 37.5;
  const radius = radiusForMass(mass, density);
  assertClose(assert, massForRadius(radius, density), mass, 1e-10, 'area mass');
  assertClose(
    assert,
    radius,
    Math.sqrt(mass / (Math.PI * density)),
    1e-12,
    'radius formula',
  );
});

test('spatial hash finds exactly the brute-force overlapping pairs once', () => {
  const rng = mulberry32(0x5eed);
  const bodies = [];
  for (let i = 0; i < 160; i += 1) {
    bodies.push({
      id: i + 1,
      x: randomRange(rng, 0, 900),
      y: randomRange(rng, 0, 900),
      radius: randomRange(rng, 4, 34),
      active: true,
    });
  }

  const hash = new SpatialHash(64);
  hash.rebuild(bodies);
  const found = new Map();
  hash.forEachOverlappingPair(bodies, (a, b) => {
    const key = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
    found.set(key, (found.get(key) ?? 0) + 1);
  });

  const expected = new Set();
  for (let i = 0; i < bodies.length; i += 1) {
    for (let j = i + 1; j < bodies.length; j += 1) {
      const a = bodies[i];
      const b = bodies[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) <= a.radius + b.radius) {
        expected.add(`${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`);
      }
    }
  }

  assert.deepEqual(new Set(found.keys()), expected);
  for (const count of found.values()) assert.equal(count, 1, 'pair visited once');
});

test('ejection follows the momentum-conservation equations exactly', () => {
  const sim = makeSim();
  const player = sim.addBody({
    kind: 'player',
    x: 4000,
    y: 4000,
    vx: 3,
    vy: -1,
    mass: 20,
  });
  const beforeMass = player.mass;
  const beforeMomentum = totalMomentum([player]);
  const particle = sim.ejectToward(player.x + 100, player.y, false);

  assert.ok(particle, 'ejection should succeed');
  const M = beforeMass;
  const q = ejectionMassFor(M, sim.startMass, GAME_CONFIG.ejection);
  const u = GAME_CONFIG.ejection.relativeSpeed;

  assertClose(assert, player.mass, M - q, 1e-12, 'player mass after ejection');
  assertClose(assert, particle.mass, q, 1e-12, 'ejected mass');
  assertClose(assert, player.vx, 3 - (q / M) * u, 1e-12, 'player vx');
  assertClose(assert, player.vy, -1, 1e-12, 'player vy');
  assertClose(assert, particle.vx, 3 + ((M - q) / M) * u, 1e-12, 'particle vx');
  assertClose(assert, particle.vy, -1, 1e-12, 'particle vy');
  assertClose(
    assert,
    particle.radius,
    radiusForMass(q, GAME_CONFIG.physics.density),
    1e-12,
    'particle radius from area mass',
  );

  const after = totalMomentum([player, particle]);
  assertClose(assert, after.x, beforeMomentum.x, 1e-9, 'total px');
  assertClose(assert, after.y, beforeMomentum.y, 1e-9, 'total py');
  assertClose(assert, totalMass([player, particle]), M, 1e-12, 'total mass');
  assert.equal(sim.stats.ejections, 1);
});

test('ejected mass starts tangent to the player, not a radius away', () => {
  const sim = makeSim();
  const player = sim.addBody({ kind: 'player', x: 4000, y: 4000, mass: 20 });
  const particle = sim.ejectToward(player.x + 100, player.y, false);

  assert.ok(particle, 'ejection should succeed');
  const centerDistance = Math.hypot(particle.x - player.x, particle.y - player.y);
  assertClose(
    assert,
    centerDistance,
    player.radius + particle.radius + 2.5,
    1e-9,
    'droplet center should sit just outside the shrunken player surface',
  );
});

test('inverted controls reverse the ejected direction', () => {
  const sim = makeSim();
  const player = sim.addBody({ kind: 'player', x: 4000, y: 4000, mass: 20 });
  const particle = sim.ejectToward(player.x + 100, player.y, true);
  assert.ok(particle);
  assert.ok(particle.x < player.x, 'particle flies away from the pointer');
  assert.ok(player.vx > 0, 'player recoils toward the pointer');
});

test('a three-second hold at normal flow ejects gently and releasing stops immediately', () => {
  const sim = makeSim();
  sim.setTimeScaleImmediate(1);
  const player = sim.addBody({ kind: 'player', x: 4000, y: 4000, mass: 20 });
  const aimX = player.x + 100;
  const aimY = player.y;

  for (let i = 0; i < 180; i += 1) {
    sim.update(1 / 60, { engaged: true, aimX, aimY, invertAim: false });
  }

  const lossFraction = (20 - player.mass) / 20;
  assert.ok(sim.stats.ejections >= 8, `expected at least 8 ejections, got ${sim.stats.ejections}`);
  assert.ok(sim.stats.ejections <= 10, 'repeated ejection respects the cooldown');
  assert.ok(lossFraction >= 0.05, `loss ${lossFraction} should be at least 5%`);
  assert.ok(lossFraction <= 0.1, `loss ${lossFraction} should be at most 10%`);
  assertClose(assert, player.mass + sim.stats.ejectedMass, 20, 1e-9, 'mass ledger');

  const ejectedBeforeRelease = sim.stats.ejections;
  for (let i = 0; i < 90; i += 1) {
    sim.update(1 / 60, { engaged: false, aimX, aimY, invertAim: false });
  }
  assert.equal(sim.stats.ejections, ejectedBeforeRelease, 'release stops repeated ejection');
  assert.equal(sim.ejectionCooldown, 0, 'cooldown continues while released');
});

test('time scaling advances ejection cooldown with the simulation clock', () => {
  for (const timeScale of [0.5, 1, 2]) {
    const sim = makeSim();
    sim.setTimeScaleImmediate(timeScale);
    sim.ejectionCooldown = 1;
    sim.update(0.04, null);
    assertClose(
      assert,
      sim.ejectionCooldown,
      1 - 0.04 * timeScale,
      1e-9,
      `cooldown at ${timeScale}x`,
    );
  }
});

test('ejection mass rises with growth while the speed ceiling stays physical', () => {
  const ejection = GAME_CONFIG.ejection;
  const physics = GAME_CONFIG.physics;
  const M0 = 20;
  let previousMass = 0;
  let previousImpulse = 0;

  for (const ratio of [1, 4, 16, 100, 200]) {
    const mass = M0 * ratio;
    const desired = M0 * ejection.baseFraction * Math.pow(ratio, ejection.massExponent);
    const expected = Math.min(
      ejection.maxFraction * mass,
      Math.max(ejection.minMass, desired),
    );
    const q = ejectionMassFor(mass, M0, ejection);
    assertClose(assert, q, expected, 1e-12, `ejected mass at ${ratio}x`);
    assert.ok(q > previousMass, 'absolute ejected mass rises with growth');
    previousMass = q;

    const impulse = (q / mass) * ejection.relativeSpeed;
    assert.ok(impulse > previousImpulse, 'recoil per pulse rises gently with growth');
    previousImpulse = impulse;
    const fraction = q / mass;
    assert.ok(fraction >= ejection.baseFraction - 1e-12);
    assert.ok(fraction <= ejection.maxFraction + 1e-12, 'ejection percentage cap');

    const limit = playerSpeedLimitFor({ kind: 'player', mass }, M0, physics);
    assert.equal(limit, physics.speedLimits.player, `speed limit at ${ratio}x is constant`);
  }

  // Growth changes the mass reserve; it never injects velocity or raises
  // the physical ceiling.
  const sim = makeSim({ config: structuredClone(GAME_CONFIG) });
  const player = sim.addBody({
    kind: 'player',
    x: 5000,
    y: 5000,
    vx: 40,
    vy: 0,
    mass: M0,
  });
  player.setMass(M0 * 4);
  assert.equal(player.vx, 40, 'mass gain alone leaves velocity untouched');
  sim.step(1 / 120);
  assert.ok(player.vx < 40 && player.vx > 39.9, 'the only change is mild drag');

  player.vx = 1000;
  sim.step(1 / 120);
  const physicalLimit = playerSpeedLimitFor(player, M0, physics);
  assert.ok(player.vx <= physicalLimit + 1e-9, 'the forces enforce the physical ceiling');
  assert.equal(physicalLimit, physics.speedLimits.player, 'large organisms keep the same ceiling');
  assert.ok(Math.log(2) / physics.drag.player > 60, 'player inertia half-life exceeds one minute');
  assert.ok(Math.log(2) / physics.drag.ordinary > 60, 'ordinary inertia half-life exceeds one minute');
});

test('ejection never fires below the configured minimum player mass', () => {
  const sim = makeSim();
  const player = sim.addBody({ kind: 'player', x: 4000, y: 4000, mass: 4.4 });
  assert.equal(sim.ejectToward(player.x + 100, player.y), null);
  assertClose(assert, player.mass, 4.4, 1e-12, 'mass unchanged');

  player.setMass(4.55);
  assert.equal(sim.ejectToward(player.x + 100, player.y), null, 'ejection that would cross the floor is refused');
  player.setMass(5.0);
  assert.ok(sim.ejectToward(player.x + 100, player.y), 'usable mass above the floor');
});

test('absorption is gradual, exact and preserves momentum until the merge', () => {
  const sim = makeSim();
  const predator = sim.addBody({
    kind: 'ordinary',
    x: 5000,
    y: 5000,
    vx: 1,
    vy: 0.25,
    mass: 40,
  });
  const victim = sim.addBody({
    kind: 'ordinary',
    x: 5000 + predator.radius + victimRadius(4) - 3,
    y: 5000,
    vx: -2.5,
    vy: 0.8,
    mass: 4,
  });
  const initialMomentum = totalMomentum([predator, victim]);
  const originalVictimMass = victim.mass;

  sim.step(1 / 120);
  assert.equal(victim.absorbedById, predator.id, 'overlap starts an absorption bond');
  assertClose(assert, victim.mass, originalVictimMass, 1e-12, 'bond does not steal mass instantly');

  let steps = 0;
  let sawShrinkingVictim = false;
  let sawGrowingPredator = false;
  while (victim.active && steps < 600) {
    const beforePredator = predator.mass;
    sim.step(1 / 120);
    steps += 1;
    if (victim.active && victim.mass < originalVictimMass) sawShrinkingVictim = true;
    if (victim.active && predator.mass > beforePredator) sawGrowingPredator = true;
    const momentum = totalMomentum([predator, victim]);
    assertClose(assert, momentum.x, initialMomentum.x, 1e-8, 'px during transfer');
    assertClose(assert, momentum.y, initialMomentum.y, 1e-8, 'py during transfer');
    assertClose(assert, totalMass([predator, victim]), 44, 1e-8, 'mass ledger during transfer');
    if (victim.active) {
      assert.equal(victim.absorbedById, predator.id, 'victim cannot detach while shrinking');
    }
  }

  assert.ok(sawShrinkingVictim && sawGrowingPredator, 'transfer is visible over multiple steps');
  assert.equal(victim.active, false, 'victim disappears when depleted');
  assertClose(assert, predator.mass, 44, 1e-8, 'predator receives every unit of mass');
  assertClose(assert, predator.vx, initialMomentum.x / 44, 1e-8, 'merged vx from momentum');
  assertClose(assert, predator.vy, initialMomentum.y / 44, 1e-8, 'merged vy from momentum');
  assert.equal(sim.stats.absorbed, 0, 'non-player predator does not count for HUD stats');
});

test('a feeding predator can drain several directly overlapping victims at once', () => {
  const sim = makeSim();
  const predator = sim.addBody({
    kind: 'player',
    x: 5000,
    y: 5000,
    vx: 0.8,
    vy: -0.3,
    mass: 40,
  });
  const victims = [
    sim.addBody({
      kind: 'ordinary',
      x: 5000 + predator.radius + victimRadius(4) - 3,
      y: 5000,
      vx: -1.2,
      vy: 0.4,
      mass: 4,
    }),
    sim.addBody({
      kind: 'ordinary',
      x: 5000,
      y: 5000 + predator.radius + victimRadius(3) - 3,
      vx: 0.5,
      vy: -0.9,
      mass: 3,
    }),
  ];
  const bodies = [predator, ...victims];
  const initialMomentum = totalMomentum(bodies);

  sim.step(1 / 120);
  for (const victim of victims) {
    assert.equal(victim.absorbedById, predator.id, 'each overlapping smaller body bonds');
  }
  assert.deepEqual(
    [...predator.absorbingVictimIds].sort((a, b) => a - b),
    victims.map((victim) => victim.id).sort((a, b) => a - b),
    'the predator owns both bonds',
  );
  assert.equal(predator.isFeeding, true);

  const massBefore = victims.map((victim) => victim.mass);
  sim.step(1 / 120);
  victims.forEach((victim, index) => {
    assert.ok(victim.mass < massBefore[index], 'both victims are drained together');
  });

  let steps = 0;
  while ((victims[0].active || victims[1].active) && steps < 1200) {
    sim.step(1 / 120);
    steps += 1;
    const momentum = totalMomentum(bodies);
    assertClose(assert, momentum.x, initialMomentum.x, 1e-7, 'multi-bond px');
    assertClose(assert, momentum.y, initialMomentum.y, 1e-7, 'multi-bond py');
    assertClose(assert, totalMass(bodies), 47, 1e-8, 'multi-bond mass ledger');
  }

  assert.equal(victims[0].active, false, 'first victim is consumed');
  assert.equal(victims[1].active, false, 'second victim is consumed');
  assertClose(assert, predator.mass, 47, 1e-8, 'the predator receives both meals');
  assert.equal(predator.absorbingVictimIds.length, 0);
  assert.equal(predator.isLinked, false);
  assert.equal(sim.stats.absorbed, 2, 'both meals count for the player');
});

test('player absorption feedback is limited to prey at least 20% of the player radius', () => {
  const sim = makeSim();
  const predator = sim.addBody({
    kind: 'player',
    x: 5000,
    y: 5000,
    mass: 100,
  });
  const tiny = sim.addBody({ kind: 'ordinary', x: 5200, y: 5000, mass: 1 });
  const substantial = sim.addBody({ kind: 'ordinary', x: 5400, y: 5000, mass: 5 });

  assert.equal(sim.beginAbsorption(predator, tiny), true);
  assert.equal(sim.beginAbsorption(predator, substantial), true);
  const starts = sim.takeEvents().filter((event) => event.type === 'absorbStart');
  const tinyStart = starts.find((event) => event.victimId === tiny.id);
  const substantialStart = starts.find((event) => event.victimId === substantial.id);

  assert.equal(tinyStart.feedbackEligible, false, 'invisible specks stay silent');
  assert.ok(tinyStart.sizeRatio < 0.2);
  assert.equal(substantialStart.feedbackEligible, true, 'a visible meal gets feedback');
  assert.ok(substantialStart.sizeRatio >= 0.2);
});

test('touching an already bonded victim captures a second body into the same meal', () => {
  const sim = makeSim();
  const contract = GAME_CONFIG.physics.absorption.contactFactor;
  const predator = sim.addBody({
    kind: 'player',
    x: 5000,
    y: 5000,
    vx: 0.4,
    mass: 40,
  });
  const firstRadius = victimRadius(4);
  const victimA = sim.addBody({
    kind: 'ordinary',
    x: 5000 + (predator.radius + firstRadius) * contract,
    y: 5000,
    vx: -0.7,
    mass: 4,
  });
  const secondRadius = victimRadius(3);
  const victimB = sim.addBody({
    kind: 'ordinary',
    x: victimA.x + firstRadius + secondRadius - 2,
    y: 5000,
    vx: 0.9,
    mass: 3,
  });
  assert.ok(
    Math.hypot(victimB.x - predator.x, victimB.y - predator.y) >
      predator.radius + secondRadius,
    'the newcomer touches the bonded prey, not the predator directly',
  );
  assert.equal(sim.beginAbsorption(predator, victimA), true);
  const bodies = [predator, victimA, victimB];
  const initialMomentum = totalMomentum(bodies);

  // Before this change the linked victim simply bounced the newcomer away.
  sim.step(1 / 120);
  assert.equal(victimB.absorbedById, predator.id, 'contact with the prey starts a second bond');
  assert.equal(predator.absorbingVictimIds.length, 2);
  assert.equal(victimA.absorbedById, predator.id, 'the original meal keeps draining');

  let steps = 0;
  while ((victimA.active || victimB.active) && steps < 1200) {
    sim.step(1 / 120);
    steps += 1;
    const momentum = totalMomentum(bodies);
    assertClose(assert, momentum.x, initialMomentum.x, 1e-7, 'feeding-front px');
    assertClose(assert, momentum.y, initialMomentum.y, 1e-7, 'feeding-front py');
    assertClose(assert, totalMass(bodies), 47, 1e-8, 'feeding-front mass ledger');
  }
  assert.equal(victimA.active, false);
  assert.equal(victimB.active, false);
  assertClose(assert, predator.mass, 47, 1e-8, 'both bodies end up inside the predator');
  assert.equal(sim.stats.absorbed, 2);
});

function victimRadius(mass) {
  return radiusForMass(mass, GAME_CONFIG.physics.density);
}

test('an active bond cannot be broken by a victim moving away quickly', () => {
  const sim = makeSim();
  const predator = sim.addBody({ kind: 'ordinary', x: 5000, y: 5000, mass: 40 });
  const victim = sim.addBody({
    kind: 'ordinary',
    x: 5000 + predator.radius + victimRadius(4) - 5,
    y: 5000,
    vx: 0,
    vy: 0,
    mass: 4,
  });
  sim.beginAbsorption(predator, victim);
  victim.vx = 900;
  for (let i = 0; i < 30; i += 1) sim.step(1 / 120);
  assert.equal(victim.absorbedById, predator.id, 'bond remains active');
  assert.equal(victim.active, true);
  assert.ok(
    Math.hypot(victim.x - predator.x, victim.y - predator.y) <
      (predator.radius + victim.radius) * 1.05,
    'bonded bodies stay in contact',
  );
});

test('smaller player can reabsorb ejected mass', () => {
  const sim = makeSim();
  const player = sim.addBody({ kind: 'player', x: 5000, y: 5000, mass: 20 });
  const particle = sim.ejectToward(player.x + 300, player.y);
  assert.ok(particle);
  // Bring the droplet back across the player; this is ordinary physics, not a special case.
  particle.x = player.x + player.radius + particle.radius - 2;
  particle.y = player.y;
  particle.vx = -2;
  particle.vy = 0;
  const massBefore = player.mass + particle.mass;
  for (let i = 0; i < 500 && particle.active; i += 1) sim.step(1 / 120);
  assert.equal(particle.active, false, 'ejected droplet is absorbed');
  assertClose(assert, player.mass, massBefore, 1e-8, 'all ejected mass returns');
});

test('ejected droplets can feed ordinary organisms', () => {
  const sim = makeSim();
  const player = sim.addBody({ kind: 'player', x: 4000, y: 4000, mass: 20 });
  const feeder = sim.addBody({
    kind: 'ordinary',
    x: 4600,
    y: 4000,
    vx: 0,
    vy: 0,
    mass: 5,
  });
  const particle = sim.ejectToward(feeder.x, feeder.y);
  assert.ok(particle);
  assert.ok(particle.mass > 0 && particle.radius > 0, 'the droplet is a physical body');
  const feederMassBefore = feeder.mass;
  const dropletMass = particle.mass;
  for (let i = 0; i < 3000 && particle.active; i += 1) sim.step(1 / 120);
  assert.equal(particle.active, false, 'the ordinary organism absorbs the droplet');
  assertClose(
    assert,
    feeder.mass,
    feederMassBefore + dropletMass,
    1e-6,
    'absorbed droplet contributes to the feeder growth',
  );
});

test('soft collision between equal bodies is gentle and momentum-safe', () => {
  const sim = makeSim();
  const radius = radiusForMass(8, GAME_CONFIG.physics.density);
  const a = sim.addBody({
    kind: 'ordinary',
    x: 5000,
    y: 5000,
    vx: 12,
    vy: 0,
    mass: 8,
  });
  const b = sim.addBody({
    kind: 'ordinary',
    x: 5000 + 2 * radius - 3,
    y: 5000,
    vx: -12,
    vy: 0,
    mass: 8,
  });
  const before = totalMomentum([a, b]);
  sim.step(1 / 120);
  assert.equal(a.absorbedById, null);
  assert.equal(b.absorbedById, null);
  assertClose(assert, b.vx - a.vx, 24 * 0.22, 0.4, 'relative velocity reverses softly');
  const after = totalMomentum([a, b]);
  assertClose(assert, after.x, before.x, 1e-8, 'collision px');
  assertClose(assert, after.y, before.y, 1e-8, 'collision py');
  assertClose(assert, a.mass + b.mass, 16, 1e-12, 'collision does not transfer mass');
});

test('transferMass helper returns exact mass and conserves momentum', () => {
  const sim = makeSim();
  const predator = sim.addBody({ kind: 'ordinary', x: 2000, y: 2000, vx: 3, vy: 1, mass: 10 });
  const victim = sim.addBody({ kind: 'ordinary', x: 3000, y: 3000, vx: -2, vy: 4, mass: 2 });
  const momentum = totalMomentum([predator, victim]);
  const moved = transferMass(predator, victim, 0.75);
  assertClose(assert, moved, 0.75, 1e-12, 'returned transfer');
  assertClose(assert, predator.mass, 10.75, 1e-12, 'predator mass');
  assertClose(assert, victim.mass, 1.25, 1e-12, 'victim mass');
  const after = totalMomentum([predator, victim]);
  assertClose(assert, after.x, momentum.x, 1e-10, 'px');
  assertClose(assert, after.y, momentum.y, 1e-10, 'py');
});
