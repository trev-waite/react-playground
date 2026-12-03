import { describe, expect, test } from "bun:test";
import { createSlab, insideSlab, resizeSlab, slabAtRest, stepSlab, toLocal, toWorld } from "./slab";

const WIDTH = 800;
const HEIGHT = 400;

function corners(slab: ReturnType<typeof createSlab>) {
  const reach = slab.half - slab.corner * 0.3;
  return [
    { x: -reach, y: -reach },
    { x: reach, y: -reach },
    { x: reach, y: reach },
    { x: -reach, y: reach },
  ].map(local => toWorld(slab, local));
}

describe("Glass Tile slab", () => {
  test("local and world coordinates round-trip at any angle", () => {
    const slab = createSlab(300, 200, 80);
    slab.angle = 0.7;
    const world = toWorld(slab, { x: 30, y: -50 });
    const local = toLocal(slab, world);
    expect(local.x).toBeCloseTo(30, 6);
    expect(local.y).toBeCloseTo(-50, 6);
  });

  test("dragged by a corner, it swings round the grip and the grip follows the pointer", () => {
    const slab = createSlab(400, 200, 80);
    slab.angle = 0;
    const hold = { local: { x: 70, y: 70 }, target: { x: 470, y: 270 } };
    const startAngle = slab.angle;
    for (let step = 0; step < 120; step++) {
      hold.target = { x: 470 + step * 1.5, y: 270 };
      stepSlab(slab, 1 / 60, WIDTH, HEIGHT, hold);
    }
    const anchor = toWorld(slab, hold.local);
    expect(Math.hypot(anchor.x - hold.target.x, anchor.y - hold.target.y)).toBeLessThan(12);
    expect(Math.abs(slab.angle - startAngle)).toBeGreaterThan(0.05);
  });

  test("it leans the way it travels and stands back up once it stops", () => {
    const slab = createSlab(200, 200, 60);
    slab.vx = 1500;
    let lean = 0;
    for (let time = 0; time < 0.2; time += 1 / 60) {
      stepSlab(slab, 1 / 60, WIDTH, HEIGHT, null);
      lean = Math.max(lean, slab.leanX);
    }
    expect(lean).toBeGreaterThan(0.05);
    for (let time = 0; time < 6; time += 1 / 60) stepSlab(slab, 1 / 60, WIDTH, HEIGHT, null);
    expect(slabAtRest(slab)).toBe(true);
  });

  test("a throw into the wall bounces off and every corner stays inside", () => {
    const slab = createSlab(400, 200, 80);
    slab.vx = 3000;
    slab.vy = -2000;
    slab.spin = 4;
    for (let time = 0; time < 4; time += 1 / 60) {
      stepSlab(slab, 1 / 60, WIDTH, HEIGHT, null);
      for (const corner of corners(slab)) {
        expect(corner.x).toBeGreaterThanOrEqual(-0.5);
        expect(corner.x).toBeLessThanOrEqual(WIDTH + 0.5);
        expect(corner.y).toBeGreaterThanOrEqual(-0.5);
        expect(corner.y).toBeLessThanOrEqual(HEIGHT + 0.5);
      }
    }
  });

  test("presses count inside the rounded square only", () => {
    const slab = createSlab(200, 200, 60);
    slab.angle = 0;
    expect(insideSlab(slab, { x: 250, y: 250 })).toBe(true);
    expect(insideSlab(slab, { x: 259, y: 259 })).toBe(false);
    expect(insideSlab(slab, { x: 270, y: 200 })).toBe(false);
  });

  test("a smaller card shrinks the slab and keeps it inside", () => {
    const slab = createSlab(700, 350, 120);
    resizeSlab(slab, 60, 300, 200);
    for (const corner of corners(slab)) {
      expect(corner.x).toBeLessThanOrEqual(300.5);
      expect(corner.y).toBeLessThanOrEqual(200.5);
    }
  });
  test("its rounded edge meets the wall: a throw never sinks into it, and a clamp sets it flush", () => {
    const width = 900;
    const height = 500;
    const slab = createSlab(width / 2, height / 2, 120);
    slab.angle = 0;
    slab.vx = 4000;
    let deepest = 0;
    for (let frame = 0; frame < 60; frame++) {
      stepSlab(slab, 1 / 60, width, height, null);
      const reach = (slab.half - slab.corner) * (Math.abs(Math.cos(slab.angle)) + Math.abs(Math.sin(slab.angle))) + slab.corner;
      deepest = Math.max(deepest, slab.x + reach - width);
    }
    expect(deepest).toBeLessThan(0.5);
    const clamped = createSlab(width * 2, height / 2, 120);
    clamped.angle = 0;
    resizeSlab(clamped, 120, width, height);
    expect(clamped.x).toBeCloseTo(width - 120, 3);
  });
});
