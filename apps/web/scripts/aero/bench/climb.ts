/**
 * Solves shapes with published loads as the app does, climbing from a coarse grid to a fine one, and reports how far
 * off each figure ends and whether its error bar holds the published value. Fails if any ends past its tolerance.
 *
 *   bun run air:check              every shape
 *   bun run air:check wing cube    shapes whose name contains a word
 *   bun run air:check --held       the shapes kept back from tuning instead
 *   bun run air:check --first=0,40 a climb from each of these places on the list of seats
 *   bun run air:check --without=seats   every grid in the same place, or --without=start, each from still air
 */
import { resolve } from "node:path";
import { flows } from "./cases";
import { chrome, solvers } from "./chrome";
import type { Without } from "./page";

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter(a => a.startsWith("--")).map(a => a.slice(2).split("=") as [string, string]));
const words = args.filter(a => !a.startsWith("--")).map(w => w.toLowerCase());
const picked = flows.filter(f => f.turbulent && (!words.length || words.some(w => f.name.toLowerCase().includes(w))) && !!f.held === "held" in flags);
if (!picked.length) throw new Error(`No shape matches. Choose from: ${flows.filter(f => f.turbulent).map(f => f.name).join(", ")}`);

/** How far a value is outside a range. */
const outside = (v: number, [lo, hi]: [number, number]) => (v < lo ? v - lo : v > hi ? v - hi : 0);
const out = resolve(import.meta.dir, flags.out ?? "results-climbs.json");
const kept = [];
const browser = await chrome();
let missed = 0;
const page = await browser.open(solvers.new);
for (const first of (flags.first ?? "0").split(",").map(Number))
  for (const f of picked) {
    const steps = await page.evaluate(([name, first, without]) => window.climb(name, 2, first, undefined, without), [f.name, first, flags.without as Without | undefined] as const);
    const path = await page.evaluate(steps => steps.map((_, k) => window.sum(steps.slice(0, k + 1))), steps);
    const end = path.at(-1)!;
    for (const { of, range, within } of f.known) {
      const value = end.value[of]!,
        error = end.error[of]!;
      const off = outside(value, range);
      const share = off / Math.abs(off < 0 ? range[0] : range[1]);
      const verdict = within === undefined ? "    " : range[0] && Math.abs(share) > within ? "MISS" : "pass";
      if (verdict === "MISS") missed++;
      console.log(`${verdict}  ${f.name.padEnd(16)} ${of} ${value.toFixed(4).padStart(8)} ± ${error.toFixed(4)}  published ${[...new Set(range)].join(" to ")}, ${off ? (range[0] ? `${(100 * share).toFixed(1)}%` : value.toFixed(4)) : "in range"}, ${Math.abs(off) <= error ? "inside" : "OUTSIDE"} its error  ${steps.length} grids to ${steps.at(-1)!.size.toFixed(0)} cells, ${(end.peak / 2 ** 20).toFixed(0)} MB, ${end.seconds.toFixed(0)} s`);
    }
    kept.push({ flow: f.name, first, path, steps });
    await Bun.write(out, JSON.stringify(kept));
  }
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(missed ? 1 : 0);
