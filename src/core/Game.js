import { CAMPAIGN_LEVELS } from '../config/levels.js';
import { GAME_CONFIG } from '../config/gameConfig.js';
import { GamePhase } from './GameState.js';
import {
  createAmbientSimulation,
  createCampaignSimulation,
  createResumedSimulation,
  createZenSimulation,
} from './WorldFactory.js';

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/**
 * Game flow and frame orchestration. It is the only place that knows about
 * both gameplay and presentation: Simulation stays pure physics, Renderer
 * only reads bodies, and UI only receives plain view models.
 */
export class Game {
  constructor({ state, renderer, controls, audio, ui, i18n, worldStore = null }) {
    this.state = state;
    this.renderer = renderer;
    this.controls = controls;
    this.audio = audio;
    this.ui = ui;
    this.i18n = i18n;
    this.worldStore = worldStore;

    this.simulation = null;
    this.sceneKind = 'ambient';
    this.sceneId = 0;
    this.activeLevelIndex = -1;
    this.zen = false;
    this.debugMode = false;

    this.realTime = 0;
    this.afterglowTime = 0;
    this.hudClock = 0;
    this.lastPlayerMass = 0;
    this.halted = false;
    this.hasSave = false;
    this.lastSlot = null;
    this.worldSlot = null;
    this.runId = null;
    this.autosaveClock = 0;
    this._saveChain = Promise.resolve();

    this.controls.onKey = (action, event) => this.handleKey(action, event);
    this.controls.onGesture = () => {
      this.audio.unlock();
    };
    this.controls.setEnabled(false);
  }

  t(key, variables) {
    return this.i18n.t(key, variables);
  }

  async start() {
    this.audio.setSettings(this.state.settings);
    if (this.worldStore) {
      try {
        await this.worldStore.init();
        const slot = await this.worldStore.getLastSlot();
        if (slot) {
          const meta = await this.worldStore.loadMeta(slot);
          if (meta) {
            this.hasSave = true;
            this.lastSlot = slot;
          }
        }
      } catch {
        this.hasSave = false;
      }
    }
    this.enterMenu();
  }

  _bindSimulation(simulation, kind, levelIndex = -1, { slot = null, runId = null } = {}) {
    this.simulation = simulation;
    this.sceneKind = kind;
    this.sceneId += 1;
    this.activeLevelIndex = kind === 'campaign' ? levelIndex : -1;
    this.zen = kind === 'zen';
    this.worldSlot = slot;
    this.runId = runId;
    this.autosaveClock = 0;
    this.afterglowTime = 0;
    this.hudClock = 0;
    this.lastPlayerMass = simulation.player?.mass ?? 0;

    this.controls.setEnabled(false);
    this.controls.release();
    this.renderer.setScene(simulation, {
      mode: kind === 'ambient' ? 'orbit' : 'follow',
    });
  }

  _startAmbient() {
    this._bindSimulation(createAmbientSimulation(), 'ambient', -1);
  }

  _buildWorldMeta() {
    const simulation = this.simulation;
    if (!simulation || !this.worldSlot || !this.runId) return null;
    const player = simulation.player;
    return {
      version: 2,
      slot: this.worldSlot,
      runId: this.runId,
      mode: simulation.mode,
      levelIndex: this.activeLevelIndex,
      levelId: simulation.levelId,
      seed: simulation.seed,
      startMass: simulation.startMass ?? simulation.referenceMass,
      targetMass: simulation.targetMass,
      referenceMass: simulation.referenceMass,
      time: simulation.time,
      timeScale: simulation.timeScale,
      targetTimeScale: simulation.targetTimeScale,
      originX: simulation.originX,
      originY: simulation.originY,
      player: player
        ? {
            x: player.x,
            y: player.y,
            vx: player.vx,
            vy: player.vy,
            mass: player.mass,
          }
        : null,
      stats: { ...simulation.stats },
      savedAt: Date.now(),
    };
  }

  _persistWorldBatch({ slot, runId, meta, entries, manager }) {
    if (!this.worldStore || !slot || !runId) return Promise.resolve();
    const sectors = entries.map((entry) => entry.record);
    return this.worldStore
      .saveWorld({ slot, runId, meta, sectors })
      .then(() => {
        manager?.acknowledgeSaved(entries);
        this.lastSlot = slot;
      })
      .catch(() => {
        // Persistence is best-effort; a blocked/full store must not interrupt
        // the living world. Dirty sectors remain available for the next try.
      });
  }

