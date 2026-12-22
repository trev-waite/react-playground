import { clamp, pi, tau } from "./maths";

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

export function selector(i: number, gear: number) {
  return gear === 2 * i + 1 ? -0.003 : gear === 2 * i + 2 ? 0.004 : 0;
}

export const driveRatio = (gear: number) => inputTeeth[gear - 1]! / (60 - inputTeeth[gear - 1]!);
export const crankX = (pair: number) => -0.872 + 0.101 * (pair - 1);
export const bankAngle = (bank: number) => (bank * pi) / 4;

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
