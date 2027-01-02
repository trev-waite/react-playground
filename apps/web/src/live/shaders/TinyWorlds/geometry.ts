import { STRIDE } from "./mesh";

const TRIANGLE = STRIDE * 3;
/**
 * Sorts triangles by which family claims their material, those no family claims first, and keeps their order
 * within one. Returns how many vertices each took. Each frame can lend the same `scratch`, as long as it is large enough.
 */
export function sortByFamily(source: Float32Array, families: readonly { readonly materials: readonly number[] }[] = [], scratch?: Float32Array) {
  const sizes = Array.from({ length: families.length + 1 }, () => 0);
  if (!families.length) return [source.length / STRIDE];
  const family = new Uint8Array(64);
  for (const [i, { materials }] of families.entries()) for (const material of materials) family[material] = i + 1;
  const of = (i: number) => family[Math.floor(source[i + 6]! / 4 + 0.5)]!;
  for (let i = 0; i < source.length; i += TRIANGLE) sizes[of(i)]! += 3;
  if (sizes.filter(Boolean).length < 2) return sizes;
  const sorted = scratch && scratch.length >= source.length ? scratch : new Float32Array(source.length);
  let total = 0;
  const next = sizes.map(size => (total += size) - size).map(first => first * STRIDE);
  for (let i = 0; i < source.length; i += TRIANGLE) {
    const k = of(i), to = next[k]!;
    for (let j = 0; j < TRIANGLE; j++) sorted[to + j] = source[i + j]!;
    next[k] = to + TRIANGLE;
  }
  source.set(sorted.subarray(0, source.length));
  return sizes;
}

/** Triangles of one family that lie near one another, largest first: which vertices they are, and the box round them. */
export interface Patch {
  first: number; size: number; family: number;
  low: readonly [number, number, number]; high: readonly [number, number, number];
  /** How many of its vertices belong to triangles at least as large as each of `grades`. */
  counts: readonly number[];
}
/** Sizes a patch can be cut off at, in model units. */
const grades: readonly number[] = Array.from({ length: 18 }, (_, i) => 0.004 * Math.SQRT2 ** i);
/** How many vertices of a patch are worth drawing when nothing smaller than `least` would show. */
export function worth({ size, counts }: Patch, least: number) {
  let i = -1;
  while (i + 1 < grades.length && grades[i + 1]! <= least) i++;
  return i < 0 ? size : counts[i]!;
}
/** A triangle shows while it is longer than a pixel, and a sliver while it is wider than a fifth of one. */
function extent(source: Float32Array, i: number) {
  const at = (corner: number, axis: number) => source[i + corner * STRIDE + axis]!;
  const ux = at(1, 0) - at(0, 0), uy = at(1, 1) - at(0, 1), uz = at(1, 2) - at(0, 2), vx = at(2, 0) - at(0, 0), vy = at(2, 1) - at(0, 1), vz = at(2, 2) - at(0, 2);
  const long = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz));
  return long && Math.min(long, (5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)) / long);
}

/**
 * Sorts each family's triangles, already together, by the square of ground they stand on, so that a view can leave out
 * the squares it does not reach, and what is too small to see in the rest. `cell` is how wide a square is.
 */
