import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { findUnused, type Finding } from "./find.ts";

/**
 * One repo that holds every way code is kept alive and every way it is not.
 * Each file says which it is; the test holds the finder to exactly the second.
 */
const FILES: Record<string, string> = {
  ".gitignore": "node_modules\n",
  "package.json": JSON.stringify({
    workspaces: ["packages/*"],
    scripts: { lint: "oxtool .", start: "bun scripts/run.ts" },
    devDependencies: { oxtool: "1", "left-pad": "1" },
    unused: { entries: ["packages/app/src/pluginTarget.ts"], ignore: ["packages/app/src/generated/**"] },
  }),
  "node_modules/oxtool/package.json": JSON.stringify({ name: "oxtool", bin: { oxtool: "cli.js" } }),
  "node_modules/left-pad/package.json": JSON.stringify({ name: "left-pad" }),
  ".github/workflows/ci.yml": "jobs:\n  check:\n    steps:\n      - run: bun packages/app/scripts/ciOnly.ts\n",
  "scripts/run.ts": 'import { helper } from "./helper.ts";\nhelper();\n',
  "scripts/helper.ts": "export function helper() {}\nexport function helperNoOneCalls() {}\n",

  "packages/lib/package.json": JSON.stringify({ name: "@x/lib", exports: { ".": "./src/index.ts" } }),
  "packages/lib/src/index.ts": 'export { lib } from "./lib.ts";\nexport const publicButUnimported = 1;\n',
  "packages/lib/src/lib.ts": "export const lib = 1;\nexport const libNoOneTakes = 2;\n",

  "packages/app/package.json": JSON.stringify({
    name: "@x/app",
    dependencies: { "@x/lib": "workspace:*", react: "1", "plugin-react": "1", compiler: "1", "never-imported": "1" },
    devDependencies: { "@types/react": "1", "@types/never-imported-either": "1" },
  }),
  "packages/app/tsconfig.json": JSON.stringify({ compilerOptions: { types: [], module: "preserve", moduleResolution: "bundler", allowImportingTsExtensions: true, paths: { "@/*": ["./src/*"] } } }),
  "packages/app/node_modules/plugin-react/package.json": JSON.stringify({ name: "plugin-react", peerDependencies: { compiler: "1" } }),
  "packages/app/index.html": '<!doctype html>\n<script type="module" src="/src/main.tsx"></script>\n',
  "packages/app/vite.config.ts": 'import react from "plugin-react";\nexport default { plugins: [react] };\n',
  "packages/app/scripts/ciOnly.ts": "console.log(1);\n",
  "packages/app/src/main.tsx": [
    'import React from "react";',
    'import { shown } from "@/shown.ts";',
    'import { lib } from "@x/lib";',
    'import pad from "lodash";',
    'import "./style.css";',
    'import "./missing.ts";',
    'const lazy = import("./lazy.ts");',
    'const pages = import.meta.glob("./pages/*.ts", { import: "meta" });',
    'const none = import.meta.glob("./nowhere/*.ts");',
    "console.log(React, shown, lib, pad, lazy, pages, none);",
    "",
  ].join("\n"),
  "packages/app/src/style.css": ".a {}\n",
  "packages/app/src/shown.ts": "export const shown = 1;\nexport type NoOneImports = number;\nexport function noOneCalls() {}\n",
  "packages/app/src/lazy.ts": "export const all = 1;\nexport const ofThem = 2;\n",
  "packages/app/src/pages/one.ts": "export const meta = {};\nexport const notTakenByTheGlob = 1;\n",
  "packages/app/src/orphan.ts": "export const orphan = 1;\n",
  "packages/app/src/tested.test.ts": 'import { tested } from "./tested.ts";\ntested();\n',
  "packages/app/src/tested.ts": "export function tested() {}\n",
  "packages/app/src/generated/out.ts": "export const generated = 1;\n",
  "packages/app/src/pluginTarget.ts": "export const fromAPlugin = 1;\n",
  "packages/app/src/env.d.ts": "declare const VERSION: string;\n",
};

let root = "";
let findings: Finding[] = [];

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "unused-find-"));
  for (const [file, text] of Object.entries(FILES)) await Bun.write(path.join(root, file), text);
  await mkdir(path.join(root, "node_modules/@x"), { recursive: true });
  await symlink(path.join(root, "packages/lib"), path.join(root, "node_modules/@x/lib"));
  await Bun.$`git init -q && git add -A`.cwd(root).quiet();
  findings = await findUnused(root);
});

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

test("finds exactly what nothing uses, and nothing that something does", () => {
  expect(findings).toEqual([
    { kind: "dependency", file: "package.json", name: "left-pad", field: "devDependencies" },
    { kind: "dependency", file: "packages/app/package.json", name: "never-imported", field: "dependencies" },
    { kind: "dependency", file: "packages/app/package.json", name: "@types/never-imported-either", field: "devDependencies" },
    { kind: "unlisted", file: "packages/app/src/main.tsx", line: 4, name: "lodash" },
    { kind: "unresolved", file: "packages/app/src/main.tsx", line: 6, specifier: "./missing.ts" },
    { kind: "unresolved", file: "packages/app/src/main.tsx", line: 9, specifier: "./nowhere/*.ts" },
    { kind: "file", file: "packages/app/src/orphan.ts" },
    { kind: "export", file: "packages/app/src/pages/one.ts", line: 2, name: "notTakenByTheGlob" },
    { kind: "export", file: "packages/app/src/shown.ts", line: 2, name: "NoOneImports" },
    { kind: "export", file: "packages/app/src/shown.ts", line: 3, name: "noOneCalls" },
    { kind: "export", file: "packages/lib/src/lib.ts", line: 2, name: "libNoOneTakes" },
    { kind: "export", file: "scripts/helper.ts", line: 2, name: "helperNoOneCalls" },
  ]);
});
