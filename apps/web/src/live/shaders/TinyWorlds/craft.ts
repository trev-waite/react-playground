import type { Mesh, XYZ } from "./mesh";

export const turn = Math.PI * 2;

export function dice(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function strip(m: Mesh, color: number, a: XYZ[], b: XYZ[], closed = true) {
  for (let i = 0; i < a.length - Number(!closed); i++) {
    const j = (i + 1) % a.length;
    m.face(color, a[i]!, a[j]!, b[j]!, b[i]!);
  }
}

export function disc(m: Mesh, color: number, rim: XYZ[], center: XYZ) {
  for (let i = 0; i < rim.length; i++) m.face(color, center, rim[i]!, rim[(i + 1) % rim.length]!);
}

export function ring(x: number, y: number, z: number, rx: number, rz: number, n = 32) {
  return Array.from({ length: n }, (_, i): XYZ => [
    x + rx * Math.sin((turn * i) / n),
    y,
    z + rz * Math.cos((turn * i) / n),
  ]);
}

// Consecutive [height, radius] stations describe the whole section, including the inside lip.
export function turned(
  m: Mesh,
  center: XYZ,
  stations: readonly (readonly [number, number])[],
  color: number,
  sides = 24,
) {
  let prev: XYZ[] = [],
    lower: XYZ[] = [];
  const [x, y, z] = center;
  for (const [i, [v, r]] of stations.entries()) {
    const [v0, r0] = stations[Math.max(0, i - 1)]!;
    const [v1, r1] = stations[Math.min(stations.length - 1, i + 1)]!;
    const rim = ring(x, y + v, z, r, r, sides);
    const normals = rim.map((_, j): XYZ => [
      Math.sin((turn * j) / sides) * (v1 - v0),
      r0 - r1,
      Math.cos((turn * j) / sides) * (v1 - v0),
    ]);
    if (i)
      for (let j = 0; j < sides; j++) {
        const k = (j + 1) % sides;
        m.face(color, prev[j]!, prev[k]!, rim[k]!, rim[j]!, [lower[j]!, lower[k]!, normals[k]!, normals[j]!]);
      }
    lower = normals;
    prev = rim;
  }
}

export function rod(m: Mesh, a: XYZ, b: XYZ, r: number, color: number, end = r, sides = 6) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (!len) return;
  const h = Math.hypot(dx, dz);
  const u = h ? dz / h : 1,
    v = h ? -dx / h : 0;
  const lower: XYZ[] = [],
    upper: XYZ[] = [];
  const normals: XYZ[] = [];
  const slope = (r - end) / (len * len);
  for (let i = 0; i < sides; i++) {
    const s = Math.sin((turn * i) / sides),
      c = Math.cos((turn * i) / sides);
    const x = u * c + (dy * v * s) / len,
      y = (h * s) / len,
      z = v * c - (dy * u * s) / len;
    lower.push([a[0] + r * x, a[1] + r * y, a[2] + r * z]);
    upper.push([b[0] + end * x, b[1] + end * y, b[2] + end * z]);
    if (sides >= 10) normals.push([x + dx * slope, y + dy * slope, z + dz * slope]);
  }
  if (normals.length) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      m.face(color, lower[i]!, lower[j]!, upper[j]!, upper[i]!, [normals[i]!, normals[j]!, normals[j]!, normals[i]!]);
    }
  } else strip(m, color, lower, upper);
  if (sides > 6) {
    disc(m, color, lower.reverse(), a);
    disc(m, color, upper, b);
  }
}

export function stroke(m: Mesh, points: XYZ[], r: number, color: number, sides = 4) {
  for (let i = 1; i < points.length; i++) rod(m, points[i - 1]!, points[i]!, r, color, r, sides);
}

