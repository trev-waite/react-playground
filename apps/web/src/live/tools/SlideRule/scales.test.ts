import { describe, expect, test } from "bun:test";
import { piMark, positionOf, scaleLabels, scaleTicks, tickPaths } from "./scales";

describe("slide rule scales", () => {
  test("a C or D scale spans one decade on a log grid, with whole numbers as its longest ticks", () => {
    const ticks = scaleTicks(1);
    expect(ticks[0]).toEqual({ x: 0, level: 0 });
    expect(ticks.at(-1)).toEqual({ x: 1, level: 0 });
    const majors = ticks.filter(tick => tick.level === 0).map(tick => tick.x);
    expect(majors).toHaveLength(10);
    majors.forEach((x, index) => expect(x).toBeCloseTo(Math.log10(index + 1), 9));
  });

  test("ticks run left to right without repeats, and the inverted scale mirrors them", () => {
    for (const decades of [1, 2] as const) {
      const xs = scaleTicks(decades).map(tick => tick.x);
      for (let index = 1; index < xs.length; index++) expect(xs[index]!).toBeGreaterThan(xs[index - 1]!);
    }
    const plain = scaleTicks(1).map(tick => tick.x);
    const inverted = scaleTicks(1, true).map(tick => tick.x);
    plain.forEach((x, index) => expect(inverted[index]!).toBeCloseTo(1 - x, 9));
  });

  test("an A or B scale fits two decades, so 10 sits at its middle", () => {
    expect(positionOf(10, 2)).toBeCloseTo(0.5, 9);
    const labels = scaleLabels(2);
    expect(labels.map(label => label.text)).toContain("100");
    expect(labels.find(label => label.text === "10")?.x).toBeCloseTo(0.5, 9);
  });

  test("π sits where its logarithm says", () => {
    expect(piMark()).toBeCloseTo(Math.log10(Math.PI), 9);
    expect(piMark(true)).toBeCloseTo(1 - Math.log10(Math.PI), 9);
  });

  test("each tick level draws as one path, hanging from the edge its scale reads from", () => {
    const paths = tickPaths([{ x: 0.5, level: 1 }], [10, 8, 5, 3], "bottom", 24);
    expect(paths).toEqual(["", "M500.00 24v-8", "", ""]);
  });
});
