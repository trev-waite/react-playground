import { expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";

/**
 * The package's shape, checked on its syntax tree. Each failure names the rule
 * and the place, so the fix is to follow the rule, not to loosen it.
 */

const SRC = import.meta.dir;
const names = [...new Bun.Glob("*.ts").scanSync(SRC)].toSorted();
const parsed = new Map(await Promise.all(names.map(async name => [name, ts.createSourceFile(name, await Bun.file(path.join(SRC, name)).text(), ts.ScriptTarget.Latest, true)] as const)));
const where = (node: ts.Node) => `${node.getSourceFile().fileName}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}`;

/** Every module a file names: static imports and re-exports, `import()` and `require()`. */
const importsOf = (name: string) => {
  const found: { specifier: string; node: ts.Node }[] = [];
  const visit = (node: ts.Node): void => {
    const specifier =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))
          ? node.arguments[0]
          : undefined;
    if (specifier && ts.isStringLiteralLike(specifier)) found.push({ specifier: specifier.text, node });
    else if (specifier) found.push({ specifier: specifier.getText(), node });
    ts.forEachChild(node, visit);
  };
  visit(parsed.get(name)!);
  return found;
};

/** What the package runs: the library from index.ts, the command from cli.ts, and every module they reach. */
const shipped = (() => {
  const reached = new Set<string>();
  const visit = (name: string) => {
    if (reached.has(name)) return;
    reached.add(name);
    for (const { specifier } of importsOf(name)) if (specifier.startsWith("./")) visit(specifier.slice(2));
  };
  visit("index.ts");
  visit("cli.ts");
  return reached;
})();

test("every file is the library, the command, something they reach, or a test", () => {
  expect(names.filter(name => !shipped.has(name) && !name.endsWith(".test.ts"))).toEqual([]);
});

test("shipped code imports its own modules by relative path, TypeScript, and Node's path, module and fs builtins, nothing else", () => {
  const wrong = [...shipped].flatMap(name =>
    importsOf(name)
      .filter(({ specifier }) => !/^\.\/[a-z]+\.ts$/.test(specifier) && specifier !== "typescript" && !["node:path", "node:module", "node:fs/promises"].includes(specifier))
      .map(({ node, specifier }) => `${where(node)} imports ${specifier}`),
  );
  expect(wrong).toEqual([]);
});

test("the only runtime dependency is TypeScript, whose parser and module resolution the finder uses", async () => {
  const manifest = await Bun.file(path.join(SRC, "../package.json")).json();
  expect(manifest.dependencies).toEqual({ typescript: expect.any(String) });
  expect(Object.keys(manifest).filter(key => /^(peer|optional|bundled)Dependencies$/.test(key))).toEqual([]);
});

test("the public API is exactly this; a change here is a change for every caller", () => {
  const program = ts.createProgram([path.join(SRC, "index.ts")], { noEmit: true, allowImportingTsExtensions: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [] });
  const checker = program.getTypeChecker();
  const index = program.getSourceFile(path.join(SRC, "index.ts"))!;
  expect(checker.getExportsOfModule(checker.getSymbolAtLocation(index)!).map(symbol => symbol.name).toSorted()).toEqual(["Finding", "findUnused", "unexport"]);
});
