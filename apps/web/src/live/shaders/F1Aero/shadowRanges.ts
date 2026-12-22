import type { Batch } from "./batch";
import { stride } from "./mesher";

export const frontCutoff = 0.3,
  rearCutoff = 0.69;

// The colour pass and full shadow update use the original index order.
// Append only triangles that can enter each wing's shadow scissor for
// any ride height. Keep triangles spanning a cut in both relevant draws.
export function shadowRanges({ vertices, indices }: Batch) {
  const combined = new Uint32Array(indices.length * 3);
  combined.set(indices);
  let tail = indices.length;
  const count = vertices.length / stride;
  // Whether each vertex can reach the front cut (1) or the rear cut (2).
  const reach = new Uint8Array(count);
  for (let i = 0, p = 0; i < count; i++, p += stride) {
    const lightX = (ride: number) =>
      0.5 + 0.1605 * (vertices[p]! + 0.44 * (vertices[p + 1]! + ride * vertices[p + 9]!) + 1.78);
    reach[i] = (lightX(0.018) <= frontCutoff + 0.001 ? 1 : 0) | (lightX(0.095) >= rearCutoff - 0.001 ? 2 : 0);
  }
  let split = 0;
  for (const side of [1, 2]) {
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]!,
        b = indices[i + 1]!,
        c = indices[i + 2]!;
      if (!((reach[a]! | reach[b]! | reach[c]!) & side)) continue;
      combined[tail++] = a;
      combined[tail++] = b;
      combined[tail++] = c;
    }
    if (side === 1) split = tail - indices.length;
  }
  return { indices: combined.subarray(0, tail), split };
}
