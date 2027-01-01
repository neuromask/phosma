/**
 * Movement-economy probe for the player in an empty, non-absorbing world.
 * It measures physics only (no renderer, no input UI), using the real
 * Simulation/Physics stack and the game's actual ejection cooldown.
 *
 * Run: npm run probe:movement
 * Optional: PROBE_RELATIVE_SPEED=... node scripts/movement-probe.mjs --json
 */
import { GAME_CONFIG } from '../src/config/gameConfig.js';
import { Simulation } from '../src/core/Simulation.js';

const DT = 1 / 60;
const START_MASS = 20;
const WORLD = 200_000;
const VIEW_WIDTH = 1440 / GAME_CONFIG.camera.maxBaseZoom;
const THREE_SCREENS = VIEW_WIDTH * 3;
const relativeSpeedOverride = Number(process.env.PROBE_RELATIVE_SPEED);
const json = process.argv.includes('--json');

function makeSim(timeScale = 1) {
  const config = structuredClone(GAME_CONFIG);
  if (Number.isFinite(relativeSpeedOverride) && relativeSpeedOverride > 0) {
    config.ejection.relativeSpeed = relativeSpeedOverride;
  }
  const sim = new Simulation({
    world: { width: WORLD, height: WORLD },
    mode: 'test',
    seed: 0x51f7a11,
    config,
    allowAbsorption: false,
    timeScale,
  });
  sim.setTimeScaleImmediate(timeScale);
  sim.addBody({
    kind: 'player',
    role: 'phosma',
    x: WORLD / 2,
    y: WORLD / 2,
    vx: 0,
    vy: 0,
    mass: START_MASS,
    colorIndex: -1,
    seed: 1,
  });
  return sim;
}

// Recoil to +x: mass is ejected toward -x.
function input(sim, engaged = true) {
  const p = sim.player;
  return { engaged, aimX: p.x - 10_000, aimY: p.y, invertAim: false };
}

function coastSeconds(sim, seconds) {
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i += 1) sim.update(DT, input(sim, false));
}

function snapshot(sim, startX) {
  const p = sim.player;
  return {
    mass: Number(p.mass.toFixed(3)),
    massLostFraction: Number((1 - p.mass / START_MASS).toFixed(4)),
    speed: Number(p.speed.toFixed(3)),
    displacement: Number((p.x - startX).toFixed(2)),
    ejections: sim.stats.ejections,
    simSeconds: Number(sim.time.toFixed(2)),
    timeScale: sim.timeScale,
  };
}

function singlePulse() {
  const sim = makeSim(1);
  const p = sim.player;
  const startX = p.x;
  const particle = sim.ejectToward(p.x - 10_000, p.y);
  const q = particle.mass;
  const afterPulse = { ...snapshot(sim, startX), deltaV: Number(p.vx.toFixed(3)), ejectedMass: Number(q.toFixed(4)) };
  const xAfterPulse = p.x;
  coastSeconds(sim, 5);
  const after5s = { displacement: Number((p.x - xAfterPulse).toFixed(2)), speed: Number(p.speed.toFixed(3)) };
  coastSeconds(sim, 10);
  const after15s = { displacement: Number((p.x - xAfterPulse).toFixed(2)), speed: Number(p.speed.toFixed(3)) };
  return { afterPulse, coast5s: after5s, coast15s: after15s };
}

function pulseTrain(count = 5) {
  const sim = makeSim(1);
  const startX = sim.player.x;
  let frames = 0;
  while (sim.stats.ejections < count && frames < 6000) {
    sim.update(DT, input(sim, true));
    frames += 1;
  }
  const after = snapshot(sim, startX);
  const xAfterPulses = sim.player.x;
  coastSeconds(sim, 15);
  const afterCoast = {
    coastDistance15s: Number((sim.player.x - xAfterPulses).toFixed(2)),
    totalDisplacement15s: Number((sim.player.x - startX).toFixed(2)),
    speed: Number(sim.player.speed.toFixed(3)),
  };
  return { pulses: count, after, afterCoast };
}

function continuous(seconds, timeScale = 1) {
  const sim = makeSim(timeScale);
  const startX = sim.player.x;
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i += 1) sim.update(DT, input(sim, true));
  return snapshot(sim, startX);
}

function holdUntilThreeScreens(timeScale = 1, maxRealSeconds = 300) {
  const sim = makeSim(timeScale);
  const startX = sim.player.x;
  const frames = Math.round(maxRealSeconds / DT);
  let frame = 0;
  let reached = false;
  for (; frame < frames; frame += 1) {
    sim.update(DT, input(sim, true));
    if (sim.player.x - startX >= THREE_SCREENS) {
      reached = true;
      break;
    }
    if (sim.player.mass <= sim.config.ejection.minPlayerMass) break;
  }
  return { ...snapshot(sim, startX), reachedThreeScreens: reached, realSeconds: Number(((frame + 1) * DT).toFixed(2)), targetDistance: Number(THREE_SCREENS.toFixed(1)) };
}

