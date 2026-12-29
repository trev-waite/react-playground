import { expect, test } from "bun:test";
import { afloat, DENSITY, float, HALF, nudge, rowsOf, wayToBox, wayToShape, type Body } from "./floating";
import { carve, STRIDE, wrap, type Mesh } from "./mesh";
import { createSea } from "./sea";
import { distanceAt, growBerg, REACH, slopeAt, split } from "./shape";

function finish<T>(work: Generator<undefined, T, undefined>): T {
  let next = work.next();
  while (!next.done) next = work.next();
  return next.value;
}

const run = (body: Body, seconds: number) => {
  for (let time = 0; time < seconds; time += 1 / 30) float(body, 1 / 30);
};
/** How far apart, in degrees, two ways up are. */
const tipped = (body: Body, up: readonly [number, number, number]) => (Math.acos(Math.min(1, wayToBox(body, up)[1])) * 180) / Math.PI;

const whole = finish(growBerg(37));
const settled = () => {
  const body = afloat(whole);
  run(body, 40);
  body.speed = [0, 0, 0];
  body.spin = [0, 0, 0];
  return body;
};

test("the same seed grows the same berg, and its grid knows inside from out", () => {
  expect(finish(growBerg(37)).grid).toEqual(whole.grid);
  expect(distanceAt(whole, ...whole.center)).toBeLessThan(-0.8);
  expect(distanceAt(whole, 3.4, 3.4, 3.4)).toBeGreaterThan(1);
  const out = slopeAt(whole, whole.center[0], whole.center[1] - 1.4, whole.center[2]);
  expect(Math.hypot(...out)).toBeCloseTo(1, 6);
  expect(out[1]).toBeLessThan(-0.5);
});

test("a berg floats with as much under water as ice weighs against the sea", () => {
  const body = settled();
  float(body, 1 / 30);
  expect(body.under).toBeCloseTo(DENSITY, 2);
});

test("in balance it stays as it is, and tipped it rolls back", () => {
  const body = settled();
  const up = wayToShape(body, [0, 1, 0]);
  run(body, 20);
  expect(tipped(body, up)).toBeLessThan(1.5);
  body.spin = [0.5, 0, 0];
  run(body, 1);
  expect(tipped(body, up)).toBeGreaterThan(5);
  run(body, 60);
  expect(tipped(body, up)).toBeLessThan(3);
});

test("a break shares out all the ice, and what is left rolls to a new balance", () => {
  const body = settled();
  const up = wayToShape(body, [0, 1, 0]);
  const parts = finish(split(whole, wayToShape(body, [-1, 0.15, 0]), 0.14, 5))!;
  expect(parts.piece.volume / whole.volume).toBeCloseTo(0.14, 1);
  expect((parts.piece.volume + parts.rest.volume) / whole.volume).toBeCloseTo(1, 2);
  const rest = { ...body, shape: parts.rest };
  run(rest, 40);
  expect(tipped(rest, up)).toBeGreaterThan(8);
  float(rest, 1 / 30);
  expect(rest.under).toBeCloseTo(DENSITY, 2);
});

test("a sliver too thin to weigh is not broken off", () => {
  expect(finish(split(whole, [0, 1, 0], 0.0005, 1))).toBeNull();
});

test("ice pushed into other ice is pushed out again, the lighter one more", () => {
  const large = settled();
  const parts = finish(split(whole, wayToShape(large, [-1, 0.15, 0]), 0.14, 5))!;
  const small = { ...large, shape: parts.piece, place: [large.place[0] - 1.2, large.place[1], large.place[2]] as [number, number, number], speed: [0, 0, 0] as [number, number, number], spin: [0, 0, 0] as [number, number, number] };
  nudge(small, large, 1 / 60);
  expect(small.speed[0]).toBeLessThan(0);
  expect(large.speed[0]).toBeGreaterThan(0);
  expect(Math.abs(large.speed[0])).toBeLessThan(Math.abs(small.speed[0]) / 3);
});

test("a turn's rows are all one long and square to each other", () => {
  const body = settled();
  const [a, b, c] = rowsOf(body.turn);
  for (const row of [a, b, c]) expect(Math.hypot(...row)).toBeCloseTo(1, 9);
  expect(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]).toBeCloseTo(0, 9);
});

test("waves cross the sea, then leave through its sides", () => {
  const sea = createSea(HALF);
  for (let i = 0; i < 20; i++) sea.stir(0, 0, 0, -2, 0, 1 / 60);
  const most = () => {
    let high = 0;
    for (let x = -4; x <= 4; x += 0.5) for (let z = -4; z <= 4; z += 0.5) high = Math.max(high, Math.abs(sea.heightAt(x, z)));
    return high;
  };
  sea.advance(0.2);
  const first = most();
  expect(first).toBeGreaterThan(0.005);
  expect(Math.abs(sea.heightAt(3.6, 0))).toBeLessThan(first * 0.01);
  let arrived = 0;
  for (let i = 0; i < 150; i++) {
    sea.advance(1 / 30);
    arrived = Math.max(arrived, Math.abs(sea.heightAt(3.6, 0)));
  }
  expect(arrived).toBeGreaterThan(first * 0.02);
  sea.advance(12);
  expect(most()).toBeLessThan(first * 0.02);
});

/** The room inside a skin, which comes out below zero if its triangles face in, and how many of its sides have no neighbour running the other way. */
function inside({ corners, triangles }: Mesh) {
  const places = new Int16Array(corners);
  const at = (corner: number) => [0, 1, 2].map(axis => (places[(corner * STRIDE) / 2 + axis]! / 32767) * REACH) as [number, number, number];
  const sides = new Map<string, number>();
  let volume = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const [i0, i1, i2] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
    const [a, b, c] = [at(i0), at(i1), at(i2)];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (const [from, to] of [[i0, i1], [i1, i2], [i2, i0]] as const) {
      const way = from < to ? 1 : -1;
      const side = from < to ? `${from} ${to}` : `${to} ${from}`;
      sides.set(side, (sides.get(side) ?? 0) + way);
    }
  }
  return { volume, open: [...sides.values()].filter(sum => sum !== 0).length };
}

test("the skin is closed, faces out, and holds as much ice as was weighed, before a break and after", () => {
  const crust = finish(carve(whole, [0, 1, 0, 0.3]));
  const parts = finish(split(whole, [-1, 0, 0], 0.14, 5))!;
  const [all, rest, piece] = [whole, parts.rest, parts.piece].map(shape => ({ ...inside(finish(wrap(shape, crust))), weighed: shape.volume })) as [ReturnType<typeof inside> & { weighed: number }, ReturnType<typeof inside> & { weighed: number }, ReturnType<typeof inside> & { weighed: number }];
  for (const { volume, open, weighed } of [all, rest, piece]) {
    expect(open).toBe(0);
    expect(Math.abs(volume / weighed - 1)).toBeLessThan(0.08);
  }
  expect((rest.volume + piece.volume) / all.volume).toBeCloseTo(1, 2);
});
