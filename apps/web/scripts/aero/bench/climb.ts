/**
 * Solves shapes with published loads as the app does, climbing from a coarse grid to a fine one, and reports how far
 * off each figure ends and whether its error bar holds the published value. Fails if any ends past its tolerance.
 *
 *   bun run air:check              every shape
 *   bun run air:check wing cube    shapes whose name contains a word
 *   bun run air:check --held       the shapes kept back from tuning instead
 *   bun run air:check --first=0,40 a climb from each of these places on the list of seats
 *   bun run air:check --ref=origin/main    use a Git revision's solver with this benchmark
 */
import { resolve } from "node:path";
import { ahmedAt40 } from "../../../src/live/shaders/AirLab/cases";
import { orient, readSTL } from "../../../src/live/shaders/AirLab/stl";
import { compareLoad, drivaer, flows, pressureDrag, profileMiss } from "./cases";
import { chrome, revision, solvers } from "./chrome";

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter(a => a.startsWith("--")).map(a => a.slice(2).split("=") as [string, string]));
const words = args.filter(a => !a.startsWith("--")).map(w => w.toLowerCase());
const offered = flags.drivaer ? [...flows, drivaer] : flows;
const picked = offered.filter(f => f.turbulent && (!words.length || words.some(w => f.name.toLowerCase().includes(w))) && !!f.held === "held" in flags);
if (!picked.length) throw new Error(`No shape matches. Choose from: ${offered.filter(f => f.turbulent).map(f => f.name).join(", ")}`);

const commit = revision(flags);
const starts = ("first" in flags ? flags.first ?? "" : "0").split(",").map(v => v.trim() ? Number(v) : NaN);
if (new Set(starts).size !== starts.length || starts.some(v => !Number.isSafeInteger(v) || v < 0)) throw Error("Use distinct grid starts, e.g. --first=0,40,80,17");
const out = resolve(import.meta.dir, flags.out ?? (commit ? `results-climbs-${commit}.json` : "results-climbs.json"));
if ((commit || "out" in flags) && await Bun.file(out).exists()) throw Error(`Refusing to replace ${out}. Choose a fresh --out file.`);
const kept = [];
const lift = new Map<string, { whole: number; body: number }[]>();
const pressure = new Map<string, number[]>();
const bodyErrors: [number, number][] = [];
const fittedErrors: [number, number][] = [];
let bodyCovered = 0;
const matchedDrag: number[] = [];
const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const mean = (values: number[]) => values.length ? average(values).toFixed(4) : "—";
const browser = await chrome(commit);
let missed = 0;
const { page, info } = await browser.open(solvers.new);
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
for (const first of starts)
  for (const f of picked) {
    const steps = await page.evaluate(([name, first, probe]) => window.climb(name, 2, first, probe), [f.name, first, "slant" in flags] as const);
    const path = await page.evaluate(steps => steps.map((_, k) => window.sum(steps.slice(0, k + 1))), steps);
    const end = path.at(-1)!;
    const elapsed = steps.reduce((s, step) => s + step.seconds + step.grown, 0);
    const reference = f.slant === undefined ? undefined : ahmedAt40[f.slant];
    const fit = reference ? await page.evaluate(steps => window.fitBody(steps), steps) : undefined;
    for (const known of f.known) {
      const { of, range } = known;
      const value = end.value[of]!,
        error = end.error[of]!;
      const { off, verdict, difference, covered } = compareLoad(known, value, error);
      // Preserve the original ten-shape set. The tripped sphere is a separate range check.
      if (of === "Cd" && !reference && f !== drivaer && f.name !== "Sphere, tripped") {
        matchedDrag.push(Math.abs(off) / (off < 0 ? range[0] : range[1]));
      }
      if (verdict === "MISS") missed++;
      console.log(`${verdict}  ${f.name.padEnd(16)} ${of} ${value.toFixed(4).padStart(8)} ± ${error.toFixed(4)}  published ${[...new Set(range)].join(" to ")}, ${difference}, ${covered ? "inside" : "OUTSIDE"} its error  ${steps.length} grids to ${steps.at(-1)!.size.toFixed(0)} cells, ${(end.peak / 2 ** 20).toFixed(1)} MiB, ${end.seconds.toFixed(1)} s stepping, ${elapsed.toFixed(1)} s total`);
    }
    if (reference && fit) {
      const [dx, dy] = end.parts.Stilts!;
      const cd = end.value.Cd! - dx, cl = end.value.Cl! - dy;
      const errors = lift.get(f.name) ?? [];
      errors.push({ whole: Math.abs(end.value.Cl! - reference[1]), body: Math.abs(cl - reference[1]) });
      lift.set(f.name, errors);
      matchedDrag.push(Math.abs(cd / reference[0] - 1));
      bodyErrors.push([Math.abs(cd - reference[0]), Math.abs(cl - reference[1])]);
      console.log(`  Sum without stilts Cd ${cd.toFixed(4)}, Cl ${cl.toFixed(4)} against ${reference.join(", ")} at 40 m/s`);
      fittedErrors.push([Math.abs(fit[0].value - reference[0]), Math.abs(fit[1].value - reference[1])]);
      const ranges = fit.map(({ value, error }, i) => {
        const inside = Math.abs(value - reference[i]!) <= error;
        if (inside) bodyCovered++;
        return `${i ? "Cl" : "Cd"} ${value.toFixed(4)} ± ${error.toFixed(4)} ${inside ? "inside" : "OUTSIDE"}`;
      });
      console.log("  Body fitted separately", ranges.join(", "));
    }
    if ("slant" in flags) {
      const finest = steps.filter(s => s.size === steps.at(-1)!.size);
      console.log("  Finest grids before extrapolation, Cd", mean(finest.map(s => s.found.Cd!)), "Cl", mean(finest.map(s => s.found.Cl!)));
      const parts = Object.keys(finest[0]!.parts ?? {}).map(name => name + " " + mean(finest.map(s => s.parts![name]![0])));
      const speed = finest[0]!.slant?.map((_, i) => mean(finest.flatMap(s => s.slant?.[i] ?? [])));
      console.log("  Finest grids, Cd by part", parts.join(", "));
      const { slant } = f;
      if (slant !== undefined) {
        const projected = average(finest.map(s => pressureDrag(slant, s.parts!.Slant!)));
        const readings = pressure.get(f.name) ?? [];
        readings.push(projected);
        pressure.set(f.name, readings);
        console.log("  Estimated slant pressure Cd", projected.toFixed(4));
      }
      if (speed) console.log("  Slant speed / inlet, roof to base", speed.join(" "));
      const profile = finest[0]!.profile?.map((_, i) => {
        const samples = finest.flatMap(s => s.profile?.[i] ?? []);
        return samples.length ? average(samples) : null;
      });
      if (profile) console.log("  Mean speed miss", profileMiss(profile));
    }
    kept.push({ run: await info(), flow: f.name, first, path, steps, fit });
    await Bun.write(out, JSON.stringify(kept));
  }
