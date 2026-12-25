import { measures } from "./grid";
import type { Mesh } from "./mesh";
import type { V3 } from "./vectors";

/** The cell sizes a solve climbs through, from one coarse enough to answer at once to the detail asked for, and how long a model takes to be passed. */
export type Climb = { cells: number[]; pass: number; first: number; fixed: [boolean, boolean] };
/** One grid of a climb: its finest cell, where it sits by parts of that cell, and the stretch its loads are averaged over, in model lengths. */
export type Rung = { cell: number; seat: V3; from: number; until: number };

// Cells across the front of a model on the first grid. A car's needs two or three of them under its floor.
const FIRST = 20,
  WHEELED = 93,
  // How much finer each size is than the last: twice the work.
  FINER = 2 ** 0.25;
// Seconds of solving a brief climb may take.
const BRIEF = 55;
/** Grids at the finest size after the first there, at least. */
export const AGAIN = 3;

/** `first` says where on the list of seats to start. */
export function ladder(mesh: Mesh, grid: number, road: boolean, first = 0): Climb {
  const { cell, front, length, H, W } = measures(mesh, grid, road);
  const coarse = Math.max(cell, front / (mesh.axles ? WHEELED : FIRST));
  const steps = Math.round(Math.log(coarse / cell) / Math.log(FINER));
  return {
    cells: Array.from({ length: steps + 1 }, (_, k) => coarse * (cell / coarse) ** (steps && k / steps)),
    // A wake turns over in the time its thickness takes, not the model's length.
    pass: mesh.axles ? 0.25 : (1 + Math.min(H, W) / length) / 2,
    first,
    fixed: [road, mesh.half],
  };
}
/**
 * Grid k of a climb, with cells of one of its sizes. Each starts from the air the last one
 * moved. No two sit alike in their cells: where a surface cuts them sways the loads as much as their size does, so
 * readings that differ in both average that away.
 */
export function rungAt({ cells, pass, first, fixed: [road, half] }: Climb, k: number, size: number): Rung {
  return { cell: cells[size]!, seat: seat(first + k, road, half), from: (k ? 2 : 4) * pass, until: (k ? 5 : 8) * pass };
}
/** Places that fill a cell evenly however many are taken (Roberts, 2018). The road and the mirror plane hold a grid where it is. */
const seat = (k: number, road: boolean, half: boolean): V3 => [(0.8191725 * k) % 1, road ? 0 : (0.6710436 * k) % 1, half ? 0 : (0.5497005 * k) % 1];

/** What grid k takes to solve against the others: its cells, how often they step and for how long. */
export const work = (c: Climb, k: number, size: number) => rungAt(c, k, size).until / c.cells[size]! ** 3.3;
/** Seconds left of a brief climb. */
export const brief = (spent: number) => Math.max(0, BRIEF - spent);
/**
 * The size for the grid after k, which is about to start: a step finer if a brief climb has time for enough grids
 * of that. It is asked anew each time, as a GPU that was idle takes seconds to get up to speed. `pace` is seconds
 * to a unit of work.
 */
export const nextSize = (c: Climb, k: number, size: number, spent: number, pace: number) =>
  size + 1 < c.cells.length && pace * (work(c, k, size) + (1 + AGAIN) * work(c, k + 1, size + 1)) < brief(spent) ? size + 1 : size;
