import * as THREE from 'three';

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
  private readonly size = new THREE.Vector2();

  /** Borrow the live geometry of the opaque sheet, including deformed positions. */
  constructor(private readonly sheet: THREE.Mesh) {
    this.caster = new THREE.Mesh(sheet.geometry, this.material);
    this.scene.add(this.caster);
  }

  /** Return a device-pixel-aligned depth texture for sampling during the colour pass. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.OrthographicCamera) {
    renderer.getDrawingBufferSize(this.size);
    this.target.setSize(Math.max(1, this.size.x), Math.max(1, this.size.y));
    const previous = renderer.getRenderTarget();
    this.caster.geometry = this.sheet.geometry;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(previous);
    return this.target.depthTexture;
  }

  /** Release only resources owned by the auxiliary pass. */
  dispose() {
    this.material.dispose();
    this.target.dispose();
  }
}