/** Treads run toward negative Z. The leading edge includes the overhang. */
export function stairs(count: number, firstZ: number, base: number, run: number, rise: number, depth: number, thickness: number) {
  const edge = firstZ + depth / 2;
  const bottom = (i: number) => base + i * rise;
  const top = (i: number) => bottom(i) + thickness;
  return {
    count, depth, thickness, bottom, top,
    center: (i: number) => firstZ - i * run,
    floor(z: number) {
      return z > edge ? undefined : top(Math.min(count - 1, Math.floor((edge - z) / run)));
    },
  };
}

/** Return a round pull into the mounting surface at both ends. */
export function pull(m: Mesh, x: number, y: number, z: number, height: number, r: number, color: number) {
  const front = z + 4 * r;
  for (const h of [y, y + height]) {
    rod(m, [x, h, z], [x, h, z + r], r * 2, color, r * 1.65, 8);
    rod(m, [x, h, z + r], [x, h, front], r, color, r, 8);
  }
  rod(m, [x, y - r, front], [x, y + height + r, front], r, color, r, 8);
}

/** Rounded plan with a separate, smaller bevel along the top and bottom. */
export function slab(
  m: Mesh,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r: number,
  color: number,
) {
  const radius = Math.min(r, w * 0.49, d * 0.49),
    bevel = Math.min(radius * 0.65, h * 0.28, 0.11);
  const steps = bevel > 0.031 ? 3 : 2;
  let prev: XYZ[] = [],
    below: XYZ[] = [];
  for (let layer = 0; layer <= 2 * steps + 1; layer++) {
    const top = layer > steps;
    const elevation = ((top ? layer - steps - 1 : layer - steps) * Math.PI) / (2 * steps);
    const c = Math.cos(elevation),
      s = Math.sin(elevation);
    const y0 = y + (top ? h - bevel : bevel) + bevel * s;
    const rim: XYZ[] = [],
      normals: XYZ[] = [];
    for (let j = 0; j < 4; j++)
      for (let i = 0; i <= 3; i++) {
        const a = ((j + i / 3) * Math.PI) / 2;
        const radial = radius - bevel * (1 - c);
        rim.push([
          x + (j < 2 ? 1 : -1) * (w / 2 - radius) + Math.sin(a) * radial,
          y0,
          z + (j === 0 || j === 3 ? 1 : -1) * (d / 2 - radius) + Math.cos(a) * radial,
        ]);
        normals.push([Math.sin(a) * c, s, Math.cos(a) * c]);
      }
    if (!layer) disc(m, color, [...rim].reverse(), [x, y, z]);
    else
      for (let i = 0; i < rim.length; i++) {
        const j = (i + 1) % rim.length;
        m.face(color, prev[i]!, prev[j]!, rim[j]!, rim[i]!, [below[i]!, below[j]!, normals[j]!, normals[i]!]);
      }
    below = normals;
    prev = rim;
  }
  disc(m, color, prev, [x, y + h, z]);
}

/** Joins rings of points into one smooth skin. Each ring closes on itself. */
/** Rings joined smoothly into a tube, or rows into a sheet when they are not `closed`. */
export function skin(m: Mesh, color: number, rings: readonly XYZ[][], closed = true) {
  const n = rings[0]!.length;
  const normals = rings.map((rim, k) => {
    const before = rings[Math.max(0, k - 1)]!, after = rings[Math.min(rings.length - 1, k + 1)]!;
    return rim.map((_, i): XYZ => {
      const a = before[i]!, b = after[i]!, c = rim[closed ? (i + n - 1) % n : Math.max(0, i - 1)]!, d = rim[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2];
      return [vy * uz - vz * uy, vz * ux - vx * uz, vx * uy - vy * ux];
    });
  });
  for (let k = 1; k < rings.length; k++)
    for (let i = 0; i < n - Number(!closed); i++) {
      const j = (i + 1) % n, from = rings[k - 1]!, to = rings[k]!, below = normals[k - 1]!, above = normals[k]!;
      m.face(color, from[i]!, from[j]!, to[j]!, to[i]!, [below[i]!, below[j]!, above[j]!, above[i]!]);
    }
}

