import { expect, test } from "bun:test";
import { Basketball, basket, board, floor, radius, roof, support, tick } from "./basketball";
import { freeThrows } from "./hoops";
import { Mesh, STRIDE } from "./mesh";

function drop() {
  const body = new Basketball();
  body.x = roof.x;
  body.y = floor + radius + 1.8;
  body.z = roof.z;
  body.spin = 0;
  return body;
}

test("successive bounces lose height and a resting ball stays on the court", () => {
  const body = drop();
  const heights: number[] = [];
  let low = Infinity;
  for (let i = 0; i < 8 / tick; i++) {
    const vy = body.vy;
    body.advance();
    if (vy > 0 && body.vy <= 0) heights.push(body.y - floor - radius);
    low = Math.min(low, body.y);
  }
  expect(low).toBeGreaterThanOrEqual(floor + radius);
  expect(heights[0]!).toBeWithin(1.1, 1.14);
  expect(heights[1]!).toBeWithin(0.68, 0.72);
  expect(body.vy).toBe(0);
  expect(body.y).toBe(floor + radius);
  expect(body.made).toBe(false);
});

test("the fence returns corner shots on both axes without gaining speed", () => {
  const edge = roof.fence - roof.post / 2 - radius;
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const body = drop();
    body.x += x * (edge - 0.01);
    body.z += z * (edge - 0.01);
    body.vx = x * 5;
    body.vz = z * 6;
    body.advance();
    expect(body.vx * x).toBeWithin(-3, -2);
    expect(body.vz * z).toBeWithin(-4, -3);
    expect(Math.abs(body.x - roof.x)).toBeCloseTo(edge);
    expect(Math.abs(body.z - roof.z)).toBeCloseTo(edge);
  }
});

test("a fast shot rebounds from the backboard and its post", () => {
  for (const part of [board, support]) {
    const body = drop();
    body.y = roof.deck + part.bottom + part.height / 2;
    const contact = roof.z + part.z + part.depth / 2 + radius;
    body.z = contact + 0.002;
    body.vz = -6;
    body.advance();
    expect(body.vz).toBeGreaterThan(0);
    expect(body.z).toBeCloseTo(contact);
    expect(body.bank).toBe(part === board);
  }
});

test("the camera follows a short bounce and stays clear of a full-power rebound", () => {
  const game = freeThrows();
  const mesh = new Mesh(2400);
  const pitch = game.camera.target.pitch;
  function follow(from: number, to: number) {
    let low = Infinity, height = 0, bottom = Infinity, nearest = Infinity;
    game.release();
    for (let i = 0; i < 150; i++) {
      game.advance(1 / 60, false);
      game.camera.advance(1 / 60, false);
      if (i < from || i > to) continue;
      mesh.clear();
      game.draw(mesh);
      const v = mesh.vertices();
      let feet = Infinity;
      for (let j = 0; j < v.length; j += STRIDE) {
        if (Math.round(v[j + 6]! / 4) !== 11) continue;
        feet = Math.min(feet, v[j + 1]!);
        const { basis, eye, focal } = game.camera;
        const y = v[j + 1]! - eye[1]!, z = v[j + 2]! - eye[2]!;
        nearest = Math.min(nearest, Math.hypot(v[j]! - eye[0]!, y, z));
        const screen = focal * (y * basis[4]! + z * basis[5]!) / (y * basis[7]! + z * basis[8]!);
        bottom = Math.min(bottom, screen);
      }
      low = Math.min(low, feet);
      height = feet;
    }
    expect(game.camera.target.pitch).toBe(pitch);
    return { bottom, low, height, nearest };
  }

  const { bottom, low, height } = follow(74, 108);
  expect(bottom).toBeGreaterThan(-0.4);
  expect(low).toBeWithin(floor - 0.001, floor + 0.09);
  expect(height - low).toBeGreaterThan(1.1);
  expect(game.status()).toBe("Short · 0 / 1");
  expect(basket.y).toBeGreaterThan(height);

  game.aim(0, 2);
  const rebound = follow(108, 127);
  expect(rebound.nearest).toBeWithin(0.55, 0.8);
  expect(game.status()).toBe("Rim · 0 / 2");
});
