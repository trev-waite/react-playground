import { expect, test } from "bun:test";
import { DETENT_STEP, MAX_ANGLE, MAX_DETENT, MIN_ANGLE, detentAngle, detentForKey, dragPose, drawnAngle, gripAt, nearestDetent, rawAngle, scalePoint } from "./detents";
import { nearCenter } from "./drag";

test("places 21 detents and their scale uniformly across a 270 degree sweep", () => {
  expect(detentAngle(0)).toBe(-135);
  expect(detentAngle(10)).toBe(0);
  expect(detentAngle(20)).toBe(135);
  for (let index = 0; index <= MAX_DETENT; index++) {
    expect(drawnAngle(detentAngle(index))).toBe(detentAngle(index));
  }
  const left = scalePoint(MIN_ANGLE, 50);
  const right = scalePoint(MAX_ANGLE, 50);
  expect(left.x).toBeLessThan(50);
  expect(left.y).toBeGreaterThan(50);
  expect(right.x).toBeCloseTo(100 - left.x);
  expect(right.y).toBeCloseTo(left.y);
  expect(scalePoint(0, 50)).toEqual({ x: 50, y: 0 });
});

test("cogs continuously, monotonically, and with lower gain near each detent", () => {
  for (const direction of [1, -1]) {
    let previous = drawnAngle(-150 * direction);
    for (let sample = -1499; sample <= 1500; sample++) {
      const raw = sample * 0.1 * direction;
      const drawn = drawnAngle(raw);
      const travel = (drawn - previous) * direction;
      if (travel <= 0 || travel > 0.36) throw new Error(`Discontinuous or reversed at ${raw}°: ${travel}°`);
      if (Math.abs(rawAngle(drawn) - raw) > 0.000001) throw new Error(`Grab would jump at ${drawn}°`);
      previous = drawn;
    }
  }
  for (const index of [1, 10, 19]) {
    const anchor = detentAngle(index);
    for (const offset of [-0.3, -0.2, -0.1, 0.1, 0.2, 0.3]) {
      expect(drawnAngle(anchor + DETENT_STEP * offset) - anchor).toBeCloseTo(0.35 * DETENT_STEP * offset, 10);
    }
  }
});

test("progressively resists at either stop and approaches eight degrees of overshoot", () => {
  for (const end of [MIN_ANGLE, MAX_ANGLE]) {
    const direction = Math.sign(end);
    let previous = 0;
    let previousTravel = Infinity;
    for (let excess = 1; excess <= 2000; excess++) {
      const distance = (drawnAngle(end + direction * excess) - end) * direction;
      const travel = distance - previous;
      if (travel <= 0 || travel >= previousTravel || distance >= 8) throw new Error(`Incorrect stop at ${end}, excess ${excess}`);
      previous = distance;
      previousTravel = travel;
    }
    expect(previous).toBeGreaterThan(7.9);
  }
});

test("keeps the index in the committed detent sector through a sweep and one-pixel wobbles", () => {
  for (const radius of [14.01, 35.5, 100]) {
    expect(nearCenter({ x: radius, y: 0 })).toBe(false);
    const wobble = Math.atan(1 / radius) * 180 / Math.PI;
    const step = wobble / 4;
    for (const direction of [1, -1]) {
      const first = direction > 0 ? 0 : MAX_DETENT;
      let pose = gripAt(MIN_ANGLE * direction);
      let pointer = pose.raw;
      const changes: number[] = [];
      function move(to: number) {
        pose = dragPose(pose, to - pointer, radius);
        pointer = to;
        expect(Math.abs(pose.angle - detentAngle(pose.detent))).toBeLessThanOrEqual(DETENT_STEP / 2 + 1e-9);
      }
      for (let distance = 0; distance <= 270 + step; distance += step) {
        const raw = direction * (MIN_ANGLE + Math.min(270, distance));
        const previous = pose.detent;
        move(raw);
        const next = pose.detent;
        if (next === previous) continue;
        changes.push(next);
        const midpoint = detentAngle(next - direction / 2);
        for (const center of [midpoint, raw]) {
          for (const side of [1, -1, 1, -1]) {
            move(center + side * wobble);
            expect(pose.detent).toBe(next);
          }
        }
        move(raw);
      }
      expect(changes).toEqual(Array.from({ length: MAX_DETENT }, (_, index) => first + (index + 1) * direction));
    }
  }
});

