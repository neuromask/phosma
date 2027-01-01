import { GAME_CONFIG } from '../src/config/gameConfig.js';
import { Simulation } from '../src/core/Simulation.js';

/** A quiet, unbounded-feeling physics bench with drag and walls disabled. */
export function makeTestConfig() {
  const config = structuredClone(GAME_CONFIG);
  config.physics.drag.player = 0;
  config.physics.drag.ordinary = 0;
  config.physics.drag.ejected = 0;
  config.physics.softBounds.strength = 0;
  config.physics.softBounds.maxAcceleration = 0;
  config.physics.softBounds.margin = 0;
  config.physics.speedLimits.player = 1e9;
  config.physics.speedLimits.ordinary = 1e9;
  config.physics.speedLimits.ejected = 1e9;
  return config;
}

export function makeSim(overrides = {}) {
  const config = overrides.config ?? makeTestConfig();
  return new Simulation({
    world: { width: 10000, height: 10000 },
    mode: 'test',
    seed: 7,
    config,
    ...overrides,
  });
}

export function totalMomentum(bodies) {
  let px = 0;
  let py = 0;
  for (const body of bodies) {
    if (!body.active) continue;
    px += body.mass * body.vx;
    py += body.mass * body.vy;
  }
  return { x: px, y: py };
}

export function totalMass(bodies) {
  let mass = 0;
  for (const body of bodies) {
    if (body.active) mass += body.mass;
  }
  return mass;
}

export function assertClose(assert, actual, expected, epsilon, message) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${message}: expected ${expected}, got ${actual}`,
  );
}
