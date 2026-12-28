import { describe, expect, test } from "bun:test";
import { CAMERA_DISTANCE, COLUMNS, CRITICAL, HALF_ROWS, imageOf, MOST_SWEPT, spansWithin, tracePaths } from "./geodesic";

const table = tracePaths();
const row = (index: number) => table.subarray(index * COLUMNS, (index + 1) * COLUMNS);

describe("paths of light", () => {
  test("rays inside the critical one all fall in, and those outside all get away", () => {
    for (let index = 0; index < HALF_ROWS - 24; index++) expect(row(index).at(-1)).toBeGreaterThan(1);
    for (let index = HALF_ROWS + 24; index < HALF_ROWS * 2; index++) expect(row(index).at(-1)).toBeLessThan(0);
  });

  test("a ray's closest approach r satisfies b² = r³ / (r − 1)", () => {
    for (const index of [HALF_ROWS + 60, HALF_ROWS + 120, HALF_ROWS + 200]) {
      const impact = CRITICAL + (34 - CRITICAL) * ((index - HALF_ROWS) / (HALF_ROWS - 1)) ** 3;
      const nearest = 1 / Math.max(...row(index));
      expect(Math.sqrt(nearest ** 3 / (nearest - 1))).toBeCloseTo(impact, 2);
    }
  });

  test("a point in front of the hole is seen almost where it is", () => {
    const distance = 20;
    const swept = 0.6;
    const straight = (distance * Math.sin(swept)) / (CAMERA_DISTANCE - distance * Math.cos(swept));
    expect(imageOf(table, distance, swept) / straight).toBeCloseTo(1, 1);
  });

  test("a point behind the hole is pushed outward, by the Einstein ring when it is dead behind", () => {
    const distance = 20;
    const swept = 2.6;
    const straight = (distance * Math.sin(swept)) / (CAMERA_DISTANCE - distance * Math.cos(swept));
    expect(imageOf(table, distance, swept)).toBeGreaterThan(straight * 1.15);
    const ring = Math.sqrt((2 * distance) / (CAMERA_DISTANCE * (CAMERA_DISTANCE + distance)));
    expect(imageOf(table, distance, Math.PI) / ring).toBeWithin(1, 1.35);
  });

  test("the second image sits inside the first, just outside the shadow", () => {
    const shadow = CRITICAL / CAMERA_DISTANCE;
    for (const swept of [1.2, 2, 2.8]) {
      const second = imageOf(table, 21, 2 * Math.PI - swept);
      expect(second).toBeLessThan(imageOf(table, 21, swept));
      expect(second).toBeGreaterThan(shadow * 0.98);
    }
    expect(2 * Math.PI).toBeLessThan(MOST_SWEPT);
  });

  test("a ray is within a radius from where it crosses it going in to where it crosses back, or falls in", () => {
    const radius = 13.4;
    const spans = spansWithin(table, radius);
    const radiusAt = (index: number, swept: number) => {
      const column = (swept / MOST_SWEPT) * (COLUMNS - 1);
      const [before, after] = [row(index)[Math.floor(column)]!, row(index)[Math.ceil(column)]!];
      return 1 / (before + (after - before) * (column % 1));
    };
    for (const index of [HALF_ROWS - 200, HALF_ROWS - 60, HALF_ROWS + 60, HALF_ROWS + 120]) {
      const [enters, leaves] = [spans[index * 2]!, spans[index * 2 + 1]!];
      expect(leaves).toBeGreaterThan(enters);
      expect(radiusAt(index, enters)).toBeCloseTo(radius, 3);
      expect(radiusAt(index, leaves)).toBeCloseTo(index < HALF_ROWS ? 1 : radius, 3);
    }
    for (let index = 0; index < HALF_ROWS * 2; index++) expect(spans[index * 2 + 1]! - spans[index * 2]!).toBeWithin(0, MOST_SWEPT);
    const widest = HALF_ROWS * 2 - 1;
    expect(spans[widest * 2]).toBe(spans[widest * 2 + 1]!);
  });
});