function boostToCeilingThenCoast(timeScale = 1, maxCoastRealSeconds = 240) {
  const sim = makeSim(timeScale);
  const startX = sim.player.x;
  const ceiling = sim.playerSpeedLimit(sim.player);
  let frames = 0;
  while (sim.player.speed < ceiling - 0.2 && frames < 12000 && sim.player.mass > sim.config.ejection.minPlayerMass) {
    sim.update(DT, input(sim, true));
    frames += 1;
  }
  const afterBoost = snapshot(sim, startX);
  const xAfterBoost = sim.player.x;
  const coastFrames = Math.round(maxCoastRealSeconds / DT);
  let coasted = 0;
  let reached = sim.player.x - startX >= THREE_SCREENS;
  while (!reached && coasted < coastFrames) {
    sim.update(DT, input(sim, false));
    coasted += 1;
    if (sim.player.x - startX >= THREE_SCREENS) reached = true;
  }
  return {
    ...snapshot(sim, startX),
    reachedThreeScreens: reached,
    ceiling: Number(ceiling.toFixed(2)),
    afterBoost,
    boostDisplacement: Number((xAfterBoost - startX).toFixed(2)),
    coastDistance: Number((sim.player.x - xAfterBoost).toFixed(2)),
    realSeconds: Number(((frames + coasted) * DT).toFixed(2)),
  };
}

function bestPulseThenCoast(maxPulseCount = 50, maxRealSeconds = 120) {
  let best = null;
  for (let count = 1; count <= maxPulseCount; count += 1) {
    const sim = makeSim(1);
    const startX = sim.player.x;
    let frames = 0;
    while (sim.stats.ejections < count && frames < 12000 && sim.player.mass > sim.config.ejection.minPlayerMass) {
      sim.update(DT, input(sim, true));
      frames += 1;
    }
    if (sim.stats.ejections < count) break;
    const speed = sim.player.speed;
    const massFraction = 1 - sim.player.mass / START_MASS;
    const boostFrames = frames;
    let totalFrames = Math.round(maxRealSeconds / DT);
    let reached = false;
    for (let f = 0; f < totalFrames - boostFrames; f += 1) {
      sim.update(DT, input(sim, false));
      if (sim.player.x - startX >= THREE_SCREENS) {
        reached = true;
        totalFrames = boostFrames + f + 1;
        break;
      }
    }
    if (!reached) continue;
    const result = {
      pulses: count,
      massLostFraction: Number(massFraction.toFixed(4)),
      massLost: Number((START_MASS * massFraction).toFixed(3)),
      speedAfterBoost: Number(speed.toFixed(2)),
      boostRealSeconds: Number((boostFrames * DT).toFixed(2)),
      totalRealSeconds: Number((totalFrames * DT).toFixed(2)),
      speedAtArrival: Number(sim.player.speed.toFixed(2)),
      displacement: Number((sim.player.x - startX).toFixed(1)),
      reachedThreeScreens: true,
    };
    if (!best || result.massLost < best.massLost) best = result;
  }
  return best;
}

const result = {
  config: {
    relativeSpeed: relativeSpeedOverride > 0 ? relativeSpeedOverride : GAME_CONFIG.ejection.relativeSpeed,
    baseFraction: GAME_CONFIG.ejection.baseFraction,
    massExponent: GAME_CONFIG.ejection.massExponent,
    maxFraction: GAME_CONFIG.ejection.maxFraction,
    cooldown: GAME_CONFIG.ejection.cooldown,
    playerSpeedLimit: GAME_CONFIG.physics.speedLimits.player,
    speedLimitScalesWithMass: false,
    initialDriftScale: GAME_CONFIG.physics.initialDriftScale,
    dragPlayer: GAME_CONFIG.physics.drag.player,
    dragOrdinary: GAME_CONFIG.physics.drag.ordinary,
    timeScalePresets: GAME_CONFIG.timeScale.presets,
  },
  viewWidth: Number(VIEW_WIDTH.toFixed(2)),
  threeScreens: Number(THREE_SCREENS.toFixed(2)),
  singlePulse: singlePulse(),
  fivePulses: pulseTrain(5),
  continuous: {
    normal3s: continuous(3, 1),
    normal10s: continuous(10, 1),
    default3s: continuous(3, 0.5),
    default10s: continuous(10, 0.5),
  },
  threeScreensHold: {
    normal: holdUntilThreeScreens(1),
    default: holdUntilThreeScreens(0.5),
  },
  threeScreensBoostToCeilingThenCoast: {
    normal: boostToCeilingThenCoast(1),
    default: boostToCeilingThenCoast(0.5),
  },
  threeScreensBestCoastWithin120sNormalTime: bestPulseThenCoast(50, 120),
};

if (json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log('PHOSMA movement probe (empty world, no absorption)');
  console.log(`view width ${result.viewWidth}, three views ${result.threeScreens}`);
  console.log('config', result.config);
  console.log('single pulse', result.singlePulse);
  console.log('five pulses', result.fivePulses);
  console.log('continuous 3s/10s [normal, default]', result.continuous);
  console.log('hold until 3 screens [normal, default]', result.threeScreensHold);
  console.log('boost to ceiling then coast [normal, default]', result.threeScreensBoostToCeilingThenCoast);
  console.log('cheapest pulse+coast reaching 3 screens within 120s real @ normal', result.threeScreensBestCoastWithin120sNormalTime);
}
