import { Sprite, Texture } from 'pixi.js';
import {
  GAME_CONFIG,
  PALETTE,
  PLAYER_PALETTE,
} from '../config/gameConfig.js';
import { mulberry32 } from '../core/random.js';
import { radiusForMass } from '../physics/Body.js';
import { paletteToRgb } from './colors.js';

const TAU = Math.PI * 2;
const RGB_PALETTES = PALETTE.map(paletteToRgb);
const PLAYER_RGB = paletteToRgb(PLAYER_PALETTE);

function easeOutCubic(value) {
  const inv = 1 - value;
  return 1 - inv * inv * inv;
}

function makeSoftDotTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.18, 'rgba(255,255,255,0.86)');
  gradient.addColorStop(0.48, 'rgba(255,255,255,0.28)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return Texture.from(canvas);
}

function makeRingTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0.0, 'rgba(255,255,255,0)');
  gradient.addColorStop(0.58, 'rgba(255,255,255,0)');
  gradient.addColorStop(0.72, 'rgba(255,255,255,0.10)');
  gradient.addColorStop(0.78, 'rgba(255,255,255,0.46)');
  gradient.addColorStop(0.805, 'rgba(255,255,255,0.78)');
  gradient.addColorStop(0.84, 'rgba(255,255,255,0.27)');
  gradient.addColorStop(0.92, 'rgba(255,255,255,0.05)');
  gradient.addColorStop(1.0, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return Texture.from(canvas);
}

/**
 * Pooled, additive 2D particles: soft ejection puffs, absorption streams that
 * travel from victim to predator, gentle completion blooms and short trails.
 * Effects read bodies but never mutate the simulation.
 */
export class Effects {
  constructor(layer, {
    config = GAME_CONFIG.rendering,
    ringLayer = layer,
  } = {}) {
    this.layer = layer;
    // Additive halo rings live behind the sphere layer. Ejected droplets and
    // their trails are then never covered by the expanding player ring.
    this.ringLayer = ringLayer;
    this.config = config;
    this.texture = makeSoftDotTexture();
    this.ringTexture = makeRingTexture();
    this.random = mulberry32(0x0b105a);

    this.particles = [];
    this.free = [];
    this.ringParticles = [];
    this.freeRings = [];
    this.activeRingCount = 0;
    this._flowAccumulators = new Map();
    this._trailAccumulators = new Map();
    this._seen = new Set();
    this._ambientAccumulator = 0;
    this.activeCount = 0;
    this.textureSize = 64;
    this.ringTextureSize = 128;
    // The painted luminous band sits at 0.805 of the texture radius.
    this.ringBaseRadius = 64 * 0.805;
  }

  _createParticle() {
    const sprite = new Sprite(this.texture);
    sprite.anchor.set(0.5);
    sprite.blendMode = 'add';
    sprite.visible = false;
    sprite.eventMode = 'none';
    this.layer.addChild(sprite);

    const particle = {
      sprite,
      active: false,
      kind: 'mote',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      drag: 0,
      life: 0,
      maxLife: 0,
      size: 1,
      endSize: 1,
      alpha: 1,
      tint: 0xffffff,
      fromId: null,
      toId: null,
      progress: 0,
      duration: 1,
      curve: 0,
      jitter: 0,
    };
    this.particles.push(particle);
    return particle;
  }

  _acquire() {
    const particle = this.free.pop();
    if (particle) {
      particle.active = true;
      particle.sprite.visible = true;
      this.activeCount += 1;
      return particle;
    }

    if (this.particles.length >= this.config.maxParticles) return null;
    const created = this._createParticle();
    created.active = true;
    created.sprite.visible = true;
    this.activeCount += 1;
    return created;
  }

  _release(particle) {
    if (!particle.active) return;
    particle.active = false;
    particle.sprite.visible = false;
    this.free.push(particle);
    this.activeCount -= 1;
  }

  _createRing() {
    const sprite = new Sprite(this.ringTexture);
    sprite.anchor.set(0.5);
    sprite.blendMode = 'add';
    sprite.visible = false;
    sprite.eventMode = 'none';
    this.ringLayer.addChild(sprite);
    const ring = {
      sprite,
      active: false,
      x: 0,
      y: 0,
      age: 0,
      life: 1,
      startRadius: 10,
      endRadius: 50,
      alpha: 0.3,
      tint: 0xffffff,
    };
    this.ringParticles.push(ring);
    return ring;
  }

