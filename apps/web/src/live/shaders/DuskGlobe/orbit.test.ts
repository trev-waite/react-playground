import { describe, expect, test } from "bun:test";
import { createOrbit, type Stroke } from "./orbit";
import { PITCH, PITCHES } from "./view";

const OPENING: Stroke = { from: [-0.7, 0.25], to: [0.55, 0.5], bow: 0.2, seconds: 1.3 };
const RIGHT: Stroke = { from: [-0.4, 0.45], to: [0.4, 0.45], bow: 0.12, seconds: 0.7 };

type Orbit = ReturnType<typeof createOrbit>;
const pitchOf = ({ view }: Orbit) => Math.asin(-view.forward[1]);
/** Which way the eye looks round the ball, from above. */
const yawOf = ({ view }: Orbit) => Math.atan2(-view.forward[0], -view.forward[2]);

function run(orbit: Orbit, seconds: number, still = false) {
  for (let frame = 0; frame < seconds * 60; frame++) orbit.advance(1 / 60, still);
}

describe("Turning the globe", () => {
  test("the opening stroke ends at the view the ball was composed for", () => {
    const orbit = createOrbit(OPENING);
    expect(pitchOf(orbit)).not.toBeCloseTo(PITCH, 1);
    orbit.sweep(OPENING);
    run(orbit, 6);
    expect(orbit.stroking).toBe(false);
    expect(pitchOf(orbit)).toBeCloseTo(PITCH, 2);
    expect(Math.abs(yawOf(orbit))).toBeLessThan(0.13);
  });

  test("a hand that comes over the ball midway still leaves it at that view", () => {
    const orbit = createOrbit(OPENING);
    orbit.sweep(OPENING);
    run(orbit, 0.4);
    orbit.cut();
    expect(orbit.stroking).toBe(false);
    run(orbit, 6);
    expect(pitchOf(orbit)).toBeCloseTo(PITCH, 2);
    expect(Math.abs(yawOf(orbit))).toBeLessThan(0.13);
  });

  test("so does a tap", () => {
    const orbit = createOrbit(OPENING);
    orbit.sweep(OPENING);
    run(orbit, 0.3);
    orbit.hold();
    run(orbit, 0.1);
    orbit.release(true);
    run(orbit, 6);
    expect(pitchOf(orbit)).toBeCloseTo(PITCH, 2);
    expect(Math.abs(yawOf(orbit))).toBeLessThan(0.13);
  });

  test("a stroke that follows close on another adds to it", () => {
    const orbit = createOrbit(null);
    for (let press = 0; press < 3; press++) {
      orbit.sweep(RIGHT);
      run(orbit, 0.2, true);
    }
    run(orbit, 1, true);
    expect(yawOf(orbit)).toBeCloseTo(-2.4);
    expect(pitchOf(orbit)).toBeCloseTo(PITCH);
  });

  test("a stroke ends without motion too, and turns the ball by as much as it moved", () => {
    const orbit = createOrbit(null);
    orbit.sweep(RIGHT);
    run(orbit, 1, true);
    expect(orbit.stroking).toBe(false);
    expect(yawOf(orbit)).toBeCloseTo(-0.8);
  });

  test("a hand holds the ball where it is, and its near side goes along", () => {
    const orbit = createOrbit(null);
    orbit.hold();
    orbit.turn([0, 0], [0.5, 0]);
    run(orbit, 1);
    expect(yawOf(orbit)).toBeLessThan(-0.35);
  });

  test("let go while turning, it glides on and then rests", () => {
    const orbit = createOrbit(null);
    orbit.hold();
    for (let frame = 0; frame < 20; frame++) {
      orbit.turn([0, 0], [0.04, 0]);
      orbit.advance(1 / 60, false);
    }
    const before = yawOf(orbit);
    expect(orbit.idle).toBe(false);
    orbit.release(false);
    run(orbit, 5);
    expect(yawOf(orbit)).toBeLessThan(before - 0.4);
    expect(orbit.idle).toBe(true);
  });

  test("it never tips past its lowest or highest view", () => {
    const orbit = createOrbit(null);
    for (const [to, end] of [[-9, PITCHES[1]], [9, PITCHES[0]]] as const) {
      orbit.turn([0, 0], [0, to]);
      run(orbit, 6);
      expect(pitchOf(orbit)).toBeCloseTo(end, 2);
    }
  });
});
