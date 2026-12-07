import { describe, expect, test } from "bun:test";
import { AT_REST, glideAt, LEAN, layerOffset, pageIndex, poseAt, scrubOffset, settleTarget, STAGGER, startGlide, stepSpring, wheelLetGo, wrapOffset } from "./depth";

describe("depth scroll", () => {
  test("pages loop: the nearest copy of each page is the one drawn", () => {
    expect(wrapOffset(0, 5)).toBe(0);
    expect(wrapOffset(4, 5)).toBe(-1);
    expect(wrapOffset(-4, 5)).toBe(1);
    expect(wrapOffset(-0.4, 5)).toBeCloseTo(-0.4, 9);
    expect(pageIndex(7, 5)).toBe(2);
    expect(pageIndex(-1, 5)).toBe(4);
  });

  test("every layer rests at offset 0, and a turn passes through it without a seam", () => {
    for (const stagger of [0, STAGGER]) {
      for (let layer = 0; layer < 4; layer++) {
        expect(layerOffset(0, layer, 4, stagger)).toBe(0);
        expect(Math.abs(layerOffset(-1e-6, layer, 4, stagger))).toBeLessThan(1e-4);
        expect(Math.abs(layerOffset(1e-6, layer, 4, stagger))).toBeLessThan(1e-4);
        expect(layerOffset(-1, layer, 4, stagger)).toBe(-1);
        expect(layerOffset(1, layer, 4, stagger)).toBe(1);
      }
    }
  });

  test("in a staggered change the top layer leaves first and lands first; otherwise the page moves as one", () => {
    expect(layerOffset(-0.3, 0, 4, STAGGER)).toBeLessThan(layerOffset(-0.3, 3, 4, STAGGER));
    expect(layerOffset(0.3, 0, 4, STAGGER)).toBeLessThan(layerOffset(0.3, 3, 4, STAGGER));
    expect(layerOffset(-STAGGER * 3, 3, 4, STAGGER)).toBeCloseTo(0, 9);
    for (let layer = 0; layer < 4; layer++) {
      expect(layerOffset(-0.3, layer, 4, 0)).toBeCloseTo(-0.3, 9);
      expect(layerOffset(0.3, layer, 4, 0)).toBeCloseTo(0.3, 9);
    }
  });

  test("a passed page rises toward the reader into blur; a coming page waits small and soft", () => {
    expect(poseAt(0, false)).toEqual(AT_REST);
    const passed = poseAt(-1, false);
    expect(passed.scale).toBeGreaterThan(1.5);
    expect(passed.y).toBeLessThan(0);
    expect(passed.opacity).toBe(0);
    expect(passed.blur).toBeGreaterThan(10);
    const coming = poseAt(1, false);
    expect(coming.scale).toBeLessThan(0.6);
    expect(coming.y).toBeGreaterThan(0);
    expect(coming.opacity).toBe(0);
    expect(coming.blur).toBeGreaterThan(5);
  });

  test("under reduced motion a turn only crossfades, and the frame never dips to blank", () => {
    for (const offset of [-1, -0.4, 0.4, 1]) {
      const pose = poseAt(offset, true);
      expect(pose.scale).toBe(1);
      expect(pose.y).toBe(0);
      expect(pose.blur).toBe(0);
    }
    for (let progress = 0; progress <= 1; progress += 0.05) {
      expect(poseAt(-progress, true).opacity + poseAt(1 - progress, true).opacity).toBeCloseTo(1, 9);
    }
  });

  test("the spring lands on its target from rest without overshooting, at any frame rate", () => {
    for (const step of [1 / 30, 1 / 60, 1 / 120]) {
      let spring = { value: 0, velocity: 0 };
      let highest = 0;
      for (let time = 0; time < 2; time += step) {
        spring = stepSpring(spring, 1, 46, step);
        highest = Math.max(highest, spring.value);
      }
      expect(highest).toBeLessThanOrEqual(1);
      expect(spring.value).toBeCloseTo(1, 3);
    }
  });

  test("a turn glides from rest to rest in its time, and a second turn carries on from the first's speed", () => {
    const glide = startGlide(0, 0, 1, 1000, 0);
    expect(glideAt(glide, 0)).toEqual({ value: 0, velocity: 0 });
    expect(glideAt(glide, 1000).value).toBeCloseTo(1, 9);
    expect(glideAt(glide, 1000).velocity).toBeCloseTo(0, 9);
    let previous = 0;
    for (let time = 0; time <= 1000; time += 10) {
      const { value } = glideAt(glide, time);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(value).toBeLessThanOrEqual(1 + 1e-9);
      previous = value;
    }
    const mid = glideAt(glide, 400);
    const next = startGlide(mid.value, mid.velocity, 2, 1000, 400);
    expect(glideAt(next, 400).value).toBeCloseTo(mid.value, 9);
    expect(glideAt(next, 400).velocity).toBeCloseTo(mid.velocity, 6);
    expect(startGlide(0.5, -3, 1, 1000, 0).velocity).toBe(0);
  });

  test("inside the dead zone a scroll only leans; past it the pages follow, back and forth, without a jump", () => {
    expect(scrubOffset(60, 120, 400)).toBeCloseTo(LEAN / 2, 9);
    expect(scrubOffset(120, 120, 400)).toBeCloseTo(LEAN, 9);
    expect(scrubOffset(120.001, 120, 400)).toBeCloseTo(LEAN, 4);
    expect(scrubOffset(520, 120, 400)).toBeCloseTo(1 + LEAN, 9);
    expect(scrubOffset(-920, 120, 400)).toBeCloseTo(-2 - LEAN, 9);
    expect(scrubOffset(0, 0, 400)).toBe(0);
    expect(scrubOffset(30, 0, 400)).toBeCloseTo(30 / 400, 9);
    let previous = -Infinity;
    for (let travel = -1000; travel <= 1000; travel += 5) {
      const offset = scrubOffset(travel, 120, 400);
      expect(offset).toBeGreaterThan(previous);
      previous = offset;
    }
  });

  test("let go, the pages carry on the way they last moved, unless still within a lean of a page", () => {
    expect(settleTarget(LEAN / 2, 1)).toBeCloseTo(0, 9);
    expect(settleTarget(-LEAN / 2, -1)).toBeCloseTo(0, 9);
    expect(settleTarget(0.15, 1)).toBe(1);
    expect(settleTarget(-0.15, -1)).toBe(-1);
    expect(settleTarget(2.3, 1)).toBe(3);
    expect(settleTarget(2.3, -1)).toBe(2);
    expect(settleTarget(2.95, -1)).toBe(3);
    expect(settleTarget(2.85, -1)).toBe(2);
    expect(settleTarget(3.05, -1)).toBe(3);
  });
});

