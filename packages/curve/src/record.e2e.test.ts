import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";
import { analyze, record, type Check, type Track } from "./index.ts";

// Curve end to end, in a real browser: inject, record a motion, check it.

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
});

const BOX = `<div id="box" style="position:absolute;left:0;top:0;width:100px;height:100px;background:#000"></div>`;
const track: Track[] = [{ name: "box.x", selector: "#box", property: "x" }];

/** Moves the box along x with `keyframes` over `ms`, and waits for it to finish. */
const animate = (keyframes: Keyframe[], ms: number, easing = "linear") => () =>
  page.evaluate(([keyframes, ms, easing]) => document.querySelector("#box")!.animate(keyframes, { duration: ms, easing, fill: "forwards" }).finished.then(() => {}), [keyframes, ms, easing] as const);

describe("in a real browser", () => {
  test("passes a smooth eased move on every check", async () => {
    await page.setContent(BOX);
    const trace = await record(page, animate([{ transform: "translateX(0)" }, { transform: "translateX(200px)" }], 500, "ease-in-out"), { track, tailMs: 200 });
    const checks: Check[] = [
      { check: "two-stage", value: "box.x" },
      { check: "snap", value: "box.x", to: 200, within: 0.5 },
      { check: "settle", value: "box.x", to: 200, within: 0.5 },
      { check: "overshoot", value: "box.x", to: 200, max: 0.5 },
    ];
    expect(analyze(trace, checks).map(({ check, status, message }) => [check, status, message])).toEqual(checks.map(({ check }) => [check, "pass", expect.any(String)]));
  }, 10_000);

  test("fails a move that holds part way and then goes on", async () => {
    await page.setContent(BOX);
    const held = [{ transform: "translateX(0)" }, { transform: "translateX(100px)", offset: 0.35 }, { transform: "translateX(100px)", offset: 0.65 }, { transform: "translateX(200px)" }];
    const trace = await record(page, animate(held, 700), { track, tailMs: 100 });
    expect(analyze(trace, [{ check: "two-stage", value: "box.x" }])[0]).toMatchObject({ status: "fail", reason: "dip" });
  }, 10_000);

  test("fails a move that eases most of the way and then jumps the rest", async () => {
    await page.setContent(BOX);
    const jump = async () => {
      await animate([{ transform: "translateX(0)" }, { transform: "translateX(180px)" }], 400, "ease-out")();
      await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>("#box")!;
        box.getAnimations().forEach(animation => animation.cancel());
        box.style.transform = "translateX(200px)";
      });
    };
    const trace = await record(page, jump, { track, tailMs: 200 });
    expect(analyze(trace, [{ check: "snap", value: "box.x", to: 200, within: 0.5 }])[0]).toMatchObject({ status: "fail", reason: "snap", observed: 20 });
  }, 10_000);

  test("reads a hidden element as missing, from frames after paint, as plain JSON", async () => {
    await page.setContent(BOX);
    const hide = async () => {
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
      await page.evaluate(() => void (document.querySelector<HTMLElement>("#box")!.style.visibility = "hidden"));
    };
    const trace = await record(page, hide, { track: [...track, { name: "none", selector: "#nothing", property: "y" }], tailMs: 150 });
    const values = trace.frames.map(({ values }) => values);
    expect(values[0]).toEqual([0, null]);
    expect(values.at(-1)).toEqual([null, null]);
    expect(trace.frames.length).toBeGreaterThan(10);
    expect(trace.end).toBeGreaterThanOrEqual(trace.actionEnd + 150);
    expect(JSON.parse(JSON.stringify(trace))).toEqual(trace);
  }, 10_000);
});

describe("the recording", () => {
  test("surfaces the action's own error and leaves the page free to record again", async () => {
    await page.setContent(BOX);
    await expect(record(page, () => Promise.reject(new Error("the button was not there")), { track, tailMs: 0 })).rejects.toThrow("the button was not there");
    expect((await record(page, async () => {}, { track, tailMs: 0 })).frames.length).toBeGreaterThan(0);
  });

  test("refuses a second recording on a page that is still recording", async () => {
    await page.setContent(BOX);
    const first = record(page, () => page.waitForTimeout(100), { track, tailMs: 0 });
    await expect(record(page, async () => {}, { track, tailMs: 0 })).rejects.toThrow("Curve is already recording");
    expect((await first).frames.length).toBeGreaterThan(0);
  });

  test("refuses tracks or a tail it could not record, before touching the page", async () => {
    const untouched = { evaluate: () => Promise.reject(new Error("touched the page")) };
    await expect(record(untouched, async () => {}, { track: [], tailMs: 0 })).rejects.toThrow("track needs one or more values with unique names");
    await expect(record(untouched, async () => {}, { track: [...track, ...track], tailMs: 0 })).rejects.toThrow('got ["box.x","box.x"]');
    await expect(record(untouched, async () => {}, { track, tailMs: -1 })).rejects.toThrow("tailMs should be 0 or more");
  });
});
