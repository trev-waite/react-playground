/**
 * Light around a black hole that does not spin. Lengths are in Schwarzschild radii, so the horizon is at 1.
 * A ray stays in one plane, where u = 1/r obeys u'' = 3u²/2 − u over the angle `swept` around the hole. The camera
 * keeps its distance, so one table of u by ray and angle holds every path the picture needs.
 */

export const CAMERA_DISTANCE = 80;
/** Rays that pass closer than this fall in. */
export const CRITICAL = 1.5 * Math.sqrt(3);
/** Rows for rays that fall in, then as many for rays that get away. */
export const HALF_ROWS = 256;
export const COLUMNS = 512;
export const WIDEST = 34;
/** Past one and a half turns, what a ray meets is thinner than a pixel. */
export const MOST_SWEPT = 3.25 * Math.PI;

const ROWS = HALF_ROWS * 2;
const FELL = 2;
const ESCAPED = -0.1;
const SUBSTEPS = 2;
/** sin of a ray's angle at the camera, per unit of its impact parameter. */
const SINE = Math.sqrt(1 - 1 / CAMERA_DISTANCE) / CAMERA_DISTANCE;

/** Each row's ray. They crowd toward the critical one from both sides, where a path's winding grows without end. */
const IMPACTS = Float64Array.from({ length: ROWS }, (_, row) =>
  row < HALF_ROWS
    ? CRITICAL * (1 - (1 - row / (HALF_ROWS - 1)) ** 3 * (1 - 1e-4) - 1e-7)
    : CRITICAL + (WIDEST - CRITICAL) * ((row - HALF_ROWS) / (HALF_ROWS - 1)) ** 3 + 1e-7,
);

const bend = (u: number) => 1.5 * u * u - u;

export function tracePaths(): Float32Array {
  const table = new Float32Array(ROWS * COLUMNS);
  const h = MOST_SWEPT / (COLUMNS - 1) / SUBSTEPS;
  for (let row = 0; row < ROWS; row++) {
    const impact = IMPACTS[row]!;
    let u = 1 / CAMERA_DISTANCE;
    let v = Math.sqrt(1 / (impact * impact) - u * u * (1 - u));
    let end = 0;
    for (let column = 0; column < COLUMNS; column++) {
      table[row * COLUMNS + column] = end || u;
      for (let step = 0; step < SUBSTEPS && !end; step++) {
        const a1 = bend(u);
        const v2 = v + (h / 2) * a1;
        const a2 = bend(u + (h / 2) * v);
        const v3 = v + (h / 2) * a2;
        const a3 = bend(u + (h / 2) * v2);
        const v4 = v + h * a3;
        const a4 = bend(u + h * v3);
        u += (h / 6) * (v + 2 * v2 + 2 * v3 + v4);
        v += (h / 6) * (a1 + 2 * a2 + 2 * a3 + a4);
        if (u >= FELL) end = FELL;
        else if (u <= ESCAPED) end = ESCAPED;
      }
    }
  }
  return table;
}

/**
 * For each row, how far round its ray first comes within `radius` of the hole, and how far when it leaves again or
 * falls in. A ray that never does gets the angle of its nearest point twice.
 */
export function spansWithin(table: Float32Array, radius: number): Float32Array {
  const spans = new Float32Array(ROWS * 2);
  const u = 1 / radius;
  const angleAt = (row: number, column: number, value: number) => {
    const [before, after] = [table[row * COLUMNS + column - 1]!, table[row * COLUMNS + column]!];
    return ((column - 1 + (value - before) / (after - before)) / (COLUMNS - 1)) * MOST_SWEPT;
  };
  for (let row = 0; row < ROWS; row++) {
    const path = table.subarray(row * COLUMNS, (row + 1) * COLUMNS);
    const enters = path.findIndex(value => value > u);
    if (enters < 0) {
      const nearest = (path.indexOf(Math.max(...path)) / (COLUMNS - 1)) * MOST_SWEPT;
      spans.set([nearest, nearest], row * 2);
      continue;
    }
    // The straightest rays go from outside the radius to inside the hole within one column.
    const leaves = path.findIndex((value, column) => value >= 1 || (column > enters && value < u));
    const end = leaves < 0 ? MOST_SWEPT : angleAt(row, leaves, path[leaves]! < u ? u : 1);
    spans.set([angleAt(row, enters, u), end], row * 2);
  }
  return spans;
}

/**
 * Where the camera sees a point: the tangent of its angle from the hole. `swept` is the angle at the hole from the
 * camera round to the point; the long way round, 2π less that, is the point's second image.
 */
export function imageOf(table: Float32Array, distance: number, swept: number): number {
  const u = 1 / distance;
  const column = (swept / MOST_SWEPT) * (COLUMNS - 1);
  const left = Math.min(COLUMNS - 2, Math.floor(column));
  const part = column - left;
  /** 1/r there on a whole row. */
  const along = (row: number) => {
    const at = row * COLUMNS + left;
    return table[at]! + (table[at + 1]! - table[at]!) * part;
  };
  let low = 0;
  let high = ROWS - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (along(middle) > u) low = middle;
    else high = middle;
  }
  const near = along(low);
  const far = along(high);
  const share = near === far ? 0 : Math.min(1, Math.max(0, (near - u) / (near - far)));
  const sine = SINE * (IMPACTS[low]! + (IMPACTS[high]! - IMPACTS[low]!) * share);
  return sine / Math.sqrt(1 - sine * sine);
}
