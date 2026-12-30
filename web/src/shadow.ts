import * as THREE from 'three';
import type { Sheet } from './paper';

const direction = new THREE.Vector3(-0.68, 0.64, 1.15).normalize();
const resolution = 1024;
// The two ground samples cover approximately 3.1 mm and 10.9 mm.
const referenceTexel = 0.00078;

// The same light-space silhouette casts onto a horizontal receiver below the
// whole sheet. Its colour buffer is mipmapped for a soft, translucent edge.
const groundVertex = `
  uniform mat4 lightMatrix;
  varying vec2 lightUV;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.);
    lightUV = .5 + .5 * (lightMatrix * world).xy;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const groundFragment = `
  uniform sampler2D footprint;
  uniform float opacity;
  uniform float softness;
  varying vec2 lightUV;
  void main() {
    float contact = textureLod(footprint,lightUV,2.+softness).r;
    float penumbra = textureLod(footprint,lightUV,3.8+softness).r;
    gl_FragColor = vec4(.015,.03,.055,opacity * mix(contact,penumbra,.68));
    #include <colorspace_fragment>
  }
`;

/** Shared directional shadow map for layer shadows and the ground footprint.
 * The sheet coordinates are already in metres in world space.
 */
export class PaperLight {
  private readonly camera = new THREE.OrthographicCamera(-0.3, 0.3, 0.3, -0.3, 0.22, 1.22);
  private readonly scene = new THREE.Scene();
  private readonly target = new THREE.WebGLRenderTarget(resolution, resolution, {
    depthTexture: new THREE.DepthTexture(resolution, resolution, THREE.UnsignedIntType),
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true,
  });
  private readonly matrix = new THREE.Matrix4();
  private readonly caster = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  private readonly softness = { value: 0 };
  private readonly opacity = { value: 0.195 };
  private readonly ground = new THREE.Mesh(
    new THREE.PlaneGeometry(),
    new THREE.ShaderMaterial({
      uniforms: {
        footprint: { value: this.target.texture },
        lightMatrix: { value: this.matrix },
        opacity: this.opacity,
        softness: this.softness,
      },
      vertexShader: groundVertex,
      fragmentShader: groundFragment,
      transparent: true,
      depthWrite: false,
    }),
  );
  private version = -1;
  private readonly size = new THREE.Vector3();
  private readonly lightBox = new THREE.Box3();
  private readonly sight = new THREE.Vector3();

  /** Attach a non-pickable receiver and supply the sheet's lighting uniforms. */
  constructor(private readonly sheet: Sheet) {
    this.scene.background = new THREE.Color(0);
    this.scene.add(this.caster);
    Object.assign(sheet.material.uniforms, {
      lightDepth: { value: this.target.depthTexture },
      lightMatrix: { value: this.matrix },
      keyLight: { value: direction },
    });
    this.ground.raycast = () => {};
    sheet.add(this.ground);
  }

  /** Draw only when the mesh changes. The enclosing depth pass restores the target. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    const facing = -camera.getWorldDirection(this.sight).z;
    this.opacity.value = 0.195 * THREE.MathUtils.smoothstep(facing, 0.05, 0.45);
    this.ground.visible = this.opacity.value > 0;
    const geometry = this.sheet.geometry;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    if (this.caster.geometry === geometry && this.version === position.version) return;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box) return;
    box.getSize(this.size);
    const center = box.getCenter(this.ground.position);
    // Shadow depth spans exactly one metre. Moving the light with the bounds
    // accommodates a folded flap that extends outside the original A4 sheet.
    this.camera.position.copy(center).addScaledVector(direction, 0.72);
    this.camera.lookAt(center);
    this.camera.updateMatrixWorld();
    // Fit the light footprint to the current bounds with a gutter for
    // the ground penumbra. Keep that penumbra constant in world units.
    const lightBox = this.lightBox.copy(box).applyMatrix4(this.camera.matrixWorldInverse);
    const span = Math.max(lightBox.max.x, lightBox.max.y) + 0.035;
    this.camera.left = this.camera.bottom = -span;
    this.camera.top = this.camera.right = span;
    this.camera.updateProjectionMatrix();
    this.softness.value = Math.log2((resolution * referenceTexel) / (2 * span));
    this.matrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const z = Math.min(0, box.min.z) - 0.004;
    this.ground.position.addScaledVector(direction, (z - center.z) / direction.z);
    this.ground.scale.set(
      this.size.x + Math.abs(direction.x / direction.z) * this.size.z + 0.055,
      this.size.y + Math.abs(direction.y / direction.z) * this.size.z + 0.055,
      1,
    );

    this.caster.geometry = geometry;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    this.version = position.version;
  }

  /** Remove the receiver and release the light pass without disposing the sheet. */
  dispose() {
    this.ground.removeFromParent();
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    this.caster.material.dispose();
    this.target.dispose();
  }
}
