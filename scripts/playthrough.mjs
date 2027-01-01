/**
 * Balance check: a small pilot that only uses the same real input contract as
 * the player (aim point + held pointer, ejection cooldown, fixed-step physics)
 * plays the three campaign milestones in the infinite universe. It is
 * intentionally not part of the game and is not a calibrated completion test.
 *
 * Run: npm run test:balance
 */
import { GAME_CONFIG } from '../src/config/gameConfig.js';
import { CAMPAIGN_LEVELS } from '../src/config/levels.js';
import { createCampaignSimulation } from '../src/core/WorldFactory.js';

const THRESHOLD = GAME_CONFIG.physics.absorption.radiusAdvantage;

function nearestThreat(sim, player) {
  let nearest = null;
  let distance = Infinity;
  let nearestGap = Infinity;
  const dangerRadius = player.radius * (1 + THRESHOLD);
  for (const body of sim.bodies.values()) {
    if (!body.active || body.isPlayer || body.kind === 'ejected') continue;
    if (body.radius < dangerRadius) continue;
    const d = Math.hypot(body.x - player.x, body.y - player.y);
    const gap = d - body.radius - player.radius;
    if (gap < nearestGap) {
      nearestGap = gap;
      distance = d;
      nearest = body;
    }
  }
  return { body: nearest, distance };
}

function targetSafety(sim, candidate, player) {
  let safety = Infinity;
  const dangerRadius = player.radius * (1 + THRESHOLD);
  for (const body of sim.bodies.values()) {
    if (!body.active || body.isPlayer || body.kind === 'ejected') continue;
    if (body.radius < dangerRadius) continue;
    const toCandidate = Math.hypot(body.x - candidate.x, body.y - candidate.y);
    safety = Math.min(safety, toCandidate - body.radius);
  }
  return safety;
}

function chooseTarget(sim, player) {
  let best = null;
  let bestScore = Infinity;
  for (const body of sim.bodies.values()) {
    if (!body.active || body.isPlayer || body.id === player.id || body.isLinked) continue;
    if (body.radius > player.radius / (1 + THRESHOLD) - 0.01) continue;
    // Reclaiming droplets is legal, but chasing one's own exhaust is a poor
    // use of a pulse. The pilot keeps its fuel and hunts living prey instead.
    if (body.kind === 'ejected') continue;
    const distance = Math.hypot(body.x - player.x, body.y - player.y);
    // Stage-scale worlds put the next tier thousands of units away. The pilot
    // may plan a longer trip; it still steers only through the ordinary input
    // contract (aim point + held pointer).
    if (distance > 9000) continue;
    const safety = targetSafety(sim, body, player);
    if (safety < 190 + body.radius) continue;
    // Chasing a crumb can cost more fuel than it yields. Value larger meals
    // strongly, so a trip is worthwhile, while distance still breaks ties.
    const score = distance - Math.min(body.mass, 5000) * 68;
    if (score < bestScore) {
      bestScore = score;
      best = body;
    }
  }
  return best;
}

