import { describe, expect, test } from "bun:test";
import { BLOCK_LINES, codeBlocks, codeColumns } from "./codeBlocks";

const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index}`);

describe("codeBlocks", () => {
  test("keeps every line, in order, however the file ends", () => {
    for (const count of [1, BLOCK_LINES, BLOCK_LINES + 1, BLOCK_LINES * 3]) {
      const code = lines(count).join("\n");
      expect(codeBlocks(code).join("\n")).toBe(code);
      expect(codeBlocks(`${code}\n`)).toEqual(codeBlocks(code));
      expect(codeBlocks(code)).toHaveLength(Math.ceil(count / BLOCK_LINES));
    }
  });

  test("keeps blank lines at a block's end", () => {
    const code = [...lines(BLOCK_LINES - 1), "", "", "end"].join("\n");
    expect(codeBlocks(code).map(block => block.split("\n").length)).toEqual([BLOCK_LINES, 2]);
  });
});

describe("codeColumns", () => {
  test("is the longest line, with room for characters that may be two wide", () => {
    expect(codeColumns("a\nabcd\nab")).toBe(4);
    expect(codeColumns("abc\n日本")).toBe(4);
    expect(codeColumns("")).toBe(0);
  });
});
