import { radiusForMass } from '../physics/Body.js';
import {
  hashString,
  mulberry32,
  randomInt,
  randomRange,
} from '../core/random.js';
import {
  createSectorBlueprint,
  generateSectorBodies,
  sampleTierMass,
  sectorTierFor,
} from './SectorGenerator.js';
import {
  globalFromSector,
  sectorForGlobal,
  sectorKey,
  sectorSeedFor,
} from './sectorMath.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const clamp01 = (value) => clamp(Number.isFinite(value) ? value : 0, 0, 1);

/**
 * Streaming sector lifecycle.
 *
 * The simulation only ever owns active and nearby bodies. Distant sectors are
 * compact population records; unvisited sectors exist only as a deterministic
 * blueprint until they are needed. A few dirty sectors are snapshotted at a
 * time and written asynchronously by the persistence layer.
 */
export class SectorManager {
  constructor({
    simulation,
    runSeed,
    referenceMass,
    config = simulation.config,
    persistedRecords = [],
    loadSector = null,
    onEvict = null,
    onHydrationError = null,
  }) {
    this.sim = simulation;
    this.config = config;
    this.world = config.world;
    this.sectorSize = this.world.sectorSize;
    this.runSeed = runSeed >>> 0;
    this.referenceMass = referenceMass ?? this.world.referenceMass;
    this.records = new Map();
    this.activeKeys = new Set();
    this.loadedKeys = new Set();
    this.desiredKeys = new Set();
    this.loadingKeys = new Set();
    this.persistedKeys = new Set();
    this.recentlyEvicted = new Map();
    this.loadSector = loadSector;
    this.onEvict = onEvict;
    this.onHydrationError = onHydrationError;
    this.plans = new Map();
    this.planOrder = [];
    this.playerSector = { sx: 0, sy: 0 };
    this._nearAccumulator = 0;
    this._startGlobal = {
      x: this.sectorSize * 0.5,
      y: this.sectorSize * 0.5,
    };
    this._startSafeRadius = this.world.startSafeRadius;
    this.stats = {
      generated: 0,
      generatedSectors: 0,
      hydrated: 0,
      evicted: 0,
      regenerated: 0,
      activeBodies: 0,
      nearbyBodies: 0,
    };

    for (const serialized of persistedRecords) this.ingestSerialized(serialized);
    this._seedInitialRegenClocks();
  }

  _seedInitialRegenClocks() {
    for (const record of this.records.values()) {
      if (!Number.isFinite(record.regenClock)) {
        const hash = hashString(`${record.seed}|regen-clock`);
        record.regenClock = 0.15 + (hash % 1000) / 1000;
      }
    }
  }

  _key(sx, sy) {
    return sectorKey(sx, sy);
  }

  _isOriginSector(sx, sy) {
    return sx === 0 && sy === 0;
  }

  _rememberPlan(key, plan) {
    this.plans.set(key, plan);
    this.planOrder.push(key);
    const limit = this.world.blueprintCacheSize;
    while (this.planOrder.length > limit * 2) {
      const oldest = this.planOrder.shift();
      if (oldest !== key) this.plans.delete(oldest);
    }
    // Keep the cache bounded even when the recent half is unusually hot.
    while (this.plans.size > limit) {
      const oldest = this.planOrder.shift();
      if (oldest === key) {
        this.planOrder.push(oldest);
        continue;
      }
      this.plans.delete(oldest);
    }
  }

  _planFor(sx, sy) {
    const key = this._key(sx, sy);
    const cached = this.plans.get(key);
    if (cached) return cached;
    const plan = createSectorBlueprint({
      runSeed: this.runSeed,
      sx,
      sy,
      config: this.config,
      referenceMass: this.referenceMass,
      isOrigin: this._isOriginSector(sx, sy),
    });
    this._rememberPlan(key, plan);
    return plan;
  }

  _blankRecord(sx, sy) {
    const seed = sectorSeedFor(this.runSeed, sx, sy);
    return {
      key: this._key(sx, sy),
      sx,
      sy,
      seed,
      state: 'distant',
      loaded: false,
      bodies: new Map(),
      removed: new Set(),
      overrides: new Map(),
      baselineCount: 0,
      baselineMass: 0,
      spawnCounter: 0,
      production: 0,
      summary: { count: 0, mass: 0 },
      dirty: false,
      modified: false,
      version: 0,
      lastSeen: this.sim.time,
      regenClock: 0.15 + (hashString(`${seed}|regen-clock`) % 1000) / 1000,
    };
  }

