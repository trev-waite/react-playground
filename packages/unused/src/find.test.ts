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
  ".gitignore": "node_modules\nscripts/built/\n",
  "package.json": JSON.stringify({
    workspaces: { packages: ["packages/*"] },
    scripts: { lint: "oxtool .", start: "bun scripts/run.ts" },
    devDependencies: { oxtool: "1", "left-pad": "1", shared: "1", "tsconfig-base": "1", "@types/implicit": "1" },
    unused: { entries: ["packages/app/src/pluginTarget.ts"], ignore: ["packages/app/src/generated/**"] },
  }),
  "node_modules/oxtool/package.json": JSON.stringify({ name: "oxtool", bin: { oxtool: "cli.js" } }),
  "node_modules/left-pad/package.json": JSON.stringify({ name: "left-pad" }),
  "node_modules/shared/package.json": JSON.stringify({ name: "shared" }),
  "node_modules/tsconfig-base/package.json": JSON.stringify({ name: "tsconfig-base" }),
  "node_modules/tsconfig-base/tsconfig.json": JSON.stringify({ compilerOptions: {} }),
  "tsconfig.json": JSON.stringify({ extends: "tsconfig-base/tsconfig.json", compilerOptions: { module: "preserve", moduleResolution: "bundler", allowImportingTsExtensions: true, paths: { "~lib/*": ["./packages/lib/src/*"] } } }),
  ".github/workflows/ci.yml": "jobs:\n  check:\n    steps:\n      # bun packages/app/scripts/commentOnly.ts\n      - run: bun packages/app/scripts/ciOnly.ts\n",
  "scripts/run.ts": 'import { helper } from "./helper.ts";\nimport { built } from "./built/generated.ts";\nhelper(built);\n',
  "scripts/helper.ts": "export function helper() {}\nexport function helperNoOneCalls() {}\n",
  // Generated and ignored by git: the code it reaches counts, but it is no one's to tidy.
  "scripts/built/generated.ts": "export const built = 1;\nexport const builtButNotTaken = 2;\n",

  "packages/lib/package.json": JSON.stringify({ name: "@x/lib", bin: { libcli: "./bin/cli.ts" }, exports: { ".": "./src/index.ts", "./features/*": "./src/features/*.ts" } }),
  "packages/lib/bin/cli.ts": 'import { binOnly } from "../src/binOnly.ts";\nbinOnly();\n',
  "packages/lib/src/binOnly.ts": "export function binOnly() {}\n",
  "packages/lib/src/features/admin/panel.ts": "export const panel = 1;\n",
  "packages/lib/src/index.ts": 'export { lib } from "./lib.ts";\nexport * from "./star.ts";\nexport const publicButUnimported = 1;\n',
  "packages/lib/src/star.ts": "export const starred = 1;\nexport default function starsNeverForwardThis() {}\n",
  "packages/lib/src/lib.ts": 'import { rooted } from "~lib/rooted.ts";\nexport const lib = rooted;\nexport const libNoOneTakes = 2;\n',
  "packages/lib/src/rooted.ts": "export const rooted = 1;\n",

  "packages/plain/package.json": JSON.stringify({ name: "@x/plain" }),
  "packages/plain/index.js": "export const plain = 1;\n",
  "packages/mained/package.json": JSON.stringify({ name: "@x/mained", main: "lib", module: "./esm.ts", types: "./typesEntry.ts" }),
  "packages/mained/lib/index.js": "export const fromAFolder = 1;\n",
  "packages/mained/esm.ts": "export const fromModule = 1;\n",
  "packages/mained/typesEntry.ts": "export type FromTypes = 1;\n",
  "packages/started/package.json": JSON.stringify({ name: "@x/started", main: "./start.js" }),
  "packages/started/start.js": "export const started = 1;\n",
  "packages/hashed/package.json": JSON.stringify({ name: "@x/hashed", exports: { ".": "./src/index.ts" } }),
  "packages/hashed/src/index.ts": "export const hashed = 1;\n",
  "packages/aliased/package.json": JSON.stringify({ name: "@x/aliased", exports: { ".": "./src/index.ts" }, dependencies: { "dep-x": "1" } }),
  "packages/aliased/tsconfig.json": JSON.stringify({ compilerOptions: { module: "preserve", moduleResolution: "bundler", paths: { "*": ["./src/*"] } } }),
  "packages/aliased/node_modules/dep-x/package.json": JSON.stringify({ name: "dep-x", types: "index.d.ts" }),
  "packages/aliased/node_modules/dep-x/index.d.ts": "export declare const x: number;\n",
  "packages/aliased/src/index.ts": 'import { x } from "dep-x";\nexport const aliased = x;\n',

  "packages/util/package.json": JSON.stringify({ name: "@x/util" }),
  "packages/util/src/only.ts": "export const only = 1;\nexport const notOnly = 2;\n",

  "packages/app/package.json": JSON.stringify({
    name: "@x/app",
    imports: { "#local": "./src/local.ts", "#ext": "ext-dep", "#hashed": "@x/hashed" },
    dependencies: { "@x/lib": "workspace:*", "@x/util": "workspace:*", react: "1", "plugin-react": "1", compiler: "1", "never-imported": "1", "ext-dep": "1", preact: "1", "@x/hashed": "workspace:*" },
    devDependencies: { "@types/react": "1", "@types/node": "1", "@types/never-imported-either": "1", "@types/gadget": "1", "@types/vitals": "1" },
  }),
  "packages/app/tsconfig.json": JSON.stringify({ compilerOptions: { types: ["vitals"], jsx: "react-jsx", module: "preserve", moduleResolution: "bundler", allowImportingTsExtensions: true, paths: { "@/*": ["./src/*"] } } }),
  "packages/app/node_modules/ext-dep/package.json": JSON.stringify({ name: "ext-dep", types: "index.d.ts" }),
  "packages/app/node_modules/ext-dep/index.d.ts": "export declare const ext: number;\n",
  "packages/app/node_modules/preact/package.json": JSON.stringify({ name: "preact" }),
  "packages/app/node_modules/@types/gadget/package.json": JSON.stringify({ name: "@types/gadget", types: "index.d.ts" }),
  "packages/app/node_modules/@types/gadget/index.d.ts": "declare const gadget: number;\nexport default gadget;\n",
  "packages/app/node_modules/plugin-react/package.json": JSON.stringify({ name: "plugin-react", peerDependencies: { compiler: "1" } }),
  "packages/app/index.html": '<!doctype html>\n<script type="module" src="/src/main.tsx"></script>\n<script src="/legacy.js"></script>\n',
  "packages/app/other.html": '<SCRIPT type="module" src = "./src/fromHtml.ts?v=1"></SCRIPT>\n',
  "packages/app/public/legacy.js": "console.log(1);\n",
  "packages/app/src/fromHtml.ts": "console.log(1);\n",
  "packages/app/vite.config.ts": 'import react from "plugin-react";\nexport default { plugins: [react] };\n',
  "packages/app/scripts/ciOnly.ts": "console.log(1);\n",
  "packages/app/scripts/commentOnly.ts": "console.log(1);\n",
  "packages/app/src/main.tsx": [
    'import { shown } from "@/shown.ts";',
    'import { lib } from "@x/lib";',
    'import pad from "lodash";',
    'import "./style.css";',
    'import "./missing.ts";',
    'const lazy = import("./lazy.ts");',
    'const pages = import.meta.glob("./pages/*.ts", { import: "meta" });',
    'const none = import.meta.glob("./nowhere/*.ts");',
    'import { only } from "@x/util/src/only.ts";',
    'import { local } from "#local";',
    'import { live, shadowed } from "./barrel.ts";',
    'import { x } from "./named.ts";',
    'import source from "./raw.ts?raw";',
    'import "./node.ts";',
    'import shared from "shared";',
    'import { ns } from "./nsBarrel.ts";',
    'import * as everything from "./starTop.ts";',
    'import { ext } from "#ext";',
    'import "./typed.ts";',
    'import "./pragma.tsx";',
    'import { "*" as literal } from "./literal.ts";',
    'const asset = new URL("./asset.js", import.meta.url);',
    'import { hashed } from "#hashed";',
    'import "./checked.js";',
    'import "./globalsUser.ts";',
    'import "./cjs.ts";',
    'const widgets = import.meta.glob(["./widgets/*.ts", "!./widgets/skip.ts"]);',
    'const label = "@jsxImportSource nothing";',
    "const view = <div />;",
    "console.log(shown, lib, pad, lazy, pages, none, only, local, live, shadowed, x, source, shared, ns, everything, ext, literal, asset, hashed, widgets, label, view);",
    "",
  ].join("\n"),
  "packages/app/src/style.css": ".a {}\n",
  "packages/app/src/shown.ts": "export const shown = 1;\nexport type NoOneImports = number;\nexport function noOneCalls() {}\n",
  "packages/app/src/lazy.ts": "export const all = 1;\nexport const ofThem = 2;\n",
  "packages/app/src/pages/one.ts": "export const meta = {};\nexport const notTakenByTheGlob = 1;\n",
  "packages/app/src/local.ts": "export const local = 1;\n",
  "packages/app/src/barrel.ts": 'export * from "./impl.ts";\nexport const shadowed = 0;\n',
  "packages/app/src/impl.ts": "export const live = 1;\nexport const behindAStar = 2;\nexport const shadowed = 3;\n",
  "packages/app/src/named.ts": 'export { x, y } from "./chain.ts";\n',
  "packages/app/src/chain.ts": "export const x = 1;\nexport const y = 2;\n",
  "packages/app/src/raw.ts": "export const readAsText = 1;\n",
  "packages/app/src/node.ts": '/// <reference types="node" />\nexport {};\n',
  "packages/app/src/nsBarrel.ts": 'export * as ns from "./nsTaken.ts";\nexport * as nsNoOneTakes from "./nsLeft.ts";\n',
  "packages/app/src/nsTaken.ts": "export const takenThroughTheNamespace = 1;\n",
  "packages/app/src/nsLeft.ts": "export const leftWithItsNamespace = 1;\n",
  "packages/app/src/starTop.ts": 'export * from "./starMid.ts";\n',
  "packages/app/src/starMid.ts": 'export * from "./starLeaf.ts";\n',
  "packages/app/src/starLeaf.ts": "export const deep = 1;\nexport default 2;\n",
  "packages/app/src/typed.ts": '/// <reference types="gadget" />\nimport gadget from "gadget";\nconsole.log(gadget);\n',
  "packages/app/src/pragma.tsx": "/** @jsxImportSource preact */\nconsole.log(<p />);\n",
  "packages/app/src/literal.ts": 'export { value as "*" } from "./literalValue.ts";\n',
  "packages/app/src/literalValue.ts": "export const value = 1;\nexport const notValue = 2;\n",
  "packages/app/src/asset.js": "export const readAsAnAsset = 1;\n",
  "packages/app/src/checked.js": '/** @type {import("./shape.ts").Shape} */\nconst shape = {};\nconsole.log(shape);\n',
  "packages/app/src/shape.ts": "export type Shape = {};\n",
  "packages/app/src/globalsUser.ts": '/// <reference path="./globals.ts" />\nconsole.log(GLOBAL);\nexport {};\n',
  "packages/app/src/globals.ts": "declare const GLOBAL: number;\n",
  "packages/app/src/cjs.ts": 'import legacy = require("./legacyCjs.ts");\nconst required = require("./required.ts");\nconsole.log(legacy, required);\nexport {};\n',
  "packages/app/src/legacyCjs.ts": "export const kept = 1;\n",
  "packages/app/src/required.ts": "export const alsoKept = 1;\n",
  "packages/app/src/widgets/one.ts": "export const widget = 1;\n",
  "packages/app/src/widgets/skip.ts": "export const skipped = 1;\n",
  "packages/app/src/orphan.ts": "export const orphan = 1;\n",
  "packages/app/src/tested.test.ts": 'import { tested } from "./tested.ts";\ntested();\n',
  "packages/app/src/tested.ts": "export function tested() {}\n",
  "packages/app/src/generated/out.ts": "export const generated = 1;\n",
  "packages/app/src/pluginTarget.ts": "export const fromAPlugin = 1;\n",
  "packages/app/src/env.d.ts": 'declare const VERSION: import("./version.ts").Version;\n',
  "packages/app/src/version.ts": "export type Version = string;\nexport type NotDeclared = number;\n",
};

