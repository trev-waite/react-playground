import { measures } from "./grid";
import type { Mesh } from "./mesh";
import type { V3 } from "./vectors";

/** One grid of a climb: its finest cell, where it sits by parts of that cell, and the stretch its loads are averaged over, in model lengths. */
export type Rung = { cell: number; seat: V3; from: number; until: number };

// Cells across the front of a model on the first grid, which has to answer at once. A car's wings need more.
const FIRST = 20,
  WHEELED = 45,
  // How much finer each grid is than the last.
  FINER = 1.25;
/** Grids at full detail after the first there, each sitting differently. */
export const AGAIN = 2;

/**
 * The grids a solve climbs through, from one coarse enough to answer at once to the detail asked for.
 * Each starts from the air the last one moved. No two sit alike in their cells: where a surface cuts them
 * sways the loads as much as their size does, so readings that differ in both average that away. `first` says
 * where on the list of seats to start.
 */
export function ladder(mesh: Mesh, grid: number, road: boolean, first = 0): Rung[] {
  const { cell, front } = measures(mesh, grid, road);
  const coarse = Math.max(cell, front / (mesh.axles ? WHEELED : FIRST));
  const climbs = Math.round(Math.log(coarse / cell) / Math.log(FINER));
  const lengths = mesh.axles ? [2, 3, 1, 2] : [4, 8, 2, 5];
  return Array.from({ length: climbs + 1 + AGAIN }, (_, k) => ({
    cell: climbs ? coarse * (cell / coarse) ** Math.min(1, k / climbs) : cell,
    seat: seat(first + k, road, mesh.half),
    from: lengths[k ? 2 : 0]!,
    until: lengths[k ? 3 : 1]!,
  }));
}
/** Places that fill a cell evenly however many are taken (Roberts, 2018). The road and the mirror plane hold a grid where it is. */
export const seat = (k: number, road: boolean, half: boolean): V3 => [(0.8191725 * k) % 1, road ? 0 : (0.6710436 * k) % 1, half ? 0 : (0.5497005 * k) % 1];
