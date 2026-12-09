import { describe, expect, test } from "bun:test";
import { analyze, type Check } from "./analyze.ts";
import type { Trace } from "./trace.ts";

/** `x` sampled at each of `times`, with the action done at `actionEnd`. */
function trace(x: (t: number) => number | null, times: number[], actionEnd = 0): Trace {
  return { version: 1, names: ["x"], actionEnd, end: times.at(-1)!, frames: times.map(t => ({ t, values: [x(t)] })) };
}

/** Frames every `ms` to `until`, leaving out any `dropped` picks. */
function frames(until: number, ms = 1000 / 60, dropped: (index: number) => boolean = () => false) {
  return Array.from({ length: Math.floor(until / ms) + 1 }, (_, index) => index * ms).filter((_, index) => !dropped(index));
}

/** Frames 8 and 25 ms apart in turn, as a busy runner paints them. */
function uneven(until: number) {
  const times = [0];
  while (times.at(-1)! < until) times.push(times.at(-1)! + (times.length % 2 ? 8 : 25));
  return times;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
/** 0 to 100 over 400 ms from 100 ms, eased in and out, then held. */
const glide = (t: number) => 100 * smooth(Math.min(1, Math.max(0, (t - 100) / 400)));
/** The same, but stopped at 40 for 150 ms on the way. */
const twoStage = (t: number) => (t < 250 ? glide(t) * (40 / glide(250)) : t < 400 ? 40 : 40 + 60 * smooth(Math.min(1, (t - 400) / 250)));
/** An underdamped spring from 0 to 100 that peaks near 106.7 at 141 ms and rings down. */
const spring = (t: number) => 100 - 100 * Math.exp(-t / 60) * Math.cos(t / 60);

const one = (x: Parameters<typeof trace>[0], times: number[], check: Check, actionEnd = 0) => analyze(trace(x, times, actionEnd), [check])[0]!;

describe("two-stage motion", () => {
  const check: Check = { check: "two-stage", value: "x" };

  test("passes one eased motion, however the frames fall", () => {
    expect(one(glide, frames(800), check).status).toBe("pass");
    expect(one(glide, uneven(800), check).status).toBe("pass");
    expect(one(glide, frames(800, 1000 / 60, index => index % 4 === 1), check).status).toBe("pass");
  });

  test("does not count the wait before the motion or the hold after it, or a spring coming back from its overshoot", () => {
    expect(one(t => glide(t - 300), frames(1400), check).status).toBe("pass");
    expect(one(spring, frames(1200), check).status).toBe("pass");
  });

  test("fails a motion that stops part way and then goes on, saying when, for how long, and how slow", () => {
    const finding = one(twoStage, frames(900), check);
    expect(finding.status).toBe("fail");
    expect(finding.at).toBeGreaterThan(200);
    expect(finding.at).toBeLessThan(260);
    expect(finding.observed).toBe(0);
    expect(finding.message).toMatch(/^x: speed fell to 0% of its average at \d+ ms for 1\d\d ms after moving 40, then it moved 60 more; limit 15% for 48 ms \(two-stage\)$/);
    expect(one(twoStage, uneven(900), check).status).toBe("fail");
  });

  test("calls a pause that falls in a gap between samples inconclusive, and never passes a gap between moves", () => {
    const missing = frames(900).filter(t => t < 260 || t > 390);
    const finding = one(twoStage, missing, check);
    expect(finding.status).toBe("inconclusive");
    expect(finding.message).toContain("no sample for");
    expect(one(twoStage, frames(900).filter(t => t < 200 || t > 460), check).status).toBe("inconclusive");
    const resumedInGap = (t: number) => (t < 300 ? t / 5 : t < 520 ? 60 : Math.min(100, 60 + (t - 520) * 2));
    expect(one(resumedInGap, frames(1000), check).status).toBe("fail");
    expect(one(resumedInGap, frames(1600).filter(t => t < 290 || t > 530), check).status).toBe("inconclusive");
  });

  test("times a pause by the frames inside it, not by the window that found it", () => {
    const paused = (pause: number) => (t: number) => (t < 200 ? t * 0.2 : t < 200 + pause ? 40 : Math.min(100, 40 + (t - 200 - pause) * 0.2));
    expect(one(paused(44), frames(800, 4), check).status).toBe("pass");
    expect(one(paused(60), frames(800, 4), check)).toMatchObject({ status: "fail", at: 200, observed: 0 });
  });

  test("fails a motion that never started, but only when there were frames enough to see it", () => {
    expect(one(() => 0, frames(600), check)).toMatchObject({ status: "fail", message: "x: never moved from 0; expected a motion (two-stage)" });
    expect(one(() => 0, [0, 200, 400], check).status).toBe("inconclusive");
    expect(one(() => 0, frames(600, 120), check).status).toBe("inconclusive");
  });
});

describe("snap at the end", () => {
  const check: Check = { check: "snap", value: "x", to: 100, within: 0.5 };
  /** Eases toward 100 but stops at 95, then jumps the rest of the way. */
  const snapped = (t: number) => (t < 500 ? 95 * smooth(Math.min(1, t / 450)) : 100);

  test("passes an eased landing, and one long frame that covers the motion it missed", () => {
    expect(one(glide, frames(800), check).status).toBe("pass");
    const linear = (t: number) => Math.min(100, t / 3);
    expect(one(linear, frames(500, 1000 / 60, index => index === 17), check).status).toBe("pass");
  });

  test("fails a last step into the band far bigger than the speed before it would carry", () => {
    const finding = one(snapped, frames(800), check);
    expect(finding.status).toBe("fail");
    expect(finding.observed).toBeCloseTo(5, 5);
    expect(finding.message).toMatch(/^x: snapped: stepped 5 into 100 ± 0.5 at 50\d ms; limit 1 /);
  });

  test("never passes a landing whose approach fell in a gap, where a jump could hide", () => {
    const hidden = (t: number) => (t <= 300 ? 80 + t * 0.02 : t < 420 ? 90 : 100);
    expect(one(hidden, frames(700).filter(t => t <= 300 || t >= 400), check).status).toBe("inconclusive");
  });

  test("never lets a dropped frame turn a snap into a pass", () => {
    const jumps = (t: number) => (t < 480 ? 46 + t * 0.1 : 100);
    expect(one(jumps, frames(800, 16), check).status).toBe("fail");
    const dropped = one(jumps, frames(800, 16).filter(t => t !== 464), check);
    expect(dropped.status).toBe("inconclusive");
    expect(dropped.message).toContain("only because 32 ms passed since the sample before, where a frame usually takes 16 ms");
  });

  test("calls a step across a gap in the samples inconclusive, never a snap", () => {
    const missing = frames(800).filter(t => t < 430 || t > 510);
    const finding = one(glide, missing, check);
    expect(finding.status).toBe("inconclusive");
    expect(finding.at).toBeGreaterThan(410);
  });

  test("says when there was no landing to judge, and fails one that never moved", () => {
    expect(one(t => Math.min(80, t), frames(600), check).status).toBe("inconclusive");
    expect(one(() => 0, frames(600), check).status).toBe("fail");
  });
});

describe("reaches and holds its target", () => {
  const check: Check = { check: "settle", value: "x", to: 100, within: 0.5 };

  test("passes a value that lands by the time the action resolves and stays", () => {
    expect(one(glide, uneven(900), check, 520)).toMatchObject({ status: "pass", message: "x: in 100 ± 0.5 from 495 ms to the end at 924 ms (settle)" });
  });

  test("fails a value that grows a few pixels after it settled", () => {
    const grows = (t: number) => glide(t) + (t > 700 ? Math.min(3, (t - 700) / 20) : 0);
    expect(one(grows, frames(900), check, 520)).toMatchObject({
      status: "fail",
      observed: 103,
      message: "x: ended at 103, outside 100 ± 0.5, though it reached the band at 500 ms (settle)",
    });
  });

  test("fails a value still moving when it should have landed, or one that never got there", () => {
    expect(one(glide, frames(900), check, 300).status).toBe("fail");
    expect(one(t => Math.min(90, glide(t)), frames(900), check, 520).status).toBe("fail");
  });

  test("allows a spring to swing through the band before it settles, by when the scenario says", () => {
    expect(one(spring, frames(1400), { ...check, within: 1, by: 800 }).status).toBe("pass");
  });

  test("calls it inconclusive when the element was gone, a gap could hide a departure, or no sample shows it in place by its deadline", () => {
    expect(one(t => (t > 600 ? null : glide(t)), frames(900), check, 700).status).toBe("inconclusive");
    expect(one(t => (t > 700 ? null : glide(t)), frames(900), check, 520).status).toBe("inconclusive");
    expect(one(glide, frames(900).filter(t => t < 450 || t > 540), check, 520).status).toBe("inconclusive");
    expect(one(t => (t < 208 ? null : 100), frames(600), { ...check, by: 200 }).status).toBe("inconclusive");
    expect(analyze({ ...trace(glide, frames(900), 520), end: 1100 }, [check])[0]!.status).toBe("inconclusive");
    expect(one(glide, frames(900).filter(t => t < 650 || t > 760), check, 520).status).toBe("inconclusive");
  });
});

describe("overshoot", () => {
  test("fails a spring that swings further past its target than allowed, and says how far and when", () => {
    const finding = one(spring, frames(1200), { check: "overshoot", value: "x", to: 100, max: 2 });
    expect(finding.status).toBe("fail");
    expect(finding.observed).toBeGreaterThan(5);
    expect(finding.message).toMatch(/^x: went 6\.\d+ past 100 at 1[345]\d ms; limit 2 \(overshoot\)$/);
  });

  test("passes it within its limit, and the shrinking direction too", () => {
    expect(one(spring, frames(1200), { check: "overshoot", value: "x", to: 100, max: 8 }).status).toBe("pass");
    expect(one(t => 100 - glide(t), frames(800), { check: "overshoot", value: "x", to: 0, max: 0.1 }).status).toBe("pass");
  });

  test("calls a gap where the peak could hide inconclusive, even one that ends as the value nears its target", () => {
    const check: Check = { check: "overshoot", value: "x", to: 100, max: 8 };
    expect(one(spring, frames(1200).filter(t => t < 100 || t > 200), check).status).toBe("inconclusive");
    expect(one(spring, frames(1200).filter(t => t < 40 || t > 110), check).status).toBe("inconclusive");
    // Fast early, then creeping: a gap near the target leaves speed enough to swing past it and back unseen.
    const creeps = (t: number) => (t < 80 ? t : Math.min(100, 80 + (t - 80) * 0.05));
    expect(one(creeps, frames(800).filter(t => t < 280 || t > 380), { ...check, max: 1 }).status).toBe("inconclusive");
    // At its fastest across the gap, there is no speed to spare for an overshoot.
    expect(one(t => Math.min(100, t / 5), frames(800).filter(t => t < 300 || t > 400), { ...check, max: 1 }).status).toBe("pass");
  });
});

test("a check on a value the trace does not have is a mistake in the script", () => {
  expect(() => analyze(trace(glide, frames(100)), [{ check: "settle", value: "y", to: 1, within: 0 }])).toThrow('no value named "y"');
});
