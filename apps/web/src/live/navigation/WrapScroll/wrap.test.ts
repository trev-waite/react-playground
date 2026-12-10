import { describe, expect, test } from "bun:test";
import { camera, poles, poseAt, shownSpin, sphereRadius, sphereSpot, stepSpin, upperOutline, type Frame } from "./wrap";

const FRAMES: Frame[] = [
  { width: 1200, height: 612 },
  { width: 320, height: 555 },
  { width: 700, height: 900 },
];
const FOV = (38 * Math.PI) / 180;

function screenTop(m: number, frame: Frame): number {
  const { distance } = camera(frame, FOV);
  const pose = poseAt(m, frame, distance);
  return Math.max(...upperOutline(pose, frame).map((point) => ((point.y + pose.shiftY) * distance) / (distance - point.z)));
}

describe("Wrap Scroll pose", () => {
  test("at the start the sheet is the flat page, exactly where it was", () => {
    for (const frame of FRAMES) {
      const pose = poseAt(0, frame, camera(frame, FOV).distance);
      for (const [key, value] of Object.entries({ bendX: 0, close: 0, pivot: 0, scale: 1, tilt: 0, shiftY: 0, depth: 0, light: 0, formed: 0, under: 0 })) {
        expect(pose[key as keyof typeof pose]).toBeCloseTo(value, 9);
      }
    }
  });

  test("the sheet's top carries on a little with the scroll, then stays inside the frame", () => {
    for (const frame of FRAMES) {
      for (let step = 0; step <= 200; step++) {
        const m = step / 200;
        const limit = m < 0.34 ? frame.height * 0.54 : frame.height / 2;
        expect(screenTop(m, frame)).toBeLessThanOrEqual(limit + 1e-6);
      }
    }
  });

  test("the top of the sheet glides down to the sphere's spot, never jumping", () => {
    for (const frame of FRAMES) {
      let last = screenTop(0, frame);
      for (let step = 1; step <= 400; step++) {
        const next = screenTop(step / 400, frame);
        expect(Math.abs(next - last)).toBeLessThan(frame.height * 0.01);
        last = next;
      }
      const spot = sphereSpot(frame);
      expect(last).toBeCloseTo(spot.centerY + spot.radius, -1);
    }
  });

  test("the finished sphere sits back from the page, turns, and is fully formed", () => {
    for (const frame of FRAMES) {
      const pose = poseAt(1, frame, camera(frame, FOV).distance);
      expect(pose.bendX).toBe(1);
      expect(pose.close).toBe(1);
      expect(pose.formed).toBe(1);
      expect(pose.under).toBe(1);
      expect(pose.depth).toBeLessThan(0);
    }
  });

  test("rows at the sphere's equator keep their true height", () => {
    for (const frame of FRAMES) {
      const { k, norm } = poles(frame);
      const radius = sphereRadius(frame);
      const slope = ((Math.PI / 2) * k) / norm / radius;
      expect(slope * radius).toBeCloseTo(1, 2);
    }
  });
});

describe("Wrap Scroll spin", () => {
  test("only a formed sphere turns, and an opening one unwinds to face forward", () => {
    expect(stepSpin(0, 0, 1, 0.42)).toBe(0);
    const spun = stepSpin(1, 1, 0.5, 0.42);
    expect(spun).toBeCloseTo(1.21, 5);
    expect(shownSpin(spun, 0)).toBe(0);
    expect(shownSpin(spun, 0.5)).toBeCloseTo(spun / 2, 6);
  });

  test("the turn wraps around instead of growing without end", () => {
    let spin = 0;
    for (let frame = 0; frame < 6000; frame++) spin = stepSpin(spin, 1, 1 / 60, 0.42);
    expect(Math.abs(spin)).toBeLessThanOrEqual(Math.PI);
  });
});
