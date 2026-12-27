import { expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";

/**
 * Curve's shape, checked on its syntax tree: what runs in the page, what the
 * package may depend on, and what it offers. Each failure names the rule and
 * the place, so the fix is to follow the rule, not to loosen it.
 */

const SRC = import.meta.dir;
const files = [...new Bun.Glob("*.ts").scanSync(SRC)].map(name => path.join(SRC, name)).toSorted();
const program = ts.createProgram(files, { strict: true, noEmit: true, allowImportingTsExtensions: true, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [] });
const checker = program.getTypeChecker();
const source = (file: string) => program.getSourceFile(path.join(SRC, file))!;
const where = (node: ts.Node) => `${path.basename(node.getSourceFile().fileName)}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}`;

type Import = { from: string; specifier: string; typeOnly: boolean; names: string[]; node: ts.Node };

function importsOf(file: ts.SourceFile): Import[] {
  return file.statements.flatMap((statement): Import[] => {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      const bindings = clause?.namedBindings;
      const named = bindings && ts.isNamedImports(bindings) ? bindings.elements : [];
      const typeOnly = !!clause?.isTypeOnly || (named.length > 0 && named.every(element => element.isTypeOnly) && !clause?.name);
      return [{ from: path.basename(file.fileName), specifier: statement.moduleSpecifier.text, typeOnly, names: named.map(element => (element.propertyName ?? element.name).text), node: statement }];
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      const named = statement.exportClause && ts.isNamedExports(statement.exportClause) ? statement.exportClause.elements : [];
      return [{ from: path.basename(file.fileName), specifier: statement.moduleSpecifier.text, typeOnly: statement.isTypeOnly, names: named.map(element => (element.propertyName ?? element.name).text), node: statement }];
    }
    return [];
  });
}

/** The modules the package ships: index.ts and everything it reaches. */
const shipped = (() => {
  const reached = new Set<string>();
  const visit = (name: string) => {
    if (reached.has(name)) return;
    reached.add(name);
    for (const { specifier } of importsOf(source(name))) if (specifier.startsWith("./")) visit(specifier.slice(2));
  };
  visit("index.ts");
  return reached;
})();

test("every file ships from index.ts, or is a test, or the tests' fixtures", () => {
  const stray = files.map(file => path.basename(file)).filter(name => !shipped.has(name) && !name.endsWith(".test.ts") && name !== "fixtures.ts");
  expect(stray).toEqual([]);
});

test("shipped code imports only its own modules, by relative path, never the tests or their fixtures", () => {
  const wrong = [...shipped].flatMap(name =>
    importsOf(source(name))
      .filter(({ specifier }) => !/^\.\/[a-z]+\.ts$/.test(specifier) || specifier === "./fixtures.ts" || specifier.endsWith(".test.ts"))
      .map(({ node, specifier }) => `${where(node)} imports ${specifier}`),
  );
  expect(wrong).toEqual([]);
});

test("the package has no runtime dependencies", async () => {
  const manifest = await Bun.file(path.join(SRC, "../package.json")).json();
  expect(Object.keys(manifest).filter(key => /^(peer|optional|bundled)?[dD]ependencies$/.test(key) && key !== "devDependencies")).toEqual([]);
});

test("Curve's in-page half runs in the page, so it imports types only and its function uses nothing from outside itself", () => {
  const inPage = source("page.ts");
  const valueImports = importsOf(inPage).filter(({ typeOnly }) => !typeOnly).map(({ node }) => where(node));
  const install = inPage.statements.find((statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === "installCurve");
  expect(install).toBeDefined();
  const outside: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && !ts.isTypeNode(node.parent) && !ts.isTypeReferenceNode(node.parent)) {
      const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
      const local = declarations.filter(declaration => declaration.getSourceFile() === inPage);
      const fromHere = local.some(declaration => declaration.pos >= install!.pos && declaration.end <= install!.end);
      const typeOnly = local.every(declaration => ts.isTypeAliasDeclaration(declaration) || ts.isInterfaceDeclaration(declaration) || ts.isImportSpecifier(declaration));
      if (local.length > 0 && !fromHere && !typeOnly) outside.push(`${where(node)} ${node.text}`);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(install!, visit);
  expect({ valueImports, outside }).toEqual({ valueImports: [], outside: [] });
});

test("every export of a shipped module is used by another, so nothing offers a way no one takes", () => {
  const used = new Set([...shipped].flatMap(name => importsOf(source(name)).flatMap(({ specifier, names }) => names.map(imported => `${specifier.slice(2)}#${imported}`))));
  const unused = [...shipped]
    .filter(name => name !== "index.ts")
    .flatMap(name => {
      const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source(name))!);
      return exports.map(symbol => `${name}#${symbol.name}`).filter(key => !used.has(key));
    });
  expect(unused).toEqual([]);
});

test("the public API is exactly this; a change here is a change for every runner", () => {
  const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(source("index.ts"))!).map(symbol => symbol.name);
  expect(exported.toSorted()).toEqual([
    "Check",
    "FailReason",
    "Finding",
    "Frame",
    "InPageCurve",
    "InconclusiveReason",
    "Jump",
    "Overshoot",
    "Page",
    "Property",
    "Settle",
    "Snap",
    "Stall",
    "Time",
    "Trace",
    "TraceData",
    "TraceError",
    "Track",
    "analyze",
    "installClock",
    "pageScript",
    "parseTrace",
    "record",
  ]);
});
