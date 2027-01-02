import type { Mesh, XYZ } from "./mesh";

/** The distance to a surface: below zero inside it. */
export type Field = (x: number, y: number, z: number) => number;

/** The nearer of two distances, run together over `k` where they are alike, as cloth runs from a sleeve into a shoulder. */
export function meld(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** A rod that tapers from one radius to another. */
export function limb([ax, ay, az]: XYZ, [bx, by, bz]: XYZ, from: number, to: number) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, size = dx * dx + dy * dy + dz * dz;
  return (x: number, y: number, z: number): readonly [distance: number, along: number] => {
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / size));
    return [Math.hypot(x - ax - dx * k, y - ay - dy * k, z - az - dz * k) - from - (to - from) * k, k];
  };
}

/** The point where a surface is crossed on the way in from `from` to `to`. */
export function touch(field: Field, from: XYZ, to: XYZ): XYZ {
  const at = (k: number): XYZ => [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k];
  let near = 0, far = 1;
  for (let i = 1; i <= 24; i++) {
    if (field(...at(i / 24)) > 0) near = i / 24;
    else {
      far = i / 24;
      break;
    }
  }
  for (let i = 0; i < 12; i++) {
    const mid = (near + far) / 2;
    if (field(...at(mid)) > 0) near = mid;
    else far = mid;
  }
  return at(far);
}

/** Skins a field in quads about `cell` wide: one corner in each cell the surface passes through, each with the field's own slope for its normal. */
export function drape(m: Mesh, color: number, field: Field, low: XYZ, high: XYZ, cell: number) {
  const [nx, ny, nz] = low.map((v, i) => Math.ceil((high[i]! - v) / cell) + 1) as [number, number, number];
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0, at = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) values[at++] = field(low[0] + i * cell, low[1] + j * cell, low[2] + k * cell);
  const steps = [1, nx, nx * ny] as const;
  const corners = new Map<number, readonly [at: XYZ, normal: XYZ]>();
  const corner = (cellAt: number) => {
    const known = corners.get(cellAt);
    if (known) return known;
    const i = cellAt % nx, j = Math.floor(cellAt / nx) % ny, k = Math.floor(cellAt / steps[2]);
    let x = 0, y = 0, z = 0, crossings = 0;
    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      for (let c = 0; c < 4; c++) {
        const off = [0, 0, 0];
        off[u] = c & 1;
        off[v] = c >> 1;
        const from = cellAt + off[0]! + off[1]! * nx + off[2]! * steps[2], a = values[from]!, b = values[from + steps[axis]!]!;
        if (a < 0 === b < 0) continue;
        off[axis] = a / (a - b);
        x += off[0]!;
        y += off[1]!;
        z += off[2]!;
        crossings++;
      }
    }
    const p: XYZ = [low[0] + (i + x / crossings) * cell, low[1] + (j + y / crossings) * cell, low[2] + (k + z / crossings) * cell], e = cell * 0.35;
    const normal: XYZ = [field(p[0] + e, p[1], p[2]) - field(p[0] - e, p[1], p[2]), field(p[0], p[1] + e, p[2]) - field(p[0], p[1] - e, p[2]), field(p[0], p[1], p[2] + e) - field(p[0], p[1], p[2] - e)];
    const made = [p, normal] as const;
    corners.set(cellAt, made);
    return made;
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const at = i + j * nx + k * steps[2], inside = values[at]! < 0;
        for (let axis = 0; axis < 3; axis++) {
          if (inside === values[at + steps[axis]!]! < 0) continue;
          const u = steps[(axis + 1) % 3]!, v = steps[(axis + 2) % 3]!, ring = [corner(at - u - v), corner(at - v), corner(at), corner(at - u)];
          if (!inside) ring.reverse();
          const [a, b, c, d] = ring as [readonly [XYZ, XYZ], readonly [XYZ, XYZ], readonly [XYZ, XYZ], readonly [XYZ, XYZ]];
          m.face(color, a[0], b[0], c[0], d[0], [a[1], b[1], c[1], d[1]]);
        }
      }
}
