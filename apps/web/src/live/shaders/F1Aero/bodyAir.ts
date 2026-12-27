import { carBox } from "./carField";

const [across, up] = carBox.dims;
const slab = across * up;
export const airCells = slab * carBox.dims[2];

/** What a cell's velocity level is likely to be, from its neighbours one back along each axis. The data stores how far off that is. */
export const guess = (levels: Uint16Array, i: number) =>
  Math.round(
    (2 * ((levels[i - 1] ?? 0) + (levels[i - across] ?? 0) + (levels[i - slab] ?? 0)) -
      (levels[i - across - 1] ?? 0) -
      (levels[i - slab - 1] ?? 0) -
      (levels[i - slab - across] ?? 0)) /
      3,
  );

/** The texels `solveCarField` returned, from what `aero:bake` packed them into. */
async function unpackAir(packed: string) {
  const zipped = Uint8Array.from(atob(packed), c => c.charCodeAt(0));
  const stream = new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const texels = new Uint32Array(airCells),
    levels = new Uint16Array(airCells);
  for (let axis = 0; axis < 3; axis++)
    for (let i = 0; i < airCells; i++) {
      const q = axis * airCells + i;
      const off = bytes[q]! | (bytes[q + 3 * airCells]! << 8);
      levels[i] = (guess(levels, i) + (off & 1 ? -(off + 1) / 2 : off / 2)) & 1023;
      texels[i]! |= levels[i]! << (10 * axis);
    }
  for (let i = 0; i < airCells; i++) texels[i]! |= bytes[6 * airCells + i]! << 30;
  return texels;
}

let air: Promise<Uint32Array> | undefined;
/** The flow around the bodywork, shared by every car on the page. */
export const bodyAir = () => (air ??= import("./airField").then(({ airField }) => unpackAir(airField)));
