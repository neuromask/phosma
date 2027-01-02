import { GAME_CONFIG } from '../config/gameConfig.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * True 2D camera. The simulation never reads it; it only projects world
 * coordinates into CSS pixels and converts pointer coordinates back again.
 */
export class Camera2D {
  constructor(config = GAME_CONFIG.camera) {
    this.config = config;
    this.width = 1;
    this.height = 1;
    this.x = 0;
    this.y = 0;
    this.zoom = 1;
    this.baseZoom = 1;
    this.orbitZoom = 1;
    this.world = null;
    this.mode = 'follow';
  }

  setWorld(world) {
    this.world = world;
  }

  setViewport(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const viewportZoom = clamp(
      Math.min(this.width / this.config.baseWidth, this.height / this.config.baseHeight),
      this.config.minBaseZoom,
      this.config.maxBaseZoom,
    );
    // The authored title-screen constellation keeps the original viewport fit.
    // Gameplay frames the same world closer by a fixed multiplier; the
    // mass-dependent growth below still scales relative to this baseline.
    this.orbitZoom = viewportZoom;
    this.baseZoom = viewportZoom * (this.config.framingScale ?? 1);
    if (this.world) this.clampToWorld();
  }

  targetZoomFor(player, startMass) {
    if (!player) return this.baseZoom;
    const reference = Math.max(startMass ?? player.mass, 1e-6);
    // Radius ratio = sqrt(initialMass / currentMass), since radius is
    // proportional to sqrt(mass) for every body. Using radii (not mass)
    // keeps the visual zoom tied to the player's actual physical size.
    const radiusRatio = Math.sqrt(reference / Math.max(player.mass, 1e-6));
    const growth = clamp(
      Math.pow(radiusRatio, this.config.growthExponent),
      this.config.minGrowthZoom,
      this.config.maxGrowthZoom ?? 64,
    );
    return this.baseZoom * growth;
  }

  snapTo(x, y, zoom = null) {
    this.x = x;
    this.y = y;
    if (zoom !== null) this.zoom = zoom;
    this.clampToWorld();
  }

  follow(player, startMass, realDt) {
    if (!player) return;
    const dt = Math.max(0, Math.min(realDt, 0.1));
    const positionEase = 1 - Math.exp(-dt * this.config.followRate);
    const zoomEase = 1 - Math.exp(-dt * this.config.zoomRate);
    // A small velocity look-ahead opens more of the world in the direction of
    // travel; it is purely visual and never changes the player's physics.
    const lookLimit = this.config.lookAheadLimit;
    const lookX = clamp(player.vx * this.config.lookAhead, -lookLimit, lookLimit);
    const lookY = clamp(player.vy * this.config.lookAhead, -lookLimit, lookLimit);
    this.x += (player.x + lookX - this.x) * positionEase;
    this.y += (player.y + lookY - this.y) * positionEase;
    const targetZoom = this.targetZoomFor(player, startMass);
    this.zoom += (targetZoom - this.zoom) * zoomEase;
    this.clampToWorld();
  }

  /**
   * Menu drift: a slow Lissajous path through the ambient world. Real-time
   * frame delta controls smoothing, just as it does for gameplay.
   */
  orbit(world, time, realDt, snap = false) {
    this.world = world;
    const centerX = world.width * 0.5;
    const centerY = world.height * 0.5;
    const targetX =
      centerX +
      (Math.sin(time * 0.07) + 0.4 * Math.sin(time * 0.029 + 1.3)) *
        world.width *
        this.config.orbitOffsetX;
    const targetY =
      centerY +
      (Math.cos(time * 0.055) + 0.5 * Math.sin(time * 0.037)) *
        world.height *
        this.config.orbitOffsetY;
    const targetZoom =
      this.orbitZoom * (1.03 + 0.05 * Math.sin(time * 0.043 + 0.6));

    if (snap || realDt <= 0) {
      this.x = targetX;
      this.y = targetY;
      this.zoom = targetZoom;
    } else {
      const dt = Math.min(realDt, 0.1);
      const ease = 1 - Math.exp(-dt * 0.9);
      this.x += (targetX - this.x) * ease;
      this.y += (targetY - this.y) * ease;
      this.zoom += (targetZoom - this.zoom) * ease;
    }
    this.clampToWorld();
  }

  clampToWorld() {
    if (!this.world) return;
    if (this.world.infinite) return;
    const halfWidth = this.width / (2 * this.zoom);
    const halfHeight = this.height / (2 * this.zoom);
    const { width, height } = this.world;

    if (width <= halfWidth * 2) this.x = width * 0.5;
    else this.x = clamp(this.x, halfWidth, width - halfWidth);

    if (height <= halfHeight * 2) this.y = height * 0.5;
    else this.y = clamp(this.y, halfHeight, height - halfHeight);
  }

  worldToScreen(x, y) {
    return {
      x: (x - this.x) * this.zoom + this.width * 0.5,
      y: (y - this.y) * this.zoom + this.height * 0.5,
    };
  }

  screenToWorld(x, y) {
    return {
      x: this.x + (x - this.width * 0.5) / this.zoom,
      y: this.y + (y - this.height * 0.5) / this.zoom,
    };
  }

  getVisibleRect(padding = 0) {
    const halfWidth = this.width / (2 * this.zoom) + padding;
    const halfHeight = this.height / (2 * this.zoom) + padding;
    return {
      left: this.x - halfWidth,
      right: this.x + halfWidth,
      top: this.y - halfHeight,
      bottom: this.y + halfHeight,
    };
  }
}
