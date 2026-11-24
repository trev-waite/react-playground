import { expect, test } from "bun:test";
import { fractureCells, fractureEdges, SHARDS_PER_BREAK, type Point } from "./voronoi";

function area(vertices: Point[]) {
  return Math.abs(vertices.reduce((sum, p, i) => {
    const q = vertices[(i + 1) % vertices.length]!;
    return sum + p.x * q.y - p.y * q.x;
  }, 0)) / 2;
}

test("clips a deterministic tiling at desktop and phone widths across the whole notice", () => {
  for (const width of [290, 352]) {
    const height = 128;
    for (let i = 0; i <= 24; i++) {
      const impact = { x: width * i / 24, y: height * (1 - i / 24) };
      const size = { width, height };
      const cells = fractureCells(size, impact, i);
      expect(cells).toEqual(fractureCells(size, impact, i));
      expect(cells).toHaveLength(SHARDS_PER_BREAK);
      expect(cells.every(cell => area(cell.vertices) > 0)).toBe(true);
      const coverage = cells.reduce((sum, cell) => sum + area(cell.vertices), 0);
      expect(Math.abs(coverage / (width * height) - 1)).toBeLessThan(0.005);
      for (const { vertices, site } of cells) {
        for (const point of vertices) {
          const distance = Math.hypot(point.x - site.x, point.y - site.y);
          expect(cells.every(cell => Math.hypot(point.x - cell.site.x, point.y - cell.site.y) >= distance - 1e-7)).toBe(true);
        }
      }
    }
  }
});

test("packs smaller pieces close to the impact and traces interior fracture edges", () => {
  const size = { width: 352, height: 128 };
  const impact = { x: 71, y: 77 };
  let nearArea = 0;
  let farArea = 0;
  for (let seed = 0; seed < 48; seed++) {
    const ordered = fractureCells(size, impact, seed).sort((a, b) =>
      Math.hypot(a.site.x - impact.x, a.site.y - impact.y) - Math.hypot(b.site.x - impact.x, b.site.y - impact.y));
    nearArea += ordered.slice(0, 6).reduce((sum, cell) => sum + area(cell.vertices), 0);
    farArea += ordered.slice(-6).reduce((sum, cell) => sum + area(cell.vertices), 0);
    const edges = fractureEdges(size, impact, seed);
    expect(edges.length).toBeGreaterThan(20);
    for (const { from, to, distance } of edges) {
      expect(Math.hypot(to.x - impact.x, to.y - impact.y)).toBeGreaterThanOrEqual(distance);
      expect((from.x === to.x && (from.x === 0 || from.x === size.width)) ||
        (from.y === to.y && (from.y === 0 || from.y === size.height))).toBe(false);
    }
  }
  expect(nearArea).toBeLessThan(0.65 * farArea);
});
