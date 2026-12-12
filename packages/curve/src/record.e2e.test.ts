import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chromium, webkit, type Browser, type Page } from "playwright";
import { analyze, installClock, record, type Check, type Time, type Track } from "./index.ts";

// Curve end to end, in a real browser: installClock, record a motion on Curve's clock, check it.

let browser: Browser;
let page: Page;
let awake: ReturnType<typeof setInterval>;

beforeAll(() => {
  // With nothing else scheduled, bun test can wait up to a second before reading each reply from the browser.
  awake = setInterval(() => {}, 10);
});

afterAll(() => clearInterval(awake));

/** Gives each test in the group a new page on Curve's clock. */
const onNewPages = () =>
  beforeEach(async () => {
    await page?.close();
    page = await browser.newPage();
    await installClock(page);
  });

const BOX = `<div id="box" style="position:absolute;left:0;top:0;width:100px;height:100px;background:#000"></div>`;
const BOX_X: Track[] = [{ name: "box.x", selector: "#box", property: "x" }];

/**
 * The message `call` was refused with. Use it, not expect().rejects, for anything a browser settles: bun holds up its
 * event loop inside that call, so a reply already queued there, such as one a new page's first evaluate needs, never arrives.
 */
const refusal = (call: Promise<unknown>) => call.then(() => "not refused", (error: Error) => error.message);

/** Moves the box along x with `keyframes` over `ms`, and waits on the page's time until it is done. */
const animate = (keyframes: Keyframe[], ms: number, easing = "linear") => async (time: Time) => {
  await page.evaluate(([keyframes, ms, easing]) => void document.querySelector("#box")!.animate(keyframes, { duration: ms, easing, fill: "forwards" }), [keyframes, ms, easing] as const);
  await time.until(() => document.getAnimations().every(animation => animation.playState === "finished"));
};

/**
 * Every clock a page can move by at once: a CSS transition, a Web Animation started by a timer, a spring stepped
 * from frame callback times, and a flick whose speed comes from its input events' times.
 */
const EVERY_CLOCK = `
  <div id="css" style="position:absolute;top:0;width:10px;height:10px;transition:transform 400ms cubic-bezier(.3,.7,.4,1)"></div>
  <div id="waapi" style="position:absolute;top:20px;width:10px;height:10px"></div>
  <div id="spring" style="position:absolute;top:40px;width:10px;height:10px"></div>
  <div id="flick" style="position:absolute;top:60px;width:10px;height:10px"></div>
  <script>
    addEventListener("click", () => {
      document.querySelector("#css").style.transform = "translateX(300px)";
      setTimeout(() => document.querySelector("#waapi").animate([{ transform: "none" }, { transform: "translateX(200px)" }], { duration: 250, fill: "forwards", easing: "ease-out" }), 70);
      const spring = document.querySelector("#spring");
      let x = 0, v = 0, last;
      const step = at => {
        const dt = last === undefined ? 0 : (at - last) / 1000;
        last = at;
        v += (-170 * (x - 250) - 18 * v) * dt;
        x += v * dt;
        spring.style.transform = "translateX(" + x + "px)";
        if (Math.abs(x - 250) > 0.01 || Math.abs(v) > 0.01) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    let wheels = [];
    addEventListener("wheel", event => {
      wheels.push([event.timeStamp, event.deltaY]);
      clearTimeout(window.release);
      window.release = setTimeout(() => {
        const [first, lastWheel] = [wheels[0], wheels.at(-1)];
        const speed = wheels.reduce((sum, [, dy]) => sum + dy, 0) / Math.max(lastWheel[0] - first[0], 1);
        const flick = document.querySelector("#flick");
        const start = performance.now();
        const glide = () => {
          const t = Math.min((performance.now() - start) / 300, 1);
          flick.style.transform = "translateX(" + speed * 400 * (1 - (1 - t) ** 3) + "px)";
          if (t < 1) requestAnimationFrame(glide);
        };
        requestAnimationFrame(glide);
        wheels = [];
      }, 120);
    });
  </script>`;
