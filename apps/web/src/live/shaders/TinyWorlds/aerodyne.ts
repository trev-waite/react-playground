import { canopy } from "./cockpit";
import { rod, skin, turn } from "./craft";
import { gravity } from "./downpour";
import type { Mesh, XYZ } from "./mesh";
import { materials } from "./rainlight";
import type { Flyer, Pose, RigidBody } from "./scene";

type Station = readonly [z: number, middle: number, half: number, width: number, square: number];
/** A section through a car body: a circle pressed toward a box as `square` grows. */
function section([z, middle, half, width, square]: Station, sides = 24): XYZ[] {
  return Array.from({ length: sides }, (_, i) => {
    const a = (turn * (i + 0.5)) / sides, s = Math.sin(a), c = Math.cos(a);
    const power = 2 / square;
    return [width * Math.sign(s) * Math.abs(s) ** power, middle + half * Math.sign(c) * Math.abs(c) ** power, z];
  });
}
const loft = (m: Mesh, color: number, stations: readonly Station[]) => skin(m, color, stations.map(s => section(s)));

const taxi = 0xd08a16, slate = 0x2a3038, trim = 0x17181a, white = 0xfff0d8, red = 0xff2418;

function hull(m: Mesh, body: number) {
  m.material = materials.paint;
  loft(m, body, [
    [1.16, 0.2, 0.01, 0.2, 2], [1.12, 0.2, 0.06, 0.34, 2.6], [0.94, 0.21, 0.11, 0.43, 3.2], [0.6, 0.23, 0.15, 0.47, 3.6],
    [0.2, 0.25, 0.17, 0.49, 3.8], [-0.35, 0.26, 0.18, 0.5, 3.8], [-0.8, 0.28, 0.17, 0.48, 3.6], [-1.08, 0.3, 0.13, 0.44, 3.2],
    [-1.18, 0.31, 0.07, 0.38, 2.8], [-1.2, 0.31, 0.01, 0.3, 2],
  ]);
  m.material = materials.glass;
  loft(m, 0x0d1418, [
    [0.72, 0.34, 0.02, 0.24, 2.4], [0.48, 0.38, 0.1, 0.35, 2.8], [0.2, 0.42, 0.15, 0.37, 3], [-0.16, 0.43, 0.16, 0.37, 3],
    [-0.52, 0.41, 0.13, 0.35, 2.8], [-0.86, 0.38, 0.05, 0.28, 2.4],
  ]);
  m.material = materials.paint;
  loft(m, body, [[0.1, 0.57, 0.006, 0.2, 2.4], [0.02, 0.575, 0.018, 0.28, 3], [-0.34, 0.575, 0.018, 0.27, 3], [-0.44, 0.55, 0.006, 0.2, 2.4]]);
  for (const s of [-1, 1]) {
    m.material = materials.lamp;
    m.box(s * 0.27, 0.225, 1.085, 0.2, 0.022, 0.08, white);
    m.box(0.21 * s, 0.335, -1.172, 0.36, 0.026, 0.05, red);
    m.material = materials.rubber;
    m.box(s * 0.492, 0.12, -0.05, 0.03, 0.05, 1.3, trim);
    m.box(s * 0.15, 0.15, 1.1, 0.16, 0.035, 0.06, trim);
  }
}

