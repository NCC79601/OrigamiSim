import * as THREE from 'three';
import type { Sheet } from './paper';
import { PaperLight } from './shadow';

/** Offscreen paper depth for local overlap shading. Markers and lines never enter this pass. */
export class PaperDepth {
  private readonly scene = new THREE.Scene();
  private readonly material = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
    colorWrite: false,
  });
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    depthBuffer: true,
    stencilBuffer: false,
  });
  private readonly caster: THREE.Mesh;
  private readonly light: PaperLight;
  private readonly depthRange = new THREE.Vector2();
  private readonly size = new THREE.Vector2();

  /** Borrow the live geometry of the opaque sheet, including deformed positions. */
  constructor(private readonly sheet: Sheet) {
    this.light = new PaperLight(sheet);
    this.sheet.material.uniforms.depthRange = { value: this.depthRange };
    this.caster = new THREE.Mesh(sheet.geometry, this.material);
    this.scene.add(this.caster);
  }

  /** Return a device-pixel-aligned depth texture for sampling during the colour pass. */
  render(
    renderer: THREE.WebGLRenderer,
    camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
  ) {
    this.depthRange.set(camera.near, camera.far);
    renderer.getDrawingBufferSize(this.size);
    this.target.setSize(Math.max(1, this.size.x), Math.max(1, this.size.y));
    const previous = renderer.getRenderTarget();
    this.caster.geometry = this.sheet.geometry;
    try {
      this.light.render(renderer, camera);
      renderer.setRenderTarget(this.target);
      renderer.render(this.scene, camera);
    } finally {
      renderer.setRenderTarget(previous);
    }
    return this.target.depthTexture;
  }

  /** Release only resources owned by the auxiliary pass. */
  dispose() {
    this.material.dispose();
    this.light.dispose();
    this.target.dispose();
  }
}
