import { afterAll, beforeAll, expect, test } from "bun:test";
import { MotionValue } from "../motion/motionValue";
import { turnIcon } from "./FilterIcon";

let clock = 0;
const frames: FrameRequestCallback[] = [];
const realNow = Object.getOwnPropertyDescriptor(performance, "now");
const realFrame = globalThis.requestAnimationFrame;

/** Runs the frames of the next `ms`. Each waits for the tasks before it, as a browser's would. */
async function run(ms: number) {
  for (const end = clock + ms; clock < end; ) {
    await new Promise(resolve => setImmediate(resolve));
    clock = Math.min(end, clock + 16);
    for (const callback of frames.splice(0)) callback(clock);
  }
  await new Promise(resolve => setImmediate(resolve));
}

beforeAll(() => {
  Object.defineProperty(performance, "now", { value: () => clock, configurable: true });
  globalThis.requestAnimationFrame = callback => frames.push(callback);
});

afterAll(async () => {
  await run(1000);
  if (realNow) Object.defineProperty(performance, "now", realNow);
  else delete (performance as { now?: unknown }).now;
  globalThis.requestAnimationFrame = realFrame;
});

test("a fold turned round before its first frame leaves the icon as it was", async () => {
  const fold = new MotionValue(0);
  turnIcon(fold, true, false);
  turnIcon(fold, false, false);
  await run(400);
  expect(fold.get()).toBe(0);

  turnIcon(fold, true, false);
  clock += 8;
  await new Promise(resolve => setImmediate(resolve));
  turnIcon(fold, false, false);
  await run(400);
  expect(fold.get()).toBe(0);
});

test("a fold turned round partway goes back from there, in less time", async () => {
  const fold = new MotionValue(0);
  turnIcon(fold, true, false);
  await run(48);
  const turned = fold.get();
  expect(turned).toBeGreaterThan(0.1);
  expect(turned).toBeLessThan(0.6);
  turnIcon(fold, false, false);
  await run(16);
  expect(fold.get()).toBeLessThan(turned);
  await run(176);
  expect(fold.get()).toBe(0);
});
