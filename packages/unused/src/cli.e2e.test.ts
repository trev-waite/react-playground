import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Finding } from "./find.ts";

/** The command line as an agent meets it: a real git repo, a real process, its exit code and its output. */
const CLI = path.join(import.meta.dir, "cli.ts");
let repo = "";

afterEach(async () => {
  if (repo) await rm(repo, { recursive: true, force: true });
});

async function repoWith(files: Record<string, string>): Promise<string> {
  repo = await mkdtemp(path.join(tmpdir(), "unused-cli-"));
  for (const [file, text] of Object.entries(files)) await Bun.write(path.join(repo, file), text);
  await Bun.$`git init -q && git add -A`.cwd(repo).quiet();
  return repo;
}

async function run(cwd: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn(["bun", CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, out, err };
}

const files = {
  "package.json": JSON.stringify({ scripts: { start: "bun src/main.ts" } }),
  "src/main.ts": 'import { used } from "./lib.ts";\nused();\n',
  "src/lib.ts": "export function used() {\n  helper();\n}\nexport function helper() {}\nexport { used as alias };\n",
};

test("names each finding where it is, and fails", async () => {
  const cwd = await repoWith({ ...files, "src/stray.ts": "export {};\n" });
  const { code, err } = await run(cwd);
  expect(code).toBe(1);
  expect(err).toBe(
    [
      'src/lib.ts:4: "helper" is exported but no other module imports it',
      'src/lib.ts:5: "alias" is exported but no other module imports it',
      "src/stray.ts: no entry point reaches this file",
      "",
    ].join("\n"),
  );
});

test("--json reports the same, as data", async () => {
  const cwd = await repoWith(files);
  const { code, out } = await run(path.join(cwd, "src"), "--json");
  const { findings }: { findings: Finding[] } = JSON.parse(out);
  expect(code).toBe(1);
  expect(findings).toEqual([
    { kind: "export", file: "src/lib.ts", line: 4, name: "helper" },
    { kind: "export", file: "src/lib.ts", line: 5, name: "alias" },
  ]);
});

test("--fix stops exporting what no one imports, after which nothing is unused", async () => {
  const cwd = await repoWith(files);
  const fixed = await run(cwd, "--fix");
  expect(fixed).toMatchObject({ code: 0, out: "Nothing unused.\n" });
  expect(await Bun.file(path.join(cwd, "src/lib.ts")).text()).toBe("export function used() {\n  helper();\n}\nfunction helper() {}\n");
  expect(await run(cwd)).toMatchObject({ code: 0, out: "Nothing unused.\n" });
});

test("--fix never writes through a symbolic link, which could lead outside the repo", async () => {
  const outside = await mkdtemp(path.join(tmpdir(), "unused-outside-"));
  try {
    const shared = "export function used() {}\nexport function other() {}\n";
    await Bun.write(path.join(outside, "shared.ts"), shared);
    const cwd = await repoWith({ "package.json": files["package.json"], "src/main.ts": 'import { used } from "./linked.ts";\nused();\n' });
    await symlink(path.join(outside, "shared.ts"), path.join(cwd, "src/linked.ts"));
    await Bun.$`git add -A`.cwd(cwd).quiet();
    const fixed = await run(cwd, "--fix");
    expect(fixed.code).toBe(1);
    expect(fixed.err).toContain("src/linked.ts is a symbolic link");
    expect(await Bun.file(path.join(outside, "shared.ts")).text()).toBe(shared);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("--fix leaves a file it cannot change safely as it was, says why, and still fails", async () => {
  const joined = "export const used = 1\nconst a = 1\nexport { a }\n[a].forEach(console.log)\n";
  const cwd = await repoWith({ ...files, "src/lib.ts": joined, "src/main.ts": 'import { used } from "./lib.ts";\nconsole.log(used);\n' });
  const { code, err } = await run(cwd, "--fix");
  expect(code).toBe(1);
  expect(err).toBe('src/lib.ts: stopping exports would join two statements into one; end its statements with semicolons first.\nsrc/lib.ts:3: "a" is exported but no other module imports it\n');
  expect(await Bun.file(path.join(cwd, "src/lib.ts")).text()).toBe(joined);
});

test("--fix stops a re-export that may be of types alone only where the package's tsconfig makes every type say so", async () => {
  const reexports = { ...files, "src/lib.ts": 'export function used() {}\nexport { Shape } from "./shape.ts";\n', "src/shape.ts": "export interface Shape {}\n" };
  const unmarked = await repoWith(reexports);
  expect(await run(unmarked, "--fix")).toMatchObject({ code: 1, err: expect.stringContaining('src/lib.ts: whether the re-export from "./shape.ts" runs its module depends on which of its names are types') });
  expect(await Bun.file(path.join(unmarked, "src/lib.ts")).text()).toBe(reexports["src/lib.ts"]);
  await rm(unmarked, { recursive: true, force: true });
  const marked = await repoWith({ ...reexports, "tsconfig.json": JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }) });
  await run(marked, "--fix");
  expect(await Bun.file(path.join(marked, "src/lib.ts")).text()).toBe('export function used() {}\nimport "./shape.ts";\n');
});

test("refuses arguments it does not know, and a config that is not a list", async () => {
  const cwd = await repoWith(files);
  const unknown = await run(cwd, "--check");
  expect(unknown.code).toBe(2);
  expect(unknown.err).toStartWith("unused: unknown argument --check");
  await Bun.write(path.join(cwd, "package.json"), JSON.stringify({ unused: { entries: "src/main.ts" } }));
  const config = await run(cwd);
  expect(config.code).toBe(2);
  expect(config.err).toBe('unused: "unused.entries" in package.json must be a list of globs.\n');
});
