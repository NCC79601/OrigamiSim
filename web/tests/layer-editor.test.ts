import {
  EqualDepth,
  GreaterDepth,
  Line,
  Ray,
  Scene,
  ShaderMaterial,
  Sprite,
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

it('captures two depths by UV in either order, without staging operations or sharing buffers', () => {
  const { editor, world, mesh, ray, commit } = fold(0.2, 0.2);
  expect(editor.beginPair()).toBe(false);
  expect(editor.points()).toEqual([]);
  editor.configure('pick', false);
  expect(editor.down(ray(0.125, 0.2), 0.005)).toBe(true);
  editor.next();
  expect(editor.beginPair()).toBe(true);
  expect(editor.pair).toBeNull();
  expect(editor.beginPair()).toBe(false);
  editor.next();
  const pair = editor.pair;
  if (!pair) throw Error('Missing second face');
  expect(pair.a[0]).toBeCloseTo(0.025, 7);
  expect(pair.b[0]).toBeCloseTo(0.175, 7);
  const copy = editor.pair;
  if (copy) copy.a[0] = 1;
  expect(editor.pair).toEqual(pair);
  expect(editor.points()).toEqual([pair.b]);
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

  // Re-evaluate both markers on the new mesh, keeping their UVs.
  const changed = mesh.positions.slice();
  changed[6] = changed[15] = 0.2;
  editor.update({ ...mesh, positions: changed });
  editor.render(1500, 0.005);
  const updated = visible(EqualDepth);
  expect(updated).toHaveLength(2);
  for (const [i, layer] of updated.entries())
    expect(layer.geometry.getAttribute('position')).toBe(buffers[i]);
  expect(editor.position(pair.b)?.x).toBeCloseTo(0.175, 7);
  expect(editor.pair).toEqual(pair);
  editor.next();
  expect(editor.pair).toBeNull();
  editor.clear();
  editor.render(1500, 0.005);
  expect(editor.pairing).toBe(false);
  expect(visible(EqualDepth)).toHaveLength(0);
  expect(commit).not.toHaveBeenCalled();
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

it('can click a separate point for B and use Next there, retaining the original face A', () => {
  const { editor, ray } = ribbon(4);
  expect(editor.selection.count).toBe(4);
  editor.next();
  const [a] = editor.points();
  editor.beginPair();
  editor.configure('pick', false);
  const other = ray.clone();
  other.origin.y = 0.138;
  expect(editor.down(other, 0.005)).toBe(true);
  expect(editor.pair?.a).toEqual(a);
  expect(editor.pair?.b[0]).toBeCloseTo(0.175, 7);
  expect(editor.pair?.b[1]).toBeCloseTo(0.138, 7);
  editor.next();
  editor.next();
  expect(editor.pair?.a).toEqual(a);
  expect(editor.pair?.b[0]).toBeCloseTo(0.075, 7);
  expect(editor.target(other, 0.005, false)?.[1]).toBeCloseTo(0.138, 7);
  editor.dispose();
});

it('draws saved pairs across selection changes and material reordering until Split', () => {
  const { editor, mesh, positions, panels, world } = ribbon(4);
  editor.beginPair();
  editor.next();
  const pair = editor.pair;
  if (!pair) throw Error('Missing pair');
  const before = editor.points();
  editor.configurePanels({ panels: [...panels].reverse(), bonds: [pair] });
  expect(editor.pairing).toBe(false);
  expect(editor.points()).toEqual(before);
  editor.clear();
  editor.configure('through', false);
  editor.update(mesh);
  const dots = () => world.children.filter((o): o is Sprite => o instanceof Sprite && o.visible);
  editor.render(2000, 0.005);
  expect(dots()).toHaveLength(2);
  const z = dots()[1]?.position.z;
  editor.highlightBond(0);
  editor.render(2000, 0.005);
  expect(world.children.filter((o) => o instanceof Line && o.visible)).toHaveLength(4);
  editor.update({ ...mesh, positions: positions([0, 1, 4, 0, 6]) });
  editor.render(2000, 0.005);
  expect(dots()[1]?.position.z).not.toEqual(z);
  editor.highlightBond();
  editor.configurePanels({ panels, bonds: [] });
  editor.render(2000, 0.005);
  expect(dots()).toHaveLength(0);
  expect(world.children.filter((o) => o instanceof Line && o.visible)).toHaveLength(0);
  editor.dispose();
});

it('shows the precise pin location on the selected face between coarse nodes', () => {
  const { editor, world, ray } = fold(0.2, 0.2);
  const tap = ray(0.165, 0.245);
  editor.configure('pick', false);
  editor.down(tap, 0.005);
  editor.next();
  editor.configure(null, false);
  const at = editor.target(tap, 0.005, false);
  editor.render(1500, 0.005, at);
  const point = world.children.find((o) => o instanceof Sprite && o.visible)?.position;
  expect(point?.x).toBeCloseTo(0.033, 7);
  expect(point?.y).toBeCloseTo(0.049, 7);
  expect(point?.z).toBeCloseTo(0, 7);
  editor.dispose();
});

it('counts adjacent panels sharing one material edge just once', () => {
  const { editor, width } = ribbon(2);
  editor.configure('pick', false);
  const seam = new Ray(new Vector3(width, 0.06, 1), new Vector3(0, 0, -1));
  expect(editor.down(seam, 0.005)).toBe(true);
  expect(editor.selection).toEqual({ index: 0, count: 1 });
  expect(editor.beginPair()).toBe(true);
  editor.next();
  expect(editor.pair).toBeNull();
  expect(editor.down(seam, 0.005)).toBe(true);
  expect(editor.pair).toBeNull();
  editor.dispose();
});
