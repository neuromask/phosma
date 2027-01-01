import { Container } from 'pixi.js';
import { Background } from './Background.js';
import { Camera2D } from './Camera2D.js';
import { Effects } from './Effects.js';
import { SphereRenderer } from './SphereRenderer.js';

/**
 * Composition root for the 2D render stack:
 * procedural backdrop -> world container -> pooled sphere meshes -> effects.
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
    this.sphereLayer = new Container({ label: 'Living spheres' });
    this.effectsLayer = new Container({ label: 'Light and dust' });
    this.world.addChild(this.sphereLayer, this.effectsLayer);
    this.stage.addChild(this.world);

    this.camera = new Camera2D();
    this.sphereRenderer = new SphereRenderer(this.sphereLayer);
    this.effects = new Effects(this.effectsLayer);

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

    this.background.update(
      this.camera,
      visualTime,
      simulation.world,
      this.sceneMode !== 'orbit',
    );
    this.sphereRenderer.sync(
      simulation.bodies,
      visualTime,
      this.camera.getVisibleRect(64),
    );
    this.effects.update(simulation, effectsDt, emitEffects);
  }
}