export function boulder(
  m: Mesh,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  d: number,
  color: number,
  sides = 9,
) {
  let prev: XYZ[] = [];
  for (const [t, s] of [
    [-0.14, 0.88],
    [0.22, 1],
    [0.82, 0.84],
    [1, 0.55],
  ] as const) {
    const rim = ring(x + t * r * 0.12, y + h * t, z, r * s, d * s, sides);
    rim.forEach((p, i) => {
      const offset = Math.sin(67 * i + 24 * x + z);
      p[0] += r * 0.14 * offset;
      p[2] += d * 0.12 * Math.sin(i * 19.5 + z);
      p[1] += h * (0.07 * offset + 0.08 * Math.cos(i * 2 + t));
    });
    if (prev.length) strip(m, color, prev, rim);
    prev = rim;
  }
  disc(m, color, prev, [x, y + h * 1.05, z]);
}

function unpack(asset: string) {
  const data = new DataView(Uint8Array.from(atob(asset), c => c.charCodeAt(0)).buffer);
  const positions: XYZ[] = [],
    normals: XYZ[] = [],
    indices: number[] = [];
  let offset = 2;
  for (let i = 0; i < data.getUint16(0, true); i++, offset += 9) {
    positions.push([
      data.getInt16(offset, true) / 8192,
      data.getInt16(offset + 2, true) / 8192,
      data.getInt16(offset + 4, true) / 8192,
    ]);
    normals.push([data.getInt8(offset + 6), data.getInt8(offset + 7), data.getInt8(offset + 8)]);
  }
  for (; offset < data.byteLength; offset += 2) indices.push(data.getUint16(offset, true));
  return { positions, normals, indices };
}
const library = new Map<string, ReturnType<typeof unpack>>();
export function carving(m: Mesh, asset: string, color: number, scale: number | XYZ) {
  let model = library.get(asset);
  if (!model) {
    model = unpack(asset);
    library.set(asset, model);
  }
  const { positions, indices } = model;
  const [sx, sy, sz] = typeof scale === "number" ? [scale, scale, scale] : scale;
  const points = sx === 1 && sy === 1 && sz === 1 ? positions : positions.map(([x, y, z]): XYZ => [x * sx, y * sy, z * sz]);
  // A stretched surface tilts its normals the other way.
  const normals = sx === sy && sy === sz ? model.normals : model.normals.map(([x, y, z]): XYZ => [x / sx, y / sy, z / sz]);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!,
      b = indices[i + 1]!,
      c = indices[i + 2]!;
    m.face(color, points[a]!, points[b]!, points[c]!, undefined, [normals[a]!, normals[b]!, normals[c]!]);
  }
}

type Cascade = { x: number; y: number; z: number; width: number; drop: number; run: number };

function chute(f: Cascade, u: number, t: number): XYZ {
  return [f.x + u * f.width * (1 + 0.08 * t), f.y - f.drop * t * t, f.z + f.run * t];
}

export function curtain(m: Mesh, f: Cascade, color: number) {
  for (let j = 0; j < 12; j++) {
    const t = j / 12,
      b = (j + 1) / 12;
    m.face(color, chute(f, -0.5, t), chute(f, -0.5, b), chute(f, 0.5, b), chute(f, 0.5, t));
  }
}

export function currentLines(m: Mesh, f: Cascade, time: number, count: number, color: number, r: number) {
  for (let j = 0; j < count; j++) {
    const u = (j + 0.5) / count - 0.5;
    const t = (j * 0.618 + time * (0.59 + 0.08 * Math.sin(j * 16))) % 1;
    const p = (v: number): XYZ => {
      const a = chute(f, u, v);
      a[1] += 0.035;
      a[2] += 0.035;
      return a;
    };
    const end = Math.min(t + 0.09 + 0.05 * Math.sin(j * 7), 1);
    rod(m, p(t), p(end), r, color, 0.006, 4);
  }
}
