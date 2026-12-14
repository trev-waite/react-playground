import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Report } from "./cli.ts";

/** The command line as an agent meets it: a real git repo, a real process, its exit code and its output. */
const CLI = path.join(import.meta.dir, "cli.ts");
let repo = "";

afterEach(async () => {
  if (repo) await rm(repo, { recursive: true, force: true });
});

async function repoWith(files: Record<string, string>): Promise<string> {
  repo = await mkdtemp(path.join(tmpdir(), "format-cli-"));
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
  "package.json": JSON.stringify({ format: { ignore: ["generated/**"] } }) + "\n",
  "src/unended.json": "{}",
  "src/messy.ts": "const a='x'\n",
  "src/tidy.ts": 'const b = "y";\n',
  "src/new.css": ".a {\ncolor: red;\n}\n",
  "generated/out.ts": "const c='z'\n",
};

test("--check changes nothing, names the first difference in each file, and fails", async () => {
  const cwd = await repoWith(files);
  const { code, err } = await run(cwd, "--check");
  expect(code).toBe(1);
  expect(err).toContain('src/messy.ts:1:8: not formatted\n  found:    "const a=\'x\'\\n"\n  expected: "const a = \\"x\\";\\n"');
  expect(err).toContain('src/unended.json:1:3: not formatted\n  found:    "{}"\n  expected: "{}\\n"');
  expect(err).toContain("src/new.css:2:1: not formatted");
  expect(err).toContain("3 of 5 files are not formatted.");
  expect(err).not.toContain("generated/");
  expect(await Bun.file(path.join(cwd, "src/messy.ts")).text()).toBe("const a='x'\n");
});

test("--json reports the same, as data", async () => {
  const cwd = await repoWith(files);
  const { code, out } = await run(cwd, "--check", "--json");
  const report: Report = JSON.parse(out);
  expect(code).toBe(1);
  expect(report).toEqual({
    checked: 5,
    written: [],
    unformatted: [
      { file: "src/messy.ts", line: 1, column: 8, found: "const a='x'\n", expected: 'const a = "x";\n' },
      { file: "src/new.css", line: 2, column: 1, found: "color: red;\n", expected: "  color: red;\n" },
      { file: "src/unended.json", line: 1, column: 3, found: "{}", expected: "{}\n" },
    ],
    failed: [],
  });
});

test("without --check it rewrites what is not laid out, after which --check passes", async () => {
  const cwd = await repoWith(files);
  const written = await run(cwd);
  expect(written.code).toBe(0);
  expect(written.out).toContain("laid out src/messy.ts\nlaid out src/new.css\nlaid out src/unended.json\nChecked 5 files; rewrote 3.");
  expect(await Bun.file(path.join(cwd, "src/messy.ts")).text()).toBe('const a = "x";\n');
  expect(await Bun.file(path.join(cwd, "generated/out.ts")).text()).toBe("const c='z'\n");
  expect(await run(cwd, "--check")).toMatchObject({ code: 0, out: "All 5 files are formatted.\n" });
});

test("takes just the files it is given, from wherever it runs", async () => {
  const cwd = await repoWith(files);
  const { code, out } = await run(path.join(cwd, "src"), "--check", "--json", "tidy.ts");
  expect(code).toBe(0);
  expect(JSON.parse(out)).toMatchObject({ checked: 1, unformatted: [], failed: [] });
});

test("a folder stands for the files under it, less the ignored ones", async () => {
  const cwd = await repoWith(files);
  const report: Report = JSON.parse((await run(cwd, "--check", "--json", "src", "generated")).out);
  expect(report.checked).toBe(4);
  expect(report.unformatted.map(({ file }) => file)).toEqual(["src/messy.ts", "src/new.css", "src/unended.json"]);
  expect(JSON.parse((await run(path.join(cwd, "src"), "--check", "--json", ".")).out)).toMatchObject({ checked: 4 });
});

test("fails on a file it cannot read as code, saying where, and on options it does not know", async () => {
  const cwd = await repoWith({ "broken.ts": "const = 1;\n" });
  const broken = await run(cwd, "--check");
  expect(broken.code).toBe(1);
  expect(broken.err).toContain("broken.ts: could not format: broken.ts:1:7: Variable declaration expected.");
  const unknown = await run(cwd, "--fix");
  expect(unknown.code).toBe(2);
  expect(unknown.err).toStartWith("format: unknown option --fix");
});

