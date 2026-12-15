import { expect, test } from "bun:test";
import { Mesh, STRIDE } from "./mesh";
import { bank, bend, crossing, lip, pool, trailDistance, valley, waterLevel } from "./valley";

test("both bridge thresholds meet level ground across the full deck and lead onto the trail", () => {
  const { ground } = valley();
  const { x, z, halfSpan, halfWidth, level } = crossing;
  for (const side of [-1, 1]) {
    const end = x + side * halfSpan;
    for (let i = -10; i <= 10; i++) {
      const at = z + halfWidth * i / 10;
      expect(side * (end - bank(at, side))).toBeGreaterThan(0.9);
      for (const distance of [0, 0.19, 0.38]) {
        expect(ground(end + side * distance, at)).toBeCloseTo(level, 2);
      }
    }
    expect(trailDistance(end + side, z)).toBeLessThan(0.1);
  }
});

test("terrain placement follows the drawn triangles, including the split edges of the trail", () => {
  const { ground, draw } = valley();
  const mesh = new Mesh(12000);
  draw(mesh, () => 0.5);
  const vertices = mesh.vertices();
  let count = 0, maxError = 0;
  for (let i = 0; i < vertices.length; i += 3 * STRIDE) {
    const center = (offset: number) => (vertices[i + offset]! + vertices[i + STRIDE + offset]! + vertices[i + 2 * STRIDE + offset]!) / 3;
    const x = center(0), y = center(1), z = center(2);
    const side = x < bend(z) ? -1 : 1;
    if (Math.abs(x) >= 14 || Math.abs(z) >= 12 || y < 0 || side * (x - bank(z, side)) < 0.08) continue;
    maxError = Math.max(maxError, Math.abs(y - ground(x, z)));
    count++;
  }
  expect(count).toBeGreaterThan(8000);
  expect(maxError).toBeLessThan(0.0001);
});

test("water runs downhill from the upper channel through the falls into the pool", () => {
  expect(waterLevel(lip)).toBeGreaterThan(waterLevel(pool));
  let previous = waterLevel(-12);
  for (let i = 1; i <= 240; i++) {
    const z = -12 + 0.1 * i;
    const level = waterLevel(z);
    expect(level).toBeLessThanOrEqual(previous);
    expect(previous - level).toBeLessThan(0.7);
    expect(bank(z, 1)).toBeGreaterThan(bank(z, -1));
    previous = level;
  }
});
