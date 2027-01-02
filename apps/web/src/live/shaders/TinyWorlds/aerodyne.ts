import { canopy } from "./cockpit";
import { rod, skin, stroke, turn } from "./craft";
import { gravity } from "./downpour";
import type { Mesh, XYZ } from "./mesh";
import { materials } from "./materials";
import { occupied } from "./metropolis";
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

const taxi = 0xb9791a, slate = 0x2a3038, trim = 0x17181a, white = 0xfff0d8, red = 0xff2418;

/** What the windows show: seats, a dash with its screens lit, and whoever is driving. */
function cabin(m: Mesh) {
  const { rubber, cloth, lamp } = materials;
  m.material = rubber;
  m.box(0, 0.385, -0.12, 0.64, 0.012, 1.1, 0x15181a);
  m.box(0, 0.39, 0.33, 0.6, 0.05, 0.1, 0x1b1f22);
  m.material = cloth;
  for (const [x, z] of [[-0.16, -0.06], [0.16, -0.06], [-0.16, -0.5], [0.16, -0.5]] as const) {
    m.box(x, 0.395, z + 0.05, 0.2, 0.035, 0.2, 0x5a2f22);
    m.box(x, 0.4, z - 0.06, 0.2, 0.12, 0.04, 0x6a3828);
    m.oval(x, 0.535, z - 0.06, 0.05, 0.022, 0.02, 0x4a271c, 10, 5);
  }
  m.oval(-0.16, 0.455, -0.02, 0.085, 0.07, 0.05, 0x2b3a44, 14, 8);
  m.oval(-0.16, 0.535, -0.01, 0.03, 0.036, 0.034, 0xb98468, 14, 9);
  m.oval(-0.16, 0.553, -0.016, 0.034, 0.022, 0.036, 0x1a1c20, 14, 7);
  for (const s of [-1, 1]) rod(m, [-0.16 + s * 0.07, 0.46, 0], [-0.16 + s * 0.05, 0.445, 0.22], 0.02, 0x2b3a44, 0.014, 8);
  m.material = lamp;
  m.intensity = 0.5;
  m.box(-0.14, 0.442, 0.3, 0.14, 0.028, 0.006, 0x59e0ff);
  m.box(0.06, 0.442, 0.3, 0.09, 0.028, 0.006, 0xff9a3a);
  m.box(0, 0.553, -0.2, 0.3, 0.005, 0.02, 0xffc890);
  m.intensity = 1;
}

function hull(m: Mesh, body: number) {
  m.material = materials.lacquer;
  loft(m, body, [
    [1.16, 0.205, 0.01, 0.3, 3], [1.145, 0.205, 0.07, 0.4, 4], [1.1, 0.21, 0.1, 0.44, 4.6], [0.94, 0.22, 0.122, 0.465, 5], [0.62, 0.235, 0.15, 0.48, 5],
    [0.5, 0.242, 0.162, 0.486, 5], [0.2, 0.25, 0.17, 0.49, 5], [-0.35, 0.255, 0.175, 0.5, 5], [-0.8, 0.26, 0.17, 0.49, 5], [-1.08, 0.265, 0.15, 0.468, 4.6],
    [-1.16, 0.27, 0.115, 0.44, 4], [-1.2, 0.27, 0.01, 0.34, 3],
  ]);
  cabin(m);
  const glasshouse: readonly Station[] = [
    [0.72, 0.34, 0.02, 0.24, 2.4], [0.48, 0.38, 0.1, 0.35, 2.8], [0.2, 0.42, 0.15, 0.37, 3], [-0.16, 0.43, 0.16, 0.37, 3],
    [-0.52, 0.41, 0.13, 0.35, 2.8], [-0.86, 0.38, 0.05, 0.28, 2.4],
  ];
  m.material = materials.tint;
  loft(m, 0x1b262b, glasshouse);
  // One frame holds the glass: a rail each side from the bonnet over the roof to the tail, and hoops between them.
  m.material = materials.lacquer;
  const on = ([z, middle, half, width, square]: Station, a: number): XYZ => {
    const q = Math.sin(a), c = Math.cos(a), power = 2 / square;
    return [1.01 * width * Math.sign(q) * Math.abs(q) ** power, middle + 1.02 * half * Math.sign(c) * Math.abs(c) ** power, z];
  };
  const between = (z: number): Station => {
    const k = glasshouse.findIndex((station, i) => i > 0 && station[0] <= z), [a, b] = [glasshouse[k - 1]!, glasshouse[k]!], t = (a[0] - z) / (a[0] - b[0]);
    return [z, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, a[4] + (b[4] - a[4]) * t];
  };
  const lengths = Array.from({ length: 15 }, (_, i) => 0.7 - i * 0.11);
  for (const s of [-1, 1]) {
    stroke(m, lengths.map(z => on(between(z), s * 0.72)), 0.0135, body, 8);
    stroke(m, lengths.map(z => on(between(z), s * 1.55)), 0.011, body, 8);
  }
  for (const [z, lean] of [[0.14, 0.05], [-0.16, 0], [-0.46, -0.05]] as const) for (const s of [-1, 1]) stroke(m, [0.72, 0.95, 1.2, 1.55].map(a => on(between(z + lean * (a - 0.72)), s * a)), 0.0125, body, 8);
  loft(m, body, [[0.12, 0.568, 0.006, 0.22, 2.4], [0.04, 0.573, 0.019, 0.3, 3], [-0.36, 0.573, 0.019, 0.29, 3], [-0.46, 0.55, 0.006, 0.22, 2.4]]);
  for (const s of [-1, 1]) {
    m.material = materials.lamp;
    m.box(s * 0.27, 0.225, 1.085, 0.2, 0.022, 0.08, white);
    m.box(0.21 * s, 0.335, -1.166, 0.36, 0.009, 0.05, red);
    m.material = materials.rubber;
    m.box(s * 0.492, 0.12, -0.05, 0.03, 0.05, 1.3, trim);
    m.box(s * 0.15, 0.15, 1.1, 0.16, 0.035, 0.06, trim);
  }
}

