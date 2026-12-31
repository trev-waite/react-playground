import path from "node:path";

export const groups = ["unit", "contract", "integration"] as const;
type Group = typeof groups[number];

export function groupOf(file: string): Group {
  if (file.startsWith("src/live/")) return "unit";
  if (/^(scripts|vite)\//.test(file) || /\.integration[._](test|spec)\./.test(file)) return "integration";
  if (file.startsWith("src/lint/") || /\.contract[._](test|spec)\./.test(file)) return "contract";
  return "unit";
}

export function testFiles(): string[] {
  const files = new Bun.Glob("**/*{.test,.spec,_test,_spec}.{ts,tsx,js,jsx,mjs,cjs,mts,cts}");
  return [...files.scanSync({ cwd: path.join(import.meta.dir, "..") })]
    .filter(file => !/(^|\/)(node_modules|dist)\//.test(file))
    .sort();
}

if (import.meta.main) {
  const requested = process.argv.slice(2);
  const selected = requested.length ? requested : [...groups];
  const files = testFiles();
  for (const group of selected) {
    const count = files.filter(file => groupOf(file) === group).length;
    if (!count) throw new Error(`No tests in ${group}. Choose from ${groups.join(", ")}.`);
    console.log(`${group}: ${count} files`);
  }
  const paths = files.filter(file => selected.includes(groupOf(file))).map(file => `./${file}`);
  const child = Bun.spawn(["bun", "test", "--timeout", "30000", "--parallel", ...paths], { stdout: "inherit", stderr: "inherit" });
  process.exit(await child.exited);
}
