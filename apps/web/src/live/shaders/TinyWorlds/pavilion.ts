import { plywood, upholstery } from "./carvings";
import { carving, dice, ring, rod, slab, strip, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";

const walnut = 0x914e29,
  steel = 0x1f201e,
  linen = 0xffe5ba,
  brass = 0xc58c47,
  rust = 0xd25018;

export function loungeChair(m: Mesh, x: number, z: number, angle: number) {
  m.place(x, z, angle, 3.995);
  m.material = 5;
  carving(m, plywood, walnut, 1.27);
  m.material = 8;
  carving(m, upholstery, 0x241f1b, 1);
  for (const side of [-1, 1]) {
    m.oval(side * 0.212, 0.394, 0.11, 0.036, 0.015, 0.036, 0x1a1411, 8, 4);
    for (const y of [0.736, 1.286])
      m.oval(side * 0.21, y, -0.32 - 0.36 * (y - 0.53), 0.033, 0.033, 0.018, 0x191512, 8, 4);
  }
  m.material = 0;
  rod(m, [0, -0.41, 0], [0, 0.11, 0], 0.068, steel, 0.074, 10);
  for (let i = 0; i < 5; i++) {
    const a = (i * turn) / 5;
    const foot: XYZ = [0.52 * Math.cos(a), -0.439, 0.52 * Math.sin(a)];
    rod(m, [0, -0.266, 0], foot, 0.055, steel, 0.027);
    rod(m, foot, [foot[0], -0.478, foot[2]], 0.034, steel, 0.046, 8);
  }
  for (const s of [-1, 1]) {
    rod(m, [0.32 * s, 0.13, -0.23], [0.32 * s, 1.14, -0.815], 0.049, steel);
    rod(m, [0.47 * s, 0.18, -0.18], [0.61 * s, 0.52, -0.16], 0.036, brass);
    slab(m, 0.63 * s, 0.51, -0.073, 0.196, 0.089, 0.68, 0.071, walnut);
    m.material = 8;
    slab(m, 0.63 * s, 0.589, -0.066, 0.223, 0.132, 0.686, 0.088, 0x2d211b);
    m.material = 0;
  }
  m.place(0, 0);
}

function vase(m: Mesh, x: number, y: number, z: number, h: number, color: number) {
  let rim: XYZ[] = [];
  for (const [dy, w] of [
    [0, 0.16],
    [0.07, 0.21],
    [0.45, 0.26],
    [0.64, 0.24],
    [0.8, 0.108],
    [0.98, 0.1],
    [1, 0.114],
    [1, 0.079],
    [0.91, 0.078],
  ] as const) {
    const row = ring(x, y + h * dy, z, h * w, h * w, 16);
    if (rim.length) strip(m, color, rim, row);
    rim = row;
  }
}

function hiFi(m: Mesh) {
  const random = dice(4645);
  const x = -5.57;
  m.material = 5;
  for (const s of [-1, 1]) {
    for (const z of [-4.94, -5.46]) rod(m, [x + s * 1.72, 3.49, z], [x + s * 1.53, 3.84, z], 0.035, walnut, 0.068);
  }
  m.box(x, 3.799, -5.28, 3.78, 0.763, 0.868, 0x462213);
  m.box(x, 4.56, -5.27, 3.89, 0.085, 0.93, walnut);
  m.box(x, 3.746, -5.27, 3.87, 0.082, 0.95, walnut);
  for (const s of [-1, 1]) {
    m.material = 12;
    m.box(x + s * 1.423, 3.839, -4.833, 0.804, 0.69, 0.049, 0xbe915e);
    m.material = 5;
    for (const d of [1.87, 0.976]) m.box(x + s * d, 3.825, -4.823, 0.09, 0.745, 0.145, walnut);
  }
  m.box(x + 0.46, 3.846, -4.799, 0.943, 0.686, 0.089, walnut);
  for (let i = 0; i < 23; i++) m.box(x + 0.009 + i * 0.041, 3.846, -4.746, 0.023, 0.686, 0.032, 0xb46933);
  m.material = 0;
  m.box(x + 0.456, 4.08, -4.71, 0.22, 0.026, 0.065, brass);
  m.box(x - 0.48, 4.23, -4.762, 0.86, 0.26, 0.136, 0x201d19);
  m.box(x - 0.48, 4.31, -4.687, 0.42, 0.107, 0.012, 0xffb951);
  for (const dx of [-0.783, -0.175]) rod(m, [x + dx, 4.36, -4.69], [x + dx, 4.36, -4.6], 0.069, 0xe3c69a, 0.066, 14);
  for (let i = 0; i < 13; i++)
    m.box(
      x - 0.88 + 0.067 * i,
      3.835,
      -4.788,
      0.056,
      0.316 + random() * 0.051,
      0.201,
      [0xe6b775, rust, linen, steel][i % 4]!
    );

  m.material = 5;
  slab(m, x - 0.15, 4.644, -5.208, 1.37, 0.132, 0.784, 0.045, 0x773e1f);
  m.material = 0;
  m.box(x - 0.15, 4.776, -5.21, 1.29, 0.041, 0.739, steel);
  const center = x - 0.307;
  rod(m, [center, 4.817, -5.2], [center, 4.864, -5.2], 0.353, 0xc3ad8f, 0.353, 40);
  m.material = 13;
  rod(m, [center, 4.864, -5.2], [center, 4.879, -5.2], 0.35, 0x1c1c1c, 0.35, 40);
  m.material = 0;
  rod(m, [center, 4.88, -5.2], [center, 4.885, -5.2], 0.119, rust, 0.119, 26);
  rod(m, [center, 4.88, -5.2], [center, 4.921, -5.2], 0.017, linen, 0.017, 8);
  rod(m, [x + 0.288, 4.818, -5.396], [x + 0.288, 4.985, -5.396], 0.06, brass, 0.06, 12);
  rod(m, [x + 0.33, 4.952, -5.464], [x + 0.12, 4.933, -5.053], 0.021, linen);
  rod(m, [x + 0.12, 4.933, -5.053], [x - 0.085, 4.93, -5.02], 0.018, linen);
  m.box(x - 0.085, 4.883, -5.02, 0.091, 0.072, 0.058, steel);
  for (const [y, z] of [
    [5.448, -5.436],
    [6.39, -5.465],
  ] as const) {
    m.box(x, y, z, 3.76, 0.064, 0.409, walnut);
    for (const s of [-1, 1]) rod(m, [x + s * 1.49, y, -5.27], [x + s * 1.49, y + 0.186, -5.675], 0.023, brass);
  }
  const palette = [0x928d52, 0x413832, 0x245248, 0xd4a058, 0xd56025, 0xedddbe];
  for (const j of [0, 1]) {
    let u = x - 1.36 + j * 1.41;
    for (let i = 0; i < 10; i++) {
      const w = 0.059 + random() * 0.128,
        h = 0.38 + random() * 0.259;
      const col = palette[Math.floor(random() * palette.length)]!;
      const y = 5.513 + j * 0.943;
      m.box(u + w / 2, y, -5.469, w - 0.008, h, 0.392, col);
      for (const top of [y + 0.056, y + h - 0.061]) m.box(u + w / 2, top, -5.269, w - 0.009, 0.017, 0.009, brass);
      u += w;
    }
  }
  vase(m, x + 0.588, 5.515, -5.413, 0.653, 0x4f715d);
  vase(m, x + 0.946, 5.515, -5.413, 0.451, rust);
  vase(m, x - 0.695, 6.454, -5.417, 0.564, linen);
  vase(m, x + 1.355, 4.644, -5.24, 0.738, 0x382c21);
  m.material = 11;
  m.oval(x - 1.408, 5.012, -5.13, 0.31, 0.205, 0.31, 0xffc566, 20, 10);
  m.material = 0;
  rod(m, [x - 1.408, 4.635, -5.13], [x - 1.408, 5, -5.13], 0.15, brass, 0.074, 12);
}

export function livingRoom(m: Mesh) {
  hiFi(m);
  m.material = 10;
  m.box(-0.74, 3.499, -1.45, 5.77, 0.021, 4.32, 0xecd6ae);
  m.material = 5;
  for (let i = 0; i < 52; i++)
    m.box(-8.45 + i * 0.316, 7.127, -2.573, 0.305, 0.067, 8.831, i % 3 ? 0xb7713d : 0xb16a37);
  for (let i = 0; i < 10; i++) m.box(-3.3 + i * 0.476, 3.53, -3.793, 0.469, 3.59, 0.038, i % 2 ? 0xac6536 : 0xb36b3d);
  m.box(-1.23, 4.324, -3.736, 2.39, 2.286, 0.104, 0x4e301d);
  m.material = 0;
  for (const [x, z, y, r] of [
    [2.53, -2.47, 5.956, 0.379],
    [-4.22, -0.46, 5.81, 0.327],
  ] as const) {
    rod(m, [x, y, z], [x, 7.155, z], 0.014, steel);
    rod(m, [x, 7.03, z], [x, 7.15, z], 0.124, steel, 0.124, 12);
    rod(m, [x, y + r * 0.85, z], [x, y + r + 0.095, z], 0.066, brass, 0.061, 10);
    m.material = 11;
    m.oval(x, y, z, r, r, r, 0xffe1a1, 24, 16);
    m.material = 0;
  }
  for (const x of [-6.58, 4.37, 3.98, 3.62]) {
    const z = x < 0 ? -2.19 : -5.439;
    const r = x < 0 ? 0.43 : 0.26;
    rod(m, [x, 3.49, z], [x, 3.77, z], r, 0x53422e, r * 0.88, 12);
    const h = x < 0 ? 1.99 : 1.47;
    for (let i = 0; i < 21; i++) {
      const a = i * 2.4,
        dx = Math.sin(a),
        dz = Math.cos(a),
        l = h * (0.49 + 0.51 * Math.sin(i * 1.31) ** 2);
      const tip: XYZ = [x + dx * r, 3.686 + l, z + dz * r];
      m.face(i % 3 ? 0x717533 : 0x394827, [x, 3.71, z], [x + dx * r - 0.09 * dz, 3.908, z + dz * r + 0.09 * dx], tip, [
        x + dx * r + 0.09 * dz,
        4.05,
        z + dz * r - 0.09 * dx,
      ]);
    }
  }
  for (const [x, z] of [
    [-7.39, -3.69],
    [5.445, -5.431],
  ] as const) {
    for (let i = 0; i < 26; i++) {
      const point = (j: number, y: number): XYZ => [
        x + 0.068 * Math.sin(j * 0.94),
        y,
        z + j * 0.038 + (7.127 - y) * 0.02,
      ];
      m.face(0xdbc397, point(i, 3.57), point(i + 1, 3.57), point(i + 1, 7.13), point(i, 7.13));
    }
  }
}
