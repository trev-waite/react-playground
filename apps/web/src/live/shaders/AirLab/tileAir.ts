import type { Packed, Shown } from "./pack";
import { tileField, tileShape } from "./tileField";
import type { V3 } from "./vectors";

// What the unpacked air's speeds are scaled to, so that the fastest fit the renderer's 16 bits.
const LATTICE = 0.15;
/** What the 16-bit mean holds for the stream's speed in its first three channels, and for its dynamic pressure in the last. */
export const unit = (channel: number, lattice: number) => 65534 * (channel < 3 ? lattice : 1.5 * lattice ** 2);
export const SHUT = 0x80000000;
/** What a brick's place in a window holds: no brick, one with air, or a solid one. */
export const AIR = 1,
  FILLED = 2;
/** Air is kept as a JPEG keeps a picture: how much of each wave every 4 × 4 × 4 brick holds, and fine waves more roughly. */
export const step = (wave: number) => 0.1 * (1 + 0.15 * ((wave & 3) + ((wave >> 2) & 3) + (wave >> 4)));
// Row by row: how high each of four waves stands at each of four cells.
const waves = Float64Array.from({ length: 16 }, (_, i) => Math.sqrt((i > 3 ? 2 : 1) / 4) * Math.cos((Math.PI * ((i & 3) + 0.5) * (i >> 2)) / 4));
/** Turns a brick's cells into waves, or back. */
export function turn(brick: Float32Array, back: boolean) {
  for (const along of [1, 4, 16])
    for (let i = 0; i < 64; i++) {
      if ((i / along) & 3) continue;
      const [p, q, r, s] = [brick[i]!, brick[i + along]!, brick[i + 2 * along]!, brick[i + 3 * along]!];
      // Most fine waves are nil.
      if (back && !p && !q && !r && !s) continue;
      for (let k = 0; k < 4; k++) {
        const at = back ? k : 4 * k,
          next = back ? 4 : 1;
        brick[i + k * along] = p * waves[at]! + q * waves[at + next]! + r * waves[at + 2 * next]! + s * waves[at + 3 * next]!;
      }
    }
}

type Shape = { windows: Packed["windows"]; origin: V3; dx0: number };
/** Reads what scripts/aero/bench/packTile.ts wrote, and adds a cell of the stream as it arrives. */
export function unpackTile(bytes: Uint8Array, { windows, origin, dx0 }: Shape): Shown {
  const spots = windows.reduce((sum, { n }) => sum + n[0] * n[1] * n[2], 0);
  // A solid brick's row of masks follows, with none of its cells held.
  const places = new Int32Array(spots + 3);
  let bricks = 0;
  for (let i = 0; i < spots; i++) places[i] = bytes[i] === AIR ? bricks++ : bytes[i] === FILLED ? -2 : -1;
  const masks = spots,
    levels = masks + 8 * bricks;
  const mean = new Uint32Array(2 * (64 * bricks + 1)),
    held = new Int16Array(mean.buffer);
  const brick = new Float32Array(64),
    steps = Float32Array.from(brick, (_, wave) => step(wave));
  for (let a = 0; a < 4; a++) {
    const signed = new Int8Array(bytes.buffer, bytes.byteOffset + levels + 64 * bricks * a, 64 * bricks),
      scale = unit(a, LATTICE);
    let whole = 0;
    for (let b = 0; b < bricks; b++) {
      for (let w = 1; w < 64; w++) brick[w] = signed[w * bricks + b]! * steps[w]!;
      brick[0] = (whole += signed[b]!) * steps[0]!;
      turn(brick, true);
      for (let c = 0; c < 64; c++) held[4 * (64 * b + c) + a] = Math.round(brick[c]! * scale);
    }
  }
  for (let n = 0; n < 64 * bricks; n++) if ((bytes[masks + ((n >> 3) & 7) * bricks + (n >> 6)]! >> (n & 7)) & 1) mean.set([0, SHUT], 2 * n);
  return { grid: { windows, places, seams: spots, upstream: 64 * bricks }, mean, plan: { origin, dx0, lattice: LATTICE } };
}

/** The air around the tile's car, solved ahead of time. Unpacking it takes long enough to belong in a worker. */
export async function tileAir() {
  const packed = Uint8Array.from(atob(tileField), c => c.charCodeAt(0));
  const bytes = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
  return unpackTile(new Uint8Array(await new Response(bytes).arrayBuffer()), tileShape as Shape);
}
