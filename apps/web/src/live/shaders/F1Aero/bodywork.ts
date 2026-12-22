import { floorTop } from "./floor";
import { clamp, mix, smooth, type V } from "./maths";

export type Surface = (u: number, v: number) => V;

// Fair a set of longitudinal stations with a Catmull-Rom spline.
export function station(path: number[][], u: number) {
  const t = u * (path.length - 1),
    i = Math.min(path.length - 2, Math.floor(t)),
    f = t - i;
  return path[i]!.map((b, k) => {
    const a = path[Math.max(0, i - 1)]![k]!,
      c = path[i + 1]![k]!,
      d = path[Math.min(i + 2, path.length - 1)]![k]!;
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  });
}

// One skin runs from the tip into both cockpit rails. Stations give x,
// crown, keel, half-beam and half-width of the cockpit opening.
export const openingStart = 9;

export const tub = [
  [-4.444, 0.178, 0.162, 0.039, 0],
  [-4.415, 0.208, 0.14, 0.069, 0],
  [-4.31, 0.238, 0.134, 0.087, 0],
  [-4.07, 0.334, 0.162, 0.101, 0],
  [-3.69, 0.452, 0.222, 0.109, 0],
  [-3.33, 0.552, 0.262, 0.147, 0],
  [-2.88, 0.624, 0.249, 0.197, 0],
  [-2.7, 0.638, 0.16, 0.255, 0],
  [-2.55, 0.644, 0.063, 0.282, 0],
  [-2.435, 0.65, 0.025, 0.296, 0],
  [-2.23, 0.655, 0.017, 0.313, 0.179],
  [-2.045, 0.665, 0.017, 0.317, 0.192],
  [-1.79, 0.685, 0.018, 0.312, 0.176],
  [-1.484, 0.72, 0.019, 0.297, 0.129],
];

export function sectionAtX(path: number[][], x: number, lo = 0) {
  let hi = path.length - 1;
  for (let i = 0; i < 13; i++) {
    const t = (lo + hi) / 2;
    if (station(path, t / (path.length - 1))[0]! < x) lo = t;
    else hi = t;
  }
  return station(path, hi / (path.length - 1)) as [number, number, number, number, number];
}

// Invert the tub cross-section to seat the sidepod fillets against the actual wall.
export function wallWidth(x: number, y: number, first = openingStart) {
  const [, top, base, width] = sectionAtX(tub, x, first);
  const mid = mix(base, top, 0.59);
  const h = clamp(Math.abs(y - mid) / (y > mid ? top - mid : mid - base));
  return width * (1 - h ** (2 / 0.78)) ** 0.36;
}

// Section of the survival cell. It follows the painted tub to the driver's back,
// then closes on the rear bulkhead that carries the engine.
export const cellStations = [
  ...tub.slice(4, 13).map(row => row.slice(0, 4)),
  [-1.484, 0.7, 0.024, 0.29],
  [-1.3, 0.672, 0.027, 0.284],
  [-1.146, 0.655, 0.03, 0.276],
];

export const cellWidth = (x: number) => sectionAtX(cellStations, x)[3];
export const coverShape = 0.81;

export const engineCover = [
  [-1.692, 0.412, 0, 0.101, 0.133],
  [-1.644, 0.417, 0, 0.176, 0.196],
  [-1.565, 0.426, 0, 0.281, 0.263],
  [-1.49, 0.42, 0, 0.397, 0.299],
  [-1.29, 0.434, 0, 0.405, 0.305],
  [-1.038, 0.409, 0, 0.372, 0.303],
  [-0.695, 0.367, 0, 0.307, 0.301],
  [-0.383, 0.337, 0, 0.249, 0.3],
  [-0.137, 0.324, 0, 0.21, 0.302],
  [-0.036, 0.32, 0, 0.197, 0.302],
  [0.008, 0.32, 0, 0.19, 0.289],
];

export function coverWidth(x: number, y: number) {
  const [, mid, , ry, rz] = sectionAtX(engineCover, x);
  return rz * (1 - clamp(Math.abs(y - mid) / ry) ** (2 / coverShape)) ** (coverShape / 2);
}

export const coverCrown = (x: number, z: number) => {
  const [, mid, , ry, rz] = sectionAtX(engineCover, x);
  return mid + ry * (1 - clamp(Math.abs(z) / rz) ** (2 / coverShape)) ** (coverShape / 2);
};

// Centreline of the halo, from inside the engine cover to the pillar.
export const haloRail = [
  [-1.12, 0.7, 0.142],
  [-1.29, 0.764, 0.18],
  [-1.42, 0.79, 0.213],
  [-1.55, 0.799, 0.242],
  [-1.7, 0.806, 0.264],
  [-1.87, 0.814, 0.274],
  [-2.04, 0.826, 0.266],
  [-2.17, 0.832, 0.235],
  [-2.27, 0.824, 0.168],
  [-2.335, 0.802, 0.084],
  [-2.357, 0.788, 0],
];

export const haloTop = haloRail.at(-1) as V;

// x, shoulder height, undercut height, outer beam, inner edge, downwash channel depth.
export const podStations = [
  [-2.08, 0.578, 0.352, 0.662, 0.325, 0.006],
  [-1.97, 0.571, 0.336, 0.684, 0.323, 0.014],
  [-1.71, 0.502, 0.3, 0.69, 0.324, 0.036],
  [-1.29, 0.408, 0.246, 0.682, 0.178, 0.05],
  [-1.05, 0.368, 0.215, 0.658, 0.167, 0.054],
  [-0.83, 0.348, 0.197, 0.604, 0.151, 0.05],
  [-0.63, 0.334, 0.204, 0.508, 0.152, 0.036],
  [-0.48, 0.32, 0.23, 0.4, 0.127, 0.018],
  [-0.32, 0.302, 0.23, 0.29, 0.088, 0.006],
  [0.064, 0.27, 0.17, 0.22, 0.069, 0.002],
];

