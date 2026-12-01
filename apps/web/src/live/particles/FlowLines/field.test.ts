import { describe, expect, test } from "bun:test";
import { addRipple, driftAt, flowAt, POLE_STRIDE, polesOf, pull, scatter, twist, mulberry32, type Source, type Vector } from "./field";

const source = (overrides: Partial<Source> = {}): Source => ({ x: 0, y: 0, angle: 0, length: 20, strength: 1, curl: 0, ...overrides });

describe("flow lines field", () => {
  test("a source lays out as two opposite poles along its angle, and a silent source adds none", () => {
    const poles = new Float64Array(4 * POLE_STRIDE);
    expect(polesOf([source(), source({ strength: 0 })], poles)).toBe(2);
    expect([poles[0], poles[1], poles[2]]).toEqual([10, 0, 1]);
    expect([poles[4], poles[5], poles[6]]).toEqual([-10, 0, -1]);
  });

  test("lines leave one pole and return to the other, and a curl turns them into spirals", () => {
    const poles = new Float64Array(2 * POLE_STRIDE);
    const out: Vector = { x: 0, y: 0 };
    const count = polesOf([source()], poles);
    flowAt(poles, count, 0, 40, out);
    expect(out.x).toBeLessThan(0);
    expect(Math.abs(out.y)).toBeLessThan(Math.abs(out.x));
    polesOf([source({ curl: 1 })], poles);
    flowAt(poles, count, 60, 0, out);
    expect(Math.abs(out.y)).toBeGreaterThan(0);
  });

  test("the twist turns a line toward the flow either way along it, and rests when aligned", () => {
    expect(twist(1, 0, 1, 0)).toBeCloseTo(0, 12);
    expect(twist(-1, 0, 1, 0)).toBeCloseTo(0, 12);
    const small = 0.05;
    expect(twist(Math.cos(small), Math.sin(small), 1, 0)).toBeCloseTo(-small, 3);
    expect(twist(Math.cos(Math.PI - small), Math.sin(Math.PI - small), 1, 0)).toBeCloseTo(small, 3);
  });

  test("pull rises from nothing toward one", () => {
    expect(pull(0, 1)).toBe(0);
    expect(pull(1, 1)).toBe(0.5);
    expect(pull(1000, 1)).toBeGreaterThan(0.99);
  });

  test("a ripple lifts and pushes lines on its crest, and leaves the rest alone", () => {
    const ripple = { x: 0, y: 0, radius: 100, width: 10, strength: 1, fade: 1 };
    const out: Vector = { x: 0, y: 0 };
    const shift: Vector = { x: 0, y: 0 };
    expect(addRipple(ripple, 100, 0, out, shift)).toBeCloseTo(1, 9);
    expect(out.x).toBeCloseTo(1, 9);
    expect(addRipple(ripple, 300, 0, { x: 0, y: 0 }, shift)).toBe(0);
    const behind: Vector = { x: 0, y: 0 };
    addRipple(ripple, 90, 0, { x: 0, y: 0 }, behind);
    const ahead: Vector = { x: 0, y: 0 };
    addRipple(ripple, 110, 0, { x: 0, y: 0 }, ahead);
    expect(behind.x).toBeGreaterThan(0);
    expect(ahead.x).toBeLessThan(0);
  });

  test("lines scatter one per cell inside the box, the same way for the same seed", () => {
    const points = scatter(100, 60, 10, mulberry32(3));
    expect(points.length).toBe(10 * 6 * 2);
    for (let index = 0; index < points.length; index += 2) {
      expect(points[index]).toBeGreaterThan(0);
      expect(points[index]).toBeLessThan(100);
      expect(points[index + 1]).toBeLessThan(60);
    }
    expect(scatter(100, 60, 10, mulberry32(3))).toEqual(points);
  });

  test("the resting sources drift gently and stay on their own sides", () => {
    for (let seconds = 0; seconds < 600; seconds += 7) {
      const left = driftAt(seconds, 0);
      const right = driftAt(seconds, 1);
      expect(left.x).toBeLessThan(0.4);
      expect(right.x).toBeGreaterThan(0.6);
      expect(Math.abs(left.y - 0.5)).toBeLessThanOrEqual(0.05);
    }
  });
});
