import { describe, expect, test } from "bun:test";
import { createPace } from "./pace";

function run(pace: ReturnType<typeof createPace>, seconds: number, frameMs: (detail: number) => number) {
  for (let passed = 0; passed < seconds; ) {
    const elapsed = frameMs(pace.detail);
    pace.frame(elapsed);
    passed += elapsed / 1000;
  }
}

describe("detail that follows the frame rate", () => {
  test("drops within a couple of seconds of slow frames, and is back within a minute of steady ones", () => {
    const pace = createPace();
    run(pace, 2, () => 33.3);
    expect(pace.detail).toBeLessThan(0.7);
    run(pace, 45, () => 16.7);
    expect(pace.detail).toBe(1);
  });

  test("on a machine that can never keep up at full detail, tries it less and less often", () => {
    const pace = createPace();
    const slow = (detail: number) => (detail > 0.8 ? 33.3 : 16.7);
    run(pace, 60, slow);
    let raises = 0;
    let before = pace.detail;
    run(pace, 120, detail => {
      if (detail > before) raises++;
      before = detail;
      return slow(detail);
    });
    expect(raises).toBeLessThanOrEqual(5);
    expect(pace.detail).toBeGreaterThan(0.6);
  });

  test("leaves faster screens at full detail", () => {
    const pace = createPace();
    run(pace, 10, () => 8.3);
    expect(pace.detail).toBe(1);
  });
});
