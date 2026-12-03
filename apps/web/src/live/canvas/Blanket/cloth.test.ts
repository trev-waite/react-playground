import { describe, expect, test } from "bun:test";
import { createCloth, indexOf, nearestPoint, pushCloth, refitCloth, slideCloth, stepCloth } from "./cloth";
import { COLUMNS, COUNT, ROWS } from "./weave";

const WIDTH = 900;
const HEIGHT = 450;

function settle(cloth: ReturnType<typeof createCloth>, seconds: number) {
  let moving = true;
  for (let time = 0; time < seconds; time += 1 / 60) moving = stepCloth(cloth, 1 / 60);
  return moving;
}

function edgeLength(cloth: ReturnType<typeof createCloth>, a: number, b: number) {
  const p = cloth.position;
  return Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!);
}

function closestUnwoven(cloth: ReturnType<typeof createCloth>) {
  let closest = Infinity;
  for (let a = 0; a < COUNT; a++) {
    for (let b = a + 1; b < COUNT; b++) {
      if (Math.abs((a % COLUMNS) - (b % COLUMNS)) <= 1 && Math.abs(Math.floor(a / COLUMNS) - Math.floor(b / COLUMNS)) <= 1) continue;
      closest = Math.min(closest, edgeLength(cloth, a, b));
    }
  }
  return closest;
}

function longestLink(cloth: ReturnType<typeof createCloth>) {
  let longest = 0;
  for (let index = 0; index < COUNT; index++) {
    if (index % COLUMNS < COLUMNS - 1) longest = Math.max(longest, edgeLength(cloth, index, index + 1));
    if (index + COLUMNS < COUNT) longest = Math.max(longest, edgeLength(cloth, index, index + COLUMNS));
  }
  return longest;
}

/** How many weave links pass through a triangle of the sheet they aren't part of. */
function crossings(cloth: ReturnType<typeof createCloth>) {
  const p = cloth.position;
  const cell = cloth.spacing * 2;
  const cells = new Map<number, [number, number, number][]>();
  const cellsOver = (points: number[]) => {
    const xs = points.map(point => Math.floor(p[point * 3]! / cell));
    const ys = points.map(point => Math.floor(p[point * 3 + 1]! / cell));
    const keys: number[] = [];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) for (let y = Math.min(...ys); y <= Math.max(...ys); y++) keys.push(y * 1000 + x);
    return keys;
  };
  const links: [number, number][] = [];
  for (let index = 0; index < COUNT; index++) {
    const inRow = index % COLUMNS < COLUMNS - 1;
    const above = index + COLUMNS < COUNT;
    if (inRow) links.push([index, index + 1]);
    if (above) links.push([index, index + COLUMNS]);
    if (!inRow || !above) continue;
    const triangles: [number, number, number][] = [[index, index + 1, index + COLUMNS + 1], [index, index + COLUMNS + 1, index + COLUMNS]];
    for (const triangle of triangles) {
      for (const key of cellsOver(triangle)) {
        const inCell = cells.get(key);
        if (inCell) inCell.push(triangle);
        else cells.set(key, [triangle]);
      }
    }
  }
  const side = (a: number, b: number, c: number, d: number) => {
    const from = (point: number) => [p[point * 3]! - p[a * 3]!, p[point * 3 + 1]! - p[a * 3 + 1]!, p[point * 3 + 2]! - p[a * 3 + 2]!] as const;
    const [bx, by, bz] = from(b);
    const [cx, cy, cz] = from(c);
    const [dx, dy, dz] = from(d);
    return Math.sign(bx * (cy * dz - cz * dy) - by * (cx * dz - cz * dx) + bz * (cx * dy - cy * dx));
  };
  let count = 0;
  for (const [a, b] of links) {
    const near = new Set(cellsOver([a, b]).flatMap(key => cells.get(key) ?? []));
    for (const [i, j, k] of near) {
      if ([i, j, k].includes(a) || [i, j, k].includes(b)) continue;
      const turn = side(a, b, i, j);
      if (turn !== 0 && turn === side(a, b, j, k) && turn === side(a, b, k, i) && side(i, j, k, a) * side(i, j, k, b) < 0) count++;
    }
  }
  return count;
}

