import { expect, test } from "bun:test";
import { CAUSTIC_CELLS, SEEN_CELLS } from "./light";
import { SHADED, SUN } from "./view";

test("the ball's whole shadow is among the cells whose light is worked out, and a cell more on each side", () => {
  const placeOf = (cell: number) => ((cell + 0.5) / CAUSTIC_CELLS - 0.5) * 2 * SHADED;
  const shaded = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let row = 0; row < CAUSTIC_CELLS; row++) {
    for (let column = 0; column < CAUSTIC_CELLS; column++) {
      const [x, z] = [placeOf(column), placeOf(row)];
      const along = x * SUN[0] - SUN[1] + z * SUN[2];
      if (Math.hypot(x - SUN[0] * along, -1 - SUN[1] * along, z - SUN[2] * along) >= 1.04) continue;
      shaded.left = Math.min(shaded.left, column);
      shaded.right = Math.max(shaded.right, column);
      shaded.top = Math.min(shaded.top, row);
      shaded.bottom = Math.max(shaded.bottom, row);
    }
  }
  const [left, top, width, height] = SEEN_CELLS;
  expect(left).toBeLessThan(shaded.left);
  expect(top).toBeLessThan(shaded.top);
  expect(left + width - 1).toBeGreaterThan(shaded.right);
  expect(top + height - 1).toBeGreaterThan(shaded.bottom);
});