/** One of the two letters' worth of strokes on the roof sign, in a unit square. */
const letters = {
  T: [[[0, 1], [1, 1]], [[0.5, 1], [0.5, 0]]], A: [[[0, 0], [0.5, 1], [1, 0]], [[0.2, 0.36], [0.8, 0.36]]],
  X: [[[0, 0], [1, 1]], [[0, 1], [1, 0]]], I: [[[0.5, 0], [0.5, 1]]],
} as const;

/** Ducted fans tilt at each corner in place of wheels. */
function flying(m: Mesh) {
  const { lacquer, lamp, rubber, plating, carbon } = materials;
  hull(m, taxi);
  // The sign: a white box with its word on both faces.
  m.material = lamp;
  m.intensity = 0.34;
  loft(m, 0xfff3dc, [[-0.05, 0.645, 0.004, 0.17, 5], [-0.06, 0.645, 0.045, 0.185, 5], [-0.16, 0.645, 0.045, 0.185, 5], [-0.17, 0.645, 0.004, 0.17, 5]]);
  m.intensity = 1;
  m.material = rubber;
  for (const s of [-1, 1]) for (const [i, c] of (["T", "A", "X", "I"] as const).entries()) for (const line of letters[c]) {
    const at = ([u, v]: readonly [number, number]): XYZ => [s * (-0.125 + i * 0.068 + u * 0.046), 0.617 + v * 0.056, s > 0 ? -0.047 : -0.173];
    for (let k = 1; k < line.length; k++) rod(m, at(line[k - 1]!), at(line[k]!), 0.0052, trim, 0.0052, 5);
  }
  m.box(0, 0.586, -0.11, 0.26, 0.016, 0.07, trim);
  for (const s of [-1, 1]) {
    const out = (z: number) => 0.497 - 0.02 * Math.abs(z + 0.1) ** 2;
    // Doors: two a side, each with its seams, handle and a deep sill. Checkers run under the windows.
    m.material = rubber;
    for (const z of [0.42, -0.1, -0.62]) m.box(s * out(z), 0.13, z, 0.007, 0.24, 0.0065, trim);
    for (const y of [0.13, 0.366]) m.box(s * 0.494, y, -0.1, 0.007, 0.0065, 1.04, trim);
    for (const z of [0, -0.52]) m.box(s * 0.502, 0.318, z, 0.014, 0.012, 0.075, trim);
    for (let i = 0; i < 26; i++) m.box(s * (out(0.5 - i * 0.046) + 0.001), 0.235 + 0.021 * (i % 2), 0.5 - i * 0.046, 0.005, 0.021, 0.046, trim);
    m.material = plating;
    m.box(s * 0.5, 0.098, -0.1, 0.05, 0.035, 1.12, 0x5a6063);
    m.material = lamp;
    m.intensity = 0.7;
    m.box(s * 0.526, 0.112, -0.1, 0.005, 0.008, 1.08, 0x4fe6ff);
    m.intensity = 1;
    // Headlamps in two tiers under a brow, and stacked tail lamps.
    m.material = rubber;
    m.box(s * 0.3, 0.178, 1.07, 0.22, 0.086, 0.06, 0x0b0c0d);
    m.material = plating;
    for (const x of [0.235, 0.3, 0.365]) rod(m, [s * x, 0.228, 1.085], [s * x, 0.228, 1.106], 0.026, 0xaab0b2, 0.028, 14);
    m.material = lamp;
    for (const x of [0.235, 0.3, 0.365]) m.oval(s * x, 0.228, 1.104, 0.02, 0.02, 0.008, white, 12, 6);
    m.box(s * 0.3, 0.186, 1.1, 0.19, 0.008, 0.01, 0xff9a2a);
    for (const [y, hue] of [[0.3, red], [0.272, red], [0.244, 0xff9a2a]] as const) {
      m.material = rubber;
      m.box(s * 0.33, y - 0.005, -1.176, 0.186, 0.026, 0.03, 0x0b0c0d);
      m.material = lamp;
      for (let i = 0; i < 6; i++) m.box(s * (0.262 + i * 0.0272), y, -1.1805, 0.0235, 0.015, 0.026, hue);
    }
    // Mirrors on stalks.
    m.material = rubber;
    rod(m, [s * 0.4, 0.4, 0.36], [s * 0.5, 0.425, 0.35], 0.007, trim, 0.006, 5);
    m.material = lacquer;
    m.oval(s * 0.53, 0.425, 0.345, 0.04, 0.026, 0.026, taxi, 12, 7);
  }
  // Grille, bumpers, plate, and a strip of roof rails.
  m.material = rubber;
  m.box(0, 0.178, 1.1, 0.36, 0.08, 0.03, 0x0b0c0d);
  m.material = plating;
  for (let i = 0; i < 5; i++) m.box(0, 0.186 + i * 0.015, 1.118, 0.34, 0.005, 0.008, 0x9aa0a3);
  m.box(0, 0.118, 1.085, 0.66, 0.042, 0.12, 0x6d7477);
  m.box(0, 0.17, -1.155, 0.66, 0.045, 0.1, 0x6d7477);
  for (const s of [-1, 1]) rod(m, [s * 0.27, 0.6, 0.02], [s * 0.27, 0.6, -0.34], 0.007, 0x6d7477, 0.007, 6);
  m.material = materials.cloth;
  m.box(0, 0.23, -1.186, 0.19, 0.06, 0.01, 0xe2ddcc);
  // Its belly: a keel between two long vents, with lamps along them.
  m.material = carbon;
  m.box(0, 0.07, -0.1, 0.62, 0.03, 1.5, trim);
  m.material = plating;
  m.box(0, 0.05, -0.1, 0.16, 0.026, 1.3, 0x4a5054);
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) m.box(s * 0.2, 0.058, -0.56 + i * 0.115, 0.13, 0.014, 0.05, 0x33383b);
  m.material = lamp;
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) m.box(s * 0.1, 0.052, -0.5 + i * 0.27, 0.02, 0.01, 0.09, 0x8fd4ff);
  for (const s of [-1, 1])
    for (const z of [0.7, -0.74]) {
      // Each fan: a cowl with a lip, a stator, seven blades, and the burner lit beneath.
      const x = s * 0.62, y = 0.17;
      const rim = (r: number, h: number): XYZ[] => Array.from({ length: 28 }, (_, i) => [x + r * Math.sin((turn * i) / 28), y + h, z + r * Math.cos((turn * i) / 28)]);
      m.material = lacquer;
      skin(m, taxi, [rim(0.168, -0.092), rim(0.196, -0.08), rim(0.214, -0.02), rim(0.212, 0.04), rim(0.196, 0.072)]);
      m.material = plating;
      skin(m, 0x8f9699, [rim(0.196, 0.072), rim(0.186, 0.084), rim(0.174, 0.074), rim(0.168, 0.03), rim(0.166, -0.092)]);
      skin(m, trim, [rim(0.215, -0.006), rim(0.2165, -0.004), rim(0.2165, 0.01), rim(0.215, 0.012)]);
      // A pylon carries each fan: a faired arm in body color over the joint it tilts on.
      m.material = carbon;
      rod(m, [s * 0.4, y + 0.005, z], [s * 0.47, y + 0.005, z], 0.058, 0x1c1f21, 0.05, 16);
      m.material = lacquer;
      skin(m, taxi, [[0.34, 0.036, 0.15], [0.4, 0.03, 0.115], [0.44, 0.026, 0.1], [0.47, 0.028, 0.115]].map(([u, tall, long]) => Array.from({ length: 18 }, (_, i): XYZ => [s * u!, y + 0.012 + tall! * Math.cos((turn * i) / 18), z + long! * Math.sign(Math.sin((turn * i) / 18)) * Math.abs(Math.sin((turn * i) / 18)) ** 1.4])));
      // The cowl is made in four pieces, riveted, with an air scoop on its outer face.
      m.material = rubber;
      for (const a of [0.5, 2.64, 3.64, 5.78]) for (let i = 1; i < 5; i++) {
        const on = (h: number, r: number): XYZ => [x + r * Math.sin(a), y + h, z + r * Math.cos(a)];
        rod(m, on(-0.1 + i * 0.03, 0.2135 - 0.006 * Math.abs(i - 2.6)), on(-0.07 + i * 0.03, 0.2135 - 0.006 * Math.abs(i - 1.6)), 0.0026, trim, 0.0026, 4);
      }
      m.box(x + s * 0.208, y + 0.012, z, 0.016, 0.03, 0.11, 0x0b0c0d);
      m.material = plating;
      for (let i = 0; i < 4; i++) m.box(x + s * 0.214, y + 0.016 + i * 0.0065, z, 0.01, 0.002, 0.1, 0x8f9699);
      for (let i = 0; i < 20; i++) {
        const a = (turn * (i + 0.5)) / 20;
        m.oval(x + 0.2125 * Math.sin(a), y + 0.03, z + 0.2125 * Math.cos(a), 0.0035, 0.0035, 0.0035, 0x6d7477, 8, 3);
      }
      m.material = rubber;
      for (let i = 0; i < 7; i++) {
        const a = (turn * i) / 7, on = (q: number, b: number, h: number): XYZ => [x + q * Math.sin(a + b), y + h, z + q * Math.cos(a + b)];
        m.face(0x2a2e31, on(0.03, 0, 0.02), on(0.16, 0.1, 0.006), on(0.16, 0.42, 0.034), on(0.03, 0.9, 0.034));
      }
      for (let i = 0; i < 3; i++) {
        const a = (turn * i) / 3;
        rod(m, [x, y - 0.05, z], [x + 0.168 * Math.sin(a), y - 0.05, z + 0.168 * Math.cos(a)], 0.01, trim, 0.01, 5);
      }
      m.material = plating;
      m.oval(x, y + 0.03, z, 0.036, 0.028, 0.036, 0x7d8487, 12, 7);
      m.material = lamp;
      m.intensity = 0.7;
      skin(m, 0x7fd0ff, [rim(0.16, -0.076), rim(0.128, -0.07)]);
      m.intensity = 0.25;
      skin(m, 0x7fd0ff, [rim(0.128, -0.07), rim(0.03, -0.062)]);
      m.intensity = 1;
    }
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
/** Model units each second: 22 km/h, unhurried for something that flies. */
const pace = 3;
/** Sideways pull in a level turn needs this much lean, whatever the craft weighs. */
export const lean = (speed: number, radius: number) => Math.atan(speed ** 2 / (radius * gravity));

export function circuit(seconds: number): Pose {
  const a = (seconds * pace) / loop.radius;
  const s = Math.sin(a), c = Math.cos(a);
  return {
    x: loop.x + loop.radius * s,
    z: loop.z + loop.radius * c,
    heading: a + Math.PI / 2,
    altitude: 13.4 - 1.5 * c,
    bank: -lean(pace, loop.radius),
    pitch: -Math.atan((1.5 * s) / loop.radius),
  };
}

export const aerodyne: RigidBody & { pilot: Flyer } = {
  build: flying,
  pose: circuit,
  pilot: {
    kind: "skiff",
    color: "#8fe4e0",
    cockpit: canopy,
    // 187 km/h, or 350 with the boost held.
    cruise: 26,
    airspace: { start: [64, 52, 88], toward: [-38, 62, -56], radius: 235, ceiling: 330, floor: () => 2.1, solid: (x, y, z) => occupied(x, y, z, 1.5) },
  },
};
