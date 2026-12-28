import { floorTop } from "./floor";
import { clamp, mix, pi, smooth, table, type V } from "./maths";

export type Surface = (u: number, v: number) => V;

// Fair a set of longitudinal stations with a Catmull-Rom spline.
export function station(path: number[][], u: number) {
  const t = u * (path.length - 1),
    i = Math.min(path.length - 2, Math.floor(t));
  return path[i]!.map((_, k) => fair(path, i, t - i, k));
}
function fair(path: number[][], i: number, f: number, k: number) {
  const a = path[i && i - 1]![k]!,
    b = path[i]![k]!,
    c = path[i + 1]![k]!,
    d = path[Math.min(i + 2, path.length - 1)]![k]!;
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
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
function whereX(path: number[][], x: number, lo = 0) {
  let hi = path.length - 1;
  for (let i = 0; i < 20; i++) {
    const t = (lo + hi) / 2,
      k = Math.min(path.length - 2, Math.floor(t));
    if (fair(path, k, t - k, 0) < x) lo = t;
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
  [-1.41, 0.4425, 0.304, 0.4245, 0.2975, 0.784, 0.74],
  [-1.335, 0.428, 0.312, 0.41, 0.3, 0.794, 0.772],
  [-1.25, 0.426, 0.308, 0.407, 0.3025, 0.804, 0.8],
  [-1.15, 0.42, 0.307, 0.398, 0.3045, 0.81, 0.81],
  [-1.038, 0.409, 0.306, 0.382, 0.304, 0.81, 0.81],
  [-0.92, 0.397, 0.29, 0.362, 0.3035, 0.81, 0.81],
  [-0.8, 0.386, 0.252, 0.342, 0.303, 0.81, 0.81],
  [-0.7, 0.375, 0.217, 0.322, 0.301, 0.81, 0.81],
  [-0.6, 0.368, 0.196, 0.305, 0.299, 0.81, 0.81],
  [-0.43, 0.362, 0.172, 0.278, 0.29, 0.81, 0.81],
  [-0.27, 0.36, 0.155, 0.252, 0.268, 0.81, 0.81],
  [-0.17, 0.36, 0.145, 0.238, 0.246, 0.81, 0.81],
  [-0.08, 0.36, 0.137, 0.23, 0.233, 0.81, 0.81],
] satisfies CoverSection[];

/** Keeps the last answer: a grid asks for the same x along a whole row. */
function lastOf<T>(at: (x: number) => T) {
  let seen = NaN,
    value: T;
  return (x: number) => {
    if (x !== seen) {
      value = at(x);
      seen = x;
    }
    return value;
  };
}

const coverAt = lastOf(x => station(engineCover, whereX(engineCover, x)) as CoverSection);

/** Where the cover ends, open round the tailpipe. */
export const coverTail = engineCover.at(-1)![0]!;

export function coverWidth(x: number, y: number) {
  const [, mid, up, down, half, tall, wide] = coverAt(x);
  return half * (1 - clamp(Math.abs(y - mid) / (y > mid ? up : down)) ** (2 / tall)) ** (wide / 2);
}

/** Each bank's louvres: how many, where the first starts, their spacing, and the height they run between. */
export const louvres = { count: 4, ahead: -1.476, pitch: 0.0865, foot: 0.47, top: (x: number) => mix(0.537, 0.639, smooth((x + 1.45) / 0.5)) };
/** The camera's wing section, laid across the car above the airbox. */
export const cameraBar = { front: -1.456, back: -1.268, height: 1.05, reach: 0.135 };
/** The small blade over the airbox's shoulder, front to back and out to its free tip. */
export function shoulderBlade(u: number, v: number): V {
  const chord = mix(0.105, 0.062, smooth((v - 0.2) / 0.8));
  return [-1.268 + 0.03 * v + chord * u, 0.957 - 0.03 * (1 - smooth(v / 0.45)) + 0.003 * v, mix(0.07, 0.172, v)];
}

const crownOf = ([, mid, up, , half, tall, wide]: CoverSection, z: number) =>
  mid + up * (1 - clamp(Math.abs(z) / half) ** (2 / wide)) ** (tall / 2);
export const coverCrown = (x: number, z: number) => crownOf(coverAt(x), z);

// The airbox and the spine that runs back from it: x, crown, half-width, and the drop from the crown to the widest point.
// Scaled from side photos of the MCL40 raced from Baku.
const spine = [
  [-1.5, 0.965, 0.12, 0.14],
  [-1.42, 0.967, 0.122, 0.136],
  [-1.3, 0.967, 0.123, 0.13],
  [-1.15, 0.966, 0.124, 0.131],
  [-1.04, 0.96, 0.123, 0.132],
  [-0.945, 0.937, 0.124, 0.136],
  [-0.79, 0.879, 0.128, 0.15],
  [-0.62, 0.791, 0.124, 0.17],
  [-0.454, 0.706, 0.118, 0.17],
  [-0.358, 0.663, 0.118, 0.16],
  [-0.26, 0.616, 0.13, 0.12],
  [-0.17, 0.555, 0.165, 0.08],
  [-0.08, 0.4975, 0.16, 0.06],
];

/** Where the airbox's underside meets the deck, at the back of the opening beneath it. */
export const airboxFoot = -1.318;
/** Where that opening starts to round off, the height of the deck in it, and the height at which deck and airbox meet. */
export const footStart = -1.365,
  deck = 0.738,
  meet = 0.767;

/** The airbox and spine at `x`: crown, half-width, and the height where they are widest. */
export const spineAt = lastOf(x => {
  const [, crown, half, depth] = sectionAtX(spine, x);
  return [crown, half, crown - depth] as const;
});

// At its tail the cover wraps two round cooling exits and dips to the pipe between them. Photos from behind the car in
// Baku give the exits' centres and size. The outline runs from the crown down the driver's left.
const exitZ = 0.143,
  exitY = 0.425,
  exitRadius = 0.072,
  tailCrown = 0.4975;
const pinch = (x: number) => smooth((x + 0.42) / 0.34);
const tailTop = (z: number) => {
  const saddle = tailCrown - 0.022 * smooth(z / 0.075),
    round = exitY + Math.sqrt(Math.max(0, exitRadius ** 2 - (z - exitZ) ** 2)),
    over = (round - saddle) / 2;
  return saddle + over + Math.hypot(over, 0.004);
};
const [tailY, tailZ] = (() => {
  const points: [number, number][] = Array.from({ length: 31 }, (_, i) => [tailTop((exitZ * i) / 30), (exitZ * i) / 30]);
  for (let i = 1; i <= 16; i++) {
    const turn = (pi / 2) * (i / 16);
    points.push([exitY + (points[30]![0] - exitY) * Math.cos(turn), exitZ + exitRadius * Math.sin(turn)]);
  }
  points.push([0.36, exitZ + exitRadius]);
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
  const row = (k: 0 | 1) => table(points.map((p, i): [number, number] => [along[i]! / along.at(-1)!, p[k]]));
  return [row(0), row(1)];
})();

/** The height of the cover at `x`, its spine included, by its distance from the centreline. */
export function crownLine(x: number) {
  const [crown, half, waist] = spineAt(x);
  const section = coverAt(x),
    tail = pinch(x),
    ridge = Math.max(crown, section[1] + section[2]) - tailCrown;
  return (z: number) => {
    const height = Math.max(crownOf(section, z), Math.abs(z) < half ? waist + (crown - waist) * Math.sqrt(1 - (z / half) ** 2) : 0);
    return tail ? mix(height, tailTop(Math.min(Math.abs(z), exitZ + exitRadius)) + ridge * (1 - smooth(Math.abs(z) / 0.15)), tail) : height;
  };
}

/**
 * The cover's skin at `x`, its angle turning from the driver's right over the top. The spine's walls flare into the shoulders
 * in one surface. `cap` cuts the spine off at a height, for the deck under the airbox.
 */
export function coverSkin(x: number, angle: number, cap?: number): V {
  const [, mid, up, down, half, tall, wide] = coverAt(x);
  const round = (n: number, power: number) => Math.sign(n) * Math.abs(n) ** power;
  const z = half * round(Math.cos(angle), wide),
    rise = Math.sin(angle);
  const y = (rise > 0 ? up : down) * round(rise, tall);
  const tail = pinch(x);
  if (y <= 0) return [x, mid + y, z * mix(1, (exitZ + exitRadius) / half, tail)];
  // Where a ray from the waist through this point leaves the spine.
  const reach = Math.hypot(y, z),
    a = Math.abs(z) / reach,
    b = y / reach;
  const [crown, wall, middle] = spineAt(x);
  const drop = crown - middle,
    waist = middle - mid;
  let spineReach = a > 1e-6 ? wall / a : Infinity;
  if (spineReach * b > waist) {
    const p = (a / wall) ** 2 + (b / drop) ** 2,
      q = (b * waist) / drop ** 2;
    spineReach = (q + Math.sqrt(Math.max(0, q * q - p * ((waist / drop) ** 2 - 1)))) / p;
  }
  // The walls stand straight behind the opening, where they meet the airbox, and flare wider from there.
  const blend = mix(0.1, 0.16, smooth((x - airboxFoot) / 0.2)),
    near = Math.max(0, 1 - Math.abs(reach - spineReach) / blend);
  let out = Math.max(reach, spineReach) + (blend / 6) * near ** 3 * smooth((x + 1.47) / 0.1);
  if (cap !== undefined) {
    // The cut's edge is rounded.
    const flat = (cap - mid) / b,
      edge = Math.max(0, 1 - Math.abs(out - flat) / 0.012);
    out = Math.max(reach, Math.min(out, flat) - 0.002 * edge ** 3);
  }
  const p: V = [x, mid + b * out, Math.sign(z) * a * out];
  if (tail) {
    const at = Math.min(1, Math.abs(angle / (pi / 2) - 1)) ** 0.68;
    const ridge = (Math.max(crown, mid + up) - tailCrown) * (1 - smooth(at / 0.45));
    p[1] = mix(p[1], tailY(at) + ridge, tail);
    p[2] = mix(p[2], Math.sign(z) * tailZ(at), tail);
  }
  return p;
}

/** Half the width of the cover's skin at `y`, with the flare of the spine's walls. */
export function flaredWidth(x: number, y: number) {
  let low = 0,
    high = Math.PI / 2;
  for (let i = 0; i < 20; i++) {
    const angle = (low + high) / 2;
    if (coverSkin(x, angle)[1] < y) low = angle;
    else high = angle;
  }
  return coverSkin(x, low)[2];
}

/** The raised edge ahead of a cooling exit, front to back and foot to top. */
export function gillEdge(u: number, v: number): V {
  const x = mix(-0.58, -0.262, u) - 0.02 * v,
    y = mix(0.362, 0.5, v);
  return [x, y, flaredWidth(x, y) + 0.001 + 0.046 * smooth(u) * smooth(v / 0.45) * (1 - v ** 4)];
}

// The halo's fairing, from its foot in the chassis shoulder to the centreline: x, height, beam, half-width and half-height.
// Scaled from side and overhead photos of the MCL40 raced from Baku.
const haloRail = [
  [-1.462, 0.622, 0.25, 0.008, 0.01],
  [-1.53, 0.647, 0.255, 0.026, 0.026],
  [-1.6, 0.677, 0.261, 0.037, 0.035],
  [-1.7, 0.707, 0.267, 0.041, 0.037],
  [-1.84, 0.74, 0.27, 0.04, 0.034],
  [-1.99, 0.775, 0.266, 0.039, 0.031],
  [-2.12, 0.799, 0.246, 0.039, 0.03],
  [-2.225, 0.811, 0.203, 0.039, 0.03],
  [-2.297, 0.819, 0.14, 0.039, 0.03],
  [-2.332, 0.8225, 0.07, 0.039, 0.03],
  [-2.341, 0.8235, 0, 0.039, 0.03],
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

/** The mirror's inboard stay, from above the duct out to the housing. Rows hold x, height, offset, half-chord and half-thickness. */
export const mirrorStay = [
  [-2.12, 0.629, 0.372, 0.024, 0.008],
  [-2.15, 0.648, 0.41, 0.023, 0.007],
  [-2.185, 0.656, 0.462, 0.022, 0.007],
  [-2.215, 0.662, 0.487, 0.022, 0.009],
  [-2.232, 0.682, 0.499, 0.022, 0.012],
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
