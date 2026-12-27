import type { Plan, Tree } from "./grid";
import { type V3 } from "./vectors";

/** Words a brick of a level's own takes in the table: 27 neighbours, its place, and what its cells are. */
export const ROW = 31;
/** Words a brick of ghosts takes: which of its cells are used, the first one's place, and its neighbours' row if any are read. */
export const GHOST_ROW = 4;
/** Words of a wall cell. */
export const WALL = 8;
/** Flag above the 18 link bits and the two bits identifying the wall treatment. */
export const FLOOR = 1 << 20;
/** What the running mean holds for a solid cell, in its second word. */
export const NONE = "0x80000000u";
const OPEN = 0x80000000;

const SOLID = 0xffffffff,
  GHOST = 0xfffffffe,
  DIST = 0x80000000,
  ID = 0x3fffffff;

export type Packed = ReturnType<typeof pack>;

/** Two words for each brick that levels solve: the bits of its open cells. */
export function openCells(t: Packed) {
  const masks = new Uint32Array(2 * t.own).fill(0xffffffff);
  for (let b = 0; b < t.own; b++) {
    const at = t.near[b * ROW + 28]!;
    if (at >= OPEN) continue;
    for (let c = 0; c < 64; c++) if (t.tags[at * 64 + c] === SOLID) masks[2 * b + (c >> 5)] = masks[2 * b + (c >> 5)]! & ~(1 << (c & 31));
  }
  return masks;
}

const float = new Float32Array(1),
  word = new Uint32Array(float.buffer),
  half = (v: number) => {
    // To a 16-bit float, near enough for areas and speeds between 1e-4 and 1e4.
    float[0] = v;
    const b = word[0]!,
      e = ((b >>> 23) & 255) - 112;
    if (e <= 0) return 0;
    return ((b >>> 16) & 0x8000) | Math.min(0x7bff, (e << 10) + (((b & 0x7fffff) + 0x1000) >>> 13));
  };
const pair = (a: number, b: number) => ((a & 0xffff) | (b << 16)) >>> 0;
const snorm = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);

/**
 * The grid as the GPU holds it. Most of a plain layout goes on cells nobody reads: only a fifth of
 * the ghost cells touch a solved one, and most bricks are open air, where the distance to the
 * nearest wall is a plane. So ghosts are stored one by one, found by counting the bits set before
 * them in their brick's mask; only bricks with a wall keep a tag per cell; and the running mean covers
 * just what can be shown.
 */
