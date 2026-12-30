import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { edgeKey } from '../src/geometry';
import { Sheet } from '../src/paper';
import { PaperNormals } from '../src/paper-normals';
import type { Mesh, UV } from '../src/protocol';

// Two unequal strips meet at the same angle along the full width. Switching
// either diagonal must not change how much each side contributes at the ends.
function strip(angle: number, reverse = false): Mesh {
  const uv: UV[] = [
    [0, 0],
    [0.04, 0],
    [0.2, 0],
    [0, 0.2],
    [0.04, 0.2],
    [0.2, 0.2],
  ];
  return {
    id: 1,
    positions: new Float32Array(
      uv.flatMap(([x, y]) =>
        x <= 0.04 ? [x, y, 0] : [0.04 + 0.16 * Math.cos(angle), y, 0.16 * Math.sin(angle)],
      ),
    ),
    uvs: new Float32Array(uv.flat()),
    indices: new Uint32Array(
      reverse ? [0, 1, 3, 1, 4, 3, 1, 2, 4, 2, 5, 4] : [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4],
    ),
  };
}
const normalAt = (angle: number) => new Vector3(-Math.sin(angle), 0, Math.cos(angle));

it('uses sector angles at both ends of a bend for either triangulation', () => {
  const sheet = new Sheet();
  const angle = Math.PI / 3;
  for (const reverse of [false, true]) {
    const mesh = strip(angle, reverse);
    sheet.update(mesh);
    const normals = sheet.geometry.getAttribute('normal');
    for (const i of [1, 4]) {
      const actual = new Vector3().fromBufferAttribute(normals, i);
      expect(actual.distanceTo(normalAt(angle / 2))).toBeLessThan(1e-6);
    }
    expect(sheet.geometry.getAttribute('position').array).toEqual(mesh.positions);
    expect(sheet.geometry.getIndex()?.array).toEqual(mesh.indices);
  }
  sheet.dispose();
});

it('refreshes just the changing pose and keeps measured sharp turns separate', () => {
  const sheet = new Sheet();
  sheet.update(strip(0.2));
  const geometry = sheet.geometry;
  const normals = geometry.getAttribute('normal') as BufferAttribute;
  expect(normals.usage).toBe(DynamicDrawUsage);
  const version = normals.version;
  sheet.update(strip(0.2));
  expect(normals.version).toBe(version);
  const angle = -Math.PI / 4;
  sheet.update(strip(angle));
  expect(sheet.geometry).toBe(geometry);
  expect(geometry.getAttribute('normal')).toBe(normals);
  expect(normals.version).toBeGreaterThan(version);
  expect(
    new Vector3().fromBufferAttribute(normals, 1).distanceTo(normalAt(angle / 2)),
  ).toBeLessThan(1e-6);

  const release = vi.fn();
  geometry.addEventListener('dispose', release);
  sheet.update(strip(angle), [], [edgeKey(1, 4, 6)]);
  expect(release).toHaveBeenCalledOnce();
  const index = sheet.geometry.getIndex();
  if (!index) throw Error('Missing paper triangles');
  const sharp = sheet.geometry.getAttribute('normal');
  const left = new Vector3().fromBufferAttribute(sharp, index.getX(1));
  const right = new Vector3().fromBufferAttribute(sharp, index.getX(6));
  expect(left.distanceTo(normalAt(0))).toBeLessThan(1e-6);
  expect(right.distanceTo(normalAt(angle))).toBeLessThan(1e-6);
  sheet.dispose();
});

it('skips a collapsed face without poisoning adjacent shading', () => {
  const mesh = strip(0);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  const normals = new PaperNormals();
  expect(() => normals.update(geometry)).toThrow('indexed');
  geometry.setIndex([0, 1, 4, 1, 1, 2]);
  normals.update(geometry);
  const values = geometry.getAttribute('normal');
  expect(values.array.every(Number.isFinite)).toBe(true);
  expect(values.getZ(1)).toBe(1);
  geometry.dispose();
});
