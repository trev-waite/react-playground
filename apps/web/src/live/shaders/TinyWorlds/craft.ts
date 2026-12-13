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
  for (let i = 0; i < sides; i++) {
    const s = Math.sin((turn * i) / sides),
      c = Math.cos((turn * i) / sides);
    const x = u * c + (dy * v * s) / len,
      y = (h * s) / len,
      z = v * c - (dy * u * s) / len;
    lower.push([a[0] + r * x, a[1] + r * y, a[2] + r * z]);
    upper.push([b[0] + end * x, b[1] + end * y, b[2] + end * z]);
  }
  strip(m, color, lower, upper);
  if (sides > 6) {
    disc(m, color, lower.reverse(), a);
    disc(m, color, upper, b);
  }
}

export function stroke(m: Mesh, points: XYZ[], r: number, color: number, sides = 4) {
  for (let i = 1; i < points.length; i++) rod(m, points[i - 1]!, points[i]!, r, color, r, sides);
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
  color: number
) {
  const radius = Math.min(r, w * 0.49, d * 0.49),
    bevel = Math.min(radius * 0.65, h * 0.28, 0.11);
  let prev: XYZ[] = [];
  for (const [dy, inset] of [
    [0, bevel],
    [bevel, 0],
    [h - bevel, 0],
    [h, bevel],
  ] as const) {
    const rim: XYZ[] = [];
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i <= 4; i++) {
        const a = ((j + i / 4) * turn) / 4;
        rim.push([
          x + (j < 2 ? 1 : -1) * (w / 2 - radius) + Math.sin(a) * (radius - inset),
          y + dy,
          z + (j === 0 || j === 3 ? 1 : -1) * (d / 2 - radius) + Math.cos(a) * (radius - inset),
        ]);
      }
    }
    if (prev.length) strip(m, color, prev, rim);
    else disc(m, color, [...rim].reverse(), [x, y, z]);
    prev = rim;
  }
  disc(m, color, prev, [x, y + h, z]);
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
  sides = 9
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

export function carving(m: Mesh, asset: string, color: number, scale: number) {
  const data = new DataView(Uint8Array.from(atob(asset), c => c.charCodeAt(0)).buffer);
  const points: XYZ[] = [];
  let offset = 2;
  const coord = (i: number) => (data.getInt16(offset + i, true) * scale) / 8192;
  for (let i = 0; i < data.getUint16(0, true); i++, offset += 6) points.push([coord(0), coord(2), coord(4)]);
  const point = (i: number) => points[data.getUint16(offset + i, true)]!;
  for (; offset < data.byteLength; offset += 6) m.face(color, point(0), point(2), point(4));
}

export type Cascade = { x: number; y: number; z: number; width: number; drop: number; run: number };

export function chute(f: Cascade, u: number, t: number): XYZ {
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
