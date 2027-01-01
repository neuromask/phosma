/**
 * Mass-dependent movement rules shared by ejection, speed limits and HUD
 * readouts. These functions only return numbers; momentum transfer itself
 * stays in Simulation/Physics so every pulse conserves momentum exactly.
 */

export function ejectionMassFor(mass, referenceMass, ejection) {
  const reference = Math.max(1e-9, Number.isFinite(referenceMass) && referenceMass > 0
    ? referenceMass
    : mass);
  const ratio = Math.max(1e-9, mass / reference);
  const q0 = reference * ejection.baseFraction;
  const desired = q0 * Math.pow(ratio, ejection.massExponent);
  // The percentage cap means movement never eats an unbounded share of the
  // colony, while the absolute pulse keeps growing until that limit is met.
  return Math.min(ejection.maxFraction * mass, Math.max(ejection.minMass, desired));
}

export function playerSpeedLimitFor(body, referenceMass, physicsConfig) {
  const base = physicsConfig.speedLimits[body.kind] ?? physicsConfig.speedLimits.ordinary;
  if (body.kind !== 'player' || !(referenceMass > 0)) return base;
  const exponent = physicsConfig.playerSpeedScaleExponent ?? 0;
  // Never shrink below the base limit; above it the ceiling grows smoothly
  // with mass. Existing velocity is never increased when the ceiling grows.
  return base * Math.pow(Math.max(1, body.mass / referenceMass), exponent);
}
