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
  [-2.55, 0.643, 0.063, 0.282, 0],
  [-2.435, 0.645, 0.025, 0.296, 0],
  // The rim is low beside the wheel, then climbs beside the driver's head to carry the halo.
  [-2.23, 0.648, 0.017, 0.313, 0.194],
  [-2.1, 0.646, 0.017, 0.317, 0.21],
  [-1.95, 0.678, 0.0175, 0.3165, 0.23],
  [-1.8, 0.737, 0.018, 0.312, 0.24],
  [-1.66, 0.757, 0.0185, 0.305, 0.239],
  [-1.57, 0.752, 0.0188, 0.2995, 0.218],
  [-1.515, 0.75, 0.019, 0.2975, 0.172],
  [-1.484, 0.75, 0.019, 0.297, 0.105],
];

/** How far along `path`, from 0 to 1, its x reaches `x`. */
export function whereX(path: number[][], x: number, lo = 0) {
  let hi = path.length - 1;
  for (let i = 0; i < 13; i++) {
    const t = (lo + hi) / 2;
    if (station(path, t / (path.length - 1))[0]! < x) lo = t;
    else hi = t;
  }
  return hi / (path.length - 1);
}

export const sectionAtX = (path: number[][], x: number, lo = 0) =>
  station(path, whereX(path, x, lo)) as [number, number, number, number, number];

// Invert the tub cross-section to seat the sidepod fillets against the actual wall.
export function wallWidth(x: number, y: number, first = openingStart) {
  const [, top, base, width] = sectionAtX(tub, x, first);
  const mid = mix(base, top, 0.59);
  const h = clamp(Math.abs(y - mid) / (y > mid ? top - mid : mid - base));
  return width * (1 - h ** (2 / 0.78)) ** 0.36;
}

/** The height of the tub's upper skin at `x`, by its distance from the centreline. */
export function tubShoulder(x: number, z: number) {
  const [, top, base, width] = sectionAtX(tub, x, openingStart);
  return mix(base, top, 0.59 + 0.41 * (1 - clamp(z / width) ** (2 / 0.72)) ** 0.39);
}

// Section of the survival cell. It follows the painted tub to the driver's back,
// then closes on the rear bulkhead that carries the engine. Columns match the tub's.
export const cellStations = [
  ...tub.slice(4, -2),
  [-1.52, 0.735, 0.02, 0.294, 0.17],
  [-1.46, 0.71, 0.024, 0.29, 0],
  [-1.3, 0.672, 0.027, 0.284, 0],
  [-1.146, 0.655, 0.03, 0.276, 0],
];

export const cellWidth = (x: number) => sectionAtX(cellStations, x)[3];

/** A section of the engine cover: x, waist height, rise to the crown, drop to the keel and half-width, then how square it is in height and in width. */
type CoverSection = [number, number, number, number, number, number, number];

// The cover carries on from the tub's last section, so the two read as one skin.
export const engineCover = [
  [-1.484, 0.4503, 0.2997, 0.4313, 0.297, 0.78, 0.72],
  [-1.41, 0.4425, 0.3135, 0.4245, 0.2975, 0.784, 0.74],
  [-1.335, 0.428, 0.352, 0.41, 0.3, 0.794, 0.772],
  [-1.25, 0.426, 0.385, 0.407, 0.3025, 0.804, 0.8],
  [-1.15, 0.42, 0.396, 0.398, 0.3045, 0.81, 0.81],
  [-1.038, 0.409, 0.382, 0.382, 0.304, 0.81, 0.81],
  [-0.695, 0.374, 0.322, 0.322, 0.301, 0.81, 0.81],
  [-0.43, 0.362, 0.278, 0.278, 0.293, 0.81, 0.81],
  [-0.27, 0.36, 0.252, 0.252, 0.28, 0.81, 0.81],
  [-0.17, 0.36, 0.238, 0.238, 0.268, 0.81, 0.81],
] satisfies CoverSection[];

