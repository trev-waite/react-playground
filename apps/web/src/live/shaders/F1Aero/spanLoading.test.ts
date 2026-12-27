import { expect, test } from "bun:test";
import { settled, totals } from "./loads";
import { frontRelief, outline, rearRelief, relief } from "./spanLoading";
import { wing } from "./wingPanels";

const plain = outline(0, 0, 0, () => .5).slice(0, 1);

test("span relief is one for a bare wing, follows Hoerner's endplates and NASA's wings near the ground", () => {
  expect(relief(plain)).toBeCloseTo(1, 6);
  // Hoerner's rule for the effective aspect ratio of a wing with endplates.
  for (const height of [.1, .2, .4]) expect(relief(outline(0, -height / 2, height / 2, () => .5)) / (1 + 1.9 * height)).toBeCloseTo(1, 1);
  // Read off figure 10 of NASA TN D-926: height over span, and the spread of the measured gains.
  for (const [height, low, high] of [[.083, 2, 2.45], [.125, 1.7, 1.85]] as const) {
    expect(relief(plain, height)).toBeGreaterThan(low);
    expect(relief(plain, height)).toBeLessThan(high);
  }
  expect(frontRelief(.02)).toBeGreaterThan(frontRelief(.08));
  expect(rearRelief).toBeGreaterThan(1.2);
  expect(rearRelief).toBeLessThan(1.9);
});

test("a short wing's lift matches NASA's, in the open and near the ground", () => {
  // The section in figure 1 of NASA TN D-926, upside down: its nose sits 8.86% of the chord above its flat base,
  // with 5.2% of camber between. Heights are of the base at the quarter chord.
  const lift = (aspect: number, height: number, degrees: number) => {
    const angle = (degrees * Math.PI) / 180;
    const nose = height + .0886 * Math.cos(angle) + .25 * Math.sin(angle);
    const section = [{ x: 0, y: nose, c: 1, angle: -(degrees + 5.06), camber: -.052, thickness: .22 }];
    const near = height ? { groundGap: 0, relief: relief(plain, height / aspect) } : {};
    return -wing(0, section, aspect, { layerScale: 1, beta: 1 }, near).cl;
  };
  // Lift slopes per degree, read off figure 7. The front wing's aspect ratio is 2.5.
  for (const [aspect, open, far, close] of [[2, .053, .0635, .078], [4, .0686, .0805, .1], [6, .081, .0967, .105]] as const)
    for (const [height, measured] of [[0, open], [.4, far], [.2, close]] as const)
      expect(Math.abs((lift(aspect, height, 1) - lift(aspect, height, -1)) / 2 / measured - 1)).toBeLessThan(.12);
  // Lift with the base level, off figure 4.
  for (const [aspect, measured] of [[2, .53], [4, .7], [6, .8]] as const) expect(lift(aspect, 0, 0) / measured).toBeCloseTo(1, 1);
});

test("opening both wings changes the loads about as published simulations of 2026 cars do", () => {
  const [shut, open] = [0, 100].map(opening => {
    const { solution } = settled({ ride: 55, opening, frontOpening: opening, speed: 240 });
    return { ...totals(solution), rear: solution.wingDrag };
  });
  const lost = (part: "down" | "drag" | "rear") => 1 - open![part] / shut![part];
  // Maya HTT, Bramble CFD and Formula Data Analysis give 25 to 41%, 18 to 22% and 70%. The last is for flaps that tilt on a
  // hinge. Turned right over, they should shed more, though not all of it.
  expect(lost("down")).toBeGreaterThan(.25);
  expect(lost("down")).toBeLessThan(.41);
  expect(lost("drag")).toBeGreaterThan(.16);
  expect(lost("drag")).toBeLessThan(.24);
  expect(lost("rear")).toBeGreaterThan(.7);
  expect(lost("rear")).toBeLessThan(.9);
});
