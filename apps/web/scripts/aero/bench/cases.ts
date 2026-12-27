import type { Mesh } from "../../../src/live/shaders/AirLab/mesh";
import { Builder } from "../../../src/live/shaders/AirLab/mesh";
import { ahmedMesh, carMesh, sphereMesh, wingMesh } from "../../../src/live/shaders/AirLab/shapes";

type P = [number, number, number];
/** A published value: a range where sources differ, and how far past it `air:check` lets a climb end. */
type Known = { of: string; range: [number, number]; within?: number; absolute?: true };

/** Compare only finite readings. Near-zero references use coefficient units. */
export function compareLoad({ of, range: [lo, hi], within, absolute }: Known, value: number, error: number) {
  if (!Number.isFinite(value) || !Number.isFinite(error) || error < 0) throw Error(`Invalid ${of} reading ${value} ± ${error}`);
  const off = value - Math.max(lo, Math.min(hi, value));
  const share = lo === 0 || absolute ? null : off / Math.abs(off < 0 ? lo : hi);
  const verdict = within === undefined ? "    " : Math.abs(share ?? off) > within ? "MISS" : "pass";
  const difference = !off ? "in range" : share === null ? `${off.toFixed(4)} ${of}` : `${(100 * share).toFixed(1)}%`;
  return { off, verdict, difference, covered: Math.abs(off) <= error };
}

type Flow = {
  name: string;
  kind: "vortex" | "cavity" | "step" | "floor" | "body" | "cylinder";
  /** Never looked at while anything was being tuned. */
  held?: true;
  re: number;
  known: Known[];
  /** Cells across the reference length, coarse to fine. Turbulent bodies go by the finest spacing instead. */
  sizes: number[];
  /** Averages from one time to the other, in reference lengths of travel. */
  from: number;
  until: number;
  mesh?: () => Mesh;
  slant?: 25 | 35;
  /** Set for flows with turbulent layers, solved as the card solves them. */
  turbulent?: { speed: number; road: boolean; area?: number };
};

const solid = (faces: P[][], name: string): Mesh => ({ xyz: new Float32Array(faces.flat(2)), part: new Uint8Array(faces.length), names: [name], half: false, rotors: [] });
const quad = (a: P, b: P, c: P, d: P): P[][] => [
  [a, b, c],
  [a, c, d],
];

/** A 0.2 m cube, one face square to the flow. */
export function cube() {
  const p = (x: number, y: number, z: number): P => [x * 0.1, y * 0.1, z * 0.1];
  return solid(
    [
      ...quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)),
      ...quad(p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)),
      ...quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)),
      ...quad(p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)),
      ...quad(p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)),
      ...quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)),
    ],
    "Cube",
  );
}
/** A 0.2 m disc, 10 mm thick, face on. */
function disc() {
  const n = 128,
    t = 0.005;
  const rim = (x: number, k: number): P => [x, 0.1 * Math.cos((2 * Math.PI * k) / n), 0.1 * Math.sin((2 * Math.PI * k) / n)];
  const faces: P[][] = [];
  for (let k = 0; k < n; k++) faces.push([[-t, 0, 0], rim(-t, k + 1), rim(-t, k)], [[t, 0, 0], rim(t, k), rim(t, k + 1)], ...quad(rim(-t, k), rim(-t, k + 1), rim(t, k + 1), rim(t, k)));
  return solid(faces, "Disc");
}

/** A cylinder with its axis along the stream, `long` diameters from end to end. */
function rod(long: number) {
  const b = new Builder();
  const n = 128,
    r = 0.05;
  const ring = (x: number) => Array.from({ length: n }, (_, k): P => [x, r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n)]);
  const [a, z] = [ring(0), ring(2 * r * long)];
  b.loft([a, z], 0);
  b.cap(a, 0, true);
  b.cap(z, 0, false);
  return b.mesh(["Rod"], false);
}
/** A square plate a twentieth as thick as it is wide, face on. */
function plate() {
  const mesh = cube();
  return { ...mesh, xyz: mesh.xyz.map((v, i) => (i % 3 ? v : v / 20)) };
}
/** A cylinder across the stream, a metre thick, longer than any tunnel it is put in. */
function across() {
  const b = new Builder();
  const n = 256;
  const ring = (z: number) => Array.from({ length: n }, (_, k): P => [0.5 * Math.cos((2 * Math.PI * k) / n), 0.5 * Math.sin((2 * Math.PI * k) / n), z]);
  b.loft([ring(0), ring(100)], 0);
  return b.mesh(["Cylinder"], true);
}

