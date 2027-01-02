/**
 * Compact end-to-end browser check for the infinite PHOSMA build.
 *
 * Usage:
 *   npm run build
 *   npm run test:browser
 *
 * It exercises the real production bundle: menu, campaign, infinite sectors,
 * telemetry, ejection, pause/settings, live EN/RU switching, save/continue,
 * victory continuation, Zen, respawn and mobile touch controls.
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
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

let server = null;
let browser = null;
const consoleErrors = [];
let baseUrl = process.env.PHOSMA_URL;

function watch(page) {
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => {
    consoleErrors.push(`pageerror: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`console: ${message.text()}`);
  });
}

async function snap(page) {
  return page.evaluate(() => window.__PHOSMA_DEBUG__.snapshot());
}

async function waitForDebug(page) {
  await page.waitForFunction(() => Boolean(window.__PHOSMA_DEBUG__), null, {
    timeout: 20000,
  });
}

async function waitForPhase(page, phase) {
  await page.waitForFunction(
    (wanted) => window.__PHOSMA_DEBUG__?.snapshot().phase === wanted,
    phase,
    { timeout: 20000 },
  );
}

async function openCampaign(page) {
  await page.locator('[data-screen="menu"] [data-action="campaign"]').click();
  await page.waitForSelector('.screen--levels .level-card');
  await page.locator('.level-card[data-level="0"]').click();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(500);
}

async function setLanguage(page, language) {
  await page.locator(`.dialog--settings [data-action="language"][data-lang="${language}"]`).click();
  await page.waitForFunction(
    (wanted) => window.__PHOSMA_DEBUG__.state.settings.language === wanted,
    language,
    { timeout: 10000 },
  );
}

async function desktopJourney(page) {
  await page.goto(new URL('?debug=1', baseUrl).href, { waitUntil: 'load' });
  await waitForDebug(page);
  await waitForPhase(page, 'menu');

  let state = await snap(page);
  assert.equal(state.settings.language, 'en', 'fresh install defaults to English');
  assert.equal(state.sceneKind, 'ambient');
  assert.equal(state.bodyCount, 40, 'ambient menu field is alive');
  assert.equal(state.hasSave, false, 'fresh browser has no saved universe');
  assert.equal(
    await page.locator('[data-screen="menu"] .menu-button').count(),
    3,
    'fresh menu shows campaign, zen and settings',
  );
  assert.equal(await page.locator('[data-screen="menu"] [data-action="continue"]').count(), 0);
  assert.equal(await page.title(), 'PHOSMA — A slow drift through living light.');
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(artifacts, 'menu.png') });

  await page.locator('[data-screen="menu"] [data-action="campaign"]').click();
  await page.waitForSelector('.screen--levels .level-card');
  assert.deepEqual(
    await page.locator('.level-card').evaluateAll((cards) => cards.map((card) => card.disabled)),
    [false, true, true],
    'only the first campaign chapter starts unlocked',
  );
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(artifacts, 'levels.png') });
  await page.locator('.level-card[data-level="0"]').click();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(500);

  state = await snap(page);
  assert.equal(state.levelIndex, 0);
  assert.equal(state.sceneKind, 'campaign');
  assert.equal(state.world.infinite, true, 'campaign world has no finite bounds');
  assert.equal(state.sector.sectorX, 0);
  assert.equal(state.sector.sectorY, 0);
  assert.equal(state.player.mass, 20);
  assert.equal(state.targetMass, 260);
  assert.equal(state.timeScale, 1);
  assert.equal(state.ui.tutorialVisible, true);
  assert.equal(state.audio.state, 'running', 'audio starts after a real gesture');
  assert.ok(state.bodyCount > 500, 'a dense local population is instantiated');
  assert.ok(state.sector.activeBodies > 100);

  const telemetry = {
    x: await page.locator('.telemetry [data-tm="x"]').textContent(),
    y: await page.locator('.telemetry [data-tm="y"]').textContent(),
    sector: await page.locator('.telemetry [data-tm="sector"]').textContent(),
    map: await page.locator('.telemetry [data-tm="sector-bar"]').count(),
  };
  assert.match(telemetry.x, /1[\s\u202f,.]?024/);
  assert.match(telemetry.y, /1[\s\u202f,.]?024/);
  assert.equal(telemetry.sector.trim(), '0, 0');
  assert.equal(telemetry.map, 1);
  assert.equal(await page.locator('.telemetry [data-tm="rim"]').count(), 0, 'finite rim readout is gone');
  assert.equal(await page.locator('.telemetry__map-canvas').count(), 1, 'sector map is present');
  const mapStats = await page.locator('.telemetry__map-canvas').evaluate((canvas) => {
    const context = canvas.getContext('2d');
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let lit = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] > 0 && data[index] + data[index + 1] + data[index + 2] > 140) lit += 1;
    }
    return { width: canvas.width, height: canvas.height, lit };
  });
  assert.ok(mapStats.width > 100 && mapStats.height > 40, 'map canvas has a backing size');
  assert.ok(mapStats.lit > 50, 'map draws the player marker, bodies and chart');
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(artifacts, 'gameplay.png') });

  // Ejection, recoil and real mass cost.
  await page.mouse.move(930, 535);
  await page.waitForTimeout(120);
  const before = await snap(page);
  assert.equal(before.ui.reticleVisible, true, 'aim reticle follows the pointer');
  await page.mouse.down();
  await page.waitForTimeout(90);
  await page.mouse.up();
  await page.waitForTimeout(350);
  const after = await snap(page);
  assert.ok(after.stats.ejections >= 1, 'a click ejects mass');
  assert.ok(after.ejectedCount >= 1, 'ejected mass is a real body');
  assert.ok(after.player.mass < before.player.mass, 'ejection costs the player mass');
  assert.ok(
    Math.hypot(after.player.vx - before.player.vx, after.player.vy - before.player.vy) > 0.05,
    'the player recoils',
  );
  await page.screenshot({ path: path.join(artifacts, 'ejection.png') });

  // Pause, settings, live bilingual switch and sound settings.
  await page.keyboard.press('p');
  await waitForPhase(page, 'paused');
  await page.waitForSelector('.dialog--pause');
  const pausedTime = (await snap(page)).time;
  await page.waitForTimeout(300);
  assert.equal((await snap(page)).time, pausedTime, 'simulation time is frozen while paused');
  await page.locator('.dialog--pause [data-action="settings"]').click();
  await page.waitForSelector('.dialog--settings');
  await setLanguage(page, 'ru');
  assert.equal(await page.locator('.dialog--settings .dialog__title').textContent(), 'Настройки');
  await page.locator('.dialog--settings [data-key="muted"]').click();
  assert.equal((await snap(page)).settings.muted, true);
  await page.locator('.dialog--settings [data-key="muted"]').click();
  await setLanguage(page, 'en');
  assert.equal(await page.locator('.dialog--settings .dialog__title').textContent(), 'Settings');
  await page.locator('.dialog--settings .dialog__footer [data-action="settings-close"]').click();
  await page.waitForFunction(() => !window.__PHOSMA_DEBUG__.snapshot().ui.settingsOpen);
  await page.waitForTimeout(250);

  // Save the paused run and return to it after a full page reload.
  await page.evaluate(async () => {
    const game = window.__PHOSMA_DEBUG__.game;
    await game._saveCurrentWorld();
    await game._drainSaves();
  });
  const savedState = await snap(page);
  await page.reload({ waitUntil: 'load' });
  await waitForDebug(page);
  await waitForPhase(page, 'menu');
  await page.waitForSelector('[data-screen="menu"] [data-action="continue"]');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(artifacts, 'menu-with-continue.png') });
  await page.locator('[data-screen="menu"] [data-action="continue"]').click();
  await waitForPhase(page, 'playing');
  let resumed = await snap(page);
  assert.equal(resumed.sceneKind, 'campaign');
  assert.equal(resumed.world.infinite, true);
  assert.ok(Math.abs(resumed.player.mass - savedState.player.mass) < 2);
  assert.ok(Math.abs(resumed.player.globalX - savedState.player.globalX) < 5);
  assert.ok(Math.abs(resumed.player.globalY - savedState.player.globalY) < 5);

  // A campaign objective is a milestone; the same universe keeps living.
  await page.evaluate(() => {
    const simulation = window.__PHOSMA_DEBUG__.game.simulation;
    simulation.player.setMass(simulation.targetMass + 1);
  });
  await waitForPhase(page, 'victory');
  assert.ok(await page.locator('[data-action="continue-victory"]').isVisible());
  const targetBefore = (await snap(page)).targetMass;
  await page.locator('[data-action="continue-victory"]').click();
  await waitForPhase(page, 'playing');
  const continued = await snap(page);
  assert.ok(continued.targetMass > targetBefore, 'endless continuation raises the next goal');
  assert.equal(continued.audio.ready, true);

  // Zen uses the same infinite ecosystem and shares the sector streamer.
  await page.locator('.hud-pause').click();
  await waitForPhase(page, 'paused');
  await page.locator('.dialog--pause [data-action="menu"]').click();
  await waitForPhase(page, 'menu');
  await page.locator('[data-screen="menu"] [data-action="zen"]').click();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(450);
  state = await snap(page);
  assert.equal(state.sceneKind, 'zen');
  assert.equal(state.targetMass, null);
  assert.ok(state.bodyCount > 500);
  assert.equal(await page.locator('.hud--zen').count(), 1);
  assert.equal(await page.locator('.hud-progress').count(), 0);
  await page.screenshot({ path: path.join(artifacts, 'zen.png') });

  // Stretch the continuous camera through many scales without ending Zen.
  await page.evaluate(() => {
    window.__PHOSMA_DEBUG__.game.simulation.player.setMass(4000);
  });
  // The software WebGL renderer is not a frame-rate benchmark. Wait for the
  // actual zoom/aggregate conditions instead of assuming a fixed real-time
  // budget; the checks below remain just as strict.
  await page.waitForFunction(
    () => {
      const debug = window.__PHOSMA_DEBUG__;
      return (
        debug.renderer.camera.zoom < 0.5 &&
        debug.renderer.aggregateRenderer.active.length > 0
      );
    },
    null,
    { timeout: 15000 },
  );
  const zoomed = await page.evaluate(() => ({
    zoom: window.__PHOSMA_DEBUG__.game.renderer.camera.zoom,
    aggregates: window.__PHOSMA_DEBUG__.game.renderer.aggregateRenderer.active.length,
  }));
  assert.ok(zoomed.zoom < 0.5, 'camera zooms out across scales');
  assert.ok(zoomed.aggregates > 0, 'distant populations are visually aggregated');
  await page.screenshot({ path: path.join(artifacts, 'infinite-scale.png') });

  // Consumed player returns without resetting the world.
  const oldPlayerId = state.player.id;
  await page.evaluate(() => {
    const simulation = window.__PHOSMA_DEBUG__.game.simulation;
    const player = simulation.player;
    const predator = [...simulation.bodies.values()].find(
      (body) => body.kind === 'ordinary' && body.id !== player.id && !body.isLinked,
    );
    simulation.beginAbsorption(predator, player);
    player.setMass(0.005);
    simulation.completeAbsorption(predator, player);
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
  assert.ok(state.bodyCount > 500, 'the ecosystem is not reset by respawn');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(artifacts, 'zen-respawn.png') });
}

async function mobileJourney(context) {
  const page = await context.newPage();
  watch(page);
  await page.goto(new URL('?debug=1', baseUrl).href, { waitUntil: 'load' });
  await waitForDebug(page);
  await waitForPhase(page, 'menu');
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(artifacts, 'mobile-menu.png') });
  await page.locator('[data-screen="menu"] [data-action="campaign"]').tap();
  await page.waitForSelector('.screen--levels .level-card');
  await page.locator('.level-card[data-level="0"]').tap();
  await waitForPhase(page, 'playing');
  await page.waitForTimeout(450);
  assert.equal(await page.locator('.telemetry').isVisible(), true);
  assert.equal(
    await page.locator('.telemetry').evaluate((element) => element.classList.contains('is-collapsed')),
    true,
    'mobile telemetry starts collapsed',
  );
  assert.equal(await page.locator('.hints__touch').evaluate((element) => getComputedStyle(element).display), 'flex');
  const before = await snap(page);
  await page.touchscreen.tap(332, 590);
  await page.waitForTimeout(350);
  const after = await snap(page);
  assert.ok(after.stats.ejections >= 1, 'touch tap ejects once');
  assert.ok(after.player.mass < before.player.mass);
  assert.equal(after.ui.reticleVisible, false, 'touch reticle hides after release');
  await page.locator('.hud-pause').tap();
  await waitForPhase(page, 'paused');
  assert.equal(await page.locator('.dialog--pause').isVisible(), true);
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    'mobile UI does not overflow',
  );
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(artifacts, 'mobile-game.png') });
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
    locale: 'en-US',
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