const coverAt = (x: number) => station(engineCover, whereX(engineCover, x)) as CoverSection;

/** Where the cover ends, open round the tailpipe. */
export const coverTail = engineCover.at(-1)![0]!;

export function coverWidth(x: number, y: number) {
  const [, mid, up, down, half, tall, wide] = coverAt(x);
  return half * (1 - clamp(Math.abs(y - mid) / (y > mid ? up : down)) ** (2 / tall)) ** (wide / 2);
}

/** The height of the cover's crown at `x`, by its distance from the centreline. */
export function crownLine(x: number) {
  const [, mid, up, , half, tall, wide] = coverAt(x);
  return (z: number) => mid + up * (1 - clamp(Math.abs(z) / half) ** (2 / wide)) ** (tall / 2);
}

export const coverCrown = (x: number, z: number) => crownLine(x)(z);

// The halo's fairing, from its foot in the chassis shoulder to the centreline: x, height, beam, half-width and half-height.
// Scaled from side and overhead photos of the MCL40 raced from Baku.
const haloRail = [
  [-1.462, 0.622, 0.25, 0.008, 0.01],
  [-1.53, 0.647, 0.255, 0.026, 0.026],
  [-1.6, 0.677, 0.261, 0.037, 0.035],
  [-1.7, 0.707, 0.267, 0.041, 0.037],
  [-1.84, 0.74, 0.27, 0.04, 0.034],
  [-1.99, 0.775, 0.266, 0.039, 0.031],
  [-2.12, 0.802, 0.246, 0.039, 0.03],
  [-2.225, 0.815, 0.203, 0.039, 0.03],
  [-2.297, 0.817, 0.14, 0.039, 0.03],
  [-2.332, 0.815, 0.07, 0.039, 0.03],
  [-2.341, 0.814, 0, 0.039, 0.03],
];
// The far side's first station, so that the two halves meet square to the centreline.
const [acrossX, acrossY, acrossZ, ...acrossSize] = haloRail.at(-2)!;
const haloHoop = [...haloRail, [acrossX!, acrossY!, -acrossZ!, ...acrossSize]];

/** A station of the halo's fairing, from its foot at 0 to the centreline at 1. */
export const haloAt = (u: number) => station(haloHoop, (u * (haloRail.length - 1)) / haloRail.length) as [number, number, number, number, number];

/** The halo's pillar on the centreline, from inside the hoop to inside the chassis: the front edge's x and height, the back edge's, and its half-width. */
export const haloPillar = [
  [-2.366, 0.826, -2.316, 0.796, 0.115],
  [-2.408, 0.806, -2.332, 0.758, 0.058],
  [-2.468, 0.762, -2.378, 0.716, 0.026],
  [-2.534, 0.706, -2.422, 0.68, 0.022],
  [-2.578, 0.662, -2.44, 0.648, 0.024],
  [-2.606, 0.622, -2.444, 0.61, 0.032],
];

