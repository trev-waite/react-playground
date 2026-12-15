import type { Mesh, XYZ } from "./mesh";

const silver = 0xd7d9d4;
const highlight = 0xfff4d4;
const shadow = 0x78808b;
const inlay = 0xd4a24e;

export function anduril(m: Mesh) {
  for (const side of [-1, 1]) {
    const edge = (x: number, y: number, z: number): XYZ => [side * x, y, z];
    for (const face of [-1, 1]) {
      const glint = side === face ? 0x9cbbcf : 0xe4f4ff;
      const line = edge(0.024, 2.14, face * 0.04);
      const point = edge(0.018, 0.42, face * 0.028);
      m.face([glint, silver, glint, highlight], point, edge(0.071, 0.38, 0), edge(0.117, 2.14, 0), line);
      m.face(glint, [0, 0, 0], edge(0.071, 0.38, 0), point);
      m.face(silver, [0, 0, 0], point, [0, 0.48, face * 0.023]);
      m.face(shadow, point, line, [0, 2.14, face * 0.031], [0, 0.48, face * 0.023]);
    }

    // Give the swept silhouette a dark edge that holds up against the sunlit ground.
    function ribbon(points: readonly [number, number, number, number][], thickness: number) {
      for (let i = 1; i < points.length; i++) {
        const [ax, ay, bx, by] = points[i - 1]!;
        const [cx, cy, dx, dy] = points[i]!;
        const a = edge(ax, ay, thickness), b = edge(bx, by, thickness);
        const c = edge(cx, cy, thickness), d = edge(dx, dy, thickness);
        const back = ([x, y, z]: XYZ): XYZ => [x, y, -z];
        m.face([silver, highlight, silver, shadow], a, c, d, b);
        m.face(silver, back(b), back(d), back(c), back(a));
        m.face(shadow, a, back(a), back(c), c);
        m.face(highlight, b, d, back(d), back(b));
      }
    }

    ribbon([
      [0, 2.022, 0, 2.218], [0.117, 2.091, 0.124, 2.207],
      [0.388, 2.078, 0.41, 2.151], [0.464, 2.046, 0.497, 2.178],
      [0.507, 1.98, 0.554, 2.111], [0.531, 1.983, 0.531, 1.983],
    ], 0.064);
    ribbon([
      [0, 2.603, 0.066, 2.603], [0, 2.784, 0.058, 2.784],
      [0, 2.865, 0.073, 2.863], [0.062, 2.916, 0.121, 2.91],
      [0.089, 2.939, 0.171, 2.943], [0.056, 2.978, 0.102, 3.023],
      [0, 2.996, 0, 3.063],
    ], 0.042);
    m.face(inlay, edge(0.092, 2.144, 0.066), edge(0.435, 2.094, 0.066), edge(0.44, 2.115, 0.066));
    m.face(inlay, edge(0, 3, 0.044), edge(0.142, 2.951, 0.044), edge(0, 3.033, 0.044));
  }
  m.box(0, 2.182, 0, 0.126, 0.468, 0.108, 0x211c1c);
  for (let i = 0; i < 7; i++) m.box(0, 2.218 + 0.065 * i, 0, 0.134, 0.013, 0.116, i % 6 ? 0x918474 : inlay);
  m.face(inlay, [0, 2.048, 0.067], [0.049, 2.134, 0.067], [0, 2.193, 0.067], [-0.049, 2.134, 0.067]);
  for (let i = 0; i < 7; i++) {
    const y = 1.18 + 0.109 * i;
    m.face(highlight, [0, y - 0.037, 0.043], [0.017, y, 0.043], [0, y + 0.037, 0.043], [-0.017, y, 0.043]);
  }
}
