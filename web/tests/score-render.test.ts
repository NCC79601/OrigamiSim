import * as THREE from 'three';
import { expect, it } from 'vitest';
import { HEIGHT, WIDTH } from '../src/geometry';
import { Sheet } from '../src/paper';
import type { Mesh, UV } from '../src/protocol';
import { Rim } from '../src/rim';
import type { Score } from '../src/scoring';

const x = WIDTH / 2,
  y = HEIGHT / 2;
const horizontal: Score = { a: [0, y], b: [WIDTH, y], kind: 'valley' };
const vertical: Score = { a: [x, HEIGHT], b: [x, 0], kind: 'mountain' };

// CCW triangles surround the crossing. Each quadrant has two triangles on
// the same plane, with a discontinuity across both scores.
function fan(
  ring: UV[] = [
    [0, y],
    [0, 0],
    [x, 0],
    [WIDTH, 0],
    [WIDTH, y],
    [WIDTH, HEIGHT],
    [x, HEIGHT],
    [0, HEIGHT],
  ],
): Mesh {
  const points: UV[] = [[x, y], ...ring];
  return {
    id: 1,
    uvs: new Float32Array(points.flat()),
    positions: new Float32Array(
      points.flatMap(([u, v]) => [u, v, 0.3 * Math.abs(u - x) - 0.2 * Math.abs(v - y)]),
    ),
    indices: new Uint32Array(ring.flatMap((_, i) => [0, i + 1, ((i + 1) % ring.length) + 1])),
  };
}

function overlay(sheet: Sheet) {
  const mesh = sheet.children[0];
  if (!(mesh instanceof THREE.Mesh)) throw new Error('Expected a triangle overlay');
  return mesh;
}

it('keeps normals smooth within panels and splits the four sectors of a crossing', () => {
  const sheet = new Sheet();
  const mesh = fan();
  sheet.update(mesh, [horizontal, vertical]);
  const index = sheet.geometry.getIndex();
  if (!index) throw new Error('Missing sheet triangles');
  const centers = Array.from({ length: 8 }, (_, i) => index.getX(i * 3));
  expect(new Set(centers).size).toBe(4);
  const normal = sheet.geometry.getAttribute('normal');
  for (let i = 0; i < 8; i += 2) {
    const v = index.getX(3 * i);
    expect(v).toBe(index.getX(3 * i + 3));
    const actual = new THREE.Vector3().fromBufferAttribute(normal, v);
    const expected = new THREE.Vector3(
      i === 0 || i === 6 ? 0.3 : -0.3,
      i < 4 ? -0.2 : 0.2,
      1,
    ).normalize();
    expect(actual.dot(expected)).toBeCloseTo(1, 6);
  }
  expect(mesh.indices).toEqual(fan().indices);
  sheet.dispose();
});

it('colours each incident edge on the visible triangle with or without grid lines', () => {
  const sheet = new Sheet();
  const mesh = fan();
  const scores = [{ ...horizontal }, vertical];
  sheet.update(mesh, scores);
  const layer = overlay(sheet);
  expect(layer.visible).toBe(true);
  expect(layer.material.depthTest).toBe(true);
  expect(layer.material.depthWrite).toBe(false);
  expect(layer.material.depthFunc).toBe(THREE.EqualDepth);
  expect(layer.material.polygonOffset).toBe(false);
  expect(layer.material.uniforms.showGrid.value).toBe(false);
  const corners = layer.geometry.getAttribute('position');
  const marks = layer.geometry.getAttribute('scoreEdges');
  for (let i = 0; i < 3; i++) {
    expect([marks.getX(i), marks.getY(i), marks.getZ(i)]).toEqual([0, 0, 1]);
    expect([marks.getX(i + 3), marks.getY(i + 3), marks.getZ(i + 3)]).toEqual([0, -1, 0]);
  }
  const next = fan();
  next.positions[2] = 0.025;
  sheet.setWireframe(true);
  sheet.update(next, structuredClone(scores));
  expect(layer.geometry.getAttribute('position')).toBe(corners);
  expect(layer.geometry.getAttribute('scoreEdges')).toBe(marks);
  for (let i = 0; i < corners.count; i += 3) expect(corners.getZ(i)).toBeCloseTo(0.025);
  sheet.setWireframe(false);
  expect(layer.visible).toBe(true);
  if (scores[0]) scores[0].kind = 'mountain';
  sheet.update(next, scores);
  expect(layer.geometry.getAttribute('scoreEdges').getZ(0)).toBe(-1);
  sheet.update(next);
  expect(layer.visible).toBe(false);
  sheet.setWireframe(true);
  expect(layer.geometry.getAttribute('scoreEdges').array.every((m: number) => m === 0)).toBe(true);
  sheet.dispose();
});

