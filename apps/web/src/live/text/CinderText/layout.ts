import { QUOTE } from "./quote";

export type GlyphMetrics = {
  advance: number;
  left: number;
  right: number;
  ascent: number;
  descent: number;
};

export type GlyphPlace = {
  letter: string;
  x: number;
  baseline: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  advance: number;
};

export function glyphCount(text: string): number {
  return Array.from(text).filter(letter => letter !== " ").length;
}

export function balancedLines(text: string, lineWidth: (line: string) => number): string[] {
  const words = text.split(" ");
  let lines = [text];
  let widest = Infinity;
  for (let split = 1; split < words.length; split++) {
    const pair = [words.slice(0, split).join(" "), words.slice(split).join(" ")];
    const width = Math.max(...pair.map(lineWidth));
    if (width < widest) {
      lines = pair;
      widest = width;
    }
  }
  return lines;
}

export function layoutQuote(
  width: number,
  height: number,
  measure: (text: string) => GlyphMetrics,
  creditHeight = 0,
  creditGap = 16,
  wrap = width < 400,
  text = QUOTE,
) {
  const lineWidth = (line: string) => measure(line).advance;
  const lines = wrap ? balancedLines(text, lineWidth) : [text];
  const gutter = Math.min(32, width * 0.06);
  const longest = Math.max(...lines.map(lineWidth));
  const size = Math.min(120, (width - 2 * gutter) / longest, (height - 48) / (1.18 * lines.length));
  const ascent = Math.max(...lines.map(line => measure(line).ascent));
  const descent = Math.max(...lines.map(line => measure(line).descent));
  const inkHeight = (lines.length - 1) * 1.1 + ascent + descent;
  const creditLimit = height - creditHeight - creditGap - 8;
  const fontSize = Math.max(1, Math.min(size, (creditLimit - 8) / inkHeight));
  const lineHeight = fontSize * 1.1;
  const opticalOffset = lines.length === 1 ? Math.min(20, height * 0.038) - 6 : -16;
  const baseline = (height - (lines.length - 1) * lineHeight) / 2 + fontSize * 0.2 + opticalOffset;
  const firstBaseline = Math.max(8 + ascent * fontSize, Math.min(baseline, creditLimit - (lines.length - 1) * lineHeight - descent * fontSize));
  const left = (width - longest * fontSize) / 2;
  const glyphs = lines.flatMap((line, row) => {
    const baseline = firstBaseline + row * lineHeight;
    let x = left;
    const letters = Array.from(line);
    return letters.map((letter, i) => {
      const metrics = measure(letter);
      const next = letters[i + 1];
      const advance = (next ? measure(letter + next).advance - measure(next).advance : metrics.advance) * fontSize;
      const place: GlyphPlace = {
        letter, x, baseline, advance,
        left: x - metrics.left * fontSize,
        right: x + metrics.right * fontSize,
        top: baseline - metrics.ascent * fontSize,
        bottom: baseline + metrics.descent * fontSize,
      };
      x += advance;
      return place;
    }).filter(glyph => glyph.letter !== " ");
  });
  const inkBottom = Math.max(...glyphs.map(glyph => glyph.bottom));
  return { fontSize, glyphs, left, inkBottom, wrap };
}

export function hitGlyph(glyphs: readonly GlyphPlace[], x: number, y: number): number {
  let closest = -1;
  let distance = Infinity;
  for (const [index, glyph] of glyphs.entries()) {
    const middle = (glyph.top + glyph.bottom) / 2;
    const horizontal = Math.max(glyph.x - x, 0, x - glyph.x - glyph.advance);
    const vertical = Math.max(glyph.top - y, 0, y - glyph.bottom);
    if (horizontal > 3 || Math.abs(y - middle) > Math.max(22, (glyph.bottom - glyph.top) / 2)) continue;
    const score = horizontal * 2 + vertical + Math.abs(x - glyph.x - glyph.advance / 2) * 0.05;
    if (score >= distance) continue;
    closest = index;
    distance = score;
  }
  return closest;
}

export function wrapInkOpacity(mix: number, wrapped: boolean): number {
  const progress = wrapped ? mix : 1 - mix;
  return Math.max(0, Math.min(1, (progress - 0.46) / 0.54)) ** 0.74;
}
