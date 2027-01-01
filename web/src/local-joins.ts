import type { Bench, UV } from './protocol';

const matches = (a: UV, b: UV) => a[0] === b[0] && a[1] === b[1];

/** Rebuild the surviving directed paths of each pick from exact UV endpoints.
 * A face split can leave multiple independent runs carrying the same site. */
export function localJoins(bonds: NonNullable<Bench['bonds']>) {
  const runs = new Map<UV, UV[]>();
  const pending = bonds.filter((link) => link.spot && link.site !== undefined);
  while (pending.length) {
    const first = pending.shift();
    if (!first) break;
    let start = first.a,
      end = first.b;
    const points = [start, end];
    for (;;) {
      const i = pending.findIndex(
        (t) => t.site === first.site && (matches(t.a, end) || matches(t.b, start)),
      );
      const link = pending[i];
      if (!link) break;
      pending.splice(i, 1);
      if (matches(link.a, end)) {
        end = link.b;
        points.push(end);
      } else {
        start = link.a;
        points.unshift(start);
      }
    }
    runs.set(start, points);
  }
  return runs;
}
