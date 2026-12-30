// Smooth vertex normals stop at the material boundary of each folded sector.
// The paper grain is anchored to the material so it follows the moving panel.
/** Pass panel normals and world positions for two-sided paper lighting. */
export const vertexShader = `
  varying vec2 materialUV;
  varying vec3 surfaceNormal;
  varying vec3 worldPoint;
  void main() {
    materialUV = uv;
    surfaceNormal = mat3(modelMatrix) * normal;
    worldPoint = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
/** Shade the nearest opaque surface and distinguish cut edges from overlaps. */
export const fragmentShader = `
  uniform highp sampler2D surfaceDepth;
  uniform highp sampler2D surfaceChart;
  uniform bool flatSheet;
  uniform float screenScale;
  uniform vec2 sheetSize;
  uniform vec2 depthRange;
  uniform vec3 keyLight;
  uniform mat4 lightMatrix;
  uniform highp sampler2D lightDepth;
  varying vec2 materialUV;
  varying vec3 surfaceNormal;
  varying vec3 worldPoint;
  float grain(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  // Window depth is affine across a triangle, even in perspective. Convert
  // after extrapolation so the proximity thresholds remain in metres.
  float eyeDepth(float z) {
    float a=depthRange.x, b=depthRange.y;
    return isOrthographic ? mix(a,b,z) : a*b/mix(b,a,z);
  }

  // Compare the projected triangle at the four neighbouring texel centres.
  // A receiver-plane correction avoids striping across steep paper panels
  // without biasing the camera depth or flattening thin layer gaps.
  float shadow() {
    vec3 q=.5+.5*(lightMatrix*vec4(worldPoint,1.)).xyz;
    vec3 plane=cross(dFdx(q),dFdy(q));
    if(abs(plane.z)<1.e-12 || any(greaterThan(abs(q.xy-.5),vec2(.499)))) return 0.;
    vec2 slope=-plane.xy/plane.z;
    vec2 size=vec2(textureSize(lightDepth,0));
    vec2 p=q.xy*size-.5;
    vec2 f=fract(p);
    float shade=0.;
    for(int i=0;i<4;i++) {
      ivec2 corner=ivec2(i%2,i/2);
      ivec2 pixel=ivec2(floor(p))+corner;
      vec2 weight=mix(1.-f,f,vec2(corner));
      float expected=q.z+dot(slope,(vec2(pixel)+.5)/size-q.xy);
      float nearest=texelFetch(lightDepth,pixel,0).r;
      float gap=expected-nearest;
      // Nearby layers shut out more of the diffuse light than distant flaps.
      shade+=weight.x*weight.y*smoothstep(.00008,.00045,gap)*(1.-.18*smoothstep(0.,.12,gap));
    }
    return shade;
  }

  // Estimate how much of the nearby image is occupied by a closer layer.
  // Compare with the extrapolated tangent plane, so even a steeply inclined
  // planar sheet won't cast shadows onto itself.
  float overlap() {
    vec2 slope = vec2(dFdx(gl_FragCoord.z),dFdy(gl_FragCoord.z));
    vec2 du=dFdx(materialUV), dv=dFdy(materialUV);
    vec2 pixel = gl_FragCoord.xy;
    ivec2 size = textureSize(surfaceDepth, 0);
    vec2 dir = vec2(1.,0.);
    float shade = 0.;
    for (int i=0; i<8; i++) {
      float r = (1. + .97 * float(i)) * screenScale;
      ivec2 q = ivec2(floor(pixel + dir * r));
      dir = mat2(-.73737,.67549,-.67549,-.73737) * dir;
      if(any(lessThan(q,ivec2(0))) || any(greaterThanEqual(q,size))) continue;
      float nearZ = texelFetch(surfaceDepth, q, 0).r;
      vec2 stepPx=vec2(q)+.5-pixel;
      float expected = gl_FragCoord.z + dot(slope, stepPx);
      float gap = eyeDepth(clamp(expected,0.,1.)) - eyeDepth(nearZ);
      if (gap <= .00015 || gap >= .17) continue;
      // A change of slope within one sheet is not an occluding layer.
      // Compare material travel with the local projected footprint, allowing
      // for quantisation of the chart in the depth pass's RGBA8 attachment.
      vec2 other = texelFetch(surfaceChart,q,0).xy*sheetSize;
      float radius=.001+1.2*length(du*stepPx.x+dv*stepPx.y);
      float layer=smoothstep(radius,1.8*radius,distance(materialUV,other));
      shade += layer * smoothstep(.00015,.0015,gap) * (1.-smoothstep(.07,.17,gap))
             * (1. - float(i)/9.);
    }
    // Sum of the eight linearly decreasing sample weights.
    return shade / (8. - 28. / 9.);
  }
  void main() {
    vec3 n = normalize(surfaceNormal) * (gl_FrontFacing ? 1. : -1.);
    vec3 base = gl_FrontFacing ? vec3(1.,.986,.95) : vec3(.465,.714,1.);
    vec3 viewDir = isOrthographic
      ? vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z)
      : normalize(cameraPosition-worldPoint);
    // A broad, weaker light from below keeps the reverse side legible.
    float key = max(0.,dot(n,keyLight));
    float fill = max(0.,dot(n,normalize(vec3(.78,-.34,-.82))));
    float rim = pow(1.-clamp(dot(n,viewDir),0.,1.),3.);
    float ambient = .365 + .112*dot(n,normalize(vec3(-1.,.59,.42)));
    float occlusion=flatSheet?0.:shadow();
    float shade = ambient + .662*key*(1.-.775*occlusion) + .395*fill + .13*rim;
    float fibers = grain(floor(materialUV * 3900.)) - .5;
    vec2 sheetUV = materialUV / max(sheetSize, vec2(1.e-8));
    float tone = (sheetUV.y - sheetUV.x) * .035;
    vec3 color = base * (shade + tone + .032 * fibers);
    color += (1.-shade)*vec3(-.026,-.004,.047);
    vec2 boundary = min(materialUV,sheetSize-materialUV);
    vec2 edgePx = boundary / max(fwidth(materialUV),vec2(1.e-8));
    float edge = 1.-smoothstep(0.,.95*screenScale,min(edgePx.x,edgePx.y));
    if (!flatSheet) color *= 1.-.84*overlap();
    color = mix(color,vec3(.085,.13,.21),edge*.7);
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }
`;

/** Draw only the visible triangle edges, using the same rasterization as the sheet. */
export const gridVertex = `
  attribute vec3 scoreEdges;
  attribute float clampState;
  varying vec3 marks;
  varying float amber;
  varying vec3 bary;
  void main(){
    marks=scoreEdges;
    amber=clampState>1.5?.31:(clampState>.5?.17:0.);
    int corner=gl_VertexID%3;
    bary=corner==0?vec3(1.,0.,0.):corner==1?vec3(0.,1.,0.):vec3(0.,0.,1.);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

/** Use screen-space distances to keep a consistent line width under rotation. */
export const gridFragment = `
  uniform float screenScale;
  uniform bool showGrid;
  varying vec3 marks;
  varying float amber;
  varying vec3 bary;
  void main(){
    const vec3 tint=vec3(1.,.39,.015);
    // Each face has a constant set of incident scores. Unmarked faces
    // need only their clamp tint when the diagnostic grid is hidden.
    if (!showGrid && all(equal(marks,vec3(0.)))) {
      gl_FragColor=vec4(tint,amber);
      #include <colorspace_fragment>
      return;
    }
    vec3 pixels = bary / max(sqrt(dFdx(bary)*dFdx(bary)+dFdy(bary)*dFdy(bary)),vec3(1.e-8));
    float d = min(pixels.x,min(pixels.y,pixels.z));
    float grid = showGrid ? .35*(1.-smoothstep(0.,.95*screenScale,d)) : 0.;
    // Restrict each score to triangles incident to that material edge. This
    // preserves the visible segment through bends without a depth bias.
    // A measured imprint is a finer, translucent stroke. Evaluate each
    // side independently, including triangles with both kinds of line.
    vec3 imprint = step(vec3(1.5), abs(marks));
    vec3 width = mix(vec3(1.15),vec3(.82),imprint)*screenScale;
    vec3 ink = (1.-smoothstep(width-.5,width+.5,pixels)) * (1.-.35*imprint);
    float valley = clamp(dot(ink,step(vec3(.5),marks)),0.,1.);
    float mountain = clamp(dot(ink,step(vec3(.5),-marks)),0.,1.);
    float opacity = max(grid,max(valley,mountain));
    vec3 color = valley >= mountain ? vec3(.0185,.1095,.7835) : vec3(.75,.045,.065);
    if (valley+mountain==0.) color=vec3(.015,.065,.19);
    // Place amber behind the score ink in this same depth-tested pass.
    float alpha=opacity+(1.-opacity)*amber;
    color=mix(tint,color,opacity/max(alpha,1.e-6));
    gl_FragColor = vec4(color,alpha);
    #include <colorspace_fragment>
  }
`;
