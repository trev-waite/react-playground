import type { Batch } from "./batch";

export function* voxelize(parts: Batch[], ride: number, dims: number[], spacing: number[], start: number[]) {
  const nx = dims[0]!,
    ny = dims[1]!,
    nz = dims[2]!,
    xy = nx * ny;
  const a = [0, 0, 0],
    b = [0, 0, 0],
    c = [0, 0, 0];
  // Triangle-box separating axes in grid space. Conservatively seal every
  // cell touched by a panel, including sub-cell wing and suspension skins.
  const solid = new Uint8Array(nx * ny * nz);
  const lo = [0, 0, 0],
    hi = [0, 0, 0];
  function mark() {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.max(0, Math.ceil(Math.min(a[k]!, b[k]!, c[k]!) - 0.5));
      hi[k] = Math.min(dims[k]! - 1, Math.floor(Math.max(a[k]!, b[k]!, c[k]!) + 0.5));
      if (lo[k]! > hi[k]!) return;
    }
    const ux = b[0]! - a[0]!,
      uy = b[1]! - a[1]!,
      uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!,
      vy = c[1]! - a[1]!,
      vz = c[2]! - a[2]!;
    function outside(x: number, y: number, z: number, i: number, j: number, k: number) {
      const r = 0.5 * (Math.abs(x) + Math.abs(y) + Math.abs(z));
      const p = (a[0]! - i) * x + (a[1]! - j) * y + (a[2]! - k) * z;
      const q = p + ux * x + uy * y + uz * z,
        t = p + vx * x + vy * y + vz * z;
      return Math.min(p, q, t) > r || Math.max(p, q, t) < -r;
    }
    function misses(x: number, y: number, z: number, i: number, j: number, k: number) {
      return outside(0, z, -y, i, j, k) || outside(-z, 0, x, i, j, k) || outside(y, -x, 0, i, j, k);
    }
    for (let k = lo[2]!; k <= hi[2]!; k++)
      for (let j = lo[1]!; j <= hi[1]!; j++)
        for (let i = lo[0]!; i <= hi[0]!; i++) {
          const index = i + j * nx + k * xy;
          if (solid[index] || outside(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx, i, j, k)) continue;
          if (
            !misses(ux, uy, uz, i, j, k) &&
            !misses(vx, vy, vz, i, j, k) &&
            !misses(vx - ux, vy - uy, vz - uz, i, j, k)
          )
            solid[index] = 1;
        }
  }
  for (const { vertices, indices } of parts) {
    const read = (out: number[], i: number) => {
      const p = indices[i]! * 10;
      out[0] = (vertices[p]! - start[0]!) / spacing[0]! - 0.5;
      out[1] = (vertices[p + 1]! + ride * 0.001 * vertices[p + 9]!) / spacing[1]! - 0.5;
      out[2] = vertices[p + 2]! / spacing[2]! - 0.5;
    };
    for (let i = 0; i < indices.length; i += 3) {
      if (i % 12288 === 0) yield;
      if (vertices[10 * indices[i]! + 6]! % 20 === 11) continue;
      read(a, i);
      read(b, i + 1);
      read(c, i + 2);
      if (Math.max(a[2]!, b[2]!, c[2]!) < -0.5) continue;
      mark();
    }
  }
  return solid;
}
