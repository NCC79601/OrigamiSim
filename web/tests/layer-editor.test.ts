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
import { stepName } from '../src/history';
import { joinPanel, LayerEditor } from '../src/layer-editor';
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

it('collects two depths by UV, without staging operations or sharing buffers', () => {
  const { editor, world, mesh, ray, commit } = fold(0.2, 0.2);
  editor.toggle();
  expect(editor.points()).toEqual([]);
  editor.configure('pick', false);
  expect(editor.down(ray(0.125, 0.2), 0.005)).toBe(true);
  const top = editor.active;
  expect(editor.selected).toEqual([top]);
  expect(editor.isSelected).toBe(true);
  editor.next();
  const bottom = editor.active;
  if (!top || !bottom) throw Error('Missing material hits');
  expect(editor.selected).toEqual([top]);
  expect(editor.points()).toEqual([bottom]);
  expect(editor.isSelected).toBe(false);
  editor.toggle();
  expect(editor.isSelected).toBe(true);
  expect(top[0]).toBeCloseTo(0.175, 7);
  expect(bottom[0]).toBeCloseTo(0.025, 7);
  const [copy] = editor.selected;
  if (copy) copy[0] = 1;
  expect(editor.points()).toEqual([top, bottom]);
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
  expect(editor.position(top)?.x).toBeCloseTo(0.175, 7);
  expect(editor.selected).toEqual([top, bottom]);
  editor.next();
  expect(editor.active).toEqual(top);
  editor.toggle();
  expect(editor.selected).toEqual([bottom]);
  expect(editor.active).toEqual(bottom);
  expect(editor.isSelected).toBe(true);
  editor.clear();
  editor.render(1500, 0.005);
  expect(editor.selected).toEqual([]);
  expect(editor.active).toBeUndefined();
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

function touchingRibbon(
  count: number,
  heights = Array.from({ length: count + 1 }, (_, i) => i * 0.25),
) {
  const r = ribbon(count);
  r.editor.clear();
  r.editor.configure('pick', false);
  r.editor.update({ ...r.mesh, positions: r.positions(heights) });
  r.editor.down(r.ray, 0.005);
  return r;
}

it('joins the exact hit sequence once and restricts it to a contiguous subset in depth order', () => {
  const { editor, ray, mesh } = touchingRibbon(5);
  const action = editor.spot;
  if (action?.op !== 'merge') throw Error('No contact chain');
  const expected = editor.pick.hits(ray).map((hit) => hit.at);
  expect(action).toEqual({ op: 'merge', stack: true, spot: true, points: expected });
  expect(expected).toHaveLength(5);
  expect(expected[0]?.[1]).toBeCloseTo(0.07, 7);
  expect(stepName(action)).toBe('Merge here · 5 layers');
  action.points.reverse();
  expect(editor.spot?.points).toEqual(expected);
  editor.next();
  editor.next();
  editor.toggle();
  expect(editor.spot).toBeUndefined();
  // Re-pick the middle layer last. Neither that click order nor the
  // per-panel nearest mesh node can replace the original ray witnesses.
  editor.down(ray, 0.005, true);
  expect(editor.selected).toEqual([expected[0], expected[2], expected[1]]);
  expect(editor.spot?.points).toEqual(expected.slice(0, 3));
  const shifted = ray.clone();
  shifted.origin.y += 0.02;
  editor.down(shifted, 0.005, true);
  expect(editor.selected).toHaveLength(4);
  expect(editor.spot).toBeUndefined();
  editor.clear();
  editor.down(ray, 0.005);
  expect(editor.spot?.points).toHaveLength(5);
  editor.update(mesh);
  expect(editor.spot).toBeUndefined();
  expect(editor.selected).toHaveLength(1);
  editor.dispose();
});

it('stops at air gaps and never silently clips a run longer than eight layers', () => {
  // Five depths at 3.00, 2.25, 0.75, 0.50 and 0.25 mm.
  const { editor } = touchingRibbon(5, [0, 0.5, 0.5, 1, 3.5, 2.5]);
  expect(editor.spot?.points).toHaveLength(2);
  editor.next();
  editor.toggle();
  editor.next();
  editor.toggle();
  expect(editor.spot).toBeUndefined();
  editor.only();
  expect(editor.spot?.points).toHaveLength(3);
  editor.dispose();
  const { editor: deep } = touchingRibbon(9);
  expect(deep.spot).toBeUndefined();
  for (let n = 2; n <= 8; n++) {
    deep.next();
    deep.toggle();
    expect(deep.spot?.points).toHaveLength(n);
  }
  deep.dispose();
});

it('rejects a repeated material face, a crease boundary and a click on an exposed edge', () => {
  const { editor, ray, mesh, positions, panels } = touchingRibbon(4);
  editor.clear();
  const edge = ray.clone();
  edge.origin.y = 0;
  editor.down(edge, 0.005);
  expect(editor.selection.count).toBe(4);
  expect(editor.spot).toBeUndefined();
  editor.clear();
  edge.origin.set(0.05, 0.07, 1);
  editor.down(edge, 0.005);
  expect(editor.spot).toBeUndefined();
  editor.clear();
  const whole: UV[] = [
    [0, 0],
    [0.2, 0],
    [0.2, 0.2],
    [0, 0.2],
  ];
  editor.configurePanels({ panels: [whole] });
  editor.update({ ...mesh, positions: positions([0, 0.2, 0.4, 0.6, 0.8]) });
  editor.down(ray, 0.005);
  expect(editor.selection.count).toBe(4);
  expect(editor.spot).toBeUndefined();
  editor.configurePanels({ panels });
  editor.dispose();
});

it('highlights the same material child after the face list changes order', () => {
  const left: UV[] = [
    [0, 0],
    [0.1, 0],
    [0.1, 0.2],
    [0, 0.2],
  ];
  const right: UV[] = [
    [0.1, 0],
    [0.2, 0],
    [0.2, 0.2],
    [0.1, 0.2],
  ];
  for (const panels of [
    [left, right],
    [right, left],
  ]) {
    expect(panels[joinPanel(panels, [0.1, 0.05])]).toBe(left);
    expect(panels[joinPanel(panels, [0.1 + 1e-9, 0.05])]).toBe(right);
    expect(joinPanel(panels, [0.3, 0.05])).toBe(-1);
  }
});

it('cycles overlapping fragments after a face split without changing the release target on hover', () => {
  const { editor, panels, world, mesh, positions, ray } = touchingRibbon(4);
  const a: UV = [0.175, 0.0703456789012],
    b: UV = [0.125, 0.07];
  const first = { a, b, site: 1, spot: true };
  const second = { a: [0.175, 0.16] as UV, b: [0.125, 0.16] as UV, site: 2, spot: true };
  const separated = { a: [0.075, 0.07] as UV, b: [0.025, 0.07] as UV, site: 1, spot: true };
  const bonds = [first, second, separated];
  const stacks = [panels.slice(0, 2), panels.slice(2)];
  editor.configurePanels({ panels, bonds, stacks });
  expect(editor.merged?.count).toBe(2);
  editor.clear();
  const markers = () =>
    world.children.filter(
      (o): o is Sprite => o instanceof Sprite && o.visible && o.name === 'Local join',
    );
  editor.render(2000, 0.005);
  expect(markers()).toHaveLength(3);
  const pixelDistance = (p: Vector3) => ray.distanceToPoint(p) * 2000;
  expect(editor.pickSite(pixelDistance)).toBe(true);
  expect(editor.spot).toBeUndefined();
  expect(editor.pickSite(pixelDistance, true)).toBe(true);
  expect(editor.selected).toEqual([]);
  expect(editor.spot).toEqual({ op: 'split', points: [a, b], spot: true, span: true });
  expect(editor.release).toEqual({ index: 0, total: 2, gap: 0, count: 2 });
  expect(editor.pickSite(pixelDistance, true)).toBe(true);
  expect(editor.pickSite(pixelDistance)).toBe(true);
  expect(editor.release?.index).toBe(1);
  editor.clearProjectedJoins();
  expect(editor.release?.total).toBe(1);
  expect(editor.spot).toEqual({
    op: 'split',
    points: [separated.a, separated.b],
    spot: true,
    span: true,
  });
  editor.render(2000, 0.005);
  expect(editor.pickSite(pixelDistance, true)).toBe(true);
  expect(editor.spot?.points).toEqual([a, b]);
  const release = editor.spot;
  if (!release) throw Error('Missing local release');
  expect(stepName(release)).toBe('Split here');
  // A bridge restored in a different list order produces a single run.
  const bridge = { a: b, b: separated.a, site: 1, spot: true };
  editor.configurePanels({ panels, bonds: [separated, first, bridge], stacks });
  expect(editor.pickSite(pixelDistance, true)).toBe(true);
  expect(editor.release).toEqual({ index: 0, total: 1, gap: 0, count: 4 });
  expect(editor.spot?.points).toEqual([a, b, separated.a, separated.b]);
  for (const invalid of [4, -1, 0.1, NaN]) editor.selectGap(invalid);
  expect(editor.release?.gap).toBe(0);
  editor.selectGap(2);
  editor.pickSite(pixelDistance, true);
  editor.clearProjectedJoins();
  expect(editor.release?.gap).toBe(2);
  expect(editor.spot?.points).toEqual([b, separated.a]);
  editor.selectGap(0);
  expect(editor.spot?.points).toHaveLength(4);
  editor.configurePanels({ panels, bonds: [second], stacks });
  editor.render(2000, 0.005);
  expect(markers()).toHaveLength(1);
  expect(editor.spot).toBeUndefined();
  expect(editor.pickSite(pixelDistance, true)).toBe(false);
  editor.update({ ...mesh, positions: positions([1, 2, 3, 4, 5]) });
  editor.render(2000, 0.005);
  expect(markers()[0]?.position.z).toBeCloseTo(0.0045, 7);
  ray.origin.y = 0.156;
  expect(editor.pickSite(pixelDistance, true)).toBe(true);
  expect(editor.spot).toEqual({
    op: 'split',
    points: [second.a, second.b],
    spot: true,
    span: true,
  });
  editor.clear();
  expect(editor.spot).toBeUndefined();
  editor.dispose();
  expect(world.children).toHaveLength(0);
});

it('keeps multiple pressure hits when inspecting another depth', () => {
  const { editor, ray } = ribbon(4);
  expect(editor.selection.count).toBe(4);
  const a = editor.active;
  editor.next();
  const b = editor.active;
  expect(editor.points()).toEqual([b]);
  editor.toggle();
  editor.configure('pick', false);
  const other = ray.clone();
  other.origin.y = 0.138;
  expect(editor.down(other, 0.005, true)).toBe(true);
  const c = editor.active;
  expect(c?.[0]).toBeCloseTo(0.075, 7);
  expect(c?.[1]).toBeCloseTo(0.138, 7);
  expect(editor.selected).toEqual([a, b, c]);
  editor.next();
  expect(editor.active?.[0]).toBeCloseTo(0.025, 7);
  expect(editor.points()).toEqual([a, b, c]);
  expect(editor.target(other, 0.005, false)?.[1]).toBeCloseTo(0.138, 7);
  editor.remove(1);
  expect(editor.selected).toEqual([a, c]);
  editor.dispose();
});

it('respects the depth explicitly inspected with Next on a second click', () => {
  const { editor, ray } = ribbon(4);
  editor.configure('pick', false);
  const top = editor.active;
  editor.next();
  editor.next();
  const focus = editor.active;
  editor.down(ray, 0.005);
  expect(editor.selection.index).toBe(2);
  expect(editor.selected).toEqual([top, focus]);
  editor.dispose();
});

it('deselects a repeated click even with unselected faces underneath', () => {
  const { editor, ray } = ribbon(4);
  editor.configure('pick', false);
  editor.down(ray, 0.004);
  expect(editor.selected).toEqual([]);
  expect(editor.active).toBeUndefined();
  expect(editor.points()).toEqual([]);
  expect(editor.selection.count).toBe(0);
  editor.dispose();
});

it('cycles deeper on Shift-click and caps a selection at eight', () => {
  const { editor, ray, world } = ribbon(10);
  editor.configure('pick', false);
  for (let i = 1; i < 8; i++) {
    editor.down(ray, 0.004, true);
    expect(editor.selection.index).toBe(i);
    expect(editor.selected).toHaveLength(i + 1);
    expect(editor.isSelected).toBe(true);
  }
  editor.render(2000, 0.004);
  const layers = world.children.filter(
    (o): o is Surface => o instanceof Surface && o.visible && o.material.depthFunc === EqualDepth,
  );
  expect(layers).toHaveLength(8);
  const primary = layers.filter(
    (o) => o.material instanceof ShaderMaterial && !o.material.uniforms.secondary?.value,
  );
  expect(primary).toHaveLength(1);
  const previous = editor.selected;
  editor.down(ray, 0.004, true);
  expect(editor.isSelected).toBe(false);
  editor.toggle();
  editor.remove(-1);
  editor.remove(8);
  expect(editor.selected).toEqual(previous);
  editor.remove(3);
  editor.toggle();
  expect(editor.selected).toHaveLength(8);
  expect(editor.selected[7]).toEqual(editor.active);
  editor.dispose();
  expect(world.children).toHaveLength(0);
});

it('removes an exposed member and uses Shift to add a deeper hit anywhere on the stack', () => {
  const { editor, ray } = ribbon(3);
  editor.configure('pick', true);
  const other = ray.clone();
  other.origin.y = 0.15;
  editor.down(other, 0.005);
  expect(editor.selected).toHaveLength(0);
  editor.down(other, 0.005);
  expect(editor.selected).toHaveLength(1);
  editor.down(ray, 0.005, true);
  expect(editor.selection.index).toBe(1);
  expect(editor.selected).toHaveLength(2);
  editor.dispose();
});

it('shades connected stacks by material face and splits only a selected member', () => {
  const { editor, mesh, panels, positions, world } = ribbon(4);
  const at = (x: number, y = 0.1): UV => [x, y];
  const bonds = [
    { a: at(0.17), b: at(0.13) },
    { a: at(0.08), b: at(0.02) },
  ];
  const stacks = () =>
    world.children.filter(
      (o): o is Surface => o instanceof Surface && o.visible && o.name === 'Merged stack',
    );
  editor.configurePanels({ panels, bonds });
  editor.render(1800, 0.004);
  expect(stacks()).toHaveLength(2);
  expect(editor.merged).toEqual({ at: at(0.17), count: 2 });
  const bridge = { a: at(0.12, 0.02), b: at(0.06) };
  editor.configurePanels({ panels: [...panels].reverse(), bonds: [...bonds, bridge] });
  editor.render(1800, 0.004);
  expect(stacks()).toHaveLength(1);
  expect(editor.merged).toEqual({ at: at(0.17), count: 4 });
  editor.next();
  expect(editor.merged).toBeUndefined();
  editor.toggle();
  expect(editor.merged).toEqual({ at: bridge.a, count: 4 });
  editor.clear();
  editor.render(1800, 0.004);
  expect(editor.merged).toBeUndefined();
  expect(stacks()).toHaveLength(1);
  const tint = stacks()[0];
  expect(tint?.material).toMatchObject({ depthFunc: EqualDepth, depthWrite: false });
  const buffer = tint?.geometry.getAttribute('position');
  expect(buffer?.count).toBe(mesh.indices.length);
  expect(world.children.filter((o) => o instanceof Sprite && o.visible)).toHaveLength(0);
  const before = buffer?.array.slice();
  editor.update({ ...mesh, positions: positions([0, 1, 4, 0, 6]) });
  editor.render(1800, 0.004);
  expect(tint?.geometry.getAttribute('position')).toBe(buffer);
  expect(buffer?.array).not.toEqual(before);
  editor.configurePanels({ panels, bonds: [] });
  editor.render(1800, 0.004);
  expect(stacks()).toHaveLength(0);
  editor.dispose();
  expect(world.children).toHaveLength(0);
});

it('does not infer a stack from a coincident shared boundary', () => {
  const { editor, panels } = ribbon(4);
  editor.configurePanels({ panels, bonds: [{ a: [0.17, 0.05], b: [0.1, 0.05] }] });
  expect(editor.merged).toBeUndefined();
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
  editor.clear();
  const seam = new Ray(new Vector3(width, 0.06, 1), new Vector3(0, 0, -1));
  expect(editor.down(seam, 0.005)).toBe(true);
  expect(editor.selection).toEqual({ index: 0, count: 1 });
  expect(editor.selected).toHaveLength(1);
  editor.next();
  expect(editor.active).toEqual(editor.selected[0]);
  expect(editor.down(seam, 0.005)).toBe(true);
  expect(editor.selected).toHaveLength(0);
  editor.dispose();
});

it('uses current member polygons after an old bonded face has split', () => {
  const { editor, panels, world } = ribbon(4);
  const bonds = [{ a: [0.15, 0.07] as UV, b: [0.06, 0.15] as UV }];
  editor.configurePanels({ panels, bonds, stacks: [panels.slice(1)] });
  expect(editor.merged?.count).toBe(3);
  expect(editor.merged?.at[0]).toBeCloseTo(0.175, 7);
  expect(editor.merged?.at[1]).toBeCloseTo(0.1, 7);
  editor.clear();
  editor.render(1800, 0.004);
  const tint = world.children.find(
    (o): o is Surface => o instanceof Surface && o.name === 'Merged stack',
  );
  expect(tint?.geometry.getAttribute('position').count).toBe(18);
  editor.configurePanels({ panels, bonds, stacks: [] });
  editor.render(1800, 0.004);
  expect(tint?.visible).toBe(false);
  editor.dispose();
});

it('can keep just the focused hidden depth for the next guided fold', () => {
  const { editor, ray } = fold(0.2, 0.2);
  editor.configure('pick', false);
  editor.down(ray(0.1, 0.25), 0.005);
  const top = editor.active;
  editor.next();
  const back = editor.active;
  expect(top).not.toEqual(back);
  editor.only();
  expect(editor.selected).toEqual([back]);
  editor.next();
  editor.toggle();
  expect(editor.selected).toEqual([back, top]);
  editor.dispose();
});

it('shows hidden saved corners with a nearby interior handle and keeps their true material UV', () => {
  const { editor } = ribbon(4);
  const ray = (p: Vector3) => new Ray(new Vector3(p.x, p.y, 1), new Vector3(0, 0, -1));
  expect(editor.restoreSeeds([[0, 0]], ray, (p) => 0.0003 - p.y)).toBe(true);
  expect(editor.selection).toEqual({ index: 3, count: 4 });
  expect(editor.active?.[0]).toBeGreaterThan(0);
  expect(editor.active?.[1]).toBeGreaterThan(0);
  expect(editor.active?.[1]).toBeLessThan(0.0003);
  expect(editor.turnSeeds).toEqual([[0, 0]]);
  editor.next();
  expect(editor.turnSeeds).toEqual([[0, 0]]);
  editor.only();
  expect(editor.turnSeeds).toEqual([editor.active]);
  editor.dispose();
});

it('shades both faces at a shared seed without duplicating the recorded point', () => {
  const { editor, width, world } = ribbon(3);
  const ray = (p: Vector3) => new Ray(new Vector3(p.x, p.y, 1), new Vector3(0, 0, -1));
  const at: UV = [width, 0.08];
  expect(editor.restoreSeeds([at], ray, () => 1)).toBe(true);
  expect(editor.turnSeeds).toEqual([at]);
  expect(editor.active).not.toEqual(at);
  editor.render(1500, 0.004);
  expect(
    world.children.filter(
      (o) => o instanceof Surface && o.visible && o.material.depthFunc === EqualDepth,
    ),
  ).toHaveLength(2);
  expect(editor.restoreSeeds([at, [1, 0.05]], ray, () => 1)).toBe(false);
  expect(editor.selected).toEqual([]);
  editor.dispose();
});

it('filters a nearby existing grip against the locked material face', () => {
  const { editor } = ribbon(4);
  const first = editor.active;
  editor.next();
  const second = editor.active;
  if (!first || !second) throw Error('Missing ribbon depth');
  expect(editor.acceptsGrip(first)).toBe(false);
  expect(editor.acceptsGrip(second)).toBe(true);
  editor.clear();
  expect(editor.acceptsGrip(first)).toBe(true);
  editor.dispose();
});

it('distinguishes two hands even on the same unscored material panel', () => {
  const { editor, ray } = fold(0.2, 0.2);
  editor.configure('pick', false);
  editor.down(ray(0.125, 0.2), 0.005);
  editor.next();
  expect(editor.acceptsGrip([0.175, 0.04])).toBe(false);
  expect(editor.acceptsGrip([0.025, 0.04])).toBe(true);
  editor.dispose();
});

it('reaches a different depth of one unscored panel without selecting or releasing the front', () => {
  const { editor, world, ray, commit, selected, mesh } = fold(0.2, 0.2);
  const cursor = { clientX: 50, clientY: 40 };
  const look = () => editor.depth.scroll(ray(0.125, 0.2), cursor, 100, 0);
  look();
  expect(editor.depth.at(cursor)?.[0]).toBeCloseTo(0.025, 7);
  expect(editor.acceptsGrip([0.175, 0.04])).toBe(false);
  expect(editor.acceptsGrip([0.025, 0.04])).toBe(true);
  editor.render(1500, 0.005);
  expect(
    world.children.some(
      (o) => o instanceof Surface && o.visible && o.material.depthFunc === GreaterDepth,
    ),
  ).toBe(true);
  expect(editor.locked).toBeUndefined();
  expect(editor.selected).toEqual([]);
  expect(editor.points()).toEqual([]);
  expect(editor.reset()).toBe(true);
  expect(editor.reset()).toBe(false);
  expect(editor.acceptsGrip([0.175, 0.04])).toBe(true);
  look();
  editor.update(mesh);
  expect(editor.depth.active).toBeUndefined();
  look();
  editor.configure(null, false);
  expect(editor.depth.active).toBeUndefined();
  expect(commit).not.toHaveBeenCalled();
  expect(selected).not.toHaveBeenCalled();
  editor.dispose();
});

it('never overrides a layer lock with a one-shot Hold pick', () => {
  const { editor, ray } = ribbon(4);
  editor.next();
  const locked = editor.active;
  const before = editor.selected;
  editor.depth.scroll(ray, { clientX: 6, clientY: 12 }, -100, 0);
  expect(editor.active).toEqual(locked);
  expect(editor.depth.active).toBeUndefined();
  expect(editor.selected).toEqual(before);
  editor.clear();
  editor.depth.scroll(ray, { clientX: 6, clientY: 12 }, -100, 100);
  expect(editor.depth.active?.panel).toBe(0);
  expect(editor.selected).toEqual([]);
  editor.dispose();
});
