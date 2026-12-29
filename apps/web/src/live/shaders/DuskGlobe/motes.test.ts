import { expect, test } from "bun:test";
import { GLASS, LEVEL } from "./view";
import { MOTES, scatter } from "./motes";
import { heightAt } from "./space";

test("every mote starts at its own height, in the air of the ball", () => {
  const motes = scatter();
  for (let index = 0; index < MOTES; index += 97) {
    const [x, y, z, home] = motes.subarray(index * 4, index * 4 + 4) as unknown as [number, number, number, number];
    expect(Math.hypot(x, y, z)).toBeLessThan(GLASS.inner);
    expect(y).toBeGreaterThan(LEVEL);
    expect(home % 1).toBeCloseTo(heightAt(y), 3);
  }
});
