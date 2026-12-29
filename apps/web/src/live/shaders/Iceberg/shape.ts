import type { Vector } from "@/live/kit/MeasuredBox/view";

/** Ice as a grid of distances to its surface, below zero inside. */

export const GRID = 64;
/** Bergs are laid out this much smaller than they are, in lengths that suit their lumps. */
const LARGE = 1.25;
/** The grid is a cube this far from its middle to each side. */
export const REACH = 3.6 * LARGE;
export const CELL = (2 * REACH) / GRID;
/** Every second cell each way stands for the ice around it when the berg is weighed. */
const STRIDE = 2;
const POINT_VOLUME = (CELL * STRIDE) ** 3;
/** How rough a break is, and how far across its lumps are. */
const ROUGH = 0.16;
const LUMP = 0.8;

/** A rough plane the ice broke along. The side kept is where `side` times `pastOf` is below 0. */
export type Cut = { way: Vector; edge: number; seed: number; side: 1 | -1 };

export type Shape = {
  /** Distance for each cell: x fastest, then y, then z. */
  grid: Float32Array;
  /** The same when the berg was whole, and every break since. */
  whole: Float32Array;
  cuts: readonly Cut[];
  /** Points spread evenly through the ice, as x, y, z. */
  points: Float32Array;
  center: Vector;
  volume: number;
  /** The mean square distance of the ice from its centre, about any axis. */
  spread: number;
  /** How far from its centre the ice reaches. */
  radius: number;
};

const at = (index: number) => ((index + 0.5) / GRID) * 2 * REACH - REACH;

function hash(x: number, y: number, z: number, seed: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(seed, 1103515245);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}

/** The same numbers from 0 to 1 for the same seed, so a berg known to float well can be grown again. */
function diceOf(seed: number) {
  let state = Math.imul(seed, 77);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Smooth noise from -1 to 1, about 1 unit from lump to lump. */
export function lumps(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const row = (j: number, k: number) => {
    const a = hash(ix, iy + j, iz + k, seed);
    return a + (hash(ix + 1, iy + j, iz + k, seed) - a) * u;
  };
  const low = row(0, 0) + (row(1, 0) - row(0, 0)) * v;
  const high = row(0, 1) + (row(1, 1) - row(0, 1)) * v;
  return low + (high - low) * w;
}

/** How far past a break a place is, against the way the piece went. */
export function pastOf({ way, edge, seed }: Cut, x: number, y: number, z: number): number {
  const past = x * way[0] + y * way[1] + z * way[2] - edge;
  // Roughness matters only near the break.
  if (past < -1.2 || past > 1.2) return past;
  return past + ROUGH * lumps(x / LUMP, y / LUMP, z / LUMP, seed) + ROUGH * 0.4 * lumps(x * 2.6, y * 2.6, z * 2.6, seed + 1);
}

/** Weighs what the grid holds. Null when there is hardly any ice. */
function weigh(grid: Float32Array, whole: Float32Array, cuts: readonly Cut[]): Shape | null {
  const found: number[] = [];
  const middle: [number, number, number] = [0, 0, 0];
  for (let k = 1; k < GRID; k += STRIDE) {
    for (let j = 1; j < GRID; j += STRIDE) {
      for (let i = 1; i < GRID; i += STRIDE) {
        if (grid[i + GRID * (j + GRID * k)]! > 0) continue;
        const x = at(i);
        const y = at(j);
        const z = at(k);
        found.push(x, y, z);
        middle[0] += x;
        middle[1] += y;
        middle[2] += z;
      }
    }
  }
  const count = found.length / 3;
  if (count < 12) return null;
  const center: Vector = [middle[0] / count, middle[1] / count, middle[2] / count];
  let spread = 0;
  let radius = 0;
  for (let i = 0; i < found.length; i += 3) {
    const far = (found[i]! - center[0]) ** 2 + (found[i + 1]! - center[1]) ** 2 + (found[i + 2]! - center[2]) ** 2;
    spread += (far * 2) / 3 / count;
    radius = Math.max(radius, far);
  }
  return { grid, whole, cuts, points: Float32Array.from(found), center, volume: count * POINT_VOLUME, spread, radius: Math.sqrt(radius) + CELL * 2.5 };
}

type Hull = { middle: Vector; planes: readonly (readonly [number, number, number, number])[] };

/** A lump with flat sides: a rounded box of these half sizes with planes sliced off it. */
function hull(middle: Vector, half: Vector, sides: number, random: () => number): Hull {
  const planes = Array.from({ length: sides }, (_, i) => {
    // Spread evenly over a sphere, then jostled.
    const y = 1 - ((i + 0.5) / sides) * 2;
    const turn = i * 2.399963 + random() * 1.1;
    const flat = Math.sqrt(1 - y * y);
    const [x, z] = [Math.cos(turn) * flat, Math.sin(turn) * flat];
    return [x, y, z, Math.hypot(half[0] * x, half[1] * y, half[2] * z) * (0.78 + 0.26 * random())] as const;
  });
  return { middle, planes };
}

function outsideOf({ middle, planes }: Hull, x: number, y: number, z: number): number {
  let most = -Infinity;
  for (const plane of planes) {
    const far = plane[0] * (x - middle[0]) + plane[1] * (y - middle[1]) + plane[2] * (z - middle[2]) - plane[3];
    if (far > most) most = far;
  }
  return most;
}

/** Grows a new berg, yielding after each few layers so the page is never held for all of it. */
export function* growBerg(seed: number): Generator<undefined, Shape, undefined> {
  const random = diceOf(seed);
  const lean = () => (random() - 0.5) * 2;
  // Widest about the waterline, narrowing below, with little above: anything else would not float this way up.
  const keel = hull([0, -1.1, 0], [3.25, 1.7, 2.8], 26, random);
  const shoulder = hull([lean() * 0.6, 0.35, lean() * 0.45], [1.3, 0.7, 1], 18, random);
  const peak = hull([shoulder.middle[0] + lean() * 0.4, 0.9, shoulder.middle[2] + lean() * 0.25], [0.55, 1.45, 0.46], 14, random);
  const grid = new Float32Array(GRID ** 3);
  let to = 0;
  for (let k = 0; k < GRID; k++) {
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const x = at(i) / LARGE;
        const y = at(j) / LARGE;
        const z = at(k) / LARGE;
        const bend = 0.26 * lumps(x * 0.8, y * 0.8, z * 0.8, seed) + 0.1 * lumps(x * 2.2, y * 2.2, z * 2.2, seed + 1);
        const narrow = 1 + 0.3 * Math.max(0, -y - 0.3);
        const low = outsideOf(keel, x * narrow, y, z * narrow);
        const mid = outsideOf(shoulder, x, y, z);
        const high = outsideOf(peak, x, y, z);
        // Joined with a soft crease rather than a sharp one.
        const one = Math.max(0, 0.4 - Math.abs(low - mid)) / 0.4;
        const body = Math.min(low, mid) - one * one * 0.1;
        const two = Math.max(0, 0.3 - Math.abs(body - high)) / 0.3;
        grid[to++] = (Math.min(body, high) - two * two * 0.075 + bend) * LARGE;
      }
    }
    yield;
  }
  return weigh(grid, grid, [])!;
}

