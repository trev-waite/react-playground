/**
 * Runs Air Lab's solver on shapes with published measurements and reports how far off it is.
 *
 *   bun run air:check            every shape
 *   bun run air:check wing cube  shapes whose name contains a word
 *
 * It drives the component's own solver in headless Chrome, so it needs a WebGPU-capable GPU.
 */
import { chromium } from "playwright";
import { cases } from "./airLabCases";
import type { Solved } from "./airLabPage";

const wanted = process.argv.slice(2);
const picked = cases.filter(c => !wanted.length || wanted.some(w => c.name.toLowerCase().includes(w.toLowerCase())));
if (!picked.length) throw new Error(`No shape matches. Choose from: ${cases.map(c => c.name).join(", ")}`);

const built = await Bun.build({ entrypoints: [import.meta.dir + "/airLabPage.ts"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
if (!built.success) throw new AggregateError(built.logs);
const code = await built.outputs[0]!.text();

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", "--enable-gpu"] });
let missed = 0;
try {
  const page = await browser.newPage();
  page.on("pageerror", e => console.error(e.message));
  // WebGPU needs a secure origin; this one never leaves the browser.
  await page.route("https://air.test/**", r => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("https://air.test/");
  await page.addScriptTag({ content: code });
  for (const c of picked) {
    const got: Solved = await page.evaluate(name => window.runAirLab(name), c.name);
    for (const key of ["cd", "cl"] as const) {
      const want = c[key];
      if (!want) {
        // Nothing to hold it to, but a lift that should vanish and does not is worth seeing.
        console.log(`      ${c.name.padEnd(16)} Cl ${(got.cl.reduce((a, b) => a + b) / got.cl.length).toFixed(3).padStart(7)}`);
        continue;
      }
      const runs = got[key],
        v = runs.reduce((a, b) => a + b) / runs.length,
        spread = (Math.max(...runs) - Math.min(...runs)) / 2,
        [lo, hi] = want.published;
      const off = v < lo ? v / lo - 1 : v > hi ? v / hi - 1 : 0;
      // Runs that disagree by more than the tolerance cannot show that their mean is right.
      const verdict = Math.abs(off) > want.within ? "MISS" : spread > want.within * lo ? "open" : "pass";
      if (verdict !== "pass") missed++;
      console.log(
        `${verdict}  ${c.name.padEnd(16)} ${key === "cd" ? "Cd" : "Cl"} ${v.toFixed(3).padStart(7)}${runs.length > 1 ? ` ± ${spread.toFixed(3)}` : ""}  ${want.theory ? "theory" : "published"} ${lo === hi ? lo : `${lo} to ${hi}`}, ${off ? `${off > 0 ? "+" : ""}${(off * 100).toFixed(0)}%` : "in range"} (allowed ${want.within * 100}%)`,
      );
    }
    console.log(`      ${(got.cells / 1e6).toFixed(1)}M cells, ${got.pace.toFixed(1)} s a flow-through`);
  }
} finally {
  await browser.close();
}
process.exit(missed ? 1 : 0);
