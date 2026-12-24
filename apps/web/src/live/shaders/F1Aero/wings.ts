import { endplateWall, footplate, tipWidth } from "./frontEndplate";
import { bell, mix, pi, smooth, table, type V } from "./maths";
import { wingPair } from "./vortexFilaments";

export const span = 1.13;

export const sections = [
  { x: 0.168, y: 0.747, c: 0.26, angle: -0.6, camber: 0.02, thickness: 0.085 },
  { x: 0.4275, y: 0.753, c: 0.104, angle: 24, camber: 0.05, thickness: 0.09 },
  { x: 0.5215, y: 0.8045, c: 0.1165, angle: 33, camber: 0.045, thickness: 0.08 },
];

// Lower and upper edge of the rear endplate at each station.
export const rearEndplate = [
  [0.155, 0.735, 0.79],
  [0.2, 0.67, 0.838],
  [0.25, 0.65, 0.862],
  [0.3, 0.6, 0.874],
  [0.36, 0.36, 0.879],
  [0.45, 0.256, 0.88],
  [0.56, 0.279, 0.88],
  [0.63, 0.302, 0.88],
  [0.68, 0.42, 0.88],
  [0.735, 0.585, 0.878],
];

// Below the wing each endplate sweeps inboard to the diffuser.
// Carbon stays turn inboard below the endplates and seat in the crash
// structure. Rows hold x, height, offset, half-chord and half-thickness.
export const rearStay = [
  [0.4, 0.274, 0.06, 0.055, 0.008],
  [0.44, 0.268, 0.14, 0.06, 0.009],
  [0.48, 0.265, 0.24, 0.066, 0.008],
  [0.51, 0.268, 0.345, 0.07, 0.006],
  [0.514, 0.278, 0.368, 0.07, 0.005],
  [0.514, 0.296, 0.37, 0.07, 0.004],
];
export const rearStayHeight = table(rearStay.map(([, y, z]) => [z!, y!]));

export const endplateBeam = (y: number) => span / 2 + 0.005 - 0.2 * smooth((0.675 - y) / 0.3);
export const spoon = (z: number) => 0.012 * smooth((Math.abs(z) / (span / 2)) ** 1.6);

// The mainplane's leading edge climbs further than its slot towards the tips.
export const tipLift = 2.7;
const topFlap = sections[2]!;
export const pivotX = topFlap.x + topFlap.c * Math.cos((topFlap.angle * pi) / 180);
const pivotY = topFlap.y + topFlap.c * Math.sin((topFlap.angle * pi) / 180) + spoon(span / 2);
export const rearRotation = (opening: number) => (((28 * pi) / 180) * opening) / 100;

export const frontSections = [
  { x: -4.38, y: 0.06, c: 0.165, angle: 3.5, camber: 0.05, thickness: 0.1 },
  { x: -4.228, y: 0.088, c: 0.236, angle: 5.3, camber: 0.022, thickness: 0.08 },
  { x: -4.01, y: 0.124, c: 0.18, angle: 18.5, camber: 0.052, thickness: 0.07 },
];

export const frontHalf = 0.715;
export const frontRotation = (opening: number) => (((18 * pi) / 180) * opening) / 100;

export function cant(z: number, slope: number, t: number) {
  return z + slope * smooth(t) + 0.003 * Math.sin(pi * t);
}

export const sweep = (v: number) => 0.105 * smooth((v - 0.12) / 0.88);

// How far the wing climbs across its span at a local chord position. The leading
// edge rises outboard, then rolls down into the footplate. The top slot runs level.
export function frontRise(v: number, x: number) {
  const nose = 0.036 * smooth((v - 0.2) / 0.62) - 0.046 * smooth((v - 0.82) / 0.18);
  return mix(nose, 0.012 * smooth(v), smooth((x + 4.24) / 0.21));
}

