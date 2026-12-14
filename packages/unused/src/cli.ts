import { lstat } from "node:fs/promises";
import path from "node:path";
import { findUnused, type Finding } from "./find.ts";
import { unexport } from "./fix.ts";
import { loadRepo, ownerOf, type Repo } from "./workspace.ts";

const USAGE = `Usage: unused [--json] [--fix]

Finds, across the git repo this runs in, the code files no entry point reaches,
the exports no other module imports, the dependencies nothing needs, the
imports of packages no manifest lists, and imports that name no file.

Entry points are what a package.json exports or runs, tests, *.config.* files,
type declarations, HTML script tags, CI commands, and the globs under
"unused": { "entries": [...] } in the root package.json. Files under
"unused": { "ignore": [...] } are never reported.

  --json  print the findings as JSON: { findings: [...] }
  --fix   stop exporting what no other module imports, then report what is left;
          run the typechecker after, to find what the change left unused`;

/** Runs the finder over the repo holding `cwd` and returns the exit code: 0 when nothing is unused, 1 when something is, 2 on bad usage or a config it cannot read. */
export async function main(args: string[], cwd: string): Promise<number> {
  const unknown = args.filter(arg => arg !== "--json" && arg !== "--fix");
  if (unknown.length) {
    console.error(unknown.includes("--help") ? USAGE : `unused: unknown argument ${unknown.join(", ")}\n\n${USAGE}`);
    return 2;
  }
  const root = (await Bun.$`git rev-parse --show-toplevel`.cwd(cwd).quiet().text()).trim();
  let findings: Finding[];
  // How each package compiles, which decides what an edit may need to keep loaded.
  let repo: Repo | undefined;
  try {
    findings = await findUnused(root);
    if (args.includes("--fix")) repo = await loadRepo(root);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  // Each pass can leave a module unused that the last one did not: a barrel re-export kept its source alive.
  const refused = new Set<string>();
  for (let changed = args.includes("--fix"); changed; ) {
    changed = false;
    // Every edit is checked before any is written.
    const edits = await Promise.all(
      [...Map.groupBy(findings.filter(finding => finding.kind === "export"), finding => finding.file)].map(async ([file, exports]) => {
        const text = await Bun.file(path.join(root, file)).text();
        try {
          // What a link points to may be outside the repo, and writing would change it there.
          if ((await lstat(path.join(root, file))).isSymbolicLink()) throw new Error(`unused: ${file} is a symbolic link; it is left as it is.`);
          const { options } = ownerOf(repo!, file);
          const compiled = options.verbatimModuleSyntax ? "verbatim" : options.isolatedModules ? "isolated" : "whole";
          return { file, text, fixed: unexport(file, text, new Set(exports.map(({ name }) => name)), compiled) };
        } catch (error) {
          // A file the fix cannot change safely is left as it is, keeps its findings, and says why.
          if (!refused.has(file)) console.error(error instanceof Error ? error.message : String(error));
          refused.add(file);
          return { file, text, fixed: text };
        }
      }),
    );
    for (const { file, text, fixed } of edits) {
      if (fixed === text) continue;
      await Bun.write(path.join(root, file), fixed);
      changed = true;
    }
    if (changed) findings = await findUnused(root);
  }
  if (args.includes("--json")) process.stdout.write(`${JSON.stringify({ findings }, null, 2)}\n`);
  else for (const finding of findings) console.error(describe(finding));
  if (!args.includes("--json") && !findings.length) process.stdout.write("Nothing unused.\n");
  return findings.length ? 1 : 0;
}

function describe(finding: Finding): string {
  switch (finding.kind) {
    case "file":
      return `${finding.file}: no entry point reaches this file`;
    case "export":
      return `${finding.file}:${finding.line}: "${finding.name}" is exported but no other module imports it`;
    case "dependency":
      return `${finding.file}: ${finding.field} lists "${finding.name}", which nothing in the package imports, runs or needs`;
    case "unlisted":
      return `${finding.file}:${finding.line}: imports "${finding.name}", which no package.json on the way to the root lists`;
    case "unresolved":
      return `${finding.file}:${finding.line}: "${finding.specifier}" names no file`;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), process.cwd()));
