import { describe, expect, test } from "bun:test";
import { frames, glide, one, pausedBack, smooth, snapped, spring, still, teleports, trace, stalls, uneven, without } from "./fixtures.ts";
import { analyze, parseTrace, type Check } from "./index.ts";

// What each check decides. How a finding reads is pinned in golden.test.ts.

describe("a stall part way", () => {
  const check: Check = { check: "stall", track: "x" };

  test("passes one eased motion, however the frames fall", () => {
    expect(one(glide, frames(800), check).status).toBe("pass");
    expect(one(glide, uneven(800), check).status).toBe("pass");
    expect(one(glide, frames(800, 1000 / 60, index => index % 4 === 1), check).status).toBe("pass");
  });

  test("does not count the wait before the motion or the hold after it, or a spring coming back from its overshoot", () => {
    expect(one(t => glide(t - 300), frames(1400), check).status).toBe("pass");
    expect(one(spring, frames(1200), check).status).toBe("pass");
  });

  test("fails a motion that stops part way and then goes on, saying when and how slow", () => {
    const finding = one(stalls, frames(900), check);
    expect(finding).toMatchObject({ status: "fail", reason: "stall", observed: 0, limit: 0.15 });
    expect(finding.at).toBeGreaterThan(200);
    expect(finding.at).toBeLessThan(260);
    expect(one(stalls, uneven(900), check)).toMatchObject({ status: "fail", reason: "stall" });
  });

  test("calls a pause that falls in a gap between samples inconclusive, and never passes a gap between moves", () => {
    expect(one(stalls, without(frames(900), 260, 390), check)).toMatchObject({ status: "inconclusive", reason: "gap" });
    expect(one(stalls, without(frames(900), 200, 460), check)).toMatchObject({ status: "inconclusive", reason: "gap" });
    const resumedInGap = (t: number) => (t < 300 ? t / 5 : t < 520 ? 60 : Math.min(100, 60 + (t - 520) * 2));
    expect(one(resumedInGap, frames(1000), check)).toMatchObject({ status: "fail", reason: "stall" });
    expect(one(resumedInGap, without(frames(1600), 290, 530), check)).toMatchObject({ status: "inconclusive", reason: "gap" });
  });

  test("times a pause by the frames inside it, not by the window that found it", () => {
    const paused = (pause: number) => (t: number) => (t < 200 ? t * 0.2 : t < 200 + pause ? 40 : Math.min(100, 40 + (t - 200 - pause) * 0.2));
    expect(one(paused(44), frames(800, 4), check).status).toBe("pass");
    expect(one(paused(60), frames(800, 4), check)).toMatchObject({ status: "fail", at: 200, observed: 0 });
  });

  test("fails a motion that never started, but only when there were frames enough to see it", () => {
    expect(one(still, frames(600), check)).toMatchObject({ status: "fail", reason: "never-moved" });
    expect(one(still, [0, 200, 400], check)).toMatchObject({ status: "inconclusive", reason: "few-samples" });
    expect(one(still, frames(600, 120), check)).toMatchObject({ status: "inconclusive", reason: "coarse-frames" });
  });
});

describe("a stall on the way back", () => {
  const check: Check = { check: "stall", track: "x" };

  test("fails a pause on the return of a motion out and back, and not a hold where it turned", () => {
    expect(one(pausedBack, frames(1000), check)).toMatchObject({ status: "fail", reason: "stall" });
    expect(one(t => 100 - pausedBack(t), frames(1000), check)).toMatchObject({ status: "fail", reason: "stall" });
    const heldOut = (t: number) => 100 * smooth(Math.min(1, t / 300)) - 100 * smooth(Math.min(1, Math.max(0, (t - 700) / 300)));
    expect(one(heldOut, frames(1200), check).status).toBe("pass");
  });

  test("counts only moves as big as the whole motion asks for, so a wobble as it lands is no pause", () => {
    const wobbles = (t: number) => glide(t) + (t > 600 && t < 900 ? 4 * Math.sign(Math.sin(t / 40)) : 0);
    expect(one(wobbles, frames(1200), check).status).toBe("pass");
  });
});

