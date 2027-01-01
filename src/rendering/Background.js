import {
  Mesh,
  MeshGeometry,
  Shader,
  UniformGroup,
} from 'pixi.js';
import {
  BACKGROUND_FRAGMENT,
  BACKGROUND_VERTEX,
} from './shaders.js';

/**
 * Full-screen procedural deep-space field. Stars, dust and nebula all shift at
 * different rates against the 2D camera, creating parallax without any 3D.
 */
export class Background {
  constructor() {
    this.uniforms = new UniformGroup({
      uResolution: { value: new Float32Array([1, 1]), type: 'vec2<f32>' },
      uCamera: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
      uWorldSize: { value: new Float32Array([1, 1]), type: 'vec2<f32>' },
      uViewSize: { value: new Float32Array([1, 1]), type: 'vec2<f32>' },
      uBoundary: { value: 0, type: 'f32' },
      uTime: { value: 0, type: 'f32' },
    });

    this.shader = Shader.from({
      gl: { vertex: BACKGROUND_VERTEX, fragment: BACKGROUND_FRAGMENT },
      resources: { background: this.uniforms },
    });

    const geometry = new MeshGeometry({
      positions: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });

    this.mesh = new Mesh({ geometry, shader: this.shader, label: 'Cosmic background' });
    this.mesh.eventMode = 'none';
  }

  resize(width, height) {
    const fields = this.uniforms.uniforms;
    fields.uResolution[0] = width;
    fields.uResolution[1] = height;
    this.uniforms.update();
  }

  update(camera, time, world = null, boundary = false) {
    const fields = this.uniforms.uniforms;
    fields.uCamera[0] = camera.x;
    fields.uCamera[1] = camera.y;
    fields.uWorldSize[0] = world?.width ?? 1;
    fields.uWorldSize[1] = world?.height ?? 1;
    fields.uViewSize[0] = camera.width / Math.max(camera.zoom, 0.001);
    fields.uViewSize[1] = camera.height / Math.max(camera.zoom, 0.001);
    fields.uBoundary = boundary && world ? 1 : 0;
    fields.uTime = time;
    this.uniforms.update();
  }
}
