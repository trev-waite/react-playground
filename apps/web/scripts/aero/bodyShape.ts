import { chassis } from "../../src/live/shaders/F1Aero/bodyMesh";
import { bulkheads } from "../../src/live/shaders/F1Aero/bulkheads";
import { carBox, fieldRide, isAir, sampleCarField, solveCarField, velocityRange } from "../../src/live/shaders/F1Aero/carField";
import { fixedFrontPlanes } from "../../src/live/shaders/F1Aero/flapMesh";
import { floorHalf, floorPlan, floorTop } from "../../src/live/shaders/F1Aero/floor";
import { mesher, stride } from "../../src/live/shaders/F1Aero/mesher";
import { slices } from "../../src/live/shaders/F1Aero/slices";
import { frontPoint, frontSections, rearPoint, sections, span } from "../../src/live/shaders/F1Aero/wings";

type V = [number, number, number];
/** How far off a face the outside air must start. Closer than this, two panels count as touching. */
const reach = 0.03;
/** Faces tilted further back than this shed their air. */
const steep = 0.6;
const cell = 0.02;

/**
 * The outside of the drawn car, in square metres and the height of its centre: skin the air rubs along, skin facing
 * backwards into separated air, and the frontal area of the suspension. The wings, tyres and underfloor have their own drag models.
 * Also the upward speed of the air it sends at each wing, over its own speed.
 */
