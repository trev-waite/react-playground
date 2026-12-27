import { expect, test } from "bun:test";
import { resting, ride, settled } from "./ball";
import { broken, FRAMES, smooth, type Motion } from "./motion";
import { played } from "./player";

const RISE = 168;

/** Rides a ball over a motion as the ramp plays it, then lets it settle, at `fps`. */
function rides(values: Motion, fps: number) {
  const height = (t: number) => {
    const frame = played(t) * (FRAMES - 1);
    const before = Math.min(FRAMES - 2, Math.floor(frame));
    return RISE * (values[before]! + (values[before + 1]! - values[before]!) * (frame - before));
  };
  let ball = resting(height(0));
  let highest = 0;
  let top = 0;
  let at = 0;
  const end = Math.ceil(1.9 * fps);
  while (at < end || !settled(ball, height(1))) {
    const [from, to] = [height(at / fps / 1.9), height(++at / fps / 1.9)];
    ball = ride(ball, from, to, 1 / fps);
    expect(ball.up).toBeGreaterThanOrEqual(to - 1e-6);
    highest = Math.max(highest, ball.up - to);
    top = Math.max(top, ball.up);
    if (at > end + 3 * fps) throw new Error("The ball never came to rest.");
  }
  return { highest, top, after: (at - end) / fps };
}

for (const fps of [60, 120]) {
  test(`at ${fps} frames a second, a smooth motion never throws the ball, and a stall, a jump and a snap do`, () => {
    expect(rides(smooth, fps).highest).toBeLessThan(1);
    for (const name of ["stall", "jump", "snap", "overshoot"] as const) {
      const { highest } = rides(broken[name], fps);
      expect(highest).toBeGreaterThan(3);
      expect(highest).toBeLessThan(100);
    }
    expect(rides(broken.jump, fps).highest).toBeGreaterThan(25);
  });

  test(`at ${fps} frames a second, however wild a drawing, the ball stays in the picture`, () => {
    // One rise throws the ball, and another meets it in the air.
    for (const rise of [0.3, 0.9, 1.24]) {
      for (let first = 1; first < FRAMES; first += 3) {
        for (let second = first + 2; second < FRAMES; second++) {
          const drawn = Array.from({ length: FRAMES }, (_, frame) => (frame === first || frame >= second ? rise : 0));
          expect(rides(drawn, fps).top).toBeLessThan(rise * RISE + 90);
        }
      }
    }
  });
}
