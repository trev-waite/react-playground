import { expect, test } from "bun:test";
import path from "node:path";
import fc from "fast-check";
import ts from "typescript";
import { unexport } from "./fix.ts";
import { scan } from "./scan.ts";
import { CODE } from "./workspace.ts";

// One seed, so every run tries the same cases and a case that fails fails every run; change it to try others.
fc.configureGlobal({ seed: 1 });

const fix = (text: string, ...names: string[]) => unexport("a.ts", text, new Set(names), "isolated");

test("drops the export keyword from a declaration, keeping its comment and body", () => {
  expect(fix("/** Doc. */\nexport function a() {}\nexport const b = 1;\nexport type C = 1;\n", "a", "C")).toBe("/** Doc. */\nfunction a() {}\nexport const b = 1;\ntype C = 1;\n");
});

test("drops a name from an export list, wherever it stands, and the list once it is empty", () => {
  expect(fix('export { a, b, c } from "./x";\n', "a")).toBe('export { b, c } from "./x";\n');
  expect(fix('export { a, b, c } from "./x";\n', "b")).toBe('export { a, c } from "./x";\n');
  expect(fix('export { a, b, c } from "./x";\n', "b", "c")).toBe('export { a } from "./x";\n');
  expect(fix('export {\n  a,\n  b,\n  type C,\n} from "./x";\n', "b", "C")).toBe('export {\n  a,\n} from "./x";\n');
  expect(fix('const a = 1;\nexport { a };\nexport type { T } from "./t";\nconsole.log(a);\n', "a", "T")).toBe("const a = 1;\nconsole.log(a);\nexport {};\n");
});

test("keeps a module running when the last name it was re-exported for goes", () => {
  expect(fix('export { a } from "./setup";\nexport { b, c } from "./other";\n', "a", "b", "c")).toBe('import "./setup";\nimport "./other";\n');
  expect(fix('export { a, type T } from "./setup";\n', "a")).toBe('import "./setup";\nexport { type T } from "./setup";\n');
});

test("lets a re-export of types alone go, as compilers do, and turns an unused namespace into what it ran", () => {
  expect(fix('export { type T } from "./dep";\nexport const a = 1;\n', "T")).toBe("export const a = 1;\n");
  expect(fix('export * as ns from "./dep" with { type: "json" };\nexport type * as types from "./types";\nexport const a = 1;\n', "ns", "types")).toBe('import "./dep" with { type: "json" };\nexport const a = 1;\n');
});

test("with verbatimModuleSyntax, a re-export runs its module whatever it names, so its last name going leaves the load", () => {
  const verbatim = (text: string, ...names: string[]) => unexport("a.ts", text, new Set(names), "verbatim");
  expect(verbatim('export { type T } from "./dep";\nexport const a = 1;\n', "T")).toBe('import "./dep";\nexport const a = 1;\n');
  expect(verbatim('export { a, type T } from "./setup";\n', "a")).toBe('export { type T } from "./setup";\n');
  expect(verbatim('export type { T } from "./types";\nexport const a = 1;\n', "T")).toBe("export const a = 1;\n");
});

test("where a type need not say type, refuses to remove a name that might be the one its module ran for", () => {
  const unmarked = (text: string, ...names: string[]) => unexport("a.ts", text, new Set(names), "whole");
  const refused = 'a.ts: whether the re-export from "./types" runs its module depends on which of its names are types, which nothing marks';
  expect(() => unmarked('export { T } from "./types";\nexport const a = 1;\n', "T")).toThrow(refused);
  expect(() => unmarked('export { value, Shape } from "./types";\n', "value")).toThrow(refused);
  expect(unmarked('export { type T, U } from "./types";\n', "T")).toBe('export { U } from "./types";\n');
  expect(unmarked("const a = 1;\nexport { a };\nexport const b = 2;\n", "a")).toBe("const a = 1;\nexport const b = 2;\n");
});

test("keeps a module's import attributes when only its loading stays", () => {
  expect(fix('export { data } from "./data.json" with { type: "json" };\n', "data")).toBe('import "./data.json" with { type: "json" };\n');
});