  _createRecord(sx, sy) {
    const record = this._blankRecord(sx, sy);
    this.records.set(record.key, record);
    return record;
  }

  _isInsideStartClearing(descriptor, sx, sy) {
    const gx = sx * this.sectorSize + descriptor.x;
    const gy = sy * this.sectorSize + descriptor.y;
    const dx = gx - this._startGlobal.x;
    const dy = gy - this._startGlobal.y;
    const reach = this._startSafeRadius + descriptor.radius + this.world.generation.separation;
    return dx * dx + dy * dy < reach * reach;
  }

  _isInsideStartViewExclusion(descriptor, sx, sy) {
    // The opening view lives inside the origin sector. Large neighbouring
    // anchor orbits are allowed to cross logical boundaries elsewhere, but at
    // the very first screen they would make the curated opening density
    // unpredictable. Exclude only foreign bodies intersecting that reference
    // view; the origin sector's own nursery fills the view.
    if (sx === 0 && sy === 0) return false;
    const view = this.world.startViewExclusion;
    if (!view) return false;
    const gx = sx * this.sectorSize + descriptor.x;
    const gy = sy * this.sectorSize + descriptor.y;
    return (
      Math.abs(gx - this._startGlobal.x) < view.halfWidth + descriptor.radius &&
      Math.abs(gy - this._startGlobal.y) < view.halfHeight + descriptor.radius
    );
  }

  _descriptorToBody(record, descriptor, lod) {
    const sim = this.sim;
    const gx = record.sx * this.sectorSize + descriptor.relX;
    const gy = record.sy * this.sectorSize + descriptor.relY;
    const body = sim.addBody({
      kind: 'ordinary',
      role: descriptor.role,
      x: gx - sim.originX,
      y: gy - sim.originY,
      vx: descriptor.vx,
      vy: descriptor.vy,
      mass: descriptor.mass,
      colorIndex: descriptor.colorIndex,
      seed: descriptor.seed,
      sourceId: descriptor.sourceId,
      sectorKey: record.key,
      sectorX: record.sx,
      sectorY: record.sy,
      tier: descriptor.tier,
      lod,
      spawned: Boolean(descriptor.spawned),
      referenceMass: this.referenceMass,
    });
    body.relX = descriptor.relX;
    body.relY = descriptor.relY;
    record.bodies.set(descriptor.sourceId, body);
    return body;
  }

  _descriptorFromOverride(override) {
    return {
      ...override,
      x: override.relX,
      y: override.relY,
      relX: override.relX,
      relY: override.relY,
      role: override.role,
      spawned: Boolean(override.spawned),
    };
  }

  _recomputeSummary(record) {
    let count = 0;
    let mass = 0;
    for (const body of record.bodies.values()) {
      if (!body.active) continue;
      count += 1;
      mass += body.mass;
    }
    record.summary = { count, mass };
    return record.summary;
  }

  _markModified(record) {
    record.modified = true;
    record.dirty = true;
    record.version += 1;
  }

  _populate(record, lod) {
    if (record.loaded) return;
    const plan = this._planFor(record.sx, record.sy);
    const descriptors = generateSectorBodies(plan, this.config).filter(
      (descriptor) =>
        !this._isInsideStartClearing(descriptor, record.sx, record.sy) &&
        !this._isInsideStartViewExclusion(descriptor, record.sx, record.sy),
    );
    let baselineCount = 0;
    let baselineMass = 0;
    for (const descriptor of descriptors) {
      baselineCount += 1;
      baselineMass += descriptor.mass;
    }
    record.baselineCount = baselineCount;
    record.baselineMass = baselineMass;

    const handled = new Set();
    for (const descriptor of descriptors) {
      if (record.removed.has(descriptor.sourceId)) continue;
      const override = record.overrides.get(descriptor.sourceId);
      const state = override
        ? { ...this._descriptorFromOverride(override), sourceId: descriptor.sourceId }
        : { ...descriptor, relX: descriptor.x, relY: descriptor.y };
      this._descriptorToBody(record, state, lod);
      handled.add(descriptor.sourceId);
    }

    // Bodies created by regeneration or by an earlier migration are not part
    // of the baseline blueprint. Re-create them from their persistent state.
    for (const [sourceId, override] of record.overrides.entries()) {
      if (record.removed.has(sourceId) || handled.has(sourceId)) continue;
      this._descriptorToBody(record, this._descriptorFromOverride(override), lod);
      handled.add(sourceId);
    }

    if (record.overrides.size > 0 || record.removed.size > 0) {
      record.modified = true;
    }
    record.overrides.clear();
    record.loaded = true;
    record.state = lod;
    this._recomputeSummary(record);
    this.stats.generated += baselineCount;
    this.stats.generatedSectors += 1;
    this.loadedKeys.add(record.key);
  }

