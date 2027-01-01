import { GAME_CONFIG } from '../config/gameConfig.js';
import { Body, radiusForMass } from '../physics/Body.js';
import { ejectionMassFor, playerSpeedLimitFor } from '../physics/Movement.js';
import { Physics } from '../physics/Physics.js';
import {
  mulberry32,
  pick,
  randomLogRange,
  randomRange,
} from './random.js';

const TAU = Math.PI * 2;

/**
 * The complete gameplay state of one scene. Simulation owns gameplay
 * events, objectives, Zen ecology and mass ejection; it is renderer-agnostic
 * and runs unchanged under Node for deterministic physics checks.
 */
export class Simulation {
  constructor({
    world,
    mode = 'campaign',
    seed = 1,
    config = GAME_CONFIG,
    allowAbsorption = true,
    levelIndex = -1,
    levelId = null,
    timeScale = null,
  }) {
    if (!world || !(world.width > 0) || !(world.height > 0)) {
      throw new TypeError('Simulation needs a world with positive dimensions.');
    }

    this.world = { width: world.width, height: world.height };
    this.config = config;
    this.mode = mode;
    this.seed = seed >>> 0;
    this.rng = mulberry32(this.seed);
    this.levelIndex = levelIndex;
    this.levelId = levelId;

    this.bodies = new Map();
    this._nextId = 1;
    this.time = 0;
    this.accumulator = 0;
    this.timeScale = timeScale ?? config.timeScale.default;
    this.targetTimeScale = timeScale ?? config.timeScale.default;
    this.ejectionCooldown = 0;

    this.targetMass = null;
    this.startMass = null;
    this.playerId = null;
    this.playerAlive = false;
    this.playerDefeated = false;
    this.victory = false;
    this.finished = false;
    this.allowAbsorption = allowAbsorption;
    this.transferredMass = 0;
    this.events = [];
    this._lastPlayerPosition = null;

    this.stats = {
      ejections: 0,
      ejectedMass: 0,
      absorbed: 0,
      absorbedMass: 0,
      respawns: 0,
      time: 0,
    };

    this.zen = null;
    this.zenSpawnClock = 0;
    this.zenSpawned = 0;
    this.zenCleaned = 0;

    this.physics = new Physics(config.physics, { allowAbsorption });
  }

  get player() {
    if (this.playerId === null) return null;
    return this.bodies.get(this.playerId) ?? null;
  }

  getBody(id) {
    return this.bodies.get(id) ?? null;
  }

  addBody({
    kind = 'ordinary',
    role = 'wanderer',
    x,
    y,
    vx = 0,
    vy = 0,
    mass,
    colorIndex = 0,
    seed = null,
  }) {
    const id = this._nextId;
    this._nextId += 1;

    const body = new Body({
      id,
      kind,
      role,
      x,
      y,
      vx,
      vy,
      mass,
      density: this.config.physics.density,
      colorIndex,
      seed: seed ?? this.rng(),
    });

    this.bodies.set(id, body);

    if (kind === 'player') {
      this.playerId = id;
      this.playerAlive = true;
      if (this.startMass === null) this.startMass = mass;
      this._lastPlayerPosition = { x: body.x, y: body.y };
    }

    return body;
  }

  emit(type, payload = {}) {
    this.events.push({ type, time: this.time, ...payload });
  }

  takeEvents() {
    if (this.events.length === 0) return [];
    const events = this.events;
    this.events = [];
    return events;
  }

  setTimeScaleTarget(value) {
    const { min, max } = this.config.timeScale;
    this.targetTimeScale = Math.min(max, Math.max(min, Number(value)));
    return this.targetTimeScale;
  }

  setTimeScaleImmediate(value) {
    this.setTimeScaleTarget(value);
    this.timeScale = this.targetTimeScale;
  }

