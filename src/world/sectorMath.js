import { hashString } from '../core/random.js';

/**
 * Integer sector coordinates are the canonical long-lived world position of a
 * generated region. Physics runs in local coordinates and is periodically
 * rebased, so these integers may grow indefinitely without disturbing the
 * precision of nearby collisions.
 */
export function sectorIndexFor(globalCoordinate, sectorSize) {
  return Math.floor(globalCoordinate / sectorSize);
}

export function sectorForGlobal(x, y, sectorSize) {
  return {
    sx: sectorIndexFor(x, sectorSize),
    sy: sectorIndexFor(y, sectorSize),
  };
}

export function sectorKey(sx, sy) {
  return `${sx},${sy}`;
}

export function parseSectorKey(key) {
  const comma = String(key).indexOf(',');
  if (comma < 0) return null;
  const sx = Number(key.slice(0, comma));
  const sy = Number(key.slice(comma + 1));
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
  return { sx: Math.trunc(sx), sy: Math.trunc(sy) };
}

/**
 * A sector seed depends only on the run seed and integer sector coordinates.
 * Large coordinates are hashed as text, which is deterministic and avoids the
 * 32-bit truncation that a pair of bitwise mixes would introduce.
 */
export function sectorSeedFor(runSeed, sx, sy) {
  return hashString(`phosma|${runSeed >>> 0}|${sx}|${sy}`) >>> 0;
}

export function sectorSeedTag(seed) {
  return (seed >>> 0).toString(36);
}

export function globalFromSector(sx, sy, sectorSize) {
  return {
    x: sx * sectorSize,
    y: sy * sectorSize,
  };
}

export function isSectorLoaded(x, y, sector, sectorSize, radiusSectors) {
  if (!sector) return false;
  const csx = sectorIndexFor(x, sectorSize);
  const csy = sectorIndexFor(y, sectorSize);
  return Math.abs(csx - sector.sx) <= radiusSectors
    && Math.abs(csy - sector.sy) <= radiusSectors;
}
