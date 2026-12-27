import { expect, test } from "bun:test";
import { stepIndex } from "./Pager";

test("the arrows cycle through the versions and wrap at either end", () => {
  expect([0, 1, 2].map(index => stepIndex(index, 1, 3))).toEqual([1, 2, 0]);
  expect([0, 1, 2].map(index => stepIndex(index, -1, 3))).toEqual([2, 0, 1]);
});
