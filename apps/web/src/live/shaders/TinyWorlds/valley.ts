import { FOREST } from "./forest";
import type { Mesh, XYZ } from "./mesh";

const columns = 36;
const step = 0.375;
const rows = 24 / step;
const sides = [-1, 1] as const;

export const crossing = { x: 3.8, z: -3.5, halfSpan: 4.4, halfWidth: 1.27, level: 1.1 };

function smooth(t: number) {
  const n = Math.max(0, Math.min(1, t));
  return n * n * (3 - 2 * n);
}

export function bend(z: number) {
  return 4.1 + 2.45 * Math.sin(0.36 * z + 0.8) - 0.21 * z - 0.56 * smooth((-z - 9) / 3);
}

export function radius(z: number) {
  return 2.53 + 0.38 * Math.sin(z * 0.74) - 1.32 * smooth((-z - 8.65) / 1.8);
}

export function bank(z: number, side: number) {
  return bend(z) + side * radius(z);
}

export const lip = -10.5;
export const pool = -9.375;
export function waterLevel(z: number) {
  if (z < lip) return 3.72 + (lip - z) * 0.13;
  if (z > pool) return 0;
  return 3.72 * (1 - ((z - lip) / (pool - lip)) ** 2);
}

const waypoints = [
  [-15, 8.6],
  [-11, 7.1],
  [-8.4, 5.1],
  [-5.4, 4.2],
  [-3.35, 2.65],
  [-2.94, 0.47],
  [-3.31, -1.68],
  [-2.87, -2.93],
  [-1.85, crossing.z],
  [9.6, crossing.z],
  [10.8, -3.12],
  [11.53, -2.15],
  [11.82, -0.51],
  [12.34, 0.54],
  [15, 2.24],
] as const;

const trail = waypoints.slice(1).map(([x, z], index) => {
  const [a, b] = waypoints[index]!;
  const u = x - a,
    v = z - b;
  return { a, b, u, v, inverse: 1 / (u * u + v * v) };
});

export function trailDistance(x: number, z: number) {
  let best = Infinity;
  for (const { a, b, u, v, inverse } of trail) {
    const t = Math.max(0, Math.min(1, ((x - a) * u + (z - b) * v) * inverse));
    best = Math.min(best, (x - a - t * u) ** 2 + (z - b - t * v) ** 2);
  }
  return Math.sqrt(best);
}

function height(x: number, z: number) {
  const inland = Math.abs(x - bend(z)) - radius(z);
  const peak = Math.max(0, 7.08 - 0.764 * Math.abs(x - 9.55 + 0.46 * (z + 10)));
  const ledge = 0.71 * Math.sin(0.71 * x + 0.55 * z) + 0.28 * Math.sin(x * 1.31 - z * 0.86);
  const crags =
    4.09 + peak + ledge + 0.39 * Math.tanh(3.1 * Math.sin(0.53 * x + 1.8 * z)) + 0.19 * Math.cos(3.68 * x + z * 1.16);
  const ridge = smooth((-z - 5.15) / 5.23) * (1 - 0.51 * smooth((-z - 10.1) / 2.45));
  const hill = ridge * crags + Math.max(0, x - 9) * 0.22;
  const low = waterLevel(z) + 0.14 + 0.07 * Math.sin(z * 2.9 + x);
  const high = 1.09 + hill + 0.21 * Math.sin(x * 0.8) + 0.16 * Math.cos(z * 0.85);
  const shoulder = 1.86 + ridge * (1.2 + Math.cos(z * 2.47));
  const bankHeight = mix(low, Math.max(high, low + 0.72), Math.min(1, Math.max(0, inland / shoulder)));
  const fromEnd = Math.abs(x - crossing.x) - crossing.halfSpan;
  const across = Math.abs(z - crossing.z);
  const landing = Math.max(across - crossing.halfWidth - 0.36, Math.abs(fromEnd) - 0.78);
  const footing = crossing.level - 0.84 * smooth((-fromEnd - 0.31) / 0.79);
  return mix(footing, bankHeight, smooth(landing / 0.92));
}

type Sample = { pos: XYZ; edge: number; normal: XYZ };
type Row = Sample[];

