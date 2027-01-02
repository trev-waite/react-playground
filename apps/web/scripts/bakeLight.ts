/**
 * Bakes each Tiny World's light ahead of time, the way a game ships light maps.
 * A ray tracer fills a coarse grid over the world: how much sky each point sees
 * (alpha) and the light bounced to it off nearby surfaces (RGB), which the sky
 * term leaves out.
 * The shaders sample the grid, so shade under eaves, color bleeding off sunlit
 * walls and dimming in narrow gaps come for free at run time, and moving models
 * pick up the same light as the set. `bun scripts/bakeLight.ts [world...]`.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { tracer } from "./light/trace";
import { pack } from "./light/pack";
import { fingerprint, soup } from "./light/soup";
import { glow } from "./light/glow";
import { GLOW, radiance } from "../src/live/shaders/TinyWorlds/materials";

const RAYS = 160;

type World = {
  file: string;
  name: string;
  sky: number[];
  sun: number[];
  radiance?: Readonly<Record<number, number>>;
  /** Width of a cell, how far a ray looks, and how many lights each cell tries. */
  grid?: { cell: number; reach: number; samples: number };
  /** Bakes the finer set drawn up close, not the whole world. */
  closeup?: boolean;
};
const tabletop = { cell: 0.75, reach: 36, samples: 64 };
const worlds: Record<string, World> = {
  reach: { file: "reach", name: "reach", sky: [0.66, 0.78, 0.92], sun: [1.15, 1.02, 0.86] },
  halftone: { file: "halftone", name: "halftone", sky: [0.62, 0.38, 0.62], sun: [1.05, 0.62, 0.52] },
  survey: { file: "survey", name: "survey", sky: [0.72, 0.76, 0.8], sun: [1.2, 1.04, 0.84] },
  onsen: { file: "onsen", name: "onsen", sky: [0.72, 0.74, 0.8], sun: [1.15, 1.0, 0.84] },
  cay: { file: "cay", name: "cay", sky: [0.18, 0.32, 0.58], sun: [0.38, 0.61, 0.92] },
  solstice: { file: "solstice", name: "solstice", sky: [0.74, 0.74, 0.76], sun: [1.2, 1.0, 0.78] },
  // Lit by its own signs and windows. The shader adds the sky, so nothing here counts it twice.
  nightshift: { file: "nightshift", name: "nightshift", sky: [0, 0, 0], sun: [0, 0, 0], radiance, closeup: true, grid: { ...tabletop, samples: 320 } },
  metropolis: { file: "nightshift", name: "nightshift", sky: [0, 0, 0], sun: [0, 0, 0], radiance, grid: { cell: 12, reach: 200, samples: 96 } },
};

/** Directions spread evenly over the sphere. */
const sphere = Array.from({ length: RAYS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / RAYS,
    r = Math.sqrt(1 - y * y),
    a = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), y, r * Math.sin(a)];
});

