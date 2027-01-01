/**
 * Uniform-grid broad phase for circle collision queries.
 *
 * Normal bodies live in the grid. Bodies with a radius larger than
 * largeFactor cells are kept in a separate list and checked against the
 * active set directly. That single split is what keeps a colossal organism
 * from turning every small neighbour into a huge grid query.
 */
export class SpatialHash {
  constructor(cellSize = 128, { largeFactor = 4 } = {}) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
    this.largeFactor = largeFactor;
    this.largeThreshold = cellSize * largeFactor;
    this.cells = new Map();
    this.smallBodies = [];
    this.largeBodies = [];
    this.maxRadius = 0;
    this.bodyCount = 0;
  }

  clear() {
    this.cells.clear();
    this.smallBodies.length = 0;
    this.largeBodies.length = 0;
    this.maxRadius = 0;
    this.bodyCount = 0;
  }

  _key(cx, cy) {
    // String keys remain exact for arbitrarily large local coordinates and
    // for negative cells; this is not a hot path when bodies are orbiting a
    // rebased floating origin.
    return `${cx},${cy}`;
  }

  insert(body) {
    if (!body.active) return;
    this.bodyCount += 1;
    if (!Number.isFinite(body.radius) || body.radius > this.largeThreshold) {
      this.largeBodies.push(body);
      return;
    }
    const cx = Math.floor(body.x * this.invCellSize);
    const cy = Math.floor(body.y * this.invCellSize);
    const key = this._key(cx, cy);
    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [];
      this.cells.set(key, bucket);
    }
    bucket.push(body);
    this.smallBodies.push(body);
    if (body.radius > this.maxRadius) this.maxRadius = body.radius;
  }

  rebuild(bodies) {
    this.clear();
    for (const body of bodies) this.insert(body);
  }

  /**
   * Visit every pair of overlapping circles exactly once.
   * The callback receives (a, b) with no guarantee about a.id < b.id.
   */
  forEachOverlappingPair(_bodies, callback) {
    const cellSize = this.cellSize;

    // Small ↔ small pairs: one grid bucket walk per body, with an id filter
    // so each pair is considered exactly once.
    for (const body of this.smallBodies) {
      if (!body.active) continue;
      const searchRadius = body.radius + this.maxRadius;
      const range = Math.ceil(searchRadius * this.invCellSize);
      const cx = Math.floor(body.x * this.invCellSize);
      const cy = Math.floor(body.y * this.invCellSize);

      for (let oy = -range; oy <= range; oy += 1) {
        for (let ox = -range; ox <= range; ox += 1) {
          const bucket = this.cells.get(this._key(cx + ox, cy + oy));
          if (!bucket) continue;
          for (const other of bucket) {
            if (other.id <= body.id || !other.active) continue;
            const dx = other.x - body.x;
            const dy = other.y - body.y;
            const reach = body.radius + other.radius;
            if (dx * dx + dy * dy <= reach * reach) callback(body, other);
          }
        }
      }
    }

    // Large ↔ everything pairs. Large-small pairs are visited only here;
    // large-large pairs use the id filter to stay single-visit.
    for (const large of this.largeBodies) {
      if (!large.active) continue;
      for (const other of this.smallBodies) {
        if (!other.active) continue;
        const dx = other.x - large.x;
        const dy = other.y - large.y;
        const reach = large.radius + other.radius;
        if (dx * dx + dy * dy <= reach * reach) callback(large, other);
      }
      for (const other of this.largeBodies) {
        if (!other.active || other.id <= large.id) continue;
        const dx = other.x - large.x;
        const dy = other.y - large.y;
        const reach = large.radius + other.radius;
        if (dx * dx + dy * dy <= reach * reach) callback(large, other);
      }
    }
  }
}
