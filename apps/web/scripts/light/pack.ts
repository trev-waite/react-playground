import { guess } from "../../src/live/shaders/TinyWorlds/light";

/** Printable characters that need no escaping in a double-quoted string, one per step size. */
const DIGITS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))
  .filter(c => c !== '"' && c !== "\\")
  .join("");

/**
 * One plane per channel at 6 bits. Each texel is written as its difference
 * from a guess off its neighbors, left plus above minus above-left, one
 * character each, so a smooth field becomes long runs of the zero character
 * that compress well. A difference too large to write is made up on later texels.
 */
export function pack(size: readonly number[], ...channels: ((cell: number) => number)[]) {
  const [nx, ny, nz] = size as [number, number, number];
  const cells = nx * ny * nz;
  const reach = (DIGITS.length - 1) >> 1;
  let text = "";
  for (const value of channels) {
    const written = new Int16Array(cells);
    for (let cell = 0; cell < cells; cell++) {
      const level = Math.round(63 * Math.min(1, Math.max(0, value(cell))));
      const step = Math.max(-reach, Math.min(reach, level - guess(written, cell, nx)));
      written[cell] = guess(written, cell, nx) + step;
      text += DIGITS[step + reach];
    }
  }
  if (text.length !== cells * channels.length) throw new Error("Packed the wrong number of texels.");
  return text;
}
