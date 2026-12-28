import type { V } from "../../src/live/shaders/F1Aero/maths";

// Potential flow in the thin layer of air along one curved wall. Blocky cells turn a wall's shallow swells into steps. Here
// the cells are bricks bent to follow it (trilinear finite elements), so a swell far shallower than the cells around it counts in full.

const corners = Array.from({ length: 8 }, (_, c) => [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1] as const);
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** How each corner's potential slopes at a place in a brick, and the brick's volume there. */
function slopes(points: V[], a: number, b: number, c: number) {
  const local = corners.map(([p, q, r]): V => [(p * (1 + q * b) * (1 + r * c)) / 8, (q * (1 + p * a) * (1 + r * c)) / 8, (r * (1 + p * a) * (1 + q * b)) / 8]);
  const along = [0, 1, 2].map(k => [0, 1, 2].map(axis => local.reduce((sum, g, n) => sum + g[k]! * points[n]![axis]!, 0)) as V) as [V, V, V];
  const across = [cross(along[1], along[2]), cross(along[2], along[0]), cross(along[0], along[1])] as const;
  const volume = along[0][0] * across[0][0] + along[0][1] * across[0][1] + along[0][2] * across[0][2];
  return { volume, slope: local.map(g => [0, 1, 2].map(axis => (g[0] * across[0][axis]! + g[1] * across[1][axis]! + g[2] * across[2][axis]!) / volume) as V) };
}

type Wall = {
  /** Corners along x and up y, their first place and the steps between them. */
  size: readonly [number, number];
  start: readonly [number, number];
  step: readonly [number, number];
  /** How far out the wall stands at each corner, NaN where there is none. Air lies on its +z side. */
  face: Float64Array;
  /** Distances from the wall, from 0. */
  away: readonly number[];
};

/** Shapes the bricks once, for any number of flows past the same wall. */
export function wallLayer({ size: [nx, ny], start, step, face, away }: Wall) {
  const deep = away.length,
    total = nx * ny * deep;
  const point = (q: number, k: number): V => [start[0] + (q % nx) * step[0], start[1] + Math.floor(q / nx) * step[1], face[q]! + away[k]!];
  /** Whether the wall fills the patch of its grid that starts at each corner. */
  const filled = new Uint8Array(nx * ny),
    meets = new Uint8Array(nx * ny);
  for (let q = 0; q < nx * (ny - 1); q++) {
    const around = [q, q + 1, q + nx, q + nx + 1];
    if (q % nx === nx - 1 || around.some(c => Number.isNaN(face[c]!))) continue;
    filled[q] = 1;
    for (const c of around) meets[c]!++;
  }
  const brick = (q: number, k: number) => {
    const ids = corners.map((_, c) => [q + (c & 1) + (c & 2 ? nx : 0), k + (c >> 2)] as const);
    return { ids: ids.map(([at, level]) => at * deep + level), points: ids.map(([at, level]) => point(at, level)) };
  };
  const members: number[] = [],
    stiffness: number[] = [],
    diagonal = new Float64Array(total);
  const gauss = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  for (let q = 0; q < nx * ny; q++)
    for (let k = 0; filled[q] && k < deep - 1; k++) {
      const { ids, points } = brick(q, k),
        block = new Float64Array(64);
      for (const a of gauss) for (const b of gauss) for (const c of gauss) {
        const { volume, slope } = slopes(points, a, b, c);
        for (let m = 0; m < 64; m++) {
          const p = slope[m >> 3]!,
            r = slope[m & 7]!;
          block[m]! += volume * (p[0] * r[0] + p[1] * r[1] + p[2] * r[2]);
        }
      }
      for (const [m, id] of ids.entries()) diagonal[id]! += block[9 * m]!;
      members.push(...ids);
      stiffness.push(...block);
    }
  const at = Int32Array.from(members),
    pull = Float64Array.from(stiffness);
  // The outer sheet and the wall's own rim take the potential of the air beyond.
  const fixed = Uint8Array.from({ length: total }, (_, id) => (id % deep === deep - 1 || meets[Math.floor(id / deep)]! < 4 ? 1 : 0));
  /** What each corner that is free to change pulls on its neighbours, into `out`. */
  function apply(x: Float64Array, out: Float64Array) {
    out.fill(0);
    for (let e = 0; e < at.length; e += 8)
      for (let m = 0; m < 8; m++) {
        const to = at[e + m]!;
        if (fixed[to]) continue;
        let sum = 0;
        for (let c = 0, w = 8 * (e + m); c < 8; c++) sum += pull[w + c]! * x[at[e + c]!]!;
        out[to]! += sum;
      }
  }
  const dot = (a: Float64Array, b: Float64Array) => {
    let sum = 0;
    for (let i = 0; i < total; i++) sum += a[i]! * b[i]!;
    return sum;
  };
  /** The flow past the wall, given the potential of the air around the layer. Conjugate gradients. */
  return (outer: (x: number, y: number, z: number) => number) => {
    const phi = Float64Array.from({ length: total }, (_, id) => (diagonal[id] ? outer(...point(Math.floor(id / deep), id % deep)) : 0));
    const left = new Float64Array(total),
      scaled = new Float64Array(total),
      image = new Float64Array(total);
    const scale = () => {
      for (let id = 0; id < total; id++) scaled[id] = left[id] ? left[id]! / diagonal[id]! : 0;
    };
    apply(phi, left);
    for (let id = 0; id < total; id++) left[id] = -left[id]!;
    scale();
    const direction = scaled.slice();
    let energy = dot(left, scaled);
    const enough = 1e-16 * energy;
    for (let round = 0; round < 3000 && energy > enough; round++) {
      apply(direction, image);
      const length = energy / dot(direction, image);
      for (let id = 0; id < total; id++) {
        phi[id]! += length * direction[id]!;
        left[id]! -= length * image[id]!;
      }
      scale();
      const previous = energy;
      energy = dot(left, scaled);
      for (let id = 0; id < total; id++) direction[id] = scaled[id]! + (energy / previous) * direction[id]!;
    }
    if (!(energy <= enough)) throw new Error("The air along the wall did not settle.");
    /** Velocity in the middle of a patch of the wall, that far off it, or null where there is no wall. */
    return (i: number, j: number, off: number): V | null => {
      const q = i + j * nx;
      if (i < 0 || j < 0 || i >= nx || j >= ny || !filled[q]) return null;
      let k = 0;
      while (k < deep - 2 && off >= away[k + 1]!) k++;
      const { ids, points } = brick(q, k);
      const { slope } = slopes(points, 0, 0, (2 * (off - away[k]!)) / (away[k + 1]! - away[k]!) - 1);
      return [0, 1, 2].map(axis => -ids.reduce((sum, id, m) => sum + phi[id]! * slope[m]![axis]!, 0)) as V;
    };
  };
}
