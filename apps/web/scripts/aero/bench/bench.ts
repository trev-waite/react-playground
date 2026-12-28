/**
 * Runs old and new Air Lab solvers on the same flows in Chrome and writes what each found, the memory it held and
 * the time it took.
 *
 *   bun run air:bench                         every flow, both solvers, at every size
 *   bun run air:bench --held                  the flows kept back from tuning instead
 *   bun run air:bench sphere --only=new       flows whose name contains a word, one solver
 *   bun run air:bench wing --sizes=145        only these sizes
 *   bun run air:bench ahmed --until=0.5       a short run, to time it
 *   bun run air:bench cube --shift=0.3,0.6    the grid moved by parts of a cell
 */
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { checkOut } from "./baseline";
import { flows, profileMiss } from "./cases";
import { chrome, old, revision, type Run, solvers } from "./chrome";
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

if (!picked.length) throw Error("No matching flows");
const commit = revision(flags);
if (commit && flags.only !== "new") throw Error("Use --only=new with --ref");
if (flags.only && !Object.hasOwn(solvers, flags.only)) throw Error("Use --only=old or --only=new");
if (!flags.only || flags.only === "old") await checkOut(old);
const out = resolve(import.meta.dir, flags.out ?? (commit ? `results-${commit}.json` : "results.json"));
await mkdir(dirname(out), { recursive: true });
type Row = { solver: string; flow: string; size: number; shift?: string; run: Run } & Result;
const kept: Row[] = (await Bun.file(out).exists()) ? await Bun.file(out).json() : [];
if (kept.some(r => !r.run || (r.solver === "new" && r.run.source !== (commit ?? "working tree")))) throw Error("Missing or different solver revision in --out. Choose a fresh file.");
const browser = await chrome(commit);
const selected = Object.entries(solvers).filter(([name]) => !flags.only || flags.only === name);
for (const [name, dir] of selected) {
  const { hash } = await browser.prepare(dir);
  if (kept.some(r => r.run.chrome !== browser.version || (r.solver === name && r.run.bundle !== hash))) throw Error("Different solver bundle or browser in --out. Choose a fresh file.");
}
let failed = false;
for (const [name, dir] of selected) {
  const { page, info } = await browser.open(dir);
  for (const f of picked)
    for (const size of flags.sizes ? flags.sizes.split(",").map(Number) : f.sizes) {
      const shift = flags.shift?.split(",").map(Number) as [number, number] | undefined;
      const until = flags.until ? Number(flags.until) : undefined;
      const got = await page
        .evaluate(([n, s, h, u, probe]) => window.bench(n, s, h, u, probe), [f.name, size, shift, until, "slant" in flags] as const)
        .catch((e: Error) => (console.error(`${name} ${f.name} ${size}: ${e.message}`), null));
      const run = await info();
      if (kept.some(r => r.run.adapter !== run.adapter)) throw Error("Different GPU in --out. Choose a fresh file.");
      const previous = kept.findIndex(k => k.solver === name && k.flow === f.name && k.size === size && k.shift === flags.shift);
      if (previous >= 0) kept.splice(previous, 1);
      if (!got || !Object.values(got.found).every(Number.isFinite)) {
        if (got) console.error(`${name} ${f.name} ${size} produced a non-finite result`);
        failed = true;
        await Bun.write(out, JSON.stringify(kept));
        continue;
      }
      kept.push({ solver: name, run, flow: f.name, ...(flags.shift && { shift: flags.shift }), ...got, size });
      const values = Object.entries(got.found).map(([k, v]) => `${k} ${v.toPrecision(4)}`);
      const off = missed(f.name, got.found);
      console.log(`${name.padEnd(5)} ${f.name.padEnd(20)} ${String(size).padStart(4)}  ${values.join("  ")}  ${off === undefined ? "" : `off ${(100 * off).toFixed(1)}%  `}${(got.cells / 1e6).toFixed(2)}M cells  ${(got.memory / 2 ** 20).toFixed(1)} MiB  ${got.seconds.toFixed(1)} s  ${(got.rate / 1e6).toFixed(0)}M/s`);
      if (got.slant) console.log("  Slant Cd", got.parts?.Slant?.[0].toFixed(4), "speed / inlet", got.slant.map(u => u?.toFixed(3) ?? "—").join(" "));
      if (got.profile) console.log("  Mean speed miss", profileMiss(got.profile));
      await Bun.write(out, JSON.stringify(kept));
    }
  await page.close();
}
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(failed ? 1 : 0);