  /**
   * Capture synchronously, write asynchronously. Chained promises preserve
   * ordering and let a scene switch finish its last save without blocking.
   */
  _saveCurrentWorld() {
    const simulation = this.simulation;
    const slot = this.worldSlot;
    const runId = this.runId;
    if (
      !this.worldStore ||
      !slot ||
      !runId ||
      !simulation ||
      simulation.mode === 'ambient' ||
      !simulation.sectorManager
    ) {
      return this._saveChain;
    }
    const meta = this._buildWorldMeta();
    const entries = simulation.sectorManager.collectSaveBatch();
    const manager = simulation.sectorManager;
    this._saveChain = this._saveChain
      .then(() => this._persistWorldBatch({ slot, runId, meta, entries, manager }))
      .catch(() => {});
    return this._saveChain;
  }

  _flushCurrentWorld() {
    if (this.worldSlot && this.simulation?.sectorManager) {
      this._saveCurrentWorld();
    }
  }

  async _drainSaves() {
    try {
      await this._saveChain;
    } catch {
      // ignore
    }
  }

  _tickAutosave(dt) {
    if (!this.worldStore || !this.worldSlot) return;
    this.autosaveClock += dt;
    const interval = GAME_CONFIG.world.persistence.autosaveSeconds;
    if (this.autosaveClock < interval) return;
    this.autosaveClock = 0;
    this._saveCurrentWorld();
  }

  enterMenu() {
    this._flushCurrentWorld();
    this.state.phase = GamePhase.MENU;
    this._startAmbient();
    this.ui.updateAim({ visible: false });
    this.ui.setPhase(GamePhase.MENU, {
      phase: GamePhase.MENU,
      hasSave: this.hasSave,
    });
  }

  enterLevelSelect() {
    this._flushCurrentWorld();
    this.state.phase = GamePhase.LEVEL_SELECT;
    if (this.sceneKind !== 'ambient') this._startAmbient();
    this.controls.setEnabled(false);
    this.ui.updateAim({ visible: false });
    this.ui.setPhase(GamePhase.LEVEL_SELECT, { phase: GamePhase.LEVEL_SELECT });
  }

  _newRunId() {
    return `${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`;
  }

  _campaignSlot(levelIndex) {
    return `campaign-${levelIndex}`;
  }

  _worldCallbacks(slot, runId) {
    if (!this.worldStore) return { loadSector: null, onEvict: null };
    return {
      loadSector: ({ sx, sy }) => this.worldStore.loadSector(slot, sx, sy, runId),
      onEvict: (record) =>
        this.worldStore.saveSector(slot, runId, record).catch(() => {
          // A failed background write must not reject an unawaited promise.
        }),
    };
  }

  async _prepareFreshSlot(slot) {
    this.hasSave = false;
    this.lastSlot = slot;
    await this._drainSaves();
    if (!this.worldStore) {
      this.worldSlot = slot;
      this.runId = this._newRunId();
      return;
    }
    try {
      await this.worldStore.init();
      await this.worldStore.clearSlot(slot);
      await this.worldStore.setLastSlot(slot);
    } catch {
      // Persistence is optional; the universe still works without storage.
    }
    this.worldSlot = slot;
    this.runId = this._newRunId();
  }

  async startLevel(levelIndex) {
    if (
      !Number.isInteger(levelIndex) ||
      levelIndex < 0 ||
      levelIndex >= CAMPAIGN_LEVELS.length ||
      !this.state.isUnlocked(levelIndex)
    ) {
      return false;
    }

    const slot = this._campaignSlot(levelIndex);
    await this._prepareFreshSlot(slot);
    const callbacks = this._worldCallbacks(slot, this.runId);
    const simulation = createCampaignSimulation(levelIndex, callbacks);
    this._bindSimulation(simulation, 'campaign', levelIndex, {
      slot,
      runId: this.runId,
    });
    this.state.phase = GamePhase.PLAYING;
    this.controls.setEnabled(true);
    this.ui.setPhase(GamePhase.PLAYING, this._makePayload());
    this.hasSave = Boolean(this.worldStore);
    this.lastSlot = slot;
    this._saveCurrentWorld({ immediateMeta: true });
    return true;
  }

