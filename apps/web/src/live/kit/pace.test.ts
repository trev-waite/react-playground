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

  test("draws in full where the screen itself is slower, and still drops when frames come later than that", () => {
    for (const screen of [20, 33.3]) {
      const pace = createPace();
      run(pace, 15, () => screen);
      expect(pace.detail).toBe(1);
      run(pace, 120, () => screen);
      expect(pace.detail).toBe(1);
      run(pace, 3, () => screen * 1.5);
      expect(pace.detail).toBeLessThan(0.7);
    }
  });

  test("hardly ever tries full detail on a machine that is late at any detail, but later at full", () => {
    const pace = createPace();
    const slow = (detail: number) => 15 + 40 * detail * detail;
    run(pace, 20, slow);
    let full = 0;
    let frames = 0;
    run(pace, 120, detail => {
      frames++;
      if (detail === 1) full++;
      return slow(detail);
    });
    expect(full / frames).toBeLessThan(0.01);
    expect(pace.detail).toBeLessThan(0.7);
  });

  test("follows a move from one slow screen to a slower one", () => {
    const pace = createPace();
    run(pace, 15, () => 20);
    run(pace, 15, () => 33.3);
    expect(pace.detail).toBe(1);
  });

  test("draws every frame again, in full, once a crawl ends on a screen slower than sixty", () => {
    for (const screen of [33.3, 37, 39]) {
      const pace = createPace();
      run(pace, 15, () => 50);
      expect(Array.from({ length: 12 }, () => pace.due())).toContain(false);
      run(pace, 40, () => screen);
      expect(pace.detail).toBe(1);
      expect(Array.from({ length: 12 }, () => pace.due())).not.toContain(false);
    }
  });

  test("stays at the least detail on a machine that crawls even there", () => {
    const pace = createPace();
    let slow = 0;
    for (let i = 0; i < 4000; i++) {
      const drawn = pace.due();
      pace.frame(drawn ? 55 : 16.7);
      if (i > 1000 && pace.detail > 0.45) slow++;
    }
    expect(slow).toBe(0);
  });

  test("gets its detail back on a screen that misses a frame now and then", () => {
    for (const [usual, every] of [[16.7, 20], [17, 12], [18, 30]] as const) {
      const pace = createPace();
      run(pace, 5, () => 30);
      let frame = 0;
      run(pace, 60, () => (frame++ % every ? usual : usual * 2));
      expect(pace.detail).toBe(1);
    }
  });

  test("does not take full detail for free where it costs frames", () => {
    const pace = createPace();
    const late = (detail: number) => 39 + (detail - 0.45) * 9.75;
    run(pace, 30, late);
    expect(pace.detail).toBeGreaterThan(0.45);
    expect(pace.detail).toBeLessThan(1);
  });

  test("finds the most detail that keeps up with a slower screen", () => {
    const pace = createPace();
    run(pace, 60, detail => (detail > 0.9 ? 40 : 20));
    expect(pace.detail).toBe(0.85);
  });

  test("goes back to sixty frames a second once a phone stops saving its battery", () => {
    const pace = createPace();
    const late = (detail: number) => (detail > 0.8 ? 33.3 : 16.7);
    run(pace, 1800, () => 33.3);
    expect(pace.detail).toBe(1);
    run(pace, 260, late);
    expect(late(pace.detail)).toBe(16.7);
  });

  test("lets one long pause pass, but drops for a machine whose every frame is that late", () => {
    const pace = createPace();
    run(pace, 1, () => 16.7);
    pace.frame(900);
    run(pace, 1, () => 16.7);
    expect(pace.detail).toBe(1);
    run(pace, 3, () => 300);
    expect(pace.detail).toBeLessThan(0.5);
  });

  test("sits frames out only once the least detail still crawls, and draws every one again when it can", () => {
    const drawnOf = (pace: ReturnType<typeof createPace>, frames: number) => Array.from({ length: frames }, () => pace.due()).filter(Boolean).length;
    const late = createPace();
    run(late, 5, () => 30);
    expect(late.detail).toBeLessThan(0.5);
    expect(drawnOf(late, 12)).toBe(12);
    const crawling = createPace();
    run(crawling, 5, () => 120);
    expect(drawnOf(crawling, 12)).toBe(3);
    run(crawling, 60, () => 16.7);
    expect(crawling.detail).toBe(1);
    expect(drawnOf(crawling, 12)).toBe(12);
  });
});