export function pack(t: Tree, p: Plan) {
  // A level's own bricks come first, level after level. Then one solid brick, then all the ghosts.
  const ids = new Uint32Array(t.bricks);
  let own = 0,
    ghosts = 1;
  const firsts = t.levels.map(g => {
    for (let k = 0; k < g.own; k++) ids[g.first + k] = own++;
    return own - g.own;
  });
  for (const g of t.levels) for (let k = 0; k < g.ghost; k++) ids[g.first + g.own + k] = own + ghosts++;
  ids[0] = own;
  // Ghost bricks whose neighbours the exchange looks up, as it reads around cells in them.
  const isGhost = (b: number) => ids[b]! >= own;
  const looked = new Set<number>();
  for (const g of t.levels) for (const list of [g.fill, g.fold]) for (let i = 1; i < list.length; i += 2) if (isGhost(list[i]! >> 6)) looked.add(list[i]! >> 6);
  const order = t.passes.flatMap(s => s.slices.flatMap(c => [c.plain, c.wall])).reduce((n, c) => n + c.count, 0);
  const rows = own * ROW,
    extra = rows + ghosts * GHOST_ROW,
    orders = extra + looked.size * 28;
  const near = new Uint32Array(orders + order);
  const tags: number[] = [];
  const neighbours = (b: number, to: number) => {
    for (let k = 0; k < 27; k++) {
      const e = t.near[b * 28 + k]!;
      near[to + k] = (ids[e & ID]! | (e & ~ID)) >>> 0;
    }
    near[to + 27] = t.near[b * 28 + 27]!;
  };
  let held = 0;
  const masks = new Uint32Array(2);
  for (const g of t.levels) {
    for (let b = g.first; b < g.first + g.own; b++) {
      const to = ids[b]! * ROW,
        at = b * 64;
      neighbours(b, to);
      let open = true;
      for (let c = at; c < at + 64 && open; c++) open = t.cells[c] === 0 || (t.cells[c]! >= DIST && t.cells[c]! < GHOST);
      if (!open) {
        near[to + 28] = tags.length / 64;
        for (let c = at; c < at + 64; c++) tags.push(t.cells[c]!);
        continue;
      }
      near.set(plane(t.cells, at), to + 28);
    }
    for (let b = g.first + g.own; b < g.first + g.own + g.ghost; b++) {
      masks.fill(0);
      const first = held;
      for (let c = 0; c < 64; c++) {
        if (t.cells[b * 64 + c] === SOLID) continue;
        masks[c >> 5] = masks[c >> 5]! | (1 << (c & 31));
        held++;
      }
      near.set([masks[0]!, masks[1]!, first], rows + (ids[b]! - own) * GHOST_ROW);
    }
  }
  let row = extra;
  for (const b of looked) {
    near[rows + (ids[b]! - own) * GHOST_ROW + 3] = row;
    neighbours(b, row);
    row += 28;
  }
  // Lists name cells by their brick's new number. Those with open air all round the cells they read come first.
  const open = (n: number, x: number, y: number, z: number) => {
    const at = [(n & 3) + x, ((n >> 2) & 3) + y, ((n >> 4) & 3) + z] as V3;
    const e = t.near[(n >>> 6) * 28 + 13 + (at[0] >> 2) + 3 * (at[1] >> 2) + 9 * (at[2] >> 2)]!;
    const flip = (e & 0x40000000 ? 12 : 0) ^ (e >= 0x80000000 ? 48 : 0);
    return t.cells[(e & ID) * 64 + (((at[0] & 3) + 4 * (at[1] & 3) + 16 * (at[2] & 3)) ^ flip)] !== SOLID;
  };
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(k => [k & 1, (k >> 1) & 1, k >> 2] as V3);
  const wide = [-1, 0, 1, 2];
  const clearFill = (ghost: number, from: number) => {
    const way = [ghost & 1, (ghost >> 2) & 1, (ghost >> 4) & 1].map(v => 2 * v - 1) as V3;
    return corners.every(([x, y, z]) => open(from, x * way[0], y * way[1], z * way[2])) && open(from, -way[0], 0, 0) && open(from, 0, -way[1], 0) && open(from, 0, 0, -way[2]);
  };
  const clearFold = (_: number, first: number) => corners.every(([x, y, z]) => open(first, x, y, z)) && corners.every(([x, y, z]) => open(first, wide[3 * x]!, y, z) && open(first, x, wide[3 * y]!, z) && open(first, x, y, wide[3 * z]!));
  const sorted = (list: Uint32Array, clear: (a: number, b: number) => boolean) => {
    const sets: [number[], number[]] = [[], []];
    for (let i = 0; i < list.length; ) {
      // A brick's cells stay together.
      const from = i,
        b = list[i]! >>> 6;
      let all = true;
      for (; i < list.length && list[i]! >>> 6 === b; i += 2) all &&= clear(list[i]!, list[i + 1]!);
      for (let k = from; k < i; k++) sets[all ? 0 : 1].push((ids[list[k]! >>> 6]! << 6) | (list[k]! & 63));
    }
    return { cells: new Uint32Array(sets.flat()), clear: sets[0].length / 2 };
  };
  let next = orders;
  const lists = (at: number, count: number) => {
    const to = next;
    for (let k = 0; k < count; k++) near[next++] = ids[t.near[at + k]!]!;
    return { at: to, count };
  };
  const even = (n: number) => 16 * Math.ceil(n / 16);
  const levels = t.levels.map((g, l) => ({
    dx: g.dx,
    first: firsts[l]!,
    own: g.own,
    // How far a step moves the level's bricks along their ring, and the ring's length. Round numbers bring the
    // bricks back to where they began in fewer steps, and each place on the way takes a block of uniforms.
    shift: even(t.passes[l]!.shift),
    cap: even(g.own + even(t.passes[l]!.shift)),
    slices: t.passes[l]!.slices.map(s => ({ plain: lists(s.plain.at, s.plain.count), wall: lists(s.wall.at, s.wall.count), done: s.done })),
    parts: g.parts,
    fill: sorted(g.fill, clearFill),
    fold: sorted(g.fold, clearFold),
  }));

  // Wall cells, in half the words.
  const f = new Float32Array(t.records.buffer, t.records.byteOffset, t.records.length);
  const walls = new Uint32Array((t.records.length / 16) * WALL);
  for (let i = 0, o = 0; i < t.records.length; i += 16, o += WALL) {
    float[0] = f[i + 1]!;
    const cell = t.records[i + 13]!;
    const fixed = p.road && !p.belt && f[i + 10] === 0 && f[i + 7] === 1 && (cell & 12) === 0 && (t.near[(cell >>> 6) * 28 + 27]! & (1023 << 12)) === 0;
    walls.set(
      [
        t.records[i]! | (t.records[i + 15]! << 18) | (fixed ? FLOOR : 0),
        word[0]!,
        pair(half(f[i + 2]!), half(f[i + 3]!)),
        pair(half(f[i + 4]!), half(f[i + 14]!)),
        pair(snorm(f[i + 6]!), snorm(f[i + 7]!)),
        pair(snorm(f[i + 8]!), snorm(f[i + 9]! / 2)),
        pair(half(f[i + 10]!), half(f[i + 11]!)),
        (ids[cell >> 6]! << 6) | (cell & 63),
      ],
      o,
    );
  }

  // What can be shown: bricks around the model, and the ghosts at their seams that stand for finer cells.
  // The windows say where each brick of a level has its mean: from 0 its first cell's place over 64, from -2
  // down a row of the masks that follow the windows, and -1 for none.
  const { lo, hi } = p.bounds;
  const room = 0.35 * p.length + 0.65 * Math.max(hi[1] - lo[1], hi[2] - lo[2]);
  const inView = (g: Tree["levels"][number], b: number) => {
    const at = t.near[b * 28 + 27]!,
      size = 4 * g.dx;
    return [at & 4095, (at >>> 12) & 1023, at >>> 22].every((k, a) => {
      const from = p.origin[a]! + k * size;
      return from + 2 * size > lo[a]! - room && from - size < hi[a]! + room + (a ? 0 : 1.1 * p.length);
    });
  };
  const upstream = freeStream(t, p);
  const shown: number[] = [];
  const windows: number[] = [],
    seams: number[] = [],
    atlas: number[] = [];
  const total = t.levels.reduce((n, g) => n + g.id.length, 0);
  const starts = t.levels.map(g => {
    const start = windows.length;
    for (const b of g.id) {
      const solved = b >= g.first && b < g.first + g.own;
      atlas.push(solved ? ids[b]! : -1);
      if (solved && (b === upstream >> 6 || inView(g, b))) windows.push(shown.push(ids[b]!) - 1);
      else windows.push(b === 0 ? -2 : -1);
    }
    return start;
  });
  // Row 0 is a solid brick: none of its cells is held.
  seams.push(0, 0, 0);
  let folded = shown.length * 64;
  t.levels.forEach((g, l) => {
    const at = new Map<number, number>();
    g.id.forEach((b, i) => b >= g.first + g.own && at.set(ids[b]!, i));
    const fold = levels[l]!.fold.cells;
    for (let i = 0; i < fold.length; ) {
      const b = fold[i]! >>> 6;
      masks.fill(0);
      const first = folded;
      for (; i < fold.length && fold[i]! >>> 6 === b; i += 2, folded++) masks[(fold[i]! >> 5) & 1] = masks[(fold[i]! >> 5) & 1]! | (1 << (fold[i]! & 31));
      windows[starts[l]! + at.get(b)!] = -2 - seams.length / 3;
      seams.push(masks[0]!, masks[1]!, first);
    }
  });
  const upAt = shown.indexOf(ids[upstream >> 6]!) * 64 + (upstream & 63);
  return {
    solved: t.solved,
    thin: t.thin,
    sketchy: t.sketchy,
    levels,
    /** Bricks that levels solve; brick number `own` is solid, and ghosts follow. */
    own,
    ghosts,
    /** Ghost cells held. */
    held,
    /** Where the ghosts' rows start in the table. */
    rows,
    near,
    tags: tags.length ? new Uint32Array(tags) : new Uint32Array(64),
    walls,
    /** The mean's bricks in order, then come the seams' cells, `means` cells in all. */
    shown: new Uint32Array(shown),
    means: folded,
    /** The free stream's place in the mean. */
    upstream: Math.max(0, upAt),
    windows: t.levels.map((g, l) => ({ lo: g.lo, n: g.n as V3, at: starts[l]! })),
    places: new Int32Array([...windows, ...seams]),
    /** Which brick solves each place of the windows, or -1. */
    atlas: new Int32Array(atlas),
    seams: total,
  };
}

