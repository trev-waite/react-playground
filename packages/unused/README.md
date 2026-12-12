# Unused

Finds what nothing uses in a git repo of TypeScript and JavaScript packages:

- code files no entry point reaches;
- exports no other module imports;
- dependencies nothing needs.

It also finds two kinds of broken reference: imports of packages no manifest lists, and imports or globs that name no file.

One runtime dependency: `typescript`, whose parser and module resolution it uses. TypeScript source, for Bun.

```sh
bun run unused             # exit 1 and name each finding; 0 when nothing is unused
bun run unused -- --json   # the same as JSON: { findings: [...] }
bun run unused -- --fix    # stop exporting what no other module imports, then report what is left
```

Exit codes: 0 when nothing is unused, 1 when something is, 2 for an unknown argument or a config it cannot read. After `--fix`, run the typechecker: a declaration that was only exported is now an unused local, and `noUnusedLocals` names it for deletion.

```ts
import { findUnused } from "@react-playground/unused";

for (const finding of await findUnused(repoRoot)) {
  if (finding.kind === "export") console.log(`${finding.file}:${finding.line} ${finding.name}`);
}
```

Each `Finding` is one of these, told apart by `kind`:

- `file`
- `export`
- `dependency`
- `unlisted`
- `unresolved`

Each one says where it is.

## What keeps code alive

Entry points are what something outside the code starts from:

- each package.json's `exports`, `main` (as written, with `.js`, or as a folder's `index.js`, as Node finds it), `module`, `types` and `bin`;
- file paths in its scripts and in `.github/workflows`;
- test files (`*.test.*`, `*.spec.*`);
- `*.config.*` files at a package's root;
- `.d.ts` files;
- `<script src>` in HTML, less any query. A rooted path is looked up in the package and its `public/` folder;
- a package's `index.js` when it names neither `main` nor `exports`, as Node does.

From there it follows these, resolved the way the package's tsconfig resolves them, path aliases included. A package without a tsconfig resolves the way the root's does. An alias that names no file falls back to the package of that name, as the compiler does:

- `import` and `export … from`;
- `import()` and `require()`;
- `import("x").T` types, and in JavaScript files, those in JSDoc;
- `/// <reference types>` and `/// <reference path>`;
- `new URL("./x", import.meta.url)`, which takes the whole file: a worker or an asset is used outside the code;
- Vite's `import.meta.glob`. With `{ import: "name" }`, a glob takes only that name.

Running a module and taking its names are separate. A re-export (`export { a } from "./x"`, `export * from "./x"`) runs `./x` but takes nothing from it until something asks the re-exporter for `a`. Then the ask passes along the chain. `export *` never passes `default`, nor a name the re-exporter declares itself. `export * as ns` passes every name once something takes `ns`.

These take every export:

- a namespace import;
- a dynamic import;
- an import with a query such as `?raw`, which hands the file to a loader.

An entry point's exports are its public face and are never reported.

A dependency is needed when one of these holds:

- the package's reachable code imports it;
- its tsconfig lists it under `types`;
- a script or workflow runs one of its binaries;
- it is the `@types` package of a needed one;
- a needed one lists it as a peer;
- the package imports it but the root lists it, in which case it counts for the root;
- with `jsx: "react-jsx"`, the package has JSX (the file's `@jsxImportSource` pragma, as the parser reads it, else the tsconfig's `jsxImportSource`, else `react`);
- a `#` import in the package's `imports` maps to it, a workspace package included;
- its tsconfig `extends` a config the package ships.

A root dependency's binaries count when any package's script runs them, since every package can run them. A `/// <reference types="x" />` is satisfied by `x` or `@types/x`. A runtime import of `x` is satisfied only by `x`, even in a file that also references its types.

`--fix` changes what is exported, never what runs:

- when a re-export that ran `x` stops running it, or an `export * as ns` goes, `import "x"` keeps `x` running, with its import attributes. Which re-exports run `x` follows the package's tsconfig: with `verbatimModuleSyntax`, every one but `export type { T } from "x"`; with `isolatedModules`, every one with a name not marked `type`;
- when a file loses its last import or export, `export {}` keeps it a module.

A package that compiles with neither need not mark a re-exported type with `type`, so there whether `export { T, U } from "x"` runs `x` depends on which of its names are types, which the syntax doesn't say. Removing a name not marked `type` from such a re-export is refused.

It checks every edit before it writes any. A file whose edit would break its syntax, join two statements into one because they lack semicolons, or guess at a re-export as above, is left as it was: the CLI says why and keeps its findings.

## Not covered

The finder does not read these:

- CommonJS `exports.x =`;
- declaration merging. A type and a value with one name are one export.

It does not resolve these:

- `require`-mode conditions;
- package subpaths that do not exist. The typechecker reports those.

It reads JSX's runtime package from the tsconfig only. Without a tsconfig, Bun's own default (`react`) is not assumed.

File paths in commands count as entries, so `echo src/a.ts` in a script keeps `src/a.ts` alive.

## Config

Some entry points are invisible to the code, such as a file a build plugin aliases a package to, or a module that generated code imports. Name them in the root `package.json`. You can also name files that something else writes, so they are never reported:

```json
{ "unused": { "entries": ["src/gpu/vgpuGate.ts"], "ignore": ["generated/**"] } }
```

## Tests

- `find.test.ts`: one fixture repo with every way code is kept alive and every way it is not, held to the exact findings.
- `fix.test.ts`: the `--fix` edits by example, and laws over every module in the repo. It stops exporting only the names given. It keeps every import. A second pass changes nothing.
- `cli.e2e.test.ts`: the command in a scratch git repo.
- `architecture.test.ts`: the package's imports, dependencies and public API.
