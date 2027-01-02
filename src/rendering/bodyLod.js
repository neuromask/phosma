/**
 * Rendering visibility helper. It only decides whether a body is large enough
 * to render as a mesh; it never modifies mass, radius or simulation state.
 */
export function screenRadiusOf(body, zoom) {
  return Math.max(0, (body.radius ?? 0) * zoom);
}

// Internal shader animation is presented on a continuous log scale. A body at
// the player's current radius lands near the middle of the flow/core range;
// giants and colossals reach the richer end without a hard tier switch. The
// screen-radius term ensures extra detail is only paid for where it can be
// seen, even when the camera zooms far out over a huge organism.
const DETAIL_MIN_RELATIVE = 0.3;
const DETAIL_MAX_RELATIVE = 30;
const DETAIL_MIN_SCREEN = 24;
const DETAIL_MAX_SCREEN = 360;
const DETAIL_SIZE_WEIGHT = 0.35;
const DETAIL_SCREEN_WEIGHT = 0.65;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const logProgress = (value, min, max) =>
  clamp01(Math.log(Math.max(value, 1e-6) / min) / Math.log(max / min));
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/**
 * Returns the 0..1 complexity weight for a body's internal shader animation.
 * It combines the body's radius relative to the player's current radius with
 * its projected screen radius. Pure rendering: never writes simulation state.
 */
export function internalDetailOf(body, zoom, referenceRadius) {
  const radius = body.radius ?? 0;
  if (!(radius > 0) || !(zoom > 0) || !(referenceRadius > 0)) return 0;
  const sizeDetail = logProgress(
    radius / referenceRadius,
    DETAIL_MIN_RELATIVE,
    DETAIL_MAX_RELATIVE,
  );
  const screenDetail = logProgress(
    radius * zoom,
    DETAIL_MIN_SCREEN,
    DETAIL_MAX_SCREEN,
  );
  // Relative size alone must never buy shader detail for a body that is only
  // a few pixels wide; the richer path fades in with actual screen visibility.
  const screenGate = smoothstep(4, DETAIL_MIN_SCREEN, radius * zoom);
  return clamp01(
    sizeDetail * DETAIL_SIZE_WEIGHT * screenGate +
      screenDetail * DETAIL_SCREEN_WEIGHT,
  );
}
