import { describe, expect, test } from "bun:test";
import { doneAt, FINISH_MS, RESTART_MS } from "./loaderLoop";

describe("finishing loader", () => {
  test("finishes smoothly from 0 to 1, holds, then winds back to 0", () => {
    expect(doneAt("loading", 500)).toBe(0);
    expect(doneAt("finishing", 0)).toBe(0);
    expect(doneAt("finishing", FINISH_MS / 2)).toBeCloseTo(0.5);
    expect(doneAt("finishing", FINISH_MS)).toBe(1);
    expect(doneAt("finished", 10)).toBe(1);
    expect(doneAt("restarting", 0)).toBe(1);
    expect(doneAt("restarting", RESTART_MS)).toBe(0);
  });

  test("never steps backward while finishing", () => {
    let previous = 0;
    for (let ms = 0; ms <= FINISH_MS; ms += 16) {
      const done = doneAt("finishing", ms);
      expect(done).toBeGreaterThanOrEqual(previous);
      previous = done;
    }
  });
});

describe("finishing colour", () => {
  test("eases from the loading colour to the finished colour and back, alpha included", async () => {
    const { mixChannels } = await import("./loaderLoop");
    expect(mixChannels([17, 17, 17, 1], [21, 128, 61, 1], 0)).toEqual({ rgb: "rgb(17, 17, 17)", alpha: 1 });
    expect(mixChannels([17, 17, 17, 1], [21, 128, 61, 1], 1)).toEqual({ rgb: "rgb(21, 128, 61)", alpha: 1 });
    expect(mixChannels([17, 17, 17, 1], [21, 128, 61, 1], 0.5)).toEqual({ rgb: "rgb(19, 73, 39)", alpha: 1 });
    expect(mixChannels([255, 0, 0, 0.5], [0, 0, 255, 1], 0.5)).toEqual({ rgb: "rgb(128, 0, 128)", alpha: 0.75 });
    expect(mixChannels([17, 17, 17, 1], [21, 128, 61, 1], 2)).toEqual({ rgb: "rgb(21, 128, 61)", alpha: 1 });
  });
});

describe("pixel grid", () => {
  test("puts the centre where a one-pixel line covers whole device pixels", async () => {
    const { pixelCentre } = await import("./loaderLoop");
    for (const ratio of [1, 2, 3]) {
      const centre = pixelCentre(72, ratio) * ratio;
      const top = centre - ratio / 2;
      expect(top).toBe(Math.round(top));
    }
  });
});
