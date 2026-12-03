import { describe, expect, test } from "bun:test";
import { glyphsOf, layoutWords, packAtlas } from "./layout";
import { advanceLetter, GONE_MS, LIFT_MS, liftLetter, PRESS_MS, pressLetter, restingLetter, RETURN_MS, waveDelays } from "./lift";

const QUOTE = "Nature does not hurry, yet everything is accomplished.";
const measure = (text: string, fontSize: number) => text.length * fontSize * 0.5;
const inkOf = (_char: string, fontSize: number) => ({ left: fontSize * 0.05, top: -fontSize * 0.7, right: fontSize * 0.45, bottom: fontSize * 0.1 });
const RIGHT: [number, number] = [1, 0];

describe("Lift Off letters", () => {
  test("a letter peels away, waits, returns, and rests", () => {
    const letter = restingLetter();
    liftLetter(letter, 0, 0, RIGHT);
    advanceLetter(letter, LIFT_MS / 2);
    expect(letter.phase).toBe("lifting");
    expect(letter.away).toBeCloseTo(0.5, 5);
    advanceLetter(letter, LIFT_MS);
    expect(letter.phase).toBe("gone");
    advanceLetter(letter, LIFT_MS + GONE_MS);
    expect(letter.phase).toBe("returning");
    advanceLetter(letter, LIFT_MS + GONE_MS + RETURN_MS / 2);
    expect(letter.back).toBeCloseTo(0.5, 5);
    expect(advanceLetter(letter, LIFT_MS + GONE_MS + RETURN_MS)).toBe(false);
    expect(letter.phase).toBe("rest");
  });

  test("peeling a returning letter starts from where it lies while its blur keeps clearing", () => {
    const letter = restingLetter();
    liftLetter(letter, 0, 0, RIGHT);
    advanceLetter(letter, LIFT_MS);
    advanceLetter(letter, LIFT_MS + GONE_MS);
    const now = LIFT_MS + GONE_MS + RETURN_MS * 0.25;
    advanceLetter(letter, now);
    liftLetter(letter, now, 500, [0, -1]);
    advanceLetter(letter, now);
    expect(letter.phase).toBe("lifting");
    expect(letter.away).toBe(0);
    expect(letter.direction).toEqual([0, -1]);
    expect(letter.back).toBeCloseTo(0.25, 5);
    advanceLetter(letter, now + RETURN_MS * 0.5);
    expect(letter.away).toBeCloseTo((RETURN_MS * 0.5) / LIFT_MS, 5);
    expect(letter.back).toBeCloseTo(0.75, 5);
  });

  test("a letter already peeling ignores another lift", () => {
    const letter = restingLetter();
    liftLetter(letter, 0, 0, RIGHT);
    liftLetter(letter, 1000, 0, [0, 1]);
    advanceLetter(letter, 1000);
    expect(letter.away).toBeCloseTo(1000 / LIFT_MS, 5);
    expect(letter.direction).toEqual(RIGHT);
  });

  test("pressed mid-peel, a clinging letter lies back down from where it was, a queued one never starts, a free one flies on", () => {
    const clinging = restingLetter();
    liftLetter(clinging, 0, 0, RIGHT);
    advanceLetter(clinging, LIFT_MS * 0.3);
    expect(pressLetter(clinging, LIFT_MS * 0.3)).toBe(true);
    advanceLetter(clinging, LIFT_MS * 0.3 + 1);
    expect(clinging.away).toBeCloseTo(0.3, 2);
    advanceLetter(clinging, LIFT_MS * 0.3 + PRESS_MS);
    expect(clinging.phase).toBe("rest");
    expect(clinging.away).toBe(0);

    const queued = restingLetter();
    liftLetter(queued, 0, 800, RIGHT);
    expect(pressLetter(queued, 100)).toBe(true);
    expect(advanceLetter(queued, 1000)).toBe(false);
    expect(queued.away).toBe(0);

    const free = restingLetter();
    liftLetter(free, 0, 0, RIGHT);
    advanceLetter(free, LIFT_MS * 0.7);
    expect(pressLetter(free, LIFT_MS * 0.7)).toBe(false);
    expect(free.phase).toBe("lifting");
  });

  test("swept again while being pressed down, a letter peels on from where it lies", () => {
    const letter = restingLetter();
    liftLetter(letter, 0, 0, RIGHT);
    advanceLetter(letter, LIFT_MS * 0.4);
    pressLetter(letter, LIFT_MS * 0.4);
    advanceLetter(letter, LIFT_MS * 0.4 + PRESS_MS / 2);
    const lying = letter.away;
    liftLetter(letter, LIFT_MS * 0.4 + PRESS_MS / 2, 300, [0, -1]);
    advanceLetter(letter, LIFT_MS * 0.4 + PRESS_MS / 2);
    expect(letter.away).toBeCloseTo(lying, 5);
    expect(letter.direction).toEqual(RIGHT);
  });

  test("a wave runs through its keys in order", () => {
    expect(waveDelays([300, 10, 50], 100)).toEqual([200, 0, 100]);
  });
});

