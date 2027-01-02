import { hashString } from '../core/random.js';
import { GAME_CONFIG } from '../config/gameConfig.js';

/**
 * Deterministic planetary identity.
 *
 * Feature assignment is a pure rendering decision. It reads the stable world
 * identifiers that already exist on a body (its persisted sourceId and seed)
 * and never changes mass, radius, density, collision, AI or persistence. A
 * sector/body can be unloaded and recreated, saved and resumed, or rendered
 * after a browser refresh and still hash to the same primary feature.
 */

export const PLANET_FEATURE = Object.freeze({
  NONE: 0,
  RINGS: 1,
  STORM: 2,
  ATMOSPHERE: 3,
  BELTS: 5,
  OZONE: 6,
});

// IDs of the remaining features stay stable after the aurora and fissure
// variants were retired. No feature id is persisted, so this is purely for
// readable code.
export const PLANET_FEATURE_DEFINITIONS = Object.freeze([
  Object.freeze({ id: PLANET_FEATURE.RINGS, key: 'rings', weight: 20 }),
  Object.freeze({ id: PLANET_FEATURE.STORM, key: 'storm', weight: 20 }),
  Object.freeze({ id: PLANET_FEATURE.ATMOSPHERE, key: 'atmosphere', weight: 20 }),
  Object.freeze({ id: PLANET_FEATURE.BELTS, key: 'belts', weight: 20 }),
  Object.freeze({ id: PLANET_FEATURE.OZONE, key: 'ozone', weight: 20 }),
]);

export const PLANET_FEATURE_WEIGHTS = Object.freeze(
  Object.fromEntries(
    PLANET_FEATURE_DEFINITIONS.map((definition) => [definition.key, definition.weight]),
  ),
);

// Physical size classes from the world generator. The player never receives a
// feature, and ejected droplets keep their existing inexpensive shader path.
const ELIGIBLE_TIERS = new Set([
  'medium',
  'large',
  'huge',
  'giant',
  'colossal',
  'apex',
]);

// Structural scale of a feature, independent of the current player. Larger
// classes receive wider ring systems, larger storms and more band/ribbon
// layers. The values are continuous 0..1 weights, not hard switches.
const SIZE_BY_TIER = Object.freeze({
  medium: 0.34,
  large: 0.52,
  huge: 0.68,
  giant: 0.84,
  colossal: 0.95,
  apex: 1,
});

// The title-screen ambient field is generated without a persisted mass tier.
// Give its larger bodies the same identity path using a classification against
// the fixed world reference mass (never the player's current radius). Live
// campaign planets use their persisted tier and never take this fallback.
const FALLBACK_REFERENCE_MASS = GAME_CONFIG.world.referenceMass;
const SIZE_THRESHOLDS = Object.freeze([
  ['medium', GAME_CONFIG.massTiers.medium[0]],
  ['large', GAME_CONFIG.massTiers.large[0]],
  ['huge', GAME_CONFIG.massTiers.huge[0]],
  ['giant', GAME_CONFIG.massTiers.giant[0]],
  ['colossal', GAME_CONFIG.massTiers.colossal[0]],
  ['apex', GAME_CONFIG.world.generation.apex.minimumMass],
]);

// Feature detail fades in with projected screen radius. Below min the shader
// branch is skipped entirely; above full the feature is at its normal level.
// These are physical screen radii in CSS pixels, matching minSpherePixels.
const SCREEN_MIN = Object.freeze({
  rings: 12,
  storm: 20,
  atmosphere: 10,
  belts: 16,
  ozone: 12,
});

const SCREEN_FULL = Object.freeze({
  rings: 60,
  storm: 78,
  atmosphere: 56,
  belts: 70,
  ozone: 62,
});

export const BASE_SPHERE_EXTENT = GAME_CONFIG.rendering.sphereExtent;
export const RING_FEATURE_EXTENT = 3;
export const ATMOSPHERE_HALO_EXTENT = 2.3;
export const OZONE_HALO_EXTENT = 2.25;

const FEATURE_EXTENTS = Object.freeze({
  [PLANET_FEATURE.RINGS]: Object.freeze({
    extent: RING_FEATURE_EXTENT,
    haloExtent: BASE_SPHERE_EXTENT,
  }),
  [PLANET_FEATURE.ATMOSPHERE]: Object.freeze({
    extent: ATMOSPHERE_HALO_EXTENT,
    haloExtent: ATMOSPHERE_HALO_EXTENT,
  }),
  [PLANET_FEATURE.OZONE]: Object.freeze({
    extent: OZONE_HALO_EXTENT,
    haloExtent: OZONE_HALO_EXTENT,
  }),
});

