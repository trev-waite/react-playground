import type { Batch } from "../../src/live/shaders/F1Aero/batch";
import { fieldRide } from "../../src/live/shaders/F1Aero/carField";
import { clamp, type V } from "../../src/live/shaders/F1Aero/maths";
import { slices } from "../../src/live/shaders/F1Aero/slices";
import { voxelize } from "../../src/live/shaders/F1Aero/voxelize";
import { pocketGrid } from "./pocketGrid";

// The bake's own potential flow solver. Next to the browser's it takes any box, counts how open each cut face is on a
// raster of any fineness, nests inside a coarser solution and can hold vortex sheets.

type Axis = 0 | 1 | 2;
const axes = [0, 1, 2] as const;
type Box = { dims: readonly number[]; spacing: readonly number[]; start: readonly number[] };
/** Which cells of a raster, `split` times finer than the box's own cells, outside air reaches. */
export type Raster = { box: Box; split: number; air: Uint8Array };

function finish<T>(job: Generator<void, T>) {
  const work = slices(job);
  work.run();
  return work.result!;
}

/** The box of whole cells that covers a span along each axis. */
export const boxOver = (spans: readonly (readonly [number, number])[], spacing: readonly number[]): Box => ({
  dims: spans.map(([from, to], axis) => Math.ceil((to - from) / spacing[axis]! - 1e-6)),
  spacing,
  start: spans.map(([from]) => from),
});

/** Marks what air can reach from above the car with a probe that many metres wide, so it cannot slip through a hairline gap between panels. */
export function rasterize(parts: Batch[], box: Box, split: number, probe: number): Raster {
  const [nx, ny, nz] = box.dims.map(n => n * split) as V;
  const cell = box.spacing.map(h => h / split);
  const shut = finish(voxelize(parts, fieldRide, [nx, ny, nz], cell, [...box.start]));
  const xy = nx * ny,
    size = shut.length,
    strides = [1, nx, xy];
  const wide = cell.map(h => Math.max(2, Math.round(probe / h))) as V;
  // Shuts the places where a probe with its lowest corner there would touch the car or leave the box.
  for (const axis of axes)
    for (let held = 1; held < wide[axis]; held *= 2) {
      const s = Math.min(held, wide[axis] - held) * strides[axis]!;
      for (let p = 0; p < size - s; p++) shut[p]! |= shut[p + s]!;
    }
  for (let z = 0; z < size; z += xy) {
    if (z / xy > nz - wide[2]) shut.fill(1, z, z + xy);
    shut.fill(1, z + (ny - wide[1] + 1) * nx, z + xy);
    for (let p = z + nx; p <= z + xy; p += nx) shut.fill(1, p - wide[0] + 1, p);
  }
  const air = new Uint8Array(size),
    queue: number[] = [];
  const top = (ny - wide[1]) * nx;
  for (let z = 0; z < size; z += xy) for (let p = z + top; p < z + top + nx; p++) if (!shut[p]) queue.push(p);
  while (queue.length) {
    let from = queue.pop()!;
    if (shut[from]) continue;
    let to = from + 1;
    while (from > 0 && !shut[from - 1]) from--;
    while (!shut[to]) to++;
    shut.fill(1, from, to);
    air.fill(1, from, to);
    for (const s of [-xy, -nx, nx, xy]) {
      if (from + s < 0 || from + s >= size) continue;
      for (let p = from + s; p < to + s; p++) if (!shut[p] && (p === from + s || shut[p - 1])) queue.push(p);
    }
  }
  for (const axis of axes)
    for (let held = 1; held < wide[axis]; held *= 2) {
      const s = Math.min(held, wide[axis] - held) * strides[axis]!;
      for (let p = size - 1; p >= s; p--) air[p]! |= air[p - s]!;
    }
  return { box, split, air };
}

/** The share of a box a raster shows as open air. */
export function openShare({ box, split, air }: Raster, from: V, to: V) {
  const [low, high] = [from, to].map((p, end) =>
    p.map((v, axis) => clamp(((v - box.start[axis]!) * split) / box.spacing[axis]! + (end ? -1e-6 : 1e-6), 0, box.dims[axis]! * split - 1) | 0),
  ) as [V, V];
  const nx = box.dims[0]! * split,
    xy = nx * box.dims[1]! * split;
  let open = 0,
    all = 0;
  for (let k = low[2]; k <= high[2]; k++)
    for (let j = low[1]; j <= high[1]; j++)
      for (let i = low[0]; i <= high[0]; i++, all++) open += air[i + j * nx + k * xy]!;
  return open / all;
}

