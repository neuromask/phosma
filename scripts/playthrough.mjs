/**
 * Balance check: a small pilot that only uses the same real input contract as
 * the player (aim point + held pointer, ejection cooldown, fixed-step physics)
 * plays the three Stage I chapters. It is intentionally not part of the game.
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
  const dangerRadius = player.radius * (1 + THRESHOLD);
  for (const body of sim.bodies.values()) {
    if (!body.active || body.isPlayer || body.kind === 'ejected') continue;
    if (body.radius < dangerRadius || body.isLinked) continue;
    const d = Math.hypot(body.x - player.x, body.y - player.y);
    if (d < distance) {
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
  // Measure clearance from the threat's surface, not its centre: a giant's
  // radius is hundreds of units and an old fixed 680 u centre distance would
  // trigger evasion only after its edge was already on top of the player.
  const threatGap = threatBody
    ? Math.hypot(threatBody.x - player.x, threatBody.y - player.y) -
      threatBody.radius -
      player.radius
    : Infinity;
  const evadeGap = 110 + (threatBody?.radius ?? 0) * 0.35;

  if (threatBody && threatGap < evadeGap) {
    // Run directly away from the nearest larger organism. A slight sideways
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
    const escapeSpeed = Math.min(92, 48 + Math.max(0, evadeGap - threatGap) * 0.11);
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
    const closing = Math.min(82, Math.max(4, (distance - contactBand) * 1.35));
    desiredVx = target.vx + (toX / distance) * closing;
    desiredVy = target.vy + (toY / distance) * closing;
    const desiredLength = Math.hypot(desiredVx, desiredVy);
    if (desiredLength > 94) {
      desiredVx = (desiredVx / desiredLength) * 94;
      desiredVy = (desiredVy / desiredLength) * 94;
    }
    wantThrust = true;
  } else {
    // Gentle search toward the field centre.
    const cx = sim.world.width * 0.5 - player.x;
    const cy = sim.world.height * 0.5 - player.y;
    const len = Math.max(1, Math.hypot(cx, cy));
    desiredVx = (cx / len) * 46;
    desiredVy = (cy / len) * 46;
    wantThrust = true;
  }

  // PD steering: thrust is produced by ejecting opposite the desired push.
  const errorX = desiredVx - player.vx;
  const errorY = desiredVy - player.vy;
  const errorLength = Math.hypot(errorX, errorY);
  // Deadband avoids wasting mass on tiny corrections: one pulse changes the
  // velocity by roughly six to seven u/s, so smaller errors are left to coast.
  if (errorLength < 15 || !wantThrust) {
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

export function flyLevel(levelIndex, { maxSimSeconds = 1200, quiet = false, trace = false } = {}) {
  const sim = createCampaignSimulation(levelIndex);
  // The pilot uses the legitimate fastest available flow setting.
  sim.setTimeScaleImmediate(1.0);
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
      sim.update(dt, { engaged: false, aimX: player.x, aimY: player.y, invertAim: false });
    } else {
      targetAge -= dt;
      if (!target || !target.active || targetAge <= 0 || target.isLinked) {
        target = chooseTarget(sim, player);
        // Keep a locked target for a few seconds: re-scoring every 1.2 s
        // made the pilot trim velocity constantly and waste fuel on large
        // stage-scale approaches.
        targetAge = 2.8;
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
