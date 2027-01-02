/** A bounding volume hierarchy over a triangle soup, for casting rays at build time. */
type Hit = { distance: number; triangle: number };

const LEAF = 4;

export function tracer(points: Float32Array) {
  const count = points.length / 9;
  const order = Uint32Array.from({ length: count }, (_, i) => i);
  const centers = new Float32Array(count * 3);
  for (let t = 0; t < count; t++)
    for (let k = 0; k < 3; k++) centers[t * 3 + k] = (points[t * 9 + k]! + points[t * 9 + 3 + k]! + points[t * 9 + 6 + k]!) / 3;

  // Each node keeps its bounds, then either its two children or a run of `order`.
  const bounds: number[] = [];
  const links: number[] = [];
  function node(first: number, end: number): number {
    const index = links.length / 3;
    links.push(0, 0, 0);
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    const clo = [Infinity, Infinity, Infinity],
      chi = [-Infinity, -Infinity, -Infinity];
    for (let i = first; i < end; i++) {
      const t = order[i]!;
      for (let k = 0; k < 3; k++) {
        for (let v = 0; v < 3; v++) {
          const x = points[t * 9 + v * 3 + k]!;
          if (x < lo[k]!) lo[k] = x;
          if (x > hi[k]!) hi[k] = x;
        }
        const c = centers[t * 3 + k]!;
        if (c < clo[k]!) clo[k] = c;
        if (c > chi[k]!) chi[k] = c;
      }
    }
    bounds.push(...lo, ...hi);
    if (end - first <= LEAF) {
      links.splice(index * 3, 3, -1, first, end - first);
      return index;
    }
    const axis = [0, 1, 2].reduce((a, b) => (chi[b]! - clo[b]! > chi[a]! - clo[a]! ? b : a));
    const middle = (first + end) >> 1;
    const part = order.subarray(first, end);
    part.sort((a, b) => centers[a * 3 + axis]! - centers[b * 3 + axis]!);
    const left = node(first, middle);
    const right = node(middle, end);
    links.splice(index * 3, 3, left, right, 0);
    return index;
  }
  node(0, count);
  const box = Float32Array.from(bounds);
  const link = Int32Array.from(links);
  const stack = new Int32Array(64);

  function slab(n: number, ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, far: number) {
    const b = n * 6;
    let t0 = (box[b]! - ox) * ix,
      t1 = (box[b + 3]! - ox) * ix;
    let near = Math.min(t0, t1),
      out = Math.max(t0, t1);
    t0 = (box[b + 1]! - oy) * iy;
    t1 = (box[b + 4]! - oy) * iy;
    near = Math.max(near, Math.min(t0, t1));
    out = Math.min(out, Math.max(t0, t1));
    t0 = (box[b + 2]! - oz) * iz;
    t1 = (box[b + 5]! - oz) * iz;
    near = Math.max(near, Math.min(t0, t1));
    out = Math.min(out, Math.max(t0, t1), far);
    return near <= out && out >= 0;
  }

  /** The nearest triangle along the ray within `far`, or undefined. The first one met will do when `any` is all that is asked. */
  function cast(o: readonly number[], d: readonly number[], far: number, any = false): Hit | undefined {
    const [ox, oy, oz] = o as [number, number, number];
    const [dx, dy, dz] = d as [number, number, number];
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz;
    let best = far,
      triangle = -1;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const n = stack[--top]!;
      if (!slab(n, ox, oy, oz, ix, iy, iz, best)) continue;
      const left = link[n * 3]!;
      if (left >= 0) {
        stack[top++] = left;
        stack[top++] = link[n * 3 + 1]!;
        continue;
      }
      const first = link[n * 3 + 1]!,
        size = link[n * 3 + 2]!;
      for (let i = first; i < first + size; i++) {
        const t = order[i]! * 9;
        const ax = points[t]!,
          ay = points[t + 1]!,
          az = points[t + 2]!;
        const e1x = points[t + 3]! - ax,
          e1y = points[t + 4]! - ay,
          e1z = points[t + 5]! - az;
        const e2x = points[t + 6]! - ax,
          e2y = points[t + 7]! - ay,
          e2z = points[t + 8]! - az;
        const px = dy * e2z - dz * e2y,
          py = dz * e2x - dx * e2z,
          pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const sx = ox - ax,
          sy = oy - ay,
          sz = oz - az;
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y,
          qy = sz * e1x - sx * e1z,
          qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (distance <= 1e-4 || distance >= best) continue;
        best = distance;
        triangle = order[i]!;
        if (any) return { distance: best, triangle };
      }
    }
    return triangle < 0 ? undefined : { distance: best, triangle };
  }

  return { cast };
}