if (lift.size > 1) lift.set("Both slopes", [...lift.values()].flat());
for (const [name, errors] of lift) console.log(`${name} mean absolute lift error over ${errors.length} runs, Cl ${mean(errors.map(v => v.whole))} with stilts, ${mean(errors.map(v => v.body))} without`);
if (bodyErrors.length) {
  console.log("Mean absolute error of the sum without stilts, Cd", mean(bodyErrors.map(v => v[0])), "Cl", mean(bodyErrors.map(v => v[1])));
  console.log("Mean absolute error of the fitted body, Cd", mean(fittedErrors.map(v => v[0])), "Cl", mean(fittedErrors.map(v => v[1])));
  console.log(`Body fitted separately at 40 m/s, ${bodyCovered}/${2 * bodyErrors.length} inside the estimated ranges`);
}
if (matchedDrag.length) console.log(`Mean drag miss on ${matchedDrag.length} runs from the ten-shape set (Ahmed sum without stilts at 40 m/s): ${(100 * average(matchedDrag)).toFixed(3)}%`);
for (const [name, readings] of pressure) console.log(`${name} mean estimated slant pressure Cd ${mean(readings)} over ${readings.length} runs`);
console.log(`Mean grid loop ${mean(kept.map(r => r.steps.reduce((sum, s) => sum + s.seconds + s.grown, 0)))} s, peak solver buffers ${Math.max(...kept.map(r => r.path.at(-1)!.peak))} bytes`);
console.log(`Completed ${kept.length} climbs with ${missed} tolerance misses. Results in ${out}`);
// Chrome can hang on its way out with a GPU device open. Leaving kills it.
process.exit(missed ? 1 : 0);
