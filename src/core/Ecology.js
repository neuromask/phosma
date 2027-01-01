/**
 * Lightweight local ecology for active sectors.
 *
 * There is deliberately no global "every organism chases something" loop.
 * Only a small minority are hunters, each hunter is evaluated on a staggered
 * low-frequency tick, and a pulse is a real mass ejection through the same
 * momentum-conserving path as the player's movements. Every other organism
 * simply drifts. Nearby and distant sectors are never individually simulated
 * here.
 */
export class Ecology {
  constructor(config) {
    this.config = config;
    this.ecology = config.world.ecology;
    this.clock = 0;
  }

  update(sim, dt) {
    if (!(dt > 0)) return;
    this.clock += dt;
    const interval = this.ecology.aiInterval;
    if (this.clock < interval) return;
    const elapsed = this.clock;
    this.clock = 0;

    const active = [];
    for (const body of sim.bodies.values()) {
      if (body.active && body.lod === 'active') active.push(body);
    }
    let pulses = 0;
    const dangerAdvantage = sim.config.physics.absorption.radiusAdvantage;

    for (const hunter of active) {
      if (pulses >= this.ecology.maxPulsesPerTick) break;
      if (hunter.kind !== 'ordinary' || hunter.role !== 'hunter') continue;
      if (hunter.isLinked || hunter.mass < this.ecology.minPulseMass) continue;
      hunter.aiPulseCooldown = Math.max(0, (hunter.aiPulseCooldown ?? 0) - elapsed);
      if (hunter.aiPulseCooldown > 0) continue;

      const perception = Math.min(
        this.ecology.perceptionMax,
        Math.max(
          this.ecology.perceptionMin,
          hunter.radius * this.ecology.perceptionFactor + 120,
        ),
      );
      const dangerRange = Math.max(
        this.ecology.dangerMin,
        hunter.radius * this.ecology.dangerFactor,
      );
      let threat = null;
      let threatDistance = Infinity;
      let prey = null;
      let preyDistance = Infinity;
      let preyRadius = 0;

      for (const other of active) {
        if (other === hunter || other === null) continue;
        if (!other.active) continue;
        if (other.kind === 'ejected' && other.isLinked) continue;
        const dx = other.x - hunter.x;
        const dy = other.y - hunter.y;
        const distance = Math.hypot(dx, dy);
        if (distance > Math.max(perception, dangerRange + other.radius)) continue;

        if (other.radius >= hunter.radius * (1 + dangerAdvantage)) {
          if (distance < dangerRange + other.radius && distance < threatDistance) {
            threat = other;
            threatDistance = distance;
          }
        } else if (
          hunter.radius >= other.radius * (1 + dangerAdvantage) &&
          !other.isLinked &&
          distance <= perception &&
          distance < preyDistance
        ) {
          prey = other;
          preyDistance = distance;
          preyRadius = other.radius;
        }
      }

      let directionX = 0;
      let directionY = 0;
      let threshold = 0;
      if (threat) {
        const dx = hunter.x - threat.x;
        const dy = hunter.y - threat.y;
        const distance = Math.max(1e-6, Math.hypot(dx, dy));
        directionX = dx / distance;
        directionY = dy / distance;
        threshold = Math.max(8, sim.config.physics.speedLimits.ordinary * 0.18);
      } else if (prey) {
        const dx = prey.x - hunter.x;
        const dy = prey.y - hunter.y;
        const distance = Math.max(1e-6, Math.hypot(dx, dy));
        if (distance < hunter.radius + preyRadius + 4) continue;
        directionX = dx / distance;
        directionY = dy / distance;
        threshold = Math.max(3, sim.config.physics.speedLimits.ordinary * 0.08);
      } else {
        continue;
      }

      const forward = hunter.vx * directionX + hunter.vy * directionY;
      if (forward >= threshold) continue;

      // Recoil goes opposite the ejected direction, so aim behind the hunter
      // to move it toward the desired point.
      const particle = sim.ejectFromBody(
        hunter,
        hunter.x - directionX * 100,
        hunter.y - directionY * 100,
        {
          referenceMass: hunter.mass,
          colorIndex: hunter.colorIndex,
        },
      );
      const seedFraction = ((hunter.seed ?? 0.5) % 1 + 1) % 1;
      hunter.aiPulseCooldown = this.ecology.pulseCooldownMin
        + seedFraction * (this.ecology.pulseCooldownMax - this.ecology.pulseCooldownMin);
      if (particle) pulses += 1;
    }
  }
}
