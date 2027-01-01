import { GAME_CONFIG } from '../config/gameConfig.js';
import { Forces } from './Forces.js';
import { SpatialHash } from './SpatialHash.js';

/**
 * Move mass from victim to predator while conserving momentum.
 *
 * The incoming mass carries the victim's velocity. The predator's new velocity
 * is therefore the mass-weighted average of the two old velocities, which is
 * exactly the perfectly inelastic merge velocity once the victim is depleted.
 */
export function transferMass(predator, victim, amount) {
  const transfer = Math.min(Math.max(0, amount), victim.mass);
  if (transfer <= 0) return 0;

  const predatorMass = predator.mass;
  const victimMass = victim.mass;
  const nextPredatorMass = predatorMass + transfer;

  predator.vx = (predatorMass * predator.vx + transfer * victim.vx) / nextPredatorMass;
  predator.vy = (predatorMass * predator.vy + transfer * victim.vy) / nextPredatorMass;
  predator.setMass(nextPredatorMass);
  victim.setMass(victimMass - transfer);
  return transfer;
}

/**
 * Fixed-step, strictly two-dimensional simulation.
 * This module never imports PixiJS or touches the DOM.
 */
export class Physics {
  constructor(config = GAME_CONFIG.physics, { allowAbsorption = true } = {}) {
    this.config = config;
    this.allowAbsorption = allowAbsorption;
    this.forces = new Forces(config);
    this.hash = new SpatialHash(config.spatialHash.cellSize, {
      largeFactor: config.spatialHash.largeFactor ?? 4,
    });
    this._bodyScratch = [];
  }

  step(sim, dt) {
    for (const body of sim.bodies.values()) {
      if (!body.active || body.lod !== 'active') continue;
      body.age += dt;
      this.forces.applyAmbient(body, sim, dt);
      body.x += body.vx * dt;
      body.y += body.vy * dt;
    }

    this._containBodies(sim);
    this._updateAbsorption(sim, dt);
    if (sim.playerDefeated) return;
    this._solveCollisions(sim);
  }

  _containBodies(sim) {
    if (sim.world.infinite) {
      // Infinite mode has no walls. The only containment is numerical: a
      // corrupted body is re-seeded beside the player with zero velocity
      // instead of propagating NaN/Infinity into the spatial index.
      const anchor = sim.player;
      for (const body of sim.bodies.values()) {
        if (!body.active || body.lod !== 'active') continue;
        if (
          Number.isFinite(body.x) &&
          Number.isFinite(body.y) &&
          Number.isFinite(body.vx) &&
          Number.isFinite(body.vy) &&
          Number.isFinite(body.mass) &&
          Number.isFinite(body.radius)
        ) {
          continue;
        }
        body.x = (anchor?.x ?? 0) + ((body.seed ?? 0.5) - 0.5) * 16;
        body.y = (anchor?.y ?? 0) + (((body.seed ?? 0.5) * 1.618) % 1 - 0.5) * 16;
        body.vx = 0;
        body.vy = 0;
        if (!Number.isFinite(body.mass) || body.mass <= 0) body.setMass(0.1);
      }
      return;
    }
    const padding = this.config.worldPadding;
    const width = sim.world.width;
    const height = sim.world.height;
    const min = -padding;

    for (const body of sim.bodies.values()) {
      if (!body.active || body.lod !== 'active') continue;

      if (
        !Number.isFinite(body.x) ||
        !Number.isFinite(body.y) ||
        !Number.isFinite(body.vx) ||
        !Number.isFinite(body.vy)
      ) {
        body.x = Number.isFinite(body.x) ? body.x : width * 0.5;
        body.y = Number.isFinite(body.y) ? body.y : height * 0.5;
        body.vx = 0;
        body.vy = 0;
      }

      if (body.x < min) {
        body.x = min;
        if (body.vx < 0) body.vx *= -0.25;
      } else if (body.x > width + padding) {
        body.x = width + padding;
        if (body.vx > 0) body.vx *= -0.25;
      }

      if (body.y < min) {
        body.y = min;
        if (body.vy < 0) body.vy *= -0.25;
      } else if (body.y > height + padding) {
        body.y = height + padding;
        if (body.vy > 0) body.vy *= -0.25;
      }
    }
  }

  _updateAbsorption(sim, dt) {
    const absorption = this.config.absorption;

    for (const predator of sim.bodies.values()) {
      if (!predator.active || predator.lod !== 'active') continue;
      if (predator.absorbingVictimIds.length === 0) continue;
      // A predator can drain several victims in the same fixed step. Snapshot
      // the ids because completion mutates the live bond list.
      for (const victimId of [...predator.absorbingVictimIds]) {
        if (!predator.active) break;
        const victim = sim.bodies.get(victimId);
        if (!victim || !victim.active || victim.lod !== 'active') {
          const staleIndex = predator.absorbingVictimIds.indexOf(victimId);
          if (staleIndex >= 0) predator.absorbingVictimIds.splice(staleIndex, 1);
          continue;
        }

        const flow = absorption.rate * victim.mass + absorption.minFlow;
        let amount = Math.min(victim.mass, flow * dt);
        if (victim.mass - amount <= absorption.completionEpsilon) {
          amount = victim.mass;
        }

        transferMass(predator, victim, amount);
        sim.transferredMass += amount;

        if (victim.mass <= 0) {
          sim.completeAbsorption(predator, victim);
          continue;
        }

        this._keepBonded(predator, victim);
      }
    }
  }

