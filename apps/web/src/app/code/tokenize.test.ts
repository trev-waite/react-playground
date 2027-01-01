import { describe, expect, test } from "bun:test";
import { BLOCK_LINES } from "./codeBlocks";
import { tokenizeBlocks, type CodeLanguage, type Run } from "./tokenize";

async function tokenize(code: string, language: CodeLanguage) {
  const lines: Run[][] = [];
  for await (const block of tokenizeBlocks(code, language)) lines.push(...block);
  return lines;
}

const join = (lines: { content: string }[][]) => lines.map(line => line.map(run => run.content).join("")).join("\n");

describe("tokenize", () => {
  test("keeps every line of a component exactly as written", async () => {
    const code = 'import { useState } from "react";\n\nexport function A() {\n  return <b className="c">d</b>;\n}';
    expect(join(await tokenize(code, "tsx"))).toBe(code);
  });

  test("colors through the sheet's CSS variables, so one pass serves both site themes", async () => {
    const colors = (await tokenize('const a = "b";', "tsx")).flat().map(run => run.color);
    expect(colors.some(color => color === "var(--code-token-string-expression)" || color === "var(--code-token-string)")).toBe(true);
    expect(colors.every(color => color === undefined || color.startsWith("var(--code-"))).toBe(true);
  });

  test("reads stylesheets too", async () => {
    const lines = await tokenize(".a {\n  color: red;\n}", "css");
    expect(lines).toHaveLength(3);
    expect(lines.flat().some(run => run.color?.startsWith("var(--code-token-"))).toBe(true);
  });

  test("carries on from one block to the next, as inside a comment or a template", async () => {
    const inside = Array.from({ length: BLOCK_LINES + 5 }, (_, index) => `const a${index} = 1;`);
    const colorsOf = (lines: Run[][]) => new Set(lines.flat().map(run => run.color));
    for (const [open, close] of [["/*", "*/"], ["const s = `", "`;"]]) {
      const lines = await tokenize([open, ...inside, close, "const b = 1;"].join("\n"), "tsx");
      expect(colorsOf(lines.slice(1, 1 + inside.length)).size).toBe(1);
      expect(colorsOf(lines.slice(-1)).size).toBeGreaterThan(1);
    }
  });
});