  _captureOverrides(record) {
    const overrides = new Map();
    const originX = this.sim.originX;
    const originY = this.sim.originY;
    const baseX = record.sx * this.sectorSize;
    const baseY = record.sy * this.sectorSize;
    for (const body of record.bodies.values()) {
      if (!body.active) continue;
      overrides.set(body.sourceId, {
        sourceId: body.sourceId,
        spawned: Boolean(body.spawned),
        relX: body.x + originX - baseX,
        relY: body.y + originY - baseY,
        vx: body.vx,
        vy: body.vy,
        mass: body.mass,
        colorIndex: body.colorIndex,
        role: body.role,
        seed: body.seed,
        tier: body.tier ?? sectorTierFor(body.mass, this.referenceMass, this.config),
      });
    }
    return overrides;
  }

  _recordHasLinks(record) {
    for (const body of record.bodies.values()) {
      if (body.isLinked) return true;
    }
    return false;
  }

  _setLod(record, lod) {
    if (!record.loaded) return;
    record.state = lod;
    for (const body of record.bodies.values()) {
      body.lod = lod;
    }
  }

  _unloadRecord(record) {
    if (!record.loaded) return false;
    if (this._recordHasLinks(record)) return false;
    if (record.modified) {
      record.overrides = this._captureOverrides(record);
    } else {
      record.overrides.clear();
    }
    for (const body of record.bodies.values()) {
      this.sim.bodies.delete(body.id);
      body.lod = 'distant';
    }
    record.bodies.clear();
    record.loaded = false;
    record.state = 'distant';
    record.lastSeen = this.sim.time;
    this.loadedKeys.delete(record.key);
    return true;
  }

  /**
   * Adopt a serialized sector (from IndexedDB, a previous save or the recent
   * eviction cache). Missing bodies are restored by the deterministic plan.
   */
  ingestSerialized(data) {
    if (!data || !Number.isFinite(data.sx) || !Number.isFinite(data.sy)) return null;
    const sx = Math.trunc(data.sx);
    const sy = Math.trunc(data.sy);
    const key = this._key(sx, sy);
    let record = this.records.get(key);
    if (!record) {
      record = this._blankRecord(sx, sy);
      this.records.set(key, record);
    }
    if (record.loaded) return record;
    record.removed = new Set(Array.isArray(data.removed) ? data.removed : []);
    record.overrides = new Map(
      (Array.isArray(data.overrides) ? data.overrides : []).map((entry) => [
        entry.sourceId,
        entry,
      ]),
    );
    record.spawnCounter = Number.isFinite(data.spawnCounter) ? data.spawnCounter : 0;
    record.production = Number.isFinite(data.production) ? data.production : 0;
    record.baselineCount = Math.max(
      record.baselineCount,
      Number.isFinite(data.baselineCount) ? data.baselineCount : 0,
    );
    record.baselineMass = Math.max(
      record.baselineMass,
      Number.isFinite(data.baselineMass) ? data.baselineMass : 0,
    );
    record.summary = {
      count: Math.max(0, Number(data.summary?.count) || 0),
      mass: Math.max(0, Number(data.summary?.mass) || 0),
    };
    record.modified = data.modified !== false
      && (record.removed.size > 0 || record.overrides.size > 0);
    record.dirty = false;
    record.version = 0;
    record.loaded = false;
    record.state = 'distant';
    record.lastSeen = this.sim.time;
    this.persistedKeys.add(key);
    this.recentlyEvicted.delete(key);
    return record;
  }

  _rememberEvicted(key, serialized) {
    this.recentlyEvicted.set(key, serialized);
    while (this.recentlyEvicted.size > 32) {
      this.recentlyEvicted.delete(this.recentlyEvicted.keys().next().value);
    }
  }

