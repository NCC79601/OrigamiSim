import { EqualDepth, Mesh as Mesh3D } from 'three';
import { describe, expect, it } from 'vitest';
import {
  creaseVertices,
  crossesSheet,
  dragAngle,
  HEIGHT,
  nearestVertex,
  panelDistance,
  snapBoundary,
  WIDTH,
} from '../src/geometry';
import { Sheet } from '../src/paper';
import type { Crease, Mesh } from '../src/protocol';

describe('A4 boundary gestures', () => {
  it('snaps to the diagonal of the upper square, including an overshoot', () => {
    expect(snapBoundary([-0.001, 0.296], 0.003)).toEqual([0, HEIGHT]);
    expect(snapBoundary([0.25, 0.085], 0.003)).toEqual([WIDTH, 0.087]);
    expect(snapBoundary([0.108, 0.001], 0.004)).toEqual([WIDTH / 2, 0]);
    expect(snapBoundary([0.16, 0.29], 0.003)).toEqual([0.16, HEIGHT]);
  });

  it('honors the 0.1 mm corner tolerance even at high zoom', () => {
    expect(snapBoundary([WIDTH, HEIGHT - 0.0001], 0)).toEqual([WIDTH, HEIGHT]);
    expect(snapBoundary([0.00011, 0], 0)).toEqual([0.00011, 0]);
  });

  it('checks both incident edges of a corner and rejects invalid coordinates', () => {
    expect(crossesSheet([0, HEIGHT], [WIDTH, 0.087])).toBe(true);
    expect(crossesSheet([0, HEIGHT], [WIDTH, HEIGHT])).toBe(false);
    expect(crossesSheet([0, 0], [0, 0.08])).toBe(false);
    expect(crossesSheet([0, 0], [0, 0])).toBe(false);
    expect(crossesSheet([0, 0], [0.1, 0.1])).toBe(false);
    expect(crossesSheet([0, 0], [WIDTH, Number.NaN])).toBe(false);
    expect(crossesSheet([0, 0], [WIDTH, HEIGHT + 0.1])).toBe(false);
  });

  it('uses the server side flag even when the user draws in reverse', () => {
    const crease: Crease = { a: [0, HEIGHT], b: [WIDTH, 0.087], side: 1, angle: 0 };
    expect(panelDistance(crease, [0, 0])).toBeLessThan(0);
    expect(panelDistance(crease, [WIDTH, HEIGHT])).toBeCloseTo(WIDTH / Math.SQRT2);
    expect(
      panelDistance({ ...crease, a: crease.b, b: crease.a, side: -1 }, [WIDTH, HEIGHT]),
    ).toBeGreaterThan(0);
    expect(panelDistance(crease, [WIDTH / 2, 0.192])).toBeCloseTo(0);
  });

  it('crosses zero continuously and stops before self-contact', () => {
    expect(dragAngle(Math.PI / 2, -90, 400)).toBeCloseTo(0);
    expect(dragAngle(0, -1000, 400)).toBeCloseTo((-175 * Math.PI) / 180);
    expect(dragAngle(0, 1000, 400)).toBeCloseTo((175 * Math.PI) / 180);
  });
});