/** Ducted fans tilt at each corner in place of wheels. */
function flying(m: Mesh) {
  hull(m, taxi);
  m.material = materials.lamp;
  m.box(0, 0.6, -0.16, 0.3, 0.075, 0.1, 0xfff0c8);
  for (const s of [-1, 1]) m.box(s * 0.512, 0.13, -0.05, 0.012, 0.016, 1.1, 0x4fe6ff);
  for (const s of [-1, 1]) {
    m.material = materials.rubber;
    for (const z of [0.38, -0.12, -0.6]) m.box(s * 0.489, 0.2, z, 0.014, 0.15, 0.009, trim);
    for (let i = 0; i < 22; i++) m.box(s * 0.497, 0.205 + 0.022 * (i % 2), 0.44 - i * 0.046, 0.014, 0.022, 0.046, trim);
  }
  for (const s of [-1, 1])
    for (const z of [0.7, -0.74]) {
      const x = s * 0.56, y = 0.16;
      m.material = materials.plating;
      const rim = (r: number, h: number): XYZ[] =>
        Array.from({ length: 18 }, (_, i) => [x + r * Math.sin((turn * i) / 18), y + h, z + r * Math.cos((turn * i) / 18)]);
      skin(m, 0x5a5f63, [rim(0.15, -0.07), rim(0.2, -0.05), rim(0.215, 0.02), rim(0.19, 0.08), rim(0.165, 0.06), rim(0.15, -0.07)]);
      m.material = materials.rubber;
      for (let i = 0; i < 6; i++) {
        const a = (turn * i) / 6;
        rod(m, [x, y, z], [x + 0.16 * Math.sin(a), y + 0.01, z + 0.16 * Math.cos(a)], 0.016, trim, 0.01, 4);
      }
      m.material = materials.lamp;
      m.box(x, y - 0.062, z, 0.07, 0.01, 0.07, 0x8fd4ff);
    }
  m.material = materials.rubber;
  m.box(0, 0.07, -0.1, 0.5, 0.03, 1.1, trim);
  m.material = 0;
}

/** The same shell on four tires, for the one left at the curb. */
export function parked(m: Mesh) {
  hull(m, slate);
  for (const s of [-1, 1])
    for (const z of [0.7, -0.74]) {
      m.material = materials.rubber;
      rod(m, [s * 0.36, 0.17, z], [s * 0.5, 0.17, z], 0.17, 0x101112, 0.17, 20);
      m.material = materials.plating;
      rod(m, [s * 0.5, 0.17, z], [s * 0.506, 0.17, z], 0.105, 0x8b8f92, 0.1, 14);
    }
  m.material = 0;
}

const loop = { x: 6.9, z: 1.8, radius: 5.6 };
/** Model units each second: 29 km/h, unhurried for something that flies. */
const pace = 4;
/** Sideways pull in a level turn needs this much lean, whatever the craft weighs. */
export const lean = (speed: number, radius: number) => Math.atan(speed ** 2 / (radius * gravity));

export function circuit(seconds: number): Pose {
  const a = (seconds * pace) / loop.radius;
  const s = Math.sin(a), c = Math.cos(a);
  return {
    x: loop.x + loop.radius * s,
    z: loop.z + loop.radius * c,
    heading: a + Math.PI / 2,
    altitude: 9.6 - 2.5 * c,
    bank: -lean(pace, loop.radius),
    pitch: -Math.atan((2.5 * s) / loop.radius),
  };
}

const smooth = (v: number) => {
  const t = Math.min(1, Math.max(0, v));
  return t * t * (3 - 2 * t);
};
/** Low over the street, and up and over the blocks. */
function clearance(x: number, z: number) {
  let floor = 2.1;
  for (const [cx, cz, w, d, top] of [[-5.8, -5.1, 5.3, 5.1, 18.6], [6.8, -5.3, 4.3, 4.9, 11.5]] as const) {
    const away = Math.hypot(Math.max(0, Math.abs(x - cx) - w), Math.max(0, Math.abs(z - cz) - d));
    floor = Math.max(floor, 2.1 + (top - 2.1) * smooth(1 - away / 3.4));
  }
  const beyond = Math.max(z - 9.5, -10.5 - z, 0);
  return Math.max(floor, 2.1 + 10 * smooth(beyond / 4));
}

export const aerodyne: RigidBody & { pilot: Flyer } = {
  build: flying,
  pose: circuit,
  pilot: {
    kind: "skiff",
    color: "#8fe4e0",
    cockpit: canopy,
    cruise: 6.2,
    airspace: { start: [9.5, 7.6, 14.5], toward: [-3.2, 5.4, 0], radius: 29, ceiling: 24, floor: clearance },
  },
};
