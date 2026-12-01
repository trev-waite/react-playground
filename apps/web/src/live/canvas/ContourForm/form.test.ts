import { describe, expect, test } from "bun:test";
import { POINTS, project, pulseAt, radiusAt, reachToward, SLICES, sliceHeight } from "./form";

const pose = { yaw: 0.6, pitch: 0.44, time: 3, pulse: 2, swell: 0 };

function projected(overrides: Partial<typeof pose> = {}) {
  const screen = new Float32Array(SLICES * POINTS * 2);
  const visible = new Uint8Array(SLICES * POINTS);
  project({ ...pose, ...overrides }, screen, visible);
  return { screen, visible };
}

describe("contour form", () => {
  test("slices run evenly from the base to the crown without reaching the poles", () => {
    expect(sliceHeight(0)).toBeCloseTo(-0.96, 9);
    expect(sliceHeight(SLICES - 1)).toBeCloseTo(0.96, 9);
    for (let slice = 1; slice < SLICES; slice++) expect(sliceHeight(slice)).toBeGreaterThan(sliceHeight(slice - 1));
  });

  test("the outline stays a solid, never folding through itself, and narrows toward the ends", () => {
    for (let slice = 0; slice < SLICES; slice++) {
      for (let point = 0; point < POINTS; point++) {
        expect(radiusAt((point / POINTS) * Math.PI * 2, sliceHeight(slice), 7.3)).toBeGreaterThan(0);
      }
    }
    expect(radiusAt(0, 0.96, 0)).toBeLessThan(radiusAt(0, 0, 0));
  });

  test("the fast outline in a projection matches the outline the form is defined by", () => {
    const visible = new Uint8Array(SLICES * POINTS);
    const screen = new Float32Array(SLICES * POINTS * 2);
    project({ yaw: 0, pitch: 0.000001, time: 2.5, pulse: 2, swell: 0 }, screen, visible);
    const slice = 20;
    const point = 17;
    const expected = radiusAt((point / POINTS) * Math.PI * 2, sliceHeight(slice), 2.5) * Math.cos((point / POINTS) * Math.PI * 2) * 1.08;
    const perspective = 4.2 / (4.2 - Math.sin((point / POINTS) * Math.PI * 2) * radiusAt((point / POINTS) * Math.PI * 2, sliceHeight(slice), 2.5));
    expect(screen[(slice * POINTS + point) * 2]!).toBeCloseTo(expected * perspective, 4);
  });

  test("a pulse swells only the slices near it and leaves the rest alone", () => {
    expect(pulseAt(0.2, 0.2, 1)).toBeCloseTo(1.16, 9);
    expect(pulseAt(0.9, 0.2, 1)).toBeCloseTo(1, 6);
    expect(pulseAt(0.2, 0.2, 0)).toBe(1);
  });

  test("tilted toward the viewer, the crown sits above the base and the form fits its frame", () => {
    const { screen } = projected();
    expect(screen[(SLICES - 1) * POINTS * 2 + 1]!).toBeLessThan(screen[1]!);
    for (const value of screen) expect(Math.abs(value)).toBeLessThan(1.66);
  });

  test("at full swell, turned and tipped any way, the silhouette stays within the reach the stage fits it to", () => {
    let widest = 0;
    for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.4) {
      for (let pitch = -Math.PI; pitch < Math.PI; pitch += 0.4) {
        for (const pulse of [0.4, -0.4]) {
          const { screen } = projected({ yaw, pitch, time: 11, pulse, swell: 1 });
          for (const value of screen) widest = Math.max(widest, Math.abs(value));
        }
      }
    }
    expect(widest).toBeLessThan(1.66);
  });

  test("seen from below, the base is drawn whole and the slices above hide their undersides", () => {
    const { visible } = projected({ yaw: 0, pitch: -0.5 });
    expect(visible.subarray(0, POINTS).every(Boolean)).toBe(true);
    const middle = Math.floor(SLICES / 2) * POINTS;
    expect(visible[middle + (POINTS * 3) / 4]).toBe(0);
    expect(visible[middle + POINTS / 4]).toBe(1);
  });

  test("edge on, every slice still projects and nothing is lost to a divide by zero", () => {
    const { screen } = projected({ yaw: 0.3, pitch: 0 });
    for (const value of screen) expect(Number.isFinite(value)).toBe(true);
  });

  test("the crown is drawn whole, a lower slice hides its back and keeps its front", () => {
    const { visible } = projected({ yaw: 0 });
    expect(visible.subarray((SLICES - 1) * POINTS).every(Boolean)).toBe(true);
    const middle = Math.floor(SLICES / 2) * POINTS;
    expect(visible[middle + (POINTS * 3) / 4]).toBe(0);
    expect(visible[middle + POINTS / 4]).toBe(1);
  });

  test("a touch reaches as far as the drawn contours do in its direction, so the outer rings can be grabbed", () => {
    const { screen } = projected();
    for (let angle = -Math.PI; angle < Math.PI; angle += 0.5) {
      const reach = reachToward(screen, angle);
      expect(reach).toBeGreaterThan(0.3);
      let farthest = 0;
      for (let at = 0; at < screen.length; at += 2) {
        let gap = Math.abs(Math.atan2(screen[at + 1]!, screen[at]!) - angle);
        if (gap > Math.PI) gap = Math.PI * 2 - gap;
        if (gap < 0.05) farthest = Math.max(farthest, Math.hypot(screen[at]!, screen[at + 1]!));
      }
      expect(reach).toBeGreaterThanOrEqual(farthest);
    }
  });
});
