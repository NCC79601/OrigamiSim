import { BufferAttribute, type BufferGeometry, DynamicDrawUsage, Vector3 } from 'three';

/** Compute corner-angle weighted shading normals on the indexed render mesh.
 * Each side of a crease already has its own vertex fan. Within a fan the
 * weights of coplanar triangles add up to their sector angle, regardless
 * of grid diagonals or local refinement. Positions and depths stay exact.
 */
export class PaperNormals {
  private readonly origin = new Vector3();
  private readonly u = new Vector3();
  private readonly v = new Vector3();
  private readonly face = new Vector3();

  /** Reuse the normal buffer and scratch vectors across changing poses. */
  update(geometry: BufferGeometry) {
    const index = geometry.getIndex();
    if (!index) throw new Error('Expected indexed paper geometry');
    const position = geometry.getAttribute('position');
    let normals = geometry.getAttribute('normal');
    if (!normals) {
      normals = new BufferAttribute(new Float32Array(3 * position.count), 3).setUsage(
        DynamicDrawUsage,
      );
      geometry.setAttribute('normal', normals);
    } else normals.array.fill(0);

    const { origin, u, v, face } = this;
    const add = (i: number, angle: number) => {
      normals.setXYZ(
        i,
        normals.getX(i) + angle * face.x,
        normals.getY(i) + angle * face.y,
        normals.getZ(i) + angle * face.z,
      );
    };
    for (let k = 0; k < index.count; k += 3) {
      const a = index.getX(k),
        b = index.getX(k + 1),
        c = index.getX(k + 2);
      origin.fromBufferAttribute(position, a);
      u.fromBufferAttribute(position, b).sub(origin);
      v.fromBufferAttribute(position, c).sub(origin);
      const area = face.crossVectors(u, v).length();
      if (!area) continue;
      face.multiplyScalar(1 / area);
      // The same cross product gives the sine numerator at all corners.
      // atan2 also resolves the obtuse angle of a thin triangle.
      const dot = u.dot(v);
      add(a, Math.atan2(area, dot));
      add(b, Math.atan2(area, u.lengthSq() - dot));
      add(c, Math.atan2(area, v.lengthSq() - dot));
    }
    geometry.normalizeNormals();
    normals.needsUpdate = true;
  }
}
