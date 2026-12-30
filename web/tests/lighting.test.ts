import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { PaperDepth } from '../src/depth';
import { Sheet } from '../src/paper';
import type { Mesh, UV } from '../src/protocol';
import type { Score } from '../src/scoring';

// Six triangles around a material vertex, each with a different slope. Render copies must
// follow the same deformed point while preserving their own face normals.
function fan(): Mesh {
  const uvs = new Float32Array([0.08, 0.14, 0.2, 0.14, 0.2, 0.2, 0, 0.2, 0, 0.14, 0, 0, 0.2, 0]);
  const heights = [0.01, 0.04, 0, 0.01, 0.03, 0, 0.005];
  return {
    id: 1,
    uvs,
    positions: new Float32Array(
      heights.flatMap((z, i) => [uvs[2 * i] ?? 0, uvs[2 * i + 1] ?? 0, z]),
    ),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 1]),
  };
}

it('updates all copies of a moving vertex shared by several imprints', () => {
  const sheet = new Sheet();
  const mesh = fan();
  const points: UV[] = [
    [0.2, 0.14],
    [0.2, 0.2],
    [0, 0.2],
    [0, 0.14],
    [0, 0],
    [0.2, 0],
  ];
  const lines: Score[] = points.map((b) => ({ a: [0.08, 0.14], b, kind: 'valley', pressed: true }));
  sheet.update(mesh, lines);
  const geometry = sheet.geometry;
  const index = geometry.getIndex();
  if (!index) throw new Error('Missing triangles');
  const centers = Array.from({ length: 6 }, (_, i) => index.getX(i * 3));
  expect(new Set(centers).size).toBe(6);
  expect(geometry.getAttribute('normal').count).toBe(18);
  const next = fan();
  next.positions[2] = 0.02;
  sheet.update(next, lines);
  expect(sheet.geometry).toBe(geometry);
  const pos = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  centers.forEach((v, i) => {
    expect(pos.getZ(v)).toBeCloseTo(0.02);
    const triangle = new THREE.Triangle().setFromAttributeAndIndices(
      pos,
      v,
      index.getX(3 * i + 1),
      index.getX(3 * i + 2),
    );
    expect(
      triangle
        .getNormal(new THREE.Vector3())
        .dot(new THREE.Vector3().fromBufferAttribute(normals, v)),
    ).toBeCloseTo(1);
  });
  sheet.update(mesh);
  expect(sheet.geometry.getAttribute('normal').count).toBe(7);
  sheet.dispose();
});

it('reuses the light pass across lenses, keeps metric depth and moves the receiver below the sheet', () => {
  const sheet = new Sheet();
  const depth = new PaperDepth(sheet);
  const mesh = fan();
  sheet.update(mesh);
  const render = vi.fn();
  const setRenderTarget = vi.fn();
  const renderer = {
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(320, 480),
    getRenderTarget: () => null,
    render,
    setRenderTarget,
  } as unknown as THREE.WebGLRenderer;
  const ground = sheet.children[1];
  const top = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 1.5);
  depth.render(renderer, top);
  expect(render).toHaveBeenCalledTimes(2);
  expect(ground?.position.z).toBeCloseTo(-0.004);
  expect(ground?.visible).toBe(true);
  const range = sheet.material.uniforms.depthRange?.value as THREE.Vector2;
  expect(range.toArray()).toEqual([0.5, 1.5]);
  const below = new THREE.PerspectiveCamera(42, 1, 0.05, 1.05);
  below.rotateX(Math.PI);
  depth.render(renderer, below);
  expect(render).toHaveBeenCalledTimes(3);
  expect(range.toArray()).toEqual([0.05, 1.05]);
  expect(ground?.visible).toBe(false);
  mesh.positions[2] = -0.021;
  sheet.update(mesh);
  depth.render(renderer, top);
  expect(ground?.position.z).toBeCloseTo(-0.025);
  expect(render).toHaveBeenCalledTimes(5);
  expect(setRenderTarget).toHaveBeenLastCalledWith(null);
  depth.dispose();
  expect(sheet.children).toHaveLength(1);
  sheet.dispose();
});

