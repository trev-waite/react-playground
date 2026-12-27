import { expect, test } from "bun:test";
import { pacing } from "./pacing";

const after = (elapsed: number, spaced = false, frames = 30) => {
  const pace = pacing(false);
  for (let i = 0; i < frames; i++) pace.frame(elapsed, spaced);
  return { slow: pace.slow, lags: pace.lags };
};

test("a machine lags on a run of long frames, but not on the grid's own wait between them", () => {
  expect(after(33)).toEqual({ slow: false, lags: false });
  expect(after(50)).toEqual({ slow: false, lags: true });
  expect(after(50, true)).toEqual({ slow: false, lags: false });
  expect(after(150, true)).toEqual({ slow: true, lags: true });
  expect(after(150, false, 2)).toEqual({ slow: false, lags: false });
  const hitches = pacing(false);
  for (let i = 0; i < 40; i++) hitches.frame(i % 5 ? 16 : 300, false);
  expect(hitches.lags).toBe(false);
});
