import { describe, expect, test } from "bun:test";
import { SKY_SHADES, skyAt, skyRamp } from "./sky";

function hex(color: readonly number[]) {
  return `#${color.map(value => Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0")).join("")}`;
}

describe("The dusk sky", () => {
  test("shows the photograph's own colors at the heights they were measured", () => {
    expect(hex(skyAt(0))).toBe("#7d7176");
    expect(hex(skyAt(0.094))).toBe("#e7a181");
    expect(hex(skyAt(0.283))).toBe("#ebd3b5");
    expect(hex(skyAt(1))).toBe("#95a6bc");
  });

  test("holds its end colors past the horizon and the top", () => {
    expect(skyAt(-1)).toEqual(skyAt(0));
    expect(skyAt(2)).toEqual(skyAt(1));
  });

  test("runs from shade to shade with no visible step", () => {
    const ramp = skyRamp();
    expect(ramp).toHaveLength(SKY_SHADES * 4);
    let widest = 0;
    for (let index = 4; index < ramp.length; index++) widest = Math.max(widest, Math.abs(ramp[index]! - ramp[index - 4]!));
    expect(widest).toBeLessThan(0.04);
  });
});
