import { Ray, Scene, SpriteMaterial, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { LayerEditor } from '../src/layer-editor';
import type { Mesh, UV } from '../src/protocol';

// Selection and construction use real materials and geometry. Only the
// browser canvas used to paint a handle is absent in a Node test.
vi.mock('../src/paper', () => ({ markerMaterial: () => new SpriteMaterial() }));

function fold(width: number, height: number) {
  const panels: UV[][] = [
    [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ],
  ];
  const x = width / 2;
  const mesh: Mesh = {
    id: 1,
    uvs: new Float32Array([0, 0, x, 0, width, 0, 0, height, x, height, width, height]),
    positions: new Float32Array([
      0,
      0,
      0,
      x,
      0,
      0,
      0,
      0,
      0.002,
      0,
      height,
      0,
      x,
      height,
      0,
      0,
      height,
      0.002,
    ]),
    indices: new Uint32Array([0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]),
  };
  const world = new Scene();
  const commit = vi.fn(),
    selected = vi.fn();
  const editor = new LayerEditor(world, commit, selected, vi.fn());
  editor.configurePanels({ panels });
  editor.update(mesh);
  const ray = (u: number, v: number) =>
    new Ray(new Vector3(width * u, height * v, 1), new Vector3(0, 0, -1));
  return { mesh, editor, world, ray, commit, selected };
}

it.each([
  [0.2, 0.2],
  [0.21, 0.297],
])('cycles two depths on an unmarked %s by %s sheet', (width, height) => {
  const { editor, world, ray, selected, mesh, commit } = fold(width, height);
  editor.configure('pick', false);
  expect(editor.down(ray(0.125, 0.2), 0.005)).toBe(true);
  expect(selected).toHaveBeenCalledOnce();
  editor.configure(null, false);
  editor.render(1500, 0.005);
  expect(editor.selection).toEqual({ index: 0, count: 2 });
  expect(editor.target(ray(0.125, 0.2), 0.005, true)).toEqual([width, 0]);
  editor.next();
  editor.render(1500, 0.005);
  expect(editor.selection).toEqual({ index: 1, count: 2 });
  expect(editor.target(ray(0.125, 0.2), 0.005, true)).toEqual([0, 0]);
  const below = new Ray(new Vector3(width * 0.125, height * 0.2, -1), new Vector3(0, 0, 1));
  expect(editor.target(below, 0.005, false)?.[0]).toBeCloseTo(width * 0.125, 7);
  editor.configure('through', false);
  editor.down(ray(0.125, 0.2), 0.005);
  editor.hover(ray(0.25, 0.35), 0.005);
  editor.render(1500, 0.005);
  editor.up(ray(0.25, 0.35), 0.005, true);
  expect(commit.mock.calls[0]?.[0].a[0]).toBeCloseTo(width * 0.125, 7);
  expect(commit.mock.calls[0]?.[0].b[0]).toBeCloseTo(width * 0.25, 7);
  editor.next();
  editor.configure(null, false);
  // The front flap has moved away. The old ray now hits only the other flap.
  const changed = mesh.positions.slice();
  changed[6] = changed[15] = width;
  editor.update({ ...mesh, positions: changed });
  expect(editor.target(ray(0.125, 0.2), 0.005, true)).toBeNull();
  editor.configurePanels(null);
  expect(editor.locked).toBeUndefined();
  editor.dispose();
  expect(world.children).toHaveLength(0);
});
