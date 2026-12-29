import { describe, expect, test } from "bun:test";
import { aim, ballIn, PITCH, PITCHES, viewFrom } from "./view";

const ball = { x: 0, y: 0, radius: 1 };
const opening = viewFrom(0, PITCH);

describe("The view of the globe", () => {
  test("keeps the whole ball on the picture from every side", () => {
    for (const pitch of [PITCHES[0], PITCH, PITCHES[1]]) {
      for (let yaw = 0; yaw < 6.3; yaw += 0.3) {
        const { x, y, radius } = ballIn(400, 300, viewFrom(yaw, pitch));
        expect(Math.min(x, 400 - x, y, 300 - y)).toBeGreaterThan(radius);
      }
    }
  });
});

describe("What is under a hand on the glass", () => {
  test("the sky is over the water", () => {
    expect(aim(opening, ball, 0, -0.6).on).toBe("sky");
    expect(aim(opening, ball, 0, 0.3).on).toBe("water");
  });

  test("the sky is met on the far wall, where a hand that goes right goes right", () => {
    const [left, right] = [aim(opening, ball, -0.4, -0.6), aim(opening, ball, 0.4, -0.6)];
    expect(right.at[0]).toBeGreaterThan(left.at[0]);
    expect(left.at[1]).toBeLessThan(0.5);
    expect(left.at[1]).toBeCloseTo(right.at[1]);
  });

  test("turned half round, the same point meets the other side of the sky", () => {
    const [front, back] = [aim(opening, ball, 0.3, -0.5), aim(viewFrom(Math.PI, PITCH), ball, 0.3, -0.5)];
    expect(back.at[0]).toBeCloseTo(1 - front.at[0]);
    expect(back.at[1]).toBeCloseTo(1 - front.at[1]);
  });

  test("the map draws the crown smaller than the horizon", () => {
    const [crown, low] = [aim(opening, ball, 0, -0.8), aim(opening, ball, 0, -0.45)];
    expect(crown.scale).toBeLessThan(low.scale);
    expect(low.scale).toBeLessThanOrEqual(1);
  });

  test("a drag that leaves the ball holds on at its edge", () => {
    const [edge, past] = [aim(opening, ball, 0, -1), aim(opening, ball, 0, -40)];
    expect(past.on).toBe(edge.on);
    expect(past.at[1]).toBeCloseTo(edge.at[1]);
  });
});