/** How far the surface is from a place in the grid's own space, between cells. */
export function distanceAt({ grid }: Shape, x: number, y: number, z: number): number {
  const cell = (value: number) => Math.min(GRID - 1.001, Math.max(0, ((value + REACH) / (2 * REACH)) * GRID - 0.5));
  const gx = cell(x);
  const gy = cell(y);
  const gz = cell(z);
  const i = Math.floor(gx);
  const j = Math.floor(gy);
  const k = Math.floor(gz);
  const u = gx - i;
  const v = gy - j;
  const w = gz - k;
  const from = i + GRID * (j + GRID * k);
  const next = from + GRID * GRID;
  const a = grid[from]! + (grid[from + 1]! - grid[from]!) * u;
  const b = grid[from + GRID]! + (grid[from + GRID + 1]! - grid[from + GRID]!) * u;
  const c = grid[next]! + (grid[next + 1]! - grid[next]!) * u;
  const d = grid[next + GRID]! + (grid[next + GRID + 1]! - grid[next + GRID]!) * u;
  const low = a + (b - a) * v;
  return low + (c + (d - c) * v - low) * w;
}

export function slopeAt(shape: Shape, x: number, y: number, z: number): Vector {
  const e = CELL * 0.7;
  const slope = [distanceAt(shape, x + e, y, z) - distanceAt(shape, x - e, y, z), distanceAt(shape, x, y + e, z) - distanceAt(shape, x, y - e, z), distanceAt(shape, x, y, z + e) - distanceAt(shape, x, y, z - e)] as const;
  const size = Math.hypot(...slope) || 1;
  return [slope[0] / size, slope[1] / size, slope[2] / size];
}

/** Breaks off the `share` of a shape furthest toward `way`, along a rough plane, a slice at a time. Null if either part would be hardly anything. */
export function* split(shape: Shape, way: Vector, share: number, seed: number): Generator<undefined, { rest: Shape; piece: Shape } | null, undefined> {
  const { grid, points } = shape;
  const reaches = new Float32Array(points.length / 3);
  for (let i = 0; i < reaches.length; i++) reaches[i] = points[i * 3]! * way[0] + points[i * 3 + 1]! * way[1] + points[i * 3 + 2]! * way[2];
  const edge = reaches.toSorted()[Math.min(reaches.length - 1, Math.floor(reaches.length * (1 - share)))]!;
  const cut = { way, edge, seed, side: 1 } as const;
  const kept = new Float32Array(grid.length);
  const lost = new Float32Array(grid.length);
  for (let k = 0, to = 0; k < GRID; k++) {
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++, to++) {
        const past = pastOf(cut, at(i), at(j), at(k));
        kept[to] = Math.max(grid[to]!, past);
        lost[to] = Math.max(grid[to]!, -past);
      }
    }
    if (k % 4 === 3) yield;
  }
  const rest = weigh(kept, shape.whole, [...shape.cuts, cut]);
  yield;
  const piece = weigh(lost, shape.whole, [...shape.cuts, { ...cut, side: -1 }]);
  return rest && piece && { rest, piece };
}
