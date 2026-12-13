import { expect, test } from "bun:test";
import { hitsInterior, roomCamera } from "./interior";
import { pick, project } from "./pilot";
import { openingView } from "./scene";
import { solstice } from "./solstice";

test("a tap on the glass, roof or far corner enters the pavilion across rotated and zoomed views", () => {
  for (const yaw of [0, -0.44, Math.PI / 2, 2.65, Math.PI]) {
    for (const zoom of [1, 2.35]) {
      const view = { ...openingView(solstice), yaw, zoom, x: 1.62, y: -1.04 };
      for (const [x, altitude, z] of [
        [-1.08, 4.52, 1.14],
        [0.24, 7.55, -2.39],
        [5.62, 3.9, -5.87],
      ] as const) {
        const pt = project(solstice, view, { x, altitude, z });
        expect(pick(solstice, view, 2, pt.x, pt.y, 0.35)).toBe("interior");
      }
      expect(hitsInterior(solstice, view, -33, 0)).toBe(false);
      expect(hitsInterior(solstice, view, 0, 22)).toBe(false);
    }
  }
});

test("the approach settles at the authored eye and looking around cannot flip the room", () => {
  for (const point of solstice.interior!.views) {
    const camera = roomCamera(point);
    for (let i = 0; i < 144; i++) camera.advance(1 / 60, false);
    expect(camera.advance(1 / 60, false)).toBe(false);
    const delta = point.toward.map((n, i) => n - point.eye[i]!);
    const length = Math.hypot(...delta);
    for (let i = 0; i < 3; i++) {
      expect(camera.eye[i]!).toBeCloseTo(point.eye[i]!, 5);
      expect(camera.basis[6 + i]!).toBeCloseTo(delta[i]! / length, 5);
    }
    for (const tilt of [-10, 10]) {
      camera.aim(5.18, tilt);
      camera.advance(0, true);
      expect(camera.basis[4]!).toBeGreaterThan(0);
      expect(camera.advance(0, false)).toBe(false);
    }
  }
});