  /** Step to the next configured preset in the requested direction. */
  changeTimeScale(direction) {
    const presets = this.config.timeScale.presets;
    let nearest = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < presets.length; i += 1) {
      const distance = Math.abs(presets[i] - this.targetTimeScale);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = i;
      }
    }
    const nextIndex = Math.min(
      presets.length - 1,
      Math.max(0, nearest + (direction > 0 ? 1 : -1)),
    );
    this.setTimeScaleTarget(presets[nextIndex]);
    return this.targetTimeScale;
  }

  /**
   * Advance the simulation by real time. Input is sampled on real frames and
   * the time-scale easing runs on real seconds; cooldown, physics and all
   * movement advance on eased simulation seconds through fixed 1/120 s steps.
   */
  update(realDelta, input = null) {
    if (this.finished || this.playerDefeated) return;
    if (!Number.isFinite(realDelta) || realDelta <= 0) return;

    const physics = this.config.physics;
    const delta = Math.min(realDelta, physics.maxFrameDelta);
    const smoothing = 1 - Math.exp(-delta * this.config.timeScale.smoothingRate);
    this.timeScale += (this.targetTimeScale - this.timeScale) * smoothing;
    if (Math.abs(this.targetTimeScale - this.timeScale) < 0.0004) {
      this.timeScale = this.targetTimeScale;
    }

    this.ejectionCooldown = Math.max(0, this.ejectionCooldown - delta * this.timeScale);

    if (input?.engaged && this.ejectionCooldown <= 0) {
      const player = this.player;
      if (player) {
        const particle = this.ejectToward(input.aimX, input.aimY, Boolean(input.invertAim));
        if (particle) {
          this.ejectionCooldown = this.config.ejection.cooldown;
        } else if (player.mass <= this.config.ejection.minPlayerMass) {
          this.ejectionCooldown = 0.18;
        }
      }
    }

    this.accumulator += delta * this.timeScale;
    const fixedStep = physics.fixedStep;
    let steps = 0;
    while (
      this.accumulator >= fixedStep &&
      steps < physics.maxSubStepsPerFrame &&
      !this.finished &&
      !this.playerDefeated
    ) {
      this.step(fixedStep);
      this.accumulator -= fixedStep;
      steps += 1;
    }

    // Drop a backlog instead of trying to catch up after a long stall.
    if (steps >= physics.maxSubStepsPerFrame) {
      this.accumulator = Math.min(this.accumulator, fixedStep * 2);
    }
  }

  /** One fixed physics step. Public for deterministic tests and replays. */
  step(dt) {
    if (this.finished || this.playerDefeated) return;

    this.time += dt;
    this.physics.step(this, dt);
    this.stats.time = this.time;

    if (this.mode === 'zen' && this.allowAbsorption && !this.playerDefeated) {
      this._updateZen(dt);
    }

    this._checkObjective();
  }

  _checkObjective() {
    if (
      this.mode === 'campaign' &&
      this.targetMass !== null &&
      !this.victory &&
      this.player &&
      this.player.mass + 1e-9 >= this.targetMass
    ) {
      this.victory = true;
      this.finished = true;
      this.emit('victory', {
        mass: this.player.mass,
        targetMass: this.targetMass,
      });
    }
  }

  /**
   * Eject a portion of the player's mass toward a world-space aim point.
   *
   * M = player mass before ejection, q = ejected mass, v = old velocity,
   * u = relative ejection speed, d = ejection direction:
   *
   *   v_player'   = v - (q / M) * u * d
   *   v_particle' = v + ((M - q) / M) * u * d
   *
   * Total momentum is therefore exactly M * v at the instant of ejection.
   */
  playerSpeedLimit(body = this.player) {
    if (!body) return this.config.physics.speedLimits.player;
    return playerSpeedLimitFor(body, this.startMass ?? body.mass, this.config.physics);
  }

  ejectToward(aimX, aimY, invertAim = false) {
    if (this.finished || this.playerDefeated) return null;
    const player = this.player;
    if (!player || !player.active) return null;

    const cfg = this.config.ejection;
    const massBefore = player.mass;
    if (massBefore <= cfg.minPlayerMass) return null;

    let dx = aimX - player.x;
    let dy = aimY - player.y;
    const length = Math.hypot(dx, dy);
    if (!Number.isFinite(length) || length < 1e-4) return null;

    dx /= length;
    dy /= length;
    if (invertAim) {
      dx = -dx;
      dy = -dy;
    }

    const referenceMass = this.startMass ?? massBefore;
    let ejectedMass = ejectionMassFor(massBefore, referenceMass, cfg);
    if (massBefore - ejectedMass < cfg.minPlayerMass) {
      ejectedMass = massBefore - cfg.minPlayerMass;
    }
    if (ejectedMass < cfg.minMass || ejectedMass >= massBefore) return null;

    const oldRadius = player.radius;
    const vxBefore = player.vx;
    const vyBefore = player.vy;
    const relativeSpeed = cfg.relativeSpeed;

    player.vx = vxBefore - (ejectedMass / massBefore) * relativeSpeed * dx;
    player.vy = vyBefore - (ejectedMass / massBefore) * relativeSpeed * dy;
    player.setMass(massBefore - ejectedMass);
    this._lastPlayerPosition = { x: player.x, y: player.y };

    const particle = this.addBody({
      kind: 'ejected',
      role: 'droplet',
      x: player.x + dx * (oldRadius + player.radius + 2.5),
      y: player.y + dy * (oldRadius + player.radius + 2.5),
      vx: vxBefore + ((massBefore - ejectedMass) / massBefore) * relativeSpeed * dx,
      vy: vyBefore + ((massBefore - ejectedMass) / massBefore) * relativeSpeed * dy,
      mass: ejectedMass,
      colorIndex: -1,
      seed: this.rng(),
    });
    particle.ejectedAt = this.time;

    this.stats.ejections += 1;
    this.stats.ejectedMass += ejectedMass;

    this.emit('ejected', {
      id: particle.id,
      x: particle.x,
      y: particle.y,
      mass: ejectedMass,
      vx: particle.vx,
      vy: particle.vy,
      directionX: dx,
      directionY: dy,
    });

    this._enforceEjectedBudget();
    return particle;
  }

  _enforceEjectedBudget() {
    let ejectedCount = 0;
    for (const body of this.bodies.values()) {
      if (body.kind === 'ejected') ejectedCount += 1;
    }

    const limit = this.config.ejection.maxEjectedParticles;
    if (ejectedCount <= limit) return;

    for (const body of this.bodies.values()) {
      if (ejectedCount <= limit) break;
      if (body.kind === 'ejected' && !body.isLinked) {
        const id = body.id;
        this.removeBody(body);
        ejectedCount -= 1;
        this.emit('evaporated', { id });
      }
    }
  }

  beginAbsorption(predator, victim) {
    if (
      !predator?.active ||
      !victim?.active ||
      predator === victim ||
      predator.absorbedById !== null ||
      (!predator.isPlayer && predator.absorbingVictimIds.length > 0) ||
      victim.isLinked
    ) {
      return false;
    }

    // The player may already be feeding on other prey; ordinary organisms
    // keep the original single-bond feeding rhythm. A predator's own status
    // as a victim and each victim's single bond are checked above.
    predator.absorbingVictimIds.push(victim.id);
    victim.absorbedById = predator.id;
    victim.absorbOriginalMass = victim.mass;
    victim.absorptionStartedAt = this.time;

    this.emit('absorbStart', {
      predatorId: predator.id,
      victimId: victim.id,
      predatorIsPlayer: predator.isPlayer,
      victimIsPlayer: victim.isPlayer,
      mass: victim.mass,
      x: victim.x,
      y: victim.y,
    });
    return true;
  }

  completeAbsorption(predator, victim) {
    if (!predator || !victim) return;

    const absorbedMass = victim.absorbOriginalMass || victim.mass;
    const victimX = victim.x;
    const victimY = victim.y;
    const victimWasPlayer = victim.isPlayer;

    const bondIndex = predator.absorbingVictimIds.indexOf(victim.id);
    if (bondIndex >= 0) predator.absorbingVictimIds.splice(bondIndex, 1);
    victim.absorbedById = null;

    if (predator.isPlayer) {
      this.stats.absorbed += 1;
      this.stats.absorbedMass += absorbedMass;
    }

    this.emit('absorbComplete', {
      predatorId: predator.id,
      victimId: victim.id,
      predatorIsPlayer: predator.isPlayer,
      victimWasPlayer,
      absorbedMass,
      x: victimX,
      y: victimY,
    });

    this.removeBody(victim);

    if (victimWasPlayer) {
      this.playerAlive = false;
      this.playerDefeated = true;
      this._lastPlayerPosition = { x: victimX, y: victimY };
      this.emit('playerDefeated', {
        byId: predator.id,
        lastX: victimX,
        lastY: victimY,
      });
      if (this.mode !== 'zen') this.finished = true;
    }
  }

  /**
   * Remove a body and release any absorption bond that referenced it.
   * Absorption completion and Zen cleaning call this; rendering simply
   * notices that the body is no longer in the active Map.
   */
  removeBody(body) {
    if (!body || !body.active) return;

    if (body.absorbingVictimIds.length > 0) {
      for (const victimId of body.absorbingVictimIds) {
        const victim = this.bodies.get(victimId);
        if (victim && victim.absorbedById === body.id) {
          victim.absorbedById = null;
          victim.absorbOriginalMass = 0;
        }
      }
      body.absorbingVictimIds.length = 0;
    }

    if (body.absorbedById !== null) {
      const predator = this.bodies.get(body.absorbedById);
      if (predator) {
        const bondIndex = predator.absorbingVictimIds.indexOf(body.id);
        if (bondIndex >= 0) predator.absorbingVictimIds.splice(bondIndex, 1);
      }
      body.absorbedById = null;
      body.absorbOriginalMass = 0;
    }

    if (body.isPlayer) {
      this.playerAlive = false;
      this._lastPlayerPosition = { x: body.x, y: body.y };
    }

    body.active = false;
    this.bodies.delete(body.id);
  }

  // -------------------------------------------------------------------------
  // Zen ecology
  // -------------------------------------------------------------------------

  /**
   * Populate the opening field around the player. All positions are chosen
   * with rejection sampling so a newly created field has no accidental
   * overlaps.
   */
  populateZenInitial(count) {
    if (this.mode !== 'zen' || !this.zen || !this.player) return 0;
    let added = 0;
    let attempts = 0;
    const maxAttempts = count * 12;

    while (added < count && attempts < maxAttempts) {
      attempts += 1;
      const body = this._spawnZenBody(this.player, {
        minRadius: this.zen.initialRadiusMin,
        maxRadius: this.zen.initialRadiusMax,
        initial: true,
      });
      if (body) added += 1;
    }

    return added;
  }

  _countOrdinary() {
    let count = 0;
    for (const body of this.bodies.values()) {
      if (body.active && body.kind === 'ordinary') count += 1;
    }
    return count;
  }

  _updateZen(dt) {
    const zen = this.zen;
    const player = this.player;
    if (!zen || !player) return;

    const cleanupSq = zen.cleanupDistance * zen.cleanupDistance;
    let ordinaryCount = 0;

    // Remove far-away free organisms so the active population stays bounded.
    // Linked bodies are kept so an absorption in progress cannot be broken.
    // Deleting the current entry while iterating a Map is well-defined and
    // avoids allocating a 100-element snapshot on every fixed step.
    for (const body of this.bodies.values()) {
      if (body.kind !== 'ordinary' || !body.active) continue;
      const dx = body.x - player.x;
      const dy = body.y - player.y;
      const far = dx * dx + dy * dy > cleanupSq;
      if (far && !body.isLinked) {
        this.removeBody(body);
        this.zenCleaned += 1;
        continue;
      }
      ordinaryCount += 1;
    }

    const cap = Math.min(zen.hardCap, this.config.zen.hardCap);
    if (ordinaryCount >= cap) return;

    if (ordinaryCount < zen.targetPopulation) {
      this.zenSpawnClock -= dt;
      if (this.zenSpawnClock <= 0) {
        const interval =
          ordinaryCount < zen.lowPopulationThreshold
            ? zen.spawnInterval * zen.lowPopulationMultiplier
            : zen.spawnInterval;
        this.zenSpawnClock = interval;
        const body = this._spawnZenBody(player, {
          minRadius: zen.spawnRadiusMin,
          maxRadius: zen.spawnRadiusMax,
          initial: false,
        });
        if (body) this.zenSpawned += 1;
      }
    } else {
      // Do not bank time while the population is full.
      this.zenSpawnClock = Math.max(0, Math.min(this.zenSpawnClock, zen.spawnInterval));
    }

  }

  _spawnZenBody(player, { minRadius, maxRadius, initial }) {
    const zen = this.zen;
    const margin = 90;
    const world = this.world;

    for (let attempt = 0; attempt < 34; attempt += 1) {
      const roll = this.rng();
      const dangerous = roll >= 0.9;
      const medium = roll >= 0.7 && roll < 0.9;
      const allowedMin = dangerous
        ? Math.max(minRadius, zen.dangerousSpawnRadiusMin)
        : minRadius;
      if (allowedMin > maxRadius) continue;

      // A gentle outward bias keeps the opening view rich without crowding it.
      const u = this.rng();
      const distance =
        allowedMin + (maxRadius - allowedMin) * (0.58 * Math.sqrt(u) + 0.42 * u);
      const theta = this.rng() * TAU;
      const x = player.x + Math.cos(theta) * distance;
      const y = player.y + Math.sin(theta) * distance;
      if (x < margin || y < margin || x > world.width - margin || y > world.height - margin) {
        continue;
      }

      let mass;
      let speeds;
      let colors;
      let role;

      if (dangerous) {
        mass = Math.min(
          260,
          Math.max(34, player.mass * randomRange(this.rng, 2.25, 4.0)),
        );
        speeds = [22, 34];
        colors = [2, 3];
        role = 'hunter';
      } else if (medium) {
        mass = randomLogRange(this.rng, 4.5, 13);
        speeds = [25, 40];
        colors = [1, 4, 0];
        role = 'wanderer';
      } else {
        mass = randomLogRange(this.rng, 0.45, 4.5);
        speeds = [28, 48];
        colors = [0, 1, 4];
        role = 'drift';
      }

      const radius = radiusForMass(mass, this.config.physics.density);
      const minCenterDistance = radius + player.radius + 90;
      if (distance < minCenterDistance) continue;

      let overlaps = false;
      for (const other of this.bodies.values()) {
        const dx = other.x - x;
        const dy = other.y - y;
        const gap = radius + other.radius + (initial ? zen.separation : 12);
        if (dx * dx + dy * dy < gap * gap) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      const direction = this.rng() * TAU;
      const driftScale = this.config.physics.initialDriftScale ?? 1;
      const speed = randomRange(this.rng, speeds[0], speeds[1]) * driftScale;
      const body = this.addBody({
        kind: 'ordinary',
        role,
        x,
        y,
        vx: Math.cos(direction) * speed,
        vy: Math.sin(direction) * speed,
        mass,
        colorIndex: pick(this.rng, colors),
        seed: this.rng(),
      });
      body.spawnedInZen = true;
      return body;
    }

    return null;
  }

  _findSafeRespawn(radius, origin) {
    const world = this.world;
    const margin = radius + 90;
    let best = {
      x: Math.min(world.width - margin, Math.max(margin, origin.x)),
      y: Math.min(world.height - margin, Math.max(margin, origin.y)),
      score: -Infinity,
    };

    const samples = [];
    for (let ring = 0; ring < 10; ring += 1) {
      const distance = ring === 0 ? 0 : 140 + ring * 155;
      const count = ring === 0 ? 1 : 12 + ring * 2;
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * TAU + ring * 0.37;
        samples.push([
          origin.x + Math.cos(angle) * distance,
          origin.y + Math.sin(angle) * distance,
        ]);
      }
    }

    for (const [x, y] of samples) {
      if (x < margin || y < margin || x > world.width - margin || y > world.height - margin) {
        continue;
      }

      let minimumSafety = Infinity;
      for (const other of this.bodies.values()) {
        if (!other.active) continue;
        const dx = other.x - x;
        const dy = other.y - y;
        const clearance = Math.hypot(dx, dy) - other.radius - radius;
        const threatens = other.radius >= radius * 1.08;
        const safety = threatens ? clearance - 170 : clearance + 55;
        if (safety < minimumSafety) minimumSafety = safety;
      }
      if (!Number.isFinite(minimumSafety)) minimumSafety = 10000;

      // Prefer roomy positions that are not unreasonably far from the fall.
      const distanceFromOrigin = Math.hypot(x - origin.x, y - origin.y);
      const score = minimumSafety - distanceFromOrigin * 0.035;
      if (score > best.score) best = { x, y, score };
    }

    return best;
  }

  /**
   * Zen never ends. The absorbed player is gathered again in a quiet pocket
   * of the existing field, with a workable starting mass; the ecosystem is
   * not reset.
   */
  respawnPlayer() {
    if (this.mode !== 'zen' || !this.zen) return null;
    const startMass = this.startMass ?? this.config.zen.startMass;
    const radius = radiusForMass(startMass, this.config.physics.density);
    const origin = this._lastPlayerPosition ?? {
      x: this.world.width * 0.5,
      y: this.world.height * 0.5,
    };
    const spot = this._findSafeRespawn(radius, origin);

    this.playerDefeated = false;
    this.finished = false;
    this.victory = false;
    this.accumulator = 0;
    this.ejectionCooldown = 0;

    const player = this.addBody({
      kind: 'player',
      role: 'phosma',
      x: spot.x,
      y: spot.y,
      vx: 0,
      vy: 0,
      mass: startMass,
      colorIndex: -1,
      seed: this.rng(),
    });

    this.startMass = startMass;
    this.stats.respawns += 1;
    this.emit('respawn', {
      id: player.id,
      x: player.x,
      y: player.y,
      oldX: origin.x,
      oldY: origin.y,
    });
    return player;
  }
}
