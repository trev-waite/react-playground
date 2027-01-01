import { type Laid, planRung, tileCase } from "../../../src/live/shaders/AirLab/cases";
import type { Shown } from "../../../src/live/shaders/AirLab/pack";
import { AIR, FILLED, SHUT, step, turn, unit } from "../../../src/live/shaders/AirLab/tileAir";

/** The grid the tile's air is solved on, with cells twice as large as the first a climb takes. */
export const tilePlan = ({ climb, ...laid }: Laid) => planRung(tileCase, { ...laid, climb: { ...climb, cells: [2 * climb.cells[0]!] } }, 0, 0);

const ones = (v: number) => {
  let n = 0;
  for (; v; v &= v - 1) n++;
  return n;
};
/** What each place of the windows holds, and for every brick with air, where the mean has its cells. Cells it does not have are -1. */
export function layBricks({ grid: { places, seams }, mean }: Pick<Shown, "grid" | "mean">) {
  const kinds = new Uint8Array(seams),
    cells: Int32Array[] = [];
  const open = (n: number) => (mean[2 * n + 1] === SHUT ? -1 : n);
  for (let i = 0; i < seams; i++) {
    const id = places[i]!;
    if (id === -1) continue;
    kinds[i] = id === -2 ? FILLED : AIR;
    if (id >= 0) cells.push(Int32Array.from({ length: 64 }, (_, c) => open(64 * id + c)));
    if (id >= -2) continue;
    // A seam's cells are held one by one, in the order of the bits of its mask.
    const [low, high, first] = places.subarray(seams + 3 * (-2 - id)) as unknown as [number, number, number];
    cells.push(
      Int32Array.from({ length: 64 }, (_, c) => {
        const word = c < 32 ? low : high,
          bit = 1 << (c & 31);
        return word & bit ? open(first + (c < 32 ? 0 : ones(low)) + ones(word & (bit - 1))) : -1;
      }),
    );
  }
  return { kinds, cells };
}

/** Carries the air on into a brick's solid cells, so that its waves need not draw the edge. */
function fill(brick: Float32Array, cells: Int32Array) {
  const open = cells.reduce((n, at) => n + (at < 0 ? 0 : 1), 0);
  const middle = brick.reduce((sum, v, c) => sum + (cells[c]! < 0 ? 0 : v), 0) / open;
  cells.forEach((at, c) => at < 0 && (brick[c] = middle));
  for (let pass = 0; pass < 30 && open < 64; pass++)
    for (let c = 0; c < 64; c++) {
      if (cells[c]! >= 0) continue;
      const beside = [1, 4, 16].flatMap(along => [(c / along) & 3 ? brick[c - along]! : [], ((c / along) & 3) < 3 ? brick[c + along]! : []].flat());
      brick[c] = beside.reduce((a, b) => a + b) / beside.length;
    }
}

/** Packs a solved mean for `unpackTile`: what the windows hold, which cells are solid, then each channel's waves. */
export function packTile({ grid, mean, plan }: Shown) {
  const { kinds, cells } = layBricks({ grid, mean });
  const held = new Int16Array(mean.buffer, mean.byteOffset, 2 * mean.length),
    rest = held[4 * grid.upstream + 3]!;
  const bricks = cells.length,
    levels = kinds.length + 8 * bricks;
  const bytes = new Uint8Array(levels + 256 * bricks);
  bytes.set(kinds);
  cells.forEach((of, b) => of.forEach((at, c) => at < 0 && (bytes[kinds.length + (c >> 3) * bricks + b]! |= 1 << (c & 7))));
  for (let a = 0; a < 4; a++) {
    let whole = 0;
    cells.forEach((of, b) => {
      const put = (wave: number, v: number) => {
        if (Math.abs(v) > 127) throw new Error("The air changes too sharply to pack. Make the steps in tileAir.ts larger.");
        bytes[levels + (64 * a + wave) * bricks + b] = v;
      };
      // A brick with no air says nothing.
      if (of.every(at => at < 0)) return;
      const brick = Float32Array.from(of, at => (at < 0 ? 0 : (held[4 * at + a]! - (a === 3 ? rest : 0)) / unit(a, plan.lattice)));
      fill(brick, of);
      turn(brick, false);
      const now = Math.round(brick[0]! / step(0));
      put(0, now - whole);
      whole = now;
      for (let w = 1; w < 64; w++) put(w, Math.round(brick[w]! / step(w)));
    });
  }
  return bytes;
}
