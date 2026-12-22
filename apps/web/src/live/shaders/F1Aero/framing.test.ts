import { expect, test } from "bun:test";
import { frameShot } from "./framing";
import { dot, minus, type V } from "./maths";
import { home } from "./views";

/** The nose, the front wing's ends, the airbox, and the rear wing and tyres. */
const outline: V[] = [
  [-4.45, 0.2, 0],
  ...[-0.95, 0.95].flatMap((z): V[] => [[-4.2, 0.1, z], [0.35, 0.36, z], [0.6, 0.9, z * 0.6]]),
  [-1.3, 0.95, 0],
];

/** The edges of the whole car in the canvas, which runs from -1 to 1 both ways. */
function reach(aspect: number, room: number) {
  const { eye, across, up, forward, scale } = frameShot(
    { view: home, centre: 0.44, lateral: 0, exhaust: 0, seated: 0, perch: [0, 0, 0], closer: 1, room },
    aspect,
  );
  const seen = outline.map(point => {
    const offset = minus(point, eye);
    const depth = dot(offset, forward);
    return [(scale * dot(offset, across)) / (depth * aspect), (scale * dot(offset, up)) / depth] as const;
  });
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
