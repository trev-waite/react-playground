import { checkedPage } from "./checkedPage.ts";
import path from "node:path";
import { analyze, installClock, parseTrace, record, type Check, type Time, type Trace } from "@react-playground/curve";
import { chromium, type BrowserContextOptions, type Page } from "playwright";
import { preview } from "vite";
import { livePath } from "../src/lib/liveRoutes.ts";

/**
 * Records components' motion frame by frame in the built app, on Curve's
 * clock, so every run records the same frames, and holds its shape with
 * Curve: one continuous move, no jump at the start or the end, no overshoot,
 * and a value that lands and holds. Run it after `bun run build`; pass another build's
 * `apps/web` to check that one instead.
 */

const VIEWPORT = { width: 1280, height: 800 };
const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true };
const SETTLE_TIMEOUT_MS = 10_000;

const webRoot = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, ".."));
const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
if (!origin) throw new Error("vite preview did not report a local URL.");

const browser = await chromium.launch();
const lines: string[] = [];
let failed = false;

/** A zoom multiplies its size at an even rate, so it has doubled within the first few percent of its travel; a pause there still shows. */
const ZOOM_MOVE_SHARE = 0.02;

const MAX_FIRST_STEP = 0.05;

/** Records a scenario's traces and judges them; a finding that is not a pass fails the run. */
async function scenario(name: string, capture: () => Promise<[string, Trace, Check[]][]>) {
  for (const [part, trace, checks] of await capture()) {
    for (const { status, message } of analyze(trace, checks)) {
      failed ||= status !== "pass";
      lines.push(`${status.toUpperCase().padEnd(12)} ${name}, ${part}: ${message}`);
    }
  }
}

/** Curve judges how a motion lands; this holds how it starts, from its trace: the first step a small share of the `travel`. */
function startsGently(name: string, trace: Trace, travel: number) {
  const values = trace.frames.map(frame => frame.values[0] ?? NaN);
  const first = values.findIndex((value, index) => index > 0 && value !== values[index - 1]);
  const share = Math.abs(values[first]! - values[first - 1]!) / travel;
  const passed = share <= MAX_FIRST_STEP;
  failed ||= !passed;
  lines.push(`${(passed ? "PASS" : "FAIL").padEnd(12)} ${name}: first step was ${(share * 100).toFixed(1)}% of its travel; limit ${MAX_FIRST_STEP * 100}% (start)`);
}

async function open(slug: string, screen: BrowserContextOptions = { viewport: VIEWPORT }): Promise<{ page: Page; card: string }> {
  const page = await checkedPage(browser, screen);
  await installClock(page);
  await page.goto(`${origin}${livePath(slug)}`);
  const card = `article[data-deck-card=${JSON.stringify(slug)}]`;
  await page.waitForFunction(
    selector => document.querySelector(`${selector} [data-deck-members]`) && document.querySelector('[data-layout="pages"]:not([data-flying])'),
    card,
    { timeout: SETTLE_TIMEOUT_MS },
  );
  return { page, card };
}

/** Waits on the page's time until the card's own animations have all finished or been cancelled. */
function animationsDone(time: Time, card: string) {
  return time.until(selector => document.querySelector(selector)!.getAnimations({ subtree: true }).every(animation => animation.playState !== "running"), card);
}

