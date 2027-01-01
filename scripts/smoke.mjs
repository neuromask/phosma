/**
 * Concise end-to-end browser check for the PHOSMA Stage I build.
 *
 * Usage:
 *   npm run build
 *   npm run test:browser
 *
 * The script serves dist/ through Vite's preview API, launches the locally
 * installed Chrome/Edge with Playwright Core (no browser download required),
 * exercises the real UI, and saves review screenshots under artifacts/.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const artifacts = path.join(root, 'artifacts');
await mkdir(artifacts, { recursive: true });

function findBrowser() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

let server = null;
let browser = null;
const consoleErrors = [];
let baseUrl = process.env.PHOSMA_URL;

async function snap(page) {
  return page.evaluate(() => window.__PHOSMA_DEBUG__.snapshot());
}

async function waitForPhase(page, phase) {
  await page.waitForFunction(
    (wanted) => window.__PHOSMA_DEBUG__?.snapshot().phase === wanted,
    phase,
    { timeout: 15000 },
  );
}

async function waitForDebug(page) {
  await page.waitForFunction(() => Boolean(window.__PHOSMA_DEBUG__), null, {
    timeout: 20000,
  });
}

async function readTelemetry(page) {
  return page.evaluate(() => {
    const fields = {};
    document.querySelectorAll('.telemetry [data-tm]').forEach((element) => {
      if (element.classList.contains('telemetry__bar-fill')) return;
      fields[element.dataset.tm] = element.textContent.trim();
    });
    const panel = document.querySelector('.telemetry');
    return {
      ...fields,
      collapsed: panel?.classList.contains('is-collapsed') ?? null,
      nearRim: panel?.classList.contains('is-near-rim') ?? null,
    };
  });
}

async function averageLuminance(page, clip) {
  const png = await page.screenshot({ clip });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let total = 0;
    for (let i = 0; i < data.length; i += 4) total += data[i] + data[i + 1] + data[i + 2];
    return total / ((data.length / 4) * 3);
  }, png.toString('base64'));
}

function watch(page) {
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => {
    consoleErrors.push(`pageerror: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(`console: ${message.text()}`);
    }
  });
}

async function desktopJourney(page) {
  await page.goto(new URL('?debug=1', baseUrl).href, { waitUntil: 'load' });
  await waitForDebug(page);
  await waitForPhase(page, 'menu');

  let state = await snap(page);
  assert.equal(state.settings.language, 'en', 'fresh install defaults to English');
  assert.equal(state.sceneKind, 'ambient');
  assert.equal(state.bodyCount, 40, 'ambient menu field is alive');
  assert.equal(state.audio.ready, false, 'AudioContext waits for a user gesture');
  assert.equal(await page.title(), 'PHOSMA — A slow drift through living light.');
  const footerLinks = await page.locator('.menu__credits a').evaluateAll((links) =>
    links.map((link) => ({
      text: link.textContent.trim(),
      href: link.href,
      target: link.target,
      rel: link.rel,
    })),
  );
  assert.deepEqual(
    footerLinks.map((link) => link.href),
    ['https://github.com/neuromask/phosma', 'https://t.me/neuromask'],
    'menu footer links GitHub and the author',
  );
  assert.ok(footerLinks.every((link) => link.target === '_blank' && link.rel.includes('noopener')));
  assert.match(await page.locator('.menu__credits').innerText(), /© 2027/);
  assert.equal(
    await page.evaluate(
      () =>
        Array.isArray(window.dataLayer) &&
        window.dataLayer.some((entry) => entry && entry.event === 'gtm.js'),
    ),
    true,
    'GTM dataLayer and gtm.js bootstrap are present',
  );
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(artifacts, 'menu.png') });

  // Main menu -> campaign -> level selection
  await page.locator('[data-screen="menu"] [data-action="campaign"]').click();
  await page.waitForSelector('.screen--levels .level-card');
  await page.waitForFunction(
    () => window.__PHOSMA_DEBUG__.snapshot().audio.state === 'running',
  );
  assert.equal(await page.locator('.level-card__name').nth(0).textContent(), 'First Drift');
  assert.equal(await page.locator('.level-card__name').nth(1).textContent(), 'Inertia');
  assert.equal(await page.locator('.level-card__name').nth(2).textContent(), 'Predator and Prey');
  assert.deepEqual(
    await page.locator('.level-card').evaluateAll((cards) => cards.map((card) => card.disabled)),
    [false, true, true],
    'only the first campaign chapter starts unlocked',
  );
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(artifacts, 'levels.png') });

  await page.locator('.level-card[data-level="0"]').click();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(350);
  state = await snap(page);
  assert.equal(state.levelIndex, 0);
  assert.equal(state.world.width, 33000);
  assert.equal(state.bodyCount, 196);
  assert.equal(state.ordinaryCount, 195);
  assert.equal(state.player.mass, 20);
  assert.equal(state.targetMass, 260);
  assert.equal(state.timeScale, 0.5);
  assert.equal(state.ui.tutorialVisible, true);
  assert.equal(state.audio.state, 'running', 'audio starts only after interaction');
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(artifacts, 'gameplay.png') });

  // Live telemetry panel: real coordinates, mass and a working collapse toggle.
  let telemetry = await readTelemetry(page);
  assert.equal(telemetry.x, String(Math.round(state.player.x)).padStart(4, '0'));
  assert.equal(telemetry.y, String(Math.round(state.player.y)).padStart(4, '0'));
  assert.ok(Math.abs(Number(telemetry.mass.replace(',', '.')) - state.player.mass) < 0.11);
  assert.equal(telemetry.ecosystem, '195');
  assert.equal(telemetry.absorbed, '0');
  assert.equal(telemetry.collapsed, false);
  assert.equal(telemetry.nearRim, false);
  assert.equal(telemetry.droplets, '0');
  assert.equal(await page.locator('.telemetry [data-hud="mass"]').count(), 1, 'mass lives in telemetry');
  assert.equal(await page.locator('.telemetry [data-action="pause"]').count(), 1, 'pause lives in telemetry');
  assert.equal(await page.locator('.telemetry [data-action="faster"]').count(), 1, 'speed controls live in telemetry');
  assert.equal(await page.locator('.telemetry__map-canvas').count(), 1, 'sector map lives in telemetry');
  const mapStats = await page.locator('.telemetry__map-canvas').evaluate((canvas) => {
    const context = canvas.getContext('2d');
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let lit = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] > 0 && data[index] + data[index + 1] + data[index + 2] > 140) lit += 1;
    }
    return { width: canvas.width, height: canvas.height, lit };
  });
  assert.ok(mapStats.width > 100 && mapStats.height > 40, 'sector map canvas has a real backing size');
  assert.ok(mapStats.lit > 50, 'sector map draws the player marker, bodies and chart');
  assert.equal(
    await page.locator('.hud__top [data-hud="mass"]').count(),
    0,
    'the old top-right mass/control cluster is gone',
  );
  const dockedBox = await page.locator('.telemetry').boundingBox();
  assert.ok(dockedBox.x > 1000, 'telemetry is docked on the right');
  assert.ok(dockedBox.y < 40 && dockedBox.y >= 0, 'telemetry sits in the top-right corner');
  const expandedArrow = await page.locator('.telemetry__toggle svg').evaluate(
    (element) => getComputedStyle(element).transform,
  );
  assert.ok(expandedArrow.includes('-1'), 'expanded chevron points up: the action is to collapse upward');
  const initialRimFill = await page.locator('[data-tm="rim-bar"]').evaluate((element) => {
    const match = element.style.transform.match(/scaleX\(([^)]+)\)/);
    return match ? Number(match[1]) : 0;
  });
  assert.ok(
    initialRimFill > 0.09,
    'the rim gauge already has scale before the luminous edge enters view',
  );
  await page.locator('.telemetry__toggle').click();
  await page.waitForTimeout(600);
  assert.equal((await readTelemetry(page)).collapsed, true);
  assert.equal(
    await page.locator('.telemetry__body').evaluate((element) => getComputedStyle(element).opacity),
    '0',
  );
  const collapsedBox = await page.locator('.telemetry').boundingBox();
  assert.ok(collapsedBox.x > 1000, 'collapsed telemetry remains anchored at the right');
  assert.ok(collapsedBox.y <= dockedBox.y + 2, 'collapsed telemetry stays anchored at the top');
  assert.ok(collapsedBox.height < 60, 'the telemetry body retracts upward to a compact header');
  await page.waitForFunction(
    () => document.querySelector('.telemetry__drawer').getBoundingClientRect().height < 1,
    null,
    { timeout: 3000 },
  );
  const collapsedDrawerBox = await page.locator('.telemetry__drawer').boundingBox();
  assert.ok(collapsedDrawerBox.height < 1, 'no empty padding/gap remains below the collapsed header');
  const collapsedArrow = await page.locator('.telemetry__toggle svg').evaluate(
    (element) => getComputedStyle(element).transform,
  );
  assert.ok(!collapsedArrow.includes('-1'), 'collapsed chevron points down: the action is to expand');
  assert.equal(
    await page.locator('.telemetry__toggle').getAttribute('aria-expanded'),
    'false',
  );
  assert.equal(
    await page.locator('.telemetry .hud-pause').isVisible(),
    true,
    'pause remains reachable in the collapsed top-right bar',
  );
  assert.equal(
    await page.locator('.telemetry__mute').isVisible(),
    true,
    'sound mute remains reachable in the collapsed top-right bar',
  );
  await page.screenshot({ path: path.join(artifacts, 'telemetry-collapsed.png') });
  await page.locator('.telemetry__toggle').click();
  await page.waitForTimeout(600);
  assert.equal((await readTelemetry(page)).collapsed, false);
  assert.ok(
    (await page.locator('.telemetry').boundingBox()).height > 300,
    'expanding downward restores the full telemetry body',
  );
  assert.equal(
    await page.locator('.telemetry__toggle').getAttribute('aria-expanded'),
    'true',
  );
  assert.equal(
    await page.locator('.telemetry [data-hud="mute"]').count(),
    1,
    'sound mute lives in the telemetry header',
  );
  assert.equal(await page.locator('.telemetry__flow-title').textContent(), 'Flow');
  assert.match(
    (await page.locator('[data-hud="speed-wrap"]').getAttribute('title')) ?? '',
    /0\.50/,
    'the flow value has a descriptive title tooltip',
  );
  const expandedBody = await page.locator('.telemetry__body').evaluate((element) => ({
    overflowY: getComputedStyle(element).overflowY,
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  assert.ok(
    !['auto', 'scroll'].includes(expandedBody.overflowY),
    'telemetry body has no scroll container',
  );
  assert.ok(
    expandedBody.scrollHeight <= expandedBody.clientHeight + 1,
    'expanded telemetry content fits without an internal scrollbar',
  );
  assert.equal(
    await page.locator('.telemetry [data-hud="mute"]').getAttribute('aria-pressed'),
    'false',
  );
  await page.locator('.telemetry [data-hud="mute"]').click();
  await page.waitForTimeout(80);
  assert.equal((await snap(page)).settings.muted, true, 'the HUD mute button changes the saved setting');
  assert.equal(
    await page.locator('.telemetry [data-hud="mute"]').getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(
    await page.locator('.telemetry [data-hud="mute"]').getAttribute('aria-label'),
    'Unmute sound',
  );
  await page.locator('.telemetry [data-hud="mute"]').click();
  await page.waitForTimeout(80);
  assert.equal((await snap(page)).settings.muted, false, 'the HUD mute button can be toggled back');

  // Aim, click ejection and real-time release behaviour.
  await page.mouse.move(930, 535);
  await page.waitForTimeout(120);
  let before = await snap(page);
  assert.equal(before.ui.reticleVisible, true, 'aim reticle follows the pointer');
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
  await page.waitForTimeout(260);
  let after = await snap(page);
  assert.ok(after.stats.ejections >= 1, 'a click ejects mass');
  assert.ok(after.ejectedCount >= 1, 'ejected mass is a real body');
  assert.ok(after.player.mass < before.player.mass, 'ejection costs the player mass');
  assert.ok(
    after.player.vx < before.player.vx - 0.05 || after.player.vy < before.player.vy - 0.05,
    'the player recoils away from the pointer',
  );
  telemetry = await readTelemetry(page);
  assert.ok(
    Math.abs(Number(telemetry.x) - after.player.x) <= 8 &&
      Math.abs(Number(telemetry.y) - after.player.y) <= 8,
    'telemetry coordinates track the live player position',
  );
  assert.ok(
    Math.abs(Number(telemetry.speed.replace(',', '.')) - Math.hypot(after.player.vx, after.player.vy)) < 8,
    'telemetry speed tracks the live velocity',
  );
  const countAfterRelease = after.stats.ejections;
  await page.waitForTimeout(750);
  after = await snap(page);
  assert.equal(after.stats.ejections, countAfterRelease, 'release stops repeated ejection');

  // A short hold documents the richer jet, wake and transient pulse rings.
  await page.mouse.down();
  await page.waitForTimeout(780);
  await page.screenshot({ path: path.join(artifacts, 'ejection.png') });
  await page.mouse.up();
  await page.waitForTimeout(280);

  // Pause, inspect time slowing, and resume.
  await page.keyboard.press('p');
  await waitForPhase(page, 'paused');
  await page.waitForSelector('.dialog--pause');
  const pausedTime = (await snap(page)).time;
  await page.waitForTimeout(350);
  assert.equal((await snap(page)).time, pausedTime, 'simulation time is frozen while paused');

  await page.locator('.dialog--pause [data-action="settings"]').click();
  await page.waitForSelector('.dialog--settings');
  assert.equal((await snap(page)).ui.settingsOpen, true);

  await page.locator('#setting-masterVolume').evaluate((input) => {
    input.value = '0.35';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(
    () => Math.abs(window.__PHOSMA_DEBUG__.state.settings.masterVolume - 0.35) < 0.001,
  );
  await page.locator('.dialog--settings [data-key="muted"]').click();
  await page.locator('.dialog--settings [data-key="invertAim"][data-value="true"]').click();
  await page.waitForFunction(
    () => window.__PHOSMA_DEBUG__.state.settings.muted && window.__PHOSMA_DEBUG__.state.settings.invertAim,
  );
  assert.equal(await page.locator('#setting-masterVolume').inputValue(), '0.35');
  assert.match(
    await page.locator('.dialog--settings .field-hint').first().textContent(),
    /drift toward it/,
    'inverted direction explanation updates',
  );

  // Live language switch while paused; settings stay open and do not restart.
  await page.locator('.dialog--settings [data-action="language"][data-lang="ru"]').click();
  await page.waitForFunction(
    () => window.__PHOSMA_DEBUG__.state.settings.language === 'ru' && document.documentElement.lang === 'ru',
  );
  assert.equal(await page.locator('.dialog--settings .dialog__title').textContent(), 'Настройки');
  assert.equal((await snap(page)).ui.settingsOpen, true);
  assert.equal(await page.locator('.dialog--settings .dialog__title').isVisible(), true);
  await page.screenshot({ path: path.join(artifacts, 'settings-ru.png') });

  await page.locator('.dialog--settings .dialog__footer [data-action="settings-close"]').click();
  await page.waitForFunction(() => !window.__PHOSMA_DEBUG__.snapshot().ui.settingsOpen);
  assert.equal((await snap(page)).phase, 'paused');
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(artifacts, 'pause-ru.png') });

  // Reload: language and all preferences persist; English is not reselected.
  await page.reload({ waitUntil: 'load' });
  await waitForDebug(page);
  await waitForPhase(page, 'menu');
  state = await snap(page);
  assert.equal(state.settings.language, 'ru');
  assert.ok(Math.abs(state.settings.masterVolume - 0.35) < 0.001);
  assert.equal(state.settings.muted, true);
  assert.equal(state.settings.invertAim, true);
  assert.equal(await page.locator('[data-screen="menu"] [data-action="campaign"] .menu-button__title').textContent(), 'Кампания');
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(artifacts, 'menu-ru.png') });
  await page.locator('[data-screen="menu"] .lang-switch [data-lang="en"]').click();
  await page.waitForFunction(() => window.__PHOSMA_DEBUG__.state.settings.language === 'en');
  assert.equal(await page.locator('[data-screen="menu"] [data-action="campaign"] .menu-button__title').textContent(), 'Campaign');

  // Speed easing via real keyboard while playing.
  await page.locator('[data-screen="menu"] [data-action="campaign"]').click();
  await page.waitForSelector('.screen--levels .level-card');
  await page.locator('.level-card[data-level="0"]').click();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(250);
  await page.keyboard.press('e');
  assert.equal((await snap(page)).targetTimeScale, 0.75);
  await page.waitForTimeout(550);
  let speeding = await snap(page);
  assert.ok(speeding.timeScale > 0.6 && speeding.timeScale <= 0.75, 'time scale eases, not jumps');
  await page.keyboard.press('q');
  assert.equal((await snap(page)).targetTimeScale, 0.5);
  await page.waitForTimeout(250);
  await page.locator('[data-hud="faster"]').click();
  assert.equal((await snap(page)).targetTimeScale, 0.75);
  await page.locator('[data-hud="slower"]').click();
  assert.equal((await snap(page)).targetTimeScale, 0.5);
  for (let i = 0; i < 4; i += 1) await page.locator('[data-hud="faster"]').click();
  assert.equal((await snap(page)).targetTimeScale, 2, 'accelerated flow is reachable');
  for (let i = 0; i < 4; i += 1) await page.locator('[data-hud="slower"]').click();
  assert.equal((await snap(page)).targetTimeScale, 0.5);

  // Approach a far boundary to verify and document the living galactic rim.
  await page.evaluate(() => {
    const debug = window.__PHOSMA_DEBUG__;
    const simulation = debug.game.simulation;
    const player = simulation.player;
    player.x = simulation.world.width - 305;
    player.y = simulation.world.height * 0.5;
    player.vx = 0;
    player.vy = 0;
    debug.game.renderer.snapToPlayer(player, simulation.startMass);
  });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(artifacts, 'boundary.png') });

  // Fly to the bottom edge: the rim must glow below the player, not above.
  await page.evaluate(() => {
    const debug = window.__PHOSMA_DEBUG__;
    const simulation = debug.game.simulation;
    const player = simulation.player;
    player.x = simulation.world.width * 0.5;
    player.y = simulation.world.height - 305;
    player.vx = 0;
    player.vy = 0;
    debug.game.renderer.snapToPlayer(player, simulation.startMass);
  });
  await page.waitForTimeout(1000);
  const topStrip = await averageLuminance(page, { x: 540, y: 30, width: 180, height: 36 });
  const bottomStrip = await averageLuminance(page, { x: 540, y: 786, width: 180, height: 36 });
  assert.ok(
    bottomStrip > topStrip * 1.35 && bottomStrip > 24,
    `galactic rim must glow at the approached bottom edge (top ${topStrip.toFixed(1)}, bottom ${bottomStrip.toFixed(1)})`,
  );
  telemetry = await readTelemetry(page);
  assert.equal(telemetry.nearRim, true, 'telemetry highlights rim proximity');
  await page.screenshot({ path: path.join(artifacts, 'boundary-bottom.png') });

  // Force a genuine objective completion through normal physics state.
  await page.evaluate(() => {
    const sim = window.__PHOSMA_DEBUG__.game.simulation;
    sim.player.setMass(sim.targetMass + 0.1);
  });
  await waitForPhase(page, 'victory');
  state = await snap(page);
  assert.equal(state.progress.completed.includes(0), true);
  assert.ok(state.progress.unlocked >= 2);
  assert.ok(state.progress.best['0'].mass >= 34);
  assert.equal(await page.locator('.result-title').textContent(), 'The drift opens.');
  await page.waitForTimeout(750);
  await page.screenshot({ path: path.join(artifacts, 'victory.png') });
  await page.locator('[data-action="next-level"]').click();
  await waitForPhase(page, 'playing');
  state = await snap(page);
  assert.equal(state.levelIndex, 1);
  assert.equal(state.ordinaryCount, 262);
  assert.equal(state.targetMass, 900);

  // Defeat presentation and retry.
  await page.evaluate(() => {
    const sim = window.__PHOSMA_DEBUG__.game.simulation;
    const player = sim.player;
    const predator = [...sim.bodies.values()]
      .filter((body) => body.id !== player.id && !body.isLinked)
      .sort((a, b) => b.mass - a.mass)[0];
    sim.beginAbsorption(predator, player);
    player.setMass(0.005);
    sim.completeAbsorption(predator, player);
  });
  await waitForPhase(page, 'defeat');
  assert.equal(await page.locator('.result-title').textContent(), 'The dark takes shape.');
  await page.waitForTimeout(750);
  await page.screenshot({ path: path.join(artifacts, 'defeat.png') });
  await page.locator('[data-action="replay-level"]').click();
  await waitForPhase(page, 'playing');
  assert.equal((await snap(page)).levelIndex, 1);

  // Zen mode, including a real absorption-driven respawn without a reset.
  await page.locator('.hud-pause').click();
  await waitForPhase(page, 'paused');
  await page.locator('.dialog--pause [data-action="menu"]').click();
  await waitForPhase(page, 'menu');
  await page.locator('[data-screen="menu"] [data-action="zen"]').click();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(380);
  state = await snap(page);
  assert.equal(state.sceneKind, 'zen');
  assert.equal(state.levelIndex, -1);
  assert.equal(state.targetMass, null);
  assert.ok(
    state.ordinaryCount >= 104 && state.ordinaryCount <= 114,
    `Zen field stays inside its 104–114 living-object envelope (got ${state.ordinaryCount})`,
  );
  assert.ok(state.bodyCount >= 100 && state.bodyCount <= 126);
  assert.equal(await page.locator('.hud--zen').count(), 1);
  assert.equal(await page.locator('.hud-progress').count(), 0);
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(artifacts, 'zen.png') });

  const oldPlayerId = state.player.id;
  await page.evaluate(() => {
    const sim = window.__PHOSMA_DEBUG__.game.simulation;
    const player = sim.player;
    const predator = [...sim.bodies.values()].find(
      (body) => body.id !== player.id && body.kind === 'ordinary' && !body.isLinked,
    );
    sim.beginAbsorption(predator, player);
    player.setMass(0.005);
    sim.completeAbsorption(predator, player);
  });
  await page.waitForFunction(
    (oldId) =>
      window.__PHOSMA_DEBUG__.snapshot().stats.respawns === 1 &&
      window.__PHOSMA_DEBUG__.snapshot().player?.id !== oldId,
    oldPlayerId,
    { timeout: 10000 },
  );
  state = await snap(page);
  assert.equal(state.phase, 'playing', 'Zen never enters a defeat screen');
  assert.equal(state.player.mass, 18);
  assert.ok(state.ordinaryCount >= 100, 'existing Zen ecosystem remains populated');
  assert.equal(state.audio.ready, true);
  assert.match(await page.locator('.toast-layer.is-visible').textContent(), /current gathers you again/);
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(artifacts, 'zen-respawn.png') });

  // Persisted progress survives a reload.
  await page.reload({ waitUntil: 'load' });
  await waitForDebug(page);
  await waitForPhase(page, 'menu');
  await page.locator('[data-screen="menu"] [data-action="campaign"]').click();
  await page.waitForSelector('.screen--levels .level-card');
  assert.deepEqual(
    await page.locator('.level-card').evaluateAll((cards) => cards.map((card) => card.disabled)),
    [false, false, true],
    'completing chapter one unlocks chapter two',
  );
  state = await snap(page);
  assert.equal(state.progress.completed.includes(0), true);
  assert.ok(state.progress.unlocked >= 2);
  await page.waitForTimeout(750);
  await page.screenshot({ path: path.join(artifacts, 'levels-progress.png') });
}

async function mobileJourney(context) {
  const page = await context.newPage();
  watch(page);
  await page.goto(new URL('?debug=1', baseUrl).href, { waitUntil: 'load' });
  await waitForDebug(page);
  await waitForPhase(page, 'menu');

  let state = await snap(page);
  assert.equal(state.settings.language, 'en', 'browser locale does not override the default');
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    true,
    'menu fits the mobile viewport',
  );
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(artifacts, 'mobile-menu.png') });

  await page.locator('[data-screen="menu"] [data-action="campaign"]').tap();
  await page.waitForSelector('.screen--levels .level-card');
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    true,
  );
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(artifacts, 'mobile-levels.png') });
  await page.locator('.level-card[data-level="0"]').tap();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(430);
  assert.equal(
    await page.locator('.hints__touch').evaluate((element) => getComputedStyle(element).display),
    'flex',
    'touch control hints replace keyboard hints',
  );
  assert.equal(await page.locator('.telemetry').isVisible(), true, 'telemetry is available on mobile');
  assert.equal((await readTelemetry(page)).collapsed, true, 'telemetry starts as a right-edge drawer on mobile');
  const mobileObjectiveBox = await page.locator('.hud-panel--objective').boundingBox();
  const mobileTelemetryBox = await page.locator('.telemetry').boundingBox();
  assert.ok(
    mobileTelemetryBox.y >= mobileObjectiveBox.y + mobileObjectiveBox.height - 1,
    'the mobile telemetry drawer sits below the objective panel without covering it',
  );
  assert.equal(
    await page.locator('.telemetry .hud-pause').isVisible(),
    true,
    'pause is reachable from the collapsed mobile drawer',
  );
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(artifacts, 'mobile-game.png') });

  const before = await snap(page);
  await page.touchscreen.tap(332, 590);
  await page.waitForTimeout(330);
  const after = await snap(page);
  assert.ok(after.stats.ejections >= 1, 'a touch tap ejects once');
  assert.ok(after.player.mass < before.player.mass);
  assert.equal(after.ui.reticleVisible, false, 'touch reticle hides after release');

  await page.locator('.hud-pause').tap();
  await waitForPhase(page, 'paused');
  assert.equal(await page.locator('.dialog--pause').isVisible(), true);
  const box = await page.locator('.dialog--pause').boundingBox();
  assert.ok(box.width <= 390, 'pause dialog fits the narrow screen');
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    true,
    'game HUD and dialog do not overflow horizontally',
  );
  await page.waitForTimeout(750);
  await page.screenshot({ path: path.join(artifacts, 'mobile-pause.png') });
  await page.close();
}

try {
  if (!baseUrl) {
    server = await preview({
      root,
      logLevel: 'error',
      preview: { host: '127.0.0.1', port: 4173, strictPort: false },
    });
    baseUrl = server.resolvedUrls.local[0];
  }
  if (!baseUrl.endsWith('/')) baseUrl += '/';

  const executablePath = findBrowser();
  assert.ok(executablePath, 'Chrome or Edge was not found; set CHROME_PATH');
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
    ],
  });

  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'ru-RU', // deliberately non-English: the game still starts in English
  });
  const page = await desktop.newPage();
  watch(page);
  await desktopJourney(page);
  assert.deepEqual(consoleErrors, [], `browser console must stay clean:\n${consoleErrors.join('\n')}`);
  await desktop.close();

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
  });
  await mobileJourney(mobile);
  await mobile.close();
  assert.deepEqual(consoleErrors, [], `mobile console must stay clean:\n${consoleErrors.join('\n')}`);

  console.log('PHOSMA browser smoke: all checks passed.');
  console.log('Screenshots: artifacts/');
} finally {
  await browser?.close();
  await server?.close();
}
