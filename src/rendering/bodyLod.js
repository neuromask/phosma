/**
 * Rendering visibility helper. It only decides whether a body is large enough
 * to render as a mesh; it never modifies mass, radius or simulation state.
 */
export function screenRadiusOf(body, zoom) {
  return Math.max(0, (body.radius ?? 0) * zoom);
}
