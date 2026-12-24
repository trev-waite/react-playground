/**
 * Runs old and new Air Lab solvers on the same flows in Chrome and writes what each found, the memory it held and
 * the time it took.
 *
 *   bun run air:bench                         every flow, both solvers, at every size
 *   bun run air:bench --held                  the flows kept back from tuning instead
 *   bun run air:bench sphere --only=new       flows whose name contains a word, one solver
 *   bun run air:bench wing --sizes=145        only these sizes
 *   bun run air:bench ahmed --until=0.5       a short run, to time it
 */
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { BunPlugin } from "bun";
import { chromium } from "playwright";
import { checkOut } from "./baseline";
import { flows } from "./cases";
import type { Result } from "./page";

const flags = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith("--")).map(a => a.slice(2).split("=") as [string, string]));
const words = process.argv.slice(2).filter(a => !a.startsWith("--"));
const picked = flows.filter(f => (!words.length || words.some(w => f.name.toLowerCase().includes(w.toLowerCase()))) && !!f.held === "held" in flags);
const here = import.meta.dir;
const old = resolve(here, ".baseline");
const solvers = { old, new: resolve(here, "../../../src/live/shaders/AirLab") };

async function bundle(dir: string) {
  const solver: BunPlugin = {
    name: "air-solver",
    setup(build) {
      build.onResolve({ filter: /^air-solver\// }, a => ({ path: `${dir}/${a.path.slice("air-solver/".length)}.ts` }));
    },
  };
  const built = await Bun.build({ entrypoints: [here + "/page.ts"], target: "browser", format: "iife", plugins: [solver] });
  return built.outputs[0]!.text();
}
/** How far the first published value is missed, as a share of the nearest end of its range. */
function missed(name: string, found: Record<string, number>) {
  const [known] = flows.find(f => f.name === name)!.known;
  if (!known) return found.error!;
  const v = found[known.of]!,
    [lo, hi] = known.range;
  return v < lo ? 1 - v / lo : v > hi ? v / hi - 1 : 0;
}

await checkOut(old);
const out = resolve(here, flags.out ?? "results.json");
await mkdir(dirname(out), { recursive: true });
type Row = { solver: string; flow: string; size: number; shift?: string } & Omit<Result, "trace"> & { trace: Result["trace"] };
const kept: Row[] = (await Bun.file(out).exists()) ? await Bun.file(out).json() : [];
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", "--enable-gpu"] });
try {
  for (const [name, dir] of Object.entries(solvers)) {
    if (flags.only && flags.only !== name) continue;
    const page = await browser.newPage();
    page.on("pageerror", e => console.error(e.message));
    page.on("console", m => m.type() === "error" && console.error(m.text()));
    // WebGPU needs a secure origin; this one never leaves the browser.
    await page.route("https://air.test/**", r => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
    await page.goto("https://air.test/");
    await page.addScriptTag({ content: await bundle(dir) });
    for (const f of picked)
      for (const size of flags.sizes ? flags.sizes.split(",").map(Number) : f.sizes) {
        const shift = flags.shift?.split(",").map(Number) as [number, number] | undefined;
        const got = await page.evaluate(([n, s, h, u]) => window.bench(n, s, h, u), [f.name, size, shift, flags.until ? Number(flags.until) : undefined] as const).catch((e: Error) => (console.error(`${name} ${f.name} ${size}: ${e.message}`), null));
        if (!got) continue;
        const label = flags.as ?? name;
        kept.splice(0, kept.length, ...kept.filter(k => !(k.solver === label && k.flow === f.name && k.size === size && k.shift === flags.shift)), { solver: label, flow: f.name, size, ...(flags.shift && { shift: flags.shift }), ...got });
        const values = Object.entries(got.found).map(([k, v]) => `${k} ${v.toPrecision(4)}`);
        console.log(`${label.padEnd(5)} ${f.name.padEnd(20)} ${String(size).padStart(4)}  ${values.join("  ")}  off ${(100 * missed(f.name, got.found)).toFixed(1)}%  ${(got.cells / 1e6).toFixed(2)}M cells  ${(got.memory / 2 ** 20).toFixed(1)} MB  ${got.seconds.toFixed(1)} s  ${(got.rate / 1e6).toFixed(0)}M/s`);
        await Bun.write(out, JSON.stringify(kept));
      }
    await page.close();
  }
} finally {
  // Chrome can hang on its way out with a GPU device open; leaving kills it.
  await Promise.race([browser.close(), Bun.sleep(3000)]);
}
process.exit(0);