function row(z: number, side: number): Row {
  const at = bank(z, side);
  const samples: Row = [];
  for (let j = 0; j <= columns; j++) {
    const x = at + ((14 * side - at) * j) / columns;
    const approach = smooth(1 - Math.abs(Math.abs(x - crossing.x) - crossing.halfSpan) / 1.95);
    const width = 0.74 + 0.081 * Math.sin(2 * x + z) + 0.12 * Math.cos(z * 0.9) ** 2 + 0.34 * approach;
    const edge = Math.max(trailDistance(x, z) - width, crossing.halfSpan - 0.05 - Math.abs(x - crossing.x));
    const normal: XYZ = [height(x - 0.18, z) - height(x + 0.18, z), 0.36, height(x, z - 0.18) - height(x, z + 0.18)];
    samples.push({ pos: [x, height(x, z), z], edge, normal });
  }
  return samples;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function seam(a: Sample, b: Sample) {
  const t = a.edge / (a.edge - b.edge);
  const interpolate = (u: XYZ, v: XYZ): XYZ => [mix(u[0], v[0], t), mix(u[1], v[1], t), mix(u[2], v[2], t)];
  return { pos: interpolate(a.pos, b.pos), normal: interpolate(a.normal, b.normal) };
}

// Split triangles at the trail edge so the dirt cannot float or flicker above the grass.
function triangle(m: Mesh, a: Sample, b: Sample, c: Sample, grass: number, dirt: number) {
  if (a.edge < 0 === b.edge < 0 && b.edge < 0 === c.edge < 0) {
    m.face(a.edge < 0 ? dirt : grass, a.pos, b.pos, c.pos, undefined, [a.normal, b.normal, c.normal]);
    return;
  }
  if (a.edge < 0 === b.edge < 0) [a, b, c] = [c, a, b];
  else if (a.edge < 0 === c.edge < 0) [a, b, c] = [b, c, a];
  const p = seam(a, b),
    q = seam(a, c);
  m.face(a.edge < 0 ? dirt : grass, a.pos, p.pos, q.pos, undefined, [a.normal, p.normal, q.normal]);
  m.face(a.edge < 0 ? grass : dirt, p.pos, b.pos, c.pos, q.pos, [p.normal, b.normal, c.normal, q.normal]);
}

function soil(m: Mesh, [x, y, z]: XYZ, [u, h, v]: XYZ) {
  m.material = FOREST.soil;
  const a: XYZ = [x, y - 0.13, z],
    b: XYZ = [u, h - 0.13, v];
  m.face(y > 3 ? 0x736e61 : 0x717345, [x, y, z], [u, h, v], b, a);
  let left = a,
    right = b;
  for (let i = 1; i <= 4; i++) {
    const f = i / 4;
    const cut = (x: number, y: number, z: number): XYZ => [
      x,
      mix(y, -0.53, f) + 0.073 * Math.sin(x * 0.47 + z * 1.44 + i) * (1 - f),
      z,
    ];
    const l = cut(x, a[1], z),
      r = cut(u, b[1], v);
    m.face(y > 3 ? (i % 2 ? 0x67635a : 0x756f61) : i % 2 ? 0x79634b : 0x66503c, left, right, r, l);
    left = l;
    right = r;
  }
  m.material = 0;
}

export function valley() {
  const banks = sides.map(side => Array.from({ length: rows + 1 }, (_, i) => row(i * step - 12, side)));

  // Interpolate on the very triangles we draw, including the diagonal of each sloping cell.
  function ground(x: number, z: number) {
    const i = Math.max(0, Math.min(rows - 1, Math.floor((z + 12) / step)));
    const t = (z + 12) / step - i;
    const side = x < bend(z) ? -1 : 1;
    const grid = banks[side < 0 ? 0 : 1]!;
    const top = grid[i]!,
      bottom = grid[i + 1]!;
    const start = mix(top[0]!.pos[0], bottom[0]!.pos[0], t);
    const j = Math.max(0, Math.min(columns - 1, Math.floor((columns * (x - start)) / (14 * side - start))));
    const a = top[j]!.pos,
      b = top[j + 1]!.pos,
      c = bottom[j + 1]!.pos,
      d = bottom[j]!.pos;
    const offset = x - mix(a[0], c[0], t);
    const slope = side * offset > 0 ? (b[1] - a[1]) / (b[0] - a[0]) : (c[1] - d[1]) / (c[0] - d[0]);
    return mix(a[1], c[1], t) + offset * slope;
  }

  function draw(m: Mesh, random: () => number) {
    m.material = FOREST.soil;
    m.box(0, -1.31, 0, 28, 0.78, 24, 0x524235);
    m.material = 0;
    const meadow = [0x8a984e, 0x8c974e, 0x828f45, 0x88934b, 0x869549];
    const rock = [0x878579, 0x72716c, 0x797a72, 0x9b968b, 0x858575];
    const dirt = [0xa78d5f, 0xae9465, 0xb49a6a, 0xaf9365];
    for (const side of sides) {
      const grid = banks[side < 0 ? 0 : 1]!;
      for (let i = 0; i < rows; i++) {
        const low = grid[i]!,
          high = grid[i + 1]!;
        for (let j = 0; j < columns; j++) {
          const a = low[j]!,
            b = low[j + 1]!,
            c = high[j + 1]!,
            d = high[j]!;
          const steep = Math.abs(c.pos[1] - a.pos[1]) + Math.abs(b.pos[1] - d.pos[1]) > 1.19;
          const palette = (steep || a.pos[1] > 3.57) && a.pos[2] < -5.6 ? rock : meadow;
          const color =
            a.pos[1] > 11.7 + 0.73 * Math.cos(a.pos[0] * 3.7)
              ? 0xb4afa1
              : palette[Math.floor(random() * palette.length)]!;
          const dust = dirt[Math.floor(random() * dirt.length)]!;
          m.material = palette === rock ? FOREST.stone : 0;
          triangle(m, a, side < 0 ? b : d, c, color, dust);
          triangle(m, a, c, side < 0 ? d : b, color, dust);
          m.material = 0;
          if (j === 0) soil(m, side < 0 ? a.pos : d.pos, side < 0 ? d.pos : a.pos);
          if (j === columns - 1) soil(m, side < 0 ? c.pos : b.pos, side < 0 ? b.pos : c.pos);
          if (i === 0) soil(m, side < 0 ? a.pos : b.pos, side < 0 ? b.pos : a.pos);
          if (i === rows - 1) soil(m, side < 0 ? c.pos : d.pos, side < 0 ? d.pos : c.pos);
        }
      }
    }
    m.material = 2;
    const colors = [0x69988b, 0x518883, 0x437b78, 0x417775, 0x568a81, 0x6d978a];
    const water = (z: number, j: number): XYZ => {
      const eddy = j === 0 || j === 6 ? 0 : 0.13 * Math.sin(z * 1.31 + j) + 0.05 * Math.cos(z * 4.22);
      return [bend(z) + radius(z) * (j / 3 - 1 + eddy), waterLevel(z), z];
    };
    for (let i = 0; i < rows; i++) {
      const z = i * step - 12;
      if (z >= lip && z < pool) continue;
      for (let j = 0; j < 6; j++) {
        const color = colors[j]!;
        m.face(color, water(z + step, j), water(z + step, j + 1), water(z, j + 1), water(z, j));
      }
    }
    m.material = 0;
    // Split the crest into narrow flutes while keeping the seams on both banks.
    const curtain = (i: number, j: number): XYZ => {
      const z = lip + ((pool - lip) * i) / 15;
      const relief = Math.sin((i * Math.PI) / 15) * Math.sin((j * Math.PI) / 32);
      return [bend(z) + radius(z) * (j / 16 - 1), waterLevel(z), z + relief * (0.068 * Math.cos(j * 4.1) - 0.04)];
    };
    const tint = (i: number, j: number) =>
      i === 0 ? 0x69a29b : i > 12 ? 0xcce4df : [0x85b5b4, 0x619490, 0xabceca, 0x96c5c4, 0x76aaaa][j % 5]!;
    for (let i = 0; i < 15; i++) {
      for (let j = 0; j < 32; j++) {
        const a = tint(i, j),
          b = tint(i + 1, j),
          c = tint(i, j + 1),
          d = tint(i + 1, j + 1);
        m.face([b, d, c, a], curtain(i + 1, j), curtain(i + 1, j + 1), curtain(i, j + 1), curtain(i, j));
      }
    }
    for (const z of [-12, 12]) {
      m.face(0x426a6d, [bank(z, -1), -0.53, z], [bank(z, 1), -0.53, z], water(z, 6), water(z, 0));
    }
  }
  return { ground, draw };
}

export type Ground = ReturnType<typeof valley>["ground"];
