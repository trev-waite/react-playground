import { describe, expect, test } from "bun:test";
import { blameFor, broken, draw, FRAMES, inShort, judge, MOTION_MS, smooth, valueAt, type CheckName, type Motion } from "./motion";

const failed = (values: readonly number[]) => judge(values).filter(({ status }) => status !== "pass").map(({ check }) => check);

describe("Curve's card", () => {
  test("the smooth motion passes every check, with no frame to blame", () => {
    expect(failed(smooth)).toEqual([]);
    expect(blameFor(smooth, judge(smooth))).toEqual({ frames: new Set(), leaps: new Set() });
  });

  test("each broken motion fails the check it is named for, and says how", () => {
    const names = Object.keys(broken) as CheckName[];
    expect(names.map(name => failed(broken[name]))).toEqual([["stall"], ["jump"], ["jump", "snap"], ["overshoot"], ["settle"]]);
    const says = names.map(name => inShort(judge(broken[name]).find(({ check }) => check === name)!));
    expect(says).toEqual(["Stops at 283 ms", "41% in one frame", "Last 20% at once", "16% too far", "Ends 12% off"]);
    const blame = names.map(name => blameFor(broken[name], judge(broken[name])));
    expect(blame.map(({ frames, leaps }) => [Math.min(...frames), Math.max(...frames), ...leaps])).toEqual([[17, 26], [17, 18, 18], [29, 30, 30], [21, 35], [41, 54]]);
  });

  test("a stroke replaces every frame it crosses, however fast it was drawn, and either way", () => {
    const flat = Array<number>(FRAMES).fill(0);
    for (const drawn of [draw(flat, { frame: 10, value: 0 }, { frame: 20, value: 1 }), draw(flat, { frame: 20, value: 1 }, { frame: 10, value: 0 })]) {
      expect(drawn.slice(9, 22).map(value => Math.round(value * 10))).toEqual([0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0]);
    }
    expect(draw(flat, { frame: 5, value: 0.5 }, { frame: 5, value: 0.5 })[5]).toBe(0.5);
  });

  test("a stroke sampled between frames draws the frames it crosses, and no others", () => {
    const flat = Array<number>(FRAMES).fill(0);
    const drawn = draw(flat, { frame: 9.4, value: 0.3 }, { frame: 11.4, value: 0.5 });
    expect(drawn.slice(9, 13).map(value => Number(value.toFixed(2)))).toEqual([0, 0.36, 0.46, 0]);
    expect(draw(flat, { frame: 9.2, value: 0.3 }, { frame: 9.8, value: 0.5 })).toEqual(flat);
  });

  test("a careful drawing passes every check: a hand near the start or the target is on it, and never leaps there", () => {
    const by = (wobble: number) => {
      const place = (frame: number) => ({ frame, value: smooth[Math.round(frame)]! * 0.97 + wobble * Math.sin(frame / 3) });
      let drawn: Motion = Array<number>(FRAMES).fill(0.5);
      for (let frame = 1; frame < FRAMES; frame++) drawn = draw(drawn, place(frame - 1), place(frame));
      return drawn;
    };
    expect(failed(by(0.01))).toEqual([]);
    expect(failed(by(0.12))).toContain("overshoot");
  });

  test("the block plays from the first frame to the last, and holds there", () => {
    expect([valueAt(smooth, -10), valueAt(smooth, MOTION_MS), valueAt(smooth, MOTION_MS + 500)]).toEqual([smooth[0]!, smooth.at(-1)!, smooth.at(-1)!]);
  });
});
