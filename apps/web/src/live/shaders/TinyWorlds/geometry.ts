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
