import { describe, expect, test } from "bun:test";
import { createCloth, indexOf, stepCloth } from "./cloth";
import { COLUMNS, ROWS } from "./weave";
import { DETAIL, fillSurface, STRIDE, SURFACE_COLUMNS, SURFACE_COUNT, surfaceIndices } from "./surface";

function crumpled() {
  const cloth = createCloth(900, 450, 450, 225, 0.2, 80);
  cloth.grip = { index: indexOf(10, 8), x: 500, y: 200, z: 120 };
  for (let frame = 0; frame < 40; frame++) stepCloth(cloth, 1 / 60);
  return cloth;
}

describe("Blanket surface", () => {
  test("the smooth surface passes through every simulated point", () => {
    const cloth = crumpled();
    const vertices = new Float32Array(SURFACE_COUNT * STRIDE);
    fillSurface(cloth, vertices);
    for (const [column, row] of [[0, 0], [5, 7], [COLUMNS - 1, ROWS - 1], [17, 12]] as const) {
      const out = (row * DETAIL * SURFACE_COLUMNS + column * DETAIL) * STRIDE;
      const source = indexOf(column, row) * 3;
      for (let axis = 0; axis < 3; axis++) expect(vertices[out + axis]!).toBeCloseTo(cloth.position[source + axis]!, 3);
    }
  });

  test("every vertex gets a unit normal and indices stay inside the mesh", () => {
    const vertices = new Float32Array(SURFACE_COUNT * STRIDE);
    fillSurface(crumpled(), vertices);
    for (let index = 0; index < SURFACE_COUNT; index++) {
      const out = index * STRIDE;
      expect(Math.hypot(vertices[out + 3]!, vertices[out + 4]!, vertices[out + 5]!)).toBeCloseTo(1, 4);
    }
    expect(Math.max(...surfaceIndices())).toBe(SURFACE_COUNT - 1);
  });
});