  _hydrateIfNeeded(key, sx, sy) {
    if (this.recentlyEvicted.has(key)) {
      const serialized = this.recentlyEvicted.get(key);
      this.recentlyEvicted.delete(key);
      this.ingestSerialized(serialized);
      return false;
    }
    if (!this.persistedKeys.has(key)) return false;
    if (this.loadingKeys.has(key)) return true;
    if (typeof this.loadSector !== 'function') return false;

    this.loadingKeys.add(key);
    let result;
    try {
      result = this.loadSector({ key, sx, sy });
    } catch (error) {
      this.loadingKeys.delete(key);
      this.onHydrationError?.(error, { key, sx, sy });
      return false;
    }
    if (result && typeof result.then === 'function') {
      result
        .then((data) => {
          if (data) {
            this.ingestSerialized(data);
          } else {
            // The sector directory had a stale overlay id. Let the
            // deterministic blueprint regenerate it instead of retrying a
            // missing record forever.
            this.persistedKeys.delete(key);
          }
        })
        .catch((error) => {
          this.onHydrationError?.(error, { key, sx, sy });
          this.persistedKeys.delete(key);
        })
        .finally(() => {
          this.loadingKeys.delete(key);
        });
      return true;
    }
    if (result) this.ingestSerialized(result);
    this.loadingKeys.delete(key);
    return false;
  }

  _playerSectorKey() {
    const player = this.sim.player;
    if (!player) return null;
    const globalX = player.x + this.sim.originX;
    const globalY = player.y + this.sim.originY;
    const sector = sectorForGlobal(globalX, globalY, this.sectorSize);
    this.playerSector = sector;
    return this._key(sector.sx, sector.sy);
  }

  _updateBodiesNearby(dt) {
    if (!(dt > 0)) return;
    const drag = this.config.physics.drag.ordinary;
    const limit = this.config.physics.speedLimits.ordinary;
    for (const record of this.records.values()) {
      if (record.state !== 'nearby' || !record.loaded) continue;
      for (const body of record.bodies.values()) {
        if (!body.active) continue;
        const damping = Math.exp(-drag * dt);
        body.vx *= damping;
        body.vy *= damping;
        const speed = Math.hypot(body.vx, body.vy);
        if (speed > limit && speed > 0) {
          const scale = limit / speed;
          body.vx *= scale;
          body.vy *= scale;
        }
        body.x += body.vx * dt;
        body.y += body.vy * dt;
        body.age += dt;
      }
    }
  }