/** A cell well upstream, above and beside the model but clear of the sponges, where the air is as it arrives. */
function freeStream(t: Tree, p: Plan) {
  const g = t.levels[0]!;
  const [x, y, z] = [(1.2 * p.reach) / (4 * g.dx), 0.55 * p.size[1], 0.55 * p.size[2]].map(Math.floor) as V3;
  // Further upstream if finer cells have taken that place.
  for (let u = x; u > 0; u--) {
    const b = g.id[u + g.n[0] * (y + g.n[1] * z)]!;
    if (b > 0 && b < g.first + g.own) return b * 64;
  }
  return g.first * 64;
}

/** Distances to the nearest wall over an open brick as a plane: the middle's, and the slope along each axis, in cells. */
function plane(cells: Uint32Array, at: number) {
  let n = 0,
    mean = 0;
  const far = 24;
  const slope = [0, 0, 0];
  for (let c = 0; c < 64; c++) {
    const v = cells[at + c]! ? (cells[at + c]! & 0x7fffffff) / 4096 : far;
    if (v !== far) n++;
    mean += v / 64;
    [c & 3, (c >> 2) & 3, c >> 4].forEach((k, a) => (slope[a] = slope[a]! + (v * (k - 1.5)) / 80));
  }
  if (!n) return [OPEN | 0xffff, 0, 0].map(v => v >>> 0);
  const [a, b, c] = slope.map(s => snorm(s / 4)) as V3;
  return [(OPEN | Math.min(0xfffe, Math.round(mean * 1024))) >>> 0, pair(a, b), pair(c, 0)];
}
