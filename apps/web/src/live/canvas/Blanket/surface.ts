import type { Cloth } from "./cloth";
import { COLUMNS, ROWS } from "./weave";

export const DETAIL = 3;
export const SURFACE_COLUMNS = (COLUMNS - 1) * DETAIL + 1;
export const SURFACE_ROWS = (ROWS - 1) * DETAIL + 1;
export const SURFACE_COUNT = SURFACE_COLUMNS * SURFACE_ROWS;
export const STRIDE = 10;
const CHANNELS = 5;

type Spline = { points: Int32Array; weights: Float32Array };

function catmullRom(t: number): [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
}

/** For each fine sample along `coarse` points: the four coarse points it blends and their Catmull-Rom weights. */
function splineOver(coarse: number): Spline {
  const fine = (coarse - 1) * DETAIL + 1;
  const points = new Int32Array(fine * 4);
  const weights = new Float32Array(fine * 4);
  for (let index = 0; index < fine; index++) {
    const segment = Math.min(coarse - 2, Math.floor(index / DETAIL));
    const blend = index === fine - 1 ? [0, 0, 1, 0] : catmullRom((index - segment * DETAIL) / DETAIL);
    points.set([Math.max(0, segment - 1), segment, segment + 1, Math.min(coarse - 1, segment + 2)], index * 4);
    weights.set(blend, index * 4);
  }
  return { points, weights };
}

const ACROSS = splineOver(COLUMNS);
const DOWN = splineOver(ROWS);
const coarse = new Float32Array(ROWS * COLUMNS * CHANNELS);
const across = new Float32Array(ROWS * SURFACE_COLUMNS * CHANNELS);
const smooth = new Float32Array(SURFACE_COUNT * CHANNELS);

export function surfaceIndices(): Uint16Array {
  const indices = new Uint16Array((SURFACE_COLUMNS - 1) * (SURFACE_ROWS - 1) * 6);
  let at = 0;
  for (let row = 0; row + 1 < SURFACE_ROWS; row++) {
    for (let column = 0; column + 1 < SURFACE_COLUMNS; column++) {
      const a = row * SURFACE_COLUMNS + column;
      const b = a + 1;
      const c = a + SURFACE_COLUMNS;
      const d = c + 1;
      indices.set([a, b, c, b, d, c], at);
      at += 6;
    }
  }
  return indices;
}

/** Writes a smooth surface through the cloth's points: position, normal, uv and flow for each vertex. */
export function fillSurface(cloth: Cloth, vertices: Float32Array) {
  const { position, flow } = cloth;
  for (let index = 0; index < ROWS * COLUMNS; index++) {
    const out = index * CHANNELS;
    coarse[out] = position[index * 3]!;
    coarse[out + 1] = position[index * 3 + 1]!;
    coarse[out + 2] = position[index * 3 + 2]!;
    coarse[out + 3] = flow[index * 2]!;
    coarse[out + 4] = flow[index * 2 + 1]!;
  }
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < SURFACE_COLUMNS; column++) {
      const k = column * 4;
      const p0 = (row * COLUMNS + ACROSS.points[k]!) * CHANNELS;
      const p1 = (row * COLUMNS + ACROSS.points[k + 1]!) * CHANNELS;
      const p2 = (row * COLUMNS + ACROSS.points[k + 2]!) * CHANNELS;
      const p3 = (row * COLUMNS + ACROSS.points[k + 3]!) * CHANNELS;
      const w0 = ACROSS.weights[k]!;
      const w1 = ACROSS.weights[k + 1]!;
      const w2 = ACROSS.weights[k + 2]!;
      const w3 = ACROSS.weights[k + 3]!;
      const out = (row * SURFACE_COLUMNS + column) * CHANNELS;
      for (let channel = 0; channel < CHANNELS; channel++) {
        across[out + channel] = w0 * coarse[p0 + channel]! + w1 * coarse[p1 + channel]! + w2 * coarse[p2 + channel]! + w3 * coarse[p3 + channel]!;
      }
    }
  }
  for (let row = 0; row < SURFACE_ROWS; row++) {
    const k = row * 4;
    const r0 = DOWN.points[k]! * SURFACE_COLUMNS;
    const r1 = DOWN.points[k + 1]! * SURFACE_COLUMNS;
    const r2 = DOWN.points[k + 2]! * SURFACE_COLUMNS;
    const r3 = DOWN.points[k + 3]! * SURFACE_COLUMNS;
    const w0 = DOWN.weights[k]!;
    const w1 = DOWN.weights[k + 1]!;
    const w2 = DOWN.weights[k + 2]!;
    const w3 = DOWN.weights[k + 3]!;
    for (let column = 0; column < SURFACE_COLUMNS; column++) {
      const out = (row * SURFACE_COLUMNS + column) * CHANNELS;
      for (let channel = 0; channel < CHANNELS; channel++) {
        smooth[out + channel] =
          w0 * across[(r0 + column) * CHANNELS + channel]! +
          w1 * across[(r1 + column) * CHANNELS + channel]! +
          w2 * across[(r2 + column) * CHANNELS + channel]! +
          w3 * across[(r3 + column) * CHANNELS + channel]!;
      }
    }
  }
  for (let row = 0; row < SURFACE_ROWS; row++) {
    const up = Math.max(0, row - DETAIL) * SURFACE_COLUMNS;
    const down = Math.min(SURFACE_ROWS - 1, row + DETAIL) * SURFACE_COLUMNS;
    for (let column = 0; column < SURFACE_COLUMNS; column++) {
      const here = row * SURFACE_COLUMNS + column;
      const left = (row * SURFACE_COLUMNS + Math.max(0, column - DETAIL)) * CHANNELS;
      const right = (row * SURFACE_COLUMNS + Math.min(SURFACE_COLUMNS - 1, column + DETAIL)) * CHANNELS;
      const above = (up + column) * CHANNELS;
      const below = (down + column) * CHANNELS;
      const ux = smooth[right]! - smooth[left]!;
      const uy = smooth[right + 1]! - smooth[left + 1]!;
      const uz = smooth[right + 2]! - smooth[left + 2]!;
      const vx = smooth[below]! - smooth[above]!;
      const vy = smooth[below + 1]! - smooth[above + 1]!;
      const vz = smooth[below + 2]! - smooth[above + 2]!;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      const out = here * STRIDE;
      const source = here * CHANNELS;
      vertices[out] = smooth[source]!;
      vertices[out + 1] = smooth[source + 1]!;
      vertices[out + 2] = smooth[source + 2]!;
      vertices[out + 3] = nx / length;
      vertices[out + 4] = ny / length;
      vertices[out + 5] = nz / length;
      vertices[out + 6] = column / (SURFACE_COLUMNS - 1);
      vertices[out + 7] = row / (SURFACE_ROWS - 1);
      vertices[out + 8] = smooth[source + 3]!;
      vertices[out + 9] = smooth[source + 4]!;
    }
  }
}
