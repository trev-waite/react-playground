import { cross, dot, norm, sub, type V3 } from "./vectors";

/** Triangle soup in metres: x downstream, y up from the road, z lateral. */
export type Mesh = {
  xyz: Float32Array;
  part: Uint8Array;
  names: string[];
  // Only z >= 0 is modelled; the solver mirrors across z = 0.
  half: boolean;
  rotors: Rotor[];
  // Axle stations along x, for the aerodynamic balance.
  axles?: { front: number; rear: number };
};
export type Rotor = { part: number; center: V3; radius: number };

export class Builder {
  xyz: number[] = [];
  part: number[] = [];
  tri(a: V3, b: V3, c: V3, part: number) {
    this.xyz.push(...a, ...b, ...c);
    this.part.push(part);
  }
  quad(a: V3, b: V3, c: V3, d: V3, part: number) {
    this.tri(a, b, c, part);
    this.tri(a, c, d, part);
  }
  // Rings of equal length joined in order; closed rings wrap, open rings leave their seam.
  loft(rings: V3[][], part: number, closed = true) {
    const n = rings[0]!.length;
    for (let i = 0; i + 1 < rings.length; i++)
      for (let k = 0; k < (closed ? n : n - 1); k++) {
        const a = rings[i]!,
          b = rings[i + 1]!;
        this.quad(a[k]!, a[(k + 1) % n]!, b[(k + 1) % n]!, b[k]!, part);
      }
  }
  // Fan a planar ring around its centroid.
  cap(ring: V3[], part: number, flip: boolean) {
    const c = [0, 1, 2].map(a => ring.reduce((s, p) => s + p[a]!, 0) / ring.length) as V3;
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k]!,
        b = ring[(k + 1) % ring.length]!;
      if (flip) this.tri(c, b, a, part);
      else this.tri(c, a, b, part);
    }
  }
  mesh(names: string[], half: boolean, rotors: Rotor[] = [], axles?: Mesh["axles"]): Mesh {
    return { xyz: new Float32Array(this.xyz), part: new Uint8Array(this.part), names, half, rotors, axles };
  }
}

/** Extent of a mesh along each of its axes, in its own units. */
export function extents(mesh: Mesh): V3 {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.xyz.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3]!, mesh.xyz[i]!);
    hi[i % 3] = Math.max(hi[i % 3]!, mesh.xyz[i]!);
  }
  return [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
}

/** Area seen from upstream, by rasterising the triangles onto a y-z grid. Doubles a half model. */
export function frontalArea(mesh: Mesh, n = 384) {
  let y0 = Infinity,
    y1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (let i = 0; i < mesh.xyz.length; i += 3) {
    y0 = Math.min(y0, mesh.xyz[i + 1]!);
    y1 = Math.max(y1, mesh.xyz[i + 1]!);
    z0 = Math.min(z0, mesh.xyz[i + 2]!);
    z1 = Math.max(z1, mesh.xyz[i + 2]!);
  }
  // Cells as wide and tall as the model needs, so a thin plate still covers some.
  const dy = (y1 - y0) / n,
    dz = (z1 - z0) / n;
  const W = n + 1,
    Hn = n + 1;
  const hit = new Uint8Array(W * Hn);
  const t = mesh.xyz;
  for (let i = 0; i < t.length; i += 9) {
    const ay = (t[i + 1]! - y0) / dy, az = (t[i + 2]! - z0) / dz;
    const by = (t[i + 4]! - y0) / dy, bz = (t[i + 5]! - z0) / dz;
    const cy = (t[i + 7]! - y0) / dy, cz = (t[i + 8]! - z0) / dz;
    const det = (bz - az) * (cy - ay) - (cz - az) * (by - ay);
    if (Math.abs(det) < 1e-12) continue;
    for (let y = Math.floor(Math.min(ay, by, cy)); y <= Math.ceil(Math.max(ay, by, cy)); y++)
      for (let z = Math.floor(Math.min(az, bz, cz)); z <= Math.ceil(Math.max(az, bz, cz)); z++) {
        const pz = z + 0.5, py = y + 0.5;
        const u = ((pz - az) * (cy - ay) - (cz - az) * (py - ay)) / det;
        const v = ((bz - az) * (py - ay) - (pz - az) * (by - ay)) / det;
        const inside = !mesh.half || z0 + pz * dz >= 0;
        if (inside && u >= 0 && v >= 0 && u + v <= 1 && y >= 0 && y < Hn && z >= 0 && z < W) hit[z + W * y] = 1;
      }
  }
  let count = 0;
  for (const v of hit) count += v;
  return count * dy * dz * (mesh.half ? 2 : 1);
}