const root = path.resolve(import.meta.dirname, "../src/live/shaders/TinyWorlds");
const picked = process.argv.slice(2);
for (const key of picked.length ? picked : Object.keys(worlds)) {
  const world = worlds[key];
  if (!world) throw new Error(`No world named ${key}.`);
  const scene = (await import(path.join(root, `${world.file}.ts`)))[world.name];
  const { cell: CELL, reach: REACH, samples } = world.grid ?? tabletop;
  const set = soup(world.closeup ? scene.closeup : scene);
  const { points, colors, normals } = set;
  const { cast } = tracer(points);
  const signs = world.radiance && glow(set, world.radiance, cast, { samples, nearest: CELL * 0.53 });
  const [sx, sz] = scene.art?.sun ?? [-0.55, 0.38];
  const toSun = normalize([sx, 1, sz]);

  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, points[i + k]!);
      hi[k] = Math.max(hi[k]!, points[i + k]!);
    }
  const origin = lo.map(v => Math.floor(v / CELL) * CELL - CELL);
  const size = hi.map((v, k) => Math.ceil((v - origin[k]!) / CELL) + 2) as [number, number, number];
  const cells = size[0] * size[1] * size[2];
  const sky = new Float32Array(cells),
    bounce = new Float32Array(cells * 3),
    inside = new Uint8Array(cells);
  const center = (x: number, y: number, z: number) => [x, y, z].map((v, k) => origin[k]! + (v + 0.5) * CELL);
  // What the signs light directly, kept whole so the bounce below can look up what reached each surface.
  const direct = new Float32Array(signs ? cells * 3 : 0);
  if (signs)
    for (let cell = 0; cell < cells; cell++)
      direct.set(signs(center(cell % size[0], Math.floor(cell / size[0]) % size[1], Math.floor(cell / size[0] / size[1]))), cell * 3);

  const started = performance.now();
  for (let z = 0; z < size[2]; z++)
    for (let y = 0; y < size[1]; y++)
      for (let x = 0; x < size[0]; x++) {
        const cell = x + size[0] * (y + size[1] * z);
        const p = center(x, y, z);
        // Turn the ray set a different way in each cell, so neighbors do not share its gaps.
        const turn = ((cell * 0.618034) % 1) * 2 * Math.PI,
          c = Math.cos(turn),
          s = Math.sin(turn);
        let open = 0,
          weight = 0,
          backs = 0,
          r = 0,
          g = 0,
          b = 0;
        for (const [ux, uy, uz] of sphere) {
          const d = [ux! * c - uz! * s, uy!, ux! * s + uz! * c];
          const hit = cast(p, d, REACH);
          if (d[1]! > 0) weight += d[1]!;
          if (!hit) {
            if (d[1]! > 0) open += d[1]!;
            continue;
          }
          const t = hit.triangle;
          const n = [normals[t * 3]!, normals[t * 3 + 1]!, normals[t * 3 + 2]!];
          if (d[0]! * n[0]! + d[1]! * n[1]! + d[2]! * n[2]! > 0) {
            backs++;
            continue;
          }
          // One bounce: the surface's own sunlight and a share of sky, tinted by its color.
          const at = [p[0]! + d[0]! * hit.distance, p[1]! + d[1]! * hit.distance, p[2]! + d[2]! * hit.distance];
          if (signs) {
            const [u, v, w] = at.map((a, k) => Math.max(0, Math.min(size[k]! - 1, Math.floor((a + n[k]! * 0.4 - origin[k]!) / CELL))));
            const from = (u! + size[0] * (v! + size[1] * w!)) * 3;
            r += colors[t * 3]! ** 2 * direct[from]!;
            g += colors[t * 3 + 1]! ** 2 * direct[from + 1]!;
            b += colors[t * 3 + 2]! ** 2 * direct[from + 2]!;
            continue;
          }
          const facing = Math.max(0, n[0]! * toSun[0]! + n[1]! * toSun[1]! + n[2]! * toSun[2]!);
          const lit =
            facing > 0 && !cast([at[0]! + n[0]! * 0.01, at[1]! + n[1]! * 0.01, at[2]! + n[2]! * 0.01], toSun, REACH)
              ? facing
              : 0;
          const ambient = 0.35 + 0.15 * n[1]!;
          r += colors[t * 3]! * (lit * world.sun[0]! + ambient * world.sky[0]!);
          g += colors[t * 3 + 1]! * (lit * world.sun[1]! + ambient * world.sky[1]!);
          b += colors[t * 3 + 2]! * (lit * world.sun[2]! + ambient * world.sky[2]!);
        }
        // A cell whose rays mostly meet the backs of faces sits inside a solid.
        inside[cell] = Number(backs > RAYS * 0.2);
        sky[cell] = weight ? open / weight : 0;
        bounce[cell * 3] = r / RAYS;
        bounce[cell * 3 + 1] = g / RAYS;
        bounce[cell * 3 + 2] = b / RAYS;
      }

  // Neon spans far more light than a texel can hold in even steps, so its square root is stored.
  if (signs) for (let i = 0; i < bounce.length; i++) bounce[i] = 2 * Math.sqrt((bounce[i]! + direct[i]!) / GLOW);
  fillSolids(size, inside, sky, bounce);
  blur(size, sky, 1);
  // Bounced light changes slowly across a room, so it takes a wider blur than the sky term.
  blur(size, bounce, 3);
  if (!signs) blur(size, bounce, 3);
  const name = `${key}Light`;
  const texels = pack(
    size,
    i => bounce[i * 3]! / 2,
    i => bounce[i * 3 + 1]! / 2,
    i => bounce[i * 3 + 2]! / 2,
    i => sky[i]!,
  );
  const module = `// Baked with scripts/bakeLight.ts. Planes of bounced R, G, B at half scale and sky seen, as differences from a guess.
export const ${name} = {
  origin: [${origin.map(v => +v.toFixed(3)).join(", ")}],
  cell: ${CELL},
  size: [${size.join(", ")}],
  fingerprint: "${fingerprint(points)}",
  texels: ${JSON.stringify(texels)},
} as const;
`;
  await writeFile(path.join(root, "bakes", `${name}.ts`), module);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`${key}: ${size.join("×")} cells from ${points.length / 9} triangles in ${seconds}s`);
}

function normalize(v: number[]) {
  const l = Math.hypot(...v);
  return v.map(x => x / l);
}

/** Give each cell inside a solid the average of its open neighbors, so sampling near a wall does not darken. */
function fillSolids(size: readonly number[], inside: Uint8Array, sky: Float32Array, bounce: Float32Array) {
  const [nx, ny, nz] = size as [number, number, number];
  for (let pass = 0; pass < 6; pass++) {
    const next = inside.slice();
    for (let z = 0; z < nz; z++)
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) {
          const i = x + nx * (y + ny * z);
          if (!inside[i]) continue;
          let count = 0,
            s = 0,
            r = 0,
            g = 0,
            b = 0;
          for (const [dx, dy, dz] of [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, -1, 0],
            [0, 0, 1],
            [0, 0, -1],
          ] as const) {
            const X = x + dx,
              Y = y + dy,
              Z = z + dz;
            if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
            const j = X + nx * (Y + ny * Z);
            if (inside[j]) continue;
            count++;
            s += sky[j]!;
            r += bounce[j * 3]!;
            g += bounce[j * 3 + 1]!;
            b += bounce[j * 3 + 2]!;
          }
          if (!count) continue;
          sky[i] = s / count;
          bounce[i * 3] = r / count;
          bounce[i * 3 + 1] = g / count;
          bounce[i * 3 + 2] = b / count;
          next[i] = 0;
        }
    inside.set(next);
  }
}

/** Average each cell with its 26 neighbors, which settles the ray noise between cells. */
function blur(size: readonly number[], field: Float32Array, channels: number) {
  const [nx, ny, nz] = size as [number, number, number];
  const source = field.slice();
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        for (let k = 0; k < channels; k++) {
          let total = 0,
            weight = 0;
          for (let dz = -1; dz <= 1; dz++)
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const X = x + dx,
                  Y = y + dy,
                  Z = z + dz;
                if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
                const w = 1 / (1 + Math.abs(dx) + Math.abs(dy) + Math.abs(dz));
                total += w * source[(X + nx * (Y + ny * Z)) * channels + k]!;
                weight += w;
              }
          field[(x + nx * (y + ny * z)) * channels + k] = total / weight;
        }
}
