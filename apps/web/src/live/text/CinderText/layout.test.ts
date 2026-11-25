import { expect, test } from "bun:test";
import { hitGlyph, layoutQuote, QUOTE } from "./layout";

function measure(text: string) {
  const advance = [...text].reduce((width, letter) => width + (letter === "M" ? 0.74 : letter === " " ? 0.23 : 0.39), 0);
  return { advance, left: 0, right: advance, ascent: 0.72, descent: 0.11 };
}

test("the same glyphs fit centered in one or two left-aligned lines across card widths", () => {
  for (const direction of [1, -1]) {
    for (let i = 0; i <= 920; i += 4) {
      const width = direction === 1 ? 280 + i : 1200 - i;
      const { glyphs, left, inkBottom } = layoutQuote(width, 412, measure);
      expect(glyphs.map(glyph => glyph.letter).join("")).toBe(QUOTE.replaceAll(" ", ""));
      const rows = new Set(glyphs.map(glyph => glyph.baseline));
      expect(rows.size).toBe(width < 400 ? 2 : 1);
      for (const row of rows) expect(glyphs.find(glyph => glyph.baseline === row)?.x).toBe(left);
      for (const [index, glyph] of glyphs.entries()) {
        expect(glyph.left).toBeGreaterThan(0);
        expect(glyph.right).toBeLessThan(width);
        expect(glyph.top).toBeGreaterThan(0);
        expect(glyph.bottom).toBeLessThanOrEqual(inkBottom);
        expect(hitGlyph(glyphs, (glyph.left + glyph.right) / 2, (glyph.top + glyph.bottom) / 2)).toBe(index);
      }
      expect(hitGlyph(glyphs, 0, 0)).toBe(-1);
    }
  }
});

test("enlarged credit stays below the quote in a short stage", () => {
  for (const width of [280, 322, 410, 520]) {
    for (let creditHeight = 20; creditHeight <= 220; creditHeight += 5) {
      const area = layoutQuote(width, 320, measure, creditHeight, 16);
      expect(area.inkBottom + 16 + creditHeight + 8).toBeLessThanOrEqual(320.001);
      expect(Math.min(...area.glyphs.map(glyph => glyph.top))).toBeGreaterThanOrEqual(7.999);
    }
  }
});
