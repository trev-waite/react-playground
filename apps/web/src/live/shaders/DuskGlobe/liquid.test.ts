import { expect, test } from "bun:test";
import { leaps } from "./liquid";

/** What is left of one broad push after some rounds, each of which alone would keep `kept` of it. */
function left(kept: number, each: readonly number[]): number {
  let [before, now] = [1, 1];
  for (const leap of each) [before, now] = [now, before + leap * (kept * now - before)];
  return Math.abs(now);
}

test("leaping rounds settle broad pushes that plain rounds hardly touch, and never stir fine ones up", () => {
  const plain = Array(18).fill(1);
  expect(left(0.985, plain)).toBeGreaterThan(0.7);
  expect(left(0.985, leaps(18))).toBeLessThan(0.15);
  for (let kept = -0.985; kept < 0.985; kept += 0.05) expect(left(kept, leaps(18))).toBeLessThan(0.15);
});
