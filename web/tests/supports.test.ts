import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { PaperCamera } from '../src/camera';
import { PaperHandles } from '../src/handles';
import type { Mesh, UV } from '../src/protocol';

// The free-grip texture is painted by the browser. Restraint markers use
// their own GPU batches and do not depend on the canvas API.
vi.mock('../src/paper', () => ({ markerMaterial: () => new THREE.SpriteMaterial() }));

function folded(): Mesh {
  return {
    id: 1,
    uvs: new Float32Array([0, 0, 0.1, 0, 0.2, 0, 0, 0.2, 0.1, 0.2, 0.2, 0.2, 0.025, 0.075]),
    positions: new Float32Array([
      0, 0, 0, 0.1, 0, 0, 0, 0, 0.002, 0, 0.2, 0, 0.1, 0.2, 0, 0, 0.2, 0.002, 0.025, 0.075, 0,
    ]),
    indices: new Uint32Array([0, 1, 4, 0, 4, 6, 4, 3, 6, 3, 0, 6, 1, 2, 5, 1, 5, 4]),
  };
}

function fixture(mesh: Mesh) {
  const camera = new PaperCamera();
  camera.setPaper(0.2, 0.2);
  camera.resize(1000, 800);
  camera.align('front');
  const scene = new THREE.Scene();
  const paper = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  );
  paper.geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  paper.geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  scene.add(paper);
  scene.updateMatrixWorld();
  const handles = new PaperHandles(scene, camera, paper);
  const anchors = scene.getObjectByName('Anchors'),
    nodes = scene.getObjectByName('Fixed nodes');
  if (!(anchors instanceof THREE.Points && nodes instanceof THREE.Points))
    throw new Error('Missing fixed markers');
  const ray = (x: number, y: number, z = 0) => {
    const p = new THREE.Vector3(x, y, z).project(camera.active);
    const picker = new THREE.Raycaster();
    picker.setFromCamera(new THREE.Vector2(p.x, p.y), camera.active);
    return picker.ray;
  };
  return { camera, scene, paper, handles, anchors, nodes, ray };
}

for (const perspective of [false, true]) {
  it(`marks occluded supports without picking through the paper in ${perspective ? 'perspective' : 'parallel'} view`, () => {
    const mesh = folded();
    const { camera, handles, anchors, nodes, ray } = fixture(mesh);
    camera.setPerspective(perspective);
    const lower: UV = [0.025, 0.075],
      upper: UV = [0.125, 0.1];
    handles.showFixed(mesh, [lower], lower);
    handles.supports(mesh, [lower, upper], null);
    expect(nodes.visible).toBe(true);
    expect(nodes.material.depthTest).toBe(false);
    expect(nodes.material.uniforms.selected.value.toArray()).toEqual(lower);
    expect(nodes.geometry.getAttribute('state').getZ(0)).toBe(0);
    expect(anchors.geometry.getAttribute('state').getZ(0)).toBe(0);
    expect(anchors.geometry.getAttribute('state').getZ(1)).toBe(1);
    expect(handles.pinAt(ray(...lower))).toBe(-1);
    // A panel anchor remains at its material position between mesh nodes.
    expect(anchors.geometry.getAttribute('position').getX(1)).toBeCloseTo(0.075, 7);
    expect(anchors.geometry.getAttribute('position').getZ(1)).toBeCloseTo(0.0005, 7);
    expect(handles.pinAt(ray(0.075, 0.1, 0.0005))).toBe(1);
    // The visible ring can explain a miss without releasing the lock.
    const halo = ray(0.075 + 10 / camera.pixelsPerMeter, 0.1, 0.0005);
    expect(handles.pinAt(halo)).toBe(1);
    expect(handles.pinAt(halo, 7)).toBe(-1);
    expect(handles.pinAt(ray(0.075 + 5 / camera.pixelsPerMeter, 0.1, 0.0005), 7)).toBe(1);
    expect(handles.pinAt(ray(...lower), 7)).toBe(-1);
    expect(handles.releaseAt(ray(...lower))).toBe(0);
    expect(handles.releaseAt(halo)).toBe(-1);
    // The obscured mark is first in storage. The exposed lock still wins.
    handles.supports(mesh, [lower, [0.175, 0.075]], null);
    expect(handles.releaseAt(ray(...lower))).toBe(1);
    handles.clear();
    expect(anchors.visible || nodes.visible).toBe(false);
    expect(handles.pinAt(ray(0.075, 0.1, 0.0005))).toBe(-1);
    camera.align('back');
    handles.showFixed(mesh, [lower]);
    handles.supports(mesh, [lower, upper], null);
    expect(nodes.geometry.getAttribute('state').getZ(0)).toBe(1);
    expect(handles.pinAt(ray(...lower))).toBe(0);
    expect(handles.pinAt(ray(0.075, 0.1, 0.0005))).toBe(-1);
    handles.dispose();
  });
}