  async startZen() {
    const slot = 'zen';
    await this._prepareFreshSlot(slot);
    const callbacks = this._worldCallbacks(slot, this.runId);
    const simulation = createZenSimulation(callbacks);
    this._bindSimulation(simulation, 'zen', -1, {
      slot,
      runId: this.runId,
    });
    this.state.phase = GamePhase.PLAYING;
    this.controls.setEnabled(true);
    this.ui.setPhase(GamePhase.PLAYING, this._makePayload());
    this.hasSave = Boolean(this.worldStore);
    this.lastSlot = slot;
    this._saveCurrentWorld({ immediateMeta: true });
    return true;
  }

  /**
   * Resume the last saved universe. This is the only path that loads a world;
   * picking a chapter from the menu starts a fresh run intentionally.
   */
  async continueWorld() {
    if (!this.worldStore) return false;
    try {
      await this._drainSaves();
      await this.worldStore.init();
      const slot = (await this.worldStore.getLastSlot()) ?? this.lastSlot;
      if (!slot) return false;
      const meta = await this.worldStore.loadMeta(slot);
      if (!meta) {
        this.hasSave = false;
        return false;
      }
      const sectors = await this.worldStore.loadSectors(slot, meta.runId);
      const simulation = createResumedSimulation(
        meta,
        sectors,
        this._worldCallbacks(slot, meta.runId),
      );
      const kind = simulation.mode === 'zen' ? 'zen' : 'campaign';
      this._bindSimulation(simulation, kind, simulation.levelIndex, {
        slot,
        runId: meta.runId,
      });
      this.hasSave = true;
      this.lastSlot = slot;
      this.state.phase = GamePhase.PLAYING;
      this.controls.setEnabled(true);
      this.ui.setPhase(GamePhase.PLAYING, this._makePayload());
      return true;
    } catch {
      return false;
    }
  }

  restartCurrent() {
    if (this.sceneKind === 'campaign') return this.startLevel(this.activeLevelIndex);
    if (this.sceneKind === 'zen') return this.startZen();
    return false;
  }

  replayCurrent() {
    if (this.activeLevelIndex >= 0) return this.startLevel(this.activeLevelIndex);
    return this.startZen();
  }

  nextLevel() {
    const next = this.activeLevelIndex + 1;
    if (
      this.sceneKind === 'campaign' &&
      next < CAMPAIGN_LEVELS.length &&
      this.state.isUnlocked(next)
    ) {
      return this.startLevel(next);
    }
    this.enterLevelSelect();
    return false;
  }

  pauseGame() {
    if (this.state.phase !== GamePhase.PLAYING) return;
    this.state.phase = GamePhase.PAUSED;
    this.controls.setEnabled(false);
    this.ui.updateAim({ visible: false });
    this.ui.setPhase(GamePhase.PAUSED, this._makePayload());
    this._saveCurrentWorld();
  }

  resumeGame() {
    if (this.state.phase !== GamePhase.PAUSED) return;
    this.state.phase = GamePhase.PLAYING;
    this.controls.setEnabled(true);
    this.ui.setPhase(GamePhase.PLAYING, this._makePayload());
  }

