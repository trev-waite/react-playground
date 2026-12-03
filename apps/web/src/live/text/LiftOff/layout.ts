export type Measure = (text: string, fontSize: number) => number;

export type PlacedWord = {
  text: string;
  x: number;
  y: number;
  width: number;
  line: number;
};

export type Layout = {
  fontSize: number;
  lineHeight: number;
  words: PlacedWord[];
};

const LINE_HEIGHT = 1.18;

export function fontSizeFor(width: number, height: number): number {
  const upright = height >= width ? Math.min(28, width * 0.087) : 0;
  return Math.round(Math.max(22, Math.min(64, Math.max(upright, width * 0.062), height * 0.15)));
}

export function layoutWords(text: string, width: number, height: number, measure: Measure): Layout {
  const words = text.split(/\s+/).filter(Boolean);
  let fontSize = fontSizeFor(width, height);
  for (;;) {
    const maxWidth = width * 0.84;
    const space = measure(" ", fontSize);
    const lines: { text: string; width: number }[][] = [[]];
    let lineWidth = 0;
    for (const word of words) {
      const wordWidth = measure(word, fontSize);
      const line = lines.at(-1)!;
      const next = line.length ? lineWidth + space + wordWidth : wordWidth;
      if (line.length && next > maxWidth) {
        lines.push([{ text: word, width: wordWidth }]);
        lineWidth = wordWidth;
      } else {
        line.push({ text: word, width: wordWidth });
        lineWidth = next;
      }
    }
    const lineHeight = fontSize * LINE_HEIGHT;
    if (lines.length * lineHeight > height * 0.8 && fontSize > 14) {
      fontSize -= 2;
      continue;
    }
    const top = (height - lines.length * lineHeight) / 2;
    const placed: PlacedWord[] = [];
    lines.forEach((line, lineIndex) => {
      const total = line.reduce((sum, word) => sum + word.width, 0) + space * (line.length - 1);
      let x = (width - total) / 2;
      const baseline = top + lineIndex * lineHeight + fontSize * 0.92;
      for (const word of line) {
        placed.push({ text: word.text, x, y: baseline, width: word.width, line: lineIndex });
        x += word.width + space;
      }
    });
    return { fontSize, lineHeight, words: placed };
  }
}

export type Box = { left: number; top: number; right: number; bottom: number };

export type MeasureInk = (char: string, fontSize: number) => Box;

export type Glyph = {
  char: string;
  word: number;
  line: number;
  x: number;
  y: number;
  ink: Box;
};

export function glyphsOf(layout: Layout, measure: Measure, inkOf: MeasureInk): Glyph[] {
  const glyphs: Glyph[] = [];
  layout.words.forEach((word, index) => {
    let prefix = "";
    for (const char of word.text) {
      const x = word.x + measure(prefix, layout.fontSize);
      prefix += char;
      const ink = inkOf(char, layout.fontSize);
      glyphs.push({ char, word: index, line: word.line, x, y: word.y, ink: { left: x + ink.left, top: word.y + ink.top, right: x + ink.right, bottom: word.y + ink.bottom } });
    }
  });
  return glyphs;
}

export type AtlasCell = { x: number; y: number };

/** Packs boxes of the given sizes in rows, `gap` apart, so a blurred read of one never reaches another. */
export function packAtlas(sizes: readonly { width: number; height: number }[], gap: number, maxWidth: number): { cells: AtlasCell[]; width: number; height: number } {
  const width = Math.max(maxWidth, ...sizes.map(size => size.width + gap * 2));
  const cells: AtlasCell[] = [];
  let x = gap;
  let y = gap;
  let rowHeight = 0;
  for (const size of sizes) {
    if (x + size.width + gap > width) {
      x = gap;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    cells.push({ x, y });
    x += size.width + gap;
    rowHeight = Math.max(rowHeight, size.height);
  }
  return { cells, width, height: y + rowHeight + gap };
}
