import { GAME_CONFIG } from '../config/gameConfig.js';
import { playerSpeedLimitFor } from './Movement.js';

/**
 * Ambient forces that act on every body. They are intentionally gentle: the
 * world has no visible box, only a soft inward bias near its distant edges.
 */
export class Forces {
  constructor(physicsConfig = GAME_CONFIG.physics) {
    this.config = physicsConfig;
  }

  applyAmbient(body, sim, dt) {
    const config = this.config;
    const world = sim.world;
    const drag = config.drag[body.kind] ?? config.drag.ordinary;
    if (drag > 0) {
      const damping = Math.exp(-drag * dt);
      body.vx *= damping;
      body.vy *= damping;
    }

    const bounds = config.softBounds;
    let ax = 0;
    let ay = 0;

    if (!world.infinite) {
      if (body.x < bounds.margin) {
        ax += ((bounds.margin - body.x) / bounds.margin) * bounds.strength;
      } else if (body.x > world.width - bounds.margin) {
        ax -= ((body.x - (world.width - bounds.margin)) / bounds.margin) * bounds.strength;
      }

      if (body.y < bounds.margin) {
        ay += ((bounds.margin - body.y) / bounds.margin) * bounds.strength;
      } else if (body.y > world.height - bounds.margin) {
        ay -= ((body.y - (world.height - bounds.margin)) / bounds.margin) * bounds.strength;
      }
    }

    if (ax !== 0 || ay !== 0) {
      const magnitude = Math.hypot(ax, ay);
      const limit = bounds.maxAcceleration;
      if (magnitude > limit) {
        const scale = limit / magnitude;
        ax *= scale;
        ay *= scale;
      }
      body.vx += ax * dt;
      body.vy += ay * dt;
    }

    const limit = playerSpeedLimitFor(body, sim.startMass, config);
    const speed = Math.hypot(body.vx, body.vy);
    if (speed > limit && speed > 0) {
      const scale = limit / speed;
      body.vx *= scale;
      body.vy *= scale;
    }
  }
}
