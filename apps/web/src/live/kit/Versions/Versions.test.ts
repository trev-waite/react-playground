import { expect, test } from "bun:test";
import { stepVersion } from "./Versions";

test("the arrows cycle through the versions and wrap at either end", () => {
  expect([0, 1, 2].map(index => stepVersion(index, 1, 3))).toEqual([1, 2, 0]);
  expect([0, 1, 2].map(index => stepVersion(index, -1, 3))).toEqual([2, 0, 1]);
});