  _makePayload() {
    const simulation = this.simulation;
    const phase = this.state.phase;
    const payload = {
      phase,
      zen: this.sceneKind === 'zen',
      levelIndex: this.activeLevelIndex,
      sceneId: this.sceneId,
      mass: 0,
      targetMass: null,
      progress: 0,
      timeScale: GAME_CONFIG.timeScale.default,
      canSlow: false,
      canFast: false,
      tutorialKey: null,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      speed: 0,
      radius: 0,
      maxSpeed: 98,
      ecosystemCount: 0,
      absorbed: 0,
      droplets: 0,
      gameTime: 0,
      sectorX: 0,
      sectorY: 0,
      sectorDensity: 0,
      sectorSize: simulation?.world?.sectorSize ?? 2048,
      sectorsGenerated: 0,
      activeBodies: 0,
      nearbyBodies: 0,
      infinite: false,
      worldWidth: null,
      worldHeight: null,
      viewWidth: 0,
      viewHeight: 0,
      mapWindowWidth: 0,
      mapWindowHeight: 0,
      mapBodies: [],
    };
    if (!simulation) return payload;

    const player = simulation.player;
    payload.mass = player?.mass ?? 0;
    const originX = simulation.originX ?? 0;
    const originY = simulation.originY ?? 0;
    payload.x = player ? player.x + originX : 0;
    payload.y = player ? player.y + originY : 0;
    payload.vx = player?.vx ?? 0;
    payload.vy = player?.vy ?? 0;
    payload.speed = player?.speed ?? 0;
    payload.radius = player?.radius ?? 0;
    payload.maxSpeed = simulation.playerSpeedLimit(player);
    payload.absorbed = simulation.stats.absorbed;
    payload.gameTime = simulation.time;
    payload.infinite = Boolean(simulation.infinite);
    payload.worldWidth = simulation.infinite ? null : simulation.world.width;
    payload.worldHeight = simulation.infinite ? null : simulation.world.height;
    payload.viewWidth = this.renderer.camera.width / Math.max(this.renderer.camera.zoom, 0.001);
    payload.viewHeight = this.renderer.camera.height / Math.max(this.renderer.camera.zoom, 0.001);
    payload.mapWindowWidth = payload.viewWidth * 1.35;
    payload.mapWindowHeight = payload.viewHeight * 1.35;
    const mapHalfWidth = payload.mapWindowWidth * 0.5;
    const mapHalfHeight = payload.mapWindowHeight * 0.5;

    let ordinaryCount = 0;
    let droplets = 0;
    const mapBodies = [];
    const advantage = simulation.config.physics.absorption.radiusAdvantage;
    const dangerRadius = player ? player.radius * (1 + advantage) : Infinity;
    const preyRadius = player ? player.radius / (1 + advantage) : 0;
    for (const body of simulation.bodies.values()) {
      if (!body.active) continue;
      if (body.kind === 'ordinary') ordinaryCount += 1;
      else if (body.kind === 'ejected') droplets += 1;
      if (body.isPlayer) continue;
      let risk = 1;
      if (body.kind === 'ejected') risk = 3;
      else if (body.radius >= dangerRadius) risk = 2;
      else if (body.radius <= preyRadius) risk = 0;
      const globalX = body.x + originX;
      const globalY = body.y + originY;
      if (
        Math.abs(globalX - payload.x) <= mapHalfWidth + body.radius &&
        Math.abs(globalY - payload.y) <= mapHalfHeight + body.radius
      ) {
        mapBodies.push([globalX, globalY, body.radius, risk, body.colorIndex]);
      }
    }
    if (mapBodies.length > 1100) {
      mapBodies.sort((a, b) => {
        const dax = a[0] - payload.x;
        const day = a[1] - payload.y;
        const dbx = b[0] - payload.x;
        const dby = b[1] - payload.y;
        return dax * dax + day * day - (dbx * dbx + dby * dby);
      });
      mapBodies.length = 1100;
    }
    payload.ecosystemCount = ordinaryCount;
    payload.droplets = droplets;
    payload.mapBodies = mapBodies;

    if (simulation.sectorManager) {
      const hud = simulation.sectorManager.getHudState();
      payload.sectorX = hud.sectorX;
      payload.sectorY = hud.sectorY;
      payload.sectorDensity = hud.sectorDensity;
      payload.sectorsGenerated = hud.sectorsGenerated;
      payload.activeBodies = hud.activeBodies;
      payload.nearbyBodies = hud.nearbyBodies;
    }
    payload.timeScale = simulation.timeScale;
    payload.canSlow =
      simulation.targetTimeScale > simulation.config.timeScale.min + 1e-6;
    payload.canFast =
      simulation.targetTimeScale < simulation.config.timeScale.max - 1e-6;

    if (this.sceneKind === 'campaign') {
      const level = CAMPAIGN_LEVELS[this.activeLevelIndex];
      payload.targetMass = simulation.targetMass;
      payload.tutorialKey = level.tutorialKey;
      const span = simulation.targetMass - simulation.startMass;
      payload.progress = span > 0
        ? clamp01((payload.mass - simulation.startMass) / span)
        : 0;
    }
    return payload;
  }

