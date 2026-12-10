import { stat } from "node:fs/promises";
import path from "node:path";
import { format, languageOf } from "./format.ts";

/** A file whose layout differs: where the first difference is, and the line as found and as it should be. */
export type Unformatted = { file: string; line: number; column: number; found: string; expected: string };
/** A file the formatter could not lay out, such as one with a syntax error. */
export type Failed = { file: string; error: string };
/** What a run found: how many files it read, which it rewrote (never with --check), which are not laid out, and which it could not lay out. */
export type Report = { checked: number; written: string[]; unformatted: Unformatted[]; failed: Failed[] };

const USAGE = `Usage: format [--check] [--json] [file or folder ...]

Lays out every file git tracks or would track (or just the files and folders named), the one
way this repo writes them. Globs under "format": { "ignore": [...] } in the root
package.json are left alone.

  --check  change nothing; exit 1 if a file is not laid out, naming where
  --json   print the report as JSON: { checked, written, unformatted, failed }`;

/** Runs the formatter over a repo and returns the exit code: 0 when every file is laid out, 1 when one is not (or could not be), 2 on bad usage. */
export async function main(args: string[], cwd: string): Promise<number> {
  const flags = new Set(args.filter(arg => arg.startsWith("-")));
  const unknown = [...flags].filter(flag => flag !== "--check" && flag !== "--json");
  if (unknown.length || flags.has("--help")) {
    console.error(unknown.length ? `format: unknown option ${unknown.join(", ")}\n\n${USAGE}` : USAGE);
    return 2;
  }
  const root = (await Bun.$`git rev-parse --show-toplevel`.cwd(cwd).quiet().text()).trim();
  const named = args.filter(arg => !arg.startsWith("-")).map(file => path.relative(root, path.resolve(cwd, file)));
  const files = named.length ? await expand(root, named) : await repoFiles(root);
  const report = await run(root, files, flags.has("--check"));
  if (flags.has("--json")) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else print(report, flags.has("--check"));
  return report.unformatted.length || report.failed.length ? 1 : 0;
}

/** The files under `root` that git tracks or would track, that the formatter lays out, less those `format.ignore` names. */
export async function repoFiles(root: string): Promise<string[]> {
  const listed = (await Bun.$`git ls-files -z --cached --others --exclude-standard`.cwd(root).quiet().text()).split("\0");
  const ignored = (await ignoreGlobs(root)).map(glob => new Bun.Glob(glob));
  const files = [...new Set(listed)].filter(file => file && languageOf(file) && !ignored.some(glob => glob.match(file)));
  const present = await Promise.all(files.map(file => Bun.file(path.join(root, file)).exists()));
  return files.filter((_, n) => present[n]).sort();
}

/** Named files as given; a named folder stands for the repo files under it. */
async function expand(root: string, named: string[]): Promise<string[]> {
  const all = await repoFiles(root);
  const folders = await Promise.all(named.map(async name => (await stat(path.join(root, name)).catch(() => undefined))?.isDirectory()));
  return [...new Set(named.flatMap((name, n) => (folders[n] ? all.filter(file => name === "" || file.startsWith(`${name}/`)) : [name])))];
}

/** The root package.json's `format.ignore`: globs, relative to the root, of files something else writes. */
async function ignoreGlobs(root: string): Promise<string[]> {
  const manifest: unknown = await Bun.file(path.join(root, "package.json"))
    .json()
    .catch(() => ({}));
  const ignore = (manifest as { format?: { ignore?: unknown } }).format?.ignore ?? [];
  if (!Array.isArray(ignore) || !ignore.every(glob => typeof glob === "string")) {
    throw new Error('format: "format.ignore" in package.json must be a list of globs.');
  }
  return ignore;
}

async function run(root: string, files: string[], check: boolean): Promise<Report> {
  const report: Report = { checked: 0, written: [], unformatted: [], failed: [] };
  for (const file of files) {
    if (!languageOf(file)) {
      report.failed.push({ file, error: "not a file the formatter lays out" });
      continue;
    }
    const text = await Bun.file(path.join(root, file)).text();
    report.checked++;
    let laidOut: string;
    try {
      laidOut = format(file, text);
    } catch (error) {
      report.failed.push({ file, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (laidOut === text) continue;
    if (check) report.unformatted.push({ file, ...firstDifference(text, laidOut) });
    else {
      await Bun.write(path.join(root, file), laidOut);
      report.written.push(file);
    }
  }
  return report;
}

/** The first line that differs, each with its line break, so a missing or extra one shows as `\n`. */
function firstDifference(found: string, expected: string): Omit<Unformatted, "file"> {
  const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const [a, b] = [lines(found), lines(expected)];
  const at = Math.max(0, a.findIndex((line, n) => line !== b[n]) < 0 ? Math.min(a.length, b.length) : a.findIndex((line, n) => line !== b[n]));
  const [was, now] = [a[at] ?? "", b[at] ?? ""];
  const column = [...was].findIndex((char, n) => char !== now[n]);
  return { line: at + 1, column: (column < 0 ? Math.min(was.length, now.length) : column) + 1, found: was, expected: now };
}

function print(report: Report, check: boolean): void {
  for (const { file, error } of report.failed) console.error(`${file}: could not format: ${error}`);
  for (const { file, line, column, found, expected } of report.unformatted) {
    console.error(`${file}:${line}:${column}: not formatted\n  found:    ${JSON.stringify(found)}\n  expected: ${JSON.stringify(expected)}`);
  }
  const problems = report.unformatted.length + report.failed.length;
  if (check && report.unformatted.length) console.error(`${report.unformatted.length} of ${report.checked} files are not formatted. Run the formatter without --check to rewrite them.`);
  for (const file of report.written) process.stdout.write(`laid out ${file}\n`);
  if (!problems) process.stdout.write(check ? `All ${report.checked} files are formatted.\n` : `Checked ${report.checked} files; rewrote ${report.written.length}.\n`);
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), process.cwd()));
