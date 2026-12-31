import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { PaperCamera } from '../src/camera';
import { handAt, handLabels, PaperHandles } from '../src/handles';
import type { Mesh } from '../src/protocol';

vi.mock('../src/paper', () => ({ markerMaterial: () => new THREE.SpriteMaterial() }));

function cameraForSheet() {
  const c = new PaperCamera();
  c.setPaper(0.2, 0.2);
  c.resize(800, 600);
  c.align('front');
  return c;
}

for (const perspective of [false, true]) {
  it(`separates eight overlapping hands from either side (perspective ${perspective})`, () => {
    const c = cameraForSheet();
    c.setPerspective(perspective);
    const points = [-0.004, -0.003, -0.002, -0.001, 0, 0.001, 0.002, 0.003].map(
      (z) => new THREE.Vector3(0.1, 0.1, z),
    );
    for (const view of ['front', 'back'] as const) {
      c.align(view);
      const top = view === 'front' ? 7 : 0;
      const labels = handLabels(points, c, 800, 600, (p) => p === points[top]);
      expect(labels).toHaveLength(8);
      expect(handAt(labels, 400, 300, () => true)).toBe(top);
      expect(handAt(labels, 400, 300, (i) => i !== top)).toBe(-1);
      for (const l of labels) {
        expect(l.hidden).toBe(l.index !== top);
        expect(handAt(labels, l.x, l.y, () => true)).toBe(l.index);
        if (l.hidden) expect(Math.hypot(l.x - l.contactX, l.y - l.contactY)).toBeGreaterThan(25);
      }
    }
  });
}

it('keeps all eight hidden markers independently clickable near viewport corners', () => {
  const c = cameraForSheet();
  for (const x of [-0.999, 0.999])
    for (const y of [-0.999, 0.999]) {
      const contact = new THREE.Vector3(x, y, 0).unproject(c.active);
      const points = Array.from({ length: 8 }, () => contact);
      points.push(new THREE.Vector3(x * 2, y * 2, 0).unproject(c.active));
      const labels = handLabels(points, c, 800, 600, () => false);
      expect(labels).toHaveLength(8);
      for (const l of labels) {
        expect(l.x).toBeGreaterThanOrEqual(11);
        expect(l.y).toBeGreaterThanOrEqual(11);
        expect(l.x).toBeLessThanOrEqual(789);
        expect(l.y).toBeLessThanOrEqual(589);
        expect(handAt(labels, l.contactX, l.contactY, () => true)).toBe(-1);
        for (const other of labels)
          if (l !== other)
            expect(Math.hypot(l.x - other.x, l.y - other.y)).toBeGreaterThanOrEqual(27);
      }
    }
});

it('starts a new hand on the deformed triangle and reuses a spring for each pending goal', () => {
  const scene = new THREE.Scene();
  const handles = new PaperHandles(scene, cameraForSheet(), new THREE.Mesh());
  const mesh: Mesh = {
    id: 1,
    uvs: new Float32Array([0, 0, 0.2, 0, 0, 0.2]),
    positions: new Float32Array([0, 0, 0, 0.2, 0, 0, 0, 0.2, 0.1]),
    indices: new Uint32Array([0, 1, 2]),
  };
  const p = handles.surfacePoint(mesh, [0.04, 0.05]);
  expect(p.x).toBeCloseTo(0.04, 7);
  expect(p.y).toBeCloseTo(0.05, 7);
  expect(p.z).toBeCloseTo(0.025, 7);
  expect(handles.point(mesh, [0.04, 0.05]).distanceTo(p)).toBeGreaterThan(0.06);
  handles.goal(4, p, new THREE.Vector3(0.05, 0.06, 0.02));
  handles.goal(2, p, new THREE.Vector3(0.07, 0.02, 0.08));
  const springs = scene.children.filter((o) => o.name === 'force' && o.visible);
  expect(springs).toHaveLength(2);
  const count = scene.children.length;
  handles.clear();
  expect(springs.every((o) => !o.visible)).toBe(true);
  handles.goal(2, p, new THREE.Vector3(0.04, 0.05, 0.04));
  expect(springs.filter((o) => o.visible)).toHaveLength(1);
  expect(scene.children).toHaveLength(count);
  handles.dispose();
  expect(scene.children).toHaveLength(0);
});

for (const perspective of [false, true]) {
  it(`snaps visible vertices within seven CSS pixels and respects a selected hidden layer (perspective ${perspective})`, () => {
    const camera = cameraForSheet();
    camera.setPerspective(perspective);
    const scene = new THREE.Scene();
    const surface = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    surface.position.set(0.1, 0.1, 0.001);
    surface.updateMatrixWorld();
    const handles = new PaperHandles(scene, camera, surface);
    const m: Mesh = {
      id: 1,
      positions: new Float32Array([0.1, 0.1, 0, 0.1, 0.1, 0.001]),
      uvs: new Float32Array([0.1, 0.1, 0.14, 0.04]),
      indices: new Uint32Array(),
    };
    const ray = (offset: number) => {
      const r = new THREE.Raycaster();
      r.setFromCamera(new THREE.Vector2(offset / 400, 0), camera.active);
      return r.ray;
    };
    expect(handles.snapVertex(m, ray(6.99), () => true, false)?.[0]).toBeCloseTo(0.14, 7);
    expect(handles.snapVertex(m, ray(7.01), () => true, false)).toBeNull();
    expect(handles.snapVertex(m, ray(0), (uv) => uv[0] < 0.11, false)).toBeNull();
    expect(handles.snapVertex(m, ray(0), (uv) => uv[0] < 0.11, true)?.[0]).toBeCloseTo(0.1, 7);
    handles.dispose();
    surface.geometry.dispose();
    surface.material.dispose();
  });
}
