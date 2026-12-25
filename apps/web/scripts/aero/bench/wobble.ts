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

type Run = { slant: number; size: number; at: number; still: boolean } & Pick<Result, "found" | "parts" | "seconds" | "cells">;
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

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const spread = (v: number[]) => Math.sqrt(v.reduce((a, x) => a + (x - mean(v)) ** 2, 0) / (v.length - 1));
const rank = (v: number[]) => v.map(x => v.filter(y => y < x).length);
/** Spearman's correlation. */
function alike(a: number[], b: number[]) {
  const [x, y] = [rank(a), rank(b)];
  const [p, q] = [mean(x), mean(y)];
  return x.reduce((sum, v, i) => sum + (v - p) * (y[i]! - q), 0) / Math.sqrt(x.reduce((sum, v) => sum + (v - p) ** 2, 0) * y.reduce((sum, v) => sum + (v - q) ** 2, 0));
}
const slants = [...new Set(kept.filter(k => k.size === size && !k.still).map(k => k.slant))].sort((a, b) => a - b);
for (const of of ["Cd", "Cl"]) {
  const at = (slant: number, still: boolean) => kept.filter(k => k.slant === slant && k.size === size && k.still === still).map(k => k.found[of]!);
  const means = slants.map(s => mean(at(s, false))),
    wobble = slants.map(s => spread(at(s, false)));
  const touchy = slants.map((_, i) => {
    const [a, b] = [Math.max(0, i - 1), Math.min(slants.length - 1, i + 1)];
    return Math.abs(means[b]! - means[a]!) / (slants[b]! - slants[a]!);
  });
  console.log(`\n${of}  slant  mean  wobble  change a degree  chaos alone`);
  slants.forEach((s, i) => console.log(`${String(s).padStart(8)}°  ${means[i]!.toFixed(3)}  ${wobble[i]!.toFixed(4)}  ${touchy[i]!.toFixed(4)}  ${at(s, true).length > 1 ? spread(at(s, true)).toFixed(4) : ""}`));
  const over = (lo: number, hi: number) => Math.sqrt(mean(wobble.filter((_, i) => slants[i]! >= lo && slants[i]! <= hi).map(w => w * w)));
  console.log(`25° to 32° wobbles ${(over(25, 32) / over(0, 15)).toFixed(2)} times as much as 0° to 15°. Wobble ranks with change a degree at ${alike(wobble, touchy).toFixed(2)}`);
}
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(0);
