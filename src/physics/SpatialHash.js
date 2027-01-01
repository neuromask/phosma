/**
 * Uniform-grid broad phase for circle collision queries.
 *
 * Bodies are stored in the single cell containing their centre. A query looks
 * through all cells that could contain a circle whose edge touches the query
 * body, using the largest radius currently in the grid as its search radius.
 */

const KEY_OFFSET = 32768;
const KEY_STRIDE = 65536;

export class SpatialHash {
  constructor(cellSize = 128) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
    this.cells = new Map();
    this.maxRadius = 0;
    this.bodyCount = 0;
  }

  clear() {
    this.cells.clear();
    this.maxRadius = 0;
    this.bodyCount = 0;
  }

  _key(cx, cy) {
    return (cx + KEY_OFFSET) * KEY_STRIDE + (cy + KEY_OFFSET);
  }

  insert(body) {
    if (!body.active) return;
    const cx = Math.floor(body.x * this.invCellSize);
    const cy = Math.floor(body.y * this.invCellSize);
    const key = this._key(cx, cy);
    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [];
      this.cells.set(key, bucket);
    }
    bucket.push(body);
    this.bodyCount += 1;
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
  forEachOverlappingPair(bodies, callback) {
    const cellSize = this.cellSize;
    for (const body of bodies) {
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
  }
}
