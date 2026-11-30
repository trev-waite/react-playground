import { expect, test } from "bun:test";
import { MAX_ANGLE, MIN_ANGLE, detentAngle, drawnAngle } from "./detents";
import { flingFrom, predictLanding, sampleMotion, springTo } from "./motion";

test("the fling settles at its predicted detent across speeds, offsets, and both stops", () => {
  for (let raw = -160; raw <= 160; raw += 2.5) {
    for (let velocity = -1250; velocity <= 1250; velocity += 12.5) {
      const plan = flingFrom(raw, velocity);
      const predicted = detentAngle(predictLanding(raw, velocity));
      const start = drawnAngle(raw);
      const direction = Math.sign(predicted - start);
      let previous = start;
      let landed = false;
      for (let frame = 0; frame <= 120; frame++) {
        const sample = sampleMotion(plan, frame / 120);
        if ((sample.angle - previous) * direction < -1e-8 || (sample.angle - predicted) * direction > 1e-8) {
          throw new Error(`Reversal or overshoot from ${raw}° at ${velocity}°/s on frame ${frame}`);
        }
        previous = sample.angle;
        if (sample.done) {
          if (sample.angle !== predicted) throw new Error(`Landed at ${sample.angle}°, predicted ${predicted}°`);
          landed = true;
          break;
        }
      }
      if (!landed) throw new Error(`Never landed from ${raw}° at ${velocity}°/s`);
    }
  }
});

test("flings further with speed, decays, then blends smoothly into the landing spring", () => {
  expect(predictLanding(0, 0)).toBe(10);
  expect(predictLanding(0, 135)).toBe(11);
  expect(predictLanding(0, 360)).toBe(13);
  expect(predictLanding(0, -360)).toBe(7);
  expect(predictLanding(130, 900)).toBe(20);
  expect(predictLanding(-130, -900)).toBe(0);
  for (const velocity of [-700, -240, 240, 700]) {
    const motion = flingFrom(0, velocity);
    expect(motion.coastTime).toBeGreaterThan(0.01);
    expect(Math.abs(sampleMotion(motion, 0.01).velocity)).toBeLessThan(Math.abs(sampleMotion(motion, 0).velocity));
    const dt = 0.0001;
    const at = sampleMotion(motion, motion.coastTime).angle;
    const before = sampleMotion(motion, motion.coastTime - dt).angle;
    const after = sampleMotion(motion, motion.coastTime + dt).angle;
    expect(Math.abs((at - before) / (after - at) - 1)).toBeLessThan(0.01);
  }
});

test("a fling whose projection is exactly on a midpoint still reaches its target", () => {
  const motion = flingFrom(0, 60.75 * 9);
  expect(predictLanding(0, 60.75 * 9)).toBe(15);
  expect(sampleMotion(motion, 1)).toEqual({ angle: 67.5, velocity: 0, done: true });
});

test("the spring springs back from either stop and retargets from its current angle", () => {
  for (const end of [MIN_ANGLE, MAX_ANGLE]) {
    const raw = end + Math.sign(end) * 90;
    const motion = flingFrom(raw, Math.sign(end) * 600);
    expect(sampleMotion(motion, 0).angle).toBe(drawnAngle(raw));
    expect(sampleMotion(motion, 0.3)).toEqual({ angle: end, velocity: 0, done: true });
  }
  const first = sampleMotion(springTo(0, 27), 0.04);
  const retargeted = springTo(first.angle, -13.5, first.velocity);
  expect(sampleMotion(retargeted, 0).angle).toBe(first.angle);
  expect(sampleMotion(retargeted, 0.01).angle).toBeLessThan(first.angle);
  expect(sampleMotion(retargeted, 0.35)).toEqual({ angle: -13.5, velocity: 0, done: true });
});
