import { expect, test } from "bun:test";
import { balancedLines, glyphCount, hitGlyph, layoutQuote, wrapInkOpacity } from "./layout";
import { QUOTE } from "./quote";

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
      const end = Math.max(...area.glyphs.map(glyph => glyph.x + glyph.advance));
      expect(area.left).toBeCloseTo(width - end, 3);
    }
  }
});

test("both quote layouts keep glyph order during a wrap", () => {
  const single = layoutQuote(322, 560, measure, 20, 16, false);
  const double = layoutQuote(322, 560, measure, 20, 16, true);
  expect(single.glyphs.map(glyph => glyph.letter)).toEqual(double.glyphs.map(glyph => glyph.letter));
  expect(new Set(single.glyphs.map(glyph => glyph.baseline)).size).toBe(1);
  expect(new Set(double.glyphs.map(glyph => glyph.baseline)).size).toBe(2);
});

test("the two inks stagger from the same reversible wrap progress", () => {
  expect(wrapInkOpacity(0, false)).toBe(1);
  expect(wrapInkOpacity(0, true)).toBe(0);
  expect(wrapInkOpacity(1, false)).toBe(0);
  expect(wrapInkOpacity(1, true)).toBe(1);
  for (let i = 0; i <= 100; i++) {
    const progress = i / 100;
    const incoming = wrapInkOpacity(progress, true);
    const outgoing = wrapInkOpacity(progress, false);
    expect(incoming).toBeCloseTo(wrapInkOpacity(1 - progress, false), 12);
    if (incoming && outgoing) expect(Math.min(incoming, outgoing)).toBeLessThan(0.15);
    expect(incoming + outgoing).toBeGreaterThan(0.24);
  }
});

test("a wrapped quote breaks at the space that keeps its wider line narrowest", () => {
  const width = (line: string) => line.length;
  expect(balancedLines("Ashes denote that Fire was.", width)).toEqual(["Ashes denote", "that Fire was."]);
  expect(balancedLines("Manuscripts don't burn.", width)).toEqual(["Manuscripts", "don't burn."]);
  expect(balancedLines("Fire.", width)).toEqual(["Fire."]);
});

test("a quote with characters beyond one UTF-16 unit lays out one glyph per character", () => {
  const text = "A 🔥 B.";
  const pairs: string[] = [];
  const measured = (part: string) => {
    if (Array.from(part).length === 2) pairs.push(part);
    return measure(part);
  };
  for (const wrap of [false, true]) {
    const { glyphs } = layoutQuote(322, 560, measured, 20, 16, wrap, text);
    expect(glyphs.map(glyph => glyph.letter)).toEqual(["A", "🔥", "B", "."]);
    expect(glyphs.length).toBe(glyphCount(text));
  }
  expect(pairs).toContain("🔥 ");
});
