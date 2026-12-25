import * as grid from "air-solver/grid";

type V3 = [number, number, number];
const CX = [0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0];
const CY = [0, 0, 0, 1, -1, 0, 0, 1, -1, -1, 1, 0, 0, 0, 0, 1, -1, 1, -1];
const CZ = [0, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, 1, -1, -1, 1, 1, -1, -1, 1];
const SOLID = 0xffffffff,
  GHOST = 0xfffffffe;

/**
 * A plain box of one cell size, for flows with no body in them. Sides wrap round unless `solid` puts a wall
 * there, or `ends` makes the two x faces an inlet and an outlet. Walls lie on cell faces. `run` says how many cells of
 * wall the air has passed by then.
 */
export function boxTree(o: { bricks: V3; dx: number; solid?: (x: number, y: number, z: number) => boolean; moving?: (x: number, y: number, z: number) => V3; ends?: boolean; run?: (x: number) => number }) {
  const [BX, BY, BZ] = o.bricks;
  const own = BX * BY * BZ;
  const solid = o.solid ?? (() => false);
  const wrap = (v: number, n: number) => ((v % n) + n) % n;
  const idOf = (x: number, y: number, z: number) => 1 + wrap(x, BX) * BY * BZ + wrap(y, BY) * BZ + wrap(z, BZ);
  const near = new Uint32Array((own + 1) * 28);
  const cells = new Uint32Array((own + 1) * 64).fill(SOLID, 0, 64);
  const id = new Int32Array(own);
  const records: number[][] = [];
  const ends: number[] = [];
  const float = new Float32Array(1),
    word = new Uint32Array(float.buffer);
  const bits = (v: number) => ((float[0] = v), word[0]!);
  for (let bx = 0; bx < BX; bx++)
    for (let by = 0; by < BY; by++)
      for (let bz = 0; bz < BZ; bz++) {
        const b = idOf(bx, by, bz);
        id[bx + BX * (by + BY * bz)] = b;
        for (let k = 0; k < 27; k++) near[b * 28 + k] = idOf(bx + (k % 3) - 1, by + (Math.floor(k / 3) % 3) - 1, bz + Math.floor(k / 9) - 1);
        near[b * 28 + 27] = bx | (by << 12) | (bz << 22);
        for (let c = 0; c < 64; c++) {
          const x = bx * 4 + (c & 3), y = by * 4 + ((c >> 2) & 3), z = bz * 4 + (c >> 4), i = b * 64 + c;
          if (solid(x, y, z)) cells[i] = SOLID;
          else if (o.ends && (x === 0 || x === 4 * BX - 1)) {
            cells[i] = GHOST;
            ends.push(i, x === 0 ? i + 1 : ((i - 1) | 0x80000000) >>> 0);
          } else {
            let links = 0;
            const n: V3 = [0, 0, 0];
            let faces = 0;
            const ub: V3 = [0, 0, 0];
            for (let q = 1; q < 19; q++) {
              const at: V3 = [x - CX[q]!, y - CY[q]!, z - CZ[q]!];
              if (!solid(...at)) continue;
              links |= 1 << (q - 1);
              if (q < 7) {
                faces++;
                n[0] += CX[q]!;
                n[1] += CY[q]!;
                n[2] += CZ[q]!;
                o.moving?.(...at).forEach((v, a) => (ub[a] = v));
              }
            }
            if (!links) continue;
            const r = Array<number>(16).fill(0);
            r[0] = links;
            n.forEach((v, a) => (r[6 + a] = bits(v)));
            r[9] = bits(0.5);
            // In a corner no one plane stands for the wall, and it holds still.
            if (faces === 1) ub.forEach((v, a) => (r[10 + a] = bits(v)));
            r[1] = bits(o.run?.(x) ?? 0);
            r[13] = i;
            r[14] = bits(faces);
            r[15] = faces === 1 ? 1 : 0;
            records.push(r);
            cells[i] = records.length;
          }
        }
      }
  const order: number[] = [];
  const isWall = (b: number) => {
    for (let c = b * 64; c < b * 64 + 64; c++) if (cells[c]) return true;
    return false;
  };
  // The two solvers list their work differently; each finds its own here.
  const all = Array.from({ length: own }, (_, k) => k + 1);
  const passes = "schedule" in grid ? [grid.schedule({ first: 1, own }, near, order, isWall)] : [];
  if (!passes.length) order.push(...all.filter(b => !isWall(b)), ...all.filter(isWall));
  const plain = all.filter(b => !isWall(b)).length;
  const table = new Uint32Array(near.length + order.length);
  table.set(near);
  table.set(order, near.length);
  const none = new Uint32Array(0);
  return {
    bricks: own + 1,
    solved: own * 64,
    cells,
    near: table,
    passes,
    batches: [{ plain: { at: near.length, count: plain }, wall: { at: near.length + plain, count: own - plain } }],
    ends: new Uint32Array(ends),
    records: new Uint32Array(records.flat()),
    thin: [] as number[],
    sketchy: false,
    levels: [{ first: 1, own, plain, wall: own - plain, ghost: 0, dx: o.dx, lo: [0, 0, 0] as V3, n: o.bricks, id, parts: records.length ? [{ part: 0, start: 0, end: records.length, rest: [0, 0, 0] as V3 }] : [], fill: none, fold: none }],
  };
}
