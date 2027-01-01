import { Sprite, Texture } from 'pixi.js';
import {
  GAME_CONFIG,
  PALETTE,
} from '../config/gameConfig.js';
import { paletteToRgb } from './colors.js';

function makeHazeTexture() {
  const size = GAME_CONFIG.rendering.aggregateTextureSize;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const center = size * 0.5;
  const gradient = context.createRadialGradient(center, center, 0, center, center, center);
  gradient.addColorStop(0, 'rgba(255,255,255,0.95)');
  gradient.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  gradient.addColorStop(0.48, 'rgba(255,255,255,0.16)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return Texture.from(canvas);
}

/**
 * Visual-only LOD layer. Distant and/or sub-pixel populations become soft
 * glowing aggregations. The sprite radius is an artistic envelope: it carries
 * no mass, collision radius or gameplay authority. The real physics remains
 * in the sector manager's active bodies.
 */
export class AggregateRenderer {
  constructor(layer) {
    this.layer = layer;
    this.layer.sortableChildren = true;
    this.texture = makeHazeTexture();
    this.sprites = [];
    this.free = [];
    this.active = [];
    this.palette = PALETTE.map(paletteToRgb);
    this.visible = true;
  }

  _acquire() {
    const pooled = this.free.pop();
    if (pooled) {
      pooled.visible = true;
      pooled.alpha = 0;
      return pooled;
    }
    const sprite = new Sprite(this.texture);
    sprite.anchor.set(0.5);
    sprite.blendMode = 'add';
    sprite.eventMode = 'none';
    sprite.visible = false;
    this.layer.addChild(sprite);
    this.sprites.push(sprite);
    return sprite;
  }

  _release(sprite) {
    sprite.visible = false;
    this.free.push(sprite);
  }

  sync(aggregates, time, zoom) {
    for (const sprite of this.active) {
      sprite.visible = false;
      this.free.push(sprite);
    }
    this.active.length = 0;
    let index = 0;
    const limit = GAME_CONFIG.world.render.aggregateLimit;
    for (const aggregate of aggregates) {
      if (index >= limit) break;
      const sprite = this._acquire();
      const palette = this.palette[
        ((aggregate.colorIndex % this.palette.length) + this.palette.length) %
          this.palette.length
      ];
      const twinkle = 0.86 + 0.14 * Math.sin(time * 0.7 + aggregate.colorIndex * 1.7 + aggregate.x * 0.0007);
      const visualRadius = aggregate.radius * (1.05 + 0.12 * Math.min(1, zoom * 4));
      // The texture itself has a soft halo that reaches its full radius. A
      // world-space radius therefore maps directly to half the sprite size.
      sprite.position.set(aggregate.x, aggregate.y);
      sprite.scale.set(visualRadius / (this.texture.width * 0.5));
      sprite.alpha = Math.min(0.42, aggregate.alpha * twinkle);
      sprite.tint = palette.glowNumber;
      sprite.visible = true;
      this.active.push(sprite);
      index += 1;
    }
  }

  clear() {
    for (const sprite of this.active) this._release(sprite);
    this.active.length = 0;
  }

  destroy() {
    this.clear();
    for (const sprite of this.sprites) sprite.destroy({ texture: false, textureSource: false });
    this.sprites.length = 0;
    this.texture.destroy(true);
  }
}
