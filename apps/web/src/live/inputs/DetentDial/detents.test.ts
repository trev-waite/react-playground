import { expect, test } from "bun:test";
import { DETENT_STEP, MAX_ANGLE, MAX_DETENT, MIN_ANGLE, clampDragAngle, detentAngle, detentForKey, dragDetent, drawnAngle, indicatedDetent, rawAngle, scalePoint } from "./detents";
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

test("reports every half-step once in either direction and rejects one-pixel wobbles", () => {
  const radius = 65;
  const wobble = Math.atan(1 / radius) * 180 / Math.PI;
  for (const pixelStep of [0.25, 1]) {
    const angularStep = pixelStep * 180 / (Math.PI * radius);
    for (const direction of [1, -1]) {
      const start = direction === 1 ? 0 : MAX_DETENT;
      let current = start;
      const changes: number[] = [];
      for (let raw = MIN_ANGLE; raw < MAX_ANGLE + angularStep; raw += angularStep) {
        const angle = drawnAngle(raw * direction);
        const next = indicatedDetent(angle, current);
        if (next !== current) {
          changes.push(next);
          current = next;
          const boundary = direction === 1 ? next - 0.5 : next + 0.5;
          const crossing = detentAngle(boundary + direction * 0.1);
          for (const center of [detentAngle(boundary), crossing, raw * direction]) {
            for (let repetition = 0; repetition < 4; repetition++) {
              current = indicatedDetent(drawnAngle(center + direction * wobble), current);
              current = indicatedDetent(drawnAngle(center - direction * wobble), current);
              expect(current).toBe(next);
            }
          }
        }
      }
      expect(changes).toEqual(Array.from({ length: MAX_DETENT }, (_, index) => start + (index + 1) * direction));
    }
  }
});

test("angular grips reject a one-pixel wobble at every detent boundary", () => {
  for (const radius of [14.01, 35.5, 100]) {
    expect(nearCenter({ x: radius, y: 0 })).toBe(false);
    const wobble = Math.atan(1 / radius) * 180 / Math.PI;
    const step = wobble / 4;
    for (const direction of [1, -1]) {
      const first = direction > 0 ? 0 : MAX_DETENT;
      let current = first;
      const changes: number[] = [];
      for (let distance = 0; distance <= 270 + step; distance += step) {
        const raw = direction * (MIN_ANGLE + Math.min(270, distance));
        const next = dragDetent(raw, current, radius);
        if (next === current) continue;
        current = next;
        changes.push(next);
        const midpoint = detentAngle(next - direction / 2);
        for (const center of [midpoint, raw]) {
          for (const side of [1, -1, 1, -1]) {
            current = dragDetent(center + side * wobble, current, radius);
            expect(current).toBe(next);
          }
        }
      }
      expect(changes).toEqual(Array.from({ length: MAX_DETENT }, (_, index) => first + (index + 1) * direction));
    }
  }
});

test("keeps both end stops responsive after a long outward drag", () => {
  for (const end of [MIN_ANGLE, MAX_ANGLE]) {
    const outward = Math.sign(end);
    let raw = end;
    for (let move = 0; move < 120; move++) raw = clampDragAngle(raw + outward * 30);
    const overshoot = (drawnAngle(raw) - end) * outward;
    expect(overshoot).toBeCloseTo(6);
    const reversed = clampDragAngle(raw - outward * 30);
    expect((drawnAngle(raw) - drawnAngle(reversed)) * outward).toBeGreaterThan(0.9);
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
