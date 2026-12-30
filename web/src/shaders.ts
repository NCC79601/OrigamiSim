import { HEIGHT, WIDTH } from './geometry';

// Smooth vertex normals stop at the two distinct copies of the crease.
// The paper grain is anchored to the material so it follows the moving panel.
/** Pass the two panel normals through the shared sheet transform. */
export const vertexShader = `
  varying vec2 materialUV;
  varying vec3 surfaceNormal;
  void main() {
    materialUV = uv;
    surfaceNormal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
/** Shade the nearest opaque surface and distinguish cut edges from overlaps. */
export const fragmentShader = `
  uniform highp sampler2D surfaceDepth;
  uniform float screenScale;
  uniform vec3 axis;
  uniform float bend;
  uniform bool hasCrease;
  // A endpoint, C height and selected precrease (1..3, zero for a single fold).
  uniform vec3 pattern;
  varying vec2 materialUV;
  varying vec3 surfaceNormal;
  float grain(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float stroke(float distanceUV, float radius) {
    float pixels=abs(distanceUV)/max(length(vec2(dFdx(distanceUV),dFdy(distanceUV))),1.e-8);
    return 1.-smoothstep(radius*screenScale-.5,radius*screenScale+.5,pixels);
  }
  // Estimate how much of the nearby image is occupied by a closer layer.
  // Compare with the extrapolated tangent plane, so even a steeply inclined
  // planar sheet won't cast shadows onto itself.
  float overlap() {
    vec2 slope = vec2(dFdx(gl_FragCoord.z),dFdy(gl_FragCoord.z));
    vec2 pixel = gl_FragCoord.xy;
    ivec2 size = textureSize(surfaceDepth, 0);
    vec2 dir = vec2(1.,0.);
    float shade = 0.;
    for (int i=0; i<12; i++) {
      float r = (1. + .63 * float(i)) * screenScale;
      ivec2 q = ivec2(floor(pixel + dir * r));
      dir = mat2(-.73737,.67549,-.67549,-.73737) * dir;
      if(any(lessThan(q,ivec2(0))) || any(greaterThanEqual(q,size))) continue;
      float nearZ = texelFetch(surfaceDepth, q, 0).r;
      float expected = gl_FragCoord.z + dot(slope, vec2(q) + .5 - pixel);
      float gap = expected - nearZ;
      // Camera depth spans one metre. Fade remote edges and reject the background.
      shade += smoothstep(.00015,.0015,gap) * (1.-smoothstep(.07,.17,gap))
             * step(nearZ,.999) * (1. - float(i)/14.);
    }
    // Sum of the 12 linearly decreasing sample weights.
    return shade / (12. - 66. / 14.);
  }
  void main() {
    vec3 n = normalize(surfaceNormal) * (gl_FrontFacing ? 1. : -1.);
    vec3 base = gl_FrontFacing ? vec3(1.,.99,.96) : vec3(.55,.746,1.);
    float light = dot(n, normalize(vec3(.78,.7,.8)));
    float shade = clamp(.735 + .33 * light, .55, 1.);
    float d = dot(axis,vec3(materialUV,1.));
    float occlusion = abs(sin(bend*.5)) * exp(-abs(d) * 115.);
    float fibers = grain(floor(materialUV * 3900.)) - .5;
    float tone = (materialUV.y / ${HEIGHT} - materialUV.x / ${WIDTH}) * .035;
    vec3 color = base * (shade + tone + .032 * fibers - .16 * occlusion);
    color += vec3(-.068,-.019,.11) * (1. - shade) * 2.;
    vec2 boundary = min(materialUV,vec2(${WIDTH},${HEIGHT})-materialUV);
    vec2 edgePx = boundary / max(fwidth(materialUV),vec2(1.e-8));
    float edge = 1.-smoothstep(0.,.95*screenScale,min(edgePx.x,edgePx.y));
    color *= 1.-.62*overlap();
    color = mix(color,vec3(.085,.13,.21),edge*.56);
    // UV interpolation follows the actual subdivided hinge on each triangle.
    vec3 blue = vec3(.0185,.1095,.7835);
    vec3 red = vec3(.75,.045,.065);
    if (pattern.z > 0.) {
      float a = materialUV.y - mix(${HEIGHT}, pattern.x, materialUV.x / ${WIDTH});
      float b = materialUV.y - (materialUV.x + .087);
      float c = materialUV.y - pattern.y;
      float diagonal = max(stroke(a,.85),stroke(b,.85));
      color = mix(color,blue,.72*diagonal);
      color = mix(color,red,.72*stroke(c,.85));
      // The selected crease remains readable even at a triple intersection.
      color = mix(color,pattern.z == 3. ? red : blue,stroke(d,1.5));
    } else if (hasCrease) {
      color = mix(color,blue,stroke(d,1.));
    }
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }
`;

/** Draw only the visible triangle edges, using the same rasterization as the sheet. */
export const gridVertex = `
  varying vec3 bary;
  void main(){
    int corner=gl_VertexID%3;
    bary=corner==0?vec3(1.,0.,0.):corner==1?vec3(0.,1.,0.):vec3(0.,0.,1.);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

/** Use screen-space distances to keep a consistent line width under rotation. */
export const gridFragment = `
  uniform float screenScale;
  varying vec3 bary;
  void main(){
    vec3 pixels = bary / max(sqrt(dFdx(bary)*dFdx(bary)+dFdy(bary)*dFdy(bary)),vec3(1.e-8));
    float d = min(pixels.x,min(pixels.y,pixels.z));
    float opacity = 1. - smoothstep(0.,.95*screenScale,d);
    gl_FragColor = vec4(.015,.065,.19,.35*opacity);
    #include <colorspace_fragment>
  }
`;
