import { expect, test } from "bun:test";
import path from "node:path";
import fc from "fast-check";
import { unexport } from "./fix.ts";
import { scan } from "./scan.ts";
import { CODE } from "./workspace.ts";

const fix = (text: string, ...names: string[]) => unexport("a.ts", text, new Set(names));

test("drops the export keyword from a declaration, keeping its comment and body", () => {
  expect(fix("/** Doc. */\nexport function a() {}\nexport const b = 1;\nexport type C = 1;\n", "a", "C")).toBe("/** Doc. */\nfunction a() {}\nexport const b = 1;\ntype C = 1;\n");
});

test("drops a name from an export list, wherever it stands, and the list once it is empty", () => {
  expect(fix('export { a, b, c } from "./x";\n', "a")).toBe('export { b, c } from "./x";\n');
  expect(fix('export { a, b, c } from "./x";\n', "b")).toBe('export { a, c } from "./x";\n');
  expect(fix('export { a, b, c } from "./x";\n', "b", "c")).toBe('export { a } from "./x";\n');
  expect(fix('export {\n  a,\n  b,\n  type C,\n} from "./x";\n', "b", "C")).toBe('export {\n  a,\n} from "./x";\n');
  expect(fix('const a = 1;\nexport { a };\nexport { b } from "./x";\n', "a", "b")).toBe("const a = 1;\n");
});

test("leaves what it cannot remove alone: a default export, and a declaration that binds a name still used", () => {
  const text = "export default function a() {}\nexport const b = 1, c = 2;\nexport const { d, e } = f;\n";
  expect(fix(text, "default", "b", "d")).toBe(text);
  expect(fix(text, "b", "c", "d", "e")).toBe("export default function a() {}\nconst b = 1, c = 2;\nconst { d, e } = f;\n");
});

test("leaves every overload of a function unexported together", () => {
  expect(fix("export function a(x: string): void;\nexport function a(x: number): void;\nexport function a(x: unknown) {}\n", "a")).toBe("function a(x: string): void;\nfunction a(x: number): void;\nfunction a(x: unknown) {}\n");
});

const ROOT = path.join(import.meta.dir, "../../..");
const modules = await Promise.all(
  (await Bun.$`git ls-files -z`.cwd(ROOT).quiet().text())
    .split("\0")
    .filter(file => CODE.test(file) && !file.endsWith(".d.ts"))
    .map(async file => ({ file, text: await Bun.file(path.join(ROOT, file)).text() })),
);
const exportedNames = (file: string, text: string) => new Set(scan(file, text).exports.map(({ name }) => name));

test(
  "on every module in the repo, for any names, it stops exporting only those, keeps what each module imports, and a second pass changes nothing",
  () => {
    const withExports = modules.filter(({ file, text }) => exportedNames(file, text).size);
    fc.assert(
      fc.property(
        fc.constantFrom(...withExports).chain(module => fc.record({ module: fc.constant(module), names: fc.subarray([...exportedNames(module.file, module.text)]) })),
        ({ module: { file, text }, names }) => {
          const chosen = new Set(names);
          const fixed = unexport(file, text, chosen);
          const before = exportedNames(file, text);
          const after = exportedNames(file, fixed);
          expect([...after].filter(name => !before.has(name))).toEqual([]);
          expect([...before].filter(name => !after.has(name) && !chosen.has(name))).toEqual([]);
          const imports = (source: string) => scan(file, source).uses.filter(use => !/^export\b/.test(source.split("\n")[use.line - 1] ?? ""));
          expect(imports(fixed).map(({ specifier, names }) => ({ specifier, names }))).toEqual(imports(text).map(({ specifier, names }) => ({ specifier, names })));
          expect(unexport(file, fixed, chosen)).toBe(fixed);
        },
      ),
      { numRuns: 500 },
    );
  },
  60_000,
);
