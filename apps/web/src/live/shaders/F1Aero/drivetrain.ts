import { clamp, pi, tau, type V } from "./maths";

/** Height of the tailpipe's axis, on the centreline. */
export const tailpipeY = 0.435;

/** Height of the turbocharger's shaft, on the centreline. */
export const shaftY = 0.425;

// The rules fix the engine's two mounting faces, 480 mm apart.
export const engineFront = -1.148,
  engineRear = engineFront + 0.48;

export const crankY = 0.09,
  rodLength = 0.12;
const throwRadius = 0.0265;

export const camHeight = 0.25,
  camBase = 0.012,
  valveSeat = 0.178;

export const timingModule = camHeight / (8 + 45 + 51 + 23 + Math.sqrt(39 ** 2 - 18 ** 2));
export const camOffset = 18 * timingModule;
export const valveTilt = Math.atan((camOffset - 0.016) / (camHeight - valveSeat));
export const inputTeeth = [15, 18, 21, 23, 25, 27, 29, 30];
export const finalDrive = (36 / 24) * (36 / 12);

/** Height of the gearbox's output shaft, over the input shaft on the crank's axis. */
export const outputY = 0.195;
/** Where the wheels' axis crosses the car in the gearbox, at rest. */
export const diffCentre: V = [-0.02, 0.27, 0];
/** Module of the pair that carries the output up to the differential's pinion. */
export const finalModule = (2 * (diffCentre[1] - outputY)) / (24 + 36);
/** Outer radius of the crown wheel. */
export const crownRadius = 0.103;
export const gearWidth = 0.018,
  gearPitch = 0.038;
/** Front face of each forward gear. */
export const gearFace = (i: number) => -0.46 + gearPitch * i;

/** How far each of the four dog rings has slid towards its gear. */
export function selector(i: number, gear: number) {
  return gear === 2 * i + 1 ? -0.003 : gear === 2 * i + 2 ? 0.003 : 0;
}

export const driveRatio = (gear: number) => inputTeeth[gear - 1]! / (60 - inputTeeth[gear - 1]!);
export const crankX = (pair: number) => -0.872 + 0.101 * (pair - 1);
export const bankAngle = (bank: number) => (bank * pi) / 4;

/** A point on a cylinder bank, `h` up its bores from the crank and `w` towards its exhaust side. */
export const bankPoint = (x: number, s: number, h: number, w = 0): V => [
  x,
  crankY + (h - w) * Math.SQRT1_2,
  s * (h + w) * Math.SQRT1_2,
];

// Shared journals give the two banks alternating 90° and 150° firing intervals.
export function valveLift(angle: number, type: number) {
  const phase = angle - (type === 1 ? 1.5 : 2.5) * pi;
  const distance = 2 * Math.acos(clamp(Math.cos(phase / 2), -1, 1));
  return 0.01 * Math.cos(Math.min(pi / 2, distance * 0.83)) ** 2;
}

export function crankPose(angle: number, pair: number, bank: number) {
  const pin = angle - (pair * tau) / 3;
  const bankAxis = bankAngle(bank),
    relative = pin - bankAxis;
  const tilt = -Math.asin((throwRadius * Math.sin(relative)) / rodLength);
  return {
    pin,
    y: throwRadius * Math.cos(pin),
    z: throwRadius * Math.sin(pin),
    height: throwRadius * Math.cos(relative) + rodLength * Math.cos(tilt),
    tilt: bankAxis + tilt,
    cycle: relative - pair * tau,
  };
}

// The engine's mounts, half of them listed: height, distance from the
// centreline, and the point of the bank whose leg reaches it.
export const chassisMounts = [
  [0.025, 0.27, 0.07, 0.05],
  [0.27, 0.36, 0.23, 0.055],
  [0.44, 0.19, 0.23, -0.055],
] as const;
export const gearboxMounts = [
  [0.025, 0.125, 0.06, 0.07],
  [0.36, 0.265, 0.238, 0],
] as const;
