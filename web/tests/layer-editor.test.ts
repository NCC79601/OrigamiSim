import {
  EqualDepth,
  GreaterDepth,
  Line,
  Ray,
  Scene,
  ShaderMaterial,
  SpriteMaterial,
  Mesh as Surface,
  Vector3,
} from 'three';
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

it('groups separate depths of one material panel without losing the primary UV or changing history', () => {
  const { editor, world, mesh, ray, commit } = fold(0.2, 0.2);
  expect(editor.merge()).toBe(false);
  expect(editor.points()).toEqual([]);
  editor.configure('pick', false);
  expect(editor.down(ray(0.125, 0.2), 0.005)).toBe(true);
  editor.configure(null, false);
  editor.next();
  expect(editor.merge('below')).toBe(false);
  expect(editor.merge()).toBe(true);
  expect(editor.group).toEqual({ first: 0, last: 1, size: 2, canMerge: false });
  expect(editor.selection.index).toBe(1);
  const points = editor.points();
  expect(points[0]?.[0]).toBeCloseTo(0.025, 7);
  expect(points[1]?.[0]).toBeCloseTo(0.175, 7);
  const copy = editor.points();
  if (copy[0]) copy[0][0] = 1;
  expect(editor.points()).toEqual(points);
  const lower = new Ray(new Vector3(0.035, 0.067, -1), new Vector3(0, 0, 1));
  const grip = editor.targets(lower, 0.005);
  expect(grip?.[0]?.[0]).toBeCloseTo(0.035, 7);
  expect(grip?.[1]?.[0]).toBeCloseTo(0.165, 7);
  expect(grip?.[0]?.[1]).toBeCloseTo(0.067, 7);
  editor.render(1500, 0.005);
  const visible = (depth: number) =>
    world.children.filter(
      (obj): obj is Surface =>
        obj instanceof Surface && obj.visible && obj.material.depthFunc === depth,
    );
  expect(visible(EqualDepth)).toHaveLength(2);
  expect(visible(GreaterDepth)).toHaveLength(2);
  const buffers = visible(EqualDepth).map((layer) => layer.geometry.getAttribute('position'));
  const foci = visible(EqualDepth).map(({ material }) => {
    if (!(material instanceof ShaderMaterial)) throw Error('Missing layer shader');
    return material.uniforms.focus?.value as Vector3;
  });
  expect(foci[0]?.x).toBeCloseTo(0.025, 7);
  expect(foci[1]?.x).toBeCloseTo(0.175, 7);
  expect(foci[0]?.z).toBeGreaterThan(0);
  expect(world.children.some((o) => o instanceof Line && o.visible)).toBe(false);

  // The upper face went elsewhere. Never move just the lower one or
  // substitute a point on the other side of the same material panel.
  const changed = mesh.positions.slice();
  changed[6] = changed[15] = 0.2;
  editor.update({ ...mesh, positions: changed });
  editor.render(1500, 0.005);
  const updated = visible(EqualDepth);
  expect(updated).toHaveLength(2);
  for (const [i, layer] of updated.entries())
    expect(layer.geometry.getAttribute('position')).toBe(buffers[i]);
  expect(editor.targets(lower, 0.005)).toBeNull();
  expect(editor.points()).toEqual(points);
  editor.split();
  editor.render(1500, 0.005);
  expect(visible(EqualDepth)).toHaveLength(1);
  expect(editor.points()).toEqual(points.slice(0, 1));
  expect(editor.targets(lower, 0.005)?.[0]?.[0]).toBeCloseTo(0.035, 7);
  expect(commit).not.toHaveBeenCalled();
  editor.clear();
  expect(editor.targets(lower, 0.005)).toBeNull();
  editor.dispose();
  expect(world.children).toHaveLength(0);
});

// A continuous ribbon folded back and forth at its panel boundaries.
// Heights are deliberately distinct, even when material coordinates share x.
function ribbon(count: number) {
  const { editor, world } = fold(0.2, 0.2);
  const width = 0.2 / count;
  const panels = Array.from({ length: count }, (_, i): UV[] => [
    [i * width, 0],
    [(i + 1) * width, 0],
    [(i + 1) * width, 0.2],
    [i * width, 0.2],
  ]);
  const vertices = Array.from({ length: count + 1 }, (_, i) => i);
  const positions = (heights: number[]) =>
    new Float32Array(
      vertices.flatMap((i) => {
        const x = (i % 2) * width,
          z = (heights[i] ?? i) * 0.001;
        return [x, 0, z, x, 0.2, z];
      }),
    );
  const mesh: Mesh = {
    id: 2,
    positions: positions([]),
    uvs: new Float32Array(vertices.flatMap((i) => [width * i, 0, width * i, 0.2])),
    indices: new Uint32Array(
      panels.flatMap((_, i) => {
        const v = 2 * i;
        return [v, v + 2, v + 3, v, v + 3, v + 1];
      }),
    ),
  };
  editor.configurePanels({ panels });
  editor.update(mesh);
  editor.configure('pick', false);
  const ray = new Ray(new Vector3(width / 2, 0.07, 1), new Vector3(0, 0, -1));
  expect(editor.down(ray, 0.004)).toBe(true);
  editor.configure(null, false);
  return { editor, ray, mesh, positions, panels, world, width };
}

it('adds neighbours without wrapping, stops at eight and cycles back to one independent layer', () => {
  const { editor, ray } = ribbon(9);
  expect(editor.selection.count).toBe(9);
  expect(editor.merge('above')).toBe(false);
  editor.next();
  editor.merge();
  expect(editor.group).toMatchObject({ first: 1, last: 2 });
  editor.merge();
  expect(editor.group).toMatchObject({ first: 0, last: 2 });
  for (let n = 3; n < 8; n++) expect(editor.merge()).toBe(true);
  expect(editor.group).toEqual({ first: 0, last: 7, size: 8, canMerge: false });
  expect(editor.merge()).toBe(false);
  expect(editor.targets(ray, 0.005)).toHaveLength(8);
  editor.next();
  expect(editor.group).toMatchObject({ first: 2, last: 2, size: 1 });
  expect(editor.merge('above')).toBe(true);
  expect(editor.group).toMatchObject({ first: 1, last: 2 });
  editor.dispose();
});

it('preserves grouping on a reordered UV partition and refuses a newly interleaved layer', () => {
  const { editor, ray, mesh, positions, panels, world } = ribbon(4);
  expect(editor.merge()).toBe(true);
  const before = editor.points();
  editor.configurePanels({ panels: [...panels].reverse() });
  editor.update(mesh);
  expect(editor.targets(ray, 0.004)).toEqual(before);
  editor.render(2000, 0.005);
  expect(world.children.filter((o) => o instanceof Line && o.visible)).toHaveLength(4);
  editor.update({ ...mesh, positions: positions([0, 1, 4, 0, 6]) });
  expect(editor.targets(ray, 0.004)).toBeNull();
  expect(editor.points()).toEqual(before);
  editor.configurePanels(null);
  expect(editor.points()).toEqual([]);
  editor.dispose();
});

it('counts adjacent panels sharing one material edge just once', () => {
  const { editor, width } = ribbon(2);
  editor.configure('pick', false);
  const seam = new Ray(new Vector3(width, 0.06, 1), new Vector3(0, 0, -1));
  expect(editor.down(seam, 0.005)).toBe(true);
  expect(editor.selection).toEqual({ index: 0, count: 1 });
  expect(editor.merge()).toBe(false);
  editor.dispose();
});
