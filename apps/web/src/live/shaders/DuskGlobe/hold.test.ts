import { describe, expect, test } from "bun:test";
import { GLASS, LEVEL, viewFrom } from "./view";
import { dragged, holdAt } from "./hold";

const view = viewFrom(0.3, 0.785);

describe("a hand in the liquid", () => {
  test("holds on inside the glass and over the water, wherever it points", () => {
    for (const x of [-1.4, -0.9, -0.3, 0, 0.5, 1]) {
      for (const y of [-1.2, -0.6, 0, 0.4, 0.95]) {
        const { at } = holdAt(view, [x, y]);
        expect(Math.hypot(...at)).toBeLessThan(GLASS.inner);
        expect(at.every(Number.isFinite)).toBe(true);
        if (Math.hypot(x, y) < 0.9) expect(at[1]).toBeGreaterThan(LEVEL - 0.1);
      }
    }
  });

  test("drags it the way it goes, and no faster than the liquid can follow", () => {
    const still = holdAt(view, [0, 0.3]);
    expect(dragged(still, still, 1 / 60)).toBeNull();
    const slow = dragged(still, holdAt(view, [0.005, 0.3]), 1 / 60)!;
    const along = view.right.reduce((sum, part, axis) => sum + part * slow.speed[axis]!, 0);
    expect(along).toBeGreaterThan(0.2);
    const quick = dragged(still, holdAt(view, [0.8, 0.3]), 1 / 60)!;
    expect(Math.hypot(...quick.speed)).toBeCloseTo(2.6);
  });
});