  _updateHud(realDt, force = false) {
    this.hudClock -= realDt;
    if (!force && this.hudClock > 0) return;
    this.hudClock = 0.08;
    this.ui.updateHud(this._makePayload());
  }

  _handleSimEvents(events) {
    const simulation = this.simulation;
    for (const event of events) {
      if (event.type === 'rebase') {
        this.renderer.shiftOrigin(event.shiftX, event.shiftY);
        continue;
      }
      if (event.type === 'ejected') {
        this.audio.playEject();
        continue;
      }
      if (event.type === 'absorbStart') {
        // Only substantial player meals get an audio cue. Background
        // predation stays silent, and absorbing invisible specks must not
        // become a wall of overlapping drain sounds.
        if (event.predatorIsPlayer && event.feedbackEligible) {
          this.audio.playAbsorb(event.mass);
        }
        continue;
      }
      if (event.type === 'absorbComplete') {
        if (event.predatorIsPlayer && event.feedbackEligible) {
          this.audio.playGrowth(event.absorbedMass);
        }
        continue;
      }
      if (event.type === 'victory') {
        this._finishVictory();
        return;
      }
      if (event.type === 'playerDefeated') {
        if (this.sceneKind === 'zen') {
          this._respawnZen();
        } else {
          this._finishDefeat();
          return;
        }
      }
    }

    if (simulation) this._updateHud(0, true);
  }

  _respawnZen() {
    const simulation = this.simulation;
    if (!simulation || this.sceneKind !== 'zen') return;
    const player = simulation.respawnPlayer();
    if (!player) return;
    this.controls.release();
    this.lastPlayerMass = player.mass;
    this.renderer.snapToPlayer(player, simulation.startMass);
    this.audio.playRespawn();
    this.ui.showToast(this.t('toast.respawn'));
    this._updateHud(0, true);
  }

  _finishVictory() {
    if (this.state.phase !== GamePhase.PLAYING) return;
    const simulation = this.simulation;
    const mass = simulation.player?.mass ?? this.lastPlayerMass;
    const time = simulation.time;
    const absorbed = simulation.stats.absorbed;

    this.state.completeLevel(this.activeLevelIndex, { mass, time });
    this.state.phase = GamePhase.VICTORY;
    this.controls.setEnabled(false);
    this.ui.updateAim({ visible: false });
    this.afterglowTime = 0;
    this.audio.playVictory();

    const payload = this._makePayload();
    payload.mass = mass;
    payload.time = time;
    payload.absorbed = absorbed;
    payload.isFinal = this.activeLevelIndex === CAMPAIGN_LEVELS.length - 1;
    payload.hasNext = this.activeLevelIndex < CAMPAIGN_LEVELS.length - 1;
    payload.tutorialKey = null;
    this.ui.setPhase(GamePhase.VICTORY, payload);
  }

  continueAfterVictory() {
    if (this.state.phase !== GamePhase.VICTORY) return false;
    const simulation = this.simulation;
    if (!simulation?.continueAfterVictory()) return false;
    this.state.phase = GamePhase.PLAYING;
    this.controls.setEnabled(true);
    this.ui.setPhase(GamePhase.PLAYING, this._makePayload());
    return true;
  }

  _finishDefeat() {
    if (this.state.phase !== GamePhase.PLAYING) return;
    const simulation = this.simulation;
    const mass = this.lastPlayerMass;
    const time = simulation.time;
    this.state.phase = GamePhase.DEFEAT;
    this.controls.setEnabled(false);
    this.ui.updateAim({ visible: false });
    this.afterglowTime = 0;
    this.audio.playDefeat();

    const payload = this._makePayload();
    payload.mass = mass;
    payload.time = time;
    payload.tutorialKey = null;
    this.ui.setPhase(GamePhase.DEFEAT, payload);
  }

  _setSetting(key, value) {
    const changed = this.state.setSetting(key, value);
    if (!changed) return;
    if (key === 'language') {
      this.i18n.setLanguage(value);
    }
    this.audio.setSettings(this.state.settings);
    if (!key.endsWith('Volume')) this.ui.refresh();
  }

