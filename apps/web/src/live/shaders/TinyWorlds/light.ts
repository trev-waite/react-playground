/** Light baked ahead of time by scripts/bakeLight.ts over a grid of cells around a world's set. */
export interface BakedLight {
  readonly origin: readonly number[];
  readonly cell: number;
  readonly size: readonly number[];
  readonly fingerprint: string;
  readonly texels: string;
}

/** A texel's level guessed from those before it in its slice: left plus above minus above-left. */
export function guess(levels: Int16Array, cell: number, nx: number) {
  const x = cell % nx;
  const left = x ? levels[cell - 1]! : 0;
  if (cell < nx) return left;
  const above = levels[cell - nx]!;
  return x ? left + above - levels[cell - nx - 1]! : above;
}

/** The bake's planes of differences, back to interleaved RGBA bytes. */
export function unpackLight({ size, texels }: BakedLight) {
  const [nx, ny, nz] = size as [number, number, number];
  const cells = nx * ny * nz;
  const rgba = new Uint8Array(cells * 4);
  const levels = new Int16Array(cells);
  for (let k = 0; k < 4; k++)
    for (let cell = 0; cell < cells; cell++) {
      // Printable ASCII without the quote and backslash, centred on a difference of zero.
      const code = texels.charCodeAt(k * cells + cell);
      levels[cell] = guess(levels, cell, nx) + code - 32 - Number(code > 34) - Number(code > 92) - 46;
      rgba[cell * 4 + k] = Math.round((levels[cell]! * 255) / 63);
    }
  return rgba;
}