export function sortByPlace(source: Float32Array, sizes: readonly number[], cell: number): Patch[] {
  const patches: Patch[] = [];
  let start = 0;
  const extents = Float32Array.from({ length: source.length / TRIANGLE }, (_, i) => extent(source, i * TRIANGLE));
  for (const [family, size] of sizes.entries()) {
    const range = source.subarray(start * STRIDE, (start + size) * STRIDE), squares = new Map<number, number[]>();
    for (let i = 0; i < range.length; i += TRIANGLE) {
      const x = Math.floor((range[i]! + range[i + STRIDE]! + range[i + 2 * STRIDE]!) / 3 / cell), z = Math.floor((range[i + 2]! + range[i + STRIDE + 2]! + range[i + 2 * STRIDE + 2]!) / 3 / cell), key = (x + 512) * 1024 + z + 512;
      const square = squares.get(key);
      if (square) square.push(i);
      else squares.set(key, [i]);
    }
    const sorted = new Float32Array(range.length);
    let to = 0;
    for (const key of [...squares.keys()].sort((a, b) => a - b)) {
      const low = [Infinity, Infinity, Infinity] as [number, number, number], high = [-Infinity, -Infinity, -Infinity] as [number, number, number], first = start + to / STRIDE;
      const own = (i: number) => extents[start / 3 + i / TRIANGLE]!, square = squares.get(key)!.sort((a, b) => own(b) - own(a));
      const counts = grades.map(grade => {
        const end = square.findIndex(i => own(i) < grade);
        return 3 * (end < 0 ? square.length : end);
      });
      for (const i of square) {
        for (let j = 0; j < TRIANGLE; j++) sorted[to + j] = range[i + j]!;
        for (let corner = 0; corner < TRIANGLE; corner += STRIDE)
          for (let k = 0; k < 3; k++) {
            const v = sorted[to + corner + k]!;
            if (v < low[k]!) low[k] = v;
            if (v > high[k]!) high[k] = v;
          }
        to += TRIANGLE;
      }
      patches.push({ first, size: start + to / STRIDE - first, family, low, high, counts });
    }
    range.set(sorted);
    start += size;
  }
  return patches;
}

// Consume the triangle stream in place. Its index order is also the draw order for
// glass, shadow casters and articulated parts, so their existing spans still work.
function indexGeometry(source: Float32Array) {
  const words = new Uint32Array(source.buffer, source.byteOffset, source.length);
  const elements = new Uint32Array(source.length / STRIDE);
  // Adjacent triangles share most corners. A bounded hash table keeps scratch space
  // independent of model size. Collisions only cost a missed reuse.
  const recent = new Int32Array(16384).fill(-1);
  let used = 0;
  for (let i = 0; i < words.length; i += STRIDE) {
    let key = Math.imul(words[i]!, 0x9e3779b1);
    key ^= Math.imul(words[i + 1]!, 0x85ebca77);
    key ^= Math.imul(words[i + 2]!, 0xc2b2ae3d);
    const bucket = (key ^ (key >>> 16)) & (recent.length - 1);
    const previous = recent[bucket]!;
    // Preserve split normals, pigments, baked exposure and material boundaries.
    let same = previous !== -1;
    for (let k = 0; same && k < STRIDE; k++) same = words[i + k] === words[previous + k];
    if (same) {
      elements[i / STRIDE] = previous / STRIDE;
    } else {
      recent[bucket] = used;
      elements[i / STRIDE] = used / STRIDE;
      if (used !== i) for (let k = 0; k < STRIDE; k++) words[used + k] = words[i + k]!;
      used += STRIDE;
    }
  }
  // WebGL 2 reserves the largest element for primitive restart.
  return { vertices: source.subarray(0, used), indices: used / STRIDE <= 65535 ? new Uint16Array(elements) : elements };
}

// Preserve float positions, baked light and packed normals. RGB uses three bytes;
// the fourth stores inverse gain for highlights up to twice diffuse white.
export const STATIC_BYTES = 24;
export function packGeometry(source: Float32Array) {
  const { vertices, indices } = indexGeometry(source);
  const bytes = new Uint8ClampedArray(vertices.buffer, vertices.byteOffset, (vertices.length / STRIDE) * STATIC_BYTES);
  for (let i = 0, j = 0; i < vertices.length; i += STRIDE, j += STATIC_BYTES / 4) {
    vertices[j] = vertices[i]!;
    vertices[j + 1] = vertices[i + 1]!;
    vertices[j + 2] = vertices[i + 2]!;
    const r = vertices[i + 3]!,
      g = vertices[i + 4]!,
      b = vertices[i + 5]!;
    const gain = Math.min(510, Math.ceil(Math.max(1, r, g, b) * 255));
    const scale = (255 * 255) / gain;
    const k = j * 4 + 12;
    bytes[k] = r * scale;
    bytes[k + 1] = g * scale;
    bytes[k + 2] = b * scale;
    bytes[k + 3] = 510 - gain;
    vertices[j + 4] = vertices[i + 6]!;
    vertices[j + 5] = vertices[i + 7]!;
  }
  return { bytes, indices };
}
