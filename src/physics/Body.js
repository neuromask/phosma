/**
 * A two-dimensional gameplay body. There is deliberately no z coordinate and
 * no dependency on the renderer in this module.
 */

export function radiusForMass(mass, density) {
  if (!Number.isFinite(mass) || mass <= 0) return 0;
  return Math.sqrt(mass / (Math.PI * density));
}

export function massForRadius(radius, density) {
  return Math.PI * density * radius * radius;
}

export class Body {
  constructor({
    id,
    kind = 'ordinary',
    role = 'wanderer',
    x,
    y,
    vx = 0,
    vy = 0,
    mass,
    density,
    colorIndex = 0,
    seed = 0,
    sourceId = null,
    sectorKey = null,
    sectorX = null,
    sectorY = null,
    tier = null,
    lod = 'active',
    spawned = false,
    referenceMass = null,
  }) {
    if (!Number.isFinite(id) || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new TypeError('Body requires a finite id and position.');
    }
    if (!Number.isFinite(mass) || mass <= 0) {
      throw new RangeError('Body mass must be a positive finite number.');
    }
    if (!Number.isFinite(density) || density <= 0) {
      throw new RangeError('Body density must be a positive finite number.');
    }

    this.id = id;
    this.kind = kind;
    this.role = role;
    this.isPlayer = kind === 'player';
    this.x = x;
    this.y = y;
    this.vx = Number.isFinite(vx) ? vx : 0;
    this.vy = Number.isFinite(vy) ? vy : 0;
    this.mass = mass;
    this.density = density;
    this.radius = radiusForMass(mass, density);
    this.colorIndex = colorIndex;
    this.seed = seed;
    this.sourceId = sourceId;
    this.sectorKey = sectorKey;
    this.sectorX = sectorX;
    this.sectorY = sectorY;
    this.tier = tier;
    // Simulation LOD is deliberately not a rendering hint. 'active' bodies
    // run full physics; 'nearby' bodies are retained at reduced frequency.
    this.lod = lod;
    this.spawned = spawned;
    this.referenceMass = referenceMass;
    this.active = true;
    this.age = 0;

    // A body can be the predator in several absorption bonds at once (a
    // feeding swarm), but can be the victim of only one larger predator.
    // That keeps every unit of transferred mass accounted for exactly once.
    this.absorbedById = null;
    this.absorbingVictimIds = [];
    this.absorbOriginalMass = 0;
    this.absorptionStartedAt = 0;
    this.absorbInitialRadius = 0;
    this.absorbFeedbackRatio = 0;
    this.absorbFeedbackEligible = false;
  }

  setMass(mass) {
    this.mass = Math.max(0, Number.isFinite(mass) ? mass : 0);
    this.radius = radiusForMass(this.mass, this.density);
  }

  get speed() {
    return Math.hypot(this.vx, this.vy);
  }

  get isLinked() {
    return this.absorbedById !== null || this.absorbingVictimIds.length > 0;
  }

  get isFeeding() {
    return this.absorbingVictimIds.length > 0;
  }

  /** First active prey id, kept as a read-only convenience for inspectors. */
  get absorbingVictimId() {
    return this.absorbingVictimIds[0] ?? null;
  }
}
