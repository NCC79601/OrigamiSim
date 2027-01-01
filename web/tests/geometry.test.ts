import { EqualDepth, Mesh as Mesh3D } from 'three';
import { describe, expect, it } from 'vitest';
import {
  creaseVertices,
  HEIGHT,
  meshLine,
  nearestVertex,
  stillRaised,
  WIDTH,
} from '../src/geometry';
import { Sheet } from '../src/paper';
import type { Mesh, UV } from '../src/protocol';
import type { Score } from '../src/scoring';

describe('paper display geometry', () => {
  const frame = (): Mesh => ({
    id: 1,
    positions: new Float32Array([0, 0, 0, WIDTH, 0, 0, WIDTH, HEIGHT, 0, 0, HEIGHT, 0]),
    uvs: new Float32Array([0, 0, WIDTH, 0, WIDTH, HEIGHT, 0, HEIGHT]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });

  it('checks springback at the pressed material point and ignores unrelated peaks', () => {
    const before = frame(),
      after = frame();
    before.positions[2] = 0.1;
    before.positions[5] = 0.11;
    after.positions[2] = 0.012;
    after.positions[5] = 0.105;
    expect(stillRaised(before, after, [[0, 0]])).toBe(false);
    expect(
      stillRaised(before, after, [
        [0, 0],
        [WIDTH, 0],
      ]),
    ).toBe(true);
    before.positions[5] = 0.021;
    expect(stillRaised(before, after, [[WIDTH, 0]])).toBe(false);
  });

  it('reuses buffers, refreshes pick bounds and preserves the old snapshot', () => {
    const sheet = new Sheet();
    const first = frame();
    sheet.update(first);
    const position = sheet.geometry.getAttribute('position');
    const next = frame();
    next.id++;
    next.positions[11] = 0.1;
    sheet.update(next);
    expect(sheet.geometry.getAttribute('position')).toBe(position);
    expect(position.getZ(3)).toBeCloseTo(0.1);
    expect(sheet.geometry.boundingSphere?.center.z).toBeCloseTo(0.05);
    expect(first.positions[11]).toEqual(0);
  });

  it('uses the material extent for square and rectangular sheets despite folding', () => {
    const sheet = new Sheet();
    const mesh = frame();
    sheet.update(mesh);
    const size = sheet.material.uniforms.sheetSize?.value;
    expect(size.x).toBeCloseTo(WIDTH);
    expect(size.y).toBeCloseTo(HEIGHT);
    mesh.uvs.set([0, 0, 0.2, 0, 0.2, 0.2, 0, 0.2]);
    sheet.update(mesh);
    expect(size.x).toBeCloseTo(0.2);
    expect(size.y).toBeCloseTo(0.2);
    sheet.dispose();
  });

  it('detects a changed diagonal or UV even when counts stay equal', () => {
    const sheet = new Sheet();
    sheet.update(frame());
    const flat = sheet.geometry;
    const flipped = { ...frame(), indices: new Uint32Array([0, 1, 3, 1, 2, 3]) };
    sheet.update(flipped);
    const changed = sheet.geometry;
    expect(changed).not.toBe(flat);
    const uvs = flipped.uvs.slice();
    uvs[0] = 0.01;
    sheet.update({ ...flipped, uvs });
    expect(sheet.geometry).not.toBe(changed);
  });
});

describe('flexible material picking', () => {
  it('orders subdivided hinge vertices in material space independently of deformation', () => {
    const a: UV = [0.073, 0.184],
      b: UV = [0.153, 0.024];
    const uvs = new Float32Array([...b, 0.113, 0.104, 0, 0, ...a, 0.113, 0.1041, 0.053, 0.224]);
    expect(creaseVertices(uvs, { a, b })).toEqual([3, 1, 0]);
    expect(creaseVertices(uvs, { a: b, b: a })).toEqual([0, 1, 3]);
    expect(creaseVertices(uvs, { a, b: a })).toEqual([]);
    expect(nearestVertex(uvs, [0.112, 0.103])).toBe(1);
    expect(nearestVertex(new Float32Array(), a)).toBe(-1);
  });

  it('keeps normals separate across a dynamically deformed crease', () => {
    const crease: Score = { a: [0, 0], b: [WIDTH, HEIGHT], kind: 'valley' };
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
    sheet.update(mesh, [crease]);
    const geometry = sheet.geometry;
    const normals = geometry.getAttribute('normal');
    expect(normals.count).toBe(8);
    expect(normals.getZ(0)).toBeCloseTo(1);
    expect(normals.getZ(5)).toBeLessThan(1);
    sheet.setWireframe(true);
    const positions = mesh.positions.slice();
    positions[14] = 0.03;
    sheet.update({ ...mesh, id: 2, positions }, [crease]);
    expect(sheet.geometry).toBe(geometry);
    expect(geometry.getAttribute('position').getZ(4)).toBeCloseTo(0.03);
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
  sheet.update(mesh);
  sheet.setWireframe(true);
  const grid = sheet.children[0];
  if (!(grid instanceof Mesh3D)) throw new Error('Missing grid');
  expect(sheet.material.polygonOffset).toBe(false);
  expect(grid.material.depthFunc).toBe(EqualDepth);
  const first = grid.geometry.getAttribute('position');
  expect(first.count).toBe(6);
  const moved = mesh.positions.slice();
  moved[8] = 0.01;
  sheet.update({ ...mesh, id: 2, positions: moved });
  expect(grid.geometry.getAttribute('position')).toBe(first);
  expect(first.getZ(2)).toBe(moved[8]);
  expect(first.getZ(4)).toBe(moved[8]);
  sheet.setWireframe(false);
  sheet.update({ ...mesh, id: 3, indices: new Uint32Array([0, 1, 3]) });
  sheet.setWireframe(true);
  expect(grid.geometry.getAttribute('position').count).toBe(3);
  expect(grid.geometry.getAttribute('position').getX(2)).toBe(0);
  sheet.dispose();
});

it('refines the exact material segment without creating a fold or sampling an accidental tap', () => {
  const a: UV = [0, 0.021132],
    b: UV = [0.1732, 0.201];
  expect(meshLine(a, b, 40)).toEqual({ op: 'subdivide', sites: true, a, b });
  expect(meshLine(b, a, 40)).toEqual({ op: 'subdivide', sites: true, a: b, b: a });
  expect(meshLine(a, null, 40)).toBeNull();
  expect(meshLine(a, b, 1)).toBeNull();
  expect(meshLine(b, b, 0, a)).toEqual({ op: 'subdivide', sites: true, a, b });
  expect(meshLine(b, a, 0, a)).toBeNull();
  expect(meshLine(a, [0, a[1] + 1e-8], 40)).toBeNull();
});
