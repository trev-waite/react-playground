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
import { orient, readSTL } from "../../../src/live/shaders/AirLab/stl";
import { drivaer, flows, profileMiss } from "./cases";
import { chrome, solvers } from "./chrome";

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter(a => a.startsWith("--")).map(a => a.slice(2).split("=") as [string, string]));
const words = args.filter(a => !a.startsWith("--")).map(w => w.toLowerCase());
const offered = flags.drivaer ? [...flows, drivaer] : flows;
const picked = offered.filter(f => f.turbulent && (!words.length || words.some(w => f.name.toLowerCase().includes(w))) && !!f.held === "held" in flags);
if (!picked.length) throw new Error(`No shape matches. Choose from: ${offered.filter(f => f.turbulent).map(f => f.name).join(", ")}`);

/** How far a value is outside a range. */
const outside = (v: number, [lo, hi]: [number, number]) => (v < lo ? v - lo : v > hi ? v - hi : 0);
const out = resolve(import.meta.dir, flags.out ?? "results-climbs.json");
const kept = [];
const browser = await chrome();
let missed = 0;
const page = await browser.open(solvers.new);
if (picked.includes(drivaer)) {
  // BARAM's three STLs are in metres, z up. Keep the same half as the card, with the tyres on the floor.
  const files = ["body_no_wheel.stl", "Wheels_Front_Smooth.stl", "Wheels_Rear_Smooth.stl"];
  const vertices: number[] = [], parts: number[] = [];
  let ground = Infinity;
  for (const [id, file] of files.entries()) {
    const { xyz } = orient(readSTL(await Bun.file(resolve(flags.drivaer!, file)).arrayBuffer()), 2, 1);
    for (let i = 0; i < xyz.length; i += 9) {
      if (Math.max(xyz[i + 2]!, xyz[i + 5]!, xyz[i + 8]!) <= 0) continue;
      ground = Math.min(ground, xyz[i + 1]!, xyz[i + 4]!, xyz[i + 7]!);
      for (let k = i; k < i + 9; k++) vertices.push(xyz[k]!);
      parts.push(id);
    }
  }
  const xyz = Float32Array.from(vertices, (v, i) => i % 3 === 1 ? v - ground : v);
  await page.route("https://air.test/drivaer/xyz", route => route.fulfill({ body: Buffer.from(xyz.buffer) }));
  await page.route("https://air.test/drivaer/parts", route => route.fulfill({ body: Buffer.from(parts) }));
}
for (const first of (flags.first ?? "0").split(",").map(Number))
  for (const f of picked) {
    const steps = await page.evaluate(([name, first, probe]) => window.climb(name, 2, first, probe), [f.name, first, "slant" in flags] as const);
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
    if ("slant" in flags) {
      const finest = steps.filter(s => s.size === steps.at(-1)!.size);
      const mean = (values: number[]) => values.length ? (values.reduce((a, b) => a + b, 0) / values.length).toFixed(4) : "—";
      const parts = Object.keys(finest[0]!.parts ?? {}).map(name => name + " " + mean(finest.map(s => s.parts![name]![0])));
      const speed = finest[0]!.slant?.map((_, i) => mean(finest.flatMap(s => s.slant?.[i] ?? [])));
      console.log("  Finest grids, Cd by part", parts.join(", "));
      if (speed) console.log("  Slant speed / inlet, roof to base", speed.join(" "));
      const profile = finest[0]!.profile?.map((_, i) => {
        const samples = finest.flatMap(s => s.profile?.[i] ?? []);
        return samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : null;
      });
      if (profile) console.log("  Mean speed miss", profileMiss(profile));
    }
    kept.push({ flow: f.name, first, path, steps });
    await Bun.write(out, JSON.stringify(kept));
  }
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(missed ? 1 : 0);
