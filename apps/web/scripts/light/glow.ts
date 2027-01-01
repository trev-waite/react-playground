import type { tracer } from "./trace";

type Soup = { points: Float32Array; colors: Float32Array; normals: Float32Array; materials: Uint8Array };

/**
 * Light straight from the signs, windows and lamps of a night world. Picks points on the
 * glowing triangles, brightest and largest most often, and adds those each place can see.
 */
export function glow({ points, colors, normals, materials }: Soup, radiance: Readonly<Record<number, number>>, cast: ReturnType<typeof tracer>["cast"], { samples, nearest }: { samples: number; nearest: number }) {
  const lights: { t: number; share: number; color: number[] }[] = [];
  let total = 0;
  for (let t = 0; t < materials.length; t++) {
    const shine = radiance[materials[t]!];
    if (!shine) continue;
    const e = (k: number) => points[t * 9 + 3 + k]! - points[t * 9 + k]!, g = (k: number) => points[t * 9 + 6 + k]! - points[t * 9 + k]!;
    const area = 0.5 * Math.hypot(e(1) * g(2) - e(2) * g(1), e(2) * g(0) - e(0) * g(2), e(0) * g(1) - e(1) * g(0));
    const color = [0, 1, 2].map(k => shine * colors[t * 3 + k]! ** 2);
    const power = area * (color[0]! + color[1]! + color[2]!);
    if (power < 1e-5) continue;
    total += power;
    lights.push({ t, share: total, color: color.map(v => (v * area) / power) });
  }
  const pick = (at: number) => {
    let low = 0, high = lights.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (lights[middle]!.share < at) low = middle + 1;
      else high = middle;
    }
    return lights[low]!;
  };
  let seed = 7;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  return (p: readonly number[]) => {
    const sum = [0, 0, 0];
    for (let i = 0; i < samples; i++) {
      const { t, color } = pick(((i + random()) / samples) * total);
      let u = random(), v = random();
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      const d = [0, 1, 2].map(k => points[t * 9 + k]! * (1 - u - v) + points[t * 9 + 3 + k]! * u + points[t * 9 + 6 + k]! * v - p[k]!);
      const far = Math.hypot(...d);
      const facing = -(d[0]! * normals[t * 3]! + d[1]! * normals[t * 3 + 1]! + d[2]! * normals[t * 3 + 2]!) / far;
      if (facing <= 0) continue;
      const hit = cast(p, d.map(v => v / far), far - 0.03);
      if (hit) continue;
      // A cell stands for the air around it, so nothing gets nearer than half its width.
      const gain = (facing * total) / (samples * 2 * Math.PI * Math.max(nearest * nearest, far * far));
      for (let k = 0; k < 3; k++) sum[k]! += color[k]! * gain;
    }
    return sum;
  };
}