test("refuses an edit that would join the statements either side of it into one", () => {
  expect(() => fix("const a = 1\nexport { a }\n[a].forEach(console.log)\n", "a")).toThrow("a.ts: stopping exports would join two statements into one; end its statements with semicolons first.");
});

test("keeps a file a module once nothing else marks it as one", () => {
  expect(fix("export const cache = 1;\n", "cache")).toBe("const cache = 1;\nexport {};\n");
  expect(fix('import { x } from "./x";\nexport const cache = x;\n', "cache")).toBe('import { x } from "./x";\nconst cache = x;\n');
});

test("leaves what it cannot remove alone: a default export, and a declaration that binds a name still used", () => {
  const text = "export default function a() {}\nexport const b = 1, c = 2;\nexport const { d, e } = f;\n";
  expect(fix(text, "default", "b", "d")).toBe(text);
  expect(fix(text, "b", "c", "d", "e")).toBe("export default function a() {}\nconst b = 1, c = 2;\nconst { d, e } = f;\n");
});

test("leaves every overload of a function unexported together", () => {
  expect(fix("export function a(x: string): void;\nexport function a(x: number): void;\nexport function a(x: unknown) {}\n", "a")).toBe("function a(x: string): void;\nfunction a(x: number): void;\nfunction a(x: unknown) {}\nexport {};\n");
});

const ROOT = path.join(import.meta.dir, "../../..");
const modules = await Promise.all(
  (await Bun.$`git ls-files -z`.cwd(ROOT).quiet().text())
    .split("\0")
    .filter(file => CODE.test(file) && !file.endsWith(".d.ts"))
    .map(async file => ({ file, text: await Bun.file(path.join(ROOT, file)).text() })),
);
const exportedNames = (file: string, text: string) => new Set(scan(file, text).exports.map(({ name }) => name));

/** The modules a file loads when it runs, compiled as this repo compiles it, with verbatimModuleSyntax: every import and re-export but `import type` and `export type`. */
function loaded(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  return source.statements
    .flatMap(statement => {
      if (ts.isImportDeclaration(statement)) return statement.importClause?.isTypeOnly ? [] : [statement.moduleSpecifier];
      return ts.isExportDeclaration(statement) && statement.moduleSpecifier && !statement.isTypeOnly ? [statement.moduleSpecifier] : [];
    })
    .map(specifier => (specifier as ts.StringLiteral).text)
    .filter((specifier, n, all) => all.indexOf(specifier) === n)
    .toSorted();
}

/** Names a fix can always remove: those an export list names, and those a declaration exports alone. */
function removable(file: string, text: string): Set<string> {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  return new Set(
    source.statements.flatMap(statement => {
      if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) return statement.exportClause.elements.map(element => element.name.text);
      const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
      if (!modifiers.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) || modifiers.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)) return [];
      if (ts.isVariableStatement(statement)) {
        const [only, ...more] = statement.declarationList.declarations;
        return only && !more.length && ts.isIdentifier(only.name) ? [only.name.text] : [];
      }
      const name = (statement as ts.DeclarationStatement).name;
      return name && ts.isIdentifier(name) ? [name.text] : [];
    }),
  );
}

test(
  "on every module in the repo, for any names, it stops exporting those it can and no others, still loads every module it loaded, and a second pass changes nothing",
  () => {
    const withExports = modules.filter(({ file, text }) => exportedNames(file, text).size);
    fc.assert(
      fc.property(
        fc.constantFrom(...withExports).chain(module => fc.record({ module: fc.constant(module), names: fc.subarray([...exportedNames(module.file, module.text)]) })),
        ({ module: { file, text }, names }) => {
          const chosen = new Set(names);
          const fixed = unexport(file, text, chosen, "verbatim");
          const before = exportedNames(file, text);
          const after = exportedNames(file, fixed);
          expect([...after].filter(name => !before.has(name))).toEqual([]);
          expect([...before].filter(name => !after.has(name) && !chosen.has(name))).toEqual([]);
          expect([...removable(file, text)].filter(name => chosen.has(name) && after.has(name))).toEqual([]);
          expect(loaded(file, fixed)).toEqual(loaded(file, text));
          expect(unexport(file, fixed, chosen, "verbatim")).toBe(fixed);
        },
      ),
      { numRuns: 500 },
    );
  },
  60_000,
);