  handleKey(action) {
    if (action === 'escape') {
      if (this.ui.settingsOpen) {
        this.ui.closeSettings();
        return;
      }
      if (this.state.phase === GamePhase.PLAYING) {
        this.pauseGame();
      } else if (this.state.phase === GamePhase.PAUSED) {
        this.resumeGame();
      } else if (this.state.phase === GamePhase.LEVEL_SELECT) {
        this.enterMenu();
      } else if (
        this.state.phase === GamePhase.VICTORY ||
        this.state.phase === GamePhase.DEFEAT
      ) {
        this.enterLevelSelect();
      }
      return;
    }

    if (action === 'debug') {
      this._requestDebugMode();
      return;
    }

    if (action === 'pause') {
      if (this.state.phase === GamePhase.PLAYING) this.pauseGame();
      else if (this.state.phase === GamePhase.PAUSED) this.resumeGame();
      return;
    }

    if (action === 'restart') {
      if (
        this.state.phase === GamePhase.PLAYING ||
        this.state.phase === GamePhase.PAUSED ||
        this.state.phase === GamePhase.VICTORY ||
        this.state.phase === GamePhase.DEFEAT
      ) {
        this.restartCurrent();
      }
      return;
    }

    if (
      (action === 'slower' || action === 'faster') &&
      this.state.phase === GamePhase.PLAYING &&
      this.simulation
    ) {
      this.simulation.changeTimeScale(action === 'faster' ? 1 : -1);
      this._updateHud(0, true);
    }
  }

  _requestDebugMode() {
    if (this.debugMode) return;
    if (
      this.state.phase !== GamePhase.PLAYING &&
      this.state.phase !== GamePhase.PAUSED
    ) {
      return;
    }
    if (typeof window === 'undefined' || typeof window.prompt !== 'function') return;

    const entered = window.prompt(this.t('debug.passwordPrompt'));
    if (entered === null) return;
    if (String(entered).trim() !== '0128') {
      this.ui.showToast(this.t('debug.wrongPassword'));
      return;
    }

    this.debugMode = true;
    this.ui.setDebugMode(true);
    this.ui.showToast(this.t('debug.enabled'));
  }

  _applyDebugValues(data = {}) {
    if (!this.debugMode || !this.simulation?.player) return;
    const simulation = this.simulation;
    const mass = Number(data.mass);
    const flow = Number(data.flow);
    let applied = false;

    if (Number.isFinite(mass) && mass > 0) {
      simulation.player.setMass(mass);
      applied = true;
    }
    if (Number.isFinite(flow) && flow > 0) {
      simulation.setDebugTimeScale(flow);
      applied = true;
    }
    if (!applied) {
      this.ui.showToast(this.t('debug.invalid'));
      return;
    }
    this._updateHud(0, true);
  }

  handleAction(action, data = {}) {
    this.audio.unlock();
    const silent =
      action === 'setting' ||
      action === 'dismiss-tutorial' ||
      action === 'debug' ||
      action === 'debug-disable';
    if (!silent) this.audio.playUi();

    switch (action) {
      case 'continue':
        this.continueWorld();
        break;
      case 'campaign':
        this.enterLevelSelect();
        break;
      case 'zen':
        this.startZen();
        break;
      case 'settings':
        if (this.ui.settingsOpen) this.ui.closeSettings();
        else this.ui.openSettings();
        break;
      case 'settings-close':
        this.ui.closeSettings();
        break;
      case 'language':
        this._setSetting('language', data.lang);
        break;
      case 'setting':
        this._setSetting(data.key, Number(data.value));
        break;
      case 'toggle-setting': {
        if (data.key === 'muted') {
          this._setSetting('muted', !this.state.settings.muted);
        } else if (data.key === 'invertAim') {
          this._setSetting('invertAim', data.value === 'true');
        }
        break;
      }
      case 'start-level':
        this.startLevel(Number(data.level));
        break;
      case 'menu':
        this.enterMenu();
        break;
      case 'level-select':
        this.enterLevelSelect();
        break;
      case 'next-level':
        this.nextLevel();
        break;
      case 'continue-victory':
        this.continueAfterVictory();
        break;
      case 'replay-level':
        this.replayCurrent();
        break;
      case 'pause':
        this.pauseGame();
        break;
      case 'resume':
        this.resumeGame();
        break;
      case 'restart':
        this.restartCurrent();
        break;
      case 'slower':
        this.handleKey('slower');
        break;
      case 'faster':
        this.handleKey('faster');
        break;
      case 'dismiss-tutorial':
        this.ui.dismissTutorial();
        break;
      case 'toggle-telemetry':
        this.ui.toggleTelemetry();
        break;
      case 'debug':
        this._applyDebugValues(data);
        break;
      case 'debug-disable':
        if (this.debugMode) {
          this.debugMode = false;
          this.ui.setDebugMode(false);
          this.ui.showToast(this.t('debug.disabled'));
        }
        break;
      default:
        break;
    }
  }

