import { gunzipSync, gzipSync } from "node:zlib";
import { join } from "node:path";
import { tunnelMask } from "./tunnelMask";

const record = join(import.meta.dir, "wakeShape.json");
/** Both ends of the ride and flap ranges, and between them with the rear wing shut: enough to see every part of the car move through the grid. */
const setups = [[18, 0, 0], [56.5, 50, 0], [95, 100, 100]] as const;

/** What the tunnel is given to solve: the car's cells in its grid, and the programs that solve it. */
export async function wakeShape() {
  const solver = new Bun.CryptoHasher("sha256");
  for (const file of ["wake.cpp", "bake.ts"]) solver.update(await Bun.file(join(import.meta.dir, file)).text());
  return {
    solver: solver.digest("hex"),
    masks: setups.map(([ride, front, rear]) => tunnelMask(ride, front, rear)),
  };
}
type WakeShape = Awaited<ReturnType<typeof wakeShape>>;

export const saveWakeShape = ({ solver, masks }: WakeShape) =>
  Bun.write(record, JSON.stringify({ solver, masks: masks.map(mask => gzipSync(mask, { level: 9 }).toString("base64")) }, null, 2) + "\n");

/** The car the wake in the app was solved around. */
export async function bakedWakeShape(): Promise<WakeShape> {
  const { solver, masks } = (await Bun.file(record).json()) as { solver: string; masks: string[] };
  return { solver, masks: masks.map(mask => new Uint8Array(gunzipSync(Buffer.from(mask, "base64")))) };
}
