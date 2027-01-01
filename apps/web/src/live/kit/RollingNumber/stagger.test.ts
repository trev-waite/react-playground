import { expect, test } from "bun:test";
import { staggerFrom } from "./stagger";

test("only the digits that change wait, in turn from the left", () => {
  expect(staggerFrom("151.33", "151.27").toReversed()).toEqual([0, 0, 0, 0, 0, 25]);
  expect(staggerFrom("199", "200").toReversed()).toEqual([0, 25, 50]);
});

test("a number that grows or shrinks starts with the place it gains or loses", () => {
  expect(staggerFrom("9", "10")).toEqual([25, 0]);
  expect(staggerFrom("10", "9")).toEqual([25, 0]);
});
