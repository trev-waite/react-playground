import { describe, expect, test } from "bun:test";
import { BOX, DIGITS, doorAt, FALL_MS, floors, lineStart, shakeAt, tick } from "./strokes";

const numbers = (path: string) => path.match(/-?[\d.]+/g)!.map(Number);

test("the lines sit in the middle of their box", () => {
  expect(lineStart(0)).toBeCloseTo(BOX.width - (lineStart(DIGITS - 1) + 40), 6);
});

describe("a wrong code", () => {
  test("opens every floor and leaves each one shut", () => {
    for (let index = 0; index < DIGITS; index++) {
      const opened = Math.max(...Array.from({ length: 100 }, (_, step) => doorAt(index, (step / 100) * FALL_MS)));
      expect(opened).toBeGreaterThan(0.95);
      expect(doorAt(index, FALL_MS)).toBe(0);
    }
    expect(floors(FALL_MS)).toBe(floors(0));
  });
});

test("a wrong code shakes the row both ways, and is still again before a floor opens", () => {
  const swings = Array.from({ length: FALL_MS }, (_, ms) => shakeAt(ms));
  expect(Math.min(...swings)).toBeLessThan(-3);
  expect(Math.max(...swings)).toBeGreaterThan(3);
  const opens = swings.findIndex((_, ms) => doorAt(0, ms) > 0);
  expect(swings.slice(opens).every(swing => swing === 0)).toBe(true);
});

describe("a right code", () => {
  test("starts from the lines themselves", () => {
    const line = numbers(tick(0).path);
    expect(line[0]).toBeCloseTo(lineStart(0), 1);
    expect(line.at(-2)).toBeCloseTo(lineStart(DIGITS - 1) + 40, 1);
  });

  test("ends as one unbroken stroke", () => {
    const pieces = tick(1).path.split("M").slice(1).map(numbers);
    pieces.slice(1).forEach((piece, index) => {
      expect(Math.hypot(piece[0]! - pieces[index]!.at(-2)!, piece[1]! - pieces[index]!.at(-1)!)).toBeLessThan(0.05);
    });
  });

  test("moves without a jump", () => {
    let last = numbers(tick(0).path);
    for (let t = 0; t <= 1; t += 0.01) {
      const next = numbers(tick(t).path);
      next.forEach((value, index) => expect(Math.abs(value - last[index]!)).toBeLessThan(6));
      last = next;
    }
  });
});
