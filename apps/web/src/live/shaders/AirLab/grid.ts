import type { Mesh } from "./mesh";
import { cross, type V3 } from "./vectors";

export const gridNames = ["Draft", "Fast", "Standard", "Fine"] as const;
// Finest cells along the model at each detail, and across the front of one that is short for its width.
const along = [72, 145, 290, 430] as const,
  across = [30, 60, 100, 140] as const,
  // Low cars with wings.
  wheeled = [300, 600, 850, 1200] as const;

type Box = [V3, V3];
/** Wind tunnel around a model, before any grid exists. Boxes ask for a minimum refinement level. */
export type Plan = {
  levels: number;
  // Spacing of level 0; level l has dx0 / 2^l.
  dx0: number;
  origin: V3;
  // Tunnel size in level-0 bricks of four cells.
  size: V3;
  boxes: { level: number; box: Box }[];
  // Levels that every wall gets, and that edges, slots and thin parts get.
  flat: number;
  length: number;
  // The size the tunnel is laid out around: the length, or three widths of a blunt body.
  reach: number;
  bounds: { lo: V3; hi: V3 };
  speed: number;
  road: boolean;
  half: boolean;
  // How fast the road moves, as a share of the stream.
  belt: number;
  // Inlet speed in cells per step.
  lattice: number;
  // Seconds per level-0 step, and steps per model length travelled at the inlet speed.
  dt: number;
  through: number;
  reynolds: number;
  // Kinematic viscosity, and whether layers stay laminar: then nothing is modelled and walls simply grip.
  nu: number;
  laminar: boolean;
  // Whether the edges ease the air back to the free stream.
  sponge: boolean;
};

export const NU = 1.5e-5;
// Bricks a dispatch steps at the finest level. The GPU idles between dispatches, but memory for one is kept
// free, so each coarser level, stepping half as often, takes half as many.
const SLICE = 2048;

/** What the tunnel and its cells are sized by: the model's box, its length, the size of its front, and the finest cell at a detail. */
export function measures(mesh: Mesh, grid: number, road: boolean) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.xyz.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3]!, mesh.xyz[i]!);
    hi[i % 3] = Math.max(hi[i % 3]!, mesh.xyz[i]!);
  }
  if (road) lo[1] = 0;
  const X = hi[0]! - lo[0]!,
    H = hi[1]! - lo[1]!,
    W = (hi[2]! - lo[2]!) * (mesh.half ? 2 : 1);
  // Detail follows the chord or the frontal size; wakes and blockage the widest measure.
  const front = Math.sqrt(H * W),
    length = Math.max(X, front);
  return { lo, hi, X, H, W, front, length, cell: mesh.axles ? length / wheeled[grid]! : Math.max(length / along[grid]!, front / across[grid]!) };
}

/** Whether a fair part of a model's front is matched by faces that look straight back. */
function blunt({ xyz, half }: Mesh, front: number) {
  let back = 0;
  for (let t = 0; t < xyz.length; t += 9) {
    const [a, b] = [3, 6].map(k => [0, 1, 2].map(i => xyz[t + k + i]! - xyz[t + i]!)) as [V3, V3];
    const n = cross(a, b);
    if (n[0] > 0.8 * Math.hypot(...n)) back += (n[0] / 2) * (half ? 2 : 1);
  }
  return back > 0.2 * front;
}

/** Lays out the tunnel: 2.5 body sizes upstream, 5 downstream, 2 of headroom, with nested wake boxes. `seat` moves its grid by parts of a finest cell. */
export function layTunnel(mesh: Mesh, o: { speed: number; grid: number; road: boolean; belt: boolean; nu?: number; laminar?: boolean; cell?: number; seat?: V3 }): Plan {
  const nu = o.nu ?? NU;
  const { lo, hi, X, H, W, front: D, length: L, cell } = measures(mesh, o.grid, o.road);
  const S = Math.max(X, H, W / 2, 3 * D);
  const dx = o.cell ?? cell;
  // The far air gets about eight cells to the size of the model, however fine its surface is.
  const levels = 1 + Math.max(3, Math.round(Math.log2(S / 8 / dx)));
  const dx0 = dx * 2 ** (levels - 1),
    brick = 4 * dx0;
  const up = Math.ceil((2.5 * S) / brick),
    down = Math.ceil((hi[0]! - lo[0]! + 5 * S) / brick);
  const tall = Math.ceil((2 * S + H) / brick),
    wide = Math.ceil((2 * S + W / 2) / brick);
  const cy = (lo[1]! + hi[1]!) / 2,
    cz = (lo[2]! + hi[2]!) / 2;
  const [sx, sy, sz] = (o.seat ?? [0, 0, 0]).map(v => v * dx) as V3;
  const origin: V3 = [lo[0]! - up * brick + sx, o.road ? 0 : cy - tall * brick + sy, mesh.half ? 0 : cz - wide * brick + sz];
  const size: V3 = [up + down, o.road ? tall : 2 * tall, mesh.half ? wide : 2 * wide];
  const top = levels - 1;
  const around = (u: number, d: number, s: number): Box => [
    [lo[0]! - u, lo[1]! - (o.road ? 0 : s), mesh.half ? 0 : lo[2]! - s],
    [hi[0]! + d, hi[1]! + s, hi[2]! + s],
  ];
  // Behind a blunt back the pull is set where the air leaves the edges, so the finest cells run on past them. A
  // wing's is set at its nose and tail, and it needs none beyond. How far goes by the thinner way across.
  const thin = Math.min(H, W);
  const near = top - (mesh.axles ? 2 : Math.min(2, Math.max(blunt(mesh, H * W) ? 0 : 1, Math.floor(Math.log2(thin / 80 / dx)))));
  const boxes = [
    { level: near, box: around(0.06 * thin, 0.6 * thin, 0.12 * thin) },
    { level: near - 1, box: around(0.25 * thin, 2 * thin, 0.3 * thin) },
    { level: near - 2, box: around(0.4 * D, 3 * D, 0.5 * D) },
  ];
  // A fixed floor grows its own boundary layer ahead of the model; resolve it.
  if (o.road && !o.belt) boxes.push({ level: top - 1, box: [[lo[0]! - 1.6 * L, 0, 0], [hi[0]! + 0.5 * D, 0.045 * L, hi[2]! + 0.2 * W]] });
  const still = {
    levels,
    dx0,
    origin,
    size,
    boxes: boxes.filter(b => b.level > 0),
    flat: top - 1,
    length: L,
    reach: S,
    bounds: { lo: lo as V3, hi: hi as V3 },
    road: o.road,
    half: mesh.half,
    belt: o.road && o.belt ? 1 : 0,
    nu,
    laminar: o.laminar ?? false,
    sponge: true,
  };
  return atSpeed(still, o.speed);
}
/** A tunnel with its air at some speed. The grid is the same at all of them. */
export function atSpeed(p: Omit<Plan, "speed" | "lattice" | "dt" | "through" | "reynolds">, speed: number): Plan {
  // The method runs at a finite Mach number, so run at the real one where it is stable and quick.
  const lattice = Math.min(0.115, Math.max(0.08, speed / 343 / Math.sqrt(3)));
  return { ...p, speed, lattice, dt: (lattice * p.dx0) / speed, through: p.length / p.dx0 / lattice, reynolds: (speed * p.length) / p.nu };
}
/** A failure that less detail would mend. */
export class TooFine extends Error {}

/** Spacing at the finest level, in metres. */
export const finest = (p: Plan) => p.dx0 / 2 ** (p.levels - 1);

export type Tree = ReturnType<typeof grow>;

/**
 * How a step goes over a level's own bricks: in slices, in their order. It writes each brick `shift`
 * places behind where it was read, past everything the slice or a later one still reads. Bricks
 * beside a surface that hold no wall cell themselves step like open air, at half the cost. Appends
 * the order to `order`, which follows the neighbour table on the GPU. The level is `coarser` than the finest
 * by so many.
 */
export function schedule(r: { first: number; own: number }, near: Uint32Array, order: number[], isWall: (brick: number) => boolean, coarser = 0) {
  let gap = 0;
  for (let b = r.first; b < r.first + r.own; b++)
    for (let n = b * 28; n < b * 28 + 27; n++) {
      const o = near[n]! & 0x3fffffff;
      if (o >= r.first && o < r.first + r.own) gap = Math.max(gap, Math.abs(o - b));
    }
  const size = Math.max(256, SLICE >> coarser);
  const slices = [];
  for (let from = 0; from < r.own; from += size) {
    const lists: [number[], number[]] = [[], []];
    const done = Math.min(r.own, from + size);
    for (let b = r.first + from; b < r.first + done; b++) lists[isWall(b) ? 1 : 0].push(b);
    const [plain, wall] = lists.map(list => {
      const at = near.length + order.length;
      for (const b of list) order.push(b);
      return { at, count: list.length };
    }) as [{ at: number; count: number }, { at: number; count: number }];
    slices.push({ plain, wall, done });
  }
  return { slices, shift: gap + Math.min(size, r.own) };
}

/**
 * Builds the sparse grid: bricks of 4 x 4 x 4 cells in an octree that refines itself where the
 * surface bends, thins or nears another surface. Classifies cells, measures every wall link and
 * lists the cells exchanged between levels.
 */