const wing = (deg: number) => ({ kind: "body" as const, re: 5.3e5, mesh: () => wingMesh(deg), turbulent: { speed: 40, road: false, area: 0.24 }, from: 11, until: 14 });
const ahmed = (slant: 25 | 35) => ({ kind: "body" as const, slant, re: 2.8e6, mesh: () => ahmedMesh(slant), turbulent: { speed: 40, road: true, area: 0.288 * 0.389 }, from: 5, until: 10 });

/** Estimate the pressure drag from the component normal to the flat slant. */
export function pressureDrag(degrees: number, [cd, cl]: [number, number]) {
  const angle = degrees * Math.PI / 180;
  return (cd * Math.sin(angle) + cl * Math.cos(angle)) * Math.sin(angle);
}

const bluff = { kind: "body" as const, re: 1.4e5, from: 20, until: 50 };

// References are set out, with where each comes from, in BENCHMARK.md. Held-out cases were chosen with them,
// before the new solver first ran.
export const flows: Flow[] = [
  { name: "Taylor-Green Re 100", kind: "vortex", re: 100, known: [], sizes: [16, 32, 64, 128], from: 0, until: 2 },
  { name: "Cavity Re 100", kind: "cavity", re: 100, known: [], sizes: [16, 32, 64, 128], from: 30, until: 30 },
  { name: "Cavity Re 400", kind: "cavity", re: 400, known: [], sizes: [32, 64, 128], from: 60, until: 60 },
  { name: "Cavity Re 1000", kind: "cavity", held: true, re: 1000, known: [], sizes: [32, 64, 128], from: 100, until: 100 },
  { name: "Step Re 100", kind: "step", re: 100, known: [{ of: "reattachment", range: [2.922, 2.922] }], sizes: [8, 12, 16, 24], from: 150, until: 150 },
  { name: "Step Re 200", kind: "step", held: true, re: 200, known: [{ of: "reattachment", range: [4.982, 4.982] }], sizes: [8, 12, 16, 24], from: 200, until: 200 },
  { name: "Floor", kind: "floor", re: 2.7e6, known: [{ of: "thickness", range: [1, 1] }], sizes: [36, 71, 143], from: 6, until: 6 },
  { name: "Cylinder Re 100", kind: "cylinder", re: 100, mesh: across, known: [{ of: "Cd", range: [1.316, 1.35] }, { of: "St", range: [0.164, 0.165] }], sizes: [8, 12, 16, 24, 32], from: 100, until: 160 },
  { name: "Cylinder Re 40", kind: "cylinder", held: true, re: 40, mesh: across, known: [{ of: "Cd", range: [1.49, 1.54] }], sizes: [8, 12, 16, 24], from: 60, until: 70 },
  { name: "Sphere Re 100", kind: "body", re: 100, mesh: () => sphereMesh(1), known: [{ of: "Cd", range: [1.079, 1.1] }], sizes: [6, 8, 12, 16, 24, 32], from: 20, until: 25 },
  { name: "Sphere Re 200", kind: "body", held: true, re: 200, mesh: () => sphereMesh(1), known: [{ of: "Cd", range: [0.757, 0.81] }], sizes: [6, 8, 12, 16, 24, 32], from: 25, until: 30 },
  { name: "Ahmed 25", ...ahmed(25), known: [{ of: "Cd", range: [0.285, 0.299], within: 0.1 }, { of: "Cl", range: [0.345, 0.345], within: 0.15 }], sizes: [100, 145, 200, 290] },
  // Meile et al. (2011), Fig. 4b. Report the near-zero lift in coefficient units, outside the original percentage score.
  { name: "Ahmed 35", ...ahmed(35), known: [{ of: "Cd", range: [0.257, 0.26], within: 0.1 }, { of: "Cl", range: [0.004, 0.004], absolute: true }], sizes: [100, 145, 200, 290] },
  { name: "Wing 8", ...wing(8), known: [{ of: "Cd", range: [0.035, 0.037], within: 0.15 }, { of: "Cl", range: [0.6, 0.63], within: 0.15 }], sizes: [72, 100, 145, 200, 290] },
  { name: "Wing 4", ...wing(4), known: [{ of: "Cd", range: [0.017, 0.018], within: 0.15 }, { of: "Cl", range: [0.3, 0.315], within: 0.15 }], sizes: [72, 100, 145, 200, 290] },
  { name: "Wing 0", ...wing(0), known: [{ of: "Cd", range: [0.0118, 0.0118], within: 0.15 }, { of: "Cl", range: [0, 0] }], sizes: [72, 100, 145, 200, 290] },
  { name: "Wing 6", held: true, ...wing(6), known: [{ of: "Cd", range: [0.0247, 0.0267] }, { of: "Cl", range: [0.45, 0.4725] }], sizes: [72, 100, 145, 200, 290] },
  { name: "Cube", ...bluff, mesh: cube, turbulent: { speed: 20, road: false }, known: [{ of: "Cd", range: [1.05, 1.05], within: 0.1 }], sizes: [24, 36, 48, 72] },
  { name: "Disc", ...bluff, mesh: disc, turbulent: { speed: 20, road: false }, known: [{ of: "Cd", range: [1.17, 1.17], within: 0.1 }], sizes: [36, 48, 72] },
  { name: "Sphere, tripped", ...bluff, mesh: () => sphereMesh(), turbulent: { speed: 20, road: false }, known: [{ of: "Cd", range: [0.1, 0.2], within: 0 }], sizes: [36, 60, 100] },
  { name: "Race car", kind: "body", re: 2.5e7, mesh: () => carMesh(0.04), turbulent: { speed: 240 / 3.6, road: true }, known: [], sizes: [150, 210, 300], from: 1.5, until: 3 },
  { name: "Square plate", held: true, ...bluff, mesh: plate, turbulent: { speed: 20, road: false }, known: [{ of: "Cd", range: [1.18, 1.28] }], sizes: [36, 48, 72] },
  { name: "Rod end on", held: true, ...bluff, mesh: () => rod(2.5), turbulent: { speed: 20, road: false }, known: [{ of: "Cd", range: [0.81, 0.85] }], sizes: [36, 48, 72] },
];

