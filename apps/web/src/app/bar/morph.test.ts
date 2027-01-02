import { describe, expect, test } from "bun:test";
import { insetWithin, mixShape, MORPH_PHASES, morphFrame, shiftShape, type Edges } from "./morph";

describe("morphFrame", () => {
  test("starts in the leaving form and ends in the arriving one", () => {
    expect(morphFrame(0)).toEqual({ out: 0, in: 0, paint: 0 });
    expect(morphFrame(1)).toEqual({ out: 1, in: 1, paint: 1 });
  });

  test("the leaving content is gone before the arriving content starts, so the two never cross", () => {
    expect(MORPH_PHASES.out[1]).toBeLessThanOrEqual(MORPH_PHASES.in[0]);
    for (let step = 0; step <= 100; step++) {
      const frame = morphFrame(step / 100);
      expect(frame.out === 1 || frame.in === 0).toBe(true);
    }
  });

  test("each part only moves forward with progress, and a spring's overshoot holds it at the end", () => {
    for (let step = 1; step <= 100; step++) {
      const before = morphFrame((step - 1) / 100);
      const after = morphFrame(step / 100);
      for (const part of ["out", "in", "paint"] as const) expect(after[part]).toBeGreaterThanOrEqual(before[part]);
    }
    expect(morphFrame(1.08)).toEqual(morphFrame(1));
    expect(morphFrame(-0.05)).toEqual(morphFrame(0));
  });
});

describe("mixShape", () => {
  const bar: Edges = { top: 718, right: 416, bottom: 780, left: 24 };
  const sheet: Edges = { top: 70, right: 432, bottom: 780, left: 8 };

  test("runs from one form's outline to the other's", () => {
    expect(mixShape(bar, sheet, 0)).toEqual(bar);
    expect(mixShape(bar, sheet, 1)).toEqual(sheet);
    expect(mixShape(bar, sheet, 0.5)).toEqual({ top: 394, right: 424, bottom: 780, left: 16 });
  });

  test("an edge the two share stays put, so the sheet grows straight up out of the bar", () => {
    for (const progress of [0.1, 0.5, 1.05]) expect(mixShape(bar, sheet, progress).bottom).toBe(780);
  });
});

describe("insetWithin", () => {
  test("measures a shape in from the box it is drawn in", () => {
    const box = { top: 70, right: 432, bottom: 780, left: 8 };
    expect(insetWithin(box, box)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(insetWithin({ top: 718, right: 416, bottom: 780, left: 24 }, box)).toEqual({ top: 648, right: 16, bottom: 0, left: 16 });
  });
});

test("two ends shifted alike shift every outline between them, so what is left of one morph rides on another", () => {
  const from: Edges = { top: 700, right: 330, bottom: 748, left: 28 };
  const to: Edges = { top: 600, right: 374, bottom: 728, left: 24 };
  const by: Edges = { top: -90, right: 6, bottom: 0, left: -6 };
  expect(mixShape(shiftShape(from, by), shiftShape(to, by), 0.5)).toEqual(shiftShape(mixShape(from, to, 0.5), by));
});
