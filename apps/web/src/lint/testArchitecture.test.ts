import { expect, test } from "bun:test";
import ts from "typescript";
import { groupOf, groups, testFiles } from "../../scripts/testGroups";
import { readSource, report } from "./source";
import { parse } from "./syntax";

function memberName(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text;
}

function implementationPath(node: ts.Node): boolean {
  if (ts.isIdentifier(node)) {
    for (let scope = node.parent; scope; scope = scope.parent) {
      if (ts.isFunctionLike(scope) && scope.parameters.some(param => ts.isIdentifier(param.name) && param.name.text === node.text)) return false;
      if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
      for (const statement of scope.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const list = statement.declarationList;
        const binding = list.declarations.find(item => ts.isIdentifier(item.name) && item.name.text === node.text);
        if (binding) return !!(list.flags & ts.NodeFlags.Const) && !!binding.initializer && binding.end < node.end && implementationPath(binding.initializer);
      }
    }
  }
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
    const value = ts.isTemplateExpression(node) ? node.templateSpans.at(-1)!.literal.text : node.text;
    return /\.(?:[cm]?[jt]sx?|s?css)(?:[?#]|$)/i.test(value) && !/(^|\/)(public|dist|fixtures)\//.test(value);
  }
  if (ts.isCallExpression(node) || ts.isNewExpression(node)) return node.arguments?.some(implementationPath) ?? false;
  return ts.isPropertyAccessExpression(node) && node.name.text === "href" && implementationPath(node.expression);
}

function violations(file: string, text: string): string[] {
  const source = parse(file, text);
  const group = groupOf(file);
  const unit = group === "unit";
  const lint = file.startsWith("src/lint/");
  const problems: string[] = [];
  const registrations = new Set(["test", "describe", "it"]);
  const setup = new Set(["beforeEach", "beforeAll"]);
  const readers = new Set(["readFile", "readFileSync", "file", "mmap", "fetch"]);
  let fakeClock = false;
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      if (clause?.isTypeOnly || (!clause?.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length && bindings.elements.every(item => item.isTypeOnly))) return;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const item of bindings.elements) {
          if (item.propertyName && readers.has(item.propertyName.text)) readers.add(item.name.text);
        }
      }
      if (bindings && ts.isNamespaceImport(bindings) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "bun:test") {
        const prefix = bindings.name.text;
        for (const name of ["test", "describe", "it"]) registrations.add(`${prefix}.${name}`);
        for (const name of ["beforeEach", "beforeAll"]) setup.add(`${prefix}.${name}`);
      }
    }
    const previousClock = fakeClock;
    function fail(message: string) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      problems.push(`${file}:${line + 1} ${message}`);
    }
    if (ts.isImportSpecifier(node) && registrations.has((node.propertyName ?? node.name).text)) registrations.add(node.name.text);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && registrations.has(node.initializer.getText(source))) registrations.add(node.name.text);
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && /^(only|skip|todo|skipIf|todoIf|if|failing)$/.test(memberName(node) ?? "")) {
      let base = node.expression;
      while ((ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base)) && !registrations.has(base.getText(source))) base = base.expression;
      if (registrations.has(base.getText(source))) fail("Register a runnable test. Focus it locally with bun test -t.");
    }
    if (!lint && ts.isImportAttribute(node) && node.name.text === "type" && ts.isStringLiteral(node.value) && node.value.text === "text") {
      fail("Import the implementation as code. Source checks belong in src/lint/catalog.");
    }
    if (!lint && !unit && ts.isCallExpression(node) && node.arguments[0] &&
      readers.has(memberName(node.expression) ?? node.expression.getText(source)) && implementationPath(node.arguments[0])) {
      fail("Keep implementation text checks in src/lint/.");
    }
    if (unit && ts.isCallExpression(node)) {
      const callee = node.expression.getText(source);
      if (/\.use(Fake|Real)Timers$/.test(callee)) fakeClock = callee.endsWith(".useFakeTimers");
      const arg = node.arguments[0];
      const url = arg && ts.isPropertyAccessExpression(arg) && arg.name.text === "href" ? arg.expression : arg;
      if (callee === "fetch" && url && ts.isNewExpression(url) && url.expression.getText(source) === "URL" && url.arguments?.[1]?.getText(source) === "import.meta.url") {
        fail("Import the implementation as code. Source checks belong in src/lint/catalog.");
      }
      const delay = callee === "setTimeout" && !fakeClock ? node.arguments[1] : /^Bun\.sleep(Sync)?$/.test(callee) ? node.arguments[0] : undefined;
      if (delay && delay.getText(source) !== "0") fail("Drive a fake clock or await the event instead of sleeping.");
    }
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier :
      ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || /^(require|process\.getBuiltinModule)$/.test(node.expression.getText(source))) ? node.arguments[0] : undefined;
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const name = specifier.text;
      if (/^(?:@playwright\/test|playwright(?:-core)?|puppeteer)(?:\/|$)/.test(name)) fail("Register browser behavior in the built browser checks under scripts/.");
      if (group === "contract" && name === "bun") {
        const imports = ts.isImportDeclaration(node) && node.importClause?.namedBindings;
        if (!imports || !ts.isNamedImports(imports) || imports.elements.some(item => /^(spawn|spawnSync|\$)$/.test((item.propertyName ?? item.name).text))) {
          fail("Use an integration test for Bun process APIs.");
        }
      }
      if (group !== "integration" && /^(?:(?:node:)?(?:child_process|worker_threads)|happy-dom|jsdom|@testing-library\/react|react-dom\/client)(?:\/|$)/.test(name)) {
        fail("Move runtime tests to an integration test.");
      }
      if ((!lint && /[?&]raw\b/.test(name)) || (unit && (/^(?:node:)?(?:fs|bun)(?:\/|$)/.test(name) || /(?:^|\/)lint\//.test(name)))) {
        fail("Import and exercise the implementation. Put source and style contracts in src/lint/catalog and disk or process checks in scripts/.");
      }
      if (/[._](?:test|spec)(?:\.[cm]?[jt]sx?)?$/.test(name)) fail("Import a shared helper instead of registering another test file twice.");
    }
    const bun = ts.isIdentifier(node) && node.text === "Bun" && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node);
    const globalBun = memberName(node) === "Bun" && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && node.expression.getText(source) === "globalThis";
    if (group !== "integration" && (bun || globalBun) && !ts.isTypeOfExpression(node.parent)) {
      const property = memberName(node.parent);
      if (!property || /^(spawn|spawnSync|\$)$/.test(property) || (unit && /^(file|mmap|write)$/.test(property))) {
        fail("Exercise the imported component. Use src/lint/catalog for source contracts or scripts/ for integration tests.");
      }
    }
    ts.forEachChild(node, visit);
    if (ts.isFunctionLike(node)) {
      // A setup hook sets the clock for subsequent tests in this suite. Other callbacks keep their own clock.
      const parent = node.parent;
      if (!ts.isCallExpression(parent) || !setup.has(parent.expression.getText(source))) fakeClock = previousClock;
    }
  }
  visit(source);
  return problems;
}