/** Ghia, Ghia and Shin (1982), Table I: speed along the lid at heights up the middle of the cavity. */
export const ghia: { y: number[]; u: Record<number, number[]> } = {
  y: [0.9766, 0.9688, 0.9609, 0.9531, 0.8516, 0.7344, 0.6172, 0.5, 0.4531, 0.2813, 0.1719, 0.1016, 0.0703, 0.0625, 0.0547],
  u: {
    100: [0.84123, 0.78871, 0.73722, 0.68717, 0.23151, 0.00332, -0.13641, -0.20581, -0.2109, -0.15662, -0.1015, -0.06434, -0.04775, -0.04192, -0.03717],
    400: [0.75837, 0.68439, 0.61756, 0.55892, 0.29093, 0.16256, 0.02135, -0.11477, -0.17119, -0.32726, -0.24299, -0.14612, -0.10338, -0.09266, -0.08186],
    1000: [0.65928, 0.57492, 0.51117, 0.46604, 0.33304, 0.18719, 0.05702, -0.0608, -0.10648, -0.27805, -0.38289, -0.2973, -0.2222, -0.20196, -0.18109],
  },
};

// Becker, Lienhart and Stoots, ERCOFTAC 082, ahmed-25-y000-whole.dat. x, height, U.
export const ahmedSpeeds = [
  [-1442, 28, 34.329], [-1442, 48, 36.906], [-212, 368, 49.202],
  [-112, 318, 27.615], [-112, 338, 46.068], [-62, 298, 22.891], [-62, 338, 42.971],
  [-12, 278, 23.304], [-12, 318, 40.447], [38, 28, 42.752], [38, 68, -8.079], [88, 98, -13.756],
] as const;
/** Mean absolute speed miss, omitting stations that fall inside the solid or across levels. */
export function profileMiss(profile: (number | null)[]) {
  const misses = profile.flatMap((v, i) => v === null ? [] : Math.abs(v - ahmedSpeeds[i]![2]));
  return misses.length ? (misses.reduce((a, b) => a + b, 0) / misses.length).toFixed(2) + " m/s at " + misses.length + " stations" : "no samples";
}

// DrivAer fastback, smooth floor, mirrors, fixed wheels. Only run with the local geometry.
export const drivaer: Flow = {
  name: "DrivAer", kind: "body", re: 4.89e6, held: true, from: 5, until: 10, sizes: [],
  turbulent: { speed: 16, road: true, area: 2.16 },
  known: [{ of: "Cd", range: [0.254, 0.254] }, { of: "Cl", range: [0.01, 0.01] }],
};
