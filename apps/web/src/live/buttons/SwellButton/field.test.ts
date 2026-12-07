import { describe, expect, test } from "bun:test";
import { advance, blur, drainNow, FULL_MS, poseOf, restingMorph, SETTLE_MS, SWELL_MS, swellNow } from "./field";

describe("blur", () => {
  test("spreads ink outward, keeps its total, and stays symmetric", () => {
    const width = 41;
    const coverage = new Float32Array(width * width);
    coverage[20 * width + 20] = 1;
    const soft = blur(coverage, width, width, 4);
    const total = soft.reduce((sum, value) => sum + value, 0);
    expect(total).toBeCloseTo(1, 4);
    expect(soft[20 * width + 20]!).toBeLessThan(0.05);
    expect(soft[20 * width + 26]!).toBeGreaterThan(0);
    expect(soft[20 * width + 26]!).toBeCloseTo(soft[26 * width + 20]!, 6);
    expect(soft[20 * width + 26]!).toBeCloseTo(soft[20 * width + 14]!, 6);
  });
});

describe("morph", () => {
  test("holds the word until pressed, swells it to fill the button, then settles on the next word", () => {
    let morph = restingMorph(0, 0);
    expect(advance(morph, 60_000, 2)).toEqual({ morph, waitMs: Infinity });
    morph = swellNow(morph, 1000);
    expect(poseOf(morph, 1000 + SWELL_MS / 2).fill).toBeCloseTo(0.75, 5);
    morph = advance(morph, 1000 + SWELL_MS + FULL_MS / 2, 2).morph;
    expect(poseOf(morph, 1000 + SWELL_MS + FULL_MS / 2)).toEqual({ word: 0, fill: 1 });
    const settledAt = 1000 + SWELL_MS + FULL_MS + SETTLE_MS;
    morph = advance(morph, settledAt + 1, 2).morph;
    expect(morph).toMatchObject({ word: 1, phase: "hold" });
    expect(poseOf(morph, settledAt + 1).fill).toBe(0);
  });

  test("a press mid-settle swells again from the fill it had reached, with no jump", () => {
    const settling = advance(swellNow(restingMorph(0, 0), 0), SWELL_MS + FULL_MS + 1, 2).morph;
    const now = settling.at + SETTLE_MS * 0.3;
    const before = poseOf(settling, now);
    const after = swellNow(settling, now);
    expect(poseOf(after, now).fill).toBeCloseTo(before.fill, 6);
    expect(poseOf(after, now).word).toBe(before.word);
    expect(poseOf(after, now + 10).fill).toBeGreaterThan(before.fill);
  });

  test("a press as the drain begins holds the button full", () => {
    const settling = advance(swellNow(restingMorph(0, 0), 0), SWELL_MS + FULL_MS, 2).morph;
    const swelling = swellNow(settling, settling.at);
    expect(poseOf(swelling, settling.at).fill).toBe(1);
    expect(poseOf(swelling, settling.at - 5).fill).toBe(1);
  });

  test("a press while already swelling changes nothing", () => {
    const swelling = swellNow(restingMorph(0, 0), 0);
    expect(swellNow(swelling, SWELL_MS / 3)).toBe(swelling);
  });

  test("a swell cut short drains from where it stands into the next word, and a press then takes hold", () => {
    const swelling = swellNow(restingMorph(0, 0), 0);
    const now = SWELL_MS / 3;
    const before = poseOf(swelling, now).fill;
    const draining = drainNow(swelling, now, 2);
    expect(draining).toMatchObject({ word: 1, phase: "settle" });
    expect(poseOf(draining, now).fill).toBeCloseTo(before, 6);
    expect(swellNow(draining, now + 100).phase).toBe("swell");
    const resting = restingMorph(1, 0);
    expect(drainNow(resting, 50, 2)).toBe(resting);
  });
});