describe("a jump anywhere", () => {
  const check: Check = { check: "jump", track: "x" };

  test("passes easings and springs, however quick their start, and a linear move's hard stop", () => {
    const quint = (t: number) => 100 * (1 - (1 - Math.min(1, t / 200)) ** 5);
    for (const motion of [glide, stalls, spring, quint, (t: number) => Math.min(100, t / 3)]) {
      expect(one(motion, frames(900), check).status).toBe("pass");
      expect(one(motion, frames(900, 1000 / 120), check).status).toBe("pass");
    }
  });

  test("fails one part way, which no other check sees, saying when and how far", () => {
    const others: Check[] = [{ check: "stall", track: "x" }, { check: "snap", track: "x", to: 100, within: 0.5 }, { check: "overshoot", track: "x", to: 100, max: 0.5 }, { check: "settle", track: "x", to: 100, within: 0.5 }];
    expect(analyze(trace(teleports, frames(900), 520), others).map(({ status }) => status)).toEqual(["pass", "pass", "pass", "pass"]);
    const finding = one(teleports, frames(900), check);
    expect(finding).toMatchObject({ status: "fail", reason: "jump" });
    expect(finding.at).toBeCloseTo(300, 6);
    expect(finding.observed).toBeGreaterThan(40);
  });

  test("fails one at the start, one at the end, and a whole move made in one frame", () => {
    const leaps = (t: number) => (t < 100 ? 0 : 40 + 0.6 * glide(t));
    for (const motion of [leaps, snapped, (t: number) => (t < 200 ? 0 : 100)]) expect(one(motion, frames(900), check)).toMatchObject({ status: "fail", reason: "jump" });
  });

  test("fails a value that flashes away for one frame, though the frame beside each jump moved as far", () => {
    const flashes = (t: number) => (t > 210 && t < 225 ? 0 : 100);
    expect(one(t => glide(t) * (flashes(t) / 100), frames(900), check)).toMatchObject({ status: "fail", reason: "jump" });
  });

  test("takes a bigger step where the check allows one", () => {
    expect(one(teleports, frames(900), { ...check, allowedShare: 0.5 }).status).toBe("pass");
    expect(one(teleports, frames(900), { ...check, allowedSpeedup: 50 }).status).toBe("pass");
  });

  test("cannot tell where a dropped frame split the jump or hid the speed beside it, or a gap or an unwatched end could hold one", () => {
    expect(one(teleports, without(frames(900), 299, 301), check)).toMatchObject({ status: "inconclusive", reason: "dropped-frame" });
    expect(one(teleports, without(frames(900), 310, 320), check)).toMatchObject({ status: "inconclusive", reason: "dropped-frame" });
    expect(one(teleports, without(frames(900), 260, 340), check)).toMatchObject({ status: "inconclusive", reason: "gap" });
    expect(analyze(trace(glide, frames(600), 520, 700), [check])[0]).toMatchObject({ status: "inconclusive", reason: "gap" });
    // Never moving more than a fiftieth of the way in a frame, it had no speed to jump with.
    expect(one(t => Math.min(100, t / 10), without(frames(1200), 300, 400), check).status).toBe("pass");
    expect(one(teleports, frames(900, 30), check)).toMatchObject({ status: "inconclusive", reason: "coarse-frames" });
    expect(one(still, frames(600), check)).toMatchObject({ status: "fail", reason: "never-moved" });
  });
});

describe("snap at the end", () => {
  const check: Check = { check: "snap", track: "x", to: 100, within: 0.5 };

  test("passes an eased landing, and one long frame that covers the motion it missed", () => {
    expect(one(glide, frames(800), check).status).toBe("pass");
    const linear = (t: number) => Math.min(100, t / 3);
    expect(one(linear, frames(500, 1000 / 60, index => index === 17), check).status).toBe("pass");
  });

  test("fails a last step into the band far bigger than the speed before it would carry", () => {
    const finding = one(snapped, frames(800), check);
    expect(finding).toMatchObject({ status: "fail", reason: "snap" });
    expect(finding.observed).toBeCloseTo(5, 5);
    expect(finding.at).toBeGreaterThanOrEqual(500);
  });

  test("never passes a landing whose approach fell in a gap, where a jump could hide", () => {
    const hidden = (t: number) => (t <= 300 ? 80 + t * 0.02 : t < 420 ? 90 : 100);
    expect(one(hidden, without(frames(700), 301, 399), check)).toMatchObject({ status: "inconclusive", reason: "gap" });
  });

  test("never lets a dropped frame turn a snap into a pass", () => {
    const jumps = (t: number) => (t < 480 ? 46 + t * 0.1 : 100);
    expect(one(jumps, frames(800, 16), check)).toMatchObject({ status: "fail", reason: "snap" });
    expect(one(jumps, without(frames(800, 16), 464, 464), check)).toMatchObject({ status: "inconclusive", reason: "dropped-frame", at: 448 });
  });

  test("calls a step across a gap in the samples inconclusive, never a snap", () => {
    const finding = one(glide, without(frames(800), 430, 510), check);
    expect(finding).toMatchObject({ status: "inconclusive", reason: "gap" });
    expect(finding.at).toBeGreaterThan(410);
  });

  test("will not judge a landing from frames too coarse to tell a jump from an ease", () => {
    expect(one(snapped, frames(900, 30), check)).toMatchObject({ status: "inconclusive", reason: "coarse-frames", observed: 30, limit: 25 });
    expect(one(snapped, frames(900, 30), { ...check, maxGapMs: 80 }).status).toBe("fail");
  });

  test("says when there was no landing to judge, and fails one that never moved", () => {
    expect(one(t => Math.min(80, t), frames(600), check)).toMatchObject({ status: "inconclusive", reason: "never-landed" });
    expect(one(still, frames(600), check)).toMatchObject({ status: "fail", reason: "never-moved" });
  });
});

