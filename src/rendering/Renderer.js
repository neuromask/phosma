import { Container } from 'pixi.js';
import { AggregateRenderer } from './AggregateRenderer.js';
import { Background } from './Background.js';
import { Camera2D } from './Camera2D.js';
import { Effects } from './Effects.js';
import { SphereRenderer } from './SphereRenderer.js';

/**
 * Composition root for the 2D render stack:
 * procedural backdrop -> world container -> pooled sphere meshes -> effects.
 * Additive halo rings sit behind the spheres so they cannot cover ejected
 * droplets or any other body; particles and trails stay in front.
 * The camera only changes container transforms, never a simulation body.
 */
export class Renderer {
  constructor(app) {
    this.app = app;
    this.stage = app.stage;
    this.width = app.renderer.width;
    this.height = app.renderer.height;

    this.background = new Background();
    this.stage.addChild(this.background.mesh);

    this.world = new Container({ label: 'World' });
    this.world.eventMode = 'none';
    this.aggregateLayer = new Container({ label: 'Distant population haze' });
    this.ringEffectsLayer = new Container({ label: 'Halo rings behind bodies' });
    this.sphereLayer = new Container({ label: 'Living spheres' });
    this.effectsLayer = new Container({ label: 'Light and dust' });
    this.world.addChild(
      this.aggregateLayer,
      this.ringEffectsLayer,
      this.sphereLayer,
      this.effectsLayer,
    );
    this.stage.addChild(this.world);

    this.camera = new Camera2D();
    this.aggregateRenderer = new AggregateRenderer(this.aggregateLayer);
    this.sphereRenderer = new SphereRenderer(this.sphereLayer);
    this.effects = new Effects(this.effectsLayer, {
      ringLayer: this.ringEffectsLayer,
    });

    this.sceneMode = 'follow';
    this.currentSimulation = null;
  }

  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.setViewport(this.width, this.height);
    this.background.resize(this.width, this.height);
  }

  /**
   * Bind a simulation to the renderer. This is the only bridge: simulation
   * objects remain plain physics bodies and are read, never modified here.
   */
  setScene(simulation, { mode = 'follow' } = {}) {
    this.currentSimulation = simulation;
    this.sceneMode = mode;
    this.sphereRenderer.clear();
    this.aggregateRenderer.clear();
    this.effects.clear();
    this.camera.setWorld(simulation.world);
    this.camera.mode = mode;

    if (mode === 'orbit') {
      this.camera.orbit(simulation.world, simulation.time, 0, true);
    } else {
      const player = simulation.player;
      if (player) {
        this.camera.snapTo(
          player.x,
          player.y,
          this.camera.targetZoomFor(player, simulation.startMass),
        );
      }
    }
  }

  snapToPlayer(player, startMass) {
    if (!player) return;
    this.camera.snapTo(
      player.x,
      player.y,
      this.camera.targetZoomFor(player, startMass),
    );
  }

  /**
   * Floating-origin rebase in presentation space. The simulation has already
   * shifted body coordinates; shifting the camera and free particles by the
   * same amount keeps the frame visually identical. The background derives
   * its scroll from origin + camera, so that sum is unchanged as well.
   */
  shiftOrigin(shiftX, shiftY) {
    if (!Number.isFinite(shiftX) || !Number.isFinite(shiftY)) return;
    this.camera.x -= shiftX;
    this.camera.y -= shiftY;
    this.effects.shiftOrigin(-shiftX, -shiftY);
  }

  updateCamera(simulation, realDt) {
    if (this.sceneMode === 'orbit') {
      this.camera.orbit(simulation.world, simulation.time, realDt, false);
      return;
    }
    const player = simulation.player;
    if (player) this.camera.follow(player, simulation.startMass, realDt);
  }

  handleEvents(events, simulation) {
    this.effects.handleEvents(events, simulation);
  }

  render(simulation, { effectsDt = 0, emitEffects = false, visualTime = simulation.time } = {}) {
    // World-container camera transform: screen = (world - camera) * zoom + half.
    this.world.position.set(this.width * 0.5, this.height * 0.5);
    this.world.scale.set(this.camera.zoom);
    this.world.pivot.set(this.camera.x, this.camera.y);

    const backgroundCamera = simulation.world.infinite
      ? {
          x: this.camera.x + (simulation.originX ?? 0),
          y: this.camera.y + (simulation.originY ?? 0),
          width: this.width,
          height: this.height,
          zoom: this.camera.zoom,
        }
      : this.camera;
    this.background.update(
      backgroundCamera,
      visualTime,
      simulation.world.infinite ? null : simulation.world,
      this.sceneMode !== 'orbit' && !simulation.world.infinite,
    );
    this.sphereRenderer.sync(
      simulation.bodies,
      visualTime,
      this.camera.getVisibleRect(64),
      this.camera.zoom,
      simulation.player?.radius ?? 0,
    );
    const aggregates = simulation.sectorManager
      ? simulation.sectorManager.getVisualAggregates(
          this.camera.getVisibleRect(160),
          this.camera.zoom,
        )
      : [];
    this.aggregateRenderer.sync(aggregates, visualTime, this.camera.zoom);
    this.effects.update(simulation, effectsDt, emitEffects);
  }
}
