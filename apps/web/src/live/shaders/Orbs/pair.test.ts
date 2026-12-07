import { describe, expect, test } from "bun:test";
import { createPair, mergeOf, orbAtPoint, orbRadius, pairAtRest, placePair, radiusOf, reachOf, releaseOrb, showcasePoses, stepPair, type Hold, type Pair } from "./pair";

const WIDTH = 400;
const HEIGHT = 300;

function run(pair: Pair, seconds: number, hold: Hold | null = null) {
  for (let time = 0; time < seconds; time += 1 / 60) stepPair(pair, 1 / 60, WIDTH, HEIGHT, hold);
}

function drag(pair: Pair, index: 0 | 1, to: { x: number; y: number }, seconds: number) {
  const orb = pair.orbs[index];
  const from = { x: orb.x, y: orb.y };
  const frames = Math.round(seconds * 60);
  for (let frame = 1; frame <= frames; frame++) {
    const t = frame / frames;
    stepPair(pair, 1 / 60, WIDTH, HEIGHT, { index, target: { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t } });
  }
}

function spacing(pair: Pair) {
  const [a, b] = pair.orbs;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

describe("Orbs", () => {
  test("start apart and at rest", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    expect(pair.joined).toBe(false);
    expect(spacing(pair)).toBeGreaterThan(2.5 * 30);
    expect(pairAtRest(pair)).toBe(true);
  });

  test("dragging one into the other joins them into one swollen body that settles", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    drag(pair, 0, { x: pair.orbs[1].x - 62, y: pair.orbs[1].y }, 0.5);
    run(pair, 4);
    expect(pair.joined).toBe(true);
    expect(pair.bond).toBe(1);
    expect(mergeOf(pair)).toBeGreaterThan(0.95);
    expect(radiusOf(pair)).toBeGreaterThan(30);
    expect(pairAtRest(pair)).toBe(true);
  });

  test("a slow pull drags the other along; a quick one tears them apart", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    drag(pair, 0, { x: pair.orbs[1].x - 62, y: pair.orbs[1].y }, 0.5);
    run(pair, 4);
    const start = pair.orbs[1].x;
    drag(pair, 0, { x: pair.orbs[0].x - 40, y: pair.orbs[0].y }, 1.5);
    expect(pair.joined).toBe(true);
    expect(pair.orbs[1].x).toBeLessThan(start - 10);

    drag(pair, 0, { x: 40, y: 60 }, 0.25);
    run(pair, 4, { index: 0, target: { x: 40, y: 60 } });
    expect(pair.joined).toBe(false);
    expect(pair.bond).toBe(0);
    expect(spacing(pair)).toBeGreaterThan(2.8 * 30);
  });

  test("a thrown orb stays inside the card and comes to rest round", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    releaseOrb(pair.orbs[1], { x: 2600, y: -1200 });
    let inside = true;
    for (let time = 0; time < 8; time += 1 / 60) {
      stepPair(pair, 1 / 60, WIDTH, HEIGHT, null);
      for (const orb of pair.orbs) inside &&= orb.x >= 29 && orb.x <= WIDTH - 29 && orb.y >= 29 && orb.y <= HEIGHT - 29;
    }
    expect(inside).toBe(true);
    expect(pairAtRest(pair)).toBe(true);
  });

  test("a slow, uneven drag keeps an orb round, and pressing it into an edge just stops it there", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    const orb = pair.orbs[0];
    const target = { x: orb.x, y: orb.y };
    let widest = 0;
    for (let frame = 0; frame < 120; frame++) {
      target.x -= (frame % 3 === 0 ? 6 : 2);
      stepPair(pair, 1 / 60, WIDTH, HEIGHT, { index: 0, target: { ...target } });
      widest = Math.max(widest, Math.abs(orb.stretch));
    }
    expect(target.x).toBeLessThan(0);
    expect(orb.x).toBeCloseTo(30, 0);
    expect(widest).toBeLessThan(0.02);
  });

  test("dragged fast into a corner, a held orb squashes against it like a thrown one, then rounds out while still pressed", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    const orb = pair.orbs[1];
    const corner = { x: WIDTH + 40, y: -40 };
    let squash = 0;
    drag(pair, 1, corner, 0.12);
    for (let frame = 0; frame < 30; frame++) {
      stepPair(pair, 1 / 60, WIDTH, HEIGHT, { index: 1, target: corner });
      squash = Math.max(squash, Math.hypot(orb.wobbleX, orb.wobbleY));
    }
    expect(squash).toBeGreaterThan(0.12);
    for (let frame = 0; frame < 240; frame++) stepPair(pair, 1 / 60, WIDTH, HEIGHT, { index: 1, target: corner });
    expect(Math.abs(orb.stretch)).toBeLessThan(0.01);
    expect(orb.x).toBeCloseTo(WIDTH - 30, 0);
    expect(orb.y).toBeCloseTo(30, 0);
  });

  test("an orb squashed against a wall keeps its drawn edge on the wall", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    const orb = pair.orbs[1];
    const wall = { x: WIDTH + 60, y: orb.y };
    drag(pair, 1, wall, 0.12);
    let squash = 0;
    let furthest = 0;
    for (let frame = 0; frame < 60; frame++) {
      stepPair(pair, 1 / 60, WIDTH, HEIGHT, { index: 1, target: wall });
      const reach = reachOf(orb, 30).x;
      squash = Math.max(squash, 30 - reach);
      furthest = Math.max(furthest, Math.abs(WIDTH - reach - orb.x));
    }
    expect(squash).toBeGreaterThan(2);
    expect(furthest).toBeLessThan(1);
  });

  test("a joined pair pulled gently travels as one and settles without bouncing back", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    drag(pair, 0, { x: pair.orbs[1].x - 15, y: pair.orbs[1].y }, 0.5);
    run(pair, 4);
    const rest = spacing(pair);
    drag(pair, 0, { x: pair.orbs[0].x - 60, y: pair.orbs[0].y }, 0.4);
    let tightest = Infinity;
    for (let frame = 0; frame < 120; frame++) {
      stepPair(pair, 1 / 60, WIDTH, HEIGHT, { index: 0, target: { x: pair.orbs[0].x, y: pair.orbs[0].y } });
      tightest = Math.min(tightest, spacing(pair));
    }
    expect(pair.joined).toBe(true);
    expect(tightest).toBeGreaterThan(rest * 0.8);
  });

  test("joined along a wall, the swell between the orbs stays inside the card", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    const [a, b] = pair.orbs;
    Object.assign(pair, { joined: true, bond: 1 });
    Object.assign(a, { x: 180, y: 0 });
    Object.assign(b, { x: 200, y: 0 });
    placePair(pair, WIDTH, HEIGHT);
    expect(a.y).toBe(b.y);
    expect(a.y).toBeGreaterThan(radiusOf(pair) * 1.2);
  });

  test("a press picks the nearest orb under it", () => {
    const pair = createPair(WIDTH, HEIGHT, 30);
    const [a, b] = pair.orbs;
    expect(orbAtPoint(pair, { x: a.x + 5, y: a.y })).toBe(0);
    expect(orbAtPoint(pair, { x: b.x - 5, y: b.y + 5 })).toBe(1);
    expect(orbAtPoint(pair, { x: 2, y: 2 })).toBe(-1);
  });

  test("a hand holding both orbs merges them, then tears them apart to rest, even in a small tile", () => {
    for (const [width, height] of [[240, 240], [300, 300], [1100, 700]] as const) {
      const radius = orbRadius(width, height);
      const pair = createPair(width, height, radius);
      const poses = showcasePoses(pair, width, height);
      const carry = (to: readonly [{ x: number; y: number }, { x: number; y: number }]) => {
        const from = pair.orbs.map(orb => ({ x: orb.x, y: orb.y }));
        for (let frame = 1; frame <= 100; frame++) {
          const t = frame / 100;
          const holds: Hold[] = [0, 1].map(index => ({
            index: index as 0 | 1,
            target: { x: from[index]!.x + (to[index]!.x - from[index]!.x) * t, y: from[index]!.y + (to[index]!.y - from[index]!.y) * t },
          }));
          stepPair(pair, 1 / 60, width, height, holds);
        }
        for (let frame = 0; frame < 600 && stepPair(pair, 1 / 60, width, height, null); frame++);
      };
      carry(poses.together);
      expect(pair.joined).toBe(true);
      carry(poses.apart);
      expect(pair.joined).toBe(false);
      expect(pairAtRest(pair)).toBe(true);
    }
  });

  test("shrinking the canvas until both orbs clamp to one corner still lets them come to rest", () => {
    const pair = createPair(1200, 720, 84);
    pair.orbs[0].x = 900;
    pair.orbs[1].x = 1000;
    pair.radius = orbRadius(320, 320);
    placePair(pair, 320, 320);
    let frames = 0;
    while (stepPair(pair, 1 / 60, 320, 320, null) && frames < 600) frames++;
    expect(pairAtRest(pair)).toBe(true);
  });
});
