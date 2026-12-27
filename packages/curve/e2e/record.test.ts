import { beforeEach, describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import { analyze, installClock, record, type Check, type Time, type Track } from "../src/index.ts";
import { animate, BOX, BOX_X, browser, openPage, page, refusal, useBrowser } from "./page.ts";

// Curve end to end, in a real browser: installClock, record a motion on Curve's clock, check it.

// What Curve makes of a recording is its own doing, the same in any engine.
describe("in one engine", () => {
  // As fast as it can paint, which records the same.
  useBrowser(chromium, ["--disable-frame-rate-limit"]);

  describe("checks on real motion", () => {
    beforeEach(openPage);

    test("passes a smooth eased move on every check", async () => {
      await page.setContent(BOX);
      const trace = await record(page, animate([{ transform: "translateX(0)" }, { transform: "translateX(200px)" }], 500, "ease-in-out"), { tracks: BOX_X, tailMs: 200 });
      const checks: Check[] = [
        { check: "stall", track: "box.x" },
        { check: "snap", track: "box.x", to: 200, within: 0.5 },
        { check: "settle", track: "box.x", to: 200, within: 0.5 },
        { check: "overshoot", track: "box.x", to: 200, max: 0.5 },
      ];
      expect(analyze(trace, checks).map(({ check, status, message }) => [check, status, message])).toEqual(checks.map(({ check }) => [check, "pass", expect.any(String)]));
    }, 10_000);

    test("fails a move that holds part way and then goes on", async () => {
      await page.setContent(BOX);
      const held = [{ transform: "translateX(0)" }, { transform: "translateX(100px)", offset: 0.35 }, { transform: "translateX(100px)", offset: 0.65 }, { transform: "translateX(200px)" }];
      const trace = await record(page, animate(held, 700), { tracks: BOX_X, tailMs: 100 });
      expect(analyze(trace, [{ check: "stall", track: "box.x" }])[0]).toMatchObject({ status: "fail", reason: "stall" });
    }, 10_000);

    test("fails a move that eases most of the way and then jumps the rest", async () => {
      await page.setContent(BOX);
      const jump = async (time: Time) => {
        await animate([{ transform: "translateX(0)" }, { transform: "translateX(180px)" }], 400, "ease-out")(time);
        await page.evaluate(() => {
          const box = document.querySelector<HTMLElement>("#box")!;
          box.getAnimations().forEach(animation => animation.cancel());
          box.style.transform = "translateX(200px)";
        });
      };
      const trace = await record(page, jump, { tracks: BOX_X, tailMs: 200 });
      expect(analyze(trace, [{ check: "snap", track: "box.x", to: 200, within: 0.5 }])[0]).toMatchObject({ status: "fail", reason: "snap", observed: 20 });
    }, 10_000);

    test("reads one box per frame and keeps track order when the element is replaced", async () => {
      await page.setContent(BOX);
      await page.evaluate(() => {
        const box = document.querySelector("#box")!;
        const measure = box.getBoundingClientRect.bind(box);
        box.getBoundingClientRect = () => {
          if (box.hasAttribute("measured")) throw new Error("measured twice");
          box.setAttribute("measured", "");
          return measure();
        };
      });
      const tracks: Track[] = [
        ...BOX_X,
        { name: "missing", selector: "#missing", property: "y" },
        { name: "width", selector: "#box", property: "width" },
        { name: "opacity", selector: "#box", property: "opacity" },
        { name: "scale", selector: "#box", property: "scale" },
      ];
      const replace = () => page.evaluate(() => {
        document.querySelector("#box")!.outerHTML = '<div id="box" style="position:absolute;left:12px;width:40px;height:10px;opacity:0.5;transform-origin:left;transform:scale(2);scale:-1.5"></div>';
      });
      const trace = await record(page, replace, { tracks, tailMs: 10, frameMs: 10 });
      expect(trace.names).toEqual(tracks.map(track => track.name));
      expect(trace.frames.map(frame => frame.values)).toEqual([[0, null, 100, 1, 1], [-108, null, 120, 0.5, 3]]);
    });

    test("reads a hidden element as missing, at every frame on the grid, as plain JSON", async () => {
      await page.setContent(BOX);
      const hide = async (time: Time) => {
        await time.advance(100);
        await page.evaluate(() => void (document.querySelector<HTMLElement>("#box")!.style.visibility = "hidden"));
      };
      const trace = await record(page, hide, { tracks: [...BOX_X, { name: "none", selector: "#nothing", property: "y" }], tailMs: 150, frameMs: 10 });
      const values = trace.frames.map(({ values }) => values);
      expect(values[0]).toEqual([0, null]);
      expect(values.at(-1)).toEqual([null, null]);
      expect(trace.frames.map(({ t }) => t)).toEqual(Array.from({ length: 26 }, (_, index) => index * 10));
      expect([trace.actionEnd, trace.end]).toEqual([100, 250]);
      expect(JSON.parse(JSON.stringify(trace))).toEqual(trace);
    }, 10_000);
  });

  describe("the recording", () => {
    beforeEach(openPage);

    test("surfaces the action's own error and leaves the page free to record again", async () => {
      await page.setContent(BOX);
      expect(await refusal(record(page, () => Promise.reject(new Error("the button was not there")), { tracks: BOX_X, tailMs: 0 }))).toContain("the button was not there");
      expect((await record(page, async () => {}, { tracks: BOX_X, tailMs: 0 })).frames.length).toBe(1);
    });

    test("refuses a second recording on a page that is still recording", async () => {
      await page.setContent(BOX);
      const first = record(page, time => time.advance(100), { tracks: BOX_X, tailMs: 0 });
      expect(await refusal(record(page, async () => {}, { tracks: BOX_X, tailMs: 0 }))).toContain("Curve is already recording");
      expect((await first).frames.length).toBe(7);
    });

    test("says how to wait when the action waits on motion with time held, and when until never comes true", async () => {
      await page.setContent(BOX);
      expect(await refusal(record(page, time => time.until(() => false, undefined, { withinMs: 100 }), { tracks: BOX_X, tailMs: 0 }))).toContain("time.until's predicate was still false after 100 ms of page time");
      const waiting = () => page.evaluate(() => document.querySelector("#box")!.animate([{ opacity: 0 }, { opacity: 1 }], 100).finished.then(() => {}));
      expect(await refusal(record(page, waiting, { tracks: BOX_X, tailMs: 0 }))).toContain("without moving the page's time");
    }, 30_000);

    test("refuses to move time from a recording that has ended", async () => {
      await page.setContent(BOX);
      let kept: Time | undefined;
      await record(page, async time => void (kept = time), { tracks: BOX_X, tailMs: 0 });
      const next = record(page, time => time.advance(50), { tracks: BOX_X, tailMs: 0 });
      expect(await refusal(kept!.advance(10))).toContain("this recording has ended");
      expect((await next).end).toBe(50);
    });

    test("never lets an action left over from a document the tab moved on from move or cancel the recording in the next", async () => {
      await page.setContent(BOX);
      let resume!: () => void;
      const resumed = new Promise<void>(resolve => (resume = resolve));
      let moved!: () => void;
      const navigated = new Promise<void>(resolve => (moved = resolve));
      const first = record(
        page,
        async time => {
          await page.goto(`data:text/html,${BOX}`);
          moved();
          await resumed;
          await time.advance(10);
        },
        { tracks: BOX_X, tailMs: 0 },
      ).catch((error: Error) => error.message);
      await navigated;
      const second = record(
        page,
        async time => {
          resume();
          await first;
          await time.advance(50);
        },
        { tracks: BOX_X, tailMs: 0 },
      );
      expect(await first).toContain("that recording has ended; another one is running now");
      expect((await second).end).toBe(50);
    }, 20_000);

    test("puts Curve's clock in the pages a tab loads once, however many times it is installed", async () => {
      const scripts: string[] = [];
      const tab = { evaluate: <R,>() => Promise.resolve(undefined as R), addInitScript: ({ content }: { content: string }) => Promise.resolve(void scripts.push(content)) };
      await Promise.all([installClock(tab), installClock(tab)]);
      await installClock(tab);
      expect(scripts.length).toBe(1);
    });
  });

  test("refuses a page without Curve's clock", async () => {
    const bare = await browser.newPage();
    expect(await refusal(record(bare, async () => {}, { tracks: BOX_X, tailMs: 0 }))).toContain("call installClock(page) before the page loads");
    await bare.close();
  });
});

test("refuses tracks or times it could not record, before touching the page", async () => {
  const untouched = { evaluate: () => Promise.reject(new Error("touched the page")), addInitScript: () => Promise.reject(new Error("touched the page")) };
  await expect(record(untouched, async () => {}, { tracks: [], tailMs: 0 })).rejects.toThrow("tracks need one or more values with unique names");
  await expect(record(untouched, async () => {}, { tracks: [...BOX_X, ...BOX_X], tailMs: 0 })).rejects.toThrow('got ["box.x","box.x"]');
  await expect(record(untouched, async () => {}, { tracks: BOX_X, tailMs: -1 })).rejects.toThrow("tailMs should be 0 or more");
  await expect(record(untouched, async () => {}, { tracks: BOX_X, tailMs: 0, frameMs: 0 })).rejects.toThrow("frameMs should be more than 0");
});
