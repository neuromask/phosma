/**
 * Focused visual verification for the planetary identity work.
 *
 * It runs the real production bundle, enters chapter one, stops the ticker and
 * frames existing planets so the five planetary features can be inspected at
 * multiple scales. Nothing in the simulation is mutated except the player's
 * position for the colossal check; the renderer is still the actual game
 * renderer, shader and generated bodies.
 */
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
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  return [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((candidate) => existsSync(candidate));
}

let server = null;
let browser = null;
try {
  server = await preview({
    root,
    logLevel: 'error',
    preview: { host: '127.0.0.1', port: 4173, strictPort: false },
  });
  let baseUrl = server.resolvedUrls.local[0];
  if (!baseUrl.endsWith('/')) baseUrl += '/';
  browser = await chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: [
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
    ],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'en-US',
  });
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.goto(`${baseUrl}?debug=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__PHOSMA_DEBUG__), null, { timeout: 20000 });
  await page.locator('[data-screen="menu"] [data-action="campaign"]').click();
  await page.waitForSelector('.screen--levels .level-card');
  await page.locator('.level-card[data-level="0"]').click();
  await page.waitForFunction(
    () => window.__PHOSMA_DEBUG__?.snapshot().phase === 'playing',
    null,
    { timeout: 20000 },
  );
  await page.waitForTimeout(700);

  await page.evaluate(() => {
    const debug = window.__PHOSMA_DEBUG__;
    debug.renderer.app.ticker.stop();
    document.getElementById('ui').style.display = 'none';
  });

  async function frame(sourceId, zoom, file) {
    const result = await page.evaluate(
      ({ sourceId, zoom }) => {
        const debug = window.__PHOSMA_DEBUG__;
        const simulation = debug.game.simulation;
        const body = [...simulation.bodies.values()].find((candidate) => candidate.sourceId === sourceId);
        if (!body) return { ok: false };
        debug.renderer.camera.x = body.x;
        debug.renderer.camera.y = body.y;
        debug.renderer.camera.zoom = zoom;
        debug.renderer.render(simulation, { effectsDt: 0, emitEffects: false });
        debug.renderer.app.renderer.render(debug.renderer.app.stage);
        return {
          ok: true,
          id: body.id,
          tier: body.tier,
          radius: body.radius,
          visualRadius: body.radius * zoom / 1.85,
        };
      },
      { sourceId, zoom },
    );
    if (!result.ok) throw new Error(`Planet ${sourceId} was not loaded for ${file}.`);
    await page.waitForTimeout(140);
    await page.screenshot({ path: path.join(artifacts, file) });
    return result;
  }

  const featured = [
    // The ring plane reaches ~2.74 body radii; 0.68x keeps the full system in
    // frame while the opaque body is still much larger than the player.
    ['-2:0:c0:m0', 0.68, 'planetary-feature-rings.png', 'giant ring system'],
    ['2:0:c0:m0', 1.15, 'planetary-feature-storm.png', 'giant atmospheric storm'],
    ['-1:1:c0:m0', 1.0, 'planetary-feature-atmosphere.png', 'giant distinctive atmosphere'],
    ['1:0:c0:m0', 1.15, 'planetary-feature-belts.png', 'giant cloud belts'],
    ['0:2:c1:m0', 2.1, 'planetary-feature-fissures.png', 'large tectonic fissures'],
  ];
  const frames = [];
  for (const [sourceId, zoom, file, label] of featured) {
    const result = await frame(sourceId, zoom, file);
    frames.push({ ...result, sourceId, file, label });
  }

  // Same planet and zoom as the pre-change reference capture for edge quality.
  const edge = await frame('-1:1:c0:m0', 1.4, 'planetary-edge-after.png');

  // Several medium planets at once. The camera is moved to an existing garden
  // cluster without touching simulation state.
  await page.evaluate(() => {
    const debug = window.__PHOSMA_DEBUG__;
    const simulation = debug.game.simulation;
    debug.renderer.camera.x = -4620;
    debug.renderer.camera.y = -660;
    debug.renderer.camera.zoom = 2.1;
    debug.renderer.render(simulation, { effectsDt: 0, emitEffects: false });
    debug.renderer.app.renderer.render(debug.renderer.app.stage);
  });
  await page.waitForTimeout(140);
  await page.screenshot({ path: path.join(artifacts, 'planetary-feature-mediums.png') });

  // Verify the colossal scale by loading the sector that contains it. Only the
  // player's position is moved; the body comes from the normal generator and
  // is drawn by the normal renderer.
  const colossal = await page.evaluate(() => {
    const debug = window.__PHOSMA_DEBUG__;
    const simulation = debug.game.simulation;
    const player = simulation.player;
    player.x = -3570.8215699876287 - simulation.originX;
    player.y = 2552.090457987719 - simulation.originY;
    simulation.sectorManager.update({
      simDt: 0,
      immediate: true,
      viewWidth: debug.renderer.camera.width / debug.renderer.camera.zoom,
      viewHeight: debug.renderer.camera.height / debug.renderer.camera.zoom,
    });
    const body = [...simulation.bodies.values()].find(
      (candidate) => candidate.sourceId === '-2:1:c0:m0',
    );
    if (!body) return { ok: false };
    debug.renderer.camera.x = body.x;
    debug.renderer.camera.y = body.y;
    debug.renderer.camera.zoom = 0.45;
    debug.renderer.render(simulation, { effectsDt: 0, emitEffects: false });
    debug.renderer.app.renderer.render(debug.renderer.app.stage);
    return {
      ok: true,
      id: body.id,
      tier: body.tier,
      radius: body.radius,
      visualRadius: body.radius * 0.45 / 1.85,
    };
  });
  if (!colossal.ok) throw new Error('The colossal verification planet was not loaded.');
  await page.waitForTimeout(140);
  await page.screenshot({ path: path.join(artifacts, 'planetary-feature-colossal.png') });

  console.log(
    JSON.stringify(
      {
        frames,
        edge,
        colossal,
        consoleErrors,
      },
      null,
      2,
    ),
  );
  if (consoleErrors.length) throw new Error(`Browser console errors:\n${consoleErrors.join('\n')}`);
} finally {
  await browser?.close();
  await server?.close();
}
