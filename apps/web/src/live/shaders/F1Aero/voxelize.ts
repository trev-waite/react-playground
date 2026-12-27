import type { Batch } from "./batch";

// Every cell a panel touches, as ones. Conservative, so sub-cell wing and
// suspension skins stay sealed.
export function* voxelize(parts: Batch[], ride: number, dims: number[], spacing: number[], start: number[]) {
  const [nx, ny, nz] = dims as [number, number, number];
  const [sx, sy, sz] = spacing as [number, number, number];
  const [ox, oy, oz] = start as [number, number, number];
  const xy = nx * ny,
    lift = ride * 0.001;
  const solid = new Uint8Array(xy * nz);
  // The directions that can part a triangle from a cell, and the span of cell
  // centres along each that touch it.
  const x = new Float64Array(10),
    y = new Float64Array(10),
    z = new Float64Array(10),
    least = new Float64Array(10),
    most = new Float64Array(10);
  // Apart from the generator, whose own loops engines run slowly.
  function seal({ vertices, indices }: Batch, start: number, end: number) {
    for (let i = start; i < end; i += 3) {
      const p = indices[i]! * 10,
        q = indices[i + 1]! * 10,
        r = indices[i + 2]! * 10;
      const az = (vertices[p + 2]! - oz) / sz - 0.5,
        bz = (vertices[q + 2]! - oz) / sz - 0.5,
        cz = (vertices[r + 2]! - oz) / sz - 0.5;
      const back = Math.ceil(Math.min(az, bz, cz) - 0.5),
        front = Math.floor(Math.max(az, bz, cz) + 0.5);
      const k0 = Math.max(0, back),
        k1 = Math.min(nz - 1, front);
      if (k0 > k1 || (vertices[p + 6]! | 0) % 20 === 11) continue;
      const ax = (vertices[p]! - ox) / sx - 0.5,
        bx = (vertices[q]! - ox) / sx - 0.5,
        cx = (vertices[r]! - ox) / sx - 0.5;
      const left = Math.ceil(Math.min(ax, bx, cx) - 0.5),
        right = Math.floor(Math.max(ax, bx, cx) + 0.5);
      const i0 = Math.max(0, left),
        i1 = Math.min(nx - 1, right);
      const ay = (vertices[p + 1]! + lift * vertices[p + 9]! - oy) / sy - 0.5,
        by = (vertices[q + 1]! + lift * vertices[q + 9]! - oy) / sy - 0.5,
        cy = (vertices[r + 1]! + lift * vertices[r + 9]! - oy) / sy - 0.5;
      const low = Math.ceil(Math.min(ay, by, cy) - 0.5),
        high = Math.floor(Math.max(ay, by, cy) + 0.5);
      const j0 = Math.max(0, low),
        j1 = Math.min(ny - 1, high);
      if (i0 > i1 || j0 > j1) continue;
      // A triangle inside one row of cells touches each it spans. One that only the grid's edge cuts down to a row may not.
      const thinX = left === right,
        thinY = low === high,
        thinZ = back === front;
      if (Number(thinX) + Number(thinY) + Number(thinZ) > 1) {
        for (let k = k0; k <= k1; k++)
          for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) solid[i + j * nx + k * xy] = 1;
        continue;
      }
      // One layer thick, it is a flat problem: only the directions across the
      // edges within that layer can part them.
      const first = thinX ? 0 : thinY ? 3 : thinZ ? 6 : 0,
        last = thinX || thinY || thinZ ? first + 3 : 10;
      for (let edge = 0; edge < 3; edge++) {
        const ex = edge === 0 ? bx - ax : edge === 1 ? cx - ax : cx - bx,
          ey = edge === 0 ? by - ay : edge === 1 ? cy - ay : cy - by,
          ez = edge === 0 ? bz - az : edge === 1 ? cz - az : cz - bz;
        x[edge] = 0;
        y[edge] = ez;
        z[edge] = -ey;
        x[3 + edge] = -ez;
        y[3 + edge] = 0;
        z[3 + edge] = ex;
        x[6 + edge] = ey;
        y[6 + edge] = -ex;
        z[6 + edge] = 0;
      }
      x[9] = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      y[9] = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      z[9] = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      for (let m = first; m < last; m++) {
        const u = x[m]!,
          v = y[m]!,
          w = z[m]!;
        const reach = 0.5 * (Math.abs(u) + Math.abs(v) + Math.abs(w));
        const a = ax * u + ay * v + az * w,
          b = bx * u + by * v + bz * w,
          c = cx * u + cy * v + cz * w;
        least[m] = Math.min(a, b, c) - reach;
        most[m] = Math.max(a, b, c) + reach;
      }
      for (let k = k0; k <= k1; k++)
        for (let j = j0; j <= j1; j++) {
          let from = i0,
            to = i1;
          for (let m = first; m < last && from <= to; m++) {
            const u = x[m]!,
              along = y[m]! * j + z[m]! * k;
            const nearest = least[m]! - along,
              farthest = most[m]! - along;
            if (u > 0) {
              from = Math.max(from, Math.ceil(nearest / u));
              to = Math.min(to, Math.floor(farthest / u));
            } else if (u < 0) {
              from = Math.max(from, Math.ceil(farthest / u));
              to = Math.min(to, Math.floor(nearest / u));
            } else if (nearest > 0 || farthest < 0) to = -1;
          }
          for (let i = from; i <= to; i++) solid[i + j * nx + k * xy] = 1;
        }
    }
  }
  const batch = 98304;
  for (const part of parts)
    for (let i = 0; i < part.indices.length; i += batch) {
      yield;
      seal(part, i, Math.min(part.indices.length, i + batch));
    }
  return solid;
}