  _acquireRing() {
    const pooled = this.freeRings.pop();
    if (pooled) {
      pooled.active = true;
      pooled.sprite.visible = true;
      this.activeRingCount += 1;
      return pooled;
    }
    if (this.ringParticles.length >= this.config.maxRings) return null;
    const ring = this._createRing();
    ring.active = true;
    ring.sprite.visible = true;
    this.activeRingCount += 1;
    return ring;
  }

  _releaseRing(ring) {
    if (!ring.active) return;
    ring.active = false;
    ring.sprite.visible = false;
    this.freeRings.push(ring);
    this.activeRingCount -= 1;
  }

  _spawnRing({
    x,
    y,
    startRadius,
    endRadius,
    life = 0.9,
    alpha = 0.26,
    tint = 0x9feaff,
  }) {
    const ring = this._acquireRing();
    if (!ring) return null;
    ring.x = x;
    ring.y = y;
    ring.age = 0;
    ring.life = life;
    ring.startRadius = startRadius;
    ring.endRadius = endRadius;
    ring.alpha = alpha;
    ring.tint = tint;
    ring.sprite.position.set(x, y);
    ring.sprite.scale.set(startRadius / this.ringBaseRadius);
    ring.sprite.alpha = 0;
    ring.sprite.tint = tint;
    return ring;
  }

  _updateRings(dt) {
    for (const ring of this.ringParticles) {
      if (!ring.active) continue;
      ring.age += dt;
      if (ring.age >= ring.life) {
        this._releaseRing(ring);
        continue;
      }
      const progress = ring.age / ring.life;
      const radius = ring.startRadius + (ring.endRadius - ring.startRadius) * easeOutCubic(progress);
      const fadeIn = Math.min(1, progress / 0.08);
      const fadeOut = Math.pow(1 - progress, 1.65);
      ring.sprite.position.set(ring.x, ring.y);
      ring.sprite.scale.set(radius / this.ringBaseRadius);
      ring.sprite.alpha = ring.alpha * fadeIn * fadeOut;
      ring.sprite.tint = ring.tint;
    }
  }

  _spawnMote({
    x,
    y,
    vx = 0,
    vy = 0,
    speed = 0,
    drag = 1.5,
    life = 0.7,
    size = 10,
    endSize = size * 1.35,
    alpha = 0.25,
    tint = 0xffffff,
  }) {
    const particle = this._acquire();
    if (!particle) return null;

    particle.kind = 'mote';
    particle.x = x;
    particle.y = y;
    particle.vx = vx;
    particle.vy = vy;
    particle.drag = drag;
    particle.life = life;
    particle.maxLife = life;
    particle.size = size;
    particle.endSize = endSize;
    particle.alpha = alpha;
    particle.tint = tint;
    particle.sprite.rotation = this.random() * TAU;
    particle.sprite.tint = tint;
    particle.sprite.alpha = 0;
    particle.sprite.position.set(x, y);
    particle.sprite.scale.set(size / this.textureSize);
    return particle;
  }

  _spawnFlow(predator, victim, tint) {
    const particle = this._acquire();
    if (!particle) return null;

    const duration = 0.65 + this.random() * 0.55;
    particle.kind = 'flow';
    particle.fromId = victim.id;
    particle.toId = predator.id;
    particle.progress = 0;
    particle.duration = duration;
    particle.curve = (this.random() - 0.5) * Math.min(110, (predator.radius + victim.radius) * 1.15);
    particle.jitter = 0.25 + this.random() * 0.55;
    particle.maxLife = duration;
    particle.life = duration;
    particle.size = Math.max(4.5, Math.min(22, victim.radius * 0.9));
    particle.endSize = particle.size;
    particle.alpha = 0.44;
    particle.tint = tint;
    particle.sprite.tint = tint;
    particle.sprite.alpha = 0;
    particle.sprite.position.set(victim.x, victim.y);
    particle.sprite.scale.set(particle.size / this.textureSize);
    return particle;
  }

  _paletteForBody(body) {
    if (!body) return PLAYER_RGB;
    if (body.isPlayer || body.kind === 'ejected') return PLAYER_RGB;
    return RGB_PALETTES[
      ((body.colorIndex % RGB_PALETTES.length) + RGB_PALETTES.length) %
        RGB_PALETTES.length
    ];
  }

