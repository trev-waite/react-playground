import type { Mesh } from "../../src/live/shaders/AirLab/mesh";
import { ahmedMesh, sphereMesh, wingMesh } from "../../src/live/shaders/AirLab/shapes";

type P = [number, number, number];
/** `theory` marks a reference that was worked out, not measured. */
type Published = { published: [number, number]; within: number; theory?: true };
type Case = {
  name: string;
  mesh: () => Mesh;
  speed: number;
  grid: number;
  road: boolean;
  /** Reference area in square metres; the frontal area when left out. */
  area?: number;
  /** Averages from one time to the other, in model lengths of travel. */
  from: number;
  until: number;
  cd: Published;
  cl?: Published;
  /** Runs again with the grid moved by these shares of its finest cell, and averages. */
  shifts?: [number, number][];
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
export function disc() {
  const n = 128,
    t = 0.005;
  const rim = (x: number, k: number): P => [x, 0.1 * Math.cos((2 * Math.PI * k) / n), 0.1 * Math.sin((2 * Math.PI * k) / n)];
  const faces: P[][] = [];
  for (let k = 0; k < n; k++) faces.push([[-t, 0, 0], rim(-t, k + 1), rim(-t, k)], [[t, 0, 0], rim(t, k), rim(t, k + 1)], ...quad(rim(-t, k), rim(-t, k + 1), rim(t, k + 1), rim(t, k)));
  return solid(faces, "Disc");
}

const ahmed = { speed: 40, grid: 2, road: true, area: 0.288 * 0.389, from: 5, until: 10 };
// A thin trailing edge falls differently on every grid, so one run alone can flatter or fail it.
const shifts: [number, number][] = [
  [0, 0],
  [0.5, 0.5],
];
const wing = { speed: 40, grid: 2, road: false, area: 0.24, from: 11, until: 14, shifts };

// Tolerances were fixed before the solver was run against them. Sources are in AirLab.md.
export const cases: Case[] = [
  { name: "Ahmed body 25°", mesh: () => ahmedMesh(25), ...ahmed, cd: { published: [0.285, 0.299], within: 0.1 }, cl: { published: [0.345, 0.345], within: 0.15 } },
  { name: "Ahmed body 35°", mesh: () => ahmedMesh(35), ...ahmed, cd: { published: [0.257, 0.26], within: 0.1 } },
  { name: "Wing 8°", mesh: () => wingMesh(8), ...wing, cd: { published: [0.035, 0.037], within: 0.15, theory: true }, cl: { published: [0.6, 0.63], within: 0.15, theory: true } },
  { name: "Wing 4°", mesh: () => wingMesh(4), ...wing, cd: { published: [0.017, 0.018], within: 0.15, theory: true }, cl: { published: [0.3, 0.315], within: 0.15, theory: true } },
  { name: "Wing 0°", mesh: () => wingMesh(0), ...wing, from: 5, until: 8, cd: { published: [0.0118, 0.0118], within: 0.15 } },
  { name: "Cube", mesh: cube, speed: 20, grid: 1, road: false, from: 20, until: 50, cd: { published: [1.05, 1.05], within: 0.1 } },
  { name: "Disc", mesh: disc, speed: 20, grid: 1, road: false, from: 20, until: 50, cd: { published: [1.17, 1.17], within: 0.1 } },
  { name: "Sphere", mesh: () => sphereMesh(), speed: 20, grid: 1, road: false, from: 8, until: 15, cd: { published: [0.1, 0.2], within: 0 } },
];