  _keepBonded(predator, victim) {
    let dx = victim.x - predator.x;
    let dy = victim.y - predator.y;
    let distance = Math.hypot(dx, dy);

    if (distance < 1e-6) {
      const angle = ((predator.id * 2.399963) + (victim.id * 1.117)) % (Math.PI * 2);
      dx = Math.cos(angle);
      dy = Math.sin(angle);
      distance = 1;
    }

    const target =
      (predator.radius + victim.radius) * this.config.absorption.contactFactor;

    if (distance > target) {
      const correction = Math.min(distance - target, 60) * 0.92;
      const nx = dx / distance;
      const ny = dy / distance;
      const total = predator.mass + victim.mass;
      const predatorShare = victim.mass / total;
      const victimShare = predator.mass / total;

      predator.x += nx * correction * predatorShare;
      predator.y += ny * correction * predatorShare;
      victim.x -= nx * correction * victimShare;
      victim.y -= ny * correction * victimShare;
    }
  }

  _solveCollisions(sim) {
    const bodies = this._bodyScratch;
    bodies.length = 0;
    for (const body of sim.bodies.values()) {
      if (body.active && body.lod === 'active') bodies.push(body);
    }

    this.hash.rebuild(bodies);
    this.hash.forEachOverlappingPair(bodies, (a, b) => {
      this._resolvePair(sim, a, b);
    });
  }

  _resolvePair(sim, a, b) {
    // An active absorption pair is held together by the bond spring instead.
    if (a.absorbedById === b.id || b.absorbedById === a.id) return;
    // Victims of the same feeding predator are both anchored to it; letting
    // them collide with each other would only push siblings out of the meal.
    if (a.absorbedById !== null && a.absorbedById === b.absorbedById) return;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const reach = a.radius + b.radius;
    let distanceSq = dx * dx + dy * dy;
    if (distanceSq > reach * reach) return;

    let distance = Math.sqrt(distanceSq);
    let nx = 1;
    let ny = 0;
    if (distance > 1e-9) {
      nx = dx / distance;
      ny = dy / distance;
    } else {
      distance = 0;
    }

    if (this.allowAbsorption) {
      const advantage = this.config.absorption.radiusAdvantage;
      const predator = a.radius >= b.radius ? a : b;
      const victim = predator === a ? b : a;
      const hasAdvantage =
        predator.radius >=
        victim.radius * (1 + advantage);

      // The player may start another bond while feeding; it only must not
      // itself be a victim. Every free, clearly smaller organism remains
      // edible whether or not another mouthful is already being drained.
      // Ordinary predators keep the original single-bond rhythm.
      if (hasAdvantage && predator.absorbedById === null && !victim.isLinked) {
        sim.beginAbsorption(predator, victim);
        return;
      }

      // Player feeding-front capture: a free organism that touches one of the
      // player's bonded victims joins the same meal. This lets the player
      // absorb a cluster from its edge instead of the second prey bouncing
      // off the first one. The player still has to be large enough to absorb
      // the newcomer on its own.
      let host = null;
      let incoming = null;
      if (a.absorbedById !== null && !b.isLinked) {
        host = sim.bodies.get(a.absorbedById);
        incoming = b;
      } else if (b.absorbedById !== null && !a.isLinked) {
        host = sim.bodies.get(b.absorbedById);
        incoming = a;
      }
      if (
        host &&
        host.isPlayer &&
        host.active &&
        incoming &&
        host.absorbedById === null &&
        host.radius >= incoming.radius * (1 + advantage)
      ) {
        sim.beginAbsorption(host, incoming);
        return;
      }
    }

    this._softCollide(a, b, nx, ny, distance, reach);
  }

  _softCollide(a, b, nx, ny, distance, reach) {
    if (!(a.mass > 0) || !(b.mass > 0)) return;
    const config = this.config.collision;
    const invA = 1 / a.mass;
    const invB = 1 / b.mass;
    const invTotal = invA + invB;
    if (!Number.isFinite(invTotal) || invTotal <= 0) return;

    const penetration = reach - distance;
    if (penetration > config.slop) {
      const correction =
        ((penetration - config.slop) * config.positionCorrection) / invTotal;
      a.x -= nx * correction * invA;
      a.y -= ny * correction * invA;
      b.x += nx * correction * invB;
      b.y += ny * correction * invB;
    }

    const relativeX = b.vx - a.vx;
    const relativeY = b.vy - a.vy;
    const normalSpeed = relativeX * nx + relativeY * ny;
    if (normalSpeed >= 0) return;

    const impulse = (-(1 + config.restitution) * normalSpeed) / invTotal;
    a.vx -= impulse * invA * nx;
    a.vy -= impulse * invA * ny;
    b.vx += impulse * invB * nx;
    b.vy += impulse * invB * ny;
  }
}
