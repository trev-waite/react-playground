import { airframe } from "./carvings/airframe";
import { bikeCowl } from "./carvings/bikeCowl";
import { visor } from "./carvings/visor";
import { windshield } from "./carvings/windshield";
import { carving } from "./craft";
import type { Mesh, XYZ } from "./mesh";

const shell = 0x050c13;
const carbon = 0x010309;
const alloy = 0x142737;
const glass = 0x082033;
const white = 0xbcfaff;
const tau = 2 * Math.PI;

// Sweep elliptical sections down the length of a fairing.
type Section = [z: number, y: number, width: number, height: number];

function hull(m: Mesh, x: number, color: number, sections: Section[], segments = 18) {
  const ring = ([z, y, w, h]: Section, i: number): XYZ => [
    x + w * Math.sin((tau * i) / segments),
    y + h * Math.cos((tau * i) / segments),
    z,
  ];
  for (let k = 1; k < sections.length; k++) {
    const a = sections[k - 1]!,
      b = sections[k]!;
    for (let i = 0; i < segments; i++) m.face(color, ring(a, i), ring(a, i + 1), ring(b, i + 1), ring(b, i));
  }
}

function stroke(m: Mesh, color: number, r: number, ...points: XYZ[]) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2];
    const length = Math.hypot(dx, dy, dz);
    m.place((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, Math.atan2(dx, dz), (a[1] + b[1]) / 2, 0, -Math.asin(dy / length));
    if (r < 0.04) m.box(0, -r, 0, 2 * r, 2 * r, length + r, color);
    else {
      const z = length * 0.5;
      hull(
        m,
        0,
        color,
        [
          [-z - r, 0, 0, 0],
          [-z - 0.7 * r, 0, 0.72 * r, 0.72 * r],
          [-z, 0, r, r],
          [z * 0.5, 0, 0.93 * r, 0.93 * r],
          [z, 0, 0.8 * r, 0.8 * r],
          [z + 0.68 * r, 0, 0.52 * r, 0.52 * r],
          [z + 0.8 * r, 0, 0, 0],
        ],
        10,
      );
    }
  }
  m.place(0, 0);
}

// Radius and half-width around the tire, through its luminous rim to the open hub.
const profile = [
  [0, 0.404, carbon],
  [0.092, 0.39, shell],
  [0.148, 0.353, alloy],
  [0.17, 0.311, shell],
  [0.174, 0.281, "light"],
  [0.174, 0.269, "core"],
  [0.174, 0.235, "light"],
  [0.169, 0.222, shell],
  [0.149, 0.198, alloy],
  [0.117, 0.185, carbon],
  [0, 0.185, carbon],
] as const;

export const axle = 0.746;
export const tireRadius = profile[0][1];

// Lift the axle onto the rounded shoulder as the tire leans.
export function tireLift(bank: number) {
  const c = Math.cos(bank),
    s = Math.abs(Math.sin(bank));
  let height = 0;
  for (const [w, r] of profile) height = Math.max(height, w * s + (r - tireRadius) * c);
  return height;
}

function wheel(m: Mesh, z: number, light: number, core: number) {
  const segments = 40;
  for (const side of [-1, 1]) {
    for (let i = 0; i < segments; i++) {
      const rim = (k: number, j: number): XYZ => {
        const [width, r] = profile[k]!;
        return [side * width, tireRadius + r * Math.cos((tau * j) / segments), z + r * Math.sin((tau * j) / segments)];
      };
      for (let k = 1; k < profile.length; k++) {
        const band = profile[k - 1]![2];
        const color = band === "light" ? light : band === "core" ? core : band;
        m.face(color, rim(k - 1, i), rim(k, i), rim(k, i + 1), rim(k - 1, i + 1));
      }
    }
  }
}