let root = "";
let findings: Finding[] = [];

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "unused-find-"));
  for (const [file, text] of Object.entries(FILES)) await Bun.write(path.join(root, file), text);
  await mkdir(path.join(root, "node_modules/@x"), { recursive: true });
  await symlink(path.join(root, "packages/lib"), path.join(root, "node_modules/@x/lib"));
  await symlink(path.join(root, "packages/util"), path.join(root, "node_modules/@x/util"));
  await symlink(path.join(root, "packages/hashed"), path.join(root, "node_modules/@x/hashed"));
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
    { kind: "file", file: "packages/app/scripts/commentOnly.ts" },
    { kind: "export", file: "packages/app/src/chain.ts", line: 2, name: "y" },
    { kind: "export", file: "packages/app/src/impl.ts", line: 2, name: "behindAStar" },
    { kind: "export", file: "packages/app/src/impl.ts", line: 3, name: "shadowed" },
    { kind: "export", file: "packages/app/src/literalValue.ts", line: 2, name: "notValue" },
    { kind: "unlisted", file: "packages/app/src/main.tsx", line: 3, name: "lodash" },
    { kind: "unresolved", file: "packages/app/src/main.tsx", line: 5, specifier: "./missing.ts" },
    { kind: "unresolved", file: "packages/app/src/main.tsx", line: 8, specifier: "./nowhere/*.ts" },
    { kind: "export", file: "packages/app/src/named.ts", line: 1, name: "y" },
    { kind: "export", file: "packages/app/src/nsBarrel.ts", line: 2, name: "nsNoOneTakes" },
    { kind: "export", file: "packages/app/src/nsLeft.ts", line: 1, name: "leftWithItsNamespace" },
    { kind: "file", file: "packages/app/src/orphan.ts" },
    { kind: "export", file: "packages/app/src/pages/one.ts", line: 2, name: "notTakenByTheGlob" },
    { kind: "export", file: "packages/app/src/shown.ts", line: 2, name: "NoOneImports" },
    { kind: "export", file: "packages/app/src/shown.ts", line: 3, name: "noOneCalls" },
    { kind: "export", file: "packages/app/src/starLeaf.ts", line: 2, name: "default" },
    { kind: "unlisted", file: "packages/app/src/typed.ts", line: 2, name: "gadget" },
    { kind: "export", file: "packages/app/src/version.ts", line: 2, name: "NotDeclared" },
    { kind: "file", file: "packages/app/src/widgets/skip.ts" },
    { kind: "export", file: "packages/lib/src/lib.ts", line: 3, name: "libNoOneTakes" },
    { kind: "export", file: "packages/lib/src/star.ts", line: 2, name: "default" },
    { kind: "export", file: "packages/util/src/only.ts", line: 2, name: "notOnly" },
    { kind: "export", file: "scripts/helper.ts", line: 2, name: "helperNoOneCalls" },
  ]);
});
