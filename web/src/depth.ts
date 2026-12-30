import * as THREE from 'three';
import type { Sheet } from './paper';
import { PaperLight } from './shadow';

/** Offscreen paper depth for local overlap shading. Markers and lines never enter this pass. */
export class PaperDepth {
  private readonly scene = new THREE.Scene();
  private readonly eye = new THREE.Matrix4();
  private readonly projection = new THREE.Matrix4();
  private positionVersion = -1;
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    depthBuffer: true,
    stencilBuffer: false,
  });
  private readonly caster: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly light: PaperLight;
  private readonly depthRange = new THREE.Vector2();
  private readonly size = new THREE.Vector2();

  /** Borrow the live geometry of the opaque sheet, including deformed positions. */
  constructor(private readonly sheet: Sheet) {
    this.light = new PaperLight(sheet);
    this.sheet.material.uniforms.depthRange = { value: this.depthRange };
    this.sheet.material.uniforms.surfaceChart = { value: this.target.texture };
    this.caster = new THREE.Mesh(
      sheet.geometry,
      new THREE.ShaderMaterial({
        uniforms: sheet.material.uniforms,
        side: THREE.DoubleSide,
        vertexShader: `
        varying vec2 materialUV;
        void main() {
          materialUV = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
        fragmentShader: `
        uniform vec2 sheetSize;
        varying vec2 materialUV;
        void main() {
          gl_FragColor = vec4(materialUV / max(sheetSize, vec2(1.e-8)), 0., 1.);
        }`,
      }),
    );
    this.scene.add(this.caster);
  }

  /** Return a device-pixel-aligned depth texture for sampling during the colour pass. */
  render(
    renderer: THREE.WebGLRenderer,
    camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
  ) {
    camera.updateWorldMatrix(true, false);
    this.depthRange.set(camera.near, camera.far);
    renderer.getDrawingBufferSize(this.size);
    // Pointer annotations do not affect either the opaque sheet or the
    // directional shadow. A new lens, scale, geometry or pose invalidates it.
    const geometry = this.sheet.geometry;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    if (
      this.caster.geometry === geometry &&
      this.positionVersion === position.version &&
      this.target.width === this.size.x &&
      this.target.height === this.size.y &&
      this.eye.equals(camera.matrixWorld) &&
      this.projection.equals(camera.projectionMatrix)
    )
      return this.target.depthTexture;
    this.positionVersion = -1;
    this.target.setSize(Math.max(1, this.size.x), Math.max(1, this.size.y));
    const previous = renderer.getRenderTarget();
    this.caster.geometry = this.sheet.geometry;
    try {
      this.light.render(renderer, camera);
      renderer.setRenderTarget(this.target);
      renderer.render(this.scene, camera);
      this.eye.copy(camera.matrixWorld);
      this.projection.copy(camera.projectionMatrix);
      this.positionVersion = position.version;
    } finally {
      renderer.setRenderTarget(previous);
    }
    return this.target.depthTexture;
  }

  /** Release only resources owned by the auxiliary pass. */
  dispose() {
    this.caster.material.dispose();
    this.light.dispose();
    this.target.dispose();
  }
}