test("limits gain to 1.5 and keeps moving throughout a straight sweep", () => {
  const step = 0.025;
  for (const radius of [14.01, 14.5, 20, 35.5, 175]) {
    for (const direction of [1, -1]) {
      let pose = gripAt(MIN_ANGLE * direction);
      let stillTravel = 0;
      for (let i = 1; i <= 10800; i++) {
        const next = dragPose(pose, step * direction, radius);
        const gain = (next.angle - pose.angle) * direction / step;
        if (gain < -1e-8 || gain > 1.5) throw new Error(`Gain ${gain} at radius ${radius}`);
        stillTravel = gain < 0.001 ? stillTravel + step : 0;
        if (stillTravel > 0.5) throw new Error(`Stalled for ${stillTravel}° at radius ${radius}`);
        pose = next;
      }
    }
  }
});

test("changing grip radius preserves the gain limit", () => {
  const step = 0.025;
  for (const direction of [1, -1]) {
    let pose = gripAt(0);
    for (let i = 0; i < 1000; i++) {
      const radius = i < 200 || i % 2 === 0 ? 14.5 : 175;
      const next = dragPose(pose, step * direction, radius);
      const gain = (next.angle - pose.angle) * direction / step;
      expect(gain).toBeGreaterThanOrEqual(0);
      expect(gain).toBeLessThanOrEqual(1.5);
      pose = next;
    }
  }
});

test("taking hold at any angle preserves the drawn position", () => {
  for (const radius of [14.01, 35.5, 100]) {
    for (let angle = -141; angle <= 141; angle += 0.25) {
      const grip = gripAt(angle);
      const pose = dragPose(grip, 0.0001, radius);
      expect(grip.detent).toBe(nearestDetent(angle));
      expect(grip.angle).toBe(angle);
      expect(Math.abs(pose.angle - angle)).toBeLessThan(0.001);
    }
  }
});

test("enters and leaves both rubber bands continuously and monotonically", () => {
  const step = 0.025;
  for (const radius of [14.01, 20, 35.5, 175]) {
    for (const outward of [1, -1]) {
      let pose = gripAt(120 * outward);
      for (const direction of [outward, -outward]) {
        for (let i = 0; i < 1200; i++) {
          const next = dragPose(pose, step * direction, radius);
          const travel = (next.angle - pose.angle) * direction;
          expect(travel).toBeGreaterThanOrEqual(-1e-8);
          expect(travel).toBeLessThanOrEqual(1.5 * step);
          pose = next;
        }
        if (direction === outward) expect(pose.angle * outward).toBeGreaterThan(MAX_ANGLE);
        else expect(pose.angle * outward).toBeLessThan(MAX_ANGLE);
      }
    }
  }
});

test("keeps both end stops responsive after a long outward drag", () => {
  for (const end of [MIN_ANGLE, MAX_ANGLE]) {
    const outward = Math.sign(end);
    let pose = gripAt(end);
    for (let move = 0; move < 120; move++) pose = dragPose(pose, outward * 30, 100);
    const overshoot = (pose.angle - end) * outward;
    expect(overshoot).toBeCloseTo(6);
    const reversed = dragPose(pose, -outward * 30, 100);
    expect((pose.angle - reversed.angle) * outward).toBeGreaterThan(0.9);
  }
});

test("keyboard expresses half steps, two-unit steps, and the inclusive ends", () => {
  expect(detentForKey("ArrowUp", 10)).toBe(11);
  expect(detentForKey("ArrowRight", 20)).toBe(20);
  expect(detentForKey("ArrowDown", 0)).toBe(0);
  expect(detentForKey("ArrowLeft", 10)).toBe(9);
  expect(detentForKey("PageUp", 10)).toBe(14);
  expect(detentForKey("PageDown", 10)).toBe(6);
  expect(detentForKey("Home", 10)).toBe(0);
  expect(detentForKey("End", 10)).toBe(20);
  expect(detentForKey("Enter", 10)).toBeUndefined();
});