it('keeps the depth and material chart through hover and pin-only edits, invalidating on pose or viewport changes', () => {
  const sheet = new Sheet(),
    depth = new PaperDepth(sheet);
  const camera = new THREE.OrthographicCamera(-0.3, 0.3, 0.3, -0.3, 0.01, 2);
  camera.position.z = 1;
  const mesh = fan();
  let width = 600;
  const render = vi.fn(),
    setRenderTarget = vi.fn();
  const renderer = {
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(width, 520),
    getRenderTarget: () => null,
    render,
    setRenderTarget,
  } as unknown as THREE.WebGLRenderer;
  sheet.update(mesh);
  const texture = depth.render(renderer, camera);
  const chart = sheet.material.uniforms.surfaceChart?.value as THREE.Texture;
  expect(chart.image).toMatchObject({ width: 600 });
  expect(render).toHaveBeenCalledTimes(2);
  sheet.setWireframe(true);
  sheet.update({ ...fan(), id: 2 });
  expect(depth.render(renderer, camera)).toBe(texture);
  expect(render).toHaveBeenCalledTimes(2);
  camera.position.x = 0.01;
  depth.render(renderer, camera);
  expect(render).toHaveBeenCalledTimes(3);
  camera.zoom = 1.25;
  camera.updateProjectionMatrix();
  depth.render(renderer, camera);
  expect(render).toHaveBeenCalledTimes(4);
  width = 540;
  depth.render(renderer, camera);
  expect(render).toHaveBeenCalledTimes(5);
  expect(chart.image).toMatchObject({ width: 540 });
  expect(setRenderTarget.mock.calls.at(-2)?.[0]).toMatchObject({ width: 540, height: 520 });
  mesh.positions[2] = 0.03;
  sheet.update(mesh);
  depth.render(renderer, camera);
  expect(render).toHaveBeenCalledTimes(7);
  sheet.update(mesh, [{ a: [0.08, 0.14], b: [0, 0.14], kind: 'mountain' }]);
  depth.render(renderer, camera);
  expect(render).toHaveBeenCalledTimes(9);
  depth.dispose();
  sheet.dispose();
});

it('retains the original ray hits on a layered sheet, even with imprints and a wire overlay', () => {
  const sheet = new Sheet();
  const mesh: Mesh = {
    id: 1,
    positions: new Float32Array([0, 0, 0, 0.2, 0, 0, 0, 0.2, 0, 0, 0, 0.002]),
    uvs: new Float32Array([0, 0, 0.2, 0, 0, 0.2, 0.2, 0.2]),
    indices: new Uint32Array([0, 1, 2, 2, 1, 3]),
  };
  const mark: Score = { a: [0, 0.2], b: [0.2, 0], kind: 'valley', pressed: true };
  const ray = new THREE.Raycaster(new THREE.Vector3(0.05, 0.05, 1), new THREE.Vector3(0, 0, -1));
  for (const scores of [[], [mark]]) {
    sheet.update(mesh, scores);
    sheet.setWireframe(!!scores.length);
    expect(sheet.material.uniforms.flatSheet?.value).toBe(false);
    const hits = ray.intersectObject(sheet, false);
    expect(hits).toHaveLength(2);
    expect(hits[0]?.uv?.x).toBeCloseTo(0.15, 6);
    expect(hits[0]?.point.z).toBeCloseTo(0.001, 6);
    expect(hits[1]?.uv?.x).toBeCloseTo(0.05, 6);
    expect(hits[1]?.point.z).toBeCloseTo(0, 6);
  }
  mesh.positions.set([0.2, 0.2, 0], 9);
  sheet.update(mesh, [mark]);
  expect(sheet.material.uniforms.flatSheet?.value).toBe(true);
  expect(ray.intersectObject(sheet, false)).toHaveLength(1);
  sheet.dispose();
});
