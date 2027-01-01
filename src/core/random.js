/** Small deterministic PRNG helpers shared by level placement and Zen ecology. */

export function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomRange(rng, min, max) {
  return min + (max - min) * rng();
}

export function randomInt(rng, min, maxInclusive) {
  return Math.floor(min + (maxInclusive - min + 1) * rng());
}

export function randomLogRange(rng, min, max) {
  const safeMin = Math.max(min, 1e-6);
  const safeMax = Math.max(max, safeMin);
  return Math.exp(Math.log(safeMin) + (Math.log(safeMax) - Math.log(safeMin)) * rng());
}

export function pick(rng, values) {
  return values[Math.floor(rng() * values.length) % values.length];
}

export function shuffle(rng, values) {
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}
