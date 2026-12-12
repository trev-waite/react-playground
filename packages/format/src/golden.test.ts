import { expect, test } from "bun:test";
import { sameMeaning } from "./format.ts";
import { format } from "./index.ts";
import { meaning } from "./meaning.ts";
import { parse } from "./pieces.ts";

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
  ["commas: enum members and import lists take them too", "a.ts", `enum E {\nA,\nB\n}\nimport {\na,\nb\n} from "x";\n`],
  ["commas: never after a rest element, in a parameter, a binding or an assignment pattern", "a.js", `[\n  a,\n  ...rest\n] = values;\n({ ...others\n} = value);\nfor ([\n  ...all\n] of lists);\nconst kept = [\n  ...spread\n];\n`],
  ["commas: holes in an array keep their place", "a.ts", `const [, , third] = list;\nconst [a,,b] = list;\n`],
  ["arrows: a lone, plain parameter goes bare", "a.ts", `const a = (x) => x;\nconst b = (x: number) => x;\nconst c = (x): number => x;\nconst d = async (x) => x;\nconst e = (x = 1) => x;\n`],
  ["arrows: parentheses that hold a line break or a comment stay", "a.ts", `const a = (\n  x) => x;\nconst b = async (\n  x) => x;\nconst c = ( /* why */ x) => x;\nconst d = ( x ) => x;\n`],
  ["spacing: tokens that would read as one keep a space", "a.ts", `const a = + +b;\nconst c = - -d;\nconst e = 1 .toString();\nconst f = a+ +b;\n`],
  ["spacing: operators and keywords stand apart, punctuation hugs", "a.ts", `const a=b+c*-d;\nif(a){return}\nfor(let i=0;i<n;i++){}\nfor(;;){}\nconst e=f?.g!.h?.(i)[0];\nconst { j,k } = l;\n`],
  ["spacing: types", "a.ts", `type A<T>=Array<T>|{[K in keyof T]-?:T[K]};\nfunction b<T,>(c?:T):c is T{return true}\nconst d=e as unknown satisfies F;\n`],
  ["spacing: a < that begins its own expression or type stands apart, and a cast hugs what it casts", "a.ts", `const a = {b:<R,>()=>c,d:<number> e,f:!<boolean> g};\ntype H = {i:<T>()=>T;j:new<T>()=>T;k:Array<string>};\nconst l:<T>(x:T)=>T = m;\n`],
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
  ["code: an arrow's one parameter with a trailing comma goes bare in one pass", "a.ts", "const f = (x,) => x;\nconst g = (x /* why */,) => x;\n"],
  ["code: a line or paragraph separator ends a line comment and a line, as the parser reads them", "a.ts", "// a\u2028b\nconst c = `\u2029`;\nfunction d() {\nreturn 1;\n}\n"],
  ["code: a template's } comes back to the line its ${ is on", "a.ts", "const a = `${\nb\n    }c${d(\n1,\n)}e`;\ntype T = `${\nA\n  }`;\n"],
  ["css: a hex escape keeps the space that ends it, and the line after one the line break ends stays as written", "a.css", ".\\61\n b {}\n.\\62\nc {}\n.\\63  \n  d {}\n"],
  ["code: a block comment keeps its trailing spaces, and code after it lines up with where it moved", "a.ts", "/**\n * First line  \n * Second line\n */\nconst a = {xx: () => /*a\n\t*/({a:1\n})};\n"],
  ["css: a string's escaped line break and a comment's lines stay as written", "a.css", `.a {\ncontent: "a\\\n      b";\n/* note\n   more */ color: red; }\n.b {\nx: y;\n}\n`],
  ["json: no trailing whitespace, one final newline, at most one blank line", "a.json", `{\r\n  "a": 1   \r\n\r\n\r\n}`],
  ["text: all of it is content, so it only gains a final newline: a Markdown hard break stays", "a.md", `line  \n\n\n\`\`\`\ncode   \n\n\n\`\`\`\nlast  `],
  ["yaml: block scalars keep their spaces and blank lines, a kept one's last ones too", "a.yml", `run: |\n  one  \n\n\n  two\nkeep: |+\n  three\n\n`],
  ["css: a no-break space and an escaped space end a name, and stay", "a.css", ".a\u00a0\n{}\n.b\\ \n{}\n.c\\\\ \n{}\n"],
  ["css: a comment keeps its blank lines and trailing spaces, and a block after it steps in from the code", "a.css", "/* a  \n\n\n   b  */ .x {\ncolor: red;\n}\n"],
];

test.each(cases)("%s", (_, file, input) => {
  const output = format(file, input);
  expect(`${input}\n────────\n${output}`).toMatchSnapshot();
  expect(format(file, output)).toBe(output);
});

test("refuses a file with a syntax error, naming where it is", () => {
  expect(() => format("broken.ts", "const a = ;\n")).toThrow(/^broken\.ts:1:11: Expression expected\.$/);
});

test("refuses a \\r\\n inside a JSX attribute rather than change it", () => {
  expect(() => format("a.tsx", '<div title="a\r\nb" />;\r\n')).toThrow(/\\r\\n line ending inside a value/);
  expect(format("a.tsx", "<div />;\r\nconst b = 1;\r\n")).toBe("<div />;\nconst b = 1;\n");
});

test("throws rather than return a layout that means something else", () => {
  const was = meaning(parse("a.ts", "a + +b;\n"));
  expect(sameMeaning("a.ts", was, "a + +b;\n")).toBe("a + +b;\n");
  expect(() => sameMeaning("a.ts", was, "a + ++b;\n")).toThrow(/would change its meaning/);
  expect(() => sameMeaning("a.ts", was, "a + +b;\nc;\n")).toThrow(/at endOfFileToken:EndOfFileToken \(became statements:ExpressionStatement\)/);

  // Operators and keywords a node holds as a field, not a child, are part of what it means.
  for (const [one, other] of [
    ["x++;\n", "x--;\n"],
    ["-x;\n", "!x;\n"],
    ['import a from "./a.json" with { type: "json" };\n', 'import a from "./a.json" assert { type: "json" };\n'],
    ["let a = 1;\n", "const a = 1;\n"],
    ["class A extends B {}\n", "class A implements B {}\n"],
    // Slots, and fields only a flag or the raw text tells apart.
    ["for (; f(); ) {}\n", "for (;; f()) {}\n"],
    ["tag`a`;\n", "tag`\\x61`;\n"],
    ['"use strict";\n', '"use\\x20strict";\n'],
    ['import type { T } from "x";\n', 'import { T } from "x";\n'],
    ["export = x;\n", "export default x;\n"],
    ['type T = import("x").T;\n', 'type T = typeof import("x").T;\n'],
  ]) {
    expect(() => sameMeaning("a.ts", meaning(parse("a.ts", one!)), other!)).toThrow(/would change its meaning/);
  }
});

test("refuses a file it does not lay out", () => {
  expect(() => format("image.png", "")).toThrow(/nothing lays out image\.png/);
});
