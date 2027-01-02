/**
 * Bakes how much of each window every point of a car's cabin can see, so that the light of the city it drives through
 * falls where it would. The shader multiplies each window's share by whatever shines in at that moment.
 * `bun scripts/bakeCabin.ts`.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { openings, parts, steering, wheel } from "../src/live/shaders/TinyWorlds/interior";
import type { Mesh } from "../src/live/shaders/TinyWorlds/mesh";
import { pack } from "./light/pack";
import { fingerprint, soup } from "./light/soup";
import { tracer } from "./light/trace";

const CELL = 0.06, SIDE = 8;

/** The cabin with its wheel in place. */
export const cabin = {
  build(m: Mesh) {
    for (const part of parts) part(m);
    m.place(wheel.at[0], wheel.at[2], 0, wheel.at[1], 0, -wheel.tilt);
    steering(m);
  },
  triangles: 100000,
};

if (import.meta.main) {
  const { points } = soup(cabin), { cast } = tracer(points), started = performance.now();
  const origin = [-0.81, 0.18, -1.53], size = [27, 19, 45] as const, cells = size[0] * size[1] * size[2];
  const seen = openings.map(() => new Float32Array(cells)), solid = new Uint8Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    const at = [cell % size[0], Math.floor(cell / size[0]) % size[1], Math.floor(cell / size[0] / size[1])], p = at.map((v, k) => origin[k]! + (v + 0.5) * CELL);
    // A point with something close by on nearly every side is inside a pad or a seat.
    let close = 0;
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) if (cast(p, d, 0.14, true)) close++;
    solid[cell] = Number(close >= 5);
    if (solid[cell]) continue;
    for (const [w, { at: middle, along, up, half }] of openings.entries()) {
      let clear = 0;
      for (let i = 0; i < SIDE * SIDE; i++) {
        const u = (((i % SIDE) + ((cell * 0.618 + i * 0.37) % 1)) / SIDE) * 2 - 1, v = ((Math.floor(i / SIDE) + ((cell * 0.381 + i * 0.71) % 1)) / SIDE) * 2 - 1;
        const to = p.map((c, k) => middle[k]! + along[k]! * u * half[0] + up[k]! * v * half[1] - c), far = Math.hypot(...to);
        if (!cast(p, to.map(c => c / far), far * 0.985, true)) clear++;
      }
      seen[w]![cell] = clear / (SIDE * SIDE);
    }
  }
  const [nx, ny, nz] = size;
  /** The average of the cells around each, leaving out solid ones. Solid cells take it, and the rest lean toward it. */
  const settle = (field: Float32Array, hold: number) => {
    const from = field.slice();
    for (let cell = 0; cell < cells; cell++) {
      const x = cell % nx, y = Math.floor(cell / nx) % ny, z = Math.floor(cell / nx / ny);
      let sum = 0, weight = 0;
      for (let dz = -1; dz <= 1; dz++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const X = x + dx, Y = y + dy, Z = z + dz, j = X + nx * (Y + ny * Z);
            if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz || solid[j]) continue;
            const w = 1 / (1 + Math.abs(dx) + Math.abs(dy) + Math.abs(dz));
            sum += w * from[j]!;
            weight += w;
          }
      if (weight) field[cell] = solid[cell] ? sum / weight : hold * from[cell]! + ((1 - hold) * sum) / weight;
    }
  };
  for (const field of seen) settle(field, 0.35);
  const [a, b, c, d] = seen as [Float32Array, Float32Array, Float32Array, Float32Array];
  const texels = pack(size, i => a[i]!, i => b[i]!, i => c[i]!, i => d[i]!);
  const module = `// Baked with scripts/bakeCabin.ts. Planes of how much of the screen, the left, the right and the back window each cell sees, as differences from a guess.
export const cabinLight = {
  origin: [${origin.join(", ")}],
  cell: ${CELL},
  size: [${size.join(", ")}],
  fingerprint: "${fingerprint(points)}",
  texels: ${JSON.stringify(texels)},
} as const;
`;
  await writeFile(path.resolve(import.meta.dirname, "../src/live/shaders/TinyWorlds/bakes/cabinLight.ts"), module);
  console.log(`cabin: ${size.join("×")} cells from ${points.length / 9} triangles in ${((performance.now() - started) / 1000).toFixed(1)}s`);
}
