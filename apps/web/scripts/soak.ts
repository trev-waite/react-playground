import { soakCommand } from "./shard";
import { existsSync } from "node:fs";
import { appendFile, mkdtemp, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

/**
 * Runs one of the built-site checks many times, several at once, the way a busy
 * CI runner starves it of CPU, and groups whatever failed by its first error.
 * A check that fails here even once has found a race, in the page or in itself:
 * fix the cause, then soak it again. Usage: `bun run check:soak [--runs 12] [--parallel n] check:phone [its flags]`.
 * CI soaks a check that failed by itself, with `--failed-once`, so its log says whether the failure was a bug or a race.
 */

const webRoot = path.resolve(import.meta.dir, "..");
const scripts: Record<string, string> = (await Bun.file(path.join(webRoot, "package.json")).json()).scripts;
const known = Object.keys(scripts).filter(name => name.startsWith("check:") && name !== "check:built" && name !== "check:soak");
// Soak's own options come before the check's name, and everything after it is the check's, such as `check:flights --all`.
const argv = process.argv.slice(2);
const named = argv.findIndex(arg => arg.startsWith("check:"));
const check = named >= 0 ? argv[named]! : undefined;
const rest = named >= 0 ? argv.slice(named + 1) : [];
const { values } = parseArgs({
  args: named >= 0 ? argv.slice(0, named) : argv,
  options: {
    runs: { type: "string", default: "12" },
    // About four threads a run, what a CI job gets. Starved harder, a sound check times out and the soak cries wolf.
    parallel: { type: "string", default: String(Math.max(2, Math.floor(availableParallelism() / 4))) },
    // The check already failed once, as in CI, so a soak that passes every run still found a race.
    "failed-once": { type: "boolean", default: false },
  },
});
if (rest.some(arg => /^--(?:runs|parallel)\b/.test(arg))) throw new Error("Put --runs and --parallel before the check's name; after it, they are the check's.");
if (!check || !known.includes(check)) {
  throw new Error(`Name the check to soak: bun run check:soak [--runs 12] [--parallel n] <check> [its flags]. One of: ${known.join(", ")}.`);
}
const command = [check, ...rest].join(" ");
const reproduce = soakCommand(check, rest, process.env.BROWSER_TIMINGS);
const runs = Number(values.runs);
const parallel = Number(values.parallel);
if (!Number.isInteger(runs) || runs < 1 || !Number.isInteger(parallel) || parallel < 1) {
  throw new Error("--runs and --parallel take whole numbers of at least 1.");
}
if (!existsSync(path.join(webRoot, "dist/index.html"))) throw new Error("Soak a build: run `bun run build` first.");
const logs = await mkdtemp(path.join(tmpdir(), "soak-"));

/** The line that says what went wrong: a thrown error, else the first failure the check listed under its "… failed." line. */
function firstError(output: string): string {
  const lines = output.split("\n").map(line => line.trim()).filter(Boolean);
  const listed = lines.findIndex(each => /\bfailed\.$/.test(each));
  // Bun prints an uncaught Error as `error: <message>`, and the script runner's own exit line starts the same way.
  const thrown = lines.find(each => /^(?:\w*Error\b|error: (?!script "))/.test(each))?.replace(/^error: /, "");
  const line =
    thrown ??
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
const verdict =
  failed === runs
    ? `${command} failed all ${runs} soak runs: it fails every time, so it is a bug in the page or the check, not a race.`
    : failed > 0
      ? `${command} failed ${failed} of ${runs} soak runs: a race, in the page or the check. A rerun would only hide it; fix the cause.`
      : values["failed-once"]
        ? `${command} failed once but passed all ${runs} soak runs: a race rarer than that, or one only a first run meets. ` +
            `A rerun would only hide it; soak it locally with more runs (\`${reproduce}\`) and fix the cause.`
        : `${command} passed all ${runs} soak runs.`;
console.log(`\n${verdict} (${parallel} at a time)`);
for (const [error, logged] of failures) {
  const tail = (await Bun.file(logged[0]!).text()).trimEnd().split("\n").slice(-40).join("\n");
  console.log(`\n${logged.length}× ${error}\n--- the end of ${logged[0]} ---\n${tail}`);
}
if (process.env.GITHUB_ACTIONS && (failed > 0 || values["failed-once"])) {
  console.log(`::error title=Soak::${verdict}`);
  const groups = [...failures].map(([error, logged]) => `- ${logged.length}× \`${error}\``).join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### ${command}\n\n${verdict}\n\n${groups}\n\n`);
}
if (failed > 0 || values["failed-once"]) process.exit(1);
