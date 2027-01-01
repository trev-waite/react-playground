import { Mesh, STRIDE } from "../../src/live/shaders/TinyWorlds/mesh";
import type { Diorama } from "../../src/live/shaders/TinyWorlds/scene";

/** The static set's triangles as the browser draws them, with each one's color, material and outward normal. */
export function soup(scene: Pick<Diorama, "build" | "triangles">) {
  const mesh = new Mesh(scene.triangles ?? 25000);
  scene.build(mesh);
  const v = mesh.vertices();
  const count = v.length / STRIDE / 3;
  const points = new Float32Array(count * 9),
    colors = new Float32Array(count * 3),
    normals = new Float32Array(count * 3),
    materials = new Uint8Array(count);
  for (let t = 0; t < count; t++) {
    for (let corner = 0; corner < 3; corner++)
      for (let k = 0; k < 3; k++) points[t * 9 + corner * 3 + k] = v[(t * 3 + corner) * STRIDE + k]!;
    const a = t * 3 * STRIDE;
    for (let k = 0; k < 3; k++) colors[t * 3 + k] = v[a + 3 + k]!;
    materials[t] = Math.floor(v[a + 6]! / 4 + 0.5);
    // A carved model stores its own smooth normal; a flat face's comes from its winding.
    const packed = v[a + 7]!;
    let n: number[];
    if (packed) n = [(packed % 256) - 128, (Math.floor(packed / 256) % 256) - 128, Math.floor(packed / 65536) - 128];
    else {
      const p = points.subarray(t * 9, t * 9 + 9);
      const e1 = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!],
        e2 = [p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
      n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    }
    const length = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) normals[t * 3 + k] = n[k]! / length;
  }
  return { points, colors, normals, materials };
}

/** Changes whenever the static set does, so a bake that no longer matches its world is caught. */
export function fingerprint(points: Float32Array) {
  let hash = 2166136261;
  for (const value of points) {
    hash ^= Math.round(value * 256);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `${points.length / 9}:${hash.toString(36)}`;
}
