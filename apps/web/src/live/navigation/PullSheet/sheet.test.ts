import { describe, expect, test } from "bun:test";
import { heldAt, nextRest, recede, restAfter, restsFor, rubber, springSettled, stepGrip, stepSpring } from "./sheet";

const HEIGHT = 760;
const rests = restsFor(HEIGHT);

describe("Pull Sheet rests", () => {
  test("peek, half and full climb in order and full leaves a gap at the top", () => {
    expect(rests.peek).toBeLessThan(rests.half);
    expect(rests.half).toBeLessThan(rests.full);
    expect((HEIGHT - rests.full) % 8).toBe(0);
    expect(rests.peek % 8).toBe(0);
  });

  test("between the ends the sheet stays exactly under the finger", () => {
    for (let y = rests.peek; y <= rests.full; y += 7) expect(heldAt(y, rests, HEIGHT)).toBe(y);
  });

  test("past either end it gives less the further it goes, and never past its reach", () => {
    expect(heldAt(rests.full + 400, rests, HEIGHT)).toBeLessThan(HEIGHT);
    expect(heldAt(-400, rests, HEIGHT)).toBeGreaterThan(0);
    const near = rubber(20, 100);
    const far = rubber(40, 100) - near;
    expect(far).toBeLessThan(near);
    expect(rubber(-1e6, 100)).toBeGreaterThan(-100);
  });

  test("a slow release lands on the nearest rest, a flick carries to the next", () => {
    expect(restAfter(rests.half + 30, 0, rests)).toBe("half");
    expect(restAfter(rests.half + 30, 1400, rests)).toBe("full");
    expect(restAfter(rests.half - 30, -1400, rests)).toBe("peek");
  });

  test("keys step one rest at a time and stop at the ends", () => {
    expect(nextRest("peek", 1)).toBe("half");
    expect(nextRest("full", 1)).toBe("full");
    expect(nextRest("peek", -1)).toBe("peek");
  });

  test("the page behind steps back only past halfway", () => {
    expect(recede(rests.half, rests)).toBe(0);
    expect(recede(rests.peek, rests)).toBe(0);
    expect(recede(rests.full, rests)).toBe(1);
  });
});

describe("Pull Sheet spring", () => {
  test("settles on its rest within a second, overshooting a hard fling only a little", () => {
    let motion = { y: rests.half, velocity: 3000 };
    let peak = motion.y;
    let time = 0;
    while (!springSettled(motion, rests.full) && time < 2) {
      motion = stepSpring(motion, rests.full, 1 / 60);
      peak = Math.max(peak, motion.y);
      time += 1 / 60;
    }
    expect(time).toBeLessThan(1);
    expect(peak - rests.full).toBeLessThan(40);
  });

  test("a long frame moves it as far as many short ones", () => {
    const long = stepSpring({ y: 0, velocity: 0 }, 100, 0.1);
    let short = { y: 0, velocity: 0 };
    for (let i = 0; i < 6; i++) short = stepSpring(short, 100, 0.1 / 6);
    expect(long.y).toBeCloseTo(short.y, 0);
  });
});

describe("Pull Sheet grip", () => {
  const FRAME = 1 / 60;

  test("grows along a smooth curve: gently off the mark, then in to its size without passing it", () => {
    let motion = { y: 0, velocity: 0 };
    const steps: number[] = [];
    while (motion.y !== 1 && steps.length < 120) {
      const next = stepGrip(motion, 1, FRAME);
      steps.push(next.y - motion.y);
      expect(next.y).toBeLessThanOrEqual(1);
      motion = next;
    }
    const fastest = steps.indexOf(Math.max(...steps));
    expect(steps[0]).toBeLessThan(0.02);
    expect(Math.max(...steps)).toBeLessThan(0.08);
    expect(fastest).toBeGreaterThan(2);
    for (let i = 1; i < steps.length - 1; i++) {
      if (i <= fastest) expect(steps[i]!).toBeGreaterThan(steps[i - 1]!);
      else expect(steps[i]!).toBeLessThan(steps[i - 1]!);
    }
    expect(motion.y).toBe(1);
    expect(steps.length * FRAME).toBeLessThan(0.8);
  });

  test("a reversal carries on from the speed it had, rather than stopping first", () => {
    let motion = { y: -1, velocity: 0 };
    for (let i = 0; i < 6; i++) motion = stepGrip(motion, 1, FRAME);
    const turned = stepGrip(motion, -1, 1 / 1000);
    expect(turned.velocity).toBeGreaterThan(0);
    expect(Math.abs(turned.y - motion.y)).toBeLessThan(0.01);
    expect(Math.abs(turned.velocity - motion.velocity)).toBeLessThan(motion.velocity * 0.1);
  });

  test("moves the same at any frame rate", () => {
    let fine = { y: 0, velocity: 0 };
    for (let i = 0; i < 12; i++) fine = stepGrip(fine, 1, 1 / 120);
    const coarse = stepGrip({ y: 0, velocity: 0 }, 1, 0.1);
    expect(coarse.y).toBeCloseTo(fine.y, 10);
    expect(coarse.velocity).toBeCloseTo(fine.velocity, 10);
  });
});
