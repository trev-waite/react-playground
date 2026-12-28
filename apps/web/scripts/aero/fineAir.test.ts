import { expect, test } from "bun:test";
import { fieldRide, velocityRange } from "../../src/live/shaders/F1Aero/carField";
import type { V } from "../../src/live/shaders/F1Aero/maths";
import { pack, tunnel } from "./bodyField";
import { rearSpans } from "./endplateAir";
import { boxOver, potentialFlow, rasterize } from "./fineAir";
import { wallLayer } from "./wallLayer";

const radius = 0.3,
  height = 1.2;
function ball() {
  const vertices: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= 48; i++)
    for (let j = 0; j <= 96; j++) {
      const a = (Math.PI * i) / 48,
        b = (Math.PI * j) / 48;
      const x = radius * Math.cos(a),
        y = radius * Math.sin(a) * Math.cos(b),
        z = radius * Math.sin(a) * Math.sin(b);
      vertices.push(x, y + height - fieldRide / 1000, z, 0, 0, 0, 0, 0, 0, 1);
      const p = i * 97 + j;
      if (i < 48 && j < 96) indices.push(p, p + 1, p + 97, p + 1, p + 98, p + 97);
    }
  return { vertices, indices };
}

test("the fine solver finds the flow past a ball, closer as its cells shrink, and closer still in a box nested inside", () => {
  const exact = (x: number, y: number, z: number): V => {
    const r = Math.hypot(x, y, z),
      k = radius ** 3 / (2 * r ** 3);
    return [1 + k - (3 * k * x * x) / r ** 2, (-3 * k * x * y) / r ** 2, (-3 * k * x * z) / r ** 2];
  };
  const miss = (flow: ReturnType<typeof potentialFlow>) => {
    let sum = 0,
      count = 0;
    for (const off of [1.15, 1.3])
      for (let i = 1; i < 12; i++)
        for (let j = 0; j < 8; j++) {
          const a = (Math.PI * i) / 12,
            b = (Math.PI * (j + 0.5)) / 8,
            r = off * radius;
          const at: V = [r * Math.cos(a), r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b)];
          const v = flow.velocity(at[0], at[1] + height, at[2])!,
            truth = exact(...at);
          sum += v.reduce((all, c, axis) => all + (c - truth[axis]!) ** 2, 0);
          count++;
        }
    return Math.sqrt(sum / count);
  };
  const parts = [ball()];
  const past = (x: number, y: number, z: number) => {
    const r = Math.hypot(x, y - height, z);
    return -x * (1 + radius ** 3 / (2 * r ** 3));
  };
  const solve = (h: number) => potentialFlow(rasterize(parts, boxOver([[-1.2, 1.2], [0, 2.4], [0, 1.2]], [h, h, h]), 2, 2 * h), past);
  const [coarse, fine] = [solve(0.06), solve(0.03)];
  const nested = potentialFlow(rasterize(parts, boxOver([[-0.48, 0.48], [height - 0.48, height + 0.48], [0, 0.48]], [0.015, 0.015, 0.015]), 2, 0.03), fine.potential);
  expect(fine.solved.moved).toBeLessThan(0.004);
  expect(miss(coarse)).toBeLessThan(0.12);
  expect(miss(fine)).toBeLessThan(0.7 * miss(coarse));
  expect(miss(nested)).toBeLessThan(0.7 * miss(fine));
}, 60_000);

test("air along a wall of shallow swells speeds up over their crests as thin aerofoil theory has it", () => {
  // Past a wall z = a cos(kx) the potential is x + a sin(kx) exp(-kz) while ak is small, so a crest gains ak.
  const swell = 0.002,
    k = (2 * Math.PI) / 0.12;
  const size = [97, 9] as const,
    step = [0.005, 0.01] as const;
  const face = Float64Array.from({ length: size[0] * size[1] }, (_, q) => swell * Math.cos(k * (q % size[0]) * step[0]));
  const at = wallLayer({ size, start: [0, 0], step, face, away: [0, 0.003, 0.0065, 0.0105, 0.0155, 0.022, 0.03, 0.039, 0.05] })(
    (x, _, z) => -(x + swell * Math.sin(k * x) * Math.exp(-k * z)),
  );
  // Four crests and the hollows between them, away from the ends.
  for (const [i, sign] of [[24, 1], [48, 1], [36, -1], [60, -1]] as const) {
    const gain = (at(i - 1, 4, 0)![0] + at(i, 4, 0)![0]) / 2 - 1;
    expect(sign * gain).toBeGreaterThan(0.8 * swell * k);
    expect(sign * gain).toBeLessThan(1.2 * swell * k);
  }
  expect(at(48, 4, 0.045)![0] - 1).toBeLessThan(0.2 * swell * k);
});

