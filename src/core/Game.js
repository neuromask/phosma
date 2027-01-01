import { CAMPAIGN_LEVELS } from '../config/levels.js';
import { GAME_CONFIG } from '../config/gameConfig.js';
import { GamePhase } from './GameState.js';
import {
  createAmbientSimulation,
  createCampaignSimulation,
  createZenSimulation,
} from './WorldFactory.js';

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/**
 * Game flow and frame orchestration. It is the only place that knows about
 * both gameplay and presentation: Simulation stays pure physics, Renderer
 * only reads bodies, and UI only receives plain view models.
 */
export class Game {
  constructor({ state, renderer, controls, audio, ui, i18n }) {
    this.state = state;
    this.renderer = renderer;
    this.controls = controls;
    this.audio = audio;
    this.ui = ui;
    this.i18n = i18n;

    this.simulation = null;
    this.sceneKind = 'ambient';
    this.sceneId = 0;
    this.activeLevelIndex = -1;
    this.zen = false;

    this.realTime = 0;
    this.afterglowTime = 0;
    this.hudClock = 0;
    this.lastPlayerMass = 0;
    this.halted = false;

    this.controls.onKey = (action, event) => this.handleKey(action, event);
    this.controls.onGesture = () => {
      this.audio.unlock();
    };
    this.controls.setEnabled(false);
  }

  t(key, variables) {
    return this.i18n.t(key, variables);
  }

  start() {
    this.audio.setSettings(this.state.settings);
    this.enterMenu();
  }

  _bindSimulation(simulation, kind, levelIndex = -1) {
    this.simulation = simulation;
    this.sceneKind = kind;
    this.sceneId += 1;
    this.activeLevelIndex = kind === 'campaign' ? levelIndex : -1;
    this.zen = kind === 'zen';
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

  enterMenu() {
    this.state.phase = GamePhase.MENU;
    this._startAmbient();
    this.ui.updateAim({ visible: false });
    this.ui.setPhase(GamePhase.MENU, { phase: GamePhase.MENU });
  }

  enterLevelSelect() {
    this.state.phase = GamePhase.LEVEL_SELECT;
    if (this.sceneKind !== 'ambient') this._startAmbient();
    this.controls.setEnabled(false);
    this.ui.updateAim({ visible: false });
    this.ui.setPhase(GamePhase.LEVEL_SELECT, { phase: GamePhase.LEVEL_SELECT });
  }

  startLevel(levelIndex) {
    if (
      !Number.isInteger(levelIndex) ||
      levelIndex < 0 ||
      levelIndex >= CAMPAIGN_LEVELS.length ||
      !this.state.isUnlocked(levelIndex)
    ) {
      return false;
    }

    const simulation = createCampaignSimulation(levelIndex);
    this._bindSimulation(simulation, 'campaign', levelIndex);
    this.state.phase = GamePhase.PLAYING;
    this.controls.setEnabled(true);
    this.ui.setPhase(GamePhase.PLAYING, this._makePayload());
    return true;
  }

  startZen() {
    const simulation = createZenSimulation();
    this._bindSimulation(simulation, 'zen', -1);
    this.state.phase = GamePhase.PLAYING;
    this.controls.setEnabled(true);
    this.ui.setPhase(GamePhase.PLAYING, this._makePayload());
    return true;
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
      timeScale: 0.5,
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
      rimDistance: 0,
      rimProximity: 0,
      worldWidth: 0,
      worldHeight: 0,
      viewWidth: 0,
      viewHeight: 0,
      mapBodies: [],
    };
    if (!simulation) return payload;

    const player = simulation.player;
    payload.mass = player?.mass ?? 0;
    payload.x = player?.x ?? 0;
    payload.y = player?.y ?? 0;
    payload.vx = player?.vx ?? 0;
    payload.vy = player?.vy ?? 0;
    payload.speed = player?.speed ?? 0;
    payload.radius = player?.radius ?? 0;
    payload.maxSpeed = simulation.playerSpeedLimit(player);
    payload.absorbed = simulation.stats.absorbed;
    payload.gameTime = simulation.time;
    payload.worldWidth = simulation.world.width;
    payload.worldHeight = simulation.world.height;
    payload.viewWidth = this.renderer.camera.width / Math.max(this.renderer.camera.zoom, 0.001);
    payload.viewHeight = this.renderer.camera.height / Math.max(this.renderer.camera.zoom, 0.001);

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
      mapBodies.push([body.x, body.y, body.radius, risk, body.colorIndex]);
    }
    payload.ecosystemCount = ordinaryCount;
    payload.droplets = droplets;
    payload.mapBodies = mapBodies;

    if (player) {
      payload.rimDistance = Math.max(
        0,
        Math.min(
          player.x,
          simulation.world.width - player.x,
          player.y,
          simulation.world.height - player.y,
        ),
      );
      // The gauge spans the whole inward approach, not just the visual rim
      // reach: 0 at the centre of the shorter world axis, 1 at the boundary.
      // It therefore begins filling long before the glowing edge enters view.
      const rimSpan = Math.max(
        1,
        Math.min(simulation.world.width, simulation.world.height) * 0.5,
      );
      payload.rimProximity = clamp01(1 - payload.rimDistance / rimSpan);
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
      if (event.type === 'ejected') {
        this.audio.playEject();
        continue;
      }
      if (event.type === 'absorbStart') {
        this.audio.playAbsorb(event.mass);
        continue;
      }
      if (event.type === 'absorbComplete') {
        if (event.predatorIsPlayer) this.audio.playGrowth(event.absorbedMass);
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

  handleAction(action, data = {}) {
    this.audio.unlock();
    const silent = action === 'setting' || action === 'dismiss-tutorial';
    if (!silent) this.audio.playUi();

    switch (action) {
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
      default:
        break;
    }
  }

  onVisibilityChange(hidden) {
    if (hidden && this.state.phase === GamePhase.PLAYING) {
      this.pauseGame();
    }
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
