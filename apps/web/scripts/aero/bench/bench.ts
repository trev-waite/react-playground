/**
 * Runs old and new Air Lab solvers on the same flows in Chrome and writes what each found, the memory it held and
 * the time it took.
 *
 *   bun run air:bench                         every flow, both solvers, at every size
 *   bun run air:bench --held                  the flows kept back from tuning instead
 *   bun run air:bench sphere --only=new       flows whose name contains a word, one solver
 *   bun run air:bench wing --sizes=145        only these sizes
 *   bun run air:bench ahmed --until=0.5       a short run, to time it
 *   bun run air:bench cube --even=256         the new solver with cells of one size throughout, in so many megabytes
 */
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { checkOut } from "./baseline";
import { flows } from "./cases";
import { chrome, old, solvers } from "./chrome";
import type { Result } from "./page";

const flags = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith("--")).map(a => a.slice(2).split("=") as [string, string]));
const words = process.argv.slice(2).filter(a => !a.startsWith("--"));
const picked = flows.filter(f => (!words.length || words.some(w => f.name.toLowerCase().includes(w.toLowerCase()))) && !!f.held === "held" in flags);
/** How far the first published value is missed, as a share of the nearest end of its range. */
function missed(name: string, found: Record<string, number>) {
  const [known] = flows.find(f => f.name === name)!.known;
  if (!known) return found.error;
  const v = found[known.of]!,
    [lo, hi] = known.range;
  return v < lo ? 1 - v / lo : v > hi ? v / hi - 1 : 0;
}

await checkOut(old);
const out = resolve(import.meta.dir, flags.out ?? "results.json");
await mkdir(dirname(out), { recursive: true });
type Row = { solver: string; flow: string; size: number; shift?: string } & Omit<Result, "trace"> & { trace: Result["trace"] };
const kept: Row[] = (await Bun.file(out).exists()) ? await Bun.file(out).json() : [];
const browser = await chrome();
for (const [name, dir] of Object.entries(solvers)) {
  if ((flags.only ?? (flags.even && "new") ?? name) !== name) continue;
  const page = await browser.open(dir);
  for (const f of picked)
    for (const asked of flags.even ? [NaN] : flags.sizes ? flags.sizes.split(",").map(Number) : f.sizes) {
      const shift = flags.shift?.split(",").map(Number) as [number, number] | undefined;
      const until = flags.until ? Number(flags.until) : undefined;
      const got = await page
        .evaluate(([n, s, h, u, mb]) => (mb ? window.even(n, mb * 2 ** 20, u) : window.bench(n, s, h, u).then(r => ({ ...r, size: s }))), [f.name, asked, shift, until, Number(flags.even ?? 0)] as const)
        .catch((e: Error) => (console.error(`${name} ${f.name} ${asked}: ${e.message}`), null));
      if (!got) continue;
      const size = Math.round(got.size);
      const label = flags.as ?? (flags.even ? "even" : name);
      kept.splice(0, kept.length, ...kept.filter(k => !(k.solver === label && k.flow === f.name && k.size === size && k.shift === flags.shift)), { solver: label, flow: f.name, ...(flags.shift && { shift: flags.shift }), ...got, size });
      const values = Object.entries(got.found).map(([k, v]) => `${k} ${v.toPrecision(4)}`);
      const off = missed(f.name, got.found);
      console.log(`${label.padEnd(5)} ${f.name.padEnd(20)} ${String(size).padStart(4)}  ${values.join("  ")}  ${off === undefined ? "" : `off ${(100 * off).toFixed(1)}%  `}${(got.cells / 1e6).toFixed(2)}M cells  ${(got.memory / 2 ** 20).toFixed(1)} MB  ${got.seconds.toFixed(1)} s  ${(got.rate / 1e6).toFixed(0)}M/s`);
      await Bun.write(out, JSON.stringify(kept));
    }
  await page.close();
}
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(0);
