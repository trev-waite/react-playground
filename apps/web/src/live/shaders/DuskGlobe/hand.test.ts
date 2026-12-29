import { describe, expect, test } from "bun:test";
import { globeIn, onGlobe, placeOn } from "./hand";

describe("A hand on the globe", () => {
  const globe = globeIn(400, 300);

  test("the globe sits in the middle and fits the shorter side", () => {
    expect(globe).toMatchObject({ x: 200, y: 150 });
    expect(globe.radius).toBeLessThan(150);
  });

  test("a corner of the card is beside the globe, its middle on it", () => {
    expect(onGlobe(globe, { x: 4, y: 4 })).toBe(false);
    expect(onGlobe(globe, { x: 200, y: 150 })).toBe(true);
  });

  test("places are measured from the left and up from the foot", () => {
    expect(placeOn(globe, { x: 200, y: 150 })).toEqual([0.5, 0.5]);
    expect(placeOn(globe, { x: 200, y: 150 - globe.radius })).toEqual([0.5, 1]);
  });

  test("a drag that leaves the globe stays at its rim", () => {
    expect(placeOn(globe, { x: 4000, y: 150 })).toEqual([1, 0.5]);
  });
});