describe('paper display geometry', () => {
  const frame = (): Mesh => ({
    id: 1,
    positions: new Float32Array([0, 0, 0, WIDTH, 0, 0, WIDTH, HEIGHT, 0, 0, HEIGHT, 0]),
    uvs: new Float32Array([0, 0, WIDTH, 0, WIDTH, HEIGHT, 0, HEIGHT]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });

  it('reuses buffers, refreshes pick bounds and preserves the old snapshot', () => {
    const sheet = new Sheet();
    const first = frame();
    sheet.update(first, null);
    const position = sheet.geometry.getAttribute('position');
    const next = frame();
    next.id++;
    next.positions[11] = 0.1;
    sheet.update(next, null);
    expect(sheet.geometry.getAttribute('position')).toBe(position);
    expect(position.getZ(3)).toBeCloseTo(0.1);
    expect(sheet.geometry.boundingSphere?.center.z).toBeCloseTo(0.05);
    expect(first.positions[11]).toEqual(0);
  });

  it('detects a changed diagonal or UV even when counts stay equal', () => {
    const sheet = new Sheet();
    sheet.update(frame(), null);
    const flat = sheet.geometry;
    const flipped = { ...frame(), indices: new Uint32Array([0, 1, 3, 1, 2, 3]) };
    sheet.update(flipped, null);
    const changed = sheet.geometry;
    expect(changed).not.toBe(flat);
    const uvs = flipped.uvs.slice();
    uvs[0] = 0.01;
    sheet.update({ ...flipped, uvs }, null);
    expect(sheet.geometry).not.toBe(changed);
  });
});

describe('flexible material picking', () => {
  it('orders subdivided hinge vertices in material space independently of deformation', () => {
    const crease: Crease = { a: [0, HEIGHT], b: [WIDTH, 0.087], angle: 0.6, side: 1 };
    const uvs = new Float32Array([
      WIDTH,
      0.087,
      WIDTH / 2,
      0.192,
      0,
      0,
      0,
      HEIGHT,
      WIDTH / 2,
      0.1921,
    ]);
    expect(creaseVertices(uvs, crease)).toEqual([3, 1, 0]);
    expect(creaseVertices(uvs, { ...crease, a: crease.b, b: crease.a })).toEqual([0, 1, 3]);
    expect(nearestVertex(uvs, [0.104, 0.191])).toBe(1);
  });

  it('keeps normals separate across a dynamically deformed crease', () => {
    const crease: Crease = { a: [0, 0], b: [WIDTH, HEIGHT], angle: 1, side: 1 };
    const mesh: Mesh = {
      id: 1,
      uvs: new Float32Array([0, 0, WIDTH, 0, WIDTH, HEIGHT, 0, HEIGHT, WIDTH / 2, HEIGHT / 2]),
      positions: new Float32Array([
        0,
        0,
        0,
        WIDTH,
        0,
        0,
        WIDTH,
        HEIGHT,
        0,
        0,
        HEIGHT,
        0.05,
        WIDTH / 2,
        HEIGHT / 2,
        0,
      ]),
      indices: new Uint32Array([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]),
    };
    const sheet = new Sheet();
    sheet.update(mesh, crease);
    const geometry = sheet.geometry;
    expect(sheet.path).toHaveLength(3);
    const normals = geometry.getAttribute('normal');
    expect(normals.count).toBe(8);
    expect(normals.getZ(0)).toBeCloseTo(1);
    expect(normals.getZ(5)).toBeLessThan(1);
    sheet.setWireframe(true);
    const positions = mesh.positions.slice();
    positions[14] = 0.03;
    sheet.update({ ...mesh, id: 2, positions }, crease);
    expect(sheet.geometry).toBe(geometry);
    expect(sheet.path[1]?.z).toBeCloseTo(0.03);
    expect(geometry.getAttribute('position').getZ(6)).toBeCloseTo(0.03);
    expect(mesh.indices).toEqual(new Uint32Array([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]));
    sheet.dispose();
  });
});

it('draws the exact visible triangle corners, with no depth shift or stale topology', () => {
  const sheet = new Sheet();
  const mesh: Mesh = {
    id: 1,
    positions: new Float32Array([0, 0, 0, 0.21, 0, 0, 0.21, 0.297, 0, 0, 0.297, 0]),
    uvs: new Float32Array([0, 0, 0.21, 0, 0.21, 0.297, 0, 0.297]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
  sheet.update(mesh, null);
  sheet.setWireframe(true);
  const grid = sheet.children[0];
  if (!(grid instanceof Mesh3D)) throw new Error('Missing grid');
  expect(sheet.material.polygonOffset).toBe(false);
  expect(grid.material.depthFunc).toBe(EqualDepth);
  const first = grid.geometry.getAttribute('position');
  expect(first.count).toBe(6);
  const moved = mesh.positions.slice();
  moved[8] = 0.01;
  sheet.update({ ...mesh, id: 2, positions: moved }, null);
  expect(grid.geometry.getAttribute('position')).toBe(first);
  expect(first.getZ(2)).toBe(moved[8]);
  expect(first.getZ(4)).toBe(moved[8]);
  sheet.setWireframe(false);
  sheet.update({ ...mesh, id: 3, indices: new Uint32Array([0, 1, 3]) }, null);
  sheet.setWireframe(true);
  expect(grid.geometry.getAttribute('position').count).toBe(3);
  expect(grid.geometry.getAttribute('position').getX(2)).toBe(0);
  sheet.dispose();
});