/** Normals averaged across edges that bend less than about 40 degrees. */
export function smoothNormals(xyz: Float32Array) {
  const flat = new Float32Array(xyz.length / 3);
  const around = new Map<string, number[]>();
  const key = (i: number) => `${Math.round(xyz[i]! * 1e5)},${Math.round(xyz[i + 1]! * 1e5)},${Math.round(xyz[i + 2]! * 1e5)}`;
  for (let t = 0; t < xyz.length / 9; t++) {
    const at = (k: number): V3 => [xyz[t * 9 + k * 3]!, xyz[t * 9 + k * 3 + 1]!, xyz[t * 9 + k * 3 + 2]!];
    flat.set(cross(sub(at(1), at(0)), sub(at(2), at(0))), t * 3);
    for (let k = 0; k < 3; k++) {
      const id = key(t * 9 + k * 3);
      const list = around.get(id);
      if (list) list.push(t);
      else around.set(id, [t]);
    }
  }
  const out = new Float32Array(xyz.length);
  for (let i = 0; i < xyz.length; i += 3) {
    const o = 3 * Math.floor(i / 9);
    const own = norm([flat[o]!, flat[o + 1]!, flat[o + 2]!]);
    const sum: V3 = [0, 0, 0];
    for (const t of around.get(key(i))!) {
      const n: V3 = [flat[t * 3]!, flat[t * 3 + 1]!, flat[t * 3 + 2]!];
      if (dot(norm(n), own) > 0.77) for (let a = 0; a < 3; a++) sum[a] = sum[a]! + n[a]!;
    }
    out.set(norm(sum), i);
  }
  return out;
}

// Neighbours in a file are neighbours in space, so a box round each run rules most of a model out.
const RUN = 64 * 9;

/** The corners of a box round each run of triangles, for `hit`. */
export function boxRuns(xyz: Float32Array) {
  const runs = new Float32Array(Math.ceil(xyz.length / RUN) * 6);
  for (let r = 0; r < runs.length; r += 6) {
    runs.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], r);
    for (let i = r * (RUN / 6), end = Math.min(xyz.length, i + RUN); i < end; i++) {
      runs[r + (i % 3)] = Math.min(runs[r + (i % 3)]!, xyz[i]!);
      runs[r + 3 + (i % 3)] = Math.max(runs[r + 3 + (i % 3)]!, xyz[i]!);
    }
  }
  return runs;
}

/** Nearest triangle along a ray through the model, mirrored half included. */
export function hit(mesh: Mesh, runs: Float32Array, eye: V3, dir: V3) {
  let best = Infinity,
    tri = -1,
    flip = 1;
  for (const s of mesh.half ? [1, -1] : [1]) {
    const o: V3 = [eye[0], eye[1], eye[2] * s],
      d: V3 = [dir[0], dir[1], dir[2] * s];
    const v = mesh.xyz;
    for (let t = 0; t < v.length; t += 9) {
      if (t % RUN === 0) {
        const r = t / (RUN / 6);
        let near = 0,
          far = best;
        for (let a = 0; a < 3; a++) {
          const one = (runs[r + a]! - o[a]!) / d[a]!,
            two = (runs[r + 3 + a]! - o[a]!) / d[a]!;
          near = Math.max(near, Math.min(one, two));
          far = Math.min(far, Math.max(one, two));
        }
        // A ray lying in a box's own face divides nought by nought, and then the run is searched.
        if (near > far * 1.0001 + 1e-6) {
          t += RUN - 9;
          continue;
        }
      }
      const e1x = v[t + 3]! - v[t]!, e1y = v[t + 4]! - v[t + 1]!, e1z = v[t + 5]! - v[t + 2]!;
      const e2x = v[t + 6]! - v[t]!, e2y = v[t + 7]! - v[t + 1]!, e2z = v[t + 8]! - v[t + 2]!;
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const sx = o[0] - v[t]!, sy = o[1] - v[t + 1]!, sz = o[2] - v[t + 2]!;
      const u = (sx * px + sy * py + sz * pz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const w = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
      if (w < 0 || u + w > 1) continue;
      const k = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (k > 1e-5 && k < best) {
        best = k;
        tri = t;
        flip = s;
      }
    }
  }
  if (tri < 0) return null;
  const v = mesh.xyz;
  const n = norm(cross(sub([v[tri + 3]!, v[tri + 4]!, v[tri + 5]!], [v[tri]!, v[tri + 1]!, v[tri + 2]!]), sub([v[tri + 6]!, v[tri + 7]!, v[tri + 8]!], [v[tri]!, v[tri + 1]!, v[tri + 2]!])));
  n[2] *= flip;
  const facing = dot(n, dir) > 0 ? -1 : 1;
  return {
    t: best,
    at: [eye[0] + best * dir[0], eye[1] + best * dir[1], eye[2] + best * dir[2]] as V3,
    normal: [n[0] * facing, n[1] * facing, n[2] * facing] as V3,
    part: mesh.part[tri / 9]!,
  };
}