test("an empty road keeps its even wind through the car's tunnel and the box nested at its back", () => {
  const whole = potentialFlow(rasterize([], boxOver(tunnel, [0.072, 0.044, 0.056]), 2, 0.1), x => -x);
  const rear = potentialFlow(rasterize([], boxOver(rearSpans, [0.072, 0.044, 0.056]), 2, 0.1), whole.potential);
  for (const x of [-1.4, 0.2, 0.7, 2.3]) for (const y of [0.1, 0.6, 1.4]) expect(rear.velocity(x, y, 0.55)![0]).toBeCloseTo(1, 2);
  expect(() => whole.potential(tunnel[0][1] + 0.1, 0.6, 0.55)).toThrow("outside the box");
});

test("packing a velocity rounds to the nearest kept level, and refuses one that is not a number", () => {
  const level = velocityRange[1] / 511.5;
  let sum = 0;
  for (let i = 0; i < 1000; i++) {
    const v = -1 + 0.003 * i,
      back = velocityRange[0] + ((pack([v, 0, 0], 3) & 1023) / 1023) * velocityRange[1];
    expect(Math.abs(back - v)).toBeLessThan(0.501 * level);
    sum += back - v;
  }
  expect(Math.abs(sum / 1000)).toBeLessThan(0.03 * level);
  expect(() => pack([1, NaN, 0], 3)).toThrow("not a number");
});

test("a side is a wall where the air beyond has no potential", () => {
  const flow = potentialFlow(rasterize([], boxOver([[0, 1], [0, 1], [0, 1]], [0.05, 0.05, 0.05]), 2, 0.1), (x, y) => (x > 0.99 && y < 0.5 ? null : -x));
  expect(Math.abs(flow.velocity(0.975, 0.2, 0.5)![0])).toBeLessThan(0.3);
  expect(flow.velocity(0.3, 0.8, 0.5)![0]).toBeGreaterThan(0.7);
});

test("a solve that cannot settle throws", () => {
  expect(() => potentialFlow(rasterize([], boxOver([[0, 1], [0, 1], [0, 1]], [0.1, 0.1, 0.1]), 2, 0.2), x => (x > 0.99 ? NaN : -x))).toThrow("did not settle");
  const face = new Float64Array(25);
  const layer = wallLayer({ size: [5, 5], start: [0, 0], step: [0.01, 0.01], face, away: [0, 0.01, 0.02] });
  expect(() => layer(() => NaN)).toThrow("did not settle");
});

test("air shut in rooms behind single-cell doors settles at the potential of the air outside its door", () => {
  // Rooms of 7 × 7 × 7 cells behind walls one cell thick, so every coarser grid has cells that straddle a wall.
  const cells = 40,
    air = new Uint8Array(cells ** 3).fill(1);
  const wall = (c: number) => c % 8 === 4;
  const at = (i: number, j: number, k: number) => i + cells * (j + cells * k);
  const roomed = (c: number) => c >= 4 && c <= 36;
  for (let k = 0; k < cells; k++)
    for (let j = 4; j <= 36; j++)
      for (let i = 4; i <= 36; i++) if (roomed(k) && (wall(i) || wall(j) || wall(k))) air[at(i, j, k)] = 0;
  // A door from the top of each upper room, and from each lower room into the one above.
  for (const i of [9, 17, 25, 33]) for (const k of [9, 17, 25, 33]) for (const j of [12, 20, 28, 36]) air[at(i, j, k)] = 1;
  const h = 0.025;
  const flow = potentialFlow({ box: { dims: [cells, cells, cells], spacing: [h, h, h], start: [0, 0, 0] }, split: 1, air }, x => -x);
  // Coarse cells that mixed the air of two rooms would need 43.
  expect(flow.solved.rounds).toBeLessThan(30);
  for (const i of [9, 17, 25, 33]) {
    const outside = flow.potential((i + 0.5) * h, 37.5 * h, 17.5 * h)!;
    for (const j of [8, 16, 24, 32]) expect(flow.potential((i + 0.5) * h, (j + 0.5) * h, 17.5 * h)!).toBeCloseTo(outside, 4);
  }
});