describe("reaches and holds its target", () => {
  const check: Check = { check: "settle", track: "x", to: 100, within: 0.5 };

  test("passes a value that lands by the time the action resolves and stays", () => {
    expect(one(glide, uneven(900), check, 520)).toMatchObject({ status: "pass", at: 495 });
  });

  test("fails a value that grows a few pixels after it settled", () => {
    const grows = (t: number) => glide(t) + (t > 700 ? Math.min(3, (t - 700) / 20) : 0);
    expect(one(grows, frames(900), check, 520)).toMatchObject({ status: "fail", reason: "outside-band", observed: 103 });
  });

  test("fails a value still moving when it should have landed, or one that never got there", () => {
    const late = one(glide, frames(900), check, 300);
    expect(late).toMatchObject({ status: "fail", reason: "late", limit: 300 });
    expect(late.observed).toBeCloseTo(500, 6);
    expect(one(t => Math.min(90, glide(t)), frames(900), check, 520)).toMatchObject({ status: "fail", reason: "outside-band" });
  });

  test("allows a spring to swing through the band before it settles, by when the scenario says", () => {
    expect(one(spring, frames(1400), { ...check, within: 1, byMs: 800 }).status).toBe("pass");
  });

  test("calls it inconclusive when the element was gone, a gap could hide a departure, or no sample shows it in place by its deadline", () => {
    const unsure = (reason: string) => ({ status: "inconclusive", reason });
    expect(one(t => (t > 600 ? null : glide(t)), frames(900), check, 700)).toMatchObject(unsure("unseen-at-deadline"));
    expect(one(t => (t > 700 ? null : glide(t)), frames(900), check, 520)).toMatchObject(unsure("gap"));
    expect(one(glide, without(frames(900), 450, 540), check, 520)).toMatchObject(unsure("gap"));
    expect(one(t => (t < 208 ? null : 100), frames(600), { ...check, byMs: 200 })).toMatchObject(unsure("unseen-at-deadline"));
    expect(analyze(trace(glide, frames(900), 520, 1100), [check])[0]).toMatchObject(unsure("gap"));
    expect(one(glide, without(frames(900), 650, 760), check, 520)).toMatchObject(unsure("gap"));
  });
});

describe("overshoot", () => {
  const check: Check = { check: "overshoot", track: "x", to: 100, max: 2 };

  test("fails a spring that swings further past its target than allowed, and says how far and when", () => {
    const finding = one(spring, frames(1200), check);
    expect(finding).toMatchObject({ status: "fail", reason: "overshoot", limit: 2 });
    expect(finding.observed).toBeGreaterThan(6.5);
    expect(finding.observed).toBeLessThan(6.7);
    expect(finding.at).toBeGreaterThan(130);
    expect(finding.at).toBeLessThan(160);
  });

  test("passes it within its limit, and the shrinking direction too", () => {
    expect(one(spring, frames(1200), { ...check, max: 8 }).status).toBe("pass");
    expect(one(t => 100 - glide(t), frames(800), { ...check, to: 0, max: 0.1 }).status).toBe("pass");
  });

  test("calls a gap where the peak could hide inconclusive, even one that ends as the value nears its target", () => {
    const loose = { ...check, max: 8 };
    expect(one(spring, without(frames(1200), 100, 200), loose)).toMatchObject({ status: "inconclusive", reason: "gap" });
    expect(one(spring, without(frames(1200), 40, 110), loose)).toMatchObject({ status: "inconclusive", reason: "gap" });
    // Fast early, then creeping: a gap near the target leaves speed enough to swing past it and back unseen.
    const creeps = (t: number) => (t < 80 ? t : Math.min(100, 80 + (t - 80) * 0.05));
    expect(one(creeps, without(frames(800), 280, 380), { ...check, max: 1 })).toMatchObject({ status: "inconclusive", reason: "gap" });
    // At its fastest across the gap, there is no speed to spare for an overshoot.
    expect(one(t => Math.min(100, t / 5), without(frames(800), 300, 400), { ...check, max: 1 }).status).toBe("pass");
  });

  test("calls an unwatched end inconclusive, where it could carry on past the target", () => {
    expect(analyze(trace(t => Math.min(100, t / 5), frames(500), 0, 700), [{ ...check, max: 1 }])[0]).toMatchObject({ status: "inconclusive", reason: "gap" });
  });

  test("has no direction to overshoot in when it starts on its target", () => {
    expect(one(t => 100 + smooth(Math.min(1, t / 400)), frames(600), check)).toMatchObject({ status: "inconclusive", reason: "started-on-target" });
  });
});