const EVERY_TRACK: Track[] = ["css", "waapi", "spring", "flick"].map(id => ({ name: id, selector: `#${id}`, property: "x" }));

/** Records EVERY_CLOCK after the page has run for `ranMs` of real time, with the page's own time when the action ended. */
async function everyClock(ranMs: number) {
  await page.setContent(EVERY_CLOCK);
  await page.waitForTimeout(ranMs);
  let ended = 0;
  const trace = await record(
    page,
    async time => {
      await page.mouse.click(400, 300);
      await page.mouse.move(400, 300);
      for (let wheel = 0; wheel < 12; wheel++) {
        await page.mouse.wheel(0, 8 + wheel);
        await time.advance(9);
      }
      await time.advance(600);
      ended = await page.evaluate(() => performance.now());
    },
    { tracks: EVERY_TRACK, tailMs: 100 },
  );
  return { trace, ended };
}

// Each engine renders on its own schedule, and a page's time must not show it in either.
for (const engine of [chromium, webkit])
  describe(engine.name(), () => {
    beforeAll(async () => {
      browser = await engine.launch();
    });
    afterAll(() => browser.close());

    describe("on Curve's clock", () => {
      onNewPages();

      test("the same page and action record the same trace, value for value, every run, however long the page ran first", async () => {
        const first = await everyClock(0);
        const { frames, end } = first.trace;
        expect(frames.length).toBe(Math.floor((end + 1e-9) / (1000 / 60)) + 1);
        // Every clock moved: none is still where it started.
        expect(frames.at(-1)!.values.every((value, index) => value !== frames[0]!.values[index])).toBe(true);
        // Real time crosses powers of two between these, where arithmetic on it would round differently.
        for (const ranMs of [300, 1100, 2100, 4200]) {
          await page.close();
          page = await browser.newPage();
          await installClock(page);
          expect(await everyClock(ranMs)).toEqual(first);
        }
      }, 60_000);

      test("what the browser does in the frame after an input or a script's change, such as a resize observer, happens at the time it came", async () => {
        await page.setContent(`${BOX}<script>
          window.seen = [];
          new ResizeObserver(() => seen.push(performance.now() - window.since)).observe(document.querySelector("#box"));
          addEventListener("click", () => (document.querySelector("#box").style.width = document.querySelector("#box").offsetWidth + 10 + "px"));
        </script>`);
        await page.waitForTimeout(50);
        await record(
          page,
          async time => {
            await page.evaluate(() => Object.assign(window, { since: performance.now(), seen: [] }));
            for (let change = 0; change < 6; change++) {
              if (change % 2) await page.mouse.click(50, 50);
              else await page.evaluate(() => void document.querySelector("#box")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
              await time.advance(2);
            }
          },
          { tracks: BOX_X, tailMs: 0 },
        );
        expect(await page.evaluate(() => (window as unknown as { seen: number[] }).seen)).toEqual([0, 2, 4, 6, 8, 10]);
      }, 20_000);

      test("an animation's end comes at the page time it ended, before a later timer, and what its listener changes renders in the next frame", async () => {
        await page.setContent(`
          <style>@keyframes grow { to { transform: translateX(100px) } } .go { animation: grow 20ms linear forwards }</style>
          ${BOX}
          <script>
            window.seen = [];
            const box = document.querySelector("#box");
            const at = what => seen.push(what + " " + (performance.now() - window.since));
            new ResizeObserver(() => window.since !== undefined && at("resized")).observe(box);
            box.addEventListener("animationend", () => {
              at("ended");
              box.style.width = "150px";
            });
            addEventListener("click", () => {
              box.classList.add("go");
              setTimeout(() => at("timer"), 31);
            });
          </script>`);
        await record(
          page,
          async time => {
            await page.evaluate(() => void ((window as unknown as { since: number }).since = performance.now()));
            await page.mouse.click(50, 50);
            // However long the browser then takes to render, as a slow machine's does, after styles were worked out.
            await page.evaluate(() => {
              void getComputedStyle(document.querySelector("#box")!).transform;
              for (let spin = 0; spin < 3e8; spin++);
            });
            await time.advance(60);
          },
          { tracks: BOX_X, tailMs: 0, frameMs: 10 },
        );
        expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(["ended 30", "timer 31", "resized 40"]);
      }, 20_000);

      test("a style the runner's script sets in a microtask after adding an element is the one the element starts with", async () => {
        await page.setContent(BOX);
        const trace = await record(
          page,
          async time => {
            await page.evaluate(() => {
              const late = Object.assign(document.createElement("div"), { id: "late" });
              late.style.cssText = "position:absolute;left:0;width:10px;height:10px;transition:left 1s linear";
              document.body.append(late);
              queueMicrotask(() => (late.style.left = "100px"));
            });
            await time.advance(20);
          },
          { tracks: [{ name: "late.x", selector: "#late", property: "x" }], tailMs: 0, frameMs: 10 },
        );
        expect(trace.frames.map(({ values }) => values[0])).toEqual([null, 100, 100]);
      }, 20_000);

      test("an animation reversed while held, before it has moved, plays back from its end", async () => {
        await page.setContent(BOX);
        await record(
          page,
          async time => {
            await page.evaluate(() => void document.querySelector("#box")!.animate([{ opacity: 0 }, { opacity: 1 }], 1000).reverse());
            await time.advance(30);
            expect(await page.evaluate(() => document.getAnimations().map(({ currentTime, playbackRate }) => [currentTime, playbackRate]))).toEqual([[980, -1]]);
          },
          { tracks: BOX_X, tailMs: 0, frameMs: 10 },
        );
      }, 20_000);

      test("a transition hovering starts begins with the next frame, however long the browser then takes to render", async () => {
        await page.setContent(`<style>#box { transition: transform 20ms linear } #box:hover { transform: translateX(100px) }</style>${BOX}`);
        const trace = await record(
          page,
          async time => {
            await page.mouse.move(50, 50);
            await page.evaluate(() => {
              void getComputedStyle(document.querySelector("#box")!).transform;
              for (let spin = 0; spin < 3e8; spin++);
            });
            await time.advance(40);
          },
          { tracks: BOX_X, tailMs: 0, frameMs: 10 },
        );
        expect(trace.frames.map(({ values }) => values[0])).toEqual([0, 0, 50, 100, 100]);
      }, 20_000);

      test("an animation finished in one recording and reversed in the next plays back from its end, a frame after it turned", async () => {
        await page.setContent(BOX);
        const state = () => page.evaluate(() => document.getAnimations().map(({ playState, currentTime, playbackRate }) => [playState, Number(currentTime), playbackRate]));
        await record(page, animate([{ transform: "none" }, { transform: "translateX(200px)" }], 1000), { tracks: BOX_X, tailMs: 50 });
        expect(await state()).toEqual([["finished", 1000, 1]]);
        await page.waitForTimeout(100);
        await record(
          page,
          async time => {
            // The browser applies the rate reverse asks for at its next frame, so until then the animation still reads 1.
            await page.evaluate(() => document.getAnimations()[0]!.reverse());
            await time.advance((1000 / 60) * 3);
            const [[playState, currentTime, rate]] = (await state()) as [[string, number, number]];
            expect([playState, rate]).toEqual(["running", -1]);
            // On the grid Curve keeps held times on, to the microsecond WebKit rounds an animation's time to.
            expect(currentTime).toBeCloseTo(1000 - 2 * (1000 / 60), 2);
          },
          { tracks: BOX_X, tailMs: 0 },
        );
      }, 20_000);

      test("a CSS transition the page listens to starts at its beginning with the next frame, however long the browser ran first", async () => {
        const after = async (waitMs: number) => {
          await page.setContent(`<div id="box" style="position:absolute;left:0;width:10px;height:10px;transition:left 1000ms linear"></div>`);
          return record(
            page,
            async time => {
              await page.evaluate(() => {
                document.querySelector<HTMLElement>("#box")!.style.left = "1000px";
                document.getAnimations()[0]!.onfinish = () => {};
              });
              await page.waitForTimeout(waitMs);
              await time.advance(30);
            },
            { tracks: BOX_X, tailMs: 0, frameMs: 10 },
          );
        };
        const first = await after(0);
        expect(first.frames.map(({ values }) => values[0])).toEqual([0, 0, 10, 20]);
        expect(await after(150)).toEqual(first);
      }, 20_000);

      test("a CSS animation a style change sets running again goes on from where it stood, however long the browser ran first", async () => {
        const after = async (waitMs: number) => {
          await page.setContent(`<style>@keyframes slide { to { transform: translateX(1000px) } }</style>
            <div id="box" style="position:absolute;left:0;width:10px;height:10px;animation:slide 1000ms linear paused"></div>`);
          return record(
            page,
            async time => {
              await page.evaluate(() => (document.querySelector<HTMLElement>("#box")!.style.animationPlayState = "running"));
              // The browser starts it in a frame of its own, on its own clock, while the page's time is held.
              await page.waitForTimeout(waitMs);
              await time.advance(50);
            },
            { tracks: BOX_X, tailMs: 0, frameMs: 10 },
          );
        };
        const first = await after(0);
        expect(first.frames.map(({ values }) => values[0])).toEqual([0, 0, 10, 20, 30, 40]);
        expect(await after(150)).toEqual(first);
      }, 20_000);

      test("hands time back afterwards, so the page runs on from where the recording left it", async () => {
        await page.setContent(BOX);
        const start = (time: Time) => page.evaluate(() => void document.querySelector("#box")!.animate([{ transform: "none" }, { transform: "translateX(200px)" }], 2000)).then(() => time.advance(500));
        await record(page, start, { tracks: BOX_X, tailMs: 0 });
        const before = await page.evaluate(() => ({ now: performance.now(), x: document.querySelector("#box")!.getBoundingClientRect().x }));
        await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 200)));
        const after = await page.evaluate(() => ({ now: performance.now(), x: document.querySelector("#box")!.getBoundingClientRect().x }));
        expect(after.now - before.now).toBeGreaterThanOrEqual(200);
        expect(after.x).toBeGreaterThan(before.x);
      }, 20_000);
    });

    describe("what the browser does on its own", () => {
      onNewPages();

      type Seen = { seen: string[] };
      const seen = () => page.evaluate(() => (window as unknown as Seen).seen);

      test("a resize observer that resizes what it watches records the same however long the browser had to render first", async () => {
        // Loaded twice into one window, so its names stay inside a function.
        const content = `${BOX}<div id="copy" style="position:absolute;top:200px;width:0;height:10px;background:#000"></div><script>
          (() => {
            const box = document.querySelector("#box");
            new ResizeObserver(() => {
              if (box.offsetWidth > 100 && box.offsetWidth < 108) box.style.width = box.offsetWidth + 1 + "px";
            }).observe(box);
            addEventListener("click", () => {
              box.style.width = "101px";
              setTimeout(() => (document.querySelector("#copy").style.width = box.offsetWidth + "px"), 1);
            });
          })();
        </script>`;
        const copy: Track[] = [{ name: "copy.width", selector: "#copy", property: "width" }];
        const after = async (waitMs: number) => {
          await page.setContent(content);
          return record(
            page,
            async time => {
              await page.mouse.click(50, 50);
              // Real time passes with the page's held, as a slow runner's would.
              await page.waitForTimeout(waitMs);
              await time.advance(100);
            },
            { tracks: copy, tailMs: 0, frameMs: 10 },
          );
        };
        const first = await after(0);
        // The observer grows it a step a frame, from the frame after the click.
        expect(first.frames.map(({ values }) => values[0])).toEqual([0, 102, 102, 102, 102, 102, 102, 102, 102, 102, 102]);
        expect(await after(150)).toEqual(first);
      }, 20_000);

      test("time.until sees what an observer reported in the frame it waited for, without moving time", async () => {
        await page.setContent(BOX);
        const trace = await record(
          page,
          async time => {
            await page.evaluate(() => new ResizeObserver(() => Object.assign(window, { seen: ["resized"] })).observe(document.querySelector("#box")!));
            await time.until(() => (window as unknown as Seen).seen, undefined, { withinMs: 0 });
          },
          { tracks: BOX_X, tailMs: 0 },
        );
        expect(trace.end).toBe(0);
      }, 20_000);

      test("time.until sees a finish event on its frame, even at the deadline", async () => {
        await page.setContent(BOX);
        const trace = await record(page, async time => {
          await page.evaluate(() => {
            const animation = document.querySelector("#box")!.animate([{ opacity: 0 }, { opacity: 1 }], 30);
            animation.onfinish = () => Object.assign(window, { seen: ["finished"] });
          });
          await time.until(() => (window as unknown as Seen).seen, undefined, { withinMs: 40 });
        }, { tracks: BOX_X, tailMs: 0, frameMs: 10 });
        expect(trace.actionEnd).toBe(40);
        expect(trace.frames.map(frame => frame.t)).toEqual([0, 10, 20, 30, 40]);
      });

      test("several scrolls delivered in one frame all run before the page renders, as in a browser", async () => {
        await page.setContent(BOX + '<div class="pane"><p></p></div>'.repeat(5) + "<style>.pane { height: 20px; overflow: auto } p { height: 500px }</style>");
        await record(
          page,
          async time => {
            await page.evaluate(() => {
              const box = document.querySelector<HTMLElement>("#box")!;
              const seen: string[] = [];
              Object.assign(window, { seen });
              const panes = document.querySelectorAll(".pane");
              panes.forEach((pane, index) => pane.addEventListener("scroll", () => void (box.style.width = `${index * 10}px`)));
              new ResizeObserver(([entry]) => void seen.push(`${entry!.contentRect.width}px`)).observe(box);
              requestAnimationFrame(() => panes.forEach(pane => pane.scrollTo(0, 50)));
            });
            await time.advance(50);
          },
          { tracks: BOX_X, tailMs: 0, frameMs: 10 },
        );
        // The box's first size and its last: a frame rendered between two of the scrolls would report one in between.
        expect(await page.evaluate(() => (window as unknown as Seen).seen)).toEqual(["100px", "40px"]);
      });

      test("messages between a channel's ports come in order with timers, to a port that has started and not closed", async () => {
        await page.setContent(BOX);
        await record(
          page,
          async time => {
            await page.evaluate(() => {
              const since = performance.now();
              const seen: string[] = [];
              const at = (what: string) => seen.push(`${what} ${performance.now() - since}`);
              const lazy = new MessageChannel();
              lazy.port1.addEventListener("message", () => at("lazy"));
              lazy.port2.postMessage(null);
              const shut = new MessageChannel();
              shut.port1.onmessage = () => at("shut");
              shut.port2.postMessage(null);
              shut.port1.close();
              const moving = new MessageChannel();
              moving.port1.onmessage = event => at(`buffer ${(event.data as ArrayBuffer).byteLength}`);
              setTimeout(() => {
                const buffer = new ArrayBuffer(8);
                moving.port2.postMessage(buffer, [buffer]);
                at(`detached ${buffer.byteLength}`);
              }, 1);
              setTimeout(() => at("timer"), 2);
              Object.assign(window, { seen, lazy });
            });
            await time.advance(10);
          },
          { tracks: BOX_X, tailMs: 0 },
        );
        expect(await seen()).toEqual(["detached 0 1", "buffer 8 1", "timer 2"]);
      }, 20_000);

      test("a loop of messages that never lets time move stops the recording and says why", async () => {
        await page.setContent(BOX);
        const loop = async (time: Time) => {
          await page.evaluate(() => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => channel.port2.postMessage(null);
            channel.port2.postMessage(null);
            Object.assign(window, { channel });
          });
          await time.advance(10);
        };
        expect(await refusal(record(page, loop, { tracks: BOX_X, tailMs: 0 }))).toContain("tasks without its time moving on");
        await page.evaluate(() => void ((window as unknown as { channel: MessageChannel }).channel.port1.onmessage = null));
        expect((await record(page, time => time.advance(20), { tracks: BOX_X, tailMs: 0 })).end).toBe(20);
      }, 60_000);

      test("an event Curve delivers says what the browser's said, once, with the page's times", async () => {
        await page.setContent(`<style>@keyframes fade { to { opacity: 0.5 } }</style>${BOX}`);
        await record(
          page,
          async time => {
            await page.evaluate(() => {
              const box = document.querySelector<HTMLElement>("#box")!;
              const since = performance.now();
              const seen: string[] = [];
              box.addEventListener("transitionend", event => seen.push(`${event.type} ${event.propertyName} ${event.elapsedTime} ${event.isTrusted}`));
              box.addEventListener("animationend", event => seen.push(`${event.type} ${event.animationName} ${event.elapsedTime} ${event.isTrusted}`));
              Object.assign(box.style, { transition: "left 40ms linear", animation: "fade 20ms linear", left: "50px" });
              for (const animation of document.getAnimations()) animation.onfinish = () => seen.push(`finish ${animation.constructor.name}`);
              box.animate([{ opacity: 1 }, { opacity: 0 }], 30).onfinish = event => seen.push(`finish ${event.currentTime} ${Number(event.timelineTime) - since}`);
              Object.assign(window, { seen });
            });
            await time.advance(100);
          },
          { tracks: BOX_X, tailMs: 0 },
        );
        // Each engine orders the events of one frame its own way. Curve's copies are not the browser's, so not trusted.
        expect((await seen()).toSorted()).toEqual(["animationend fade 0.02 false", "finish 30 50", "finish CSSAnimation", "finish CSSTransition", "transitionend left 0.04 false"]);
      }, 20_000);

      test("an animation's listener added before it plays hears each of its events once", async () => {
        await page.setContent(BOX);
        await record(
          page,
          async time => {
            await page.evaluate(() => {
              const seen: string[] = [];
              const animation = new Animation(new KeyframeEffect(document.querySelector("#box"), [{ opacity: 0 }, { opacity: 1 }], 1000), document.timeline);
              animation.addEventListener("cancel", () => seen.push("cancel"));
              animation.play();
              Object.assign(window, { seen, animation });
            });
            await time.advance(20);
            await page.evaluate(() => (window as unknown as { animation: Animation }).animation.cancel());
            await time.advance(20);
          },
          { tracks: BOX_X, tailMs: 0 },
        );
        expect(await seen()).toEqual(["cancel"]);
      }, 20_000);
    });

    describe("checks on real motion", () => {
      onNewPages();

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
          document.querySelector("#box")!.outerHTML = '<div id="box" style="position:absolute;left:12px;width:40px;height:10px;opacity:0.5;transform-origin:left;transform:scale(2)"></div>';
        });
        const trace = await record(page, replace, { tracks, tailMs: 10, frameMs: 10 });
        expect(trace.names).toEqual(tracks.map(track => track.name));
        expect(trace.frames.map(frame => frame.values)).toEqual([[0, null, 100, 1, 1], [12, null, 80, 0.5, 2]]);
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
      onNewPages();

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
