import { stride } from "./mesher";

/** A surface in a mesh: `rows + 1` by `cols + 1` vertices from `first`, two triangles a cell. */
export type Grid = { first: number; rows: number; cols: number };

/** How far a draft may stray from the surface: metres, and the cosine of the turn its shading may be out by. */
const stray = 0.0012,
  turn = Math.cos(0.1);
/** Shading does not count over a length shorter than this, in metres, since hardly a pixel is that small. */
const speck = 0.005;

/** The places along `line` that straight steps need, each as far from the last as `straight` allows. */
function steps(line: number[], straight: (from: number, to: number) => boolean) {
  const kept = [line[0]!];
  for (let at = 0; at < line.length - 1; ) {
    // Double the step while it holds, then close in on the longest one that does.
    let low = at + 1,
      high = at + 2;
    while (high < line.length && straight(at, high)) {
      low = high;
      high = at + 2 * (high - at);
    }
    high = Math.min(high, line.length) - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (straight(at, middle)) low = middle;
      else high = middle - 1;
    }
    kept.push(line[low]!);
    at = low;
  }
  return kept;
}

/**
 * Indices that draw a mesh's surfaces from the few rows and columns their shape needs, however finely they were sampled.
 * Every row keeps the same columns, so light runs smoothly from one to the next.
 */
export function* draft(points: Float32Array, grids: readonly Grid[]) {
  const indices: number[] = [];
  /** Whether the straight line between two vertices stands for one that lies `t` of the way along it. */
  function stands(a: number, b: number, c: number, t: number) {
    const s = 1 - t;
    let gap = 0,
      length = 0,
      facing = 0,
      size = 0;
    for (let k = 0; k < 3; k++) {
      const from = points[a + k]!,
        to = points[b + k]!;
      gap += (s * from + t * to - points[c + k]!) ** 2;
      length += (to - from) ** 2;
      const normal = s * points[a + 3 + k]! + t * points[b + 3 + k]!;
      facing += normal * points[c + 3 + k]!;
      size += normal * normal;
    }
    // The body rides up to 95 mm, so a vertex that takes the wrong share of it strays too.
    gap += (0.095 * (s * points[a + 9]! + t * points[b + 9]! - points[c + 9]!)) ** 2;
    return gap <= stray * stray && (length < speck * speck || facing >= turn * Math.sqrt(size));
  }
  /** Whether the two triangles between four corners lie close to the smooth patch they stand for, which a twist lifts off them. */
  function level(a: number, b: number, c: number, d: number) {
    let twist = 0;
    for (let k = 0; k < 3; k++) twist += (points[a + k]! - points[b + k]! - points[c + k]! + points[d + k]!) ** 2;
    return twist <= (4 * stray) ** 2;
  }
  let work = 0;
  for (const { first, rows, cols } of grids) {
    if ((work += rows * cols) > 12000) {
      work = 0;
      yield;
    }
    const width = cols + 1;
    const thin = (line: number[], others: number[], along: number, across: number, twists = false) =>
      steps(line, (from, to) => {
        const a = line[from]!,
          b = line[to]!;
        if (twists)
          for (let k = 1; k < others.length; k++) {
            const [near, far] = [first + others[k - 1]! * across, first + others[k]! * across];
            if (!level((near + a * along) * stride, (near + b * along) * stride, (far + a * along) * stride, (far + b * along) * stride)) return false;
          }
        for (let k = from + 1; k < to; k++)
          for (const other of others) {
            const base = first + other * across;
            if (!stands((base + a * along) * stride, (base + b * along) * stride, (base + line[k]! * along) * stride, (line[k]! - a) / (b - a))) return false;
          }
        return true;
      });
    const every = (count: number) => Array.from({ length: count + 1 }, (_, i) => i);
    const keptRows = thin(every(rows), every(cols), width, 1),
      keptCols = thin(every(cols), keptRows, 1, width, true);
    for (let i = 1; i < keptRows.length; i++)
      for (let j = 1; j < keptCols.length; j++) {
        const above = first + keptRows[i - 1]! * width,
          below = first + keptRows[i]! * width;
        const last = keptCols[j - 1]!,
          next = keptCols[j]!;
        indices.push(above + last, below + last, below + next, above + last, below + next, above + next);
      }
  }
  return new Uint32Array(indices);
}