  onVisibilityChange(hidden) {
    if (hidden && this.state.phase === GamePhase.PLAYING) {
      this.pauseGame();
    } else if (hidden) {
      this._saveCurrentWorld();
    }
  }

  onPageHide() {
    this._saveCurrentWorld();
  }

  halt() {
    this.halted = true;
    this.controls.setEnabled(false);
  }

  /**
   * One real-time frame: simulate (or let the menu's ambient field breathe),
   * project the scene, and update HUD/reticle. Camera and UI always use real
   * delta; only physics and world animation use simulation time.
   */
  onFrame(rawDelta) {
    if (this.halted) return;
    let dt = Number.isFinite(rawDelta) ? rawDelta : 0;
    dt = Math.min(Math.max(dt, 0), GAME_CONFIG.physics.maxFrameDelta);
    this.realTime += dt;
    this.audio.update(dt);

    const simulation = this.simulation;
    if (!simulation) return;
    const phase = this.state.phase;

    if (phase === GamePhase.MENU || phase === GamePhase.LEVEL_SELECT) {
      simulation.update(dt, null);
      simulation.takeEvents();
      this.renderer.updateCamera(simulation, dt);
      this.renderer.render(simulation, { effectsDt: 0, emitEffects: false });
      this.ui.updateAim({ visible: false });
      return;
    }

    if (phase === GamePhase.PLAYING) {
      if (simulation.player) this.lastPlayerMass = simulation.player.mass;
      simulation.setViewport(
        this.renderer.camera.width / Math.max(this.renderer.camera.zoom, 1e-6),
        this.renderer.camera.height / Math.max(this.renderer.camera.zoom, 1e-6),
      );
      const pointer = this.controls.pointer;
      const pressed = this.controls.takePress();
      const engaged = pointer.engaged || pressed;
      const aim = this.renderer.camera.screenToWorld(pointer.screenX, pointer.screenY);

      simulation.update(dt, {
        engaged,
        aimX: aim.x,
        aimY: aim.y,
        invertAim: this.state.settings.invertAim,
      });
      if (simulation.player) this.lastPlayerMass = simulation.player.mass;

      const events = simulation.takeEvents();
      if (events.length > 0) {
        this.renderer.handleEvents(events, simulation);
        this._handleSimEvents(events);
      }

      if (this.state.phase === GamePhase.PLAYING) {
        this.renderer.updateCamera(simulation, dt);
        this.renderer.render(simulation, {
          effectsDt: dt * simulation.timeScale,
          emitEffects: true,
        });
        this._updateHud(dt);
        this.ui.updateAim({
          visible: pointer.inside,
          x: pointer.screenX,
          y: pointer.screenY,
          engaged: pointer.engaged || pressed,
          invertAim: this.state.settings.invertAim,
        });
        this._tickAutosave(dt);
      } else {
        this.renderer.updateCamera(simulation, dt);
        this.renderer.render(simulation, {
          effectsDt: dt * 0.35,
          emitEffects: false,
          visualTime: simulation.time,
        });
        this.ui.updateAim({ visible: false });
      }
      return;
    }

    if (phase === GamePhase.PAUSED) {
      this.renderer.updateCamera(simulation, dt);
      this.renderer.render(simulation, { effectsDt: 0, emitEffects: false });
      this.ui.updateAim({ visible: false });
      return;
    }

    if (phase === GamePhase.VICTORY || phase === GamePhase.DEFEAT) {
      this.afterglowTime += dt * 0.35;
      this.renderer.updateCamera(simulation, dt);
      this.renderer.render(simulation, {
        effectsDt: dt * 0.35,
        emitEffects: false,
        visualTime: simulation.time + this.afterglowTime,
      });
      this.ui.updateAim({ visible: false });
    }
  }
}
