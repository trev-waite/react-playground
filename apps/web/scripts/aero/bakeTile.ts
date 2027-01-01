/** Solves the air around the race car in Air Lab's tile, which the page only draws. `bun run air:tile`, under a minute, in Chrome on a real GPU. */
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chrome, solvers } from "./bench/chrome";
import type { Tile } from "./bench/tile";

const page = await (await chrome()).open(solvers.new, "tile.ts");
const { bytes, shape }: Tile = await page.evaluate(() => window.tile());
const packed = gzipSync(Buffer.from(bytes, "base64"), { level: 9 }).toString("base64");
await Bun.write(
  join(solvers.new, "tileField.ts"),
  `// Written by scripts/aero/bakeTile.ts: the solved air around the tile's car, for tileAir.ts.
export const tileShape = ${JSON.stringify(shape)};
export const tileField = "${packed}";
`,
);
console.log(`${(packed.length / 1024).toFixed(0)} KB`);
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(0);
