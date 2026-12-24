import { expect, test } from "bun:test";
import { frameShot, panTo, type Shot } from "./framing";
import { dot, minus, type V } from "./maths";
import { centred, home, type View, views } from "./views";

/** The nose, the front wing's ends, the airbox, and the rear wing and tyres. */
const outline: V[] = [
  [-4.45, 0.2, 0],
  ...[-0.95, 0.95].flatMap((z): V[] => [[-4.2, 0.1, z], [0.35, 0.36, z], [0.6, 0.9, z * 0.6]]),
  [-1.3, 0.95, 0],
];

const shotOf = (view: View, aspect: number, room = 1) =>
  frameShot({ view, centre: 0.44, lateral: 0, exhaust: 0, seated: 0, perch: [0, 0, 0], closer: 1, room }, aspect);

/** Where a point falls in the canvas, which runs from -1 to 1 both ways. */
function place(point: V, { eye, across, up, forward, scale, aspect }: Shot): [number, number] {
  const offset = minus(point, eye);
  const depth = dot(offset, forward);
  return [(scale * dot(offset, across)) / (depth * aspect), (scale * dot(offset, up)) / depth];
}

/** The edges of the whole car in the canvas. */
function reach(aspect: number, room: number) {
  const shot = shotOf(centred(home), aspect, room);
  const seen = outline.map(point => place(point, shot));
  const [x, y] = [seen.map(([x]) => x), seen.map(([, y]) => y)];
  return { left: Math.min(...x), right: Math.max(...x), bottom: Math.min(...y), top: Math.max(...y) };
}

test("the whole car fits a phone's stage at rest, and the room its open controls leave", () => {
  for (const [width, height] of [[313, 411], [322, 626], [360, 568]] as const)
    for (const room of [1, 0.75, 1 - 288 / height]) {
      const car = reach(width / height, room);
      expect(Math.max(-car.left, car.right)).toBeLessThan(1);
      expect(Math.max(-car.bottom, car.top)).toBeLessThan(room);
      expect(car.right - car.left).toBeGreaterThan(1);
    }
});

test("zooming in on a part keeps it where it is on the canvas, then turns the camera about it", () => {
  for (const pose of [home, views.Rear, views.Floor])
    for (const aspect of [0.56, 1.4])
      for (const part of [[-4.2, 0.1, 0.8], [-0.5, 0.05, 0.7], [0.5, 0.8, 0]] satisfies V[]) {
        const view = centred(pose);
        const at = place(part, shotOf(view, aspect));
        const zoomed = { ...view, zoom: view.zoom * 8 };
        const [panX, panY, panZ] = panTo(shotOf(zoomed, aspect), part, at, 0, 8);
        const close = { ...zoomed, panX, panY, panZ };
        const [x, y] = place(part, shotOf(close, aspect));
        expect(x).toBeCloseTo(at[0], 6);
        expect(y).toBeCloseTo(at[1], 6);
        const [turnedX, turnedY] = place(part, shotOf({ ...close, yaw: close.yaw + 0.2 }, aspect));
        expect(Math.hypot(turnedX - x, turnedY - y)).toBeLessThan(1);
      }
});