const EMPTY_DISPLAY = Object.freeze({
  feature: PLANET_FEATURE.NONE,
  strength: 0,
  detail: 0,
  size: 0,
  seed: 0,
});

const clamp01 = (value) => Math.min(1, Math.max(0, value));
// Below this strength a feature contributes less than a couple of percent of
// colour, so the shader branch is skipped. This keeps the far-zoomed Universe
// from paying for hundreds of technically-active but imperceptible features.
const MIN_VISIBLE_STRENGTH = 0.02;
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const unitHash = (value) => (hashString(value) >>> 0) / 4294967296;

function effectiveTierOf(body) {
  if (ELIGIBLE_TIERS.has(body.tier)) return body.tier;
  if (body.tier) return null;
  if (!Number.isFinite(body.mass)) return null;
  const reference = Number.isFinite(body.referenceMass) && body.referenceMass > 0
    ? body.referenceMass
    : FALLBACK_REFERENCE_MASS;
  const ratio = body.mass / reference;
  for (let index = SIZE_THRESHOLDS.length - 1; index >= 0; index -= 1) {
    if (ratio >= SIZE_THRESHOLDS[index][1]) return SIZE_THRESHOLDS[index][0];
  }
  return null;
}

/**
 * Stable identity used by the feature hash. sourceId is the persisted sector
 * identity; seed is generated from the world seed and persisted with the body.
 * The fallback is only for bodies that have no sourceId at all; generated
 * planets always use the primary path.
 */
export function planetFeatureIdentity(body) {
  const seed = Number.isFinite(body?.seed) ? body.seed : 0;
  if (body?.sourceId !== null && body?.sourceId !== undefined) {
    return `id:${body.sourceId}|seed:${seed}`;
  }
  return `seed:${seed}|tier:${body?.tier ?? 'none'}|color:${body?.colorIndex ?? 0}`;
}

/**
 * Returns the immutable feature record for a medium-or-larger planet, or null
 * for the player, ejected mass, small organisms and sub-medium ambient bodies.
 * Exactly one primary feature is selected by the weighted roll.
 */
export function planetFeatureDataOf(body) {
  if (!body) return null;
  if (body.isPlayer || body.kind === 'player' || body.kind === 'ejected') return null;
  const tier = effectiveTierOf(body);
  if (!tier) return null;

  const identity = planetFeatureIdentity(body);
  const roll = unitHash(`planet-feature|${identity}`);
  let total = 0;
  for (const definition of PLANET_FEATURE_DEFINITIONS) total += definition.weight;
  let threshold = roll * total;
  let chosen = PLANET_FEATURE_DEFINITIONS[PLANET_FEATURE_DEFINITIONS.length - 1];
  for (const definition of PLANET_FEATURE_DEFINITIONS) {
    threshold -= definition.weight;
    if (threshold <= 0) {
      chosen = definition;
      break;
    }
  }

  return Object.freeze({
    feature: chosen.id,
    key: chosen.key,
    seed: unitHash(`planet-feature-seed|${identity}`),
    // A small deterministic expression range keeps some planets quieter while
    // others are genuinely impressive, even inside the same size class.
    expression: 0.8 + 0.2 * unitHash(`planet-feature-expression|${identity}`),
    size: SIZE_BY_TIER[tier] ?? 0,
  });
}

/**
 * Screen-size fade for the feature. The structural size is fixed by the
 * planet's physical class; this only controls how much of the effect is paid
 * for and how strongly it is drawn at the current camera zoom.
 */
export function featureDisplayOf(data, screenRadius) {
  if (!data) return EMPTY_DISPLAY;
  const min = SCREEN_MIN[data.key];
  const full = SCREEN_FULL[data.key];
  const gate = smoothstep(min, full, Math.max(0, screenRadius));
  if (gate <= 0.001) {
    return {
      ...EMPTY_DISPLAY,
      size: data.size,
      seed: data.seed,
    };
  }
  const strength = clamp01(gate * (0.42 + 0.58 * data.size) * data.expression);
  if (strength <= MIN_VISIBLE_STRENGTH) {
    return {
      ...EMPTY_DISPLAY,
      size: data.size,
      seed: data.seed,
    };
  }
  return {
    feature: data.feature,
    strength,
    detail: gate,
    size: data.size,
    seed: data.seed,
  };
}

/**
 * Extra quad/glow extent for a feature. The shader maps vUV into this extent;
 * SphereRenderer compensates mesh.scale so the opaque body keeps exactly the
 * same visual radius as before. Ring systems pay for a larger quad only when
 * they are actually drawn.
 */
export function featureExtentOf(feature) {
  return FEATURE_EXTENTS[feature] ?? {
    extent: BASE_SPHERE_EXTENT,
    haloExtent: BASE_SPHERE_EXTENT,
  };
}