function aimFor(sim, player, target, dt) {
  const speed = Math.hypot(player.vx, player.vy);
  let desiredVx = 0;
  let desiredVy = 0;
  let wantThrust = false;

  const threat = nearestThreat(sim, player);
  const threatBody = threat.body;
  const threatGap = threatBody
    ? Math.hypot(threatBody.x - player.x, threatBody.y - player.y) -
      threatBody.radius -
      player.radius
    : Infinity;
  const evadeGap = 150 + (threatBody?.radius ?? 0) * 0.55;

  if (threatBody && threatGap < evadeGap) {
    // Run directly away from the largest nearby threat. A slight sideways
    // component helps slip past bodies that drift on a similar line.
    const ax = player.x - threatBody.x;
    const ay = player.y - threatBody.y;
    const ad = Math.max(1, Math.hypot(ax, ay));
    const tangentX = -ay / ad;
    const tangentY = ax / ad;
    const swell = Math.min(1, 220 / ad);
    const dx = ax / ad + tangentX * swell * 0.22;
    const dy = ay / ad + tangentY * swell * 0.22;
    const len = Math.hypot(dx, dy) || 1;
    // Slow drift means evasive thrust should be proportionate, not a panic
    // burn: outrun the threat's own drift with a small margin.
    const escapeSpeed = Math.min(
      32,
      Math.max(12, Math.hypot(threatBody.vx, threatBody.vy) + 10),
    );
    desiredVx = (dx / len) * escapeSpeed;
    desiredVy = (dy / len) * escapeSpeed;
    wantThrust = true;
  } else if (target && target.active) {
    // Match the meal's drift and add a closing velocity. Larger Stage-I
    // targets have physical radii of 30–900 u, so steering for their centre
    // with a small proportional velocity made the pilot orbit instead of
    // reaching the absorption contact band. Pure pursuit with feed-forward
    // behaves the same way for every target scale.
    const toX = target.x - player.x;
    const toY = target.y - player.y;
    const distance = Math.max(1, Math.hypot(toX, toY));
    const contactBand = (player.radius + target.radius) * 0.62;
    // A closing burst is priced in ejected mass, so approach calmly. A nearby
    // meal should not cost a full-speed burn.
    const closing = Math.min(22, Math.max(2.5, (distance - contactBand) * 0.55));
    desiredVx = target.vx + (toX / distance) * closing;
    desiredVy = target.vy + (toY / distance) * closing;
    const desiredLength = Math.hypot(desiredVx, desiredVy);
    if (desiredLength > 34) {
      desiredVx = (desiredVx / desiredLength) * 34;
      desiredVy = (desiredVy / desiredLength) * 34;
    }
    wantThrust = true;
  } else {
    // Gentle search toward the field centre.
    const cx = sim.world.width * 0.5 - player.x;
    const cy = sim.world.height * 0.5 - player.y;
    const len = Math.max(1, Math.hypot(cx, cy));
    desiredVx = (cx / len) * 16;
    desiredVy = (cy / len) * 16;
    wantThrust = true;
  }

  // PD steering: thrust is produced by ejecting opposite the desired push.
  const errorX = desiredVx - player.vx;
  const errorY = desiredVy - player.vy;
  const errorLength = Math.hypot(errorX, errorY);
  // Deadband avoids wasting mass on tiny corrections. Derive it from the
  // starter pulse so the pilot stays meaningful if movement is rebalanced.
  const pulseRecoil =
    GAME_CONFIG.ejection.baseFraction * GAME_CONFIG.ejection.relativeSpeed;
  const deadband = Math.max(2.2, pulseRecoil * 2);
  if (errorLength < deadband || !wantThrust) {
    return { engaged: false, aimX: player.x + 200, aimY: player.y, invertAim: false };
  }

  const pushX = errorX / errorLength;
  const pushY = errorY / errorLength;
  // Normal mode: ejected mass flies to the aim point; the player recoils the
  // other way. Pointing opposite the desired acceleration gives that push.
  return {
    engaged: true,
    aimX: player.x - pushX * 320,
    aimY: player.y - pushY * 320,
    invertAim: false,
  };
}