// The top flap's chord swells to a broad hump and tapers into the endplate.
export const flapGrowth = (v: number) => 0.066 * bell((v - 0.55) / 0.25) - 0.018 - 0.06 * smooth((v - 0.72) / 0.28);

export function frontPoint(i: number, t: number, v: number, face: number, s: number, opening = 0): V {
  if (v >= flapTip) opening = 0;
  const [x, y] = foil(i, t, opening, face, frontSections);
  const growth = i === 2 ? flapGrowth(v) * t * t : 0;
  const slope = (frontSections[2]!.angle * pi) / 180 - frontRotation(opening);
  const px = x + sweep(v) + growth * Math.cos(slope),
    py = y + frontRise(v, i === 2 ? frontSections[2]!.x : x) + growth * Math.sin(slope);
  const z = v <= flapTip ? frontHalf * v : mix(frontHalf * flapTip, tipWidth(px, py), (v - flapTip) / (1 - flapTip));
  return [px, py, s * z];
}

export function foil(index: number, t: number, opening: number, side = 0, profiles = sections): V {
  const f = profiles[index]!;
  const angle = (f.angle * pi) / 180;
  const half =
    5 * f.thickness * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
  const h = f.c * (-4 * f.camber * t * (1 - t) + side * half);
  const x = f.x + f.c * t * Math.cos(angle) - h * Math.sin(angle);
  const y = f.y + f.c * t * Math.sin(angle) + h * Math.cos(angle);
  const front = profiles === frontSections;
  const px = front ? frontSections[2]!.x : pivotX,
    py = front ? frontSections[2]!.y : pivotY;
  // Only the top front flap moves. The rear pair turns together.
  const a = front ? (index === 2 ? frontRotation(opening) : 0) : index ? rearRotation(opening) : 0;
  return [
    px + (x - px) * Math.cos(a) + (y - py) * Math.sin(a),
    py - (x - px) * Math.sin(a) + (y - py) * Math.cos(a),
    0,
  ];
}

export function rearPoint(i: number, t: number, z: number, face: number, opening: number): V {
  const [x, y] = foil(i, t, opening, face);
  const rise = spoon(z);
  if (i === 0) return [x, y + rise * (1 + tipLift * (1 - t) ** 2), z];
  // Both blades turn as one rigid assembly about the two outboard bearings.
  const angle = rearRotation(opening);
  return [x + rise * Math.sin(angle), y + rise * Math.cos(angle), z];
}

export const chord = sections.reduce((sum, s) => sum + s.c, 0);

export const flapRoot = 0.155,
  flapTip = 0.91;

// The front tip load leaves in two parts, over the endplate and round the
// footplate. The split is an estimate.
const topShare = 0.6;

export const tipEdges = [
  { share: topShare, at: (u: number) => endplateWall(u, 1, 1) },
  { share: 1 - topShare, at: (u: number) => footplate(u, 1, 1) },
];

// The front wing's horseshoes: six along each edge, with 6 m of wake.
export const tipLines = tipEdges.flatMap(({ share, at }) =>
  Array.from({ length: 6 }, (_, i) => {
    const [x, y, z] = at((i + 0.5) / 6);
    const line = (x: number, z: number): V => [x, y, z];
    return { share: share / 6, right: line(x, z), left: line(x, -z), rightEnd: line(x + 6, z), leftEnd: line(x + 6, -z) };
  }),
);

export const meanSweep = Array.from({ length: 65 }, (_, i) => sweep(i / 64)).reduce((a, b) => a + b) / 65;
export const meanSpoon = Array.from({ length: 65 }, (_, i) => spoon((span / 2) * (i / 64))).reduce((a, b) => a + b) / 65;
export const frontChord = frontSections.reduce((a, b) => a + b.c, 0);
export const foreArea = 2 * frontHalf * frontChord;

export function rearPair(height: number, cl: number) {
  return wingPair(pivotX, height, span, (cl * chord * span) / 2, 0.069, 0.0065, 0.7);
}