  _burst(x, y, {
    count = 12,
    speedMin = 14,
    speedMax = 48,
    lifeMin = 0.45,
    lifeMax = 1.05,
    sizeMin = 7,
    sizeMax = 20,
    alpha = 0.26,
    alphaVariance = 0.16,
    tints,
    drag = 1.25,
    directionX = null,
    directionY = null,
    spread = TAU,
    scale = 1,
  }) {
    const palette = tints ?? [0xffffff];
    const baseAngle =
      directionX !== null && directionY !== null
        ? Math.atan2(directionY, directionX)
        : null;
    for (let i = 0; i < count; i += 1) {
      const angle =
        baseAngle !== null
          ? baseAngle + (this.random() - 0.5) * spread
          : this.random() * TAU;
      const speed = (speedMin + (speedMax - speedMin) * this.random()) * scale;
      const size = (sizeMin + (sizeMax - sizeMin) * this.random()) * scale;
      this._spawnMote({
        x: x + Math.cos(angle) * (2 + this.random() * 8) * scale,
        y: y + Math.sin(angle) * (2 + this.random() * 8) * scale,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        drag,
        life: lifeMin + (lifeMax - lifeMin) * this.random(),
        size,
        endSize: size * (1.25 + this.random() * 0.85),
        alpha: alpha + this.random() * alphaVariance,
        tint: palette[Math.floor(this.random() * palette.length) % palette.length],
      });
    }
  }

