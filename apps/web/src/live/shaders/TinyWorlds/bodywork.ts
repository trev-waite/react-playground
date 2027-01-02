import type { Mesh, XYZ } from "./mesh";

export const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));
export const ease = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const bell = (v: number, at: number, wide: number) => Math.exp(-(((v - at) / wide) ** 2));

/** A curve through these points that never overshoots them (Fritsch and Carlson, 1980). */
export function through(...keys: readonly (readonly [at: number, value: number])[]) {
  const n = keys.length, rise = keys.slice(1).map(([x, y], i) => (y - keys[i]![1]) / (x - keys[i]![0]));
  const slope = keys.map((_, i) => {
    const a = rise[i - 1], b = rise[i];
    if (a === undefined || b === undefined) return a ?? b!;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (x: number) => {
    let i = 0;
    while (i < n - 2 && x > keys[i + 1]![0]) i++;
    const [x0, y0] = keys[i]!, [x1, y1] = keys[i + 1]!, h = x1 - x0, t = clamp((x - x0) / h), u = 1 - t;
    return u * u * (1 + 2 * t) * y0 + t * t * (3 - 2 * t) * y1 + h * t * u * (u * slope[i]! - t * slope[i + 1]!);
  };
}

/** A power that carries on through zero, so a normal can be taken right at the edge of a curve. */
export const signed = (v: number, power: number) => Math.sign(v) * Math.abs(v) ** power;

/** A surface by two coordinates of its own, on the car's left side. */
export type Skin = (u: number, v: number) => XYZ;

function normal(skin: Skin, u: number, v: number): XYZ {
  const e = 0.003, a = skin(u - e, v), b = skin(u + e, v), c = skin(u, v - e), d = skin(u, v + e);
  const [px, py, pz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], [qx, qy, qz] = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
  const n: XYZ = [py * qz - pz * qy, pz * qx - px * qz, px * qy - py * qx], size = Math.hypot(...n) || 1;
  return [n[0] / size, n[1] / size, n[2] / size];
}
/** A point raised off a surface, on whichever side faces out of the car. */
export function off(skin: Skin, u: number, v: number, lift: number): XYZ {
  const p = skin(u, v), n = normal(skin, u, v), out = n[0] * p[0] + n[1] * (p[1] - 0.16) < 0 ? -lift : lift;
  return [p[0] + n[0] * out, p[1] + n[1] * out, p[2] + n[2] * out];
}

/** Draws one half of the car, then the other. */
export const both = (draw: (side: (p: XYZ) => XYZ, s: number) => void) => {
  for (const s of [1, -1]) draw(([x, y, z]) => [s * x, y, z], s);
};

/** A patch of a surface, drawn smooth on both sides of the car. `at` gives each row its own span. */
export function panel(m: Mesh, color: number, skin: Skin, rows: readonly number[], at: (v: number) => readonly number[], lift = 0) {
  const grid = rows.map(v => at(v).map(u => ({ p: lift ? off(skin, u, v, lift) : skin(u, v), n: normal(skin, u, v) })));
  both(side => {
    for (let j = 1; j < grid.length; j++)
      for (let i = 1; i < grid[j]!.length; i++) {
        const [a, b, c, d] = [grid[j - 1]![i - 1]!, grid[j - 1]![i]!, grid[j]![i]!, grid[j]![i - 1]!];
        m.face(color, side(a.p), side(b.p), side(c.p), side(d.p), [side(a.n), side(b.n), side(c.n), side(d.n)]);
      }
  });
}

/** A line laid on a surface: a shut line, a strip of light, a stripe of paint. */
export function inlay(m: Mesh, color: number, skin: Skin, path: readonly (readonly [u: number, v: number])[], wide: number, lift = 0.0026) {
  const steps = path.slice(1).flatMap(([u, v], i) => {
    const [u0, v0] = path[i]!, count = Math.max(1, Math.ceil(Math.hypot(u - u0, v - v0) / 0.025));
    return Array.from({ length: count }, (_, k) => [u0 + ((u - u0) * k) / count, v0 + ((v - v0) * k) / count] as const);
  });
  const points = [...steps, path.at(-1)!].map(([u, v]) => ({ p: off(skin, u, v, lift), n: normal(skin, u, v) }));
  const edges = points.map(({ p, n }, i) => {
    const a = points[Math.max(0, i - 1)]!.p, b = points[Math.min(points.length - 1, i + 1)]!.p;
    const d: XYZ = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], across: XYZ = [n[1] * d[2] - n[2] * d[1], n[2] * d[0] - n[0] * d[2], n[0] * d[1] - n[1] * d[0]];
    const k = wide / 2 / (Math.hypot(...across) || 1);
    return [[p[0] - across[0] * k, p[1] - across[1] * k, p[2] - across[2] * k], [p[0] + across[0] * k, p[1] + across[1] * k, p[2] + across[2] * k]] as [XYZ, XYZ];
  });
  both(side => {
    for (let i = 1; i < edges.length; i++) {
      const n = side(points[i]!.n), o = side(points[i - 1]!.n);
      m.face(color, side(edges[i - 1]![0]), side(edges[i - 1]![1]), side(edges[i]![1]), side(edges[i]![0]), [o, o, n, n]);
    }
  });
}

export const span = (a: number, b: number, count: number) => Array.from({ length: count + 1 }, (_, i) => a + ((b - a) * i) / count);

/** Pairs of bars from a hub to a rim, each with its edges cut back. `at` places a point by how far it stands out, its radius and its angle. */
export function bars(m: Mesh, color: number, pairs: number, from: number, to: number, out: (k: number) => number, at: (out: number, radius: number, angle: number) => XYZ) {
  const edge = [[-1.5, -0.022], [-1.35, -0.004], [-0.8, 0], [0.8, 0], [1.35, -0.004], [1.5, -0.022]] as const;
  for (let i = 0; i < pairs * 2; i++) {
    const middle = (Math.PI * 2 * Math.floor(i / 2)) / pairs, side = i % 2 ? 1 : -1;
    const ring = (k: number) => {
      const q = from + (to - from) * k, w = 0.0062 + 0.002 * (1 - k), a = middle + (side * (0.0135 + 0.021 * k)) / q;
      return edge.map(([u, deep]) => at(out(k) + deep, q, a + (u * w) / q));
    };
    for (let k = 0; k < 4; k++) {
      const p = ring(k / 4), q = ring((k + 1) / 4);
      for (let j = 1; j < edge.length; j++) m.face(color, p[j - 1]!, q[j - 1]!, q[j]!, p[j]!);
    }
  }
}
