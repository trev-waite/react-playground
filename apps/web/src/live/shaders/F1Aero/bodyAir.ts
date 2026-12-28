import { airBoxes, airDims, plateBox } from "./carField";

const [across, up] = airDims;
/** Where each packed grid sits in the block of cells, and its size. */
const grids = [...airBoxes, { ...plateBox, dims: [...plateBox.dims, 2 * plateBox.sheets] }];
/** The bits of a velocity level the data keeps: 9 of 10. Half a step is 0.4% of the car's speed. */
export const dropped = 1;
/** Still air, as a level. It stands in for cells deep inside the bodywork. */
const stillLevel = 384 >> dropped;
const magnitudes = Uint8Array.from({ length: 2048 }, (_, i) => Math.min(15, Math.floor(1.8 * Math.log2(1 + i))));

/** Codes one bit with the odds held at a place in the table, which then lean towards it. When reading, the bit passed in is ignored. */
type BitCoder = (odds: Uint16Array, at: number, bit: number) => number;

/**
 * Walks every cell of the field in the one order both sides share, and codes it. First comes what kind of cell it is,
 * then each velocity as how far it is from what its neighbours suggest. The odds of a miss follow how far off those
 * neighbours were, so the smooth air away from the car costs almost nothing. Writing and reading differ only in `code`.
 */
export function* codeAir(texels: Uint32Array, code: BitCoder): Generator<void> {
  const table = (size: number) => new Uint16Array(size).fill(2048);
  const kindOdds = table(8192),
    lengthOdds = table(6 * 16 * 16),
    digitOdds = table(6 * 16 * 16 * 4),
    even = table(1);
  // Both work a row at a time, apart from the generator, whose own loops engines run slowly.
  function kindRow(kinds: Uint8Array, q: number, cell: number, nx: number, xy: number) {
    for (const end = q + nx; q < end; q++, cell++) {
      const at = 2 * (kinds[q - 1]! + 4 * kinds[q - nx]! + 16 * kinds[q - xy]! + 64 * kinds[q - nx - 1]! + 256 * kinds[q - xy - nx]! + 1024 * kinds[q - xy - 1]!);
      const kind = texels[cell]! >>> 30;
      kinds[q] = code(kindOdds, at, kind === 3 ? 1 : 0) ? 3 : code(kindOdds, at + 1, kind);
      texels[cell] = ((texels[cell]! & 0x3fffffff) | (kinds[q]! << 30)) >>> 0;
    }
  }
  function levelRow(axis: number, kinds: Uint8Array, level: Int16Array, [missed, before, first]: [Uint16Array, Uint16Array, Uint16Array], q: number, cell: number, nx: number, xy: number) {
    const shift = 10 * axis + dropped;
    for (const end = q + nx; q < end; q++, cell++) {
      const kind = kinds[q]!;
      if (kind) {
        const guess = Math.round(
          (2 * (level[q - 1]! + level[q - nx]! + level[q - xy]!) - level[q - nx - 1]! - level[q - xy - 1]! - level[q - xy - nx]!) / 3,
        );
        const near = 2 * (missed[q - 1]! + missed[q - nx]! + missed[q - xy]!) + missed[q - nx - 1]! + (axis ? 2 * before[q]! : 0) + (axis > 1 ? first[q]! : 0);
        const at = 16 * (16 * (2 * axis + (kind >> 1)) + magnitudes[Math.min(2047, near)]!);
        // Folded so small steps either way are small numbers, then sent as how many digits it has and the digits.
        const off = ((texels[cell]! >>> shift) & 511) - guess;
        const folded = (off < 0 ? -2 * off - 1 : 2 * off) + 1,
          length = 31 - Math.clz32(folded);
        let digits = 0,
          value = 1;
        while (digits < 11 && code(lengthOdds, at + digits, digits < length ? 1 : 0)) digits++;
        for (let k = digits - 1; k >= 0; k--) {
          const lead = digits - 1 - k,
            bit = (folded >> k) & 1;
          if (lead < 2) value = 2 * value + code(digitOdds, 4 * (at + digits) + (lead ? 1 + (value & 1) : 0), bit);
          else {
            even[0] = 2048;
            value = 2 * value + code(even, 0, bit);
          }
        }
        const miss = value - 1;
        missed[q] = miss;
        level[q] = guess + (miss & 1 ? -(miss + 1) / 2 : miss / 2);
      }
      texels[cell]! |= level[q]! << shift;
    }
  }
  for (const { dims, layer } of grids) {
    const [nx, ny, nz] = dims as [number, number, number];
    const xy = nx * ny,
      size = xy * (nz + 1) + nx + 1;
    // A margin ahead of the first cell spares every look back a test.
    const kinds = new Uint8Array(size);
    const misses = [0, 1, 2].map(() => new Uint16Array(size));
    const place = (row: number) => [xy + nx + 1 + row * nx, ((row % ny) + (layer + Math.floor(row / ny)) * up) * across] as const;
    for (let row = 0; row < ny * nz; row++) kindRow(kinds, ...place(row), nx, xy);
    for (let axis = 0; axis < 3; axis++) {
      const level = new Int16Array(size).fill(stillLevel);
      for (let row = 0; row < ny * nz; row++) {
        if (row % 32 === 0) yield;
        levelRow(axis, kinds, level, [misses[axis]!, misses[Math.max(0, axis - 1)]!, misses[0]!], ...place(row), nx, xy);
      }
    }
  }
}

/** Reads bits back from a range coder's bytes. */
function reader(bytes: Uint8Array): BitCoder {
  let at = 5,
    range = 0xffffffff,
    // Kept signed, as engines hold that as a plain integer, so comparisons flip the top bit.
    code = (bytes[1]! << 24) | (bytes[2]! << 16) | (bytes[3]! << 8) | bytes[4]!;
  return (odds, i) => {
    const share = odds[i]!,
      bound = Math.imul(range >>> 12, share);
    let bit = 0;
    if ((code ^ 0x80000000) < (bound ^ 0x80000000)) {
      range = bound;
      odds[i] = share + ((4096 - share) >> 5);
    } else {
      bit = 1;
      code = (code - bound) | 0;
      range = (range - bound) | 0;
      odds[i] = share - (share >> 5);
    }
    while (range >>> 24 === 0) {
      range <<= 8;
      code = (code << 8) | bytes[at++]!;
    }
    return bit;
  };
}

/** Hands the page a moment to draw. Timers wait at least 4 ms once they follow one another, and a message does not. */
const breathe = () =>
  new Promise<void>(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });

/** The texels `aero:bake` packed. It works in short turns, so the page keeps moving. */
async function unpackAir(packed: string) {
  const texels = new Uint32Array(airDims[0] * airDims[1] * airDims[2]);
  const job = codeAir(texels, reader(Uint8Array.from(atob(packed), c => c.charCodeAt(0))));
  let until = performance.now() + 5;
  while (!job.next().done)
    if (performance.now() > until) {
      await breathe();
      until = performance.now() + 5;
    }
  return texels;
}

let air: Promise<Uint32Array> | undefined;
/** The flow around the bodywork, shared by every car on the page. */
export const bodyAir = () => (air ??= import("./airField").then(({ airField }) => unpackAir(airField)));