test("runs each check on its own value, in the order given", () => {
  const both = parseTrace({ version: 1, names: ["a", "b"], actionEnd: 520, end: 900, frames: frames(900).map(t => ({ t, values: [glide(t), spring(t)] })) });
  const findings = analyze(both, [
    { check: "settle", track: "b", to: 100, within: 2, byMs: 600 },
    { check: "stall", track: "a" },
  ]);
  expect(findings.map(({ check, track, status }) => [check, track, status])).toEqual([
    ["settle", "b", "pass"],
    ["stall", "a", "pass"],
  ]);
});

test("refuses an option no motion could meet, naming it, before judging anything", () => {
  const judged = trace(glide, frames(800));
  expect(() => analyze(judged, [{ check: "stall", track: "x", windowMs: 0 }])).toThrow('Curve: stall on "x" needs windowMs more than 0 ms; got 0.');
  expect(() => analyze(judged, [{ check: "stall", track: "x", slowerThan: 1.5 }])).toThrow("slowerThan between 0 and 1");
  expect(() => analyze(judged, [{ check: "settle", track: "x", to: Number.NaN, within: 1 }])).toThrow("to a number; got NaN");
  expect(() => analyze(judged, [{ check: "settle", track: "x", to: 1, within: 1 }, { check: "overshoot", track: "x", to: 1, max: -1 }])).toThrow("max 0 or more");
});

