import { describe, expect, test } from "bun:test";
import { bendAt, stillAt, CRUISE, FAR, fog, FIRST_WORD_AT, LOOP, NEAR, QUOTE, rush, startDrive, stepDrive, TOP_SPEED, WORD_GAP, WORD_LENGTH, wordsAhead } from "./road";

function driveFor(seconds: number, throttle: boolean, steer = 0, from = startDrive()) {
  let drive = from;
  for (let t = 0; t < seconds; t += 1 / 60) drive = stepDrive(drive, 1 / 60, { throttle, steer });
  return drive;
}

describe("night drive", () => {
  test("the car pulls away to a cruise, speeds up while held, and coasts back once let go", () => {
    const cruising = driveFor(8, false);
    expect(cruising.speed).toBeCloseTo(CRUISE, 0);
    const held = driveFor(6, true, 0, cruising);
    expect(held.speed).toBeGreaterThan(TOP_SPEED * 0.95);
    const coasting = driveFor(1, false, 0, held);
    expect(coasting.speed).toBeLessThan(held.speed);
    expect(coasting.speed).toBeGreaterThan(CRUISE);
    expect(driveFor(14, false, 0, held).speed).toBeCloseTo(CRUISE, 0);
  });

  test("the road bends the way you drag, never past full lock, and straightens on its own", () => {
    const steered = driveFor(2, false, 1);
    expect(steered.bend).toBeGreaterThan(0.6);
    expect(Math.abs(driveFor(2, false, 5).bend)).toBeLessThanOrEqual(1.05);
    expect(bendAt(0, 1)).toBe(0);
    expect(bendAt(100, -1)).toBeLessThan(0);
  });

  test("the words come up the road in reading order, nearest first", () => {
    const ahead = wordsAhead(0);
    const nearest = ahead.reduce((a, b) => (a.z < b.z ? a : b));
    expect(nearest.index).toBe(0);
    expect(nearest.z).toBe(FIRST_WORD_AT);
    const byDistance = [...ahead].sort((a, b) => a.z - b.z).map(word => word.index);
    expect(byDistance).toEqual([...byDistance].sort((a, b) => a - b));
    expect(ahead.every(word => word.z + WORD_LENGTH > NEAR && word.z < FAR)).toBe(true);
  });

  test("a word stays painted until it has passed under the car, then the line comes round again", () => {
    const passing = FIRST_WORD_AT;
    expect(wordsAhead(passing).some(word => word.index === 0)).toBe(true);
    expect(wordsAhead(FIRST_WORD_AT + WORD_LENGTH).some(word => word.index === 0)).toBe(false);
    expect(wordsAhead(LOOP).map(word => word.index)).toEqual(wordsAhead(0).map(word => word.index));
    expect(QUOTE.length * WORD_GAP).toBeLessThan(LOOP);
  });

  test("paint fades into the dark with distance, and the rush runs from cruise to top speed", () => {
    expect(fog(0)).toBe(1);
    expect(fog(FAR)).toBe(0);
    expect(fog(FAR / 2)).toBeLessThan(fog(FAR / 4));
    expect(rush(CRUISE)).toBe(0);
    expect(rush(TOP_SPEED)).toBe(1);
  });

  test("standing still, each word in turn sits just ahead, the nearest painted word on the road", () => {
    for (let index = 0; index < QUOTE.length; index++) {
      const words = wordsAhead(stillAt(index));
      const nearest = words[words.length - 1]!;
      expect(nearest.index).toBe(index);
      expect(nearest.z).toBeGreaterThan(NEAR);
      expect(nearest.z).toBeLessThan(WORD_GAP / 3);
    }
  });
});