test("web tests respect their execution group", async () => {
  const problems: string[] = [];
  for (const file of testFiles()) problems.push(...violations(file, await readSource(`../${file}`)));
  report(problems);
});

test("CI runs each web group once", async () => {
  const workflow = Bun.YAML.parse(await readSource("../../../.github/workflows/ci.yml")) as {
    jobs: { test: { steps: { run?: string; env?: { SUITES?: string } }[]; strategy: { matrix: { include: { groups?: string }[] } } } };
  };
  const step = workflow.jobs.test.steps.find(step => step.env?.SUITES === "${{ matrix.groups }}");
  expect(step?.run).toMatch(/^\s*bun\s+[^#\n]*\btest:group\s+["']?\$\{suites\[@\]\}/m);
  const selected = workflow.jobs.test.strategy.matrix.include.flatMap(job => job.groups?.split(" ") ?? []);
  expect(selected.sort()).toEqual([...groups].sort());
});

test("component tests can execute TSX but cannot inspect its text or launch another runner", () => {
  const check = (text: string) => violations("src/live/buttons/Button/Button.test.tsx", text);
  expect(check('import { Button } from "./Button"; render(<Button />); // Bun.file("Button.tsx")')).toEqual([]);
  expect(check('expect(label()).toBe("test.only");')).toEqual([]);
  expect(check('import type { Stats } from "node:fs";')).toEqual([]);
  expect(check("jest.useFakeTimers(); setTimeout(cb, 1000); jest.advanceTimersByTime(1000)")).toEqual([]);
  const suite = "describe('clock', () => { beforeEach(() => jest.useFakeTimers()); afterEach(() => jest.useRealTimers()); test('tick', () => setTimeout(cb, 100)); });";
  expect(check(suite)).toEqual([]);
  expect(check(suite + "test('real', () => setTimeout(cb, 100));")).toHaveLength(1);
  expect(check('if (typeof Bun !== "undefined") run();')).toEqual([]);
  expect(check('new Bun.Glob("carvings/*.ts")')).toEqual([]);
  for (const code of [
    'test["skip"]("case", fn)',
    'const run = test; run.only("case", fn)',
    'process.getBuiltinModule("node:fs").readFileSync(path)',
    'globalThis["Bun"].file(path)',

    'import * as b from "bun:test"; b.test.skip("case", fn)',
    'fetch(new URL("./Button.tsx", import.meta.url).href)',
    "test.concurrent.skip('case', fn)",
    "describe.skipIf(true)('case', fn)",
    "test.if(false)('case', fn)",
    "globalThis.Bun.file(path)",
    "Bun.mmap(path)",
    'fetch(new URL("./Button.tsx", import.meta.url))',
    "jest.useFakeTimers(); jest.useRealTimers(); setTimeout(cb, 1000)",
    'import { readFile as read } from "node:fs/promises";',
    'require("fs").readFileSync(path)',
    'import("./Button.tsx?raw")',
    'import source from "./Button.tsx" with { type: "text" }',
    'import "./Button.test"',
    "const { file } = Bun",
    'Bun.file("Button.tsx").text()',
    'import { test as run } from "bun:test"; run.only("one", fn)',
    'import("playwright")',
    "await Bun.sleep(250)",
    'test.skip("missing", fn)',
    'import { readSource } from "@/lint/source"',
  ]) expect(check(code), code).not.toEqual([]);
});

test("web tests have one supported location and runtime", () => {
  expect(groupOf("src/app/example.test.ts")).toBe("unit");
  expect(groupOf("src/lint/catalog/example.test.ts")).toBe("contract");
  expect(groupOf("scripts/example.test.ts")).toBe("integration");
  for (const file of ["other/example.test.ts", "src/live/A.integration.test.ts", "src/app/A.contract.test.ts"]) {
    expect(() => groupOf(file)).toThrow();
  }
  expect(violations("src/app/A.integration.test.ts", 'import css from "./A.css?raw"')).toHaveLength(1);
  const code = 'import { createRoot } from "react-dom/client"';
  expect(violations("src/app/A.test.ts", code)).toHaveLength(1);
  expect(violations("src/app/A.integration.test.ts", code)).toEqual([]);
});

test("contracts read source and integrations launch processes", () => {
  const contract = "src/lint/app/A.test.ts";
  const integration = "scripts/A.test.ts";
  for (const code of ['Bun.spawn(["bun"])', "Bun.$`pwd`", 'import { spawnSync as run } from "bun"', "const { spawn } = Bun"]) {
    expect(violations(contract, code)).not.toEqual([]);
    expect(violations(integration, code)).toEqual([]);
  }
  for (const code of ['const path = "./Button.tsx"; await Bun.file(path).text()', 'Bun.file("./Button.tsx")', 'import { readFile as read } from "node:fs"; read(path.join(root, "Button.css"))', 'fs.readFileSync("./Button.ts")']) {
    expect(violations(contract, code)).toEqual([]);
    expect(violations(integration, code)).not.toEqual([]);
  }
  expect(violations(integration, 'const path = "Button.tsx"; function fixture(path: string) { return Bun.file(path); }')).toEqual([]);
  expect(violations(integration, 'Bun.file("./fixtures/sample.ts"); fs.readFileSync("dist/app.js")')).toEqual([]);
});
