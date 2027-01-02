import { GAME_CONFIG } from '../config/gameConfig.js';
import { Body, radiusForMass } from '../physics/Body.js';
import { ejectionMassFor, playerSpeedLimitFor } from '../physics/Movement.js';
import { Physics } from '../physics/Physics.js';
import { Ecology } from './Ecology.js';
import {
  mulberry32,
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
    originX = 0,
    originY = 0,
    enableAI = false,
    referenceMass = null,
  }) {
    if (!world || (!world.infinite && !(world.width > 0 && world.height > 0))) {
      throw new TypeError('Simulation needs a world with positive dimensions.');
    }

    this.infinite = Boolean(world.infinite);
    this.world = {
      ...world,
      width: this.infinite ? Number.POSITIVE_INFINITY : world.width,
      height: this.infinite ? Number.POSITIVE_INFINITY : world.height,
    };
    this.config = config;
    this.mode = mode;
    this.seed = seed >>> 0;
    this.rng = mulberry32(this.seed);
    this.levelIndex = levelIndex;
    this.levelId = levelId;
    this.originX = Number.isFinite(originX) ? originX : 0;
    this.originY = Number.isFinite(originY) ? originY : 0;
    this.referenceMass = Number.isFinite(referenceMass) ? referenceMass : null;
    this.viewport = {
      width: config.camera.baseWidth,
      height: config.camera.baseHeight,
    };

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
      npcEjections: 0,
    };

    this.zen = null;
    this.zenSpawnClock = 0;
    this.zenSpawned = 0;
    this.zenCleaned = 0;
    this.sectorManager = null;
    this.ecology = enableAI ? new Ecology(config) : null;

    this.physics = new Physics(config.physics, { allowAbsorption });
  }

  get player() {
    if (this.playerId === null) return null;
    return this.bodies.get(this.playerId) ?? null;
  }

  getBody(id) {
    return this.bodies.get(id) ?? null;
  }

  setViewport(width, height) {
    if (Number.isFinite(width) && width > 0) this.viewport.width = width;
    if (Number.isFinite(height) && height > 0) this.viewport.height = height;
  }

  localToGlobal(x, y) {
    return { x: x + this.originX, y: y + this.originY };
  }

  globalToLocal(x, y) {
    return { x: x - this.originX, y: y - this.originY };
  }

  /**
   * Floating-origin rebase. Local positions, velocities, bonds and visual
   * offsets are shifted together; the relative geometry is unchanged and the
   * global universe coordinate of the player is preserved as origin + local.
   * The origin itself is only ever advanced by finite values, so ordinary
   * pairwise physics never touches a huge coordinate.
   */
  rebaseIfNeeded() {
    if (!this.infinite) return null;
    const player = this.player;
    if (!player) return null;
    const limit = this.config.world.rebaseThreshold;
    if (Math.abs(player.x) <= limit && Math.abs(player.y) <= limit) return null;
    const shiftX = player.x;
    const shiftY = player.y;
    for (const body of this.bodies.values()) {
      if (!body.active) continue;
      body.x -= shiftX;
      body.y -= shiftY;
    }
    this.originX += shiftX;
    this.originY += shiftY;
    if (this._lastPlayerPosition) {
      this._lastPlayerPosition.x -= shiftX;
      this._lastPlayerPosition.y -= shiftY;
    }
    const event = {
      shiftX,
      shiftY,
      originX: this.originX,
      originY: this.originY,
    };
    this.emit('rebase', event);
    return event;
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
    sourceId = null,
    sectorKey = null,
    sectorX = null,
    sectorY = null,
    tier = null,
    lod = 'active',
    spawned = false,
    referenceMass = null,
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
      sourceId,
      sectorKey,
      sectorX,
      sectorY,
      tier,
      lod,
      spawned,
      referenceMass,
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

  /**
   * Debug-panel override. Normal controls remain capped at timeScale.max;
   * this entry point additionally allows the configured debug ceiling so the
   * player can inspect very fast flows and huge masses while testing.
   */
  setDebugTimeScale(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return this.targetTimeScale;
    const debugMax = this.config.timeScale.debugMax ?? this.config.timeScale.max;
    this.targetTimeScale = Math.min(debugMax, Math.max(0.01, parsed));
    this.timeScale = this.targetTimeScale;
    return this.targetTimeScale;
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

    const rebase = this.rebaseIfNeeded();
    const aimOffsetX = rebase?.shiftX ?? 0;
    const aimOffsetY = rebase?.shiftY ?? 0;

    if (this.sectorManager) {
      this.sectorManager.update({
        simDt: delta * this.timeScale,
        viewWidth: this.viewport.width,
        viewHeight: this.viewport.height,
      });
    }

    this.ejectionCooldown = Math.max(0, this.ejectionCooldown - delta * this.timeScale);

    if (input?.engaged && this.ejectionCooldown <= 0) {
      const player = this.player;
      if (player) {
        const particle = this.ejectToward(
          input.aimX - aimOffsetX,
          input.aimY - aimOffsetY,
          Boolean(input.invertAim),
        );
        if (particle) {
          this.ejectionCooldown = this.config.ejection.cooldown;
        } else if (player.mass <= this.config.ejection.minPlayerMass) {
          this.ejectionCooldown = 0.18;
        }
      }
    }

    const fixedStep = physics.fixedStep;
    const requestedSteps = Math.ceil((delta * this.timeScale) / fixedStep);
    const maxSubSteps =
      this.timeScale > this.config.timeScale.max + 1e-6
        ? Math.min(
            this.config.timeScale.debugMaxSubSteps ?? physics.maxSubStepsPerFrame,
            Math.max(physics.maxSubStepsPerFrame, requestedSteps),
          )
        : physics.maxSubStepsPerFrame;
    this.accumulator += delta * this.timeScale;
    let steps = 0;
    while (
      this.accumulator >= fixedStep &&
      steps < maxSubSteps &&
      !this.finished &&
      !this.playerDefeated
    ) {
      this.step(fixedStep);
      this.accumulator -= fixedStep;
      steps += 1;
    }

    // Drop a backlog instead of trying to catch up after a long stall.
    if (steps >= maxSubSteps) {
      this.accumulator = Math.min(this.accumulator, fixedStep * 2);
    }
  }

  /** One fixed physics step. Public for deterministic tests and replays. */
  step(dt) {
    if (this.finished || this.playerDefeated) return;

    this.time += dt;
    this.physics.step(this, dt);
    this.stats.time = this.time;

    if (this.ecology && !this.playerDefeated) {
      this.ecology.update(this, dt);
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
      this.emit('victory', {
        mass: this.player.mass,
        targetMass: this.targetMass,
      });
    }
  }

  /**
   * Campaign objectives are milestones, not the end of the universe. Continuing
   * raises the next goal and keeps the same ecosystem, origin and progression
   * alive, so there is never a final maximum player mass.
   */
  continueAfterVictory() {
    if (!this.victory) return false;
    const oldTarget = this.targetMass ?? this.player?.mass ?? 1;
    const nextTarget = Math.max(oldTarget * 4, (this.player?.mass ?? oldTarget) * 2);
    this.victory = false;
    this.finished = false;
    this.playerDefeated = false;
    this.targetMass = Number.isFinite(nextTarget) ? nextTarget : null;
    return true;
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
    return this._ejectAlong(player, aimX, aimY, {
      invertAim,
      referenceMass: this.startMass ?? player.mass,
      player: true,
      colorIndex: -1,
    });
  }

  /**
   * Eject from any ordinary organism. AI hunters call this with their current
   * mass as the reference, so their pulses are paid for in the same mass and
   * momentum currency as the player's.
   */
  ejectFromBody(body, aimX, aimY, options = {}) {
    if (!body || !body.active || body.isPlayer) return null;
    return this._ejectAlong(body, aimX, aimY, {
      invertAim: Boolean(options.invertAim),
      referenceMass: options.referenceMass ?? body.mass,
      player: false,
      colorIndex: options.colorIndex ?? body.colorIndex,
      minMass: options.minMass ?? this.config.ejection.minMass,
      npc: true,
    });
  }

  _ejectAlong(
    body,
    aimX,
    aimY,
    {
      invertAim = false,
      referenceMass = null,
      player = false,
      colorIndex = -1,
      minMass = null,
    } = {},
  ) {
    const cfg = this.config.ejection;
    const massBefore = body.mass;
    const minimumMass = minMass ?? (player ? cfg.minPlayerMass : cfg.minMass);
    if (!(massBefore > minimumMass)) return null;

    let dx = aimX - body.x;
    let dy = aimY - body.y;
    const length = Math.hypot(dx, dy);
    if (!Number.isFinite(length) || length < 1e-4) return null;
    dx /= length;
    dy /= length;
    if (invertAim) {
      dx = -dx;
      dy = -dy;
    }

    let ejectedMass = ejectionMassFor(
      massBefore,
      referenceMass ?? (player ? this.startMass ?? massBefore : massBefore),
      cfg,
    );
    if (!player && ejectedMass > cfg.maxFraction * massBefore + 1e-12) {
      // A tiny organism cannot pay the minimum droplet without losing an
      // unreasonable share of itself. It simply keeps drifting.
      return null;
    }
    if (massBefore - ejectedMass < minimumMass) {
      ejectedMass = massBefore - minimumMass;
    }
    if (ejectedMass < cfg.minMass || ejectedMass >= massBefore) return null;

    const vxBefore = body.vx;
    const vyBefore = body.vy;
    const relativeSpeed = cfg.relativeSpeed;

    body.vx = vxBefore - (ejectedMass / massBefore) * relativeSpeed * dx;
    body.vy = vyBefore - (ejectedMass / massBefore) * relativeSpeed * dy;
    body.setMass(massBefore - ejectedMass);
    if (player) {
      this._lastPlayerPosition = { x: body.x, y: body.y };
    }

    // The droplet must start tangent to the shrunken player, not a whole
    // player radius away. Using both the old and new player radii made the
    // mass appear to leave from the outer edge of the ejection shockwave.
    const ejectedRadius = radiusForMass(ejectedMass, body.density);
    const spawnDistance = body.radius + ejectedRadius + 2.5;
    const particle = this.addBody({
      kind: 'ejected',
      role: 'droplet',
      x: body.x + dx * spawnDistance,
      y: body.y + dy * spawnDistance,
      vx: vxBefore + ((massBefore - ejectedMass) / massBefore) * relativeSpeed * dx,
      vy: vyBefore + ((massBefore - ejectedMass) / massBefore) * relativeSpeed * dy,
      mass: ejectedMass,
      colorIndex,
      seed: this.rng(),
    });
    particle.ejectedAt = this.time;
    particle.ownerId = body.id;

    if (player) {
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
    } else {
      // NPC pulses are silent and do not spam the player's ejection audio or
      // the big cyan jet effect, but they are real physical droplets.
      this.stats.npcEjections += 1;
      this.emit('npcEjected', {
        id: particle.id,
        ownerId: body.id,
        x: particle.x,
        y: particle.y,
        mass: ejectedMass,
        directionX: dx,
        directionY: dy,
      });
    }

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

    const playerId = this.playerId;
    for (const preservePlayerDroplets of [true, false]) {
      for (const body of this.bodies.values()) {
        if (ejectedCount <= limit) break;
        if (body.kind !== 'ejected' || body.isLinked) continue;
        const fromPlayer = body.ownerId === playerId;
        if (preservePlayerDroplets && fromPlayer) continue;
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
    victim.absorbInitialRadius = victim.radius;
    victim.absorbFeedbackRatio = victim.radius / Math.max(predator.radius, 1e-9);
    victim.absorbFeedbackEligible =
      victim.absorbFeedbackRatio >= this.config.physics.absorption.feedbackSizeRatio;
    victim.absorptionStartedAt = this.time;
    this.sectorManager?.noteAbsorptionStart(predator, victim);

    this.emit('absorbStart', {
      predatorId: predator.id,
      victimId: victim.id,
      predatorIsPlayer: predator.isPlayer,
      victimIsPlayer: victim.isPlayer,
      mass: victim.mass,
      sizeRatio: victim.absorbFeedbackRatio,
      feedbackEligible: victim.absorbFeedbackEligible,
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
      sizeRatio: victim.absorbFeedbackRatio,
      feedbackEligible: victim.absorbFeedbackEligible,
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

    const manager = this.sectorManager;
    body.active = false;
    this.bodies.delete(body.id);
    if (manager && body.sectorKey) manager.noteBodyRemoved(body);
  }

  _countOrdinary() {
    let count = 0;
    for (const body of this.bodies.values()) {
      if (body.active && body.kind === 'ordinary') count += 1;
    }
    return count;
  }

  _findSafeRespawn(radius, origin) {
    let best = {
      x: origin.x,
      y: origin.y,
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
    if (this.mode !== 'zen') return null;
    const startMass = this.startMass ?? this.referenceMass ?? this.config.zen.startMass;
    const radius = radiusForMass(startMass, this.config.physics.density);
    const origin = this._lastPlayerPosition ?? { x: 0, y: 0 };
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
