import { expect, test } from "bun:test";
import { CAUSTIC_CELLS, SEEN_CELLS } from "./light";
import { SHADED, SUN } from "./view";

test("all of the ball's shadow is among the cells whose light is worked out", () => {
  const [left, top, width, height] = SEEN_CELLS;
  expect(left + width).toBeLessThanOrEqual(CAUSTIC_CELLS);
  expect(top + height).toBeLessThanOrEqual(CAUSTIC_CELLS);
  for (let x = 0; x < CAUSTIC_CELLS; x += 4) {
    for (let z = 0; z < CAUSTIC_CELLS; z += 4) {
      const at = [((x + 0.5) / CAUSTIC_CELLS - 0.5) * 2 * SHADED, -1, ((z + 0.5) / CAUSTIC_CELLS - 0.5) * 2 * SHADED] as const;
      const along = at[0] * SUN[0] + at[1] * SUN[1] + at[2] * SUN[2];
      const shaded = Math.hypot(at[0] - SUN[0] * along, at[1] - SUN[1] * along, at[2] - SUN[2] * along) < 1.04;
      if (shaded) expect(x > left && x < left + width - 1 && z > top && z < top + height - 1).toBe(true);
    }
  }
});
