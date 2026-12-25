/**
 * How much the place of the grid sways the loads of an Ahmed body, slant by slant. WOBBLE.md says why.
 * Every run starts from still air, so none inherits another's flow. Runs already in the file are not run again.
 *
 *   bun run air:wobble                        every slant, about 145 cells long
 *   bun run air:wobble --slants=25,30 --size=200 --seats=6
 *   bun run air:wobble --still                nudges too small to change which cells are cut: chaos alone
 */
import { resolve } from "node:path";
import { chrome, solvers } from "./chrome";
import type { Result } from "./page";

export type Run = { slant: number; size: number; at: number; still: boolean } & Pick<Result, "found" | "parts" | "seconds" | "cells">;
const flags = Object.fromEntries(process.argv.slice(2).map(a => a.slice(2).split("=") as [string, string]));
const list = (of: string | undefined, or: number[]) => of?.split(",").map(Number) ?? or;
const still = "still" in flags;
const size = Number(flags.size ?? 145),
  seats = Number(flags.seats ?? (still ? 4 : 10));
const out = resolve(import.meta.dir, flags.out ?? "results-wobble.json");
const kept: Run[] = (await Bun.file(out).exists()) ? await Bun.file(out).json() : [];
const page = await (await chrome()).open(solvers.new);
// Seat by seat, not slant by slant, so that a GPU slowing down or warming up touches all slants alike.
for (let at = 0; at < seats; at++)
  for (const slant of list(flags.slants, [0, 5, 10, 15, 20, 25, 28, 30, 32, 35, 40])) {
    if (kept.some(k => k.slant === slant && k.size === size && k.at === at && k.still === still)) continue;
    // The road holds a grid's height, so its cells also change size by up to 4%, which moves every other cut.
    const share = still ? 0 : (0.7548777 * at) % 1,
      along = still ? 0.001 * at : (0.5698403 * at) % 1;
    const got = await page.evaluate(([n, s, x]) => window.bench(n, s, [x, 0]), [`Ahmed ${slant}`, size * (0.96 + 0.08 * share), along] as const);
    const { found, parts, seconds, cells } = got;
    kept.push({ slant, size, at, still, found, parts, seconds, cells });
    await Bun.write(out, JSON.stringify(kept));
    console.log(`${still ? "still" : "moved"} ${String(slant).padStart(4)}°  ${size} cells  at ${at}  Cd ${found.Cd!.toFixed(4)}  Cl ${found.Cl!.toFixed(4)}  slant ${parts?.Slant?.map(v => v.toFixed(3)).join(" ")}  ${seconds.toFixed(1)} s`);
  }
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(0);