describe("where each rule's edge lies", () => {
  const stallCheck: Check = { check: "stall", track: "x" };
  const snapCheck: Check = { check: "snap", track: "x", to: 100, within: 0.5 };
  const settleCheck: Check = { check: "settle", track: "x", to: 100, within: 0.5 };
  const overshootCheck: Check = { check: "overshoot", track: "x", to: 100, max: 1 };

  test("judges a motion the same wherever its values start", () => {
    const at = (x: (t: number) => number | null) => (t: number) => (x(t) === null ? null : x(t)! + 300);
    const moved = (check: Check) => ({ ...check, ...("to" in check ? { to: check.to + 300 } : {}) }) as Check;
    for (const [x, check, status] of [
      [glide, stallCheck, "pass"],
      [stalls, stallCheck, "fail"],
      [glide, snapCheck, "pass"],
      [snapped, snapCheck, "fail"],
      [glide, settleCheck, "pass"],
      [spring, overshootCheck, "fail"],
      [glide, overshootCheck, "pass"],
    ] as const) {
      expect(one(at(x), frames(1200), moved(check), 600).status).toBe(status);
    }
  });

  test("measures a motion's pace from when it left to when it came to rest, so a long wait or hold does not hide a crawl", () => {
    // 0.2 per ms, then 0.02 for 100 ms (10% of the pace), then on: a dip only against the moving time's pace.
    const crawl = (t: number) => (t < 600 ? 0 : t < 800 ? (t - 600) * 0.2 : t < 900 ? 40 + (t - 800) * 0.02 : Math.min(100, 42 + (t - 900) * 0.2));
    for (const offset of [0, 300]) {
      const finding = one(t => crawl(t) + offset, frames(2400), stallCheck);
      expect(finding).toMatchObject({ status: "fail", reason: "stall" });
      expect(finding.observed).toBeCloseTo(0.12, 1);
    }
  });

  test("judges a motion out and back as one motion; a gap can hide a pause between moves only where it has time to go out or back and pause there", () => {
    expect(one(t => (t < 600 ? 100 * Math.sin((Math.PI * t) / 600) : 0), frames(900), stallCheck).status).toBe("pass");
    expect(one(glide, without(frames(800), 60, 100), stallCheck).status).toBe("pass");
    // Out 25 and back to where the glide went on, slowly enough to count as a pause.
    expect(one(glide, without(frames(800), 60, 160), stallCheck)).toMatchObject({ status: "inconclusive", reason: "gap", at: 50 });
    // Held since it landed, and then back more than a tenth of the way before coming in again.
    expect(one(glide, without(frames(800), 600, 650), stallCheck)).toMatchObject({ status: "inconclusive", reason: "gap" });
    expect(one(glide, without(frames(800), 505, 560), stallCheck)).toMatchObject({ status: "inconclusive", reason: "gap" });
  });

  test("finds a dip shorter than its window, and none after a move too small to count", () => {
    const stop = (pause: number) => (t: number) => (t < 200 ? t * 0.2 : t < 200 + pause ? 40 : Math.min(100, 40 + (t - 200 - pause) * 0.2));
    expect(one(stop(40), frames(900, 4), { ...stallCheck, forMs: 30 })).toMatchObject({ status: "fail", reason: "stall" });
    const nudge = (t: number) => (t < 25 ? t * 0.2 : t < 125 ? 5 : Math.min(100, 5 + (t - 125) * 0.2));
    expect(one(nudge, frames(900), stallCheck).status).toBe("pass");
  });

  test("lets a gap pass where the motion was too fast to pause in it, but not one a seen slow spell runs into", () => {
    expect(one(t => Math.min(100, t / 5), without(frames(800), 200, 260), stallCheck).status).toBe("pass");
    // 44 ms seen still, then a 32 ms gap that has time for the 4 ms more a dip needs.
    const held = (t: number) => (t < 100 ? t * 0.4 : t < 170 ? 40 : Math.min(100, 40 + (t - 170) * 0.4));
    const watched = { ...stallCheck, maxGapMs: 20 };
    expect(one(held, frames(600, 4), watched)).toMatchObject({ status: "fail", reason: "stall" });
    expect(one(held, without(frames(600, 4), 145, 172), watched)).toMatchObject({ status: "inconclusive", reason: "gap", at: 144 });
    expect(one(held, without(frames(600, 4), 98, 125), watched)).toMatchObject({ status: "inconclusive", reason: "gap", at: 96 });
  });

  test("calls a gap inconclusive where a pause could hide beyond both its ends, further along than either", () => {
    // Out to 12, held there for 60 ms, back to 6, then on to 100: both ends of the gap fall short of the 10 a first move needs.
    const outAndBack = (t: number) => (t < 30 ? t * 0.4 : t < 90 ? 12 : t < 105 ? 12 - (t - 90) * 0.4 : Math.min(100, 6 + (t - 105) * 0.4));
    const watched = { ...stallCheck, maxGapMs: 20 };
    expect(one(outAndBack, frames(600, 4), watched)).toMatchObject({ status: "fail", reason: "stall" });
    expect(one(outAndBack, without(frames(600, 4), 10, 100), watched)).toMatchObject({ status: "inconclusive", reason: "gap", at: 8 });
  });

  test("measures the speed before a landing along its path, so an overshoot coming back in is no snap", () => {
    // Past 2 to 4.85 and back at 1 a frame, then the last 0.11 in: the window before it began at 2.12, where it ends.
    const back = [0, 0, 0, 0, 0, 0.76, 2.12, 3.48, 4.85, 4.11, 3.11, 2.11, 2, 2, 2, 2];
    const data = { version: 1 as const, names: ["x"], actionEnd: 0, end: 135, frames: back.map((x, index) => ({ t: index * 9, values: [x] })) };
    const check: Check = { check: "snap", track: "x", to: 2, within: 0, allowedSpeedup: 1, windowMs: 37, maxGapMs: 22.5 };
    expect(analyze(parseTrace(data), [check])[0]).toMatchObject({ status: "pass" });
  });

  test("judges a snap the same with a frame dropped from its approach, its landing, or its end: never a pass it would not get, nor a fail it might not", () => {
    const judged = (xs: number[], every: number, check: Check, keep: (index: number) => boolean = () => true, end = (xs.length - 1) * every) =>
      analyze(parseTrace({ version: 1, names: ["x"], actionEnd: 0, end, frames: xs.map((x, index) => ({ t: index * every, values: [x] })).filter((_, index) => keep(index)) }), [check])[0]!.status;
    // A dropped frame in a short window leaves no frame at the usual pace to bound the speed before the landing.
    const approach = [...Array<number>(20).fill(0), -0.7421722511217572, -1.1680290160938052, -1.0575550619582619, -0.9781046304867907, -0.9886112452319554, ...Array<number>(35).fill(-1)];
    const tight: Check = { check: "snap", track: "x", to: -1, within: 0, allowedStep: 0, allowedSpeedup: 1, windowMs: 8, maxGapMs: 45 };
    expect(judged(approach, 18, tight)).toBe("fail");
    expect(judged(approach, 18, tight, index => index !== 23)).not.toBe("pass");
    // Dropped in the landing step, it hides the value slowing to a turn, from which it snapped back in.
    const turns = [0, 4, 8, 10, 9.3, 8.93, 8.85, 8.803, 8.787, 8.794, 8.8165, 8.85, 8.9, 8.95, 9];
    const back: Check = { check: "snap", track: "x", to: 9, within: 0.1836, allowedStep: 0, allowedSpeedup: 2, windowMs: 8 };
    expect(judged(turns, 13, back)).toBe("fail");
    expect(judged(turns, 13, back, index => index !== 9)).toBe("inconclusive");
    // Dropped just before the landing, the last step could have been half as big.
    const eased = [0, 10, 20, 30, 40, 50, 50, 51, 52, 52, 52];
    const soft: Check = { check: "snap", track: "x", to: 52, within: 0.5, allowedStep: 1, allowedSpeedup: 1, windowMs: 16 };
    expect(judged(eased, 16, soft)).toBe("pass");
    expect(judged(eased, 16, soft, index => index !== 7)).not.toBe("fail");
    // An unwatched end can hide the value leaving the band and snapping back in.
    const twice = [0, 20, 40, 60, 80, 90, 99, 100, 100, 100, 90, 100];
    const watched: Check = { check: "snap", track: "x", to: 100, within: 0.5, allowedStep: 2, allowedSpeedup: 0.8, windowMs: 16, maxGapMs: 40 };
    expect(judged(twice, 16, watched)).toBe("fail");
    expect(judged(twice, 16, watched, index => index < 9, 176)).toBe("inconclusive");
  });

  test("calls a pass inconclusive where a gap could hide a faster pace, by which a seen crawl is a pause", () => {
    const crawl = [0, 0, 0, 3, 5, 5, 7, 10, 10, 15, 15, 23, 25, 26, 28, 28, 28, 30, 30, 38, 46];
    const strict: Check = { check: "stall", track: "x", maxGapMs: 40, forMs: 80, slowerThan: 0.8, minMoveShare: 0.25 };
    const judged = (keep: (index: number) => boolean) =>
      analyze(parseTrace({ version: 1, names: ["x"], actionEnd: 0, end: 320, frames: crawl.map((x, index) => ({ t: index * 16, values: [x] })).filter((_, index) => keep(index)) }), [strict])[0]!;
    expect(judged(() => true)).toMatchObject({ status: "fail", reason: "stall", at: 176 });
    // Without the frames at 16 and 32 ms, it could have left as late as 42 ms.
    expect(judged(index => index !== 1 && index !== 2)).toMatchObject({ status: "inconclusive", reason: "gap" });
  });

  test("calls a pass inconclusive where a gap could hide a move further the other way than the motion went", () => {
    // Held at 0 through a 60 ms gap, then 10 on at 0.5 per ms: in the gap it could have gone 15 the other way.
    // Down 23 at 2.3 per ms, then up: the 30 ms gap from -3 to 2 had time to go 30 up, further than the 23 down.
    const jagged = [[0, 4], [10, -19], [20, -3], [50, 2], [70, 9], [80, 12]];
    const data = { version: 1 as const, names: ["x"], actionEnd: 0, end: 80, frames: jagged.map(([t, x]) => ({ t: t!, values: [x!] })) };
    expect(analyze(parseTrace(data), [{ check: "stall", track: "x", maxGapMs: 25 }])[0]).toMatchObject({ status: "inconclusive", reason: "gap", at: 20 });
  });

  test("calls an unwatched end inconclusive only when frames stopped, not when they showed the value hidden", () => {
    const hold = (t: number) => (t < 100 ? t * 0.4 : 40);
    const stalled = parseTrace({ version: 1, names: ["x"], actionEnd: 0, end: 700, frames: [...frames(400).map(t => ({ t, values: [hold(t)] })), { t: 700, values: [null] }] });
    expect(analyze(stalled, [stallCheck])[0]).toMatchObject({ status: "inconclusive", reason: "gap", at: frames(400).at(-1) });
    expect(one(t => (t > 400 ? null : hold(t)), frames(700), stallCheck).status).toBe("pass");
    // Too slow to make a second move of any size in the time left unwatched.
    expect(analyze(trace(t => Math.min(100, t / 20), frames(2100), 0, 2200), [stallCheck])[0]!.status).toBe("pass");
  });

  test("calls a value that never moved inconclusive when a gap or an unwatched end could hold a move and its return", () => {
    expect(one(still, without(frames(600), 200, 300), stallCheck)).toMatchObject({ status: "inconclusive", reason: "gap" });
    expect(analyze(trace(still, frames(400), 0, 600), [stallCheck])[0]).toMatchObject({ status: "inconclusive", reason: "gap", at: frames(400).at(-1) });
    expect(one(still, frames(600), overshootCheck)).toMatchObject({ status: "fail", reason: "never-moved" });
    expect(one(() => 300, frames(600), { ...overshootCheck, to: 400 })).toMatchObject({ status: "fail", reason: "never-moved" });
  });

  test("calls a jump inside a gap inconclusive, since nothing seen bounds how far it went", () => {
    const jump = (t: number) => (t < 120 ? 0 : 100);
    expect(one(jump, without(frames(600), 81, 159), overshootCheck)).toMatchObject({ status: "inconclusive", reason: "gap" });
  });

  test("lets an unwatched end pass overshoot when there was no speed to carry the value past its target", () => {
    expect(analyze(trace(t => Math.min(50, t / 5), frames(500), 0, 700), [overshootCheck])[0]!.status).toBe("pass");
  });

  test("judges a landing that comes before a full window of approach, and one into a band it started in", () => {
    expect(one(t => 300 + (t < 48 ? t / 4 : 100), frames(300, 16), { ...snapCheck, to: 400 })).toMatchObject({ status: "fail", reason: "snap" });
    const leaves = (t: number) => (t < 100 ? 100 - t / 5 : 100 - 20 * (1 - smooth(Math.min(1, (t - 100) / 400))));
    expect(one(leaves, frames(800), snapCheck).status).toBe("pass");
    expect(one(t => Math.max(80, 100 - t / 5), frames(800), snapCheck)).toMatchObject({ status: "inconclusive", reason: "never-landed" });
  });

  test("lets a landing pass whose gaps and dropped frames fell before its approach, but not one with a gap after it landed", () => {
    expect(one(glide, without(frames(800), 120, 200), snapCheck).status).toBe("pass");
    expect(one(glide, without(frames(800), 600, 700), snapCheck)).toMatchObject({ status: "inconclusive", reason: "gap" });
    expect(one(glide, frames(800, 1000 / 60, index => index === 9), { ...snapCheck, allowedStep: 0.1 }).status).toBe("pass");
  });

  test("passes a value that landed before its deadline, whatever gap came before, and one in place from the start", () => {
    expect(one(glide, without(frames(900), 400, 480), settleCheck, 520).status).toBe("pass");
    expect(one(glide, frames(900), settleCheck, 490).status).toBe("pass");
    expect(one(glide, frames(600, 20), settleCheck, 600).status).toBe("pass");
    expect(one(() => 100, frames(600), settleCheck, 300).status).toBe("pass");
  });

  test("judges exactly four samples, and frames exactly maxGapMs apart", () => {
    expect(one(glide, [0, 300, 500, 600], { ...settleCheck, maxGapMs: 300 }, 550).status).toBe("pass");
    expect(one(glide, frames(900, 50), settleCheck, 520)).not.toMatchObject({ reason: "coarse-frames" });
  });

  test("names the values a trace has when a check asks for one it lacks", () => {
    const both = parseTrace({ version: 1, names: ["a", "b"], actionEnd: 0, end: 0, frames: [] });
    expect(() => analyze(both, [{ check: "settle", track: "c", to: 1, within: 0 }])).toThrow('Curve: no value named "c" in the trace; it has a, b.');
  });

  test.each([
    ["stall", "maxGapMs", 0, 0.001, "more than 0 ms"],
    ["stall", "slowerThan", 0, 0.5, "between 0 and 1"],
    ["stall", "slowerThan", 1, 0.99, "between 0 and 1"],
    ["stall", "forMs", 0, 1, "more than 0 ms"],
    ["stall", "minMoveShare", 0, 0.01, "more than 0 and at most 0.5"],
    ["stall", "minMoveShare", 0.51, 0.5, "more than 0 and at most 0.5"],
    ["stall", "windowMs", 0, 1, "more than 0 ms"],
    ["snap", "within", -0.1, 0, "0 or more"],
    ["snap", "allowedStep", -1, 0, "0 or more"],
    ["snap", "allowedSpeedup", 0, 0.5, "more than 0"],
    ["settle", "byMs", -1, 0, "a time of 0 ms or later"],
    ["overshoot", "max", -1, 0, "0 or more"],
  ] as const)("%s refuses %s of %d, and takes %d", (check, name, refused, taken, expected) => {
    const base = { check, track: "x", to: 100, within: 0.5, max: 1 } as Check;
    const judged = trace(glide, frames(800));
    expect(() => analyze(judged, [{ ...base, [name]: refused } as Check])).toThrow(`Curve: ${check} on "x" needs ${name} ${expected}; got ${refused}.`);
    expect(() => analyze(judged, [{ ...base, [name]: taken } as Check])).not.toThrow();
  });
});