it('draws every node of a clamped region in a reusable batch and keeps them separate from editable pins', () => {
  const fixed: UV[] = [];
  const indices: number[] = [];
  for (let y = 0; y <= 4; y++)
    for (let x = 0; x <= 4; x++) {
      const i = fixed.length;
      fixed.push([0.05 * x, 0.05 * y]);
      if (x && y) indices.push(i - 6, i - 5, i, i - 6, i, i - 1);
    }
  const mesh: Mesh = {
    id: 1,
    positions: new Float32Array(fixed.flatMap(([u, v]) => [u, v, 0])),
    uvs: new Float32Array(fixed.flat()),
    indices: new Uint32Array(indices),
  };
  const { handles, nodes, anchors, ray, scene, paper } = fixture(mesh);
  handles.showFixed(mesh, fixed);
  const attr = nodes.geometry.getAttribute('position');
  expect(nodes.geometry.drawRange.count).toBe(25);
  expect(attr.getX(24)).toBeCloseTo(0.2);
  expect(anchors.visible).toBe(false);
  expect(handles.pinAt(ray(0.1, 0.1))).toBe(-1);
  handles.clear();
  handles.showFixed(mesh, fixed.slice(0, 3));
  expect(nodes.geometry.drawRange.count).toBe(3);
  expect(nodes.geometry.getAttribute('position')).toBe(attr);
  handles.dispose();
  expect(scene.children).toEqual([paper]);
});

it('offers only nearby free grips on the actual paper boundary', () => {
  const mesh = folded();
  mesh.positions = new Float32Array([
    0, 0, 0, 0.1, 0, 0, 0.2, 0, 0, 0, 0.2, 0, 0.1, 0.2, 0, 0.2, 0.2, 0, 0.025, 0.075, 0,
  ]);
  const { handles, ray } = fixture(mesh);
  const edge = ray(0.2, 0.2),
    other = ray(0, 0.2);
  handles.boundaryGrips(mesh, [], [], edge);
  expect(handles.gripAt(edge)).toEqual([0.2, 0.2]);
  expect(handles.gripAt(other)).toBeNull();
  handles.boundaryGrips(mesh, [], [[0.2, 0.2]]);
  expect(handles.gripAt(edge)).toBeNull();
  expect(handles.gripAt(other)).toEqual([0, 0.2]);
  handles.boundaryGrips(mesh, [], [], null);
  expect(handles.gripAt(other)).toBeNull();
  handles.dispose();
});

it('traces the held edge over a deformed mesh and updates a separate dashed target', () => {
  const mesh = folded();
  const { scene, handles } = fixture(mesh);
  handles.edge(mesh, 'grip', [0, 0], [0.2, 0]);
  const grip = scene.getObjectByName('grip'),
    target = scene.getObjectByName('target');
  if (!(grip instanceof THREE.Mesh && target instanceof THREE.Mesh))
    throw new Error('Missing edge cues');
  const ends = grip.geometry.getAttribute('instanceEnd');
  expect(ends.count).toBe(2);
  expect(ends.getX(0)).toBeCloseTo(0.1, 7);
  expect(ends.getZ(1)).toBeCloseTo(0.002, 7);
  handles.segment('target', new THREE.Vector3(), new THREE.Vector3(0.2, 0, 0));
  expect(target.material.dashed).toBe(true);
  expect(grip.visible).toBe(true);
  const goal = target.geometry.getAttribute('instanceEnd');
  handles.segment('target', new THREE.Vector3(), new THREE.Vector3(0.17, 0, 0));
  expect(goal.getX(0)).toBeCloseTo(0.17);
  handles.segment('target', new THREE.Vector3(), new THREE.Vector3());
  expect(target.visible).toBe(false);
  handles.clear();
  expect(grip.visible || target.visible).toBe(false);
  handles.dispose();
});