test("reports a named file it cannot read, as data, and leaves a named ignored file alone", async () => {
  const cwd = await repoWith(files);
  const { code, out } = await run(cwd, "--check", "--json", "missing.ts", "generated/out.ts", "src/tidy.ts");
  const report: Report = JSON.parse(out);
  expect(code).toBe(1);
  expect(report.checked).toBe(1);
  expect(report.failed.map(({ file }) => file)).toEqual(["missing.ts"]);
  expect(report.failed[0]!.error).toContain("ENOENT");
});

test("never writes through a symbolic link, which could lead outside the repo", async () => {
  const outside = await mkdtemp(path.join(tmpdir(), "format-outside-"));
  try {
    await Bun.write(path.join(outside, "shared.ts"), "const a='x'\n");
    const cwd = await repoWith({ "src/tidy.ts": 'const b = "y";\n' });
    await symlink(path.join(outside, "shared.ts"), path.join(cwd, "src/linked.ts"));
    await Bun.$`git add -A`.cwd(cwd).quiet();
    expect((await run(cwd)).code).toBe(0);
    const named = await run(cwd, "--json", "src/linked.ts");
    expect(JSON.parse(named.out).failed).toEqual([{ file: "src/linked.ts", error: "a symbolic link; name the file it points to" }]);
    expect(await Bun.file(path.join(outside, "shared.ts")).text()).toBe("const a='x'\n");
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("lays out the files it is given outside a git repo", async () => {
  repo = await mkdtemp(path.join(tmpdir(), "format-cli-"));
  await Bun.write(path.join(repo, "loose.ts"), "const a='x'\n");
  expect(await run(repo, "loose.ts")).toMatchObject({ code: 0 });
  expect(await Bun.file(path.join(repo, "loose.ts")).text()).toBe('const a = "x";\n');
});

test("outside a git repo, asks for files rather than guess which of a folder's are the project's", async () => {
  repo = await mkdtemp(path.join(tmpdir(), "format-cli-"));
  await Bun.write(path.join(repo, "src/loose.ts"), "const a='x'\n");
  expect(await run(repo, "src")).toMatchObject({ code: 2, err: "format: src is a folder, and outside a git repo nothing says which of its files are the project's; name the files instead.\n" });
  expect(await run(repo)).toMatchObject({ code: 2, err: "format: outside a git repo, name the files to lay out; git is what says which files are the project's.\n" });
  expect(await Bun.file(path.join(repo, "src/loose.ts")).text()).toBe("const a='x'\n");
});

test("refuses a package.json it cannot read, and a format config of the wrong shape, before touching a file", async () => {
  for (const [manifest, err] of [
    ["{bad", "format: package.json is not valid JSON: "],
    ['{ "format": null }', 'format: "format" in package.json must be an object, such as { "ignore": ["generated/**"] }.\n'],
    ['{ "format": { "ignore": null } }', 'format: "format.ignore" in package.json must be a list of globs.\n'],
  ] as const) {
    const cwd = await repoWith({ "package.json": manifest, "a.ts": "const a='x'\n" });
    const result = await run(cwd);
    expect(result.code).toBe(2);
    expect(result.err).toStartWith(err);
    expect(await Bun.file(path.join(cwd, "a.ts")).text()).toBe("const a='x'\n");
    await rm(cwd, { recursive: true, force: true });
  }
});

test("reports a file it cannot write, goes on with the rest, and counts columns in characters", async () => {
  const cwd = await repoWith({ "locked.ts": "const x=1\n", "next.ts": "const y=1\n", "emoji.ts": 'const x = "😀";const y = 1;\n' });
  await chmod(path.join(cwd, "locked.ts"), 0o444);
  const { code, out } = await run(cwd, "--json", "locked.ts", "next.ts");
  const report: Report = JSON.parse(out);
  expect(code).toBe(1);
  expect(report.failed.map(({ file }) => file)).toEqual(["locked.ts"]);
  expect(report.written).toEqual(["next.ts"]);
  const checked: Report = JSON.parse((await run(cwd, "--check", "--json", "emoji.ts")).out);
  expect(checked.unformatted[0]).toMatchObject({ line: 1, column: 15 });
});