it('does not extend a segment or split around its interior tip', () => {
  const sheet = new Sheet();
  sheet.update(fan(), [{ ...horizontal, a: [x, y] }]);
  const index = sheet.geometry.getIndex();
  if (!index) throw new Error('Missing sheet triangles');
  const marks = overlay(sheet).geometry.getAttribute('scoreEdges');
  for (let i = 0; i < 8; i++) {
    expect(index.getX(3 * i)).toBe(0);
    expect(marks.getZ(3 * i)).toBe(i === 4 ? 1 : 0);
    expect(marks.getY(3 * i)).toBe(i === 3 ? 1 : 0);
  }
  sheet.dispose();
});

it('resolves twelve independent sectors at the intersection of six diagonal scores', () => {
  const left: UV[] = Array.from({ length: 6 }, (_, i) => [0, (HEIGHT * (6 - i)) / 7]);
  const right: UV[] = left.map(([, v]) => [WIDTH, HEIGHT - v]);
  const mesh = fan([...left, ...right]);
  const sheet = new Sheet();
  sheet.update(
    mesh,
    left.map((a, i) => ({ a, b: right[i] ?? [0, 0], kind: i % 2 ? 'valley' : 'mountain' })),
  );
  const index = sheet.geometry.getIndex();
  if (!index) throw new Error('Missing sheet triangles');
  expect(new Set(Array.from({ length: 12 }, (_, i) => index.getX(3 * i))).size).toBe(12);
  sheet.dispose();
});

it('shows only the pressed edges of a bent trace alongside deliberate scores', () => {
  const mesh = fan();
  const sheet = new Sheet();
  const right: Score = { a: [WIDTH, y], b: [x, y], kind: 'valley', pressed: true };
  const bend: Score = { a: [x, y], b: [WIDTH, HEIGHT], kind: 'mountain', pressed: true };
  const lines = [vertical, right, bend];
  sheet.update(mesh, lines);
  const marks = overlay(sheet).geometry.getAttribute('scoreEdges');
  // The middle face touches both imprints. The opposite half of the sheet is clean.
  expect([marks.getX(12), marks.getY(12), marks.getZ(12)]).toEqual([0, -2, 2]);
  expect(marks.getY(9)).toBe(2);
  expect(marks.getZ(15)).toBe(-2);
  expect(marks.getZ(0)).toBe(0);
  expect(marks.getY(21)).toBe(0);
  expect(marks.getZ(18)).toBe(-1);
  right.pressed = false;
  sheet.update(mesh, lines);
  expect(overlay(sheet).geometry.getAttribute('scoreEdges').getZ(12)).toBe(1);
  sheet.update(mesh);
  expect(overlay(sheet).visible).toBe(false);
  expect(sheet.geometry.getAttribute('normal').count).toBe(mesh.positions.length / 3);
  sheet.dispose();
});

it('preserves an explicit score when pressure also affected part of the same edge', () => {
  const mesh = fan();
  const sheet = new Sheet();
  const partial: Score = { a: [x, y], b: [WIDTH, y], kind: 'mountain', pressed: true };
  for (const lines of [
    [partial, horizontal],
    [horizontal, partial],
  ]) {
    sheet.update(mesh, lines);
    const marks = overlay(sheet).geometry.getAttribute('scoreEdges');
    expect(marks.getZ(12)).toBe(1);
    expect(marks.getY(9)).toBe(1);
  }
  sheet.dispose();
});

