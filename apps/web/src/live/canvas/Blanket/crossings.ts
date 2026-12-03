import { COLUMNS, COUNT } from "./weave";

const edges: number[] = [];
const triangles: number[] = [];
for (let index = 0; index < COUNT; index++) {
  const right = index % COLUMNS < COLUMNS - 1;
  const below = index + COLUMNS < COUNT;
  if (right) edges.push(index, index + 1);
  if (below) edges.push(index, index + COLUMNS);
  if (!right || !below) continue;
  edges.push(index, index + COLUMNS + 1);
  triangles.push(index, index + 1, index + COLUMNS + 1, index, index + COLUMNS + 1, index + COLUMNS);
}
const EDGES = Int32Array.from(edges, index => index * 3);
const TRIANGLES = Int32Array.from(triangles, index => index * 3);
const TRIANGLE_COUNT = TRIANGLES.length / 3;
const boxes = new Float64Array(TRIANGLE_COUNT * 6);
let cellStart = new Int32Array(0);
let cellItems = new Int32Array(0);

/** Layers pressed flat against the card's side touch edge to edge, which rounding must not take for a crossing. */
const TOUCH = 1e-9;

/** Whether the link from `a` to `b` passes through the triangle `i`, `j`, `k`, all offsets into `p`. */
function pierces(p: Float64Array, a: number, b: number, i: number, j: number, k: number): boolean {
  const ox = p[a]!;
  const oy = p[a + 1]!;
  const oz = p[a + 2]!;
  const dx = p[b]! - ox;
  const dy = p[b + 1]! - oy;
  const dz = p[b + 2]! - oz;
  const vx = p[i]!;
  const vy = p[i + 1]!;
  const vz = p[i + 2]!;
  const ex = p[j]! - vx;
  const ey = p[j + 1]! - vy;
  const ez = p[j + 2]! - vz;
  const fx = p[k]! - vx;
  const fy = p[k + 1]! - vy;
  const fz = p[k + 2]! - vz;
  const hx = dy * fz - dz * fy;
  const hy = dz * fx - dx * fz;
  const hz = dx * fy - dy * fx;
  const det = ex * hx + ey * hy + ez * hz;
  if (Math.abs(det) < 1e-9) return false;
  const sx = ox - vx;
  const sy = oy - vy;
  const sz = oz - vz;
  const u = (sx * hx + sy * hy + sz * hz) / det;
  if (u < TOUCH || u > 1 - TOUCH) return false;
  const qx = sy * ez - sz * ey;
  const qy = sz * ex - sx * ez;
  const qz = sx * ey - sy * ex;
  const v = (dx * qx + dy * qy + dz * qz) / det;
  if (v < TOUCH || u + v > 1 - TOUCH) return false;
  const t = (fx * qx + fy * qy + fz * qz) / det;
  return t > TOUCH && t < 1 - TOUCH;
}

/** Marks in `crossed` every point of a link that passes through the sheet, and of the triangle it passes through. */
export function findCrossings(p: Float64Array, spacing: number, width: number, height: number, crossed: Uint8Array): boolean {
  const inverse = 1 / (spacing * 1.5);
  const across = Math.ceil(width * inverse) + 1;
  const cells = across * (Math.ceil(height * inverse) + 1);
  if (cellStart.length <= cells) cellStart = new Int32Array(cells + 1);
  const start = cellStart.fill(0);
  let total = 0;
  for (let index = 0; index < TRIANGLE_COUNT; index++) {
    const i = TRIANGLES[index * 3]!;
    const j = TRIANGLES[index * 3 + 1]!;
    const k = TRIANGLES[index * 3 + 2]!;
    const top = Math.max(p[i + 2]!, p[j + 2]!, p[k + 2]!);
    const box = index * 6;
    boxes[box + 5] = top;
    if (top <= 0) continue;
    boxes[box] = Math.min(p[i]!, p[j]!, p[k]!);
    boxes[box + 1] = Math.min(p[i + 1]!, p[j + 1]!, p[k + 1]!);
    boxes[box + 2] = Math.min(p[i + 2]!, p[j + 2]!, p[k + 2]!);
    boxes[box + 3] = Math.max(p[i]!, p[j]!, p[k]!);
    boxes[box + 4] = Math.max(p[i + 1]!, p[j + 1]!, p[k + 1]!);
    const right = Math.floor(boxes[box + 3]! * inverse);
    const bottom = Math.floor(boxes[box + 4]! * inverse);
    for (let y = Math.floor(boxes[box + 1]! * inverse); y <= bottom; y++) {
      for (let x = Math.floor(boxes[box]! * inverse); x <= right; x++) {
        start[y * across + x]!++;
        total++;
      }
    }
  }
  if (total === 0) return false;
  if (cellItems.length < total) cellItems = new Int32Array(total * 2);
  for (let cell = 1; cell <= cells; cell++) start[cell]! += start[cell - 1]!;
  for (let index = 0; index < TRIANGLE_COUNT; index++) {
    const box = index * 6;
    if (boxes[box + 5]! <= 0) continue;
    const right = Math.floor(boxes[box + 3]! * inverse);
    const bottom = Math.floor(boxes[box + 4]! * inverse);
    for (let y = Math.floor(boxes[box + 1]! * inverse); y <= bottom; y++) {
      for (let x = Math.floor(boxes[box]! * inverse); x <= right; x++) cellItems[--start[y * across + x]!] = index;
    }
  }
  let found = false;
  for (let edge = 0; edge < EDGES.length; edge += 2) {
    const a = EDGES[edge]!;
    const b = EDGES[edge + 1]!;
    const high = Math.max(p[a + 2]!, p[b + 2]!);
    if (high <= 0) continue;
    const low = Math.min(p[a + 2]!, p[b + 2]!);
    const left = Math.min(p[a]!, p[b]!);
    const right = Math.max(p[a]!, p[b]!);
    const top = Math.min(p[a + 1]!, p[b + 1]!);
    const bottom = Math.max(p[a + 1]!, p[b + 1]!);
    const lastX = Math.floor(right * inverse);
    const lastY = Math.floor(bottom * inverse);
    for (let y = Math.floor(top * inverse); y <= lastY; y++) {
      for (let x = Math.floor(left * inverse); x <= lastX; x++) {
        const cell = y * across + x;
        for (let slot = start[cell]!, end = start[cell + 1]!; slot < end; slot++) {
          const index = cellItems[slot]!;
          const box = index * 6;
          if (low > boxes[box + 5]! || high < boxes[box + 2]! || left > boxes[box + 3]! || right < boxes[box]! || top > boxes[box + 4]! || bottom < boxes[box + 1]!) continue;
          const i = TRIANGLES[index * 3]!;
          const j = TRIANGLES[index * 3 + 1]!;
          const k = TRIANGLES[index * 3 + 2]!;
          if (a === i || a === j || a === k || b === i || b === j || b === k || !pierces(p, a, b, i, j, k)) continue;
          crossed[a / 3] = crossed[b / 3] = crossed[i / 3] = crossed[j / 3] = crossed[k / 3] = 1;
          found = true;
        }
      }
    }
  }
  return found;
}
