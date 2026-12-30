import { Quaternion, Vector2, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { PaperCamera } from '../src/camera';
import { Sheet } from '../src/paper';
import { endpointHeight, placeGrip, projectedEdge } from '../src/patternGeometry';
import type { Crease, Layout, Mesh } from '../src/protocol';

it('drags a material height through arbitrary orbit and zoom without changing the camera', () => {
  const camera = new PaperCamera();
  camera.resize(976, 732);
  camera.orbit(130, 25);
  camera.orbit(-35, -91);
  camera.magnify(-280);
  const q = camera.quaternion.clone();
  const axis = projectedEdge(q, camera.pixelsPerMeter);
  if (!axis) throw new Error('Expected a visible right edge');
  const from = new Vector3(0.21, 0.087, 0).project(camera);
  const to = new Vector3(0.21, 0.117, 0).project(camera);
  const dx = (to.x - from.x) * 488;
  const dy = (from.y - to.y) * 366;
  expect(endpointHeight(0.087, axis, dx, dy)).toBeCloseTo(0.117, 10);
  expect(endpointHeight(0.087, axis, dx - 0.1 * axis.y, dy + 0.1 * axis.x)).toBeCloseTo(0.117, 10);
  expect(q.equals(camera.quaternion)).toBe(true);
});

it('preserves the original point on a click and handles both snaps and limits', () => {
  const axis = new Vector2(0, -2000);
  expect(endpointHeight(0.086, axis, 1, 0)).toBe(0.086);
  expect(endpointHeight(0.087, axis, 0, -40)).toBe(0.108);
  expect(endpointHeight(0.108, axis, 20, 43)).toBe(0.087);
  expect(endpointHeight(0.108, axis, 0, 49)).toBeCloseTo(0.0835);
  expect(endpointHeight(0.087, axis, 0, 200)).toBe(0.045);
  expect(endpointHeight(0.087, axis, 0, -200)).toBe(0.145);
  expect(
    projectedEdge(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2), 2000),
  ).toBeNull();
});

it('keeps fold controls on the actual 3D polyline away from a linked crossing', () => {
  const path = [new Vector3(0, 0, 0), new Vector3(0.1, 0, 0.05), new Vector3(0.2, 0, 0)];
  const p = new Vector3();
  placeGrip(path, false, p);
  expect(p.equals(path[1] as Vector3)).toBe(true);
  placeGrip(path, true, p);
  expect(p.x).toBeCloseTo(0.056);
  expect(p.z).toBeCloseTo(0.028);
});

it('uses the resolved crossbar independently of the intersection and clears all extra lines', () => {
  const sheet = new Sheet();
  const mesh: Mesh = {
    id: 1,
    uvs: new Float32Array([0, 0, 0.21, 0, 0.21, 0.297, 0, 0.297]),
    positions: new Float32Array([0, 0, 0, 0.21, 0, 0, 0.21, 0.297, 0, 0, 0.297, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
  const layout: Layout = {
    op: 'waterbomb',
    right: 0.108,
    horizontal: 0.192,
    angle: 0,
    line: 'C',
    height: 0.192,
    intersection: [0.110526, 0.197526],
  };
  const crease: Crease = { a: [0, 0.192], b: [0.21, 0.192], side: 1, angle: 0 };
  const pattern = sheet.material.uniforms.pattern?.value as Vector3;
  sheet.update(mesh, crease, layout);
  expect(pattern.toArray()).toEqual([0.108, 0.192, 3]);
  sheet.update(mesh, crease);
  expect(pattern.toArray()).toEqual([0, 0, 0]);
  expect(sheet.material.uniforms.hasCrease?.value).toBe(true);
  sheet.dispose();
});
