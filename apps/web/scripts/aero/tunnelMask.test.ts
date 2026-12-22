import { expect, test } from "bun:test";
import { tunnelMask } from "./tunnelMask";

test("the offline tunnel includes rolling wheels, with a clear inlet and sampling region", () => {
  const mask = tunnelMask(45, 0, 0);
  expect(mask.length).toBe(160 * 32 * 32);
  expect(mask.filter(value => value === 2).length).toBeGreaterThan(1000);
  expect(mask.some((value, i) => value !== 0 && (i % 160 === 0 || i % 160 >= 99))).toBe(false);
});