// x, shoulder height, undercut height, outer beam, inner edge, downwash channel depth.
export const podStations = [
  [-2.13, 0.607, 0.426, 0.632, 0.324, 0],
  [-1.99, 0.596, 0.362, 0.678, 0.323, 0.006],
  [-1.71, 0.525, 0.284, 0.694, 0.324, 0.034],
  [-1.33, 0.438, 0.224, 0.69, 0.178, 0.05],
  [-1.05, 0.416, 0.208, 0.676, 0.167, 0.05],
  [-0.83, 0.408, 0.206, 0.652, 0.151, 0.042],
  [-0.68, 0.398, 0.212, 0.602, 0.15, 0.03],
  [-0.59, 0.38, 0.224, 0.505, 0.135, 0.018],
  [-0.53, 0.352, 0.236, 0.37, 0.11, 0.01],
  [-0.4, 0.315, 0.226, 0.268, 0.088, 0.004],
  [-0.01, 0.275, 0.18, 0.225, 0.071, 0.002],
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
    [0.74, mix(0.975, 1, join) - (depth / h) * 0.43],
    [0.46, mix(0.944, 0.995, join) - depth / h],
    [0.19, mix(0.974, 0.985, join) - (depth / h) * 0.52],
    [0.025, mix(0.98, 0.9, join)],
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

/** Height of the bed of the channel along the pod's crown, its lowest skin over the radiator. */
export const podBed = (x: number) => podSurface(whereX(podStations, x), 5 / 16, 1)[1];
/** Height of the pod's underside, midway across the radiator. */
export const podKeel = (x: number) => podSurface(whereX(podStations, x), 12.4 / 16, 1)[1];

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

// The opening Baku brought: its outer lip stands upright well behind a shelf
// level with the cockpit rim and a ledge off the tub below. Points match the
// shoulder, crown and undercut landmarks on the outer shell.
const mouth = [
  [-2.262, 0.554, 0.468],
  [-2.262, 0.578, 0.479],
  [-2.27, 0.592, 0.482],
  [-2.295, 0.597, 0.464],
  [-2.335, 0.599, 0.432],
  [-2.38, 0.599, 0.39],
  [-2.42, 0.598, 0.32],
  [-2.45, 0.578, 0.2],
  [-2.44, 0.554, 0.2],
  [-2.41, 0.49, 0.25],
  [-2.415, 0.452, 0.27],
  [-2.41, 0.437, 0.342],
  [-2.385, 0.433, 0.375],
  [-2.335, 0.437, 0.405],
  [-2.28, 0.458, 0.424],
  [-2.26, 0.506, 0.445],
];

function inlet(v: number, s: number): V {
  const [x, y, z] = station([mouth[15]!, ...mouth, mouth[0]!, mouth[1]!], (1 + 16 * v) / 18) as V;
  return [x, y, s * z];
}

/** Where along `intakePoint` the lip's bare carbon starts, and where the duct behind it does. */
export const lipStart = 0.5,
  ductStart = 0.8;

// Roll the shoulder around the leading edge, across the hollow face outboard
// of the opening, then over the lip and into the duct.
export function intakePoint(u: number, v: number, s: number): V {
  const a = podSurface(0, v, s),
    b = inlet(v, s);
  const before = inlet((v + 0.999) % 1, s),
    after = inlet((v + 0.001) % 1, s);
  const normal = Math.atan2(s * (before[2] - after[2]), after[1] - before[1]);
  const rim = (r: number, dx: number): V => [b[0] + dx, b[1] + r * Math.sin(normal), b[2] + s * r * Math.cos(normal)];
  const back: V = [-1.65, 0.385 + 0.56 * (b[1] - 0.54), s * (0.494 + 0.85 * (Math.max(Math.abs(b[2]), 0.32) - 0.47))];
  const outboard = smooth((Math.abs(a[2]) - 0.5) / 0.11);
  const face = (t: number, rise: number, dx: number, dz: number): V => [
    mix(a[0], b[0], t) + dx * outboard,
    mix(a[1], b[1], rise),
    mix(a[2], b[2], t) + s * dz * outboard,
  ];
  const rings = [
    a,
    face(0.12, 0.05, -0.024, 0.012),
    face(0.34, 0.16, -0.018, 0.016),
    face(0.66, 0.42, 0.048, 0.014),
    rim(0.019, 0.015),
    rim(0.012, 0.003),
    rim(0.006, 0),
    rim(0.001, 0.004),
    rim(0, 0.018),
    [mix(b[0], back[0], 0.22), mix(b[1], back[1], 0.14), mix(b[2], back[2], 0.14)],
    back,
  ];
  const p = station(rings, u) as V;
  if (v > 0.3 && v < 0.75) {
    // The duct covers the return behind the lip where both follow the tub.
    const wall = wallWidth(p[0], p[1]) + mix(0.002, 0.0045 + 0.012 * smooth((p[1] - 0.54) / 0.06), smooth((u - 0.45) / 0.15));
    p[2] = s * Math.max(wall, Math.abs(p[2]));
  }
  return p;
}
