import { expect, test } from "bun:test";
import { atRest, moveTowards, pressAt, restingPad, type Pad } from "./pad";

const FRAME = 1 / 60;

function play(pad: Pad, frames: number): number[] {
  return Array.from({ length: frames }, () => {
    moveTowards(pad, FRAME);
    return pad.press;
  });
}

test("a tap shorter than one frame still goes down, then comes back to rest", () => {
  const pad = restingPad();
  pressAt(pad);
  pad.held = false;
  const presses = play(pad, 60);
  expect(Math.max(...presses)).toBeGreaterThan(0.85);
  expect(atRest(pad)).toBe(true);
});

test("a held press goes all the way down without passing it", () => {
  const pad = restingPad();
  pressAt(pad);
  const presses = play(pad, 30);
  expect(Math.max(...presses)).toBeLessThanOrEqual(1);
  expect(pad.press).toBe(1);
  expect(atRest(pad)).toBe(true);
});

test("the lamp returns to where it began once nothing points at it", () => {
  const pad = restingPad();
  const home = { ...pad.lamp };
  pad.aim = { x: 40, y: 10 };
  play(pad, 60);
  expect(pad.lamp).toEqual({ x: 40, y: 10 });
  pad.aim = null;
  play(pad, 60);
  expect(pad.lamp).toEqual(home);
});

test("a stalled frame does not throw the press", () => {
  const pad = restingPad();
  pressAt(pad);
  moveTowards(pad, 2);
  expect(pad.press).toBeGreaterThan(0);
  expect(pad.press).toBeLessThanOrEqual(1);
});

test("with reduced motion both arrive at once", () => {
  const pad = restingPad();
  pad.aim = { x: 10, y: -5 };
  pressAt(pad);
  moveTowards(pad, Infinity);
  expect(pad).toMatchObject({ lamp: { x: 10, y: -5 }, press: 1 });
  expect(atRest(pad)).toBe(true);
});
