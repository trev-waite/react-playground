import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

/**
 * Runs one of the built-site checks many times, several at once, the way a busy
 * CI runner starves it of CPU, and groups whatever failed by its first error.
 * A check that fails here even once has found a race, in the page or in itself:
 * fix the cause, then soak it again. Usage: `bun run check:soak check:phone`.
 */

const webRoot = path.resolve(import.meta.dir, "..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: "string", default: "12" },
    // About four threads a run, what a CI job gets. Starved harder, a sound check times out and the soak cries wolf.
    parallel: { type: "string", default: String(Math.max(2, Math.floor(availableParallelism() / 4))) },
  },
});
const [check, ...rest] = positionals;
const scripts: Record<string, string> = (await Bun.file(path.join(webRoot, "package.json")).json()).scripts;
if (!check || !check.startsWith("check:") || !(check in scripts)) {
  const known = Object.keys(scripts).filter(name => name.startsWith("check:") && name !== "check:built" && name !== "check:soak");
  throw new Error(`Name the check to soak: bun run check:soak <check> [--runs 12] [--parallel n]. One of: ${known.join(", ")}.`);
}
if (!existsSync(path.join(webRoot, "dist/index.html"))) throw new Error("Soak a build: run `bun run build` first.");
const runs = Number(values.runs);
const parallel = Number(values.parallel);
const logs = await mkdtemp(path.join(tmpdir(), "soak-"));

/** The line that says what went wrong: a thrown error, else the first failure the check listed under its "… failed." line. */
function firstError(output: string): string {
  const lines = output.split("\n").map(line => line.trim()).filter(Boolean);
  const listed = lines.findIndex(each => /\bfailed\.$/.test(each));
  const line =
    lines.find(each => /^\w*Error\b/.test(each)) ??
    (listed >= 0 ? lines[listed + 1] : undefined) ??
    lines.findLast(each => !each.startsWith("error: script")) ??
    "(no output)";
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}

const failures = new Map<string, string[]>();
let started = 0;
async function worker() {
  while (started < runs) {
    const run = ++started;
    const child = Bun.spawn(["bun", "run", check!, ...rest], { cwd: webRoot, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const log = path.join(logs, `run-${run}.log`);
    await writeFile(log, `${stdout}\n${stderr}`);
    console.log(`run ${run}/${runs}: ${code === 0 ? "passed" : "FAILED"}`);
    if (code === 0) continue;
    const error = firstError(stderr || stdout);
    failures.set(error, [...(failures.get(error) ?? []), log]);
  }
}
await Promise.all(Array.from({ length: Math.min(parallel, runs) }, worker));

const failed = [...failures.values()].reduce((sum, each) => sum + each.length, 0);
console.log(`\n${check}: ${runs - failed} of ${runs} passed, ${parallel} at a time.`);
for (const [error, logged] of failures) console.log(`\n${logged.length}× ${error}\n   ${logged[0]}`);
if (failed > 0) process.exit(1);