  handleEvents(events, sim) {
    for (const event of events) {
      if (event.type === 'ejected') {
        const player = sim.player;
        const referenceMass =
          Number.isFinite(sim.startMass) && sim.startMass > 0
            ? sim.startMass
            : player?.mass ?? 1;
        const referenceRadius = player
          ? radiusForMass(referenceMass, player.density)
          : 0;
        // The camera zooms out as the player grows. Fixed world-space bursts
        // become sub-pixel at high mass, so scale the ejection feedback with
        // the player and preserve the high-mass animation.
        const effectScale = player
          ? Math.max(1, player.radius / Math.max(referenceRadius, 1e-4))
          : 1;
        this._burst(event.x, event.y, {
          count: 13,
          speedMin: 20,
          speedMax: 150,
          lifeMin: 0.34,
          lifeMax: 0.92,
          sizeMin: 5,
          sizeMax: 17,
          alpha: 0.18,
          alphaVariance: 0.14,
          tints: [PLAYER_RGB.glowNumber, PLAYER_RGB.rimNumber, 0xffd7a1],
          directionX: event.directionX,
          directionY: event.directionY,
          spread: 1.35,
          scale: effectScale,
        });
        this._spawnRing({
          x: event.x,
          y: event.y,
          startRadius: 4 * effectScale,
          endRadius: 30 * effectScale,
          life: 0.42,
          alpha: 0.34,
          tint: PLAYER_RGB.coreNumber,
        });
        if (player) {
          this._spawnRing({
            x: player.x,
            y: player.y,
            startRadius: player.radius * 0.96,
            endRadius: player.radius * 1.82,
            life: 0.78,
            alpha: 0.24,
            tint: PLAYER_RGB.rimNumber,
          });
        }
        continue;
      }

      if (event.type === 'absorbStart') {
        // Feeding between distant organisms is simulated for the ecosystem,
        // but its visual flourish would compete with the player's own meals
        // and can flood the particle pool in a dense sector. Keep absorption
        // feedback player-only and only for meals that are actually visible.
        if (!event.predatorIsPlayer || !event.feedbackEligible) continue;
        const victim = sim.getBody(event.victimId);
        const palette = this._paletteForBody(victim);
        this._burst(event.x, event.y, {
          count: 5,
          speedMin: 5,
          speedMax: 24,
          lifeMin: 0.45,
          lifeMax: 1.0,
          sizeMin: 6,
          sizeMax: victim ? Math.min(24, victim.radius * 1.4) : 14,
          alpha: 0.2,
          alphaVariance: 0.12,
          tints: [palette.glowNumber, palette.rimNumber],
        });
        if (victim) {
          this._spawnRing({
            x: victim.x,
            y: victim.y,
            startRadius: victim.radius * 0.92,
            endRadius: victim.radius * 1.7,
            life: 0.7,
            alpha: 0.17,
            tint: palette.rimNumber,
          });
        }
        continue;
      }

      if (event.type === 'absorbComplete') {
        if (!event.predatorIsPlayer || !event.feedbackEligible) continue;
        const predator = sim.getBody(event.predatorId);
        const palette = this._paletteForBody(predator);
        const count = Math.min(30, 14 + Math.floor(event.absorbedMass * 0.65));
        this._burst(event.x, event.y, {
          count,
          speedMin: 14,
          speedMax: 72,
          lifeMin: 0.55,
          lifeMax: 1.45,
          sizeMin: 7,
          sizeMax: 24,
          alpha: 0.26,
          alphaVariance: 0.17,
          tints: [palette.glowNumber, palette.rimNumber, palette.coreNumber],
        });
        const x = predator?.x ?? event.x;
        const y = predator?.y ?? event.y;
        const radius = predator?.radius ?? 24;
        this._spawnRing({
          x,
          y,
          startRadius: radius * 1.02,
          endRadius: radius * 2.35,
          life: 1.05,
          alpha: 0.3,
          tint: palette.rimNumber,
        });
        this._spawnRing({
          x,
          y,
          startRadius: radius * 0.82,
          endRadius: radius * 3.2,
          life: 1.5,
          alpha: 0.14,
          tint: palette.glowNumber,
        });
        continue;
      }

      if (event.type === 'victory') {
        const player = sim.player;
        if (player) {
          this._burst(player.x, player.y, {
            count: 52,
            speedMin: 20,
            speedMax: 120,
            lifeMin: 0.9,
            lifeMax: 2.8,
            sizeMin: 10,
            sizeMax: 38,
            alpha: 0.26,
            alphaVariance: 0.17,
            tints: [
              PLAYER_RGB.coreNumber,
              PLAYER_RGB.rimNumber,
              PLAYER_RGB.glowNumber,
              0xffd694,
            ],
            drag: 0.75,
          });
          this._spawnRing({
            x: player.x,
            y: player.y,
            startRadius: player.radius * 1.1,
            endRadius: player.radius * 4.6,
            life: 1.8,
            alpha: 0.32,
            tint: 0xffdba6,
          });
          this._spawnRing({
            x: player.x,
            y: player.y,
            startRadius: player.radius * 0.95,
            endRadius: player.radius * 6.4,
            life: 2.7,
            alpha: 0.16,
            tint: PLAYER_RGB.rimNumber,
          });
        }
        continue;
      }

      if (event.type === 'playerDefeated') {
        this._burst(event.lastX, event.lastY, {
          count: 38,
          speedMin: 14,
          speedMax: 92,
          lifeMin: 0.8,
          lifeMax: 2.2,
          sizeMin: 9,
          sizeMax: 30,
          alpha: 0.3,
          alphaVariance: 0.17,
          tints: [
            PLAYER_RGB.glowNumber,
            0xdf638c,
            0x9d76f4,
          ],
          drag: 1.05,
        });
        this._spawnRing({
          x: event.lastX,
          y: event.lastY,
          startRadius: 26,
          endRadius: 140,
          life: 1.4,
          alpha: 0.26,
          tint: 0x9d8cff,
        });
        this._spawnRing({
          x: event.lastX,
          y: event.lastY,
          startRadius: 40,
          endRadius: 210,
          life: 2.1,
          alpha: 0.18,
          tint: 0xff8fb0,
        });
        continue;
      }

      if (event.type === 'respawn') {
        this._burst(event.x, event.y, {
          count: 28,
          speedMin: 14,
          speedMax: 80,
          lifeMin: 0.7,
          lifeMax: 2.0,
          sizeMin: 9,
          sizeMax: 28,
          alpha: 0.26,
          alphaVariance: 0.16,
          tints: [PLAYER_RGB.glowNumber, PLAYER_RGB.rimNumber, PLAYER_RGB.coreNumber],
          drag: 1.05,
        });
        this._spawnRing({
          x: event.x,
          y: event.y,
          startRadius: 18,
          endRadius: 150,
          life: 1.1,
          alpha: 0.28,
          tint: PLAYER_RGB.rimNumber,
        });
        this._spawnRing({
          x: event.x,
          y: event.y,
          startRadius: 26,
          endRadius: 230,
          life: 1.7,
          alpha: 0.14,
          tint: PLAYER_RGB.coreNumber,
        });
      }
    }
  }

