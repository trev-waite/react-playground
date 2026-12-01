import { describe, expect, test } from "bun:test";
import { cursorOnC, formatReading, indexValue, readRule, SLIDE_MAX, SLIDE_MIN, stepCursor, stepSlide, stepValue } from "./reading";

describe("slide rule readings", () => {
  test("the left index multiplies: slide to 2, cursor over 3.5 on C, read 7 on D", () => {
    expect(readRule(Math.log10(2), Math.log10(7))).toEqual({ factor: 2, multiplier: 3.5, product: 7, exact: true });
  });

  test("past the end of D the right index takes over, and the product keeps its true size", () => {
    const slide = Math.log10(7) - 1;
    expect(indexValue(slide)).toBeCloseTo(7, 9);
    expect(readRule(slide, slide + Math.log10(3))).toEqual({ factor: 7, multiplier: 3, product: 21, exact: true });
  });

  test("the slide stays within reach of both stops, so a strip of it is always there to grab", () => {
    expect(SLIDE_MAX).toBeLessThanOrEqual(0.75);
    expect(SLIDE_MIN).toBeGreaterThanOrEqual(-0.75);
    expect(10 ** SLIDE_MAX).toBeGreaterThan(10 ** (1 + SLIDE_MIN));
  });

  test("equals means equals: three-figure operands that do not multiply out exactly read as approximate", () => {
    const reading = readRule(Math.log10(2.03), Math.log10(7));
    expect([reading.factor, reading.multiplier, reading.product]).toEqual([2.03, 3.45, 7]);
    expect(reading.exact).toBe(false);
  });

  test("the product is read off D under the hairline, and called approximate when the rounded figures disagree", () => {
    const slide = Math.log10(2);
    const reading = readRule(slide, Math.log10(5.012));
    expect(reading.product).toBe(5.01);
    expect(reading.multiplier).toBe(2.51);
    expect(reading.exact).toBe(false);
  });

  test("a hairline off the slide reads nothing on C", () => {
    expect(cursorOnC(0.5, 0.2)).toBeUndefined();
    expect(readRule(0.5, 0.2).product).toBeUndefined();
  });

  test("readings show three figures, as a reader would take them off the scale", () => {
    expect(formatReading(2)).toBe("2.00");
    expect(formatReading(21.04)).toBe("21.0");
    expect(formatReading(9.996)).toBe("10.0");
  });

  test("a step counts to the next three-figure reading, crossing a power of ten cleanly", () => {
    expect(stepValue(2, 1)).toBe(2.01);
    expect(stepValue(2.004, 1)).toBe(2.01);
    expect(stepValue(2, -1)).toBe(1.99);
    expect(stepValue(10, -1)).toBe(9.99);
    expect(stepValue(9.99, 1)).toBe(10);
    expect(stepValue(2, 1, true)).toBe(2.1);
  });

  test("the slide steps through its index readings and hands over between indexes without a jump", () => {
    expect(indexValue(stepSlide(Math.log10(2), 1))).toBeCloseTo(2.01, 9);
    expect(stepSlide(0, -1)).toBeCloseTo(Math.log10(9.99) - 1, 9);
    expect(stepSlide(Math.log10(9.99) - 1, 1)).toBe(0);
    expect(stepSlide(SLIDE_MAX, 1)).toBe(SLIDE_MAX);
    expect(stepSlide(SLIDE_MIN, -1)).toBe(SLIDE_MIN);
  });

  test("the cursor steps along D and stops at its ends", () => {
    expect(10 ** stepCursor(Math.log10(7), 1)).toBeCloseTo(7.01, 9);
    expect(stepCursor(0, -1)).toBe(0);
    expect(stepCursor(1, 1)).toBe(1);
  });
});