it('tints only the selected material faces while reusing the score and depth geometry', () => {
  const sheet = new Sheet();
  const left: UV[] = [
    [0, 0],
    [x, 0],
    [x, HEIGHT],
    [0, HEIGHT],
  ];
  const bottom: UV[] = [
    [0, 0],
    [WIDTH, 0],
    [WIDTH, y],
    [0, y],
  ];
  sheet.setClamps([left]);
  const first = fan();
  sheet.update(first, [horizontal, vertical]);
  const layer = overlay(sheet);
  const state = layer.geometry.getAttribute('clampState');
  const pos = layer.geometry.getAttribute('position');
  const labels = () => Array.from({ length: 8 }, (_, i) => state.getX(i * 3));
  expect(labels()).toEqual([1, 1, 0, 0, 0, 0, 1, 1]);
  const pose = pos.version;
  sheet.setClamps([left], bottom);
  expect(labels()).toEqual([2, 2, 2, 2, 0, 0, 1, 1]);
  expect(pos.version).toBe(pose);
  const revision = state.version;
  sheet.setClamps([structuredClone(left)], structuredClone(bottom));
  const moved = fan();
  moved.positions[2] = 0.03;
  sheet.update(moved, [horizontal, vertical]);
  expect(layer.geometry.getAttribute('clampState')).toBe(state);
  expect(state.version).toBe(revision);
  expect(pos.version).toBeGreaterThan(pose);
  sheet.setClamps([]);
  expect(layer.visible).toBe(true);
  expect(labels()).toEqual(new Array(8).fill(0));
  expect(layer.material.depthFunc).toBe(THREE.EqualDepth);
  sheet.dispose();
});

it('rebuilds the UV mask after remeshing and clears the last clamp independently of the grid', () => {
  const sheet = new Sheet();
  const left: UV[] = [
    [0, 0],
    [x, 0],
    [x, HEIGHT],
    [0, HEIGHT],
  ];
  sheet.update(fan());
  const layer = overlay(sheet);
  sheet.setClamps([left]);
  expect(layer.visible).toBe(true);
  const mesh = fan([
    [0, 0],
    [x, 0],
    [WIDTH, 0],
    [WIDTH, HEIGHT],
    [x, HEIGHT],
    [0, HEIGHT],
  ]);
  sheet.update(mesh);
  const state = layer.geometry.getAttribute('clampState');
  expect(state.count).toBe(mesh.indices.length);
  expect(Array.from({ length: 6 }, (_, i) => state.getX(i * 3))).toEqual([1, 0, 0, 0, 1, 1]);
  sheet.setClamps([]);
  expect(layer.visible).toBe(false);
  sheet.setWireframe(true);
  expect(layer.visible).toBe(true);
  expect(state.array.every((v: number) => v === 0)).toBe(true);
  sheet.setWireframe(false);
  sheet.setClamps([], left);
  expect(layer.visible).toBe(true);
  expect(state.getX(0)).toBe(2);
  sheet.setClamps([]);
  expect(layer.visible).toBe(false);
  sheet.dispose();
});

it('separates opposing normals during a tight fold without drawing or saving a score', () => {
  const sheet = new Sheet();
  const pose = (v: number, z: number) => {
    const mesh: Mesh = {
      id: 1,
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, v, z]),
      uvs: new Float32Array([0, 1, 1, 1, 0, 2, 0, 0]),
      indices: new Uint32Array([0, 1, 2, 1, 0, 3]),
    };
    const rim = new Rim(mesh, [1, 2]);
    sheet.update(mesh, [], rim.sharpEdges);
    return { mesh, rim };
  };
  const normal = (corner: number) => {
    const i = sheet.geometry.getIndex()?.getX(corner);
    if (i === undefined) throw new Error('Missing triangle');
    return new THREE.Vector3().fromBufferAttribute(sheet.geometry.getAttribute('normal'), i);
  };
  pose(-1, 0);
  expect(sheet.geometry.getAttribute('position').count).toBe(4);
  const { mesh, rim } = pose(1, 0.001);
  const split = sheet.geometry;
  expect(split.getAttribute('position').count).toBe(6);
  expect(normal(0).z).toBeCloseTo(1);
  expect(normal(4).z).toBeCloseTo(-1);
  expect(overlay(sheet).visible).toBe(false);
  sheet.setWireframe(true);
  expect(
    overlay(sheet)
      .geometry.getAttribute('scoreEdges')
      .array.every((x: number) => x === 0),
  ).toBe(true);
  pose(1, 0.01);
  expect(sheet.geometry).toBe(split);
  expect(normal(4).y).toBeCloseTo(0.01);
  sheet.setWireframe(false);
  sheet.update(mesh, [{ a: [0, 1], b: [1, 1], kind: 'valley', pressed: true }], rim.sharpEdges);
  expect(overlay(sheet).geometry.getAttribute('scoreEdges').getZ(0)).toBe(2);
  pose(-1, 0.25);
  expect(sheet.geometry.getAttribute('position').count).toBe(4);
  expect(normal(0)).toEqual(normal(4));
  expect(overlay(sheet).visible).toBe(false);
  sheet.dispose();
});