  _spawnRegeneratedBody(record) {
    const config = this.config;
    const sim = this.sim;
    const generation = config.world.generation;
    // Deterministic counter-based RNG; the counter is persisted with the
    // sector, so regeneration does not depend on wall time or frame rate.
    const attempt = record.spawnCounter;
    record.spawnCounter += 1;
    const rng = mulberry32(hashString(`${record.seed}|regen|${attempt}`));
    const spawnTier = rng() < 0.82 ? 'micro' : 'tiny';
    const mass = sampleTierMass(spawnTier, rng, this.referenceMass, config);
    const radius = radiusForMass(mass, config.physics.density);
    const baseX = record.sx * this.sectorSize;
    const baseY = record.sy * this.sectorSize;
    const player = sim.player;
    let position = null;
    for (let tries = 0; tries < 24; tries += 1) {
      const x = randomRange(rng, radius, this.sectorSize - radius);
      const y = randomRange(rng, radius, this.sectorSize - radius);
      const gx = baseX + x;
      const gy = baseY + y;
      if (
        player &&
        Math.hypot(gx - (player.x + sim.originX), gy - (player.y + sim.originY)) <
          player.radius + radius + 90
      ) {
        continue;
      }
      let overlaps = false;
      for (const other of record.bodies.values()) {
        if (!other.active) continue;
        const ox = other.x + sim.originX;
        const oy = other.y + sim.originY;
        const gap = other.radius + radius + generation.separation;
        const dx = gx - ox;
        const dy = gy - oy;
        if (dx * dx + dy * dy < gap * gap) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      position = { x, y };
      break;
    }
    if (!position) return null;

    const state = {
      sourceId: `${record.sx}:${record.sy}:r${attempt}`,
      spawned: true,
      relX: position.x,
      relY: position.y,
      vx: 0,
      vy: 0,
      mass,
      colorIndex: randomInt(rng, 0, 4),
      role: 'drift',
      seed: rng(),
      tier: spawnTier,
    };
    const heading = rng() * TAU;
    const speeds = generation.driftSpeeds[spawnTier] ?? generation.driftSpeeds.micro;
    const speed = randomRange(rng, speeds[0], speeds[1]) * generation.driftScale;
    state.vx = Math.cos(heading) * speed;
    state.vy = Math.sin(heading) * speed;
    const body = this._descriptorToBody(record, state, record.state);
    this._markModified(record);
    this._recomputeSummary(record);
    this.stats.regenerated += 1;
    return body;
  }

  _regenerate(records, simDt, budget) {
    if (!(simDt > 0) || budget <= 0) return budget;
    const regen = this.world.regeneration;
    const interval = regen.interval;
    let remaining = budget;
    for (const record of records) {
      if (remaining <= 0) break;
      if (!record.loaded || record.state === 'distant') continue;
      if (!(record.baselineMass > 0) || !(record.baselineCount > 0)) continue;
      record.regenClock = (record.regenClock ?? interval) - simDt;
      if (record.regenClock > 0) continue;
      record.regenClock = interval;

      const live = this._recomputeSummary(record);
      const countLimit = Math.ceil(record.baselineCount * regen.countSlack);
      const underCount = live.count < countLimit;
      const underMass = live.mass < record.baselineMass * 0.995;
      if (!underCount && !underMass) continue;

      const rate = record.state === 'active'
        ? regen.rate
        : regen.rate * regen.nearRateScale;
      const deficit = clamp01(1 - live.mass / Math.max(record.baselineMass, 1e-9));
      record.production += simDt * record.baselineMass * rate * (0.35 + 0.65 * deficit);
      record.production = Math.min(record.production, record.baselineMass * regen.budgetFraction);

      while (remaining > 0 && live.count < countLimit && record.production >= regen.minSpawnMass) {
        const before = record.production;
        const body = this._spawnRegeneratedBody(record);
        if (!body) break;
        record.production = Math.max(0, record.production - body.mass);
        if (record.production >= before - 1e-9) break;
        remaining -= 1;
        live.count += 1;
        live.mass += body.mass;
      }
    }
    return remaining;
  }

  _priorityFor(sx, sy, playerSector, player) {
    const centerX = (sx + 0.5) * this.sectorSize;
    const centerY = (sy + 0.5) * this.sectorSize;
    const playerGlobalX = player.x + this.sim.originX;
    const playerGlobalY = player.y + this.sim.originY;
    const dx = centerX - playerGlobalX;
    const dy = centerY - playerGlobalY;
    const distance = Math.hypot(dx, dy);
    const speed = Math.hypot(player.vx, player.vy);
    if (speed < 0.05) return distance;
    const ahead = (dx * player.vx + dy * player.vy) / speed;
    return distance - ahead * 0.9;
  }

  /**
   * Reconcile the active simulation bubble with the player's current sector.
   */
  update({
    simDt = 0,
    viewWidth = this.sim.viewport?.width ?? this.config.camera.baseWidth,
    viewHeight = this.sim.viewport?.height ?? this.config.camera.baseHeight,
    immediate = false,
  } = {}) {
    const sim = this.sim;
    const player = sim.player;
    if (!player) return;
    // The physics bubble follows the player's actual body, not the camera
    // viewport. A wide window or a zoomed-out camera must not silently turn
    // into 25-49 fully simulated sectors: visually distant life is handled by
    // the nearby ring and by resolution LOD instead. The bubble only grows
    // when the player's own radius genuinely starts spanning sectors.
    const playerRadiusSectors = Math.floor(player.radius / this.sectorSize);
    const activeRadius = clamp(
      this.world.activeRadius + playerRadiusSectors,
      this.world.activeRadius,
      this.world.maxActiveRadius,
    );
    // Render streaming follows the view so the entire screen has real
    // planets; only the smaller active bubble runs full physics. The nearby
    // ring is capped so memory stays bounded at extreme zoom.
    const viewSectorRadius = Math.ceil(
      Math.max(viewWidth, viewHeight) * 0.5 / this.sectorSize,
    );
    const minimumNearRadius = activeRadius + this.world.nearExtraRadius;
    const nearRadius = clamp(
      Math.max(minimumNearRadius, viewSectorRadius),
      minimumNearRadius,
      this.world.maxNearRadius,
    );
    const playerKey = this._playerSectorKey();
    const playerSector = this.playerSector;

    const desiredActive = new Set();
    const desiredNear = new Set();
    for (let oy = -nearRadius; oy <= nearRadius; oy += 1) {
      for (let ox = -nearRadius; ox <= nearRadius; ox += 1) {
        const sx = playerSector.sx + ox;
        const sy = playerSector.sy + oy;
        const key = this._key(sx, sy);
        desiredNear.add(key);
        if (Math.abs(ox) <= activeRadius && Math.abs(oy) <= activeRadius) {
          desiredActive.add(key);
        }
      }
    }
    this.desiredKeys = desiredNear;

    // Active sectors are always synchronously instantiated. They are few, and
    // this is what prevents a visible pop when the player crosses a boundary.
    for (const key of desiredActive) {
      const { sx, sy } = this._parseKey(key);
      let record = this.records.get(key);
      if (!record) {
        const pending = this._hydrateIfNeeded(key, sx, sy);
        if (pending) continue;
        record = this.records.get(key);
        if (!record) record = this._createRecord(sx, sy);
      }
      if (!record.loaded) {
        this._setLod(record, 'active');
        this._populate(record, 'active');
      } else {
        this._setLod(record, 'active');
      }
    }
    this.activeKeys.clear();
    for (const key of desiredActive) {
      const record = this.records.get(key);
      if (record?.loaded) this.activeKeys.add(key);
    }

    // Nearby sectors are retained at a cheaper simulation level. This is also
    // the pre-generation ring: crossing into one is an instant LOD promotion.
    const candidates = [];
    for (const key of desiredNear) {
      if (desiredActive.has(key)) continue;
      const { sx, sy } = this._parseKey(key);
      let record = this.records.get(key);
      if (!record) {
        if (this._hydrateIfNeeded(key, sx, sy)) continue;
        record = this.records.get(key);
        if (!record) {
          candidates.push({
            key,
            sx,
            sy,
            priority: this._priorityFor(sx, sy, playerSector, player),
            missing: true,
          });
          continue;
        }
      }
      if (record.loaded) {
        // Never freeze an in-progress absorption bond just because the
        // player drifted out of the preferred active radius. The sector
        // remains active until the meal resolves, then unloads normally.
        if (!(record.state === 'active' && this._recordHasLinks(record))) {
          this._setLod(record, 'nearby');
        }
      } else {
        candidates.push({
          key,
          sx,
          sy,
          priority: this._priorityFor(sx, sy, playerSector, player),
        });
      }
    }
    candidates.sort((a, b) => a.priority - b.priority);
    const loadBudget = immediate
      ? candidates.length
      : Math.min(12, Math.max(1, Math.ceil(nearRadius * 2)));
    let loadedNow = 0;
    for (const candidate of candidates) {
      if (loadedNow >= loadBudget) break;
      const record = this.records.get(candidate.key) ?? this._createRecord(candidate.sx, candidate.sy);
      if (record.loaded) continue;
      this._populate(record, 'nearby');
      loadedNow += 1;
    }

    // Unload anything that left the nearby ring. A sector with an in-progress
    // absorption bond stays resident until the bond resolves.
    for (const record of [...this.records.values()]) {
      if (!record.loaded || desiredNear.has(record.key)) continue;
      this._unloadRecord(record);
    }

    // Reduced-frequency nearby integration: pure drift, no collisions or AI.
    if (simDt > 0) {
      this._nearAccumulator += simDt;
      const step = 0.5;
      if (this._nearAccumulator >= step) {
        this._updateBodiesNearby(this._nearAccumulator);
        this._nearAccumulator = 0;
      }
    }

    const resident = [];
    for (const record of this.records.values()) {
      if (!record.loaded || record.state === 'distant') continue;
      resident.push(record);
    }
    this._regenerate(
      resident,
      simDt,
      immediate ? 0 : this.world.regeneration.maxSpawnsPerUpdate,
    );

    this.activeKeys.clear();
    let activeBodies = 0;
    let nearbyBodies = 0;
    for (const record of this.records.values()) {
      if (!record.loaded) continue;
      if (record.state === 'active') {
        this.activeKeys.add(record.key);
        activeBodies += record.bodies.size;
      } else if (record.state === 'nearby') {
        nearbyBodies += record.bodies.size;
      }
    }
    this.stats.activeBodies = activeBodies;
    this.stats.nearbyBodies = nearbyBodies;
    this._seedInitialRegenClocks();
    this._pruneRecords();
  }

  _parseKey(key) {
    const comma = key.indexOf(',');
    return {
      sx: Math.trunc(Number(key.slice(0, comma))),
      sy: Math.trunc(Number(key.slice(comma + 1))),
    };
  }

  _serializeRecord(record, { snapshot = false } = {}) {
    const overrides = snapshot && record.loaded
      ? this._captureOverrides(record)
      : record.overrides;
    return {
      version: 1,
      sx: record.sx,
      sy: record.sy,
      seed: record.seed,
      removed: [...record.removed],
      overrides: [...overrides.values()],
      baselineCount: record.baselineCount,
      baselineMass: record.baselineMass,
      spawnCounter: record.spawnCounter,
      production: record.production,
      summary: { ...record.summary },
      modified: record.modified,
    };
  }

  collectSaveBatch() {
    const entries = [];
    const dirty = [...this.records.values()]
      .filter((record) => record.dirty)
      .sort((a, b) => b.lastSeen - a.lastSeen);
    for (const record of dirty) {
      if (entries.length >= this.world.persistence.maxSectorsPerSave) break;
      if (!record.modified && record.removed.size === 0 && record.summary.count === 0) continue;
      entries.push({
        key: record.key,
        version: record.version,
        record: this._serializeRecord(record, { snapshot: true }),
      });
    }
    return entries;
  }

  acknowledgeSaved(entries) {
    for (const entry of entries) {
      const record = this.records.get(entry.key);
      if (record && record.version === entry.version) record.dirty = false;
    }
  }

  _pruneRecords() {
    const max = this.world.maxResidentRecords;
    if (this.records.size <= max) return;
    const candidates = [...this.records.values()]
      .filter(
        (record) =>
          !record.loaded && record.state === 'distant' && !this.desiredKeys.has(record.key),
      )
      .sort((a, b) => a.lastSeen - b.lastSeen);
    for (const record of candidates) {
      if (this.records.size <= max) break;
      if (record.modified || record.dirty) {
        if (typeof this.onEvict !== 'function') continue;
        const serialized = this._serializeRecord(record);
        this.persistedKeys.add(record.key);
        this._rememberEvicted(record.key, serialized);
        try {
          this.onEvict(serialized);
        } catch {
          continue;
        }
      }
      this.records.delete(record.key);
      this.stats.evicted += 1;
    }
  }

  noteBodyRemoved(body) {
    if (!body || !body.sectorKey) return;
    const record = this.records.get(body.sectorKey);
    if (!record) return;
    record.bodies.delete(body.sourceId);
    record.overrides.delete(body.sourceId);
    record.removed.add(body.sourceId);
    record.modified = true;
    record.dirty = true;
    record.version += 1;
    if (record.loaded) this._recomputeSummary(record);
    else {
      record.summary.count = Math.max(0, record.summary.count - 1);
      record.summary.mass = Math.max(0, record.summary.mass - (body.mass ?? 0));
    }
  }

  noteAbsorptionStart(predator, victim) {
    for (const body of [predator, victim]) {
      if (!body?.sectorKey) continue;
      const record = this.records.get(body.sectorKey);
      if (!record) continue;
      record.modified = true;
      record.dirty = true;
      record.version += 1;
    }
  }

  getHudState() {
    const player = this.sim.player;
    if (!player) {
      return {
        sectorX: 0,
        sectorY: 0,
        sectorDensity: 0,
        activeBodies: 0,
        nearbyBodies: 0,
        sectorsGenerated: this.stats.generatedSectors,
      };
    }
    const gx = player.x + this.sim.originX;
    const gy = player.y + this.sim.originY;
    const sector = sectorForGlobal(gx, gy, this.sectorSize);
    const record = this.records.get(this._key(sector.sx, sector.sy));
    const density = record && record.baselineMass > 0
      ? clamp01(record.summary.mass / record.baselineMass)
      : 0;
    return {
      sectorX: sector.sx,
      sectorY: sector.sy,
      sectorDensity: density,
      activeBodies: this.stats.activeBodies,
      nearbyBodies: this.stats.nearbyBodies,
      sectorsGenerated: this.stats.generatedSectors,
      sectorBodies: record?.summary.count ?? 0,
    };
  }

  _macroAggregates(globalRect, zoom) {
    const width = globalRect.right - globalRect.left;
    const height = globalRect.bottom - globalRect.top;
    const sectorCount = (width / this.sectorSize) * (height / this.sectorSize);
    let factor = 2;
    while (
      factor < 512 &&
      (width / (this.sectorSize * factor)) * (height / (this.sectorSize * factor)) > 180
    ) {
      factor *= 2;
    }
    const cell = this.sectorSize * factor;
    const minX = Math.floor(globalRect.left / cell);
    const maxX = Math.floor(globalRect.right / cell);
    const minY = Math.floor(globalRect.top / cell);
    const maxY = Math.floor(globalRect.bottom / cell);
    const aggregates = [];
    for (let my = minY; my <= maxY; my += 1) {
      for (let mx = minX; mx <= maxX; mx += 1) {
        const rng = mulberry32(hashString(`${this.runSeed}|macro|${mx}|${my}|${factor}`));
        const blobs = randomInt(rng, 2, 4);
        for (let i = 0; i < blobs; i += 1) {
          const gx = (mx + rng()) * cell;
          const gy = (my + rng()) * cell;
          aggregates.push({
            x: gx - this.sim.originX,
            y: gy - this.sim.originY,
            radius: cell * randomRange(rng, 0.045, 0.12),
            count: randomInt(rng, 24, 140),
            colorIndex: randomInt(rng, 0, 4),
            alpha: 0.32,
          });
        }
      }
    }
    return aggregates.slice(0, this.world.render.aggregateLimit);
  }

  /**
   * Render-only LOD. At extreme zoom it uses deterministic macro blobs rather
   * than scanning millions of logical sectors; those blobs never enter the
   * physics simulation, collision index or mass economy.
   */
  getVisualAggregates(viewRect, zoom) {
    const originX = this.sim.originX;
    const originY = this.sim.originY;
    const globalRect = {
      left: viewRect.left + originX,
      right: viewRect.right + originX,
      top: viewRect.top + originY,
      bottom: viewRect.bottom + originY,
    };
    const minSx = Math.floor(globalRect.left / this.sectorSize);
    const maxSx = Math.ceil(globalRect.right / this.sectorSize);
    const minSy = Math.floor(globalRect.top / this.sectorSize);
    const maxSy = Math.ceil(globalRect.bottom / this.sectorSize);
    const sectorCount = (maxSx - minSx + 1) * (maxSy - minSy + 1);
    if (!Number.isFinite(sectorCount) || sectorCount > this.world.render.aggregateSectorBudget) {
      return this._macroAggregates(globalRect, zoom);
    }

    const threshold = this.world.render.aggregateZoom;
    const aggregates = [];
    for (let sy = minSy; sy <= maxSy; sy += 1) {
      for (let sx = minSx; sx <= maxSx; sx += 1) {
        const record = this.records.get(this._key(sx, sy));
        if (record?.loaded && zoom >= threshold) continue;
        const plan = this._planFor(sx, sy);
        for (const cluster of plan.clusters) {
          const x = sx * this.sectorSize + cluster.centerX - originX;
          const y = sy * this.sectorSize + cluster.centerY - originY;
          if (
            x + cluster.radius < viewRect.left - 200 ||
            x - cluster.radius > viewRect.right + 200 ||
            y + cluster.radius < viewRect.top - 200 ||
            y - cluster.radius > viewRect.bottom + 200
          ) {
            continue;
          }
          const count = cluster.members.length;
          aggregates.push({
            x,
            y,
            radius: cluster.radius,
            count,
            colorIndex: cluster.colorIndex,
            alpha: 0.22 + Math.min(0.28, Math.log2(count + 1) * 0.06),
          });
        }
      }
    }
    aggregates.sort((a, b) => b.count - a.count);
    return aggregates.slice(0, this.world.render.aggregateLimit);
  }

  get debugState() {
    return {
      activeKeys: [...this.activeKeys],
      loadedKeys: [...this.loadedKeys],
      recordCount: this.records.size,
      persistedKeys: this.persistedKeys.size,
      stats: { ...this.stats },
    };
  }
}