describe("Lift Off layout", () => {
  test("lines stay inside the card and are centred", () => {
    const layout = layoutWords(QUOTE, 600, 300, measure);
    const lines = new Map<number, { left: number; right: number }>();
    for (const word of layout.words) {
      const line = lines.get(word.line) ?? { left: Infinity, right: -Infinity };
      line.left = Math.min(line.left, word.x);
      line.right = Math.max(line.right, word.x + word.width);
      lines.set(word.line, line);
    }
    for (const { left, right } of lines.values()) {
      expect(right - left).toBeLessThanOrEqual(600 * 0.84 + 1e-6);
      expect(left + right).toBeCloseTo(600, 3);
    }
  });

  test("type shrinks until the lines fit a short card", () => {
    const tall = layoutWords(QUOTE, 320, 400, measure);
    const short = layoutWords(QUOTE, 320, 80, measure);
    expect(short.fontSize).toBeLessThan(tall.fontSize);
    const lineCount = new Set(short.words.map(word => word.line)).size;
    expect(lineCount * short.lineHeight).toBeLessThanOrEqual(80 * 0.8 + 1e-6);
  });

  test("type is larger on an upright phone page than in a tile as wide", () => {
    expect(layoutWords(QUOTE, 322, 600, measure).fontSize).toBe(28);
    expect(layoutWords(QUOTE, 322, 160, measure).fontSize).toBe(22);
  });

  test("each letter sits at its pen position in its word, with its ink around it", () => {
    const layout = layoutWords(QUOTE, 600, 300, measure);
    const glyphs = glyphsOf(layout, measure, inkOf);
    expect(glyphs.map(glyph => glyph.char).join("")).toBe(QUOTE.replaceAll(" ", ""));
    const first = layout.words[0]!;
    const letters = glyphs.filter(glyph => glyph.word === 0);
    letters.forEach((glyph, index) => {
      expect(glyph.x).toBeCloseTo(first.x + index * layout.fontSize * 0.5, 6);
      expect(glyph.ink.left).toBeCloseTo(glyph.x + layout.fontSize * 0.05, 6);
      expect(glyph.ink.top).toBeCloseTo(first.y - layout.fontSize * 0.7, 6);
    });
  });

  test("atlas cells never come within a gap of each other", () => {
    const sizes = [30, 50, 20, 70, 40, 60].map((width, index) => ({ width, height: 40 + index * 3 }));
    const gap = 25;
    const { cells, width, height } = packAtlas(sizes, gap, 200);
    cells.forEach((cell, index) => {
      const size = sizes[index]!;
      expect(cell.x + size.width + gap).toBeLessThanOrEqual(width + 1e-6);
      expect(cell.y + size.height + gap).toBeLessThanOrEqual(height + 1e-6);
      cells.forEach((other, otherIndex) => {
        if (otherIndex === index) return;
        const apart = other.x >= cell.x + size.width + gap || cell.x >= other.x + sizes[otherIndex]!.width + gap || other.y >= cell.y + size.height + gap || cell.y >= other.y + sizes[otherIndex]!.height + gap;
        expect(apart).toBe(true);
      });
    });
  });
});
