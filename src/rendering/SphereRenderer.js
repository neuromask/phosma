import {
  GlProgram,
  Mesh,
  MeshGeometry,
  Shader,
  UniformGroup,
} from 'pixi.js';
import {
  GAME_CONFIG,
  PALETTE,
  PLAYER_PALETTE,
} from '../config/gameConfig.js';
import {
  copyRgb,
  paletteToRgb,
} from './colors.js';
import {
  SPHERE_FRAGMENT,
  SPHERE_VERTEX,
} from './shaders.js';
import { screenRadiusOf } from './bodyLod.js';

const EXTENT = GAME_CONFIG.rendering.sphereExtent;
const RGB_PALETTES = PALETTE.map(paletteToRgb);
const playerPalette = paletteToRgb(PLAYER_PALETTE);

function makeSphereUniforms() {
  return new UniformGroup({
    uTime: { value: 0, type: 'f32' },
    uSeed: { value: 0, type: 'f32' },
    uKind: { value: 0, type: 'f32' },
    uEnergy: { value: 0, type: 'f32' },
    uAlpha: { value: 1, type: 'f32' },
    uCore: { value: new Float32Array(3), type: 'vec3<f32>' },
    uMid: { value: new Float32Array(3), type: 'vec3<f32>' },
    uEdge: { value: new Float32Array(3), type: 'vec3<f32>' },
    uRim: { value: new Float32Array(3), type: 'vec3<f32>' },
    uGlow: { value: new Float32Array(3), type: 'vec3<f32>' },
  });
}

/**
 * Draws every gameplay sphere with one custom PixiJS 8 mesh shader. Each body
 * owns a pooled mesh + small uniform group, while all meshes share one quad
 * geometry and one compiled GL program. No renderer code writes physics.
 */
export class SphereRenderer {
  constructor(layer) {
    this.layer = layer;
    this.layer.sortableChildren = true;
    this.active = new Map();
    this.free = [];
    this.items = [];
    this._seen = new Set();

    this.geometry = new MeshGeometry({
      positions: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });

    this.glProgram = GlProgram.from({
      vertex: SPHERE_VERTEX,
      fragment: SPHERE_FRAGMENT,
      name: 'phosma-sphere',
    });

    this._glowPlayer = new Float32Array(playerPalette.glow);
    this._glowByColor = RGB_PALETTES.map((palette) => palette.glow);
  }

  _createItem() {
    const uniforms = makeSphereUniforms();
    const shader = new Shader({
      glProgram: this.glProgram,
      resources: { sphere: uniforms },
    });
    const mesh = new Mesh({
      geometry: this.geometry,
      shader,
      label: 'Luminous cell',
    });
    mesh.eventMode = 'none';
    mesh.visible = false;
    this.layer.addChild(mesh);
    const item = {
      mesh,
      shader,
      uniforms: uniforms.uniforms,
      group: uniforms,
      palette: null,
      kind: -1,
    };
    this.items.push(item);
    return item;
  }

  _acquire() {
    const item = this.free.pop() ?? this._createItem();
    item.mesh.visible = true;
    return item;
  }

  _release(id, item) {
    this.active.delete(id);
    item.mesh.visible = false;
    this.free.push(item);
  }

  /**
   * @param {Map<number, import('../physics/Body.js').Body>} bodies
   * @param {number} time simulation visual time
   * @param {{left:number,right:number,top:number,bottom:number}} visible
   */
  sync(bodies, time, visible, zoom = 1) {
    this._seen.clear();
    const limitPad = 8;
    const minPixels = GAME_CONFIG.rendering.minSpherePixels;

    for (const body of bodies.values()) {
      if (!body.active) continue;

      const reach = body.radius * EXTENT + limitPad;
      if (
        body.x + reach < visible.left ||
        body.x - reach > visible.right ||
        body.y + reach < visible.top ||
        body.y - reach > visible.bottom
      ) {
        continue;
      }

      // Visibility only. Physics mass/radius are never touched. Every visible
      // planet is a full shader mesh; bodies below the sub-pixel threshold are
      // represented by the aggregate haze.
      const screenRadius = screenRadiusOf(body, zoom);
      if (screenRadius < minPixels) {
        continue;
      }

      this._seen.add(body.id);
      let item = this.active.get(body.id);
      if (!item) {
        item = this._acquire();
        this.active.set(body.id, item);
        item.palette = null;
        item.kind = -1;
      }

      const isEjected = body.kind === 'ejected';
      const palette =
        body.isPlayer || (isEjected && body.colorIndex < 0)
          ? playerPalette
          : RGB_PALETTES[
              ((body.colorIndex % RGB_PALETTES.length) + RGB_PALETTES.length) %
                RGB_PALETTES.length
            ];

      if (item.palette !== palette) {
        copyRgb(item.uniforms.uCore, palette.core);
        copyRgb(item.uniforms.uMid, palette.mid);
        copyRgb(item.uniforms.uEdge, palette.edge);
        copyRgb(item.uniforms.uRim, palette.rim);
        copyRgb(item.uniforms.uGlow, palette.glow);
        item.palette = palette;
      }

      const kind = body.isPlayer ? 1 : isEjected ? 2 : 0;
      let energy = 0;
      if (body.isPlayer) {
        if (body.absorbedById !== null) {
          energy = 0.52 + 0.24 * Math.sin(time * 7.2 + body.seed * 30);
        } else if (
          body.absorbingVictimIds.some(
            (victimId) => bodies.get(victimId)?.absorbFeedbackEligible === true,
          )
        ) {
          energy = 0.46 + 0.18 * Math.sin(time * 4.3 + body.seed * 17);
        }
      }

      const mesh = item.mesh;
      mesh.position.set(body.x, body.y);
      mesh.scale.set(Math.max(body.radius, 0.15));
      mesh.zIndex = body.isPlayer
        ? 20000
        : isEjected
          ? 1000
          : 2000 + body.radius * 12;

      item.uniforms.uTime = time;
      item.uniforms.uSeed = body.seed;
      item.uniforms.uKind = kind;
      item.uniforms.uEnergy = energy;
      item.uniforms.uAlpha = 1;
      item.group.update();
    }

    for (const id of [...this.active.keys()]) {
      if (!this._seen.has(id)) {
        this._release(id, this.active.get(id));
      }
    }
  }

  clear() {
    for (const [id, item] of [...this.active.entries()]) {
      this._release(id, item);
    }
    this._seen.clear();
  }

  destroy() {
    this.clear();
    for (const item of this.items) {
      item.shader.destroy(false);
      item.mesh.destroy({ texture: false, textureSource: false });
    }
    this.items.length = 0;
    this.geometry.destroy(true);
  }
}
