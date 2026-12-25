import { describe, expect, test } from "bun:test";
import path from "node:path";
import fc from "fast-check";
import ts from "typescript";
import { repoFiles } from "./cli.ts";
import { format, languageOf } from "./format.ts";
import { jsxChildBoundaries } from "./layout.ts";
import { parse, piecesOf, type Piece } from "./pieces.ts";

// One seed, so every run tries the same cases and a case that fails fails every run; change it to try others.
fc.configureGlobal({ seed: 1 });

/** Laws checked on every file in this repo, the realest corpus there is. */
const root = path.resolve(import.meta.dir, "../../..");
const files = await Promise.all(
  (await repoFiles(root)).map(async file => {
    const text = await Bun.file(path.join(root, file)).text();
    return { file, text, formatted: format(file, text) };
  }),
);
const code = files.filter(({ file }) => languageOf(file) === "code");
const css = files.filter(({ file }) => languageOf(file) === "css");
const nonBlank = (text: string) => text.split("\n").filter(line => line.trim()).length;
/** Each law reads the whole repo, which takes seconds rather than milliseconds. */
const WHOLE_REPO = 60_000;

describe("on every file in the repo", () => {
  test("formatting twice changes nothing more than formatting once", () => {
    // A file formatting leaves as it is has already shown it: the second pass would be the first again.
    for (const { file, text, formatted } of files) {
      if (formatted !== text) expect({ file, text: format(file, formatted) }).toEqual({ file, text: formatted });
    }
  }, WHOLE_REPO);

  test("keeps every line the author wrote: only blank lines come and go", () => {
    for (const { file, text, formatted } of code) expect({ file, lines: nonBlank(formatted) }).toEqual({ file, lines: nonBlank(text) });
  });
});

describe("on every code file, however its whitespace was mangled", () => {
  /**
   * The same file with every gap rewritten from `choices`: other indents,
   * blank lines and trailing spaces; more spaces where there were some; a space
   * where there was none, between tokens a space can never join. JSX text,
   * spacing beside comments, and the lines inside block comments are kept, since
   * those are the author's to choose.
   */
  function mangle(file: string, text: string, choices: number[]): string {
    const source = parse(file, text);
    const boundaries = jsxChildBoundaries(source);
    let [out, at, pick] = ["", 0, 0];
    const choose = (options: number) => choices[pick++ % choices.length]! % options;
    let before: Piece | undefined;
    for (const piece of piecesOf(source)) {
      const gap = text.slice(at, piece.start);
      if (gap.includes("\n")) {
        const breaks = gap.split("\n").length - 1;
        const blockComment = piece.kind === "comment" && piece.text.includes("\n");
        const indent = blockComment ? gap.slice(gap.lastIndexOf("\n") + 1) : " ".repeat(choose(7));
        out += " ".repeat(choose(3)) + "\n".repeat(breaks > 1 ? 2 + choose(2) : 1) + indent;
      } else if (!before || piece.kind === "jsx" || before.kind === "jsx" || boundaries.has(before.end) || !gap && (before.kind === "comment" || piece.kind === "comment" || unsplittable(before) || unsplittable(piece))) {
        out += gap;
      } else out += " ".repeat(gap ? 1 + choose(3) : choose(2));
      out += text.slice(piece.start, piece.end);
      [at, before] = [piece.end, piece];
    }
    return out + text.slice(at);
  }

  /** JSX tag punctuation and decorators, which take no space inside. */
  const TAGS = new Set([ts.SyntaxKind.LessThanToken, ts.SyntaxKind.SlashToken, ts.SyntaxKind.GreaterThanToken]);
  const unsplittable = ({ node }: Piece) => node.kind === ts.SyntaxKind.AtToken || (TAGS.has(node.kind) && ts.SyntaxKind[node.parent.kind].startsWith("Jsx"));

  test("lays it out exactly as it lays out the original", () => {
    fc.assert(
      fc.property(fc.constantFrom(...code), fc.array(fc.nat(99), { minLength: 1, maxLength: 64 }), ({ file, text, formatted }, choices) => {
        expect({ file, text: format(file, mangle(file, text, choices)) }).toEqual({ file, text: formatted });
      }),
      { numRuns: 200 },
    );
  }, WHOLE_REPO);
});

describe("on every CSS file, however it was indented", () => {
  test("lays it out exactly as it lays out the original", () => {
    fc.assert(
      fc.property(fc.constantFrom(...css), fc.array(fc.nat(9), { minLength: 1, maxLength: 64 }), ({ file, text, formatted }, indents) => {
        let comment = false;
        const mangled = text
          .split("\n")
          .map((line, n) => {
            const keep = comment;
            comment = line.includes("/*") ? !line.includes("*/", line.lastIndexOf("/*")) : comment && !line.includes("*/");
            return keep ? line : " ".repeat(indents[n % indents.length]!) + line.trimStart();
          })
          .join("\n");
        expect({ file, text: format(file, mangled) }).toEqual({ file, text: formatted });
      }),
      { numRuns: 100 },
    );
  }, WHOLE_REPO);
});
