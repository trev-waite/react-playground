import { describe, expect, test } from "bun:test";
import { camera, carryAt, poles, poseAt, RESTING, sheetPoint, shownSpin, sphereRadius, sphereSpot, steady, stepSpin, upperOutline, type Frame } from "./wrap";

const FRAMES: Frame[] = [
  { width: 1200, height: 612 },
  { width: 320, height: 555 },
  { width: 700, height: 900 },
];
const FOV = (38 * Math.PI) / 180;

/** Points across the whole page, in page pixels from its centre. */
function grid(frame: Frame, cells: number): [number, number][] {
  const points: [number, number][] = [];
  for (let column = 0; column <= cells; column++) {
    for (let row = 0; row <= cells; row++) points.push([frame.width * (column / cells - 0.5), frame.height * (row / cells - 0.5)]);
  }
  return points;
}

function screenTop(m: number, frame: Frame): number {
  const { distance } = camera(frame, FOV);
  const pose = poseAt(m, frame, distance);
  return Math.max(...upperOutline(pose, frame).map((point) => ((point.y + pose.shiftY) * distance) / (distance - point.z)));
}

describe("Wrap Scroll pose", () => {
  test("at the start the sheet is the flat page, exactly where it was", () => {
    for (const frame of FRAMES) {
      const pose = poseAt(0, frame, camera(frame, FOV).distance);
      for (const [key, value] of Object.entries({ holdX: 0, holdUp: 0, holdDown: 0, gather: 0, curl: 0, rounded: 1, pivot: 0, scale: 1, tilt: 0, shiftY: 0, depth: 0, light: 0, formed: 0, under: 0 })) {
        expect(pose[key as keyof typeof pose]).toBeCloseTo(value, 9);
      }
      for (const [x, y] of grid(frame, 8)) {
        const point = sheetPoint(x, y, pose, frame);
        expect(point.x).toBeCloseTo(x, 6);
        expect(point.y).toBeCloseTo(y, 6);
        expect(point.z).toBeCloseTo(0, 6);
      }
    }
  });

  test("the sheet goes on to the ball from its middle out, and all of it lies on the ball by the end", () => {
    for (const frame of FRAMES) {
      const { distance } = camera(frame, FOV);
      const radius = sphereRadius(frame);
      const onBall = (m: number, x: number, y: number) => {
        const point = sheetPoint(x, y, poseAt(m, frame, distance), frame);
        return Math.abs(Math.hypot(point.x, point.y, point.z + radius) - radius) < 1e-6;
      };
      expect(onBall(0.1, 0, 0)).toBe(true);
      expect(onBall(0.1, frame.width / 2, 0)).toBe(false);
      expect(onBall(0.1, 0, frame.height / 2)).toBe(false);
      for (const [x, y] of grid(frame, 12)) expect(onBall(0.8, x, y)).toBe(true);
    }
  });

  test("every bit of the sheet moves smoothly with the scroll, never popping", () => {
    for (const frame of FRAMES) {
      const { distance } = camera(frame, FOV);
      const points = grid(frame, 10);
      const steps = 320;
      const placed = Array.from({ length: steps + 1 }, (_, step) => {
        const pose = poseAt(step / steps, frame, distance);
        return points.map(([x, y]) => sheetPoint(x, y, pose, frame));
      });
      const move = (step: number, index: number) => {
        const from = placed[step - 1]![index]!;
        const to = placed[step]![index]!;
        return Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
      };
      for (let step = 2; step < steps; step++) {
        points.forEach((_, index) => {
          const here = move(step, index);
          if (here > 0.5) expect(here / Math.max(move(step - 1, index), move(step + 1, index))).toBeLessThan(1.3);
        });
      }
    }
  });

  test("the initial lift and the final approach both ease to a stop", () => {
    const dt = 0.0001;
    expect(carryAt(0.17, 1)).toBeGreaterThan(0);
    expect(carryAt(0.34, 1)).toBe(0);
    expect(carryAt(0.34 - dt, 1) / dt).toBeLessThan(0.001);
    expect((steady(1) - steady(1 - dt)) / dt).toBeLessThan(0.001);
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

  test("the turn wraps around instead of growing without end, even where the scroll stops a pixel short", () => {
    for (const frame of FRAMES) {
      const { formed } = poseAt(RESTING, frame, camera(frame, FOV).distance);
      let spin = 0;
      for (let frame = 0; frame < 7200; frame++) spin = stepSpin(spin, formed, 1 / 60, 0.42);
      expect(Math.abs(spin)).toBeLessThanOrEqual(Math.PI);
    }
  });
});
