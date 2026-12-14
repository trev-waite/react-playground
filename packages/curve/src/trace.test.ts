import { expect, test } from "bun:test";
import { frames, glide, spring } from "./fixtures.ts";
import { analyze, parseTrace, TraceError, type Check, type TraceData } from "./index.ts";

// The contract between any runner and `analyze`: what a trace must be, and that it survives JSON.

const good: TraceData = {
  version: 1,
  names: ["a", "b"],
  actionEnd: 20,
  end: 40,
  frames: [
    { t: 0, values: [0, null] },
    { t: 16, values: [1.5, -2] },
    { t: 33, values: [3, 4] },
  ],
};

test("reads a trace that keeps the contract, keeping only the contract's fields", () => {
  const data = { ...good, from: "a runner", frames: good.frames.map(frame => ({ ...frame, extra: 1 })) };
  expect(parseTrace(data)).toEqual(good as never);
  expect(parseTrace({ ...good, frames: [], actionEnd: 0, end: 0 }).frames).toEqual([]);
});

test("never sees later changes to the data it read", () => {
  const data = structuredClone(good);
  const read = parseTrace(data);
  data.frames[0]!.values[0] = 99;
  data.names.push("c");
  expect(read.frames[0]!.values[0]).toBe(0);
  expect(read.names).toEqual(["a", "b"]);
});

const bad: [string, unknown, string][] = [
  ["not an object", null, ""],
  ["another version", { ...good, version: 2 }, ".version"],
  ["no names", { ...good, names: [] }, ".names"],
  ["a name that is not text", { ...good, names: ["a", 2] }, ".names"],
  ["a name twice", { ...good, names: ["a", "a"] }, ".names"],
  ["an action that ended before it began", { ...good, actionEnd: -1 }, ".actionEnd"],
  ["an action end that is not a number", { ...good, actionEnd: "20" }, ".actionEnd"],
  ["frames that are not a list", { ...good, frames: {} }, ".frames"],
  ["a frame that is not an object", { ...good, frames: [null] }, ".frames[0].t"],
  ["a frame before the first sample", { ...good, frames: [{ t: -1, values: [0, 0] }] }, ".frames[0].t"],
  ["a frame time that is not finite", { ...good, frames: [{ t: Number.NaN, values: [0, 0] }] }, ".frames[0].t"],
  ["two frames at once", { ...good, frames: [good.frames[0], { t: 0, values: [1, 1] }] }, ".frames[1].t"],
  ["frames out of order", { ...good, frames: [good.frames[1], good.frames[0]] }, ".frames[1].t"],
  ["a value missing from a frame", { ...good, frames: [{ t: 0, values: [0] }] }, ".frames[0].values"],
  ["a value that is not a number", { ...good, frames: [{ t: 0, values: [0, "1"] }] }, ".frames[0].values"],
  ["a value that is not finite", { ...good, frames: [{ t: 0, values: [0, Infinity] }] }, ".frames[0].values"],
  ["an end before the last frame", { ...good, end: 30 }, ".end"],
  ["no end", { ...good, end: undefined }, ".end"],
  ["an action that ended after the recording", { ...good, actionEnd: 50 }, ".actionEnd"],
];

test.each(bad)("refuses %s, naming where", (_, data, path) => {
  let error: unknown;
  try {
    parseTrace(data);
  } catch (thrown) {
    error = thrown;
  }
  expect(error).toBeInstanceOf(TraceError);
  expect(error).toMatchObject({ path });
  expect((error as TraceError).message).toStartWith(`Curve: trace${path} should be `);
});

test("says what each part of a bad trace should have been", () => {
  const said = bad.map(([name, data]) => {
    try {
      parseTrace(data);
      return `${name}: read`;
    } catch (error) {
      return `${name}: ${(error as Error).message}`;
    }
  });
  expect(`\n${said.join("\n")}\n`).toMatchSnapshot();
});

test("a trace sent as JSON gives the same findings as the one recorded", () => {
  const recorded = parseTrace({ version: 1, names: ["a", "b"], actionEnd: 520, end: 1200, frames: frames(1200).map(t => ({ t, values: [glide(t), spring(t)] })) });
  const checks: Check[] = [
    { check: "stall", track: "a" },
    { check: "snap", track: "a", to: 100, within: 0.5 },
    { check: "settle", track: "b", to: 100, within: 1, byMs: 800 },
    { check: "overshoot", track: "b", to: 100, max: 2 },
  ];
  expect(analyze(parseTrace(JSON.parse(JSON.stringify(recorded))), checks)).toEqual(analyze(recorded, checks));
});
