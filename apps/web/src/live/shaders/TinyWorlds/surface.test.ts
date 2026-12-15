import { expect, test } from "bun:test";
import { carving, rod, slab } from "./craft";
import { Mesh, STRIDE, type XYZ } from "./mesh";
import { loungeLight } from "./loungeLight";

const models = await Promise.all(
  Array.from(new Bun.Glob("carvings/*.ts").scanSync(import.meta.dir), async file => {
    const module: Record<string, string> = await import(`./${file}`);
    return Object.values(module)[0]!;
  }),
);

function normal(code: number): XYZ {
  return [((code & 255) - 128) / 127, (((code >> 8) & 255) - 128) / 127, ((code >> 16) - 128) / 127];
}

test("placement rotates corner normals without translating them or rounding adjacent hard edges", () => {
  const m = new Mesh(2);
  const front: XYZ = [0, 0, 1];
  const tri: [XYZ, XYZ, XYZ] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ];
  m.place(14, 9, Math.PI / 2, 24);
  m.face(0, ...tri, undefined, [front, front, front]);
  m.face(0, ...tri);
  expect(normal(m.vertices()[7]!)).toEqual([1, 0, 0]);
  expect(m.vertices()[3 * STRIDE + 7]).toBe(0);
});

test("every baked corner carries a unit normal through decoding and transformation", () => {
  const m = new Mesh(2200);
  for (const asset of models) {
    m.clear();
    m.place(0, 0, 0.43, 0, 0.76, 0.26);
    carving(m, asset, 0, 1);
    const points = m.vertices();
    expect(points.length).toBeGreaterThan(0);
    let worst = 0;
    for (let i = 7; i < points.length; i += STRIDE)
      worst = Math.max(worst, Math.abs(1 - Math.hypot(...normal(points[i]!))));
    expect(worst).toBeLessThan(0.008);
  }
});

test("rolled edges retain a planar cap and intermediate slopes, including on thin slabs", () => {
  const m = new Mesh(300);
  slab(m, 0, 1, 0, 3, 0.08, 2, 0.22, 0);
  const v = m.vertices();
  const slopes = new Set<number>();
  for (let i = 0; i < v.length; i += STRIDE) {
    expect(v[i + 1]!).toBeGreaterThanOrEqual(1);
    expect(v[i + 1]!).toBeLessThan(1.081);
    const packed = v[i + 7]!;
    if (packed) slopes.add(normal(packed)[1]);
  }
  expect(slopes.size).toBeGreaterThanOrEqual(5);
  m.clear();
  rod(m, [0, 0, 0], [1, 2, 3], 0, 0, 0.15, 12);
  expect(m.vertices().every(Number.isFinite)).toBe(true);
});

test("the room bake has separate contact and directional visibility channels", () => {
  const { width, height, pixels } = loungeLight;
  const data = atob(pixels);
  expect(data.length).toBe(width * height * 2);
  const ao = new Set<number>(),
    light = new Set<number>();
  for (let i = 0; i < data.length; i += 2) {
    ao.add(data.charCodeAt(i));
    light.add(data.charCodeAt(i + 1));
  }
  expect(ao.size).toBeGreaterThan(50);
  expect(light.has(0) && light.has(255)).toBe(true);
  expect(light.size).toBeGreaterThan(2);
});