/** A solve is done once another pass moves the air nowhere by more than this share of the car's speed: half the step the page keeps. */
const settled = 0.004;

/** How far the potential steps up from one point to a neighbour across a vortex sheet, or 0 where none lies between. */
export type Sheet = (x: number, y: number, z: number, axis: Axis, next: number) => number;
export type Flow = ReturnType<typeof sampled>;

/**
 * Steady potential flow in a raster's box. The road at y = 0 and the centreline at z = 0 are walls. Every other side
 * takes its potential from `edge`: undisturbed air, or a wider solution. Where that has none, in a pocket of the bodywork, it is a wall.
 */
export function potentialFlow({ box, split, air }: Raster, edge: (x: number, y: number, z: number) => number | null, sheet?: Sheet) {
  const n = box.dims as V,
    h = box.spacing as V;
  const row = n[0] + 2,
    slab = row * (n[1] + 2),
    total = slab * (n[2] + 2),
    strides = [1, row, slab] as V;
  const make = () => new Float32Array(total);
  const open = [make(), make(), make()] as const,
    drops = [make(), make(), make()] as const,
    outlets = make(),
    right = new Float64Array(total);
  const steps = axes.map(() => new Map<number, number>());
  const fx = n[0] * split,
    ahead = [1, fx, fx * n[1] * split] as V;
  const centre = (axis: number, i: number) => box.start[axis]! + (i + 0.5) * h[axis]!;
  for (const axis of axes) {
    const u = ((axis + 1) % 3) as Axis,
      v = ((axis + 2) % 3) as Axis;
    const area = h[u] * h[v],
      s = ahead[axis],
      cell: V = [0, 0, 0];
    const walled = axis > 0 && box.start[axis] === 0;
    for (let b = 0; b < n[v]; b++)
      for (let a = 0; a < n[u]; a++)
        for (let i = -1; i < n[axis]; i++) {
          cell[axis] = i;
          cell[u] = a;
          cell[v] = b;
          if (i < 0 && walled) continue;
          // The raster cells either side of the face. At the box's own sides there is only one.
          const q = (i + 1) * split * s + a * split * ahead[u] + b * split * ahead[v];
          let free = 0;
          for (let c = 0; c < split; c++) for (let d = 0; d < split; d++) {
            const r = q + c * ahead[u] + d * ahead[v];
            free += (i < 0 ? 1 : air[r - s]!) & (i === n[axis] - 1 ? 1 : air[r]!);
          }
          if (!free) continue;
          const p = 1 + cell[0] + (cell[1] + 1) * row + (cell[2] + 1) * slab;
          const share = (area * free) / split ** 2;
          const middle = () => cell.map((c, k) => centre(k, c)) as V;
          if (i < 0 || i === n[axis] - 1) {
            const at = middle();
            at[axis] = box.start[axis]! + (i + 1) * h[axis];
            const beyond = edge(...at);
            if (beyond === null) continue;
            const into = i < 0 ? p + strides[axis] : p,
              pull = (2 * share) / h[axis];
            outlets[into]! += pull;
            right[into]! += pull * beyond;
            open[axis][p] = share;
          } else {
            const pull = share / h[axis];
            drops[axis][p] = pull;
            open[axis][p] = share;
            if (!sheet) continue;
            const at = middle(),
              step = sheet(...at, axis, at[axis] + h[axis]);
            if (!step) continue;
            steps[axis]!.set(p, step);
            right[p]! -= pull * step;
            right[p + strides[axis]]! += pull * step;
          }
        }
  }
  const [a, b, c] = drops;
  // One pass leaves the air in thin gaps, such as the one under the floor, well short of settled. Each pass after it solves
  // for what the last left over.
  const sum = new Float64Array(total);
  const solve = pocketGrid({ n, row, slab, a, b, c }, outlets);
  let rest = right,
    passes = 0,
    rounds = 0,
    moved = Infinity;
  while (moved > settled && passes < 8) {
    const { phi: more, rounds: took } = solve(rest, 2e-5);
    for (let p = 0; p < total; p++) sum[p]! += more[p]!;
    const left = right.map((r, p) => r - outlets[p]! * sum[p]!);
    moved = 0;
    for (const axis of axes) {
      const drop = drops[axis],
        s = strides[axis];
      for (let p = 0; p < total - s; p++) {
        if (!drop[p]) continue;
        const flow = drop[p]! * (sum[p]! - sum[p + s]!);
        left[p]! -= flow;
        left[p + s]! += flow;
        moved = Math.max(moved, Math.abs(more[p]! - more[p + s]!) / h[axis]);
      }
    }
    rest = left;
    passes++;
    rounds = Math.max(rounds, took);
  }
  if (!(moved <= settled)) throw new Error(`The flow did not settle: pass ${passes} still moved the air by ${moved} of the car's speed.`);
  const phi = Float32Array.from(sum);

  // Each cell's velocity averages the flow through its two faces along each axis by how open they are.
  const velocity = [make(), make(), make()] as const,
    known = new Uint8Array(total);
  const each = (visit: (p: number, i: number, j: number, k: number) => void) => {
    for (let k = 0; k < n[2]; k++)
      for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) visit(1 + i + (j + 1) * row + (k + 1) * slab, i, j, k);
  };
  each((p, i, j, k) => {
    for (const axis of axes) {
      const s = strides[axis],
        place = [i, j, k][axis]!;
      const near = open[axis][p - s]!,
        far = open[axis][p]!;
      if (!(near + far)) continue;
      known[p] = 1;
      const side = (end: 0 | 1) => {
        const at = [i, j, k].map((c, m) => centre(m, c)) as V;
        at[axis] = box.start[axis]! + end * n[axis] * h[axis];
        return edge(...at)!;
      };
      const into = !near ? 0 : place ? drops[axis][p - s]! * (phi[p - s]! - phi[p]! + (steps[axis]!.get(p - s) ?? 0)) : ((2 * near) / h[axis]) * (side(0) - phi[p]!);
      const on = !far ? 0 : place < n[axis] - 1 ? drops[axis][p]! * (phi[p]! - phi[p + s]! + (steps[axis]!.get(p) ?? 0)) : ((2 * far) / h[axis]) * (phi[p]! - side(1));
      velocity[axis][p] = (into + on) / (near + far);
    }
  });
  // Extend both a few cells into the bodywork, for samples taken at its surface.
  const fields = [...velocity, phi];
  for (let pass = 0; pass < 4; pass++) {
    const reached: number[] = [];
    each(p => {
      if (known[p]) return;
      const from = [1, -1, row, -row, slab, -slab].filter(s => known[p + s]);
      if (!from.length) return;
      for (const field of fields) field[p] = from.reduce((sum, s) => sum + field[p + s]!, 0) / from.length;
      reached.push(p);
    });
    for (const p of reached) known[p] = 1;
  }
  return sampled({ box, passes, rounds, moved, known, phi, velocity });
}

