import './styles/style.css';
import { Application } from 'pixi.js';
import { GAME_CONFIG } from './config/gameConfig.js';
import { GameState } from './core/GameState.js';
import { Game } from './core/Game.js';
import { WorldPersistence } from './core/WorldPersistence.js';
import { Renderer } from './rendering/Renderer.js';
import { Controls } from './input/Controls.js';
import { AudioEngine } from './audio/AudioEngine.js';
import {
  UIController,
  renderBoot,
  renderFatalError,
} from './ui/UIController.js';
import { i18n } from './localization/index.js';

const stageRoot = document.getElementById('stage');
const uiRoot = document.getElementById('ui');

const state = new GameState();
i18n.setLanguage(state.settings.language);
renderBoot(uiRoot, i18n);

function resolutionFor(width, height) {
  const devicePixelRatio = window.devicePixelRatio || 1;
  const budgetScale = Math.sqrt(
    GAME_CONFIG.rendering.pixelBudget / Math.max(1, width * height),
  );
  return Math.max(
    0.75,
    Math.min(GAME_CONFIG.rendering.maxDpr, devicePixelRatio, budgetScale),
  );
}

function bindReload(root) {
  const retry = root.querySelector('[data-error-retry]');
  retry?.addEventListener('click', () => window.location.reload());
}

function webgl2Available() {
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('webgl2'));
  } catch {
    return false;
  }
}

async function boot() {
  if (!webgl2Available()) {
    renderFatalError(uiRoot, i18n, 'webgl');
    bindReload(uiRoot);
    return;
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const app = new Application();

  try {
    await app.init({
      width,
      height,
      resolution: resolutionFor(width, height),
      autoDensity: true,
      antialias: true,
      autoStart: false,
      sharedTicker: false,
      preference: 'webgl',
      powerPreference: 'high-performance',
      background: '#030611',
      hello: false,
    });
  } catch {
    renderFatalError(uiRoot, i18n, 'webgl');
    bindReload(uiRoot);
    return;
  }

  app.canvas.id = 'game-canvas';
  app.canvas.setAttribute('role', 'img');
  app.canvas.setAttribute('aria-label', i18n.t('meta.tagline'));
  stageRoot.appendChild(app.canvas);

  const renderer = new Renderer(app);
  renderer.resize(width, height);

  const audio = new AudioEngine(state.settings);
  const controls = new Controls(app.canvas);
  const worldStore = new WorldPersistence();

  let game = null;
  const ui = new UIController({
    root: uiRoot,
    state,
    i18n,
    onAction: (action, data) => game?.handleAction(action, data),
  });

  game = new Game({ state, renderer, controls, audio, ui, i18n, worldStore });

  // Audio contexts may only start after a real gesture. Button handlers call
  // unlock as well; these capture canvas and focused-control gestures too.
  window.addEventListener(
    'pointerdown',
    () => {
      audio.unlock();
    },
    { passive: true },
  );
  window.addEventListener('keydown', () => audio.unlock());

  const applyResize = () => {
    const nextWidth = Math.max(1, window.innerWidth);
    const nextHeight = Math.max(1, window.innerHeight);
    app.renderer.resize(nextWidth, nextHeight, resolutionFor(nextWidth, nextHeight));
    renderer.resize(nextWidth, nextHeight);
  };
  window.addEventListener('resize', applyResize);
  window.addEventListener('orientationchange', () => {
    window.setTimeout(applyResize, 90);
  });

  document.addEventListener('visibilitychange', () => {
    game.onVisibilityChange(document.hidden);
  });
  window.addEventListener('pagehide', () => {
    game.onPageHide();
  });

  app.canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      game.halt();
      app.ticker.stop();
      renderFatalError(uiRoot, i18n, 'contextLost');
      bindReload(uiRoot);
    },
    false,
  );

  game.start();
  app.ticker.add((ticker) => {
    game.onFrame(ticker.deltaMS / 1000);
  });
  app.ticker.start();

  if (new URLSearchParams(window.location.search).has('debug')) {
    window.__PHOSMA_DEBUG__ = {
      game,
      state,
      renderer,
      ui,
      audio,
      controls,
      i18n,
      snapshot() {
        const simulation = game.simulation;
        const player = simulation?.player ?? null;
        const bodies = simulation ? [...simulation.bodies.values()] : [];
        return {
          phase: state.phase,
          sceneKind: game.sceneKind,
          levelIndex: game.activeLevelIndex,
          world: simulation
            ? simulation.infinite
              ? {
                  infinite: true,
                  sectorSize: simulation.world.sectorSize,
                  originX: simulation.originX,
                  originY: simulation.originY,
                }
              : { ...simulation.world }
            : null,
          origin: simulation
            ? { x: simulation.originX ?? 0, y: simulation.originY ?? 0 }
            : null,
          sector: simulation?.sectorManager?.getHudState?.() ?? null,
          sectors: simulation?.sectorManager?.debugState ?? null,
          hasSave: game.hasSave,
          worldSlot: game.worldSlot,
          bodyCount: bodies.length,
          ordinaryCount: simulation?._countOrdinary?.() ?? 0,
          ejectedCount: bodies.filter((body) => body.kind === 'ejected').length,
          player: player
            ? {
                id: player.id,
                x: player.x,
                y: player.y,
                globalX: player.x + (simulation.originX ?? 0),
                globalY: player.y + (simulation.originY ?? 0),
                vx: player.vx,
                vy: player.vy,
                mass: player.mass,
                radius: player.radius,
              }
            : null,
          targetMass: simulation?.targetMass ?? null,
          timeScale: simulation?.timeScale ?? null,
          targetTimeScale: simulation?.targetTimeScale ?? null,
          debugMode: game.debugMode,
          time: simulation?.time ?? 0,
          stats: simulation ? { ...simulation.stats } : null,
          settings: { ...state.settings },
          progress: JSON.parse(JSON.stringify(state.progress)),
          ui: {
            phase: ui.phase,
            settingsOpen: ui.settingsOpen,
            tutorialVisible: ui.tutorialVisible,
            reticleVisible: !ui.reticle.hidden,
          },
          audio: {
            ready: audio.ready,
            state: audio.context?.state ?? 'uninitialized',
          },
        };
      },
    };
  }
}

void boot();
