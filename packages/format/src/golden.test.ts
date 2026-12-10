import { expect, test } from "bun:test";
import { format } from "./index.ts";

/**
 * How each rule lays out a small, badly written example, pinned in
 * `__snapshots__`. A new rule gets a case here; accept a deliberate change
 * with `bun test --update-snapshots` and read the diff.
 */
const cases: [name: string, file: string, input: string][] = [
  ["quotes: double, unless that needs more escapes", "a.ts", `const a = 'plain';\nconst b = 'say "hi"';\nconst c = "it's";\nconst d = 'both \\' and "';\n`],
  ["quotes: a JSX attribute switches only when it can", "a.tsx", `const a = <p title='plain' alt='say "hi"' />;\n`],
  ["semicolons: statements, class fields and multi-line type members end in one", "a.ts", `let a = 1\nclass B {\n  c = 2\n}\ntype D = {\n  e: string,\n  f: number\n}\nexport { a }\n`],
  ["semicolons: a one-line type literal separates its members and leaves the last bare", "a.ts", `type A = { b: string, c: number; };\n`],
  ["commas: a list closed on its own line ends in one, a list closed on its last line has none", "a.ts", `call(\n  a,\n  b\n);\nconst c = [1, 2,];\nconst d = {\n  e: 1\n};\nfunction f(\n  ...rest: number[]\n) {}\n`],
  ["commas: holes in an array keep their place", "a.ts", `const [, , third] = list;\nconst [a,,b] = list;\n`],
  ["arrows: a lone, plain parameter goes bare", "a.ts", `const a = (x) => x;\nconst b = (x: number) => x;\nconst c = (x): number => x;\nconst d = async (x) => x;\nconst e = (x = 1) => x;\n`],
  ["spacing: operators and keywords stand apart, punctuation hugs", "a.ts", `const a=b+c*-d;\nif(a){return}\nfor(let i=0;i<n;i++){}\nfor(;;){}\nconst e=f?.g!.h?.(i)[0];\nconst { j,k } = l;\n`],
  ["spacing: types", "a.ts", `type A<T>=Array<T>|{[K in keyof T]-?:T[K]};\nfunction b<T,>(c?:T):c is T{return true}\nconst d=e as unknown satisfies F;\n`],
  ["spacing: JSX keeps its text and hugs its braces", "a.tsx", `const a = <div  className = { x }  {...rest}>{ y } text {z}<br/></div>;\n`],
  ["spacing: comments keep whether they were spaced", "a.ts", `call(/* a */b, c /* d */);\nconst e = 1;// f\n`],
  ["indent: brackets step in one level from their opener's line", "a.ts", `function a() {\nreturn call(\nb,\n{\nc: 1,\n},\n);\n}\n`],
  ["indent: a block steps in from where its statement began", "a.ts", `if (a &&\n    b) {\n        c();\n}\n`],
  ["indent: a continued expression steps in once; else and catch line up", "a.ts", `const a =\nb\n.c()\n.d();\nif (e) f();\nelse g();\ntry {\n} catch {\n}\n`],
  ["indent: a chain that stands alone lines up; one in an argument steps in", "a.ts", `return (\n      a &&\n      b\n);\ncall(\n  a &&\n  b,\n);\n`],
  ["indent: operators of different precedence nest", "a.ts", `const a =\n  b -\n  (c *\n  d) /\n  e;\n`],
  ["indent: ternary branches, and what opens inside them", "a.ts", `const a = b\n? c\n: d\n? e\n: call(() => {\nf();\n});\n`],
  ["indent: unions and curried arrows line up", "a.ts", `type A =\n| B\n    | C;\nconst d =\n  (e) =>\n      (f) => {\n    g();\n  };\n`],
  ["indent: JSX tags, attributes and children", "a.tsx", `const a = (\n<div\nclassName="x"\nid="y"\n>\n<span>\ntext\n</span>\n</div>\n);\n`],
  ["comments: a JSDoc moves with its stars lined up", "a.ts", `    /**\n     * Doc.\n     */\nfunction a() {\n        // inside\n}\n`],
  ["blank lines: at most one, none just inside brackets, none at the start", "a.ts", `\n\nconst a = 1;\n\n\n\nfunction b() {\n\n  c();\n\n}\n`],
  ["css: braces and parentheses step in, a value on its own lines steps in once", "a.css", `.a,\n.b {\ncolor: red;\n--size: clamp(\n1px,\n2px\n);\nbackground:\nlinear-gradient(\nred,\nblue\n),\nvar(--x);\n}\n@media (width > 1px) {\n.c {\n/* note */\nmargin: 0;\n}\n}\n`],
  ["text: no trailing whitespace, one final newline, at most one blank line", "a.json", `{\r\n  "a": 1   \r\n\r\n\r\n}`],
  ["text: Markdown keeps its trailing spaces, which break lines", "a.md", `line  \nnext\n\n\n`],
];

test.each(cases)("%s", (_, file, input) => {
  const output = format(file, input);
  expect(`${input}\n────────\n${output}`).toMatchSnapshot();
  expect(format(file, output)).toBe(output);
});

test("refuses a file with a syntax error, naming where it is", () => {
  expect(() => format("broken.ts", "const a = ;\n")).toThrow(/^broken\.ts:1:11: Expression expected\.$/);
});

test("refuses a file it does not lay out", () => {
  expect(() => format("image.png", "")).toThrow(/nothing lays out image\.png/);
});