export function cycle(m: Mesh, light: number, core: number) {
  wheel(m, -axle, light, core);
  wheel(m, axle, light, core);
  hull(m, 0, carbon, [
    [-0.63, 0.37, 0, 0],
    [-0.37, 0.34, 0.175, 0.155],
    [0, 0.39, 0.159, 0.09],
    [0.37, 0.36, 0.184, 0.185],
    [0.59, 0.41, 0, 0],
  ]);
  carving(m, bikeCowl, shell, 1);
  m.oval(0, 0.535, 0.048, 0.153, 0.157, 0.221, alloy);
  for (const s of [-1, 1]) {
    const edge = s * 0.183;
    stroke(m, light, 0.021, [edge, 0.255, -0.446], [edge, 0.33, -0.215], [edge, 0.343, 0.18], [edge, 0.282, 0.39]);
    stroke(m, core, 0.014, [edge, 0.331, 0.391], [edge, 0.5, 0.36], [edge, 0.71, 0.43], [s * 0.136, 0.809, 0.66]);
    stroke(m, light, 0.018, [s * 0.113, 0.772, -0.861], [s * 0.145, 0.808, -0.594], [edge, 0.746, -0.402]);
    for (let j = 0; j < 5; j++) m.box(s * 0.155, 0.478, 0.021 + 0.039 * j, 0.023, 0.125, 0.021, j % 2 ? light : core);
    stroke(m, core, 0.018, [s * 0.076, 0.738, 1.009], [s * 0.088, 0.646, 1.094], [s * 0.089, 0.48, 1.153]);
  }
  hull(m, 0, carbon, [
    [-0.55, 0.763, 0, 0],
    [-0.354, 0.767, 0.144, 0.127],
    [-0.12, 0.867, 0.163, 0.124],
    [0.117, 0.951, 0.205, 0.15],
    [0.29, 0.947, 0.128, 0.09],
    [0.352, 0.935, 0, 0],
  ]);
  hull(
    m,
    0,
    shell,
    [
      [0.157, 1.026, 0, 0],
      [0.201, 1.031, 0.105, 0.092],
      [0.259, 1.028, 0.148, 0.139],
      [0.344, 1.021, 0.165, 0.166],
      [0.436, 1.019, 0.157, 0.145],
      [0.517, 0.992, 0.135, 0.114],
      [0.55, 0.985, 0, 0],
    ],
    24,
  );
  carving(m, visor, glass, 1);
  for (const s of [-1, 1]) {
    const a = s * 0.215;
    stroke(m, carbon, 0.084, [s * 0.128, 0.78, -0.34], [a, 0.596, -0.1], [a, 0.457, -0.452], [a, 0.397, -0.568]);
    stroke(m, alloy, 0.066, [s * 0.16, 0.96, 0.126], [a, 0.757, 0.31], [s * 0.244, 0.578, 0.624]);
    m.oval(s * 0.241, 0.546, 0.653, 0.065, 0.062, 0.092, carbon);
    m.oval(s * 0.195, 0.419, -0.562, 0.074, 0.062, 0.123, shell);
    stroke(m, core, 0.011, [s * 0.294, 0.572, 0.647], [s * 0.3, 0.538, 0.669], [s * 0.291, 0.514, 0.673]);
    stroke(
      m,
      light,
      0.017,
      [s * 0.152, 0.818, -0.379],
      [s * 0.166, 0.93, -0.179],
      [s * 0.179, 1.028, 0.044],
      [s * 0.215, 0.991, 0.143],
    );
    stroke(m, core, 0.014, [s * 0.222, 0.955, 0.144], [s * 0.273, 0.747, 0.315], [s * 0.3, 0.593, 0.593]);
    stroke(m, light, 0.014, [s * 0.29, 0.572, -0.131], [s * 0.294, 0.482, -0.36], [s * 0.28, 0.452, -0.438]);
    stroke(
      m,
      core,
      0.012,
      [s * 0.164, 1.059, 0.332],
      [s * 0.163, 1.077, 0.418],
      [s * 0.122, 1.067, 0.51],
      [0, 1.054, 0.566],
    );
    stroke(m, light, 0.01, [s * 0.158, 1.002, 0.339], [s * 0.132, 0.919, 0.402], [s * 0.111, 0.91, 0.514]);
  }
}