export function grow(mesh: Pick<Mesh, "xyz" | "part" | "rotors">, p: Plan) {
  const CX = [0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0];
  const CY = [0, 0, 0, 1, -1, 0, 0, 1, -1, -1, 1, 0, 0, 0, 0, 1, -1, 1, -1];
  const CZ = [0, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, 1, -1, -1, 1, 1, -1, -1, 1];
  const WQ = [1 / 3, ...Array.from({ length: 6 }, () => 1 / 18), ...Array.from({ length: 12 }, () => 1 / 36)];
  const opp = (q: number) => (q % 2 ? q + 1 : q - 1);
  const SOLID = 0xffffffff,
    GHOST = 0xfffffffe,
    DIST = 0x80000000;
  const MIRROR_Y = 0x40000000,
    MIRROR_Z = 0x80000000;
  const WORDS = 16,
    GROUND = 255,
    REACH = 16,
    NARROW = 2;
  const M = p.levels,
    top = M - 1;
  const xyz = mesh.xyz;
  // Faces lying in the mirror plane close a half model but are no surface to the air.
  const inMirror = (t: number) => p.half && [2, 5, 8].every(k => Math.abs(xyz[t + k]!) < 1e-6 * p.length);
  const dxOf = (l: number) => p.dx0 / 2 ** l;

  // Surface samples no larger than half a finest brick: position and area vector.
  let samples = new Float32Array(1 << 20),
    ns = 0;
  const cell = dxOf(top);
  {
    const limit = (2 * cell) ** 2;
    const stack: number[] = [];
    for (let t = 0; t < xyz.length; t += 9) {
      if (inMirror(t)) continue;
      for (let k = 0; k < 9; k++) stack.push(xyz[t + k]!);
      while (stack.length) {
        const cz = stack.pop()!, cy = stack.pop()!, cx = stack.pop()!;
        const bz = stack.pop()!, by = stack.pop()!, bx = stack.pop()!;
        const az = stack.pop()!, ay = stack.pop()!, ax = stack.pop()!;
        const ab = (bx - ax) ** 2 + (by - ay) ** 2 + (bz - az) ** 2,
          bc = (cx - bx) ** 2 + (cy - by) ** 2 + (cz - bz) ** 2,
          ca = (ax - cx) ** 2 + (ay - cy) ** 2 + (az - cz) ** 2;
        const far = Math.max(ab, bc, ca);
        if (far > limit) {
          // Split the longest edge.
          if (far === ab) {
            const mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2;
            stack.push(ax, ay, az, mx, my, mz, cx, cy, cz, mx, my, mz, bx, by, bz, cx, cy, cz);
          } else if (far === bc) {
            const mx = (bx + cx) / 2, my = (by + cy) / 2, mz = (bz + cz) / 2;
            stack.push(ax, ay, az, bx, by, bz, mx, my, mz, ax, ay, az, mx, my, mz, cx, cy, cz);
          } else {
            const mx = (ax + cx) / 2, my = (ay + cy) / 2, mz = (az + cz) / 2;
            stack.push(ax, ay, az, bx, by, bz, mx, my, mz, mx, my, mz, bx, by, bz, cx, cy, cz);
          }
          continue;
        }
        if (ns + 6 > samples.length) {
          const g = new Float32Array(samples.length * 2);
          g.set(samples);
          samples = g;
        }
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        samples[ns] = (ax + bx + cx) / 3;
        samples[ns + 1] = (ay + by + cy) / 3;
        samples[ns + 2] = (az + bz + cz) / 3;
        samples[ns + 3] = (uy * vz - uz * vy) / 2;
        samples[ns + 4] = (uz * vx - ux * vz) / 2;
        samples[ns + 5] = (ux * vy - uy * vx) / 2;
        ns += 6;
      }
    }
  }

  // Dense brick windows per level, wide enough for the model, its boxes and the grading.
  type Level = { l: number; dx: number; lo: number[]; n: number[]; full: number[]; exist: Uint8Array; split: Uint8Array; id: Int32Array };
  const L: Level[] = [];
  const win: { lo: number[]; hi: number[] }[] = [];
  for (let l = top; l >= 0; l--) {
    const b = 4 * dxOf(l);
    const full = p.size.map(s => s * 2 ** l);
    let lo = [0, 0, 0],
      hi = [...full];
    if (l > 0) {
      lo = [0, 1, 2].map(a => Math.floor((p.bounds.lo[a]! - p.origin[a]!) / b) - 3);
      hi = [0, 1, 2].map(a => Math.ceil((p.bounds.hi[a]! - p.origin[a]!) / b) + 3);
      const child = win[l + 1];
      const stretch = (a: number, low: number, high: number) => {
        lo[a] = Math.min(lo[a]!, low - 3);
        hi[a] = Math.max(hi[a]!, high + 3);
      };
      if (child) for (let a = 0; a < 3; a++) stretch(a, child.lo[a]! >> 1, (child.hi[a]! + 1) >> 1);
      for (const { level, box } of p.boxes)
        if (level === l) for (let a = 0; a < 3; a++) stretch(a, Math.floor((box[0][a]! - p.origin[a]!) / b), Math.ceil((box[1][a]! - p.origin[a]!) / b));
      lo = lo.map(v => Math.max(0, v & ~1));
      hi = hi.map((v, a) => Math.min(full[a]!, (v + 1) & ~1));
    }
    win[l] = { lo, hi };
    const n = [0, 1, 2].map(a => hi[a]! - lo[a]!);
    const size = n[0]! * n[1]! * n[2]!;
    L[l] = { l, dx: dxOf(l), lo, n, full, exist: new Uint8Array(size), split: new Uint8Array(size), id: new Int32Array(size).fill(-1) };
  }
  // Window index of a brick, or -1 outside it.
  const at = (g: Level, x: number, y: number, z: number) => {
    const i = x - g.lo[0]!, j = y - g.lo[1]!, k = z - g.lo[2]!;
    return i < 0 || j < 0 || k < 0 || i >= g.n[0]! || j >= g.n[1]! || k >= g.n[2]! ? -1 : i + g.n[0]! * (j + g.n[1]! * k);
  };
  const brickOf = (g: Level, s: number, a: number) => Math.floor((samples[s + a]! - p.origin[a]!) / (4 * g.dx));
  /** Grows a set of bricks by `r` in every direction. */
  function dilate(g: Level, set: Uint8Array, r: number) {
    let cur = set;
    const [X, Y, Z] = g.n as V3;
    for (let a = 0; a < 3; a++) {
      const next = new Uint8Array(cur);
      const step = a === 0 ? 1 : a === 1 ? X : X * Y;
      for (let z = 0, i = 0; z < Z; z++)
        for (let y = 0; y < Y; y++)
          for (let x = 0; x < X; x++, i++) {
            if (!cur[i]) continue;
            const c = a === 0 ? x : a === 1 ? y : z,
              n = a === 0 ? X : a === 1 ? Y : Z;
            for (let k = 1; k <= r; k++) {
              if (c >= k) next[i - k * step] = 1;
              if (c + k < n) next[i + k * step] = 1;
            }
          }
      cur = next;
    }
    return cur;
  }
  const touched = (g: Level) => {
    const t = new Uint8Array(g.exist.length);
    for (let s = 0; s < ns; s += 6) {
      const i = at(g, brickOf(g, s, 0), brickOf(g, s, 1), brickOf(g, s, 2));
      if (i >= 0) t[i] = 1;
    }
    return t;
  };

  // Bricks at the wall level whose surface bends, creases or faces another surface.
  {
    const g = L[p.flat]!;
    const acc = new Float32Array(g.exist.length * 4);
    for (let s = 0; s < ns; s += 6) {
      const i = at(g, brickOf(g, s, 0), brickOf(g, s, 1), brickOf(g, s, 2));
      if (i < 0) continue;
      const nx = samples[s + 3]!, ny = samples[s + 4]!, nz = samples[s + 5]!;
      acc[i * 4] = acc[i * 4]! + nx;
      acc[i * 4 + 1] = acc[i * 4 + 1]! + ny;
      acc[i * 4 + 2] = acc[i * 4 + 2]! + nz;
      acc[i * 4 + 3] = acc[i * 4 + 3]! + Math.hypot(nx, ny, nz);
    }

    const sharp = new Uint8Array(g.exist.length);
    for (let i = 0; i < sharp.length; i++) {
      if (!acc[i * 4 + 3]) continue;
      const [nx, ny, nz, area] = [acc[i * 4]!, acc[i * 4 + 1]!, acc[i * 4 + 2]!, acc[i * 4 + 3]!];
      if (Math.hypot(nx, ny, nz) < 0.985 * area) sharp[i] = 1;
    }
    const f = L[top]!;
    const want = new Uint8Array(f.exist.length);
    for (let s = 0; s < ns; s += 6) {
      const x = brickOf(f, s, 0), y = brickOf(f, s, 1), z = brickOf(f, s, 2);
      const i = at(f, x, y, z);
      if (i < 0) continue;
      const near = p.road && samples[s + 1]! < 12 * cell;
      if (near) for (let j = 0; j <= y; j++) want[at(f, x, j, z)] = 1;
      if (near || sharp[at(g, x >> 1, y >> 1, z >> 1)]) want[i] = 1;
    }
    f.exist = dilate(f, want, 1);
  }
  // Every parent of a wanted brick splits; its level keeps one more brick around it, so levels
  // change by one at a time and the coarser side always covers the interpolation stencil.
  for (let l = top; l > 0; l--) {
    const c = L[l]!,
      g = L[l - 1]!;
    if (l === p.flat) {
      const t = dilate(c, touched(c), 1);
      for (let i = 0; i < t.length; i++) if (t[i]) c.exist[i] = 1;
    }
    for (const { level, box } of p.boxes) {
      if (level !== l) continue;
      const lo = [0, 1, 2].map(a => Math.max(0, Math.floor((box[0][a]! - p.origin[a]!) / (4 * c.dx)))),
        hi = [0, 1, 2].map(a => Math.min(c.full[a]!, Math.ceil((box[1][a]! - p.origin[a]!) / (4 * c.dx))));
      for (let z = lo[2]!; z < hi[2]!; z++) for (let y = lo[1]!; y < hi[1]!; y++) for (let x = lo[0]!; x < hi[0]!; x++) c.exist[at(c, x, y, z)] = 1;
    }
    const [X, Y] = c.n as V3;
    const each = (f: (x: number, y: number, z: number, i: number) => void) => {
      for (let i = 0; i < c.exist.length; i++) if (c.exist[i]) f((i % X) + c.lo[0]!, (Math.floor(i / X) % Y) + c.lo[1]!, Math.floor(i / (X * Y)) + c.lo[2]!, i);
    };
    each((x, y, z) => (g.split[at(g, x >> 1, y >> 1, z >> 1)] = 1));
    c.exist.fill(0);
    for (let i = 0; i < g.split.length; i++) {
      if (!g.split[i]) continue;
      const x = 2 * ((i % g.n[0]!) + g.lo[0]!), y = 2 * ((Math.floor(i / g.n[0]!) % g.n[1]!) + g.lo[1]!), z = 2 * (Math.floor(i / (g.n[0]! * g.n[1]!)) + g.lo[2]!);
      for (let k = 0; k < 8; k++) c.exist[at(c, x + (k & 1), y + ((k >> 1) & 1), z + (k >> 2))] = 1;
    }
    if (l - 1 === 0) g.exist.fill(1);
    else {
      const d = dilate(g, g.split, l - 1 >= top - 1 ? 1 : 2);
      for (let i = 0; i < d.length; i++) if (d[i]) g.exist[i] = 1;
    }
  }

  // Walls on each level's own lattice: link cuts, then a flood of the outside through uncut links.
  type Walls = {
    lo: number[];
    n: number[];
    slot: Int32Array; // brick -> wall brick, -1 when no triangle passes
    solid: Uint8Array; // per cell of a wall brick
    whole: Uint8Array; // per empty brick: 1 when inside
    cut: Int32Array; // per cell of a wall brick: cut record or -1
    delta: Uint8Array;
    plane: Float32Array;
    partOf: Uint8Array;
  };
  function cutWalls(g: Level): Walls {
    const dx = g.dx,
      b = 4 * dx;
    const lo = [0, 1, 2].map(a => Math.max(0, Math.floor((p.bounds.lo[a]! - p.origin[a]!) / b) - 2)),
      hi = [0, 1, 2].map(a => Math.min(g.full[a]!, Math.ceil((p.bounds.hi[a]! - p.origin[a]!) / b) + 2));
    const n = [0, 1, 2].map(a => hi[a]! - lo[a]!);
    const [BX, BY, BZ] = n as V3;
    const slot = new Int32Array(BX * BY * BZ).fill(-1);
    let used = 0,
      room = 4096,
      cuts = 0,
      cap = 1 << 16;
    let cut = new Int32Array(room * 64).fill(-1),
      barrier = new Uint8Array(room * 64);
    let delta = new Uint8Array(cap * 18),
      plane = new Float32Array(cap * 4),
      partOf = new Uint8Array(cap);
    const X = BX * 4,
      Y = BY * 4,
      Z = BZ * 4;
    const cellSlot = (x: number, y: number, z: number) => {
      const bi = (x >> 2) + BX * ((y >> 2) + BY * (z >> 2));
      let s = slot[bi]!;
      if (s < 0) {
        if (used === room) {
          room *= 2;
          const c = new Int32Array(room * 64).fill(-1);
          c.set(cut);
          cut = c;
          const q = new Uint8Array(room * 64);
          q.set(barrier);
          barrier = q;
        }
        s = slot[bi] = used++;
      }
      return s * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3);
    };
    const v = new Float64Array(9);
    const ox = p.origin[0] + (lo[0]! * 4 + 0.5) * dx,
      oy = p.origin[1] + (lo[1]! * 4 + 0.5) * dx,
      oz = p.origin[2] + (lo[2]! * 4 + 0.5) * dx;
    function record(x: number, y: number, z: number, q: number, t: number, part: number, nx: number, ny: number, nz: number) {
      const c = cellSlot(x, y, z);
      let s = cut[c]!;
      if (s < 0) {
        if (cuts === cap) {
          cap *= 2;
          const d = new Uint8Array(cap * 18);
          d.set(delta);
          delta = d;
          const f = new Float32Array(cap * 4);
          f.set(plane);
          plane = f;
          const q2 = new Uint8Array(cap);
          q2.set(partOf);
          partOf = q2;
        }
        s = cut[c] = cuts++;
        plane[s * 4 + 3] = -1;
      }
      const byte = Math.max(1, Math.min(255, Math.round(t * 255)));
      const old = delta[s * 18 + q - 1]!;
      if (!old || byte < old) delta[s * 18 + q - 1] = byte;
      const d = (x - v[0]!) * nx + (y - v[1]!) * ny + (z - v[2]!) * nz;
      const dist = Math.abs(d),
        cur = plane[s * 4 + 3]!;
      if (cur < 0 || dist < cur) {
        const sign = d >= 0 ? 1 : -1;
        plane[s * 4] = nx * sign;
        plane[s * 4 + 1] = ny * sign;
        plane[s * 4 + 2] = nz * sign;
        plane[s * 4 + 3] = dist;
        partOf[s] = part;
      }
      return c;
    }
    for (let tri = 0, T = xyz.length / 9; tri < T; tri++) {
      if (inMirror(tri * 9)) continue;
      for (let h = 0; h < 9; h += 3) {
        v[h] = (xyz[tri * 9 + h]! - ox) / dx;
        v[h + 1] = (xyz[tri * 9 + h + 1]! - oy) / dx;
        v[h + 2] = (xyz[tri * 9 + h + 2]! - oz) / dx;
      }
      const ax = v[3]! - v[0]!, ay = v[4]! - v[1]!, az = v[5]! - v[2]!;
      const bx = v[6]! - v[0]!, by = v[7]! - v[1]!, bz = v[8]! - v[2]!;
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const nl = Math.hypot(nx, ny, nz);
      if (!(nl > 1e-12)) continue;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const part = mesh.part[tri]!;
      for (let q = 1; q < 19; q += 2) {
        const dx1 = CX[q]!, dy1 = CY[q]!, dz1 = CZ[q]!;
        const i = dx1 ? 0 : dy1 ? 1 : 2,
          j = (i + 1) % 3,
          k = (i + 2) % 3;
        const dj = j === 0 ? dx1 : j === 1 ? dy1 : dz1,
          dk = k === 0 ? dx1 : k === 1 ? dy1 : dz1;
        // Shear along the link, so lattice lines become points in the j-k plane.
        const aj = v[j]! - dj * v[i]!, ak = v[k]! - dk * v[i]!;
        const bj = v[3 + j]! - dj * v[3 + i]!, bk = v[3 + k]! - dk * v[3 + i]!;
        const cj = v[6 + j]! - dj * v[6 + i]!, ck = v[6 + k]! - dk * v[6 + i]!;
        const j0 = Math.ceil(Math.min(aj, bj, cj) - 1e-9), j1 = Math.floor(Math.max(aj, bj, cj) + 1e-9);
        if (j0 > j1) continue;
        const k0 = Math.ceil(Math.min(ak, bk, ck) - 1e-9), k1 = Math.floor(Math.max(ak, bk, ck) + 1e-9);
        if (k0 > k1) continue;
        const det = (bj - aj) * (ck - ak) - (cj - aj) * (bk - ak);
        if (Math.abs(det) < 1e-14) continue;
        for (let J = j0; J <= j1; J++)
          for (let K = k0; K <= k1; K++) {
            const u = ((J - aj) * (ck - ak) - (K - ak) * (cj - aj)) / det;
            const w = ((K - ak) * (bj - aj) - (J - aj) * (bk - ak)) / det;
            if (u < -1e-9 || w < -1e-9 || u + w > 1 + 1e-9) continue;
            const hit = v[i]! + u * (v[3 + i]! - v[i]!) + w * (v[6 + i]! - v[i]!);
            const t0 = Math.floor(hit),
              t = hit - t0;
            const pj = J + t0 * dj, pk = K + t0 * dk;
            const px = i === 0 ? t0 : i === 1 ? pk : pj,
              py = i === 1 ? t0 : i === 2 ? pk : pj,
              pz = i === 2 ? t0 : i === 0 ? pk : pj;
            const qx = px + dx1, qy = py + dy1, qz = pz + dz1;
            const inP = px >= 0 && px < X && py >= 0 && py < Y && pz >= 0 && pz < Z;
            const inQ = qx >= 0 && qx < X && qy >= 0 && qy < Y && qz >= 0 && qz < Z;
            if (inP) {
              const c = record(px, py, pz, q + 1, t, part, nx, ny, nz);
              if (q < 7) barrier[c] = barrier[c]! | (q === 1 ? 1 : q === 3 ? 2 : 4);
            }
            if (inQ) record(qx, qy, qz, q, 1 - t, part, nx, ny, nz);
          }
      }
    }
    // Flood from the outside through cells clear of any surface; empty bricks move as one. Cells
    // at a surface are the shore: they open when reached, and lead on only a few cells further,
    // so narrow slots stay open while hollow parts with pinholes stay solid.
    const whole = new Uint8Array(slot.length).fill(1);
    const solid = new Uint8Array(used * 64).fill(1);
    const queue: number[] = [];
    let shore: number[] = [],
      inland = false;
    const visit = (x: number, y: number, z: number) => {
      const bi = (x >> 2) + BX * ((y >> 2) + BY * (z >> 2));
      const s = slot[bi]!;
      if (s < 0) {
        if (!whole[bi] || inland) return;
        whole[bi] = 0;
        queue.push(-1 - bi);
      } else {
        const c = s * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3);
        if (!solid[c]) return;
        if (cut[c]! < 0) {
          if (inland) return;
          queue.push(x + X * (y + Y * z));
        } else shore.push(x + X * (y + Y * z));
        solid[c] = 0;
      }
    };
    const blocked = (x: number, y: number, z: number, bit: number) => {
      const s = slot[(x >> 2) + BX * ((y >> 2) + BY * (z >> 2))]!;
      return s >= 0 && (barrier[s * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3)]! & bit) !== 0;
    };
    const around = (e: number, go: typeof visit) => {
      const x = e % X, y = Math.floor(e / X) % Y, z = Math.floor(e / (X * Y));
      if (x > 0 && !blocked(x - 1, y, z, 1)) go(x - 1, y, z);
      if (x < X - 1 && !blocked(x, y, z, 1)) go(x + 1, y, z);
      if (y > 0 && !blocked(x, y - 1, z, 2)) go(x, y - 1, z);
      if (y < Y - 1 && !blocked(x, y, z, 2)) go(x, y + 1, z);
      if (z > 0 && !blocked(x, y, z - 1, 4)) go(x, y, z - 1);
      if (z < Z - 1 && !blocked(x, y, z, 4)) go(x, y, z + 1);
    };
    visit(X - 1, Y - 1, Z - 1);
    while (queue.length) {
      const e = queue.pop()!;
      if (e < 0) {
        const bi = -1 - e;
        const x = (bi % BX) * 4, y = (Math.floor(bi / BX) % BY) * 4, z = Math.floor(bi / (BX * BY)) * 4;
        for (let a = 0; a < 4; a++)
          for (let c = 0; c < 4; c++) {
            if (x > 0 && !blocked(x - 1, y + a, z + c, 1)) visit(x - 1, y + a, z + c);
            if (x + 4 < X) visit(x + 4, y + a, z + c);
            if (y > 0 && !blocked(x + a, y - 1, z + c, 2)) visit(x + a, y - 1, z + c);
            if (y + 4 < Y) visit(x + a, y + 4, z + c);
            if (z > 0 && !blocked(x + a, y + c, z - 1, 4)) visit(x + a, y + c, z - 1);
            if (z + 4 < Z) visit(x + a, y + c, z + 4);
          }
        continue;
      }
      around(e, visit);
    }
    inland = true;
    for (let step = 0; step < 6; step++) {
      const from = shore;
      shore = [];
      for (const e of from) around(e, visit);
    }
    // Close gaps narrower than a link: walls both ways along one lattice line pump mass.
    for (let c = 0; c < used * 64; c++) {
      const s = cut[c]!;
      if (s < 0 || solid[c]) continue;
      for (let q = 1; q < 19; q += 2) {
        const a = delta[s * 18 + q - 1]!, d = delta[s * 18 + q]!;
        if (a && d && a + d < 255) {
          solid[c] = 1;
          break;
        }
      }
    }
    // Where a tyre meets the road the wedge closes below any cell size: give it a contact patch.
    if (p.road && lo[1] === 0)
      for (let x = 0; x < X; x++)
        for (let z = 0; z < Z; z++) {
          const at = (y: number) => {
            const s = slot[(x >> 2) + BX * ((y >> 2) + BY * (z >> 2))]!;
            return s < 0 ? -1 : s * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3);
          };
          const roof = [0, 1].findIndex(y => (at(y) >= 0 && (barrier[at(y)]! & 2) !== 0) || (at(y + 1) >= 0 && solid[at(y + 1)] === 1));
          for (let y = 0; y <= roof; y++) if (at(y) >= 0) solid[at(y)] = 1;
        }
    // Close gaps one cell wide: they pass no flow the grid could resolve, only ring.
    const shut = (x: number, y: number, z: number) => {
      if (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) return false;
      const b = (x >> 2) + BX * ((y >> 2) + BY * (z >> 2)),
        s = slot[b]!;
      return s < 0 ? whole[b] === 1 : solid[s * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3)] === 1;
    };
    for (let again = true; again; ) {
      again = false;
      for (let b = 0; b < slot.length; b++) {
        const s = slot[b]!;
        if (s < 0) continue;
        const bx = 4 * (b % BX), by = 4 * (Math.floor(b / BX) % BY), bz = 4 * Math.floor(b / (BX * BY));
        for (let c = 0; c < 64; c++) {
          const i = s * 64 + c;
          if (solid[i]) continue;
          const x = bx + (c & 3), y = by + ((c >> 2) & 3), z = bz + (c >> 4), k = cut[i]!;
          // delta[q - 1] is the wall on the far side of the link that arrives along q.
          const wall = (q: number, dx: number, dy: number, dz: number) => (k >= 0 && delta[k * 18 + q - 1]! > 0) || shut(x - dx, y - dy, z - dz);
          const walled = [0, 1, 2].filter(a => wall(1 + 2 * a, a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0) && wall(2 + 2 * a, a === 0 ? -1 : 0, a === 1 ? -1 : 0, a === 2 ? -1 : 0));
          if (walled.length) {
            solid[i] = 1;
            again = true;
          }
        }
      }
    }
    // Pockets the outside air can no longer reach are solid too.
    const reached = new Uint8Array(used * 64);
    const wet: number[] = [];
    const reach = (x: number, y: number, z: number) => {
      const s = slot[(x >> 2) + BX * ((y >> 2) + BY * (z >> 2))]!;
      const c = s * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3);
      if (s < 0 || solid[c] || reached[c]) return;
      reached[c] = 1;
      wet.push(x + X * (y + Y * z));
    };
    for (let b = 0; b < slot.length; b++) {
      if (slot[b]! >= 0 || whole[b]) continue;
      const x = 4 * (b % BX), y = 4 * (Math.floor(b / BX) % BY), z = 4 * Math.floor(b / (BX * BY));
      for (let a = 0; a < 4; a++)
        for (let c = 0; c < 4; c++) {
          if (x > 0) reach(x - 1, y + a, z + c);
          if (x + 4 < X) reach(x + 4, y + a, z + c);
          if (y > 0) reach(x + a, y - 1, z + c);
          if (y + 4 < Y) reach(x + a, y + 4, z + c);
          if (z > 0) reach(x + a, y + c, z - 1);
          if (z + 4 < Z) reach(x + a, y + c, z + 4);
        }
    }
    while (wet.length) around(wet.pop()!, reach);
    for (let c = 0; c < used * 64; c++) if (!reached[c]) solid[c] = 1;
    return { lo, n, slot, solid, whole, cut, delta, plane, partOf };
  }
  const walls = L.map(cutWalls);
  const wallBrick = (w: Walls, x: number, y: number, z: number) => {
    const i = x - w.lo[0]!, j = y - w.lo[1]!, k = z - w.lo[2]!;
    return i < 0 || j < 0 || k < 0 || i >= w.n[0]! || j >= w.n[1]! || k >= w.n[2]! ? -1 : i + w.n[0]! * (j + w.n[1]! * k);
  };
  /** Whether a cell of level l lies inside the body. */
  const isSolid = (w: Walls, x: number, y: number, z: number) => {
    const b = wallBrick(w, x >> 2, y >> 2, z >> 2);
    if (b < 0) return false;
    const s = w.slot[b]!;
    return s < 0 ? w.whole[b] === 1 : w.solid[s * 64 + (x & 3) + 4 * (y & 3) + 16 * (z & 3)] === 1;
  };

  // Number the bricks: brick 0 is a shared solid one, then per level its own bricks and its ghosts.
  // Its own run along whichever axis keeps neighbours' numbers closest, as the solver needs room for that gap.
  type Range = { first: number; own: number; ghost: number };
  const ranges: Range[] = [];
  const posX: number[] = [0], posY: number[] = [0], posZ: number[] = [0];
  // Bricks near a surface or the tunnel's sides, the only ones that may hold wall cells.
  const walled: boolean[] = [false];
  let bricks = 1;
  for (const g of L) {
    const w = walls[g.l]!;
    const [X, Y, Z] = g.n as V3;
    const kind = new Uint8Array(g.exist.length); // 1 plain, 2 wall, 3 ghost, 4 solid
    const pos = (i: number): V3 => [(i % X) + g.lo[0]!, (Math.floor(i / X) % Y) + g.lo[1]!, Math.floor(i / (X * Y)) + g.lo[2]!];
    const inside = (x: number, y: number, z: number) => {
      for (let c = 0; c < 64; c++) if (!isSolid(w, 4 * x + (c & 3), 4 * y + ((c >> 2) & 3), 4 * z + (c >> 4))) return false;
      return true;
    };
    for (let i = 0; i < kind.length; i++) {
      if (!g.exist[i] || g.split[i]) continue;
      const [x, y, z] = pos(i);
      const wb = wallBrick(w, x, y, z);
      if (wb >= 0 && inside(x, y, z)) {
        kind[i] = 4;
        continue;
      }
      let near = y === 0 || z === 0 || y === g.full[1]! - 1 || z === g.full[2]! - 1 || (g.l === 0 && (x === 0 || x === g.full[0]! - 1));
      for (let k = -1; k <= 1 && !near; k++)
        for (let j = -1; j <= 1 && !near; j++)
          for (let a = -1; a <= 1; a++) {
            const b = wallBrick(w, x + a, y + j, z + k);
            if (b >= 0 && (w.slot[b]! >= 0 || w.whole[b])) {
              near = true;
              break;
            }
          }
      kind[i] = near ? 2 : 1;
    }
    for (let i = 0; i < kind.length; i++) {
      if (kind[i] !== 1 && kind[i] !== 2) continue;
      const x = i % X, y = Math.floor(i / X) % Y, z = Math.floor(i / (X * Y));
      for (let k = Math.max(0, z - 1); k <= Math.min(Z - 1, z + 1); k++)
        for (let j = Math.max(0, y - 1); j <= Math.min(Y - 1, y + 1); j++)
          for (let a = Math.max(0, x - 1); a <= Math.min(X - 1, x + 1); a++) {
            const o = a + X * (j + Y * k);
            if (!kind[o]) kind[o] = 3;
          }
    }
    const r: Range = { first: bricks, own: 0, ghost: 0 };
    const span = [0, 1, 2].map(a => {
      const slab = new Uint32Array(g.n[a]! + 1);
      for (let i = 0; i < kind.length; i++) if (kind[i] === 1 || kind[i] === 2) slab[[i % X, Math.floor(i / X) % Y, Math.floor(i / (X * Y))][a]!]!++;
      return slab.reduce((most, n, k) => Math.max(most, n + (slab[k + 1] ?? 0)), 0);
    });
    const slow = span.indexOf(Math.min(...span)),
      order = [[1, 2, 0], [0, 2, 1], [0, 1, 2]][slow]!,
      strides = [1, X, X * Y];
    const number = (i: number, near: boolean) => {
      g.id[i] = bricks++;
      const [x, y, z] = pos(i);
      posX.push(x);
      posY.push(y);
      posZ.push(z);
      walled.push(near);
    };
    const [fast, mid] = order as V3;
    for (let c = 0; c < g.n[slow]!; c++)
      for (let b = 0; b < g.n[mid]!; b++)
        for (let a = 0; a < g.n[fast]!; a++) {
          const i = a * strides[fast]! + b * strides[mid]! + c * strides[slow]!;
          if (kind[i] !== 1 && kind[i] !== 2) continue;
          number(i, kind[i] === 2);
          r.own++;
        }
    for (let i = 0; i < kind.length; i++) {
      if (kind[i] !== 3) continue;
      number(i, false);
      r.ghost++;
    }
    for (let i = 0; i < kind.length; i++) if (kind[i] === 4) g.id[i] = 0;
    ranges.push(r);
  }

  const cells = new Uint32Array(bricks * 64);
  // One link from cell c along q: the neighbour-table slot (13 is the brick itself) and the cell there.
  const goSlot = new Uint8Array(64 * 19),
    goCell = new Uint8Array(64 * 19);
  for (let c = 0; c < 64; c++)
    for (let q = 0; q < 19; q++) {
      const x = (c & 3) + CX[q]!, y = ((c >> 2) & 3) + CY[q]!, z = (c >> 4) + CZ[q]!;
      goSlot[c * 19 + q] = 13 + (x >> 2) + 3 * (y >> 2) + 9 * (z >> 2);
      goCell[c * 19 + q] = (x & 3) + 4 * (y & 3) + 16 * (z & 3);
    }
  cells.fill(SOLID, 0, 64);
  // Per brick: the 27 bricks around it, itself in the middle, then its own packed position.
  const near = new Uint32Array(bricks * 28);
  const idAt = (g: Level, x: number, y: number, z: number) => {
    const i = at(g, x, y, z);
    return i < 0 ? -1 : g.id[i]!;
  };
  for (const g of L) {
    const r = ranges[g.l]!;
    for (let b = r.first; b < r.first + r.own + r.ghost; b++) {
      const x = posX[b]!, y = posY[b]!, z = posZ[b]!;
      for (let k = 0; k < 27; k++) {
        const nx = x + (k % 3) - 1;
        let ny = y + (Math.floor(k / 3) % 3) - 1,
          nz = z + Math.floor(k / 9) - 1,
          flag = 0;
        if (ny < 0 || ny >= g.full[1]!) {
          ny = y;
          flag |= MIRROR_Y;
        }
        if (nz < 0 || nz >= g.full[2]!) {
          nz = z;
          flag |= MIRROR_Z;
        }
        const id = idAt(g, nx, ny, nz);
        near[b * 28 + k] = ((id < 0 ? b : id) | flag) >>> 0;
      }
      if (x > 4095 || y > 1023 || z > 1023) throw new TooFine("The grid is too tall or too wide.");
      near[b * 28 + 27] = (x | (y << 12) | (z << 22)) >>> 0;
    }
  }

  // Flags first: inside, exchanged or solved.
  const isLeaf = (r: Range, id: number) => id >= r.first && id < r.first + r.own;
  for (const g of L) {
    const w = walls[g.l]!,
      r = ranges[g.l]!,
      last = g.full[0]! * 4 - 1;
    for (let b = r.first; b < r.first + r.own + r.ghost; b++) {
      const ghost = b >= r.first + r.own;
      if (!ghost && !walled[b]) continue;
      const bx = posX[b]! * 4, by = posY[b]! * 4, bz = posZ[b]! * 4;
      const body = wallBrick(w, bx >> 2, by >> 2, bz >> 2) >= 0;
      for (let c = 0; c < 64; c++) {
        const x = bx + (c & 3), i = b * 64 + c;
        if (body && isSolid(w, x, by + ((c >> 2) & 3), bz + (c >> 4))) cells[i] = SOLID;
        else if (ghost) cells[i] = GHOST;
        else if (g.l === 0 && (x === 0 || x === last)) cells[i] = GHOST;
      }
    }
  }
  // Ghost cells touching a level's own cells come from the parent, or from children.
  const OCTET = [0, 1, 4, 5, 16, 17, 20, 21];
  const fills: Uint32Array[] = [],
    folds: Uint32Array[] = [];
  const edge = new Uint8Array(64);
  /**
   * The parent cell a ghost at (x, y, z) reads around. A surface can pass through an open cell's
   * parent, or leave it solid; then the nearest open one stands in, or the ghost would act as a wall.
   */
  function source(g: Level, x: number, y: number, z: number) {
    const cellAt = (a: number, b: number, c: number) => {
      const id = idAt(g, a >> 2, b >> 2, c >> 2);
      return id > 0 ? id * 64 + (a & 3) + 4 * (b & 3) + 16 * (c & 3) : -1;
    };
    const isOpen = (i: number) => i >= 0 && cells[i] !== SOLID;
    const [px, py, pz] = [x >> 1, y >> 1, z >> 1] as V3;
    const own = cellAt(px, py, pz);
    if (own >= 0) for (let k = 0; k < 8; k++) if (isOpen(cellAt(px + (k & 1) * (x & 1 ? 1 : -1), py + ((k >> 1) & 1) * (y & 1 ? 1 : -1), pz + (k >> 2) * (z & 1 ? 1 : -1)))) return own;
    let best = -1,
      least = Infinity;
    for (let k = 0; k < 27; k++) {
      const [a, b, c] = [px + (k % 3) - 1, py + (Math.floor(k / 3) % 3) - 1, pz + Math.floor(k / 9) - 1] as V3;
      const far = (2 * a + 0.5 - x) ** 2 + (2 * b + 0.5 - y) ** 2 + (2 * c + 0.5 - z) ** 2;
      const i = cellAt(a, b, c);
      if (far < least && isOpen(i)) [best, least] = [i, far];
    }
    return best;
  }
  for (const g of L) {
    const r = ranges[g.l]!;
    const fill: number[] = [],
      fold: number[] = [];
    const [X, Y] = g.n as V3;
    for (let b = r.first + r.own; b < r.first + r.own + r.ghost; b++) {
      const x = posX[b]!, y = posY[b]!, z = posZ[b]!;
      edge.fill(0);
      for (let k = 0; k < 27; k++) {
        if (k === 13) continue;
        const sx = (k % 3) - 1, sy = (Math.floor(k / 3) % 3) - 1, sz = Math.floor(k / 9) - 1;
        if (!isLeaf(r, idAt(g, x + sx, y + sy, z + sz))) continue;
        for (let c = 0; c < 64; c++) {
          const cx = c & 3, cy = (c >> 2) & 3, cz = c >> 4;
          if ((sx && cx !== (sx > 0 ? 3 : 0)) || (sy && cy !== (sy > 0 ? 3 : 0)) || (sz && cz !== (sz > 0 ? 3 : 0))) continue;
          edge[c] = 1;
        }
      }
      const finer = g.split[x - g.lo[0]! + X * (y - g.lo[1]! + Y * (z - g.lo[2]!))] === 1;
      for (let c = 0; c < 64; c++) {
        // Cells no solved cell can see hold nothing, so probes must skip them.
        if (!edge[c]) cells[b * 64 + c] = SOLID;
        if (!edge[c]) continue;
        const i = b * 64 + c;
        const cx = x * 4 + (c & 3), cy = y * 4 + ((c >> 2) & 3), cz = z * 4 + (c >> 4);
        if (finer) {
          const id = idAt(L[g.l + 1]!, cx >> 1, cy >> 1, cz >> 1);
          const first = id * 64 + ((2 * cx) & 3) + 4 * ((2 * cy) & 3) + 16 * ((2 * cz) & 3);
          const open = id > 0 && OCTET.some(o => cells[first + o] !== SOLID);
          cells[i] = open ? GHOST : SOLID;
          if (open) fold.push(i, first);
        } else if (cells[i] !== SOLID) {
          const from = source(L[g.l - 1]!, cx, cy, cz);
          if (from < 0) cells[i] = SOLID;
          else fill.push(i, from);
        }
      }
    }
    fills.push(new Uint32Array(fill));
    folds.push(new Uint32Array(fold));
  }

  // Cell state one link away, through the mirror planes too.
  const solidAt = (b: number, c: number, q: number) => {
    const e = near[b * 28 + goSlot[c * 19 + q]!]!;
    const flip = (e & MIRROR_Y ? 12 : 0) ^ (e >= MIRROR_Z ? 48 : 0);
    return cells[(e & 0x3fffffff) * 64 + (goCell[c * 19 + q]! ^ flip)] === SOLID;
  };
  // Wall records: every solved cell with a cut link, a solid neighbour or the road below.
  let room = 1 << 16,
    total = 0;
  let records = new Uint32Array(room * WORDS),
    rf = new Float32Array(records.buffer);
  const parts: { part: number; start: number; end: number; rest: V3 }[][] = [];
  // Wall area of each part over solid at least three cells deep, and over less.
  const depth: Record<number, [number, number]> = {};
  const ds = new Uint8Array(18);
  function measure(g: Level) {
    const w = walls[g.l]!,
      r = ranges[g.l]!,
      start = total;
    for (let b = r.first; b < r.first + r.own; b++) {
      if (!walled[b]) continue;
      const wb = wallBrick(w, posX[b]!, posY[b]!, posZ[b]!);
      const ws = wb < 0 ? -1 : w.slot[wb]!;
      const road = p.road && posY[b] === 0;
      for (let c = 0; c < 64; c++) {
        const i = b * 64 + c;
        if (cells[i]! >= GHOST) continue;
        const lx = c & 3, ly = (c >> 2) & 3, lz = c >> 4;
        const s = ws < 0 ? -1 : w.cut[ws * 64 + c]!;
        const ground = road && ly === 0;
        let any = false;
        for (let q = 1; q < 19; q++) {
          let d = s >= 0 ? w.delta[s * 18 + q - 1]! : 0;
          if (!d && ((ground && CY[q]! > 0) || solidAt(b, c, opp(q)))) d = 128;
          if (d) {
            any = true;
          }
          ds[q - 1] = d;
        }
        if (!any) continue;
        let part = s >= 0 ? w.partOf[s]! : ground ? GROUND : 0;
        let nx = 0, ny = 1, nz = 0, h = 0.5;
        if (s >= 0 && !(ground && w.plane[s * 4 + 3]! > 0.5)) {
          nx = w.plane[s * 4]!;
          ny = w.plane[s * 4 + 1]!;
          nz = w.plane[s * 4 + 2]!;
          h = w.plane[s * 4 + 3]!;
          // With its centre on the surface a cell cannot tell the sides apart; its links can.
          let lean = 0;
          for (let q = 1; q < 19; q++) if (ds[q - 1]) lean += WQ[q]! * (CX[q]! * nx + CY[q]! * ny + CZ[q]! * nz);
          if (lean < 0 && h < 0.1) [nx, ny, nz] = [-nx, -ny, -nz];
        } else if (ground && (s >= 0 || ds.every((d, k) => !d || CY[k + 1]! > 0))) part = GROUND;
        else {
          // Only solid neighbours: estimate the plane from the links themselves.
          nx = ny = nz = 0;
          for (let q = 1; q < 19; q++) {
            if (!ds[q - 1]) continue;
            const m = 255 / (ds[q - 1]! * Math.hypot(CX[q]!, CY[q]!, CZ[q]!));
            nx += CX[q]! * m;
            ny += CY[q]! * m;
            nz += CZ[q]! * m;
          }
          const m = Math.hypot(nx, ny, nz) || 1;
          nx /= m;
          ny /= m;
          nz /= m;
          h = 1;
          for (let q = 1; q < 19; q++) if (ds[q - 1]) h = Math.min(h, (ds[q - 1]! / 255) * Math.abs(CX[q]! * nx + CY[q]! * ny + CZ[q]! * nz));
          // Its part is that of any cut cell beside it.
          if (!ground)
            for (let q = 1; q < 19; q++) {
              const a = posX[b]! * 4 + lx + CX[q]!, e = posY[b]! * 4 + ly + CY[q]!, f = posZ[b]! * 4 + lz + CZ[q]!;
              const o = a < 0 || e < 0 || f < 0 ? -1 : wallBrick(w, a >> 2, e >> 2, f >> 2);
              const k = o < 0 || w.slot[o]! < 0 ? -1 : w.cut[w.slot[o]! * 64 + (a & 3) + 4 * (e & 3) + 16 * (f & 3)]!;
              if (k >= 0) {
                part = w.partOf[k]!;
                break;
              }
            }
        }
        if (total === room) {
          room *= 2;
          const n = new Uint32Array(room * WORDS);
          n.set(records);
          records = n;
          rf = new Float32Array(records.buffer);
        }
        const e = total++ * WORDS;
        // What the solver may assume: 0 grip only, 1 one plane with a boundary layer, 2 a crevice.
        let kind = 1,
          area = 0;
        for (let q = 0; q < 18; q++) {
          if (!ds[q]) continue;
          records[e] = records[e]! | (1 << q);
          const lean = CX[q + 1]! * nx + CY[q + 1]! * ny + CZ[q + 1]! * nz;
          if (lean < -0.2) kind = 0;
          area += 6 * WQ[q + 1]! * lean;
        }
        // Crevices, where the normal soon meets another surface, get no boundary layer to model.
        for (let k = 1; k < NARROW && kind < 2; k++) {
          const a = Math.floor(posX[b]! * 4 + lx + 0.5 + k * nx), f = Math.floor(posY[b]! * 4 + ly + 0.5 + k * ny), v = Math.floor(posZ[b]! * 4 + lz + 0.5 + k * nz);
          if (f < 0) break;
          const o = a < 0 || v < 0 ? -1 : wallBrick(w, a >> 2, f >> 2, v >> 2);
          if (o < 0) continue;
          if (isSolid(w, a, f, v)) kind = 2;
          // Sheets thinner than a cell leave no solid cell, only a surface facing back.
          const m = w.slot[o]! < 0 ? -1 : w.cut[w.slot[o]! * 64 + (a & 3) + 4 * (f & 3) + 16 * (v & 3)]!;
          if (m >= 0 && w.plane[m * 4]! * nx + w.plane[m * 4 + 1]! * ny + w.plane[m * 4 + 2]! * nz < -0.3) kind = 2;
        }
        records[e + 5] = part;
        // Three cells of solid behind the wall, or this stretch of the part is too thin to trust.
        if (part !== GROUND) {
          let deep = 0;
          for (let d = h + 0.5; deep < 3; d++, deep++) {
            const y = Math.floor(posY[b]! * 4 + ly + 0.5 - d * ny), z = Math.floor(posZ[b]! * 4 + lz + 0.5 - d * nz);
            if (y >= 0 && z >= 0 && !isSolid(w, Math.floor(posX[b]! * 4 + lx + 0.5 - d * nx), y, z)) break;
          }
          (depth[part] ??= [0, 0])[deep === 3 ? 0 : 1] += Math.max(area, 0);
        }
        rf[e + 6] = nx;
        rf[e + 7] = ny;
        rf[e + 8] = nz;
        rf[e + 9] = Math.max(h, 0.02);
        // A still floor starts a length ahead of the model and slides along with the air before that, as
        // tunnels keep the slow air on theirs thin: thick, it chokes the gap under a model.
        if (part === GROUND) rf[e + 10] = p.origin[0] + (posX[b]! * 4 + lx + 0.5) * g.dx < p.bounds.lo[0]! - p.length ? 1 : p.belt;
        const rotor = p.belt ? mesh.rotors.find(o => o.part === part) : undefined;
        if (rotor) {
          // Rolling without slip on the belt: spin about z at belt speed / radius.
          const wx = p.origin[0] + (posX[b]! * 4 + lx + 0.5 - nx * h) * g.dx,
            wy = p.origin[1] + (posY[b]! * 4 + ly + 0.5 - ny * h) * g.dx,
            k = p.belt / rotor.radius;
          rf[e + 10] = -(wy - rotor.center[1]) * k;
          rf[e + 11] = (wx - rotor.center[0]) * k;
        }
        records[e + 13] = i;
        // Wall area this cell answers for, in cell faces: the pressure force its links carry.
        rf[e + 14] = Math.max(area, 0);
        records[e + 15] = kind;
      }
    }
    // Group by part so each part's loads sum over one range.
    const byPart = new Map<number, number[]>();
    for (let k = start; k < total; k++) {
      const part = records[k * WORDS + 5]!;
      if (!byPart.has(part)) byPart.set(part, []);
      byPart.get(part)!.push(k);
    }
    const old = records.slice(start * WORDS, total * WORDS);
    const pr: (typeof parts)[number] = [];
    let k = start;
    for (const [part, list] of [...byPart].sort((a, b) => a[0] - b[0])) {
      // Force that a uniform unit density deviation puts on these links, to re-reference pressure.
      const rest: V3 = [0, 0, 0];
      const first = k;
      for (const from of list) {
        const o = (from - start) * WORDS;
        records.set(old.subarray(o, o + WORDS), k * WORDS);
        cells[old[o + 13]!] = ++k;
        for (let q = 1; q < 19; q++) {
          if (!((old[o]! >> (q - 1)) & 1)) continue;
          rest[0] -= 2 * WQ[q]! * CX[q]!;
          rest[1] -= 2 * WQ[q]! * CY[q]!;
          rest[2] -= 2 * WQ[q]! * CZ[q]!;
        }
      }
      pr.push({ part, start: first, end: k, rest });
    }
    parts.push(pr);
  }
  L.forEach(measure);
  share();
  runs();

  /**
   * Links see a staircase, whose faces sit up to a cell from where the surface has them: enough to
   * misread the pressure around a sharp nose. So loads use the model's own area, each piece going
   * to the wall record closest to it. Records hold what that adds to their links' area.
   */
  function share() {
    const area = new Float32Array(total * 3);
    const { lo, hi } = p.bounds;
    const middle = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, p.half ? 0 : (lo[2] + hi[2]) / 2] as V3;
    // Some files wind their triangles inwards.
    let volume = 0;
    for (let s = 0; s < ns; s += 6) for (let a = 0; a < 3; a++) volume += (samples[s + a]! - middle[a]!) * samples[s + 3 + a]!;
    const out = volume < 0 ? -1 : 1;
    // Long thin triangles are cut into many slivers, so each cell keeps the records found around it.
    const known = [new Map<number, number[]>(), new Map<number, number[]>()];
    const around = (g: Level, home: number, cx: number, cy: number, cz: number, reach: number) => {
      const kept = known[reach - 1]!.get(home);
      if (kept) return kept;
      const list: number[] = [];
      for (let c = cz - reach; c <= cz + reach; c++)
        for (let b = cy - reach; b <= cy + reach; b++)
          for (let a = cx - reach; a <= cx + reach; a++) {
            const id = idAt(g, a >> 2, b >> 2, c >> 2);
            if (id <= 0) continue;
            const tag = cells[id * 64 + (a & 3) + 4 * (b & 3) + 16 * (c & 3)]!;
            if (tag === 0 || tag >= DIST || records[(tag - 1) * WORDS + 5] === GROUND) continue;
            const w = (tag - 1) * WORDS,
              h = rf[w + 9]!;
            list.push(tag - 1, a + 0.5 - h * rf[w + 6]!, b + 0.5 - h * rf[w + 7]!, c + 0.5 - h * rf[w + 8]!);
          }
      known[reach - 1]!.set(home, list);
      return list;
    };
    for (let s = 0; s < ns; s += 6) {
      const ax = out * samples[s + 3]!, ay = out * samples[s + 4]!, az = out * samples[s + 5]!;
      const size = Math.hypot(ax, ay, az);
      if (!size) continue;
      const nx = ax / size, ny = ay / size, nz = az / size;
      const px = samples[s]! - p.origin[0], py = samples[s + 1]! - p.origin[1], pz = samples[s + 2]! - p.origin[2];
      let best = -1,
        face = 1;
      for (let l = top; l >= 0; l--) {
        const g = L[l]!;
        const x = px / g.dx, y = py / g.dx, z = pz / g.dx;
        // The cell one step out from the surface: the level that solves it answers for this piece.
        const cx = Math.floor(x + nx), cy = Math.floor(y + ny), cz = Math.floor(z + nz);
        const i = at(g, cx >> 2, cy >> 2, cz >> 2);
        if (i < 0 || !g.exist[i] || g.split[i]) continue;
        const home = g.id[i]! * 64 + (cx & 3) + 4 * (cy & 3) + 16 * (cz & 3);
        // Buried in another part.
        if (cells[home] === SOLID) break;
        face = g.dx ** 2;
        let least = 4;
        for (let reach = 1; reach <= 2 && best < 0; reach++) {
          const near = around(g, home, cx, cy, cz, reach);
          for (let k = 0; k < near.length; k += 4) {
            const w = near[k]! * WORDS;
            if (rf[w + 6]! * nx + rf[w + 7]! * ny + rf[w + 8]! * nz < 0.3) continue;
            const far = (near[k + 1]! - x) ** 2 + (near[k + 2]! - y) ** 2 + (near[k + 3]! - z) ** 2;
            if (far < least) [best, least] = [near[k]!, far];
          }
        }
        break;
      }
      if (best < 0) continue;
      area[best * 3] = area[best * 3]! + ax / face;
      area[best * 3 + 1] = area[best * 3 + 1]! + ay / face;
      area[best * 3 + 2] = area[best * 3 + 2]! + az / face;
    }
    for (const level of parts)
      for (const q of level) {
        if (q.part === GROUND) continue;
        let real = 0,
          links = 0;
        for (let k = q.start; k < q.end; k++) {
          real += Math.hypot(area[k * 3]!, area[k * 3 + 1]!, area[k * 3 + 2]!);
          links += rf[k * WORDS + 14]!;
        }
        // Open sheets have one set of triangles for two wet sides; those keep to their links.
        if (real < 0.7 * links) continue;
        for (let k = q.start; k < q.end; k++)
          [CX, CY, CZ].forEach((C, a) => {
            let extra = area[k * 3 + a]!;
            for (let d = 1; d < 19; d++) if ((records[k * WORDS]! >> (d - 1)) & 1) extra -= 6 * WQ[d]! * C[d]!;
            rf[k * WORDS + 2 + a] = extra;
            q.rest[a] = q.rest[a]! - extra / 3;
          });
      }
  }

  /** How far air has run along the surface to reach each wall record, in that record's cells. */
  function runs() {
    const levelOf = (k: number) => parts.findIndex(q => q.length && k < q[q.length - 1]!.end);
    const at = new Float64Array(total * 3);
    const run = new Float64Array(total).fill(Infinity);
    const isRecord = (i: number) => cells[i]! > 0 && cells[i]! < GHOST;
    // Every record reachable over one link, through level changes.
    const beside = (k: number, l: number, see: (j: number) => void) => {
      const i = records[k * WORDS + 13]!,
        b = i >> 6,
        c = i & 63;
      for (let q = 1; q < 19; q++) {
        const slot = goSlot[c * 19 + q]!,
          nb = near[b * 28 + slot]!;
        if (nb >= MIRROR_Y || (slot !== 13 && nb === b)) continue;
        const d = goCell[c * 19 + q]!,
          j = nb * 64 + d;
        if (isRecord(j)) see(cells[j]! - 1);
        else if (cells[j] === GHOST) {
          const x = posX[nb]! * 4 + (d & 3), y = posY[nb]! * 4 + ((d >> 2) & 3), z = posZ[nb]! * 4 + (d >> 4);
          const up = l > 0 ? idAt(L[l - 1]!, x >> 3, y >> 3, z >> 3) : -1;
          if (up > 0 && isLeaf(ranges[l - 1]!, up)) {
            const o = up * 64 + ((x >> 1) & 3) + 4 * ((y >> 1) & 3) + 16 * ((z >> 1) & 3);
            if (isRecord(o)) see(cells[o]! - 1);
          }
          const down = l < top ? idAt(L[l + 1]!, x >> 1, y >> 1, z >> 1) : -1;
          if (down > 0 && isLeaf(ranges[l + 1]!, down)) {
            const o = down * 64 + ((2 * x) & 3) + 4 * ((2 * y) & 3) + 16 * ((2 * z) & 3);
            for (const e of OCTET) if (isRecord(o + e)) see(cells[o + e]! - 1);
          }
        }
      }
    };
    const levels = new Uint8Array(total);
    let queue: number[] = [];
    for (let k = 0; k < total; k++) {
      const l = levelOf(k),
        i = records[k * WORDS + 13]!,
        b = i >> 6,
        dx = L[l]!.dx;
      levels[k] = l;
      const cell = [posX[b]! * 4 + (i & 3), posY[b]! * 4 + ((i >> 2) & 3), posZ[b]! * 4 + ((i >> 4) & 3)];
      for (let a = 0; a < 3; a++) at[k * 3 + a] = (cell[a]! + 0.5 - rf[k * WORDS + 9]! * rf[k * WORDS + 6 + a]!) * dx;
    }
    // Air meets a surface where it faces the wind with nothing of it further upwind.
    for (let k = 0; k < total; k++) {
      if (records[k * WORDS + 5] === GROUND) {
        // Measure from the same leading edge and cell centre as the road speed, even beside a support.
        const cell = records[k * WORDS + 13]!;
        const x = (posX[cell >>> 6]! * 4 + (cell & 3) + 0.5) * L[levels[k]!]!.dx;
        run[k] = p.belt ? at[k * 3]! : Math.max(0, x + p.origin[0] - p.bounds.lo[0] + p.length);
        continue;
      }
      if (rf[k * WORDS + 6]! > -0.3 || records[k * WORDS + 15] === 2) continue;
      let first = true;
      const edge = at[k * 3]! - 0.3 * L[levels[k]!]!.dx;
      beside(k, levels[k]!, j => {
        if (records[j * WORDS + 5] !== GROUND && at[j * 3]! < edge) first = false;
      });
      if (!first) continue;
      run[k] = 0;
      queue.push(k);
    }
    while (queue.length) {
      const next: number[] = [];
      for (const k of queue)
        beside(k, levels[k]!, j => {
          if (records[j * WORDS + 5] === GROUND) return;
          // A sharp edge throws the layer off the surface, so beyond one it is never thin.
          const bend = [6, 7, 8].reduce((v, n) => v + rf[k * WORDS + n]! * rf[j * WORDS + n]!, 0);
          const far = run[k]! + (bend < 0.3 ? p.length : 0) + Math.hypot(at[j * 3]! - at[k * 3]!, at[j * 3 + 1]! - at[k * 3 + 1]!, at[j * 3 + 2]! - at[k * 3 + 2]!);
          if (far >= run[j]! - 1e-3 * L[levels[j]!]!.dx) return;
          run[j] = far;
          next.push(j);
        });
      queue = next;
    }
    // Surfaces no such spot leads to count from the nose of the model.
    for (let k = 0; k < total; k++) rf[k * WORDS + 1] = (Number.isFinite(run[k]!) ? run[k]! : at[k * 3]! - (p.bounds.lo[0]! - p.origin[0]!)) / L[levels[k]!]!.dx;
  }

  // Wall distance by carrying nearest wall points outward, finest level first.
  const closest = new Float32Array(bricks * 64 * 3).fill(NaN);
  let front = new Int32Array(1 << 20),
    nextFront = new Int32Array(1 << 20);
  function spread(g: Level) {
    const r = ranges[g.l]!,
      w = walls[g.l]!,
      dx = g.dx;
    const [ox, oy, oz] = p.origin;
    let count = 0;
    const seed = (i: number, x: number, y: number, z: number) => {
      closest[i * 3] = x;
      closest[i * 3 + 1] = y;
      closest[i * 3 + 2] = z;
      if (count === front.length) {
        const f = new Int32Array(2 * count);
        f.set(front);
        front = f;
      }
      front[count++] = i;
    };
    const end = r.first + r.own + r.ghost;
    for (let b = r.first; b < end; b++) {
      const wb = wallBrick(w, posX[b]!, posY[b]!, posZ[b]!);
      const s = wb < 0 ? -1 : w.slot[wb]!;
      if (s < 0) continue;
      for (let c = 0; c < 64; c++) {
        const k = w.cut[s * 64 + c]!;
        if (k < 0 || cells[b * 64 + c] === SOLID) continue;
        const h = w.plane[k * 4 + 3]!;
        seed(
          b * 64 + c,
          ox + (posX[b]! * 4 + (c & 3) + 0.5 - h * w.plane[k * 4]!) * dx,
          oy + (posY[b]! * 4 + ((c >> 2) & 3) + 0.5 - h * w.plane[k * 4 + 1]!) * dx,
          oz + (posZ[b]! * 4 + (c >> 4) + 0.5 - h * w.plane[k * 4 + 2]!) * dx,
        );
      }
    }
    const fold = folds[g.l]!;
    for (let e = 0; e < fold.length; e += 2)
      for (const o of OCTET) {
        const c = (fold[e + 1]! + o) * 3;
        if (Number.isNaN(closest[c]!)) continue;
        seed(fold[e]!, closest[c]!, closest[c + 1]!, closest[c + 2]!);
        break;
      }
    const reach = (REACH * dx) ** 2;
    while (count) {
      let found = 0;
      if (nextFront.length < count * 6) nextFront = new Int32Array(count * 6);
      for (let e = 0; e < count; e++) {
        const i = front[e]!,
          b = i >> 6,
          c = i & 63;
        const cx = closest[i * 3]!, cy = closest[i * 3 + 1]!, cz = closest[i * 3 + 2]!;
        for (let q = 1; q < 7; q++) {
          const slot = goSlot[c * 19 + q]!,
            d = goCell[c * 19 + q]!;
          const nb = near[b * 28 + slot]!;
          if (nb >= MIRROR_Y || (slot !== 13 && nb === b)) continue;
          const j = nb * 64 + d;
          if (cells[j] === SOLID) continue;
          const px = ox + (posX[nb]! * 4 + (d & 3) + 0.5) * dx,
            py = oy + (posY[nb]! * 4 + ((d >> 2) & 3) + 0.5) * dx,
            pz = oz + (posZ[nb]! * 4 + (d >> 4) + 0.5) * dx;
          const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy) + (pz - cz) * (pz - cz);
          if (d2 > reach) continue;
          const ex = px - closest[j * 3]!, ey = py - closest[j * 3 + 1]!, ez = pz - closest[j * 3 + 2]!;
          // An unset neighbour compares as NaN and always takes the new point.
          if (ex * ex + ey * ey + ez * ez <= d2 * 1.001) continue;
          closest[j * 3] = cx;
          closest[j * 3 + 1] = cy;
          closest[j * 3 + 2] = cz;
          nextFront[found++] = j;
        }
      }
      [front, nextFront] = [nextFront, front];
      count = found;
    }
    for (let i = r.first * 64; i < (r.first + r.own) * 64; i++) {
      if (cells[i] !== 0 || Number.isNaN(closest[i * 3]!)) continue;
      const b = i >> 6,
        c = i & 63;
      const x = ox + (posX[b]! * 4 + (c & 3) + 0.5) * dx - closest[i * 3]!,
        y = oy + (posY[b]! * 4 + ((c >> 2) & 3) + 0.5) * dx - closest[i * 3 + 1]!,
        z = oz + (posZ[b]! * 4 + (c >> 4) + 0.5) * dx - closest[i * 3 + 2]!;
      cells[i] = (DIST | Math.round((Math.sqrt(x * x + y * y + z * z) / dx) * 4096)) >>> 0;
    }
  }
  for (let l = top; l >= 0; l--) spread(L[l]!);

  const order: number[] = [];
  const passes = ranges.map((r, l) =>
    schedule(
      r,
      near,
      order,
      b => {
        if (!walled[b]) return false;
        for (let c = b * 64; c < b * 64 + 64; c++) if (cells[c] !== 0 && (cells[c]! < DIST || cells[c]! >= GHOST)) return true;
        return false;
      },
      top - l,
    ),
  );
  const table = new Uint32Array(near.length + order.length);
  table.set(near);
  table.set(order, near.length);

  return {
    bricks,
    // Cells solved, not counting ghosts.
    solved: ranges.reduce((a, r) => a + r.own * 64, 0),
    cells,
    // Each brick's neighbours and place, then the order the levels step their bricks in.
    near: table,
    passes,
    records: records.slice(0, total * WORDS),
    // Parts that are mostly thinner than three cells.
    thin: Object.entries(depth).flatMap(([part, [deep, shallow]]) => (shallow > deep ? [Number(part)] : [])),
    sketchy: Object.values(depth).reduce((sum, [deep, shallow]) => sum + shallow - deep, 0) > 0,
    levels: L.map((g, l) => ({ ...ranges[l]!, dx: g.dx, lo: g.lo as V3, n: g.n as V3, id: g.id, parts: parts[l]!, fill: fills[l]!, fold: folds[l]! })),
  };
}
