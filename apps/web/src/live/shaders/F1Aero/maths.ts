export const pi = Math.PI;
export const tau = 2 * pi;
export const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const bell = (x: number) => Math.exp(-x * x);
export const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

/** Solves a linear system by Gaussian elimination with partial pivoting. Each row ends with its right-hand side. Overwrites the rows. */
export function solveLinear(rows: Float64Array[]) {
  const n = rows.length;
  for (let j = 0; j < n; j++) {
    let pivot = j;
    for (let i = j + 1; i < n; i++) if (Math.abs(rows[i]![j]!) > Math.abs(rows[pivot]![j]!)) pivot = i;
    const top = rows[pivot]!;
    rows[pivot] = rows[j]!;
    rows[j] = top;
    for (let i = j + 1; i < n; i++) eliminate(rows[i]!, top, j);
  }
  const out = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const row = rows[i]!;
    let sum = row[n]!;
    for (let k = i + 1; k < n; k++) sum -= row[k]! * out[k]!;
    out[i] = sum / row[i]!;
  }
  return out;
}

function eliminate(row: Float64Array, top: Float64Array, column: number) {
  const f = row[column]! / top[column]!;
  for (let k = column + 1; k < top.length; k++) row[k] = row[k]! - f * top[k]!;
}

export type V = [number, number, number];

export const minus = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = ([x, y, z]: V, [a, b, c]: V): V => [y * c - z * b, z * a - x * c, x * b - y * a];

export function unit(v: V): V {
  const d = Math.hypot(...v) || 1;
  return [v[0] / d, v[1] / d, v[2] / d];
}

export const table = (points: [number, number][]) => (x: number) => {
  let k = 0;
  while (k < points.length && x >= points[k]![0]) k++;
  if (k === 0 || k === points.length) return points[k && k - 1]![1];
  const a = points[k - 1]!,
    b = points[k]!;
  return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
};

export const along = (a: V, b: V, t: number): V => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