export function bodyShape() {
  const car = mesher();
  chassis(car);
  const sealed = slices(bulkheads());
  sealed.run();
  const wings = mesher();
  for (const s of [-1, 1]) fixedFrontPlanes(wings, s);
  const key = (vertices: number[], at: number) => vertices.slice(at, at + 3).join();
  const wing = new Set<string>();
  for (let at = 0; at < wings.vertices.length; at += stride) wing.add(key(wings.vertices, at));

  const { vertices, indices, axleParts } = car;
  const onWing = (i: number) => [0, 1, 2].every(k => wing.has(key(vertices, indices[i + k]! * stride)));
  // The wings' own air is theirs to work out, so the body is solved without them.
  const bare: number[] = [];
  for (let i = 0; i < indices.length; i += 3) if (!onWing(i)) bare.push(indices[i]!, indices[i + 1]!, indices[i + 2]!);
  const solve = slices(solveCarField([{ vertices, indices: bare }, sealed.result!], fieldRide, carBox, velocityRange));
  solve.run();
  const air = solve.result!.texels;
  /** Mean upward speed over a wing's plan, leaving out what lies inside the nose. */
  function upwash(profiles: { c: number }[], at: (i: number, t: number, v: number) => V) {
    const flow: V = [0, 0, 0];
    let sum = 0, weight = 0;
    for (const [i, { c }] of profiles.entries())
      for (let t = 0.125; t < 1; t += 0.25)
        for (let v = 1 / 48; v < 1; v += 1 / 24) {
          const [x, y, z] = at(i, t, v);
          if (!isAir(air, x, y + fieldRide / 1000, z)) continue;
          sum += c * sampleCarField(air, x, y + fieldRide / 1000, z, flow)[1];
          weight += c;
        }
    return +(sum / weight).toFixed(3);
  }

  const corner = (i: number): V => {
    const at = indices[i]! * stride;
    return [vertices[at]!, vertices[at + 1]! + (fieldRide / 1000) * vertices[at + 9]!, vertices[at + 2]!];
  };
  // Every triangle of the left half, by the grid cells it spans.
  const origin = [-4.8, -0.1, -0.1],
    dims = [330, 70, 65] as const;
  const at = (p: number, axis: number) => Math.max(0, Math.min(dims[axis]! - 1, Math.floor((p - origin[axis]!) / cell)));
  const cells: number[][] = Array.from({ length: dims[0] * dims[1] * dims[2] }, () => []);
  function* spanned(points: V[]) {
    const [x0, y0, z0] = [0, 1, 2].map(k => at(Math.min(...points.map(p => p[k]!)), k)) as V;
    const [x1, y1, z1] = [0, 1, 2].map(k => at(Math.max(...points.map(p => p[k]!)), k)) as V;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) yield cells[(x * dims[1] + y) * dims[2] + z]!;
  }
  const faces: { points: V[]; strut: boolean; other: boolean }[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    if (vertices[indices[i]! * stride + 6]! % 20 === 11) continue;
    const points = [corner(i), corner(i + 1), corner(i + 2)];
    if (points.every(p => p[2] < 0)) continue;
    const kind = axleParts.find(part => i >= part.start && i < part.end)?.kind;
    const strut = kind === "arms" || kind === "pushrod" || kind === "halfshaft";
    const other = (!!kind && !strut) || onWing(i);
    for (const list of spanned(points)) list.push(faces.length);
    faces.push({ points, strut, other });
  }
  /** Whether the line from a face runs `reach` along `n` without meeting another. */
  function clear(from: V, n: V, self: number) {
    const end = from.map((p, k) => p + reach * n[k]!) as V;
    for (const list of spanned([from, end]))
      for (const id of list) {
        if (id === self) continue;
        const [a, b, c] = faces[id]!.points as [V, V, V];
        const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
        const fx = c[0] - a[0], fy = c[1] - a[1], fz = c[2] - a[2];
        const hx = n[1] * fz - n[2] * fy, hy = n[2] * fx - n[0] * fz, hz = n[0] * fy - n[1] * fx;
        const det = ex * hx + ey * hy + ez * hz;
        if (Math.abs(det) < 1e-14) continue;
        const sx = from[0] - a[0], sy = from[1] - a[1], sz = from[2] - a[2];
        const u = (sx * hx + sy * hy + sz * hz) / det;
        if (u < 0 || u > 1) continue;
        const gx = sy * ez - sz * ey, gy = sz * ex - sx * ez, gz = sx * ey - sy * ex;
        const v = (n[0] * gx + n[1] * gy + n[2] * gz) / det;
        if (v < 0 || u + v > 1) continue;
        const t = (fx * gx + fy * gy + fz * gz) / det;
        // A millimetre keeps a face from hiding behind its own neighbours.
        if (t > 0.001 && t < reach) return false;
      }
    return true;
  }
  const sums = { skin: [0, 0], base: [0, 0], struts: [0, 0] };
  const add = (sum: number[], area: number, height: number) => {
    sum[0]! += 2 * area;
    sum[1]! += 2 * area * height;
  };
  for (const [id, { points, strut, other }] of faces.entries()) {
    if (other) continue;
    const [a, b, c] = points as [V, V, V];
    const [x, y, z] = [0, 1, 2].map(k => (a[k]! + b[k]! + c[k]!) / 3) as V;
    const height = y - fieldRide / 1000;
    if (z < 0) continue;
    if (x > floorPlan.lead && x < floorPlan.exit && z < floorHalf(x) && height < floorTop(x, z) - 0.004) continue;
    const u = b.map((p, k) => p - a[k]!) as V,
      v = c.map((p, k) => p - a[k]!) as V;
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as V;
    const size = Math.hypot(...normal);
    if (size < 2e-9) continue;
    for (const side of [size, -size]) {
      const n = normal.map(p => p / side) as V;
      if (![1, 1.5].some(far => isAir(air, x + far * reach * n[0], Math.max(0, y + far * reach * n[1]), z + far * reach * n[2]))) continue;
      if (!clear([x, y, z], n, id)) continue;
      const area = size / 2;
      if (strut) add(sums.struts, area * Math.max(0, -n[0]), height);
      else {
        add(sums.skin, area, height);
        if (n[0] > steep) add(sums.base, area * n[0], height);
      }
    }
  }
  const settle = ([area, moment]: number[]) => ({ area: +area!.toFixed(3), height: +(moment! / area!).toFixed(3) });
  return {
    parts: { skin: settle(sums.skin), base: settle(sums.base), struts: settle(sums.struts) },
    upwash: {
      front: upwash(frontSections, (i, t, v) => frontPoint(i, t, v, 0, 1)),
      rear: upwash(sections, (i, t, v) => rearPoint(i, t, (span / 2) * v, 0, 0)),
    },
  };
}
