import { describe, expect, test } from "bun:test";
import { PEELED_AT, peelAt, spanOf } from "./peel";

const ink = { left: 100, top: 50, right: 130, bottom: 90 };
const font = 40;
const direction: [number, number] = [Math.cos(-0.4), Math.sin(-0.4)];

describe("Lift Off peel", () => {
  test("before the lift nothing has come up, and the letter lies flat and whole", () => {
    const peel = peelAt(0, ink, font, direction, 0.2);
    const [start] = spanOf(ink, direction);
    expect(peel.hinge).toBeLessThan(start);
    expect(peel.angle).toBe(0);
    expect(peel.lift).toBe(0);
    expect(peel.spin).toBeCloseTo(0);
    expect(peel.fade).toBe(1);
  });

  test("the hinge rolls across the letter and is past its far corner by the time it lets go", () => {
    const [start, end] = spanOf(ink, direction);
    const quarter = peelAt(PEELED_AT * 0.5, ink, font, direction, 0);
    expect(quarter.hinge).toBeGreaterThan(start);
    expect(quarter.hinge).toBeLessThan(end);
    expect(peelAt(PEELED_AT, ink, font, direction, 0).hinge).toBeGreaterThan(end);
  });

  test("the sheet folds back past upright, so its underside shows, then flips back up once free", () => {
    expect(peelAt(PEELED_AT, ink, font, direction, 0).angle).toBeGreaterThan(Math.PI / 2);
    const free = peelAt(0.9, ink, font, direction, 0);
    expect(free.angle + free.spin).toBeLessThan(Math.PI / 2);
    expect(free.angle + free.spin).toBeGreaterThan(0);
  });

  test("nothing jumps as the letter lets go", () => {
    const before = peelAt(PEELED_AT - 1e-4, ink, font, direction, 0.3);
    const after = peelAt(PEELED_AT + 1e-4, ink, font, direction, 0.3);
    for (const key of ["hinge", "curl", "angle", "spin", "lift", "fade", "haze"] as const) expect(Math.abs(after[key] - before[key])).toBeLessThan(font * 0.01);
  });

  test("once free it rises toward the viewer and dissolves completely", () => {
    const end = peelAt(1, ink, font, direction, -0.4);
    expect(end.lift).toBeGreaterThan(font);
    expect(end.fade).toBe(0);
  });
});
