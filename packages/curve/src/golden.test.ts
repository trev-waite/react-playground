import { expect, test } from "bun:test";
import { frames, glide, one, snapped, spring, still, teleports, trace, stalls, uneven, without, type Motion } from "./fixtures.ts";
import { analyze, parseTrace, type Check, type FailReason, type Finding, type InconclusiveReason } from "./index.ts";

/**
 * How every kind of finding reads, pinned in __snapshots__. A change to a
 * message shows up as a diff to review; accept it with `bun test --update-snapshots`.
 */

const stallCheck: Check = { check: "stall", track: "x" };
const snapCheck: Check = { check: "snap", track: "x", to: 100, within: 0.5 };
const jumpCheck: Check = { check: "jump", track: "x" };
const settleCheck: Check = { check: "settle", track: "x", to: 100, within: 0.5 };
const overshootCheck: Check = { check: "overshoot", track: "x", to: 100, max: 2 };
const jumps: Motion = t => (t < 480 ? 46 + t * 0.1 : 100);

const catalogue: Record<string, () => Finding> = {
  "stall: one eased motion": () => one(glide, frames(800), stallCheck),
  "stall: a stop part way": () => one(stalls, frames(900), stallCheck),
  "stall: a stop inside a gap": () => one(stalls, without(frames(900), 260, 390), stallCheck),
  "stall: a pause could hide between moves": () => one(t => (t < 200 ? t / 5 : t < 330 ? 40 + (t - 200) / 50 : Math.min(100, 42.6 + (t - 330) / 5)), without(frames(800), 201, 329), stallCheck),
  "stall: frames stopped after a hold": () => analyze(trace(t => Math.min(40, t * 0.4), frames(400), 0, 700), [stallCheck])[0]!,
  "stall: never moved": () => one(still, frames(600), stallCheck),
  "stall: too few samples": () => one(still, [0, 20, 40], stallCheck),
  "stall: samples too far apart": () => one(still, frames(600, 120), stallCheck),
  "jump: one eased motion": () => one(glide, frames(800), jumpCheck),
  "jump: a teleport part way": () => one(teleports, frames(800), jumpCheck),
  "jump: a dropped frame beside it": () => one(teleports, without(frames(800), 310, 320), jumpCheck),
  "jump: a gap that could hide one": () => one(glide, without(frames(800), 600, 650), jumpCheck),
  "snap: an eased landing": () => one(glide, frames(800), snapCheck),
  "snap: a jump into the band": () => one(snapped, frames(800), snapCheck),
  "snap: a landing inside a gap": () => one(glide, without(frames(800), 430, 510), snapCheck),
  "snap: a dropped frame before the landing": () => one(jumps, without(frames(800, 16), 464, 464), snapCheck),
  "stall: frames too coarse to judge": () => one(stalls, frames(900, 30), stallCheck),
  "snap: frames too coarse to judge": () => one(snapped, frames(900, 30), snapCheck),
  "snap: never moved": () => one(still, frames(600), snapCheck),
  "snap: never reached the band": () => one(t => Math.min(80, t), frames(600), snapCheck),
  "settle: lands and holds": () => one(glide, uneven(900), settleCheck, 520),
  "settle: drifts out after landing": () => one(t => glide(t) + (t > 700 ? Math.min(3, (t - 700) / 20) : 0), frames(900), settleCheck, 520),
  "settle: lands after its deadline": () => one(glide, frames(900), settleCheck, 300),
  "settle: never reached its band": () => one(t => Math.min(90, glide(t)), frames(900), settleCheck, 520),
  "settle: a gap across its deadline": () => one(glide, without(frames(900), 470, 520), settleCheck, 510),
  "settle: last seen before its deadline": () => one(t => (t > 600 ? null : glide(t)), frames(900), settleCheck, 700),
  "settle: first seen after its deadline": () => one(t => (t < 208 ? null : 100), frames(600), { ...settleCheck, byMs: 200 }),
  "settle: an unwatched end": () => analyze(trace(glide, frames(900), 520, 1100), [settleCheck])[0]!,
  "overshoot: within its limit": () => one(spring, frames(1200), { ...overshootCheck, max: 8 }),
  "overshoot: past its limit": () => one(spring, frames(1200), overshootCheck),
  "overshoot: a peak that could hide in a gap": () => one(spring, without(frames(1200), 100, 200), { ...overshootCheck, max: 8 }),
  "overshoot: values in the hundreds of thousands": () => one(t => 2000 * spring(t), frames(1200), { ...overshootCheck, to: 200000, max: 4000 }),
  "overshoot: never moved": () => one(still, frames(600), overshootCheck),
  "overshoot: an unwatched end": () => analyze(trace(t => Math.min(100, t / 5), frames(400), 0, 700), [overshootCheck])[0]!,
  "overshoot: starts on its target": () => one(t => 100 + t / 1000, frames(600), overshootCheck),
};

/** Every reason a check can give; the type makes a new reason need a line here, and the test makes it need a case above. */
const reasons = {
  stall: true,
  jump: true,
  snap: true,
  overshoot: true,
  "outside-band": true,
  late: true,
  "never-moved": true,
  "few-samples": true,
  "coarse-frames": true,
  gap: true,
  "dropped-frame": true,
  "never-landed": true,
  "started-on-target": true,
  "unseen-at-deadline": true,
} satisfies Record<FailReason | InconclusiveReason, true>;

const findings = Object.entries(catalogue).map(([name, find]) => [name, find()] as const);

test("every finding reads as pinned", () => {
  const round = (value: number | null) => (value === null ? "-" : Number(value.toPrecision(4)));
  const lines = findings.map(([name, { status, at, observed, limit, message, ...rest }]) => {
    const reason = "reason" in rest ? ` ${rest.reason}` : "";
    return `${name}\n  ${status}${reason} at=${round(at)} observed=${round(observed)} limit=${round(limit)}\n  ${message}`;
  });
  expect(`\n${lines.join("\n")}\n`).toMatchSnapshot();
});

test("the catalogue shows every reason a check can give", () => {
  const shown = new Set(findings.flatMap(([, finding]) => ("reason" in finding ? [finding.reason] : [])));
  expect(Object.keys(reasons).filter(reason => !shown.has(reason as keyof typeof reasons))).toEqual([]);
});

test("the README's example findings are what analyze says of its janky motion", async () => {
  const eased = (p: number) => 1 - (1 - p) ** 3;
  const janky = (t: number) => (t < 183 ? 0.8 + 0.08 * eased(t / 183) : t < 250 ? 0.88 : t < 300 ? 0.88 + 0.08 * ((t - 250) / 50) : 1);
  const times = frames(450);
  const recorded = parseTrace({ version: 1, names: ["panel.scale"], actionEnd: 320, end: times.at(-1)!, frames: times.map(t => ({ t, values: [janky(t)] })) });
  const failed = analyze(recorded, [
    { check: "stall", track: "panel.scale" },
    { check: "snap", track: "panel.scale", to: 1, within: 0.001 },
    { check: "settle", track: "panel.scale", to: 1, within: 0.001 },
  ]).flatMap(finding => (finding.status === "fail" ? [`${finding.reason} ${finding.message}`] : []));
  const readme = await Bun.file(new URL("../README.md", import.meta.url)).text();
  expect(readme).toContain(`\`\`\`text\n${failed.join("\n")}\n\`\`\``);
});
