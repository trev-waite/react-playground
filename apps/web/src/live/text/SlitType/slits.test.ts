import { describe, expect, test } from "bun:test";
import { cutOffsets, freezeClock, thawClock, easeInOutExpo, fitFontSize, linesFor, pullAt, settleShear, shearAtRest, stripProgress, STAGGER, TITLES } from "./slits";

describe("slit type", () => {
  test("the easing runs from rest to rest and never leaves its range", () => {
    expect(easeInOutExpo(0)).toBe(0);
    expect(easeInOutExpo(1)).toBe(1);
    expect(easeInOutExpo(0.5)).toBeCloseTo(0.5, 9);
    let previous = 0;
    for (let progress = 0; progress <= 1; progress += 0.01) {
      const value = easeInOutExpo(progress);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-12);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
  });

  test("a change sweeps down the words: the top strip sets off first and every strip has landed by the end", () => {
    const strips = 40;
    expect(stripProgress(0, 0, strips)).toBe(0);
    expect(stripProgress(STAGGER / 2, 0, strips)).toBeGreaterThan(stripProgress(STAGGER / 2, strips - 1, strips));
    for (let strip = 0; strip < strips; strip++) expect(stripProgress(1, strip, strips)).toBe(1);
    expect(stripProgress(STAGGER, strips - 1, strips)).toBe(0);
  });

  test("during a change the old words leave to the right as the new ones arrive from the left, meeting in line", () => {
    const start = cutOffsets(0, 5, 20);
    expect(start).toEqual({ leaving: 0, arriving: -1 });
    const end = cutOffsets(1, 5, 20);
    expect(end).toEqual({ leaving: 1, arriving: 0 });
    for (let cut = 0; cut <= 1; cut += 0.05) {
      const { leaving, arriving } = cutOffsets(cut, 5, 20);
      expect(leaving - arriving).toBeCloseTo(1, 9);
    }
  });

  test("a sheared strip springs back into line", () => {
    let shear = { offset: 40, speed: 0 };
    for (let frame = 0; frame < 90; frame++) shear = settleShear(shear, 1 / 60);
    expect(shearAtRest(shear)).toBe(true);
  });

  test("the pointer pulls strips nearest it hardest", () => {
    expect(pullAt(100, 100, 20)).toBe(1);
    expect(pullAt(120, 100, 20)).toBeLessThan(0.5);
    expect(pullAt(200, 100, 20)).toBeLessThan(1e-6);
  });

  test("words fit the box's width and height, and stack a word to a line in portrait", () => {
    expect(fitFontSize(400, 100, 500, 400)).toBeCloseTo(100, 9);
    expect(fitFontSize(400, 100, 2000, 300)).toBeCloseTo(102, 9);
    for (const title of TITLES) {
      expect(linesFor(title, false)).toEqual([title]);
      expect(linesFor(title, true).join(" ")).toBe(title);
    }
  });

  test("a pause and leaving the screen that overlap stop the clock once, not twice", () => {
    const clock = { frozenSince: undefined as number | undefined };
    freezeClock(clock, 100);
    freezeClock(clock, 200);
    expect(thawClock(clock, 300, true)).toBe(0);
    expect(thawClock(clock, 1000, false)).toBe(900);
    expect(thawClock(clock, 1200, false)).toBe(0);
  });
});
