import { expect, test } from "bun:test";
import { makeBurnField } from "./burn";
import { scorchMarks, scorchOpacity, SCORCH_MS } from "./scorch";

test("paper warms and cools continuously on its own clock through glyph completion", () => {
  expect(scorchOpacity(-0.01)).toBe(0);
  expect(scorchOpacity(0)).toBe(0);
  expect(scorchOpacity(SCORCH_MS)).toBe(0);
  for (const direction of [-1, 1]) {
    for (let i = 0; i < SCORCH_MS; i += 0.5) {
      const age = direction === 1 ? i : SCORCH_MS - i;
      const a = scorchOpacity(age);
      const b = scorchOpacity(age + direction * 0.5);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
      expect(Math.abs(a - b)).toBeLessThan(0.007);
    }
  }
  expect(scorchOpacity(85)).toBeGreaterThan(scorchOpacity(25));
  expect(scorchOpacity(220)).toBeGreaterThan(scorchOpacity(690));
});

test("the marks deposit in small clumps using the char's local arrival times", () => {
  const width = 48;
  const height = 64;
  const pixels = Uint32Array.from({ length: 640 }, (_, i) => i * 4);
  const field = makeBurnField(width, height, pixels, { x: 0, y: 1 }, 510, 625);
  const marks = scorchMarks(pixels, width, height, field);
  expect(marks).toEqual(scorchMarks(pixels, width, height, field));
  expect(marks.length).toBeLessThanOrEqual(6);
  expect(new Set(marks.map(mark => mark.at)).size).toBe(marks.length);
  expect(marks.every(mark => field.goneAt.includes(mark.at) && mark.at <= 510)).toBe(true);
  expect(Math.max(...marks.map(mark => mark.at)) - Math.min(...marks.map(mark => mark.at))).toBeGreaterThan(160);
});
