import { expect, test } from "bun:test";
import { fixedCamera } from "./camera";
import type { XYZ } from "./mesh";

test("a fixed camera opens on its subject and looking around cannot flip it", () => {
  const eye: XYZ = [4.15, 5.27, 0.69],
    toward: XYZ = [-1.1, 4.86, -3.34];
  const camera = fixedCamera(eye, toward, 0.9);
  const delta = toward.map((n, i) => n - eye[i]!);
  const length = Math.hypot(...delta);
  for (let i = 0; i < 3; i++) expect(camera.basis[6 + i]!).toBeCloseTo(delta[i]! / length, 5);
  for (const tilt of [-10, 10]) {
    camera.aim(5.18, tilt);
    for (let i = 0; i < 144; i++) camera.advance(1 / 60, false);
    expect(camera.advance(1 / 60, false)).toBe(false);
    expect(camera.basis[4]!).toBeGreaterThan(0);
  }
});