export function flyLevel(
  levelIndex,
  {
    maxSimSeconds = 1200,
    quiet = false,
    trace = false,
    timeScale = GAME_CONFIG.timeScale.max,
    config = GAME_CONFIG,
  } = {},
) {
  const sim = createCampaignSimulation(levelIndex, { config });
  // The pilot uses the legitimate fastest available flow setting, which is
  // the accelerated control used for long inertial waits.
  sim.setTimeScaleImmediate(timeScale);
  const dt = 1 / 60;
  const maxFrames = Math.ceil(maxSimSeconds / dt);
  let target = null;
  let targetAge = 0;
  let stats = null;
  let nextTrace = 0;
  const traceStep = Number(process.env.PHOSMA_TRACE_STEP) || 12;
  let peakMass = 0;

  for (let frame = 0; frame < maxFrames; frame += 1) {
    const player = sim.player;
    if (!player) break;
    peakMass = Math.max(peakMass, player.mass);

    if (player.absorbingVictimIds.length > 0) {
      // A meal should not pin a calm pilot in place when a larger body is
      // already inside its evasion margin; the player can eject mid-bond.
      const danger = nearestThreat(sim, player);
      const gap = danger.body
        ? danger.distance - danger.body.radius - player.radius
        : Infinity;
      const evadeGap = 150 + (danger.body?.radius ?? 0) * 0.55;
      const input =
        danger.body && gap < evadeGap
          ? aimFor(sim, player, null, dt)
          : { engaged: false, aimX: player.x, aimY: player.y, invertAim: false };
      sim.update(dt, input);
    } else {
      targetAge -= dt;
      if (!target || !target.active || targetAge <= 0 || target.isLinked) {
        target = chooseTarget(sim, player);
        // Calm, mass-priced approaches take longer than the old fast flights.
        // Re-scoring every few seconds made the pilot abandon a meal mid-course
        // and burn fuel changing direction.
        targetAge = 12;
      }
      const input = aimFor(sim, player, target, dt);
      sim.update(dt, input);
    }

    const events = sim.takeEvents();
    const playerBond = events.find(
      (event) => event.type === 'absorbStart' && event.predatorIsPlayer && event.mass > 0.5,
    );
    if (trace && playerBond) {
      const event = playerBond;
      console.log(
        `  [${sim.time.toFixed(1)}s] bond start: victim mass ${event.mass.toFixed(2)} ` +
          `(player predator ${event.predatorIsPlayer}); player ${player.mass.toFixed(2)} at ${player.x.toFixed(0)},${player.y.toFixed(0)}`,
      );
    }
    if (trace && sim.time >= nextTrace) {
      nextTrace += traceStep;
      const nearThreat = nearestThreat(sim, player);
      console.log(
        `  [${sim.time.toFixed(1)}s] mass ${player.mass.toFixed(2)} vel ${Math.hypot(player.vx, player.vy).toFixed(1)} ` +
          `target ${target ? `${target.id}:${target.mass.toFixed(2)} @${Math.hypot(target.x - player.x, target.y - player.y).toFixed(0)}` : 'none'} ` +
          `threat ${nearThreat.body ? `${nearThreat.body.id}:${nearThreat.body.mass.toFixed(0)} @${nearThreat.distance.toFixed(0)}` : 'none'} ` +
          `pos ${player.x.toFixed(0)},${player.y.toFixed(0)}`,
      );
    }
    if (sim.victory) {
      stats = {
        ok: true,
        level: levelIndex + 1,
        simSeconds: sim.time,
        realSeconds: (frame + 1) * dt,
        mass: player.mass,
        absorbed: sim.stats.absorbed,
        peakMass,
        ejections: sim.stats.ejections,
        deaths: 0,
      };
      break;
    }
    if (sim.playerDefeated) {
      stats = {
        ok: false,
        level: levelIndex + 1,
        reason: 'defeated',
        simSeconds: sim.time,
        realSeconds: (frame + 1) * dt,
        mass: 0,
        absorbed: sim.stats.absorbed,
        peakMass,
        ejections: sim.stats.ejections,
      };
      break;
    }
  }

  if (!stats) {
    stats = {
      ok: false,
      level: levelIndex + 1,
      reason: 'timeout',
      simSeconds: sim.time,
      realSeconds: maxSimSeconds,
      mass: sim.player?.mass ?? 0,
      absorbed: sim.stats.absorbed,
      peakMass,
      ejections: sim.stats.ejections,
    };
  }

  if (!quiet) {
    const name = CAMPAIGN_LEVELS[levelIndex].id;
    console.log(
      `${stats.ok ? 'PASS' : 'FAIL'} level ${stats.level} (${name}): ` +
        `sim ${stats.simSeconds.toFixed(1)} s, mass ${stats.mass.toFixed(1)}, ` +
        `absorbed ${stats.absorbed}, peak mass ${stats.peakMass.toFixed(1)}, ejections ${stats.ejections}` +
        (stats.reason ? `, reason ${stats.reason}` : ''),
    );
  }
  return stats;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/'))) {
  // The pilot is intentionally cautious and takes the long way around large
  // Stage-I organisms; chapter budgets just need to be generous enough.
  const limits = [480, 600, 1200];
  const results = [0, 1, 2].map((index) => flyLevel(index, { maxSimSeconds: limits[index] }));
  if (results.some((result) => !result.ok)) {
    process.exitCode = 1;
  }
}
