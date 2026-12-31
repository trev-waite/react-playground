import { expect, test } from "bun:test";
import ts from "typescript";
import { groupOf, groups, testFiles } from "../../scripts/testGroups";
import { readSource, report } from "./source";
import { parse } from "./syntax";

function violations(file: string, text: string): string[] {
  const source = parse(file, text);
  const unit = groupOf(file) === "unit";
  const problems: string[] = [];
  const registrations = new Set(["test", "describe", "it"]);
  function visit(node: ts.Node) {
    function fail(message: string) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      problems.push(`${file}:${line + 1} ${message}`);
    }
    if (ts.isImportSpecifier(node) && registrations.has((node.propertyName ?? node.name).text)) registrations.add(node.name.text);
    if (ts.isPropertyAccessExpression(node) && registrations.has(node.expression.getText(source)) && /^(only|skip|todo)$/.test(node.name.text)) {
      fail("Register a runnable test. Focus it locally with bun test -t.");
    }
    if (unit && ts.isImportAttribute(node) && node.name.text === "type" && ts.isStringLiteral(node.value) && node.value.text === "text") {
      fail("Import the implementation as code. Source checks belong in src/lint/catalog.");
    }
    if (unit && ts.isCallExpression(node)) {
      const callee = node.expression.getText(source);
      const delay = callee === "setTimeout" ? node.arguments[1] : /^Bun\.sleep(Sync)?$/.test(callee) ? node.arguments[0] : undefined;
      if (delay && delay.getText(source) !== "0") fail("Drive a fake clock or await the event instead of sleeping.");
    }
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier :
      ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === "require") ? node.arguments[0] : undefined;
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const name = specifier.text;
      if (/^(?:@playwright\/test|playwright(?:-core)?|puppeteer)(?:\/|$)/.test(name)) fail("Register browser behavior in the built browser checks under scripts/.");
      if (unit && (/^(?:node:)?(?:fs|child_process|bun)(?:\/|$)/.test(name) || /(?:^|\/)lint\/|[?&]raw\b/.test(name))) {
        fail("Import and exercise the implementation. Put source and style contracts in src/lint/catalog and disk or process checks in scripts/.");
      }
      if (/[._](?:test|spec)(?:\.[cm]?[jt]sx?)?$/.test(name)) fail("Import a shared helper instead of registering another test file twice.");
    }
    if (unit && ts.isIdentifier(node) && node.text === "Bun") {
      const member = node.parent;
      const property = ts.isPropertyAccessExpression(member) ? member.name.text : "";
      if (!property || /^(file|write|spawn|spawnSync|\$)$/.test(property)) {
        fail("Exercise the imported component. Use src/lint/catalog for source contracts or scripts/ for integration tests.");
      }
    }
    ts.forEachChild(node, visit);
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
    jobs: { test: { strategy: { matrix: { include: { groups?: string }[] } } } };
  };
  const selected = workflow.jobs.test.strategy.matrix.include.flatMap(job => job.groups?.split(" ") ?? []);
  expect(selected.sort()).toEqual([...groups].sort());
});

test("component tests can execute TSX but cannot inspect its text or launch another runner", () => {
  const check = (text: string) => violations("src/live/buttons/Button/Button.test.tsx", text);
  expect(check('import { Button } from "./Button"; render(<Button />); // Bun.file("Button.tsx")')).toEqual([]);
  expect(check('expect(label()).toBe("test.only");')).toEqual([]);
  for (const code of [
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
