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

- each package.json's `exports`, `main`, `module`, `types` and `bin`;
- file paths in its scripts and in `.github/workflows`;
- test files (`*.test.*`, `*.spec.*`);
- `*.config.*` files at a package's root;
- `.d.ts` files;
- `<script src>` in HTML. A rooted path is looked up in the package and its `public/` folder.

From there it follows these, resolved the way the package's tsconfig resolves them, path aliases included:

- `import` and `export … from`;
- `import()` and `require()`;
- `import("x").T` types;
- `/// <reference types>`;
- `new URL("./x", import.meta.url)`;
- Vite's `import.meta.glob`. With `{ import: "name" }`, a glob takes only that name.

A namespace import or a dynamic import takes every export. An entry point's exports are its public face and are never reported.

A dependency is needed when one of these holds:

- the package's reachable code imports it;
- its tsconfig lists it under `types`;
- a script or workflow runs one of its binaries;
- it is the `@types` package of a needed one;
- a needed one lists it as a peer.

A root dependency's binaries count when any package's script runs them, since every package can run them.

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