/** What a solve leaves, in plain arrays that can pass between threads. `rounds` is the most any pass took, and `moved` the most the last one moved the air anywhere, over the car's speed. */
export type Solved = { box: Box; passes: number; rounds: number; moved: number; known: Uint8Array; phi: Float32Array; velocity: readonly Float32Array[] };

/** Reads a solved flow at any point in its box. */
export function sampled(solved: Solved) {
  const { box, known, phi, velocity } = solved;
  const n = box.dims as V,
    h = box.spacing as V;
  const row = n[0] + 2,
    slab = row * (n[1] + 2);
  /** Trilinear between the cells that hold a value. A point outside the box has none, and the nearest cell's would be wrong. */
  function sample(from: readonly Float32Array[], at: V) {
    const low = [0, 0, 0] as V,
      part = [0, 0, 0] as V;
    for (const axis of axes) {
      const past = (at[axis] - box.start[axis]!) / h[axis];
      if (!(past > -1e-6 && past < n[axis] + 1e-6)) throw new Error(`(${at.join(", ")}) is outside the box this flow was solved in.`);
      const c = clamp(past - 0.5, 0, n[axis] - 1.001);
      low[axis] = Math.floor(c);
      part[axis] = c - low[axis];
    }
    const out = from.map(() => 0);
    let sum = 0;
    for (let m = 0; m < 8; m++) {
      const p = 1 + low[0] + (m & 1) + (low[1] + 1 + ((m >> 1) & 1)) * row + (low[2] + 1 + (m >> 2)) * slab;
      if (!known[p]) continue;
      let weight = 1;
      for (const axis of axes) weight *= (m >> axis) & 1 ? part[axis] : 1 - part[axis];
      sum += weight;
      for (const [f, field] of from.entries()) out[f]! += weight * field[p]!;
    }
    return sum > 1e-6 ? out.map(v => v / sum) : null;
  }
  return {
    solved,
    /** Null deep inside the bodywork. */
    potential: (x: number, y: number, z: number) => sample([phi], [x, y, z])?.[0] ?? null,
    /** Null deep inside the bodywork. */
    velocity: (x: number, y: number, z: number) => sample(velocity, [x, y, z]) as V | null,
  };
}