try {
  // A slow trackpad scroll past the dead zone, let go part way: the pages carry on into the turn without stopping first.
  await scenario("Depth Scroll", async () => {
    const { page, card } = await open("navigation/DepthScroll");
    const zone = page.locator(`${card} [role="region"]`);
    const box = (await zone.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const arriving = `${card} [data-page]:nth-of-type(2) [data-layer]`;
    const trace = await record(
      page,
      async time => {
        for (let event = 0; event < 40; event++) {
          await page.mouse.wheel(0, 6);
          await time.advance(10);
        }
        await time.until(layer => document.querySelector<HTMLElement>(layer)!.style.transform === "", arriving);
      },
      { tracks: [{ name: "arriving.scale", selector: arriving, property: "scale" }], tailMs: 300 },
    );
    await page.close();
    return [
      ["a slow scroll let go part way", trace, [
        { check: "stall", track: "arriving.scale" },
        { check: "jump", track: "arriving.scale" },
        { check: "snap", track: "arriving.scale", to: 1, within: 0.002 },
        { check: "overshoot", track: "arriving.scale", to: 1, max: 0.002 },
        { check: "settle", track: "arriving.scale", to: 1, within: 0.001 },
      ]],
    ];
  });

  // The window zooms out of the avatar into the room and back, its contents fading in after it.
  await scenario("Profile Button", async () => {
    const { page, card } = await open("buttons/ProfileButton");
    const portal = `${card} div:has(> [role="dialog"])`;
    const avatar = page.locator(`${card} button[aria-haspopup="dialog"][aria-label^="Open"]`);
    const size = (await avatar.boundingBox())!.width;
    const opened = await record(page, async time => {
      await avatar.click();
      await animationsDone(time, card);
    }, {
      tracks: [
        { name: "portal.scale", selector: portal, property: "scale" },
        { name: "content.opacity", selector: `${card} [role="dialog"] > div:has(> button)`, property: "opacity" },
      ],
      tailMs: 300,
    });
    const closed = await record(page, async time => {
      await page.locator(`${card} button[aria-label="Zoom back out"]`).click();
      await animationsDone(time, card);
    }, {
      tracks: [
        { name: "portal.scale", selector: portal, property: "scale" },
        { name: "portal.width", selector: portal, property: "width" },
      ],
      tailMs: 300,
    });
    await page.close();
    return [
      ["zooming in", opened, [
        { check: "stall", track: "portal.scale", minMoveShare: ZOOM_MOVE_SHARE },
        { check: "jump", track: "portal.scale" },
        { check: "overshoot", track: "portal.scale", to: 1, max: 0.001 },
        { check: "snap", track: "portal.scale", to: 1, within: 0.001 },
        { check: "settle", track: "portal.scale", to: 1, within: 0.001 },
        { check: "snap", track: "content.opacity", to: 1, within: 0.01, allowedStep: 0.25 },
        { check: "settle", track: "content.opacity", to: 1, within: 0.01 },
      ]],
      ["zooming out", closed, [
        { check: "stall", track: "portal.scale", minMoveShare: ZOOM_MOVE_SHARE },
        { check: "jump", track: "portal.scale" },
        { check: "overshoot", track: "portal.width", to: size, max: 0.5 },
        { check: "snap", track: "portal.width", to: size, within: 0.5 },
      ]],
    ];
  });

  // A press held on the grip slides its tips out as it bends; letting go draws them back in.
  await scenario("Pull Sheet", async () => {
    const { page, card } = await open("navigation/PullSheet");
    const grip = (await page.locator(`${card} [aria-label="Sheet height"]`).boundingBox())!;
    const selector = `${card} [data-arm="left"] [data-tip]`;
    const left = async () => (await page.locator(selector).boundingBox())!.x;
    const options = { tracks: [{ name: "tip.x", selector, property: "x" as const }], tailMs: 300 };
    const rest = await left();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    const held = await record(page, async time => {
      await page.mouse.down();
      await time.advance(800);
    }, options);
    const out = await left();
    const released = await record(page, async time => {
      await page.mouse.up();
      await time.advance(800);
    }, options);
    await page.close();
    const travel = Math.abs(out - rest);
    startsGently("Pull Sheet, the grip growing under a press", held, travel);
    startsGently("Pull Sheet, the grip drawing back in", released, travel);

    // In the grid its loop sleeps between moves, and the wait must not be spent as one big first step.
    const grid = await checkedPage(browser, { viewport: VIEWPORT });
    await installClock(grid);
    await grid.goto(origin);
    const tip = '[aria-label="Sheet height"] [data-arm="left"] [data-tip]';
    const shown = grid.locator(tip);
    await shown.waitFor({ state: "attached", timeout: SETTLE_TIMEOUT_MS });
    await shown.evaluate(element => element.scrollIntoView({ block: "center" }));
    const scale = await shown.evaluate(element => element.getBoundingClientRect().width / (element as HTMLElement).offsetWidth);
    const pulled = (is: boolean) => (time: Time) =>
      time.until(pulling => document.querySelector('[aria-label="Sheet height"]')!.hasAttribute("data-pull") === pulling, is);
    const tracks = [{ name: "tip.x", selector: tip, property: "x" as const }];
    // The first recording sees one move out, so the second starts with the grip at rest.
    await record(grid, async time => {
      await pulled(true)(time);
      await pulled(false)(time);
    }, { tracks, tailMs: 800 });
    const demo = await record(grid, pulled(true), { tracks, tailMs: 200 });
    await grid.close();
    startsGently("Pull Sheet, the grip growing in the grid's demo", demo, travel * scale);

    const checks = (to: number): Check[] => [
      { check: "stall", track: "tip.x" },
      { check: "jump", track: "tip.x" },
      { check: "snap", track: "tip.x", to, within: 0.1 },
      { check: "overshoot", track: "tip.x", to, max: 0.1 },
      { check: "settle", track: "tip.x", to, within: 0.1 },
    ];
    return [
      ["the grip growing under a press", held, checks(out)],
      ["the grip drawing back in", released, checks(rest)],
    ];
  });

  await scenario("F1 Aero", async () => {
    const { page, card } = await open("shaders/F1Aero");
    const camera = page.locator(card).getByRole("group", { name: "Camera" });
    const mark = `${card} [role="group"][aria-label="Camera"] [class*="mark"]`;
    const placeOf = () => camera.locator('[class*="mark"]').evaluate(element => element.getBoundingClientRect().x);
    const from = await placeOf();
    const glide = await record(page, async time => {
      await camera.getByRole("button", { name: "Rear", exact: true }).evaluate((button: HTMLElement) => button.click());
      await time.advance(700);
    }, { tracks: [{ name: "mark.x", selector: mark, property: "x" }], tailMs: 300 });
    const to = await placeOf();
    await page.close();
    return [["the mark gliding to the view picked", glide, [
      { check: "stall", track: "mark.x" },
      { check: "jump", track: "mark.x" },
      { check: "overshoot", track: "mark.x", to, max: Math.abs(to - from) * 0.06 },
      { check: "settle", track: "mark.x", to, within: 0.5 },
    ]]];
  });

  // The weeks scroll to the next month and stop there.
  await scenario("Day Range", async () => {
    const { page, card } = await open("inputs/DayRange");
    const weeks = `${card} [role="group"] > :first-child`;
    const placeOf = () => page.locator(weeks).evaluate(element => element.getBoundingClientRect().y);
    const from = await placeOf();
    const turned = await record(page, async time => {
      await page.locator(`${card} button[aria-label="Next month"]`).click();
      await time.advance(1200);
    }, { tracks: [{ name: "weeks.y", selector: weeks, property: "y" }], tailMs: 300 });
    const to = await placeOf();
    await page.close();
    return [["the weeks scrolling to the next month", turned, [
      { check: "stall", track: "weeks.y" },
      { check: "jump", track: "weeks.y" },
      { check: "overshoot", track: "weeks.y", to, max: 0.1 },
      { check: "snap", track: "weeks.y", to, within: Math.abs(to - from) * 0.002 },
      { check: "settle", track: "weeks.y", to, within: 0.1 },
    ]]];
  });

  // A row flicked down the list carries on from the hand's speed, then lands on its place without passing it.
  await scenario("Reorder List", async () => {
    const { page, card } = await open("inputs/ReorderList");
    const row = `${card} [data-row="Pick up a row"]`;
    const box = (await page.locator(row).boundingBox())!;
    const x = box.x + box.width / 3;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    const flicked = await record(page, async time => {
      await page.mouse.down();
      await time.advance(300);
      for (let move = 1; move <= 8; move++) {
        await page.mouse.move(x, y + move * 9);
        await time.advance(16);
      }
      await page.mouse.up();
      await time.advance(1000);
    }, { tracks: [{ name: "row.y", selector: row, property: "y" }], tailMs: 300 });
    const to = (await page.locator(row).boundingBox())!.y;
    await page.close();
    return [["a flicked row landing", flicked, [
      { check: "stall", track: "row.y" },
      { check: "jump", track: "row.y" },
      { check: "overshoot", track: "row.y", to, max: 0.1 },
      { check: "snap", track: "row.y", to, within: 0.2 },
      { check: "settle", track: "row.y", to, within: 0.1 },
    ]]];
  });

  // The lines under a right code draw together and fold up into a tick.
  await scenario("Code Field", async () => {
    const { page, card } = await open("inputs/CodeField");
    const lines = `${card} [data-state] path`;
    await page.locator(`${card} input`).focus();
    const folded = await record(page, async time => {
      await page.keyboard.type("248061");
      await time.advance(1600);
    }, { tracks: [{ name: "lines.width", selector: lines, property: "width" }], tailMs: 300 });
    const to = await page.locator(lines).evaluate(element => element.getBoundingClientRect().width);
    await page.close();
    return [["the lines folding into a tick", folded, [
      { check: "stall", track: "lines.width" },
      { check: "jump", track: "lines.width" },
      { check: "snap", track: "lines.width", to, within: 0.5 },
      { check: "settle", track: "lines.width", to, within: 0.1 },
    ]]];
  });

  // A second step while the digits roll: the one cut short carries on from where it was, and the last passes its line only a little.
  await scenario("Stepper", async () => {
    const { page, card } = await open("controls");
    /** A place's three digits take turns, and the one it opens with stands in the second. */
    const digit = (turn: number) => `${card} [role="group"] [aria-hidden="true"] > :first-child > span > :nth-child(${turn})`;
    const trace = await record(page, async time => {
      const more = page.locator(`${card} button[aria-label^="Increase"]`);
      await more.click();
      await time.advance(120);
      await more.click();
      await time.advance(700);
    }, {
      tracks: [
        { name: "cut-short.y", selector: `${digit(3)} > span`, property: "y" },
        { name: "last.y", selector: digit(1), property: "y" },
      ],
      tailMs: 300,
    });
    await page.close();
    /** A digit's frames from its highest place, and for one that leaves, only to its lowest: it goes back to its line once it is out of sight. */
    const fall = (track: number, leaves: boolean): Trace => {
      const places = trace.frames.map(frame => frame.values[track]!);
      const start = places.indexOf(Math.min(...places));
      const frames = trace.frames.slice(start, leaves ? places.lastIndexOf(Math.max(...places)) + 1 : undefined);
      const from = frames[0]!.t;
      const end = (leaves ? frames.at(-1)!.t : trace.end) - from;
      return parseTrace({
        version: 1,
        names: [trace.names[track]!],
        actionEnd: Math.min(end, trace.actionEnd - from),
        end,
        frames: frames.map(({ t, values }) => ({ t: t - from, values: [values[track]!] })),
      });
    };
    const to = trace.frames.at(-1)!.values[1]!;
    return [
      ["the digit cut short", fall(0, true), [{ check: "jump", track: "cut-short.y" }]],
      ["the last digit landing", fall(1, false), [
        { check: "jump", track: "last.y" },
        { check: "overshoot", track: "last.y", to, max: 2 },
        { check: "settle", track: "last.y", to, within: 0.1 },
      ]],
    ];
  });

  // A phone's code sheet shrinks back into the caption bar, whose buttons work as soon as they show: pressed then, each
  // takes the bar on from where the sheet has got to.
  await scenario("Code sheet", async () => {
    const { page, card } = await open("inputs/CodeField", PHONE);
    const middle = async (button: string) => {
      const box = (await page.locator(`${card} > footer ${button}`).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    };
    const code = await middle('button[aria-haspopup="dialog"]');
    const view = await middle("[data-caption-view] button");
    const grown = () => document.querySelector<HTMLElement>("dialog[open] > div")?.style.getPropertyValue("--morph-progress") === "1";
    // The bar, whichever of the sheet and the search dock is drawing it.
    const tracks = [{ name: "bar.height", selector: "dialog[open] > div, dialog[data-shutting] > div, [data-morphs] > :first-child", property: "height" as const }];
    /** Closes the sheet and presses the caption bar at `place` while the sheet is still on its way back. */
    const pressOnTheWay = (place: readonly [number, number], done: () => unknown) => record(page, async time => {
      await page.getByRole("button", { name: "Close code" }).click();
      await time.advance(250);
      const closing = await page.evaluate(() => document.querySelector("dialog[data-shutting]:not([open])") !== null);
      if (!closing) throw new Error("250ms after Close, the code sheet should still be shrinking over a page that takes presses again.");
      await page.mouse.click(...place);
      await time.until(done);
    }, { tracks, tailMs: 300 });

    await page.mouse.click(...code);
    await page.waitForFunction(grown, undefined, { timeout: SETTLE_TIMEOUT_MS });
    const full = (await page.locator("dialog[open]").boundingBox())!.height;
    const reopened = await pressOnTheWay(code, grown);
    const left = await pressOnTheWay(view, () => document.querySelector('[data-layout="grid"]:not([data-flying])'));
    await page.close();
    return [
      ["Code pressed as it closes", reopened, [
        { check: "jump", track: "bar.height", allowedShare: 0.08 },
        { check: "settle", track: "bar.height", to: full, within: 0.5 },
      ]],
      ["the view button pressed as it closes", left, [
        { check: "stall", track: "bar.height" },
        { check: "jump", track: "bar.height", allowedShare: 0.08 },
      ]],
    ];
  });

  // The card shows Curve's findings; Curve must find the same in what the card moves.
  await scenario("Curve", async () => {
    const { page, card } = await open("tools/Curve");
    const checksFor = (track: string, to: number, travel: number): Check[] => [
      { check: "stall", track },
      { check: "jump", track },
      { check: "snap", track, to, within: travel * 0.01 },
      { check: "overshoot", track, to, max: 0.1 },
      { check: "settle", track, to, within: 0.1 },
    ];
    /** The run after a press, from the last frame it waits at the start once it has wound back. */
    const runAfter = async (press: string, selector: string, property: "x" | "y") => {
      const track = `${press}.${property}`;
      const trace = await record(page, async time => {
        await page.locator(card).getByRole("button", { name: press }).click();
        await time.advance(3200);
      }, { tracks: [{ name: track, selector, property }], tailMs: 300 });
      const places = trace.frames.map(frame => frame.values[0]!);
      const start = places.lastIndexOf(property === "x" ? Math.min(...places) : Math.max(...places));
      const from = trace.frames[start]!.t;
      const run = parseTrace({
        ...trace,
        actionEnd: trace.actionEnd - from,
        end: trace.end - from,
        frames: trace.frames.slice(start).map(({ t, values }) => ({ t: t - from, values })),
      });
      return { run, checks: checksFor(track, places.at(-1)!, Math.abs(places[start]! - places.at(-1)!)) };
    };
    const rolled = await runAfter("Play the motion", `${card} [data-ball] circle`, "x");
    await page.locator(card).getByRole("button", { name: "Next view" }).click();
    const block = `${card} [data-block]`;
    await page.locator(block).waitFor({ timeout: SETTLE_TIMEOUT_MS });
    const smooth = await runAfter("Play the motion", block, "y");
    const { run: stalled, checks } = await runAfter("Stall", block, "y");
    await page.close();
    const [stall] = analyze(stalled, checks);
    const caught = stall!.status === "fail" && stall!.reason === "stall";
    failed ||= !caught;
    lines.push(`${(caught ? "PASS" : "FAIL").padEnd(12)} Curve, the stall it shows is one: ${stall!.message}`);
    return [
      ["the ball rolling to the end", rolled.run, rolled.checks],
      ["the block's smooth run", smooth.run, smooth.checks],
    ];
  });
} finally {
  await browser.close();
  await server.close();
}

console.log(lines.join("\n"));
if (failed) {
  console.error("Motion: a check above failed or could not tell.");
  process.exit(1);
}