describe("what an incomplete recording must never pass", () => {
  const at = (points: [number, number | null][], end = points.at(-1)![0]) => parseTrace({ version: 1, names: ["x"], actionEnd: 0, end, frames: points.map(([t, x]) => ({ t, values: [x] })) });
  const sixteen = (xs: (number | null)[]) => xs.map((x, index) => [index * 16, x] as [number, number | null]);

  test("snap: a frame dropped where the lookback begins does not lend the landing the faster motion before it", () => {
    const landing = sixteen([0, 30, 80, 93, 94, 94.5, 95, 100, 100, 100, 100, 100, 100]);
    const check: Check = { check: "snap", track: "x", to: 100, within: 0.5 };
    expect(analyze(at(landing), [check])[0]).toMatchObject({ status: "fail", reason: "snap" });
    expect(analyze(at(landing.filter(([t]) => t !== 48)), [check])[0]).toMatchObject({ status: "inconclusive", reason: "dropped-frame" });
  });

  test("snap: a gap after the landing could hide the value leaving the band and snapping back", () => {
    const check: Check = { check: "snap", track: "x", to: 100, within: 0.5 };
    const back = (t: number) => (t < 112 ? Math.min(100, t) : t < 160 ? 100 : t < 216 ? 100 - (t - 160) / 9 : 100);
    expect(one(back, without(frames(400, 16), 145, 239), check)).toMatchObject({ status: "inconclusive", reason: "gap", at: 144 });
  });

  test("stall: a pause can run across two gaps, which neither could hide alone", () => {
    const paused = (t: number) => (t < 120 ? t * 0.5 : t < 200 ? 60 : Math.min(120, 60 + (t - 200) * 0.5));
    const check: Check = { check: "stall", track: "x" };
    expect(one(paused, frames(480, 16), check)).toMatchObject({ status: "fail", reason: "stall" });
    const kept = frames(480, 16).filter(t => t <= 80 || t === 160 || t >= 240);
    expect(one(paused, kept, check)).toMatchObject({ status: "inconclusive", reason: "gap", at: 80 });
  });

  test("stall: frames too far apart to time a pause are no basis for a pass", () => {
    const paused = (t: number) => (t < 120 ? t * 0.5 : t < 197 ? 60 : Math.min(120, 60 + (t - 197) * 0.5));
    for (const phase of [0, 11, 22]) {
      expect(one(paused, frames(560, 33).map(t => t + phase), { check: "stall", track: "x" }).status).not.toBe("pass");
    }
  });

  test("never-moved: a value first seen after frames stopped coming could have moved before it", () => {
    expect(analyze(at([[0, null], [128, 5], [144, 5], [160, 5], [176, 5]]), [{ check: "stall", track: "x" }])[0]).toMatchObject({ status: "inconclusive", reason: "gap", at: 0 });
    expect(analyze(at(sixteen([null, null, 5, 5, 5, 5, 5])), [{ check: "stall", track: "x" }])[0]).toMatchObject({ status: "fail", reason: "never-moved" });
  });
});

test("checking tracks together preserves their order and each check's gap tolerance", () => {
  const recorded = parseTrace({
    version: 1, names: ["x", "y"], actionEnd: 100, end: 180,
    frames: [0, 20, 40, 60, 80, 100, 180].map(t => ({ t, values: [Math.min(t, 100), 0] })),
  });
  const settle: Check = { check: "settle", track: "x", to: 100, within: 0 };
  const checks: Check[] = [settle, { ...settle, maxGapMs: 80 }, { ...settle, track: "y", maxGapMs: 80 }, settle];
  const together = analyze(recorded, checks);
  expect(together.map(finding => finding.status)).toEqual(["inconclusive", "pass", "fail", "inconclusive"]);
  expect(together).toEqual(checks.flatMap(check => analyze(recorded, [check])));
});

test("judges a recording of a million frames, more than can be spread into Math.max", () => {
  const long = trace(glide, frames(1_000_000 * (1000 / 60)));
  const checks: Check[] = [
    { check: "stall", track: "x" },
    { check: "snap", track: "x", to: 100, within: 0.5 },
  ];
  expect(analyze(long, checks).map(({ status }) => status)).toEqual(["pass", "pass"]);
});