  _spawnAmbientMote(sim) {
    const player = sim.player;
    if (!player) return null;
    const angle = this.random() * TAU;
    const spread = this.random();
    const radius =
      this.config.ambientMoteRadiusMin +
      (this.config.ambientMoteRadiusMax - this.config.ambientMoteRadiusMin) *
        Math.pow(spread, 0.72);
    const x = player.x + Math.cos(angle) * radius;
    const y = player.y + Math.sin(angle) * radius;
    const driftAngle = this.random() * TAU;
    const driftSpeed = 2 + this.random() * 7;
    // Deliberately small, star-like sparkles only: no large blurred bokeh
    // discs competing with the living organisms on the field.
    const size = 2.4 + Math.pow(this.random(), 1.7) * 5.8;
    const tints = [
      PLAYER_RGB.glowNumber,
      0x8fe2ff,
      0xffd28a,
      0xb6a2ff,
      0x78efcf,
      0xffa8c8,
    ];
    return this._spawnMote({
      x,
      y,
      vx: Math.cos(driftAngle) * driftSpeed + player.vx * 0.025,
      vy: Math.sin(driftAngle) * driftSpeed + player.vy * 0.025,
      drag: 0.035,
      life:
        this.config.ambientMoteLifeMin +
        (this.config.ambientMoteLifeMax - this.config.ambientMoteLifeMin) * this.random(),
      size,
      endSize: size * (1.05 + this.random() * 0.45),
      alpha: 0.10 + 0.16 * this.random(),
      tint: tints[Math.floor(this.random() * tints.length) % tints.length],
    });
  }

  _emitAmbientMotes(sim, dt) {
    this._ambientAccumulator += dt * this.config.ambientMoteRate;
    let guard = 0;
    while (this._ambientAccumulator >= 1 && guard < 4) {
      this._ambientAccumulator -= 1;
      guard += 1;
      if (!this._spawnAmbientMote(sim)) {
        this._ambientAccumulator = 0;
        break;
      }
    }
  }

  _emitContinuous(sim, dt) {
    // Living motes and bokeh drift around the observer, wrapping the field in
    // a soft layer of starlight without competing with the gameplay bodies.
    this._emitAmbientMotes(sim, dt);

    // Absorption streams are player-only. NPC feeding still happens in the
    // simulation and mass economy, but it does not create hundreds of GPU
    // particles in the background.
    this._seen.clear();
    for (const predator of sim.bodies.values()) {
      if (!predator.isPlayer) continue;
      for (const victimId of predator.absorbingVictimIds) {
        const victim = sim.getBody(victimId);
        if (!victim || !victim.active) continue;
        if (!victim.absorbFeedbackEligible) continue;

        const flowKey = `${predator.id}:${victimId}`;
        this._seen.add(flowKey);
        const palette = this._paletteForBody(victim);
        let accumulator = (this._flowAccumulators.get(flowKey) ?? 0) + this.config.flowRate * dt;
        let spawned = 0;
        while (accumulator >= 1 && spawned < 4) {
          accumulator -= 1;
          const particle = this._spawnFlow(predator, victim, palette.glowNumber);
          if (!particle) {
            accumulator = 0;
            break;
          }
          spawned += 1;
        }
        this._flowAccumulators.set(flowKey, Math.min(accumulator, 2));
      }
    }
    for (const id of this._flowAccumulators.keys()) {
      if (!this._seen.has(id)) this._flowAccumulators.delete(id);
    }

    // Only the player's own fast droplets and the player body leave a brief
    // wake. NPC exhaust is still a physical, visible droplet, but it does not
    // spend particles on background trails.
    this._seen.clear();
    for (const body of sim.bodies.values()) {
      const isDroplet =
        body.kind === 'ejected' && body.ownerId === sim.playerId;
      const isPlayer = body.isPlayer;
      if ((!isDroplet && !isPlayer) || !body.active) continue;
      this._seen.add(body.id);
      const speed = body.speed;
      if (speed < (isDroplet ? 24 : 22)) continue;

      const interval = isDroplet
        ? this.config.trailInterval
        : this.config.trailInterval * 1.7;
      let accumulator = (this._trailAccumulators.get(body.id) ?? 0) + dt;
      let emitted = 0;
      while (accumulator >= interval && emitted < 2) {
        accumulator -= interval;
        emitted += 1;
        const backX = -body.vx / speed;
        const backY = -body.vy / speed;
        const scatter = (this.random() - 0.5) * body.radius * (isDroplet ? 1.8 : 0.7);
        const size = isDroplet
          ? Math.max(5, body.radius * 3.15)
          : Math.max(13, body.radius * 1.35);
        const warmWake = !isDroplet && this.random() < 0.32;
        const particle = this._spawnMote({
          x: body.x + backX * body.radius * (isDroplet ? 0.85 : 1.12) - backY * scatter,
          y: body.y + backY * body.radius * (isDroplet ? 0.85 : 1.12) + backX * scatter,
          vx: body.vx * (isDroplet ? 0.055 : 0.045) + (this.random() - 0.5) * (isDroplet ? 8 : 4.5),
          vy: body.vy * (isDroplet ? 0.055 : 0.045) + (this.random() - 0.5) * (isDroplet ? 8 : 4.5),
          drag: isDroplet ? 1.1 : 0.55,
          life: this.config.trailLifetime * (isDroplet ? 0.72 + this.random() * 0.52 : 1.15 + this.random() * 0.7),
          size: size * (isDroplet ? 0.8 : 0.82),
          endSize: size * (isDroplet ? 1.35 : 1.6),
          alpha: isDroplet ? 0.2 : 0.1 + this.random() * 0.055,
          tint: isDroplet
            ? PLAYER_RGB.glowNumber
            : warmWake
              ? 0xffcf8f
              : PLAYER_RGB.rimNumber,
        });
        if (!particle) {
          accumulator = 0;
          break;
        }
      }
      this._trailAccumulators.set(body.id, Math.min(accumulator, interval * 2));
    }
    for (const id of this._trailAccumulators.keys()) {
      if (!this._seen.has(id)) this._trailAccumulators.delete(id);
    }
  }

