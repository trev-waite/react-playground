import { endplateWall, footplate, tipWidth } from "./frontEndplate";
import { bell, clamp, mix, pi, smooth, table, type V } from "./maths";
import { wingPair } from "./vortexFilaments";

export const span = 1.13;

// The mean section. `rearRise` gives each station across the span its height from here.
export const sections = [
  { x: 0.168, y: 0.766, c: 0.243, angle: -1.5, camber: 0.025, thickness: 0.085 },
  { x: 0.4103, y: 0.7692, c: 0.135, angle: 12.6, camber: 0.055, thickness: 0.085 },
  { x: 0.541, y: 0.808, c: 0.102, angle: 40.2, camber: 0.045, thickness: 0.075 },
];

// Lower and upper edge of the rear endplate at each station.
export const rearEndplate = [
  [0.155, 0.72, 0.83],
  [0.163, 0.698, 0.852],
  [0.18, 0.682, 0.868],
  [0.205, 0.668, 0.877],
  [0.25, 0.638, 0.88],
  [0.285, 0.602, 0.88],
  [0.315, 0.545, 0.88],
  [0.34, 0.44, 0.88],
  [0.36, 0.35, 0.88],
  [0.378, 0.29, 0.88],
  [0.395, 0.264, 0.88],
  [0.412, 0.256, 0.88],
  [0.45, 0.272, 0.88],
  [0.5, 0.288, 0.88],
  [0.55, 0.275, 0.88],
  [0.585, 0.256, 0.88],
  [0.605, 0.3, 0.88],
  [0.625, 0.38, 0.88],
  [0.65, 0.46, 0.88],
  [0.675, 0.53, 0.88],
  [0.7, 0.59, 0.88],
  [0.72, 0.64, 0.879],
  [0.735, 0.68, 0.878],
];
/** Where the plate's lower edge turns down to its foot. */
export const plateFoot = 8;

// Below the wing each endplate sweeps inboard to the diffuser.
// Carbon stays turn inboard below the endplates and seat in the crash
// structure. Rows hold x, height, offset, half-chord and half-thickness.
export const rearStay = [
  [0.4, 0.322, 0.06, 0.055, 0.008],
  [0.44, 0.317, 0.14, 0.06, 0.009],
  [0.48, 0.315, 0.24, 0.066, 0.008],
  [0.51, 0.315, 0.345, 0.07, 0.006],
  [0.514, 0.32, 0.368, 0.07, 0.005],
  [0.514, 0.334, 0.37, 0.07, 0.004],
];
/** How steeply they rise towards their trailing edges. */
export const stayRise = 0.26;
export const rearStayHeight = table(rearStay.map(([, y, z]) => [z!, y!]));

export function endplateBeam(y: number) {
  const t = clamp((0.69 - y) / 0.33);
  return span / 2 + 0.005 - 0.2 * t ** 3 * (6 * t * t - 15 * t + 10);
}

const endOf = ({ x, y, c, angle }: (typeof sections)[number]) =>
  [x + c * Math.cos((angle * pi) / 180), y + c * Math.sin((angle * pi) / 180)] as const;
/** The rear wing's trailing edge with its flaps shut. */
export const [wingEnd] = endOf(sections[2]!);

// The bolt the two rear flaps turn about, by the slot between them. FIA C3.11.6 wants it behind the middle of the pair.
const boltX = 0.528,
  boltY = 0.865;
export const flapBolt = [boltX, boltY] as const;
/** Outboard of here the blades are fixed, and carry the bolts. */
export const rearFlapEnd = 0.5325;
// Reports say just under 180°. Drawings of the open wing show a shallow arch, nearly level at its ends.
const turnOver = 165;
export const rearRotation = (opening: number) => (((turnOver * pi) / 180) * opening) / 100;

/** Turns a point with the rear flaps. The link drives their front edge down and back while their trailing edge comes up and forwards, and they end upside down. */
export function rearTurn(x: number, y: number, opening: number): [number, number] {
  const a = rearRotation(opening),
    dx = x - boltX,
    dy = y - boltY;
  return [boltX + dx * Math.cos(a) - dy * Math.sin(a), boltY + dx * Math.sin(a) + dy * Math.cos(a)];
}

// Turned over, the top flap leads and each blade runs back to front, bent the other way.
const turned = [
  sections[0]!,
  ...[sections[2]!, sections[1]!].map(f => {
    const [x, y] = rearTurn(...endOf(f), 100);
    return { ...f, x, y, angle: f.angle + turnOver - 180, camber: -f.camber };
  }),
];
/** The rear wing's mean sections in the order the air meets them. */
export const rearSections = (open: boolean) => (open ? turned : sections);

/** How far the wing stands over its mean section. It sags in the middle, but its trailing edge runs straight across the car. */
export const rearRise = (x: number, z: number) =>
  0.057 * ((z / (span / 2)) ** 2 - 1 / 3) * (1 - clamp((x - 0.42) / (wingEnd - 0.42)) ** 3);

/** The same for the air beside an open wing: turning the flaps over turns their sag into an arch. */
export function rearLift(x: number, z: number, opening: number) {
  const sag = rearRise(x, z);
  if (!opening || x < 0.41) return sag;
  const arch = Math.cos(rearRotation(100)) * rearRise(2 * boltX - x, z) * (1 - smooth((x - 0.7) / 0.4));
  const turnedLift = mix(rearRise(0.41, z), arch, smooth((x - 0.41) / 0.05));
  return mix(sag, turnedLift, opening / 100);
}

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
  // Only the top front flap moves here. The rear pair turns as one, in `rearPoint`.
  if (profiles !== frontSections) return [x, y, 0];
  const { x: px, y: py } = frontSections[2]!;
  const a = index === 2 ? frontRotation(opening) : 0;
  return [
    px + (x - px) * Math.cos(a) + (y - py) * Math.sin(a),
    py - (x - px) * Math.sin(a) + (y - py) * Math.cos(a),
    0,
  ];
}

export function rearPoint(i: number, t: number, z: number, face: number, opening: number): V {
  const [x, y] = foil(i, t, 0, face);
  return [...rearTurn(x, y + rearRise(x, z), i && Math.abs(z) <= rearFlapEnd ? opening : 0), z];
}

/** A point on the rear wing with its blades numbered, and run along, in the order the air meets them. */
export const rearBlade = (i: number, t: number, z: number, face: number, open: boolean) =>
  open && i ? rearPoint(3 - i, 1 - t, z, -face, 100) : rearPoint(i, t, z, face, 0);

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
export const frontChord = frontSections.reduce((a, b) => a + b.c, 0);
export const foreArea = 2 * frontHalf * frontChord;

export function rearPair(height: number, cl: number) {
  return wingPair(wingEnd, height, span, (cl * chord * span) / 2, 0.069, 0.0065, 0.7);
}
