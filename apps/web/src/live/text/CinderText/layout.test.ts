import { expect, test } from "bun:test";
import { hitGlyph, hitPunctuation, layoutQuote, QUOTE, wrapInkOpacity } from "./layout";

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

test("both quote layouts keep glyph order during a wrap", () => {
  const single = layoutQuote(322, 560, measure, 20, 16, false);
  const double = layoutQuote(322, 560, measure, 20, 16, true);
  expect(single.glyphs.map(glyph => glyph.letter)).toEqual(double.glyphs.map(glyph => glyph.letter));
  expect(new Set(single.glyphs.map(glyph => glyph.baseline)).size).toBe(1);
  expect(new Set(double.glyphs.map(glyph => glyph.baseline)).size).toBe(2);
});

test("punctuation gets a nearby touch target while paper near letters stays free", () => {
  const { glyphs } = layoutQuote(322, 560, measure);
  for (const letter of [".", "'"]) {
    const index = glyphs.findIndex(glyph => glyph.letter === letter);
    const mark = glyphs[index]!;
    const x = (mark.left + mark.right) / 2;
    expect(hitPunctuation(glyphs, x, mark.top - 4, 9)).toBe(index);
    expect(hitPunctuation(glyphs, x, mark.top - 10, 9)).toBe(-1);
  }
  const first = glyphs[0]!;
  expect(hitPunctuation(glyphs, first.left - 6, (first.top + first.bottom) / 2, 9)).toBe(-1);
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