export const engineOffset = 0.765;
export const exhaust = -0.91;

export function jet(m: Mesh) {
  carving(m, airframe, shell, 1);
  carving(m, windshield, glass, 1);
  hull(m, 0, carbon, [
    [-0.86, -0.046, 0, 0],
    [-0.46, -0.178, 0.28, 0.163],
    [0.26, -0.226, 0.282, 0.176],
    [0.65, -0.146, 0.199, 0.142],
    [0.9, -0.11, 0, 0],
  ]);
  for (const s of [-1, 1]) {
    const x = s * engineOffset;
    hull(m, x, carbon, [
      [exhaust, 0.024, 0.168, 0.169],
      [-0.62, 0.029, 0.216, 0.202],
      [0.19, 0.04, 0.197, 0.184],
      [0.48, 0.046, 0.146, 0.138],
      [0.67, 0.034, 0, 0],
    ]);
    hull(m, x, white, [
      [exhaust - 0.024, 0.024, 0, 0],
      [exhaust - 0.022, 0.024, 0.153, 0.15],
      [exhaust + 0.046, 0.024, 0.184, 0.18],
    ]);
    hull(m, x, 0x63c9eb, [
      [0.242, 0.035, 0.2, 0.189],
      [0.31, 0.035, 0.19, 0.171],
    ]);
    stroke(
      m,
      white,
      0.022,
      [s * 0.088, 0.156, 0.988],
      [s * 0.392, 0.204, 0.495],
      [s * 0.438, 0.217, -0.12],
      [s * 0.27, 0.157, -0.697],
    );
    stroke(
      m,
      0xa7faff,
      0.017,
      [s * 0.029, 0.182, 0.964],
      [s * 0.242, 0.293, 0.67],
      [s * 0.313, 0.333, 0.27],
      [s * 0.324, 0.328, 0.03],
      [s * 0.193, 0.258, -0.395],
    );
    stroke(m, 0x74d6ef, 0.019, [s * 0.242, -0.283, 0.339], [s * 0.125, -0.39, 0.211], [s * 0.082, -0.351, -0.256]);
    stroke(m, white, 0.019, [s * 0.18, -0.165, 1.01], [s * 0.1, -0.148, 1.338], [0, -0.129, 1.476]);
    // Airfoil sections follow a shallow gull wing, thinning toward the raked tips.
    const wing = [
      [0.25, 0.038, 0.66, -0.795, 0.098],
      [0.79, 0.042, 0.36, -0.64, 0.085],
      [1.36, -0.039, 0.014, -0.77, 0.063],
      [2.39, 0.036, -0.568, -1.031, 0.032],
      [2.75, 0.14, -0.864, -1.18, 0.012],
    ] as const;
    for (let i = 1; i < wing.length; i++) {
      const a = wing[i - 1]!,
        b = wing[i]!;
      const section = ([u, y, front, back, h]: typeof a, k: number): XYZ => [
        s * u,
        y + [0, h, 0, -h, 0][k]!,
        [front, front - 0.18, back, front - 0.18, front][k]!,
      ];
      for (let k = 0; k < 4; k++) {
        m.face(k % 2 ? 0x081521 : alloy, section(a, k), section(b, k), section(b, k + 1), section(a, k + 1));
      }
      stroke(m, white, 0.022, section(a, 0), section(b, 0));
      stroke(m, 0x39a8ca, 0.013, section(a, 2), section(b, 2));
    }
    const root: XYZ = [x, 0.133, -0.27],
      tip: XYZ = [s * 1.72, 0.754, -1.27];
    m.face(shell, root, tip, [s * 1.693, 0.701, -1.505], [x, 0.139, -0.839]);
    stroke(m, 0x8ddef2, 0.021, root, tip);
    stroke(m, 0x80e8ff, 0.021, [s * 1.58, -0.032, -0.123], [s * 1.59, -0.092, -0.37], [s * 1.6, -0.04, -0.825]);
    stroke(m, white, 0.024, [s * 2.75, 0.14, -0.864], [s * 2.846, 0.269, -1.181]);
  }
}