describe("Blanket cloth", () => {
  test("dropped, it falls to the floor, keeps its weave, and comes to rest", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 60);
    expect(settle(cloth, 6)).toBe(false);
    let highest = 0;
    for (let index = 0; index < COUNT; index++) highest = Math.max(highest, cloth.position[index * 3 + 2]!);
    expect(highest).toBeLessThan(cloth.spacing * 2.5);
    const edge = edgeLength(cloth, indexOf(5, 5), indexOf(6, 5));
    expect(edge).toBeGreaterThan(cloth.spacing * 0.9);
    expect(edge).toBeLessThan(cloth.spacing * 1.1);
  });

  test("held, the gripped point rises and drags the rest of the blanket with it", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    settle(cloth, 3);
    const corner = indexOf(0, 0);
    const far = indexOf(COLUMNS - 1, ROWS - 1);
    const farBefore = cloth.position[far * 3]!;
    cloth.grip = { index: corner, x: cloth.position[0]!, y: cloth.position[1]!, z: 120 };
    for (let step = 0; step < 90; step++) {
      cloth.grip.x -= 2;
      stepCloth(cloth, 1 / 60);
    }
    expect(cloth.position[corner * 3 + 2]!).toBeGreaterThan(90);
    expect(cloth.position[far * 3]!).toBeLessThan(farBefore - 5);
  });

  test("a fold lands on the layer under it and stays folded, never sinking through", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 60);
    settle(cloth, 4);
    const crease = Math.round(COLUMNS - 1 + (ROWS - 1) * 0.58);
    let flap = 0;
    let stacked = 0;
    for (let index = 0; index < COUNT; index++) {
      if ((index % COLUMNS) + Math.floor(index / COLUMNS) <= crease) continue;
      flap++;
      if (cloth.position[index * 3 + 2]! > cloth.spacing * 0.8) stacked++;
    }
    expect(stacked).toBeGreaterThan(flap * 0.6);
    expect(closestUnwoven(cloth)).toBeGreaterThan(cloth.spacing * 0.9);
  });

  test("a quick drag across the blanket leaves nothing snagged, and it comes to rest", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    settle(cloth, 2);
    const corner = indexOf(COLUMNS - 1, ROWS - 1);
    cloth.grip = { index: corner, x: cloth.position[corner * 3]!, y: cloth.position[corner * 3 + 1]!, z: cloth.spacing * 7 };
    for (let step = 0; step < 25; step++) {
      cloth.grip.x -= 20;
      cloth.grip.y -= 4;
      stepCloth(cloth, 1 / 60);
    }
    cloth.grip = null;
    cloth.lift = 0;
    expect(settle(cloth, 6)).toBe(false);
    let longest = 0;
    for (let row = 0; row < ROWS; row++) for (let column = 0; column + 1 < COLUMNS; column++) longest = Math.max(longest, edgeLength(cloth, indexOf(column, row), indexOf(column + 1, row)));
    expect(longest).toBeLessThan(cloth.spacing * 1.2);
  });

  test.each([[-90, -60], [-90, 60], [90, -60], [90, 60]])("a fold re-grabbed and flicked by (%d, %d) a frame stays woven, and no layer ends up through another", (dx, dy) => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    settle(cloth, 2);
    const edge = indexOf(0, Math.floor(ROWS / 2));
    cloth.grip = { index: edge, x: cloth.position[edge * 3]!, y: cloth.position[edge * 3 + 1]!, z: cloth.spacing * 4 };
    for (let step = 0; step < 40; step++) {
      cloth.grip.x += 6;
      stepCloth(cloth, 1 / 60);
    }
    cloth.grip = null;
    settle(cloth, 3);
    cloth.grip = { index: edge, x: cloth.position[edge * 3]!, y: cloth.position[edge * 3 + 1]!, z: cloth.spacing * 6 };
    let longest = 0;
    let crossed = 0;
    for (let step = 0; step < 48; step++) {
      if (step === 8) {
        cloth.grip = null;
        cloth.lift = 0;
      }
      if (cloth.grip) {
        cloth.grip.x += dx;
        cloth.grip.y += dy;
      }
      stepCloth(cloth, 1 / 60);
      longest = Math.max(longest, longestLink(cloth));
      if (step % 4 === 3) crossed = Math.max(crossed, crossings(cloth));
    }
    expect(longest).toBeLessThan(cloth.spacing * 2);
    expect(crossed).toBe(0);
    settle(cloth, 4);
    expect(crossings(cloth)).toBe(0);
  });

  test("grabbed and flung again and again, even into the card's sides, it never ends up through itself or freezes", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    let crossed = 0;
    for (const [column, row, dx, dy] of [[14, 20, 4, 40], [24, 12, 130, 90], [31, 10, 160, 110], [6, 4, -150, -70], [20, 12, 90, -120]] as const) {
      const index = indexOf(column, row);
      const grip = { index, x: cloth.position[index * 3]!, y: cloth.position[index * 3 + 1]!, z: cloth.spacing * 7 };
      cloth.grip = grip;
      for (let frame = 0; frame < 24; frame++) {
        grip.x = Math.min(WIDTH, Math.max(0, grip.x + dx));
        grip.y = Math.min(HEIGHT, Math.max(0, grip.y + dy));
        stepCloth(cloth, 1 / 60);
        if (frame % 6 === 5) crossed = Math.max(crossed, crossings(cloth));
      }
      settle(cloth, 0.7);
      expect(Math.hypot(cloth.position[index * 3]! - grip.x, cloth.position[index * 3 + 1]! - grip.y)).toBeLessThan(cloth.spacing * 3);
      cloth.grip = null;
      cloth.lift = 0;
      settle(cloth, 0.3);
    }
    expect(crossed).toBe(0);
    expect(settle(cloth, 6)).toBe(false);
    expect(crossings(cloth)).toBe(0);
  });

  test("a push wakes a blanket that has gone still", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    settle(cloth, 6);
    const before = cloth.position[0]!;
    pushCloth(cloth, 1, 0);
    settle(cloth, 1);
    expect(cloth.position[0]!).toBeGreaterThan(before + cloth.spacing);
  });

  test("the held point stays inside the card when the pointer leaves it", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    cloth.grip = { index: 0, x: -400, y: HEIGHT / 2, z: 80 };
    for (let step = 0; step < 30; step++) stepCloth(cloth, 1 / 60);
    expect(cloth.position[0]!).toBeGreaterThan(0);
    expect(edgeLength(cloth, 0, 1)).toBeLessThan(cloth.spacing * 1.5);
  });

  test("nothing leaves the card, however hard it is thrown", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0.3, 40);
    for (let index = 0; index < COUNT; index++) cloth.previous[index * 3] = cloth.position[index * 3]! - 60;
    settle(cloth, 2);
    for (let index = 0; index < COUNT; index++) {
      expect(cloth.position[index * 3]!).toBeGreaterThanOrEqual(0);
      expect(cloth.position[index * 3]!).toBeLessThanOrEqual(WIDTH);
      expect(Number.isFinite(cloth.position[index * 3 + 2]!)).toBe(true);
    }
  });

  test("a zero-length frame leaves it untouched", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 30);
    const before = cloth.position.slice();
    stepCloth(cloth, 0);
    expect([...cloth.position]).toEqual([...before]);
  });

  test("a press picks the nearest point of the blanket, and misses off it", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    const flat = (x: number, y: number): [number, number] => [x, y];
    const index = indexOf(3, 4);
    expect(nearestPoint(cloth, flat, cloth.position[index * 3]! + 1, cloth.position[index * 3 + 1]! + 1)).toBe(index);
    expect(nearestPoint(cloth, flat, 5, 5)).toBe(-1);
  });

  test("a resized card scales the blanket and keeps it where it was", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    refitCloth(cloth, WIDTH / 2, HEIGHT / 2);
    const edge = edgeLength(cloth, indexOf(2, 2), indexOf(3, 2));
    expect(edge).toBeCloseTo(cloth.spacing, 0);
    let centerX = 0;
    for (let index = 0; index < COUNT; index++) centerX += cloth.position[index * 3]!;
    expect(centerX / COUNT).toBeCloseTo(WIDTH / 4, -1);
  });

  test("sliding moves the whole blanket without changing its shape, and stops at the card's edge", () => {
    const cloth = createCloth(WIDTH, HEIGHT, WIDTH / 2, HEIGHT / 2, 0, 0);
    const before = edgeLength(cloth, indexOf(4, 4), indexOf(9, 11));
    slideCloth(cloth, 30, -10);
    expect(edgeLength(cloth, indexOf(4, 4), indexOf(9, 11))).toBeCloseTo(before, 4);
    slideCloth(cloth, 5000, 0);
    let right = 0;
    for (let index = 0; index < COUNT; index++) right = Math.max(right, cloth.position[index * 3]!);
    expect(right).toBeCloseTo(WIDTH - cloth.spacing * 0.5, 3);
  });
});
