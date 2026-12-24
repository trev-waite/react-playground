/**
 * Solves shapes with published loads as the app does, climbing from a coarse grid to a fine one, and reports how far
 * off each figure ends and whether its error bar holds the published value. Fails if any ends past its tolerance.
 *
 *   bun run air:check              every shape
 *   bun run air:check wing cube    shapes whose name contains a word
 *   bun run air:check --held       the shapes kept back from tuning instead
 *   bun run air:check --first=0,40 a climb from each of these places on the list of seats
 */
import { resolve } from "node:path";
import { estimate } from "../../../src/live/shaders/AirLab/estimate";
import { flows } from "./cases";
import { chrome, solvers } from "./chrome";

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
try {
  const page = await browser.open(solvers.new);
  for (const first of (flags.first ?? "0").split(",").map(Number))
    for (const f of picked) {
      const steps = await page.evaluate(([name, first]) => window.climb(name, 2, first), [f.name, first] as const);
      let seconds = 0;
      const peak = Math.max(...steps.map(s => s.peak)) / 2 ** 20;
      const path = steps.map((_, k) => {
        const so = steps.slice(0, k + 1);
        const newest = steps[k]!.found;
        seconds += steps[k]!.seconds;
        const read = (of: "Cd" | "Cl", size: number) => estimate(so.map(s => s.size), so.map(s => s.found[of]!), size);
        return { seconds, memory: Math.max(...so.map(s => s.peak)), Cd: read("Cd", Math.abs(newest.Cd!)), Cl: read("Cl", Math.hypot(newest.Cd!, newest.Cl!)) };
      });
      const end = path.at(-1)!;
      for (const { of, range, within } of f.known) {
        const { value, error } = end[of as "Cd" | "Cl"];
        const off = outside(value, range);
        const share = off / Math.abs(off < 0 ? range[0] : range[1]);
        const verdict = within === undefined ? "    " : range[0] && Math.abs(share) > within ? "MISS" : "pass";
        if (verdict === "MISS") missed++;
        console.log(`${verdict}  ${f.name.padEnd(16)} ${of} ${value.toFixed(4).padStart(8)} ± ${error.toFixed(4)}  published ${[...new Set(range)].join(" to ")}, ${off ? (range[0] ? `${(100 * share).toFixed(1)}%` : value.toFixed(4)) : "in range"}, ${Math.abs(off) <= error ? "inside" : "OUTSIDE"} its error  ${steps.length} grids to ${steps.at(-1)!.size.toFixed(0)} cells, ${peak.toFixed(0)} MB, ${seconds.toFixed(0)} s`);
      }
      kept.push({ flow: f.name, first, path, steps });
      await Bun.write(out, JSON.stringify(kept));
    }
} finally {
  await browser.close();
}
process.exit(missed ? 1 : 0);