describe("wheel let-go", () => {
  const at = (deltas: number[], gap = 16) => deltas.map((delta, index) => ({ t: index * gap, delta }));
  const last = (deltas: number[], gap = 16) => (deltas.length - 1) * gap;

  test("a steady scroll, slow or fast, is still a hand on the wheel", () => {
    for (const deltas of [[3, 3, 3, 3, 3, 3, 3, 3], [40, 42, 39, 41, 40], [2, 4, 3, 5, 2, 4], [-6, -6, -6, -6, -6, -6, -6, -6]]) {
      expect(wheelLetGo(at(deltas), last(deltas))).toBe(false);
    }
  });

  test("momentum shrinking after the hand lets go is a let-go, either way", () => {
    expect(wheelLetGo(at([30, 30, 26, 22, 19]), last([30, 30, 26, 22, 19]))).toBe(true);
    expect(wheelLetGo(at([-5, -5, -5, -5, -4, -4, -3]), last([-5, -5, -5, -5, -4, -4, -3]))).toBe(true);
  });

  test("a burst a browser sends after falling behind is not a let-go", () => {
    const samples = [0, 16, 33, 50, 131, 134, 150, 167, 183].map((t, index) => ({ t, delta: index === 5 ? 12 : 4 }));
    expect(wheelLetGo(samples, 183)).toBe(false);
  });

  test("a shrinking run that changes direction or grows again is not", () => {
    expect(wheelLetGo(at([10, 8, -6, 5]), last([10, 8, -6, 5]))).toBe(false);
    expect(wheelLetGo(at([10, 8, 9, 6]), last([10, 8, 9, 6]))).toBe(false);
  });

  test("a wheel that has all but stopped has let go, but only once there is a window to judge", () => {
    const crawl = [1, 1, 1, 1, 1, 1, 1, 1];
    expect(wheelLetGo(at(crawl), last(crawl))).toBe(true);
    expect(wheelLetGo(at([1, 1, 1]), last([1, 1, 1]))).toBe(false);
  });
});