export function podSurface(u: number, v: number, s: number): V {
  const [x, top, bottom, outer, inner, depth] = station(podStations, u) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const h = top - bottom,
    w = outer - inner;
  // Continuous section, starting at the outboard shoulder and going over the crown.
  const join = 1 - smooth((x + 1.51) / 0.19);
  const section = [
    [0.985, 0.63],
    [1, 0.838],
    [0.973, 0.974],
    [0.896, 1],
    [0.74, 0.975 - (depth / h) * 0.43],
    [0.46, 0.944 - depth / h],
    [0.19, 0.974 - (depth / h) * 0.52 - (0.032 * join) / h],
    [0.025, 0.98 - (0.047 * join) / h],
    [0, 0.74],
    [0, 0.34],
    [0.05, 0.054],
    [0.26 - 0.12 * join, 0.028 * join],
    [0.5 - 0.115 * join, 0.061 + 0.066 * join],
    [0.691, 0.183],
    [0.846, 0.329],
    [0.942, 0.48],
  ];
  const t = ((v + 1) % 1) * 16;
  const [z, y] = station([section[15]!, ...section, section[0]!, section[1]!], (t + 1) / 18) as [number, number];
  const height = bottom + y * h;
  const blend = join * smooth((t - 6) / 1.65) * smooth((11 - t) / 1.65);
  const beam = inner + z * w;
  return [x, height, s * (blend ? mix(beam, wallWidth(x, height) + 0.003, blend) : beam)];
}

// A radiused carbon sill follows the underside and turns out onto the floor.
export function podFoot(u: number, v: number, s: number): V {
  const [x, y] = podSurface((7 + 60 * u) / 72, 11.5 / 16, s);
  // One long flare leaves the chassis, runs level, then closes to the tail.
  const t = smooth(u / 0.4) * (1 - smooth((u - 0.76) / 0.24));
  const beam = 0.385 - 0.09 * smooth((u - 0.25) / 0.5);
  const start = mix(0.135 * (1 - smooth((u - 0.9) / 0.1)), beam, t);
  const waist = start - 0.077 * t;
  const heel = waist + 0.043 * t;
  const floor = floorTop(x, heel);
  const section = [
    [y + 0.02, start],
    [mix(y, floor, 0.1), mix(start, waist, 0.66)],
    [mix(y, floor, 0.39), waist],
    [mix(y, floor, 0.84), waist - 0.006 * t],
    [floor + 0.003, heel - 0.021 * t],
    [floor, heel],
  ];
  const [h, w] = station(section, v) as [number, number];
  return [x, Math.max(h, floor), s * w];
}

// The upright opening Baku brought. Points match the shoulder, crown and
// undercut landmarks on the outer shell.
const mouth = [
  [-2.121, 0.484, 0.497],
  [-2.137, 0.5277, 0.508],
  [-2.158, 0.549, 0.506],
  [-2.18, 0.557, 0.488],
  [-2.2, 0.558, 0.458],
  [-2.215, 0.556, 0.425],
  [-2.227, 0.551, 0.383],
  [-2.235, 0.54, 0.344],
  [-2.227, 0.4932, 0.327],
  [-2.21, 0.3805, 0.325],
  [-2.197, 0.299, 0.331],
  [-2.183, 0.279, 0.355],
  [-2.163, 0.276, 0.386],
  [-2.141, 0.287, 0.417],
  [-2.123, 0.3265, 0.442],
  [-2.115, 0.4058, 0.471],
];

function inlet(v: number, s: number): V {
  const [x, y, z] = station([mouth[15]!, ...mouth, mouth[0]!, mouth[1]!], (1 + 16 * v) / 18) as V;
  return [x, y, s * z];
}

// Roll the external shoulder around the leading edge and into the throat.
export function intakePoint(u: number, v: number, s: number): V {
  const a = podSurface(0, v, s),
    b = inlet(v, s);
  const before = inlet((v + 0.999) % 1, s),
    after = inlet((v + 0.001) % 1, s);
  const normal = Math.atan2(s * (before[2] - after[2]), after[1] - before[1]);
  const rim = (r: number, dx: number): V => [b[0] + dx, b[1] + r * Math.sin(normal), b[2] + s * r * Math.cos(normal)];
  const back: V = [-1.65, 0.385 + 0.56 * (b[1] - 0.425), s * 0.494 + 0.85 * (b[2] - s * 0.47)];
  const rings = [
    a,
    [mix(a[0], b[0], 0.41), mix(a[1], b[1], 0.13), mix(a[2], b[2], 0.2)],
    rim(0.019, 0.015),
    rim(0.012, 0.003),
    rim(0.006, 0),
    rim(0.001, 0.004),
    rim(0, 0.018),
    [mix(b[0], back[0], 0.22), mix(b[1], back[1], 0.14), mix(b[2], back[2], 0.14)],
    back,
  ];
  const p = station(rings, u) as V;
  if (v > 0.375 && v < 0.75 && u < 0.75) {
    const wall = wallWidth(p[0], p[1]) + 0.002;
    p[2] = s * Math.max(wall, Math.abs(p[2]));
  }
  return p;
}