  update(sim, dt, emit = true) {
    if (!(dt > 0)) return;
    if (emit) this._emitContinuous(sim, dt);

    for (const particle of this.particles) {
      if (!particle.active) continue;

      if (particle.kind === 'flow') {
        const from = sim.getBody(particle.fromId);
        const to = sim.getBody(particle.toId);
        if (!from || !to || !from.active || !to.active) {
          this._release(particle);
          continue;
        }

        particle.progress += dt / particle.duration;
        if (particle.progress >= 1) {
          this._release(particle);
          continue;
        }

        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const nx = dx / distance;
        const ny = dy / distance;
        const arc = Math.sin(Math.PI * particle.progress) * particle.curve;
        const progress = particle.progress;
        const x = from.x + dx * progress - ny * arc;
        const y = from.y + dy * progress + nx * arc;
        const envelope = Math.pow(Math.sin(Math.PI * progress), 0.55);
        const jitteredSize = particle.size * (0.72 + 0.4 * Math.sin(Math.PI * progress));

        particle.sprite.position.set(x, y);
        particle.sprite.scale.set(jitteredSize / this.textureSize);
        particle.sprite.alpha = particle.alpha * envelope;
        particle.sprite.tint = particle.tint;
        continue;
      }

      particle.life -= dt;
      if (particle.life <= 0) {
        this._release(particle);
        continue;
      }

      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      const damping = Math.exp(-particle.drag * dt);
      particle.vx *= damping;
      particle.vy *= damping;

      const age = 1 - particle.life / particle.maxLife;
      const fadeIn = Math.min(1, age * 9);
      const fadeOut = Math.pow(Math.max(0, particle.life / particle.maxLife), 0.62);
      const size = particle.size + (particle.endSize - particle.size) * easeOutCubic(age);
      particle.sprite.position.set(particle.x, particle.y);
      particle.sprite.scale.set(size / this.textureSize);
      particle.sprite.alpha = particle.alpha * fadeIn * fadeOut;
      particle.sprite.tint = particle.tint;
    }
    this._updateRings(dt);
  }

  /**
   * Keep visual particles anchored to the same physical bodies after a
   * floating-origin rebase. Flow particles already resolve their endpoints
   * through body ids every frame, so only free-flying effects need a shift.
   */
  shiftOrigin(deltaX, deltaY) {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
    for (const particle of this.particles) {
      if (!particle.active || particle.kind === 'flow') continue;
      particle.x += deltaX;
      particle.y += deltaY;
      particle.sprite.position.set(particle.x, particle.y);
    }
    for (const ring of this.ringParticles) {
      if (!ring.active) continue;
      ring.x += deltaX;
      ring.y += deltaY;
      ring.sprite.position.set(ring.x, ring.y);
    }
  }

  clear() {
    for (const particle of this.particles) {
      if (particle.active) this._release(particle);
    }
    for (const ring of this.ringParticles) {
      if (ring.active) this._releaseRing(ring);
    }
    this._flowAccumulators.clear();
    this._trailAccumulators.clear();
    this._seen.clear();
    this._ambientAccumulator = 0;
  }
}
