import { checkedPage } from "./checkedPage.ts";
import path from "node:path";
import { chromium, type BrowserContextOptions, type Page } from "playwright";
import { preview } from "vite";
import { drawnTooSlowly, judgeFlight, judgeOffscreen, longestHold } from "./flight/judge.ts";
import { installOffscreenWatch, type OffscreenWatch, type OffscreenWork } from "./flight/offscreen.ts";
import { installFlightRecorder, type FlightRecorder, type Frame } from "./flight/recorder.ts";
import { deckCard, deckTile, showAllButton } from "./deckCards.ts";
import { runParts, type Part } from "./shard.ts";

/**
 * Flies cards between the grid and their pages in the built app: a preview
 * must arrive at its rest size with nothing left to lay out. A flight the
 * machine drew too slowly is judged only by where it rests. Cards out of sight
 * must sit each flight out, and one that does not is named. Run it after
 * `bun run build`; `--all` flies every card rather than one of each kind.
 */

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const SHORTER = { width: 1280, height: 560 };
const PHONE = { viewport: { width: 400, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
/** A canvas that resizes with its stage, so its second flight steps. */
const STEPPED = "dither/MoonPhase";
/**
 * One of each way a preview flies: a family, a canvas, WebGL, a WebGL scene that links its shaders late and hands its
 * gallery demo to live controls, text, a scrolling scene, a sheet that overflows. The newest card flies too.
 */
const KINDS = ["controls", STEPPED, "particles/GandalfHologram", "shaders/TinyWorlds", "text/GooeyText", "text/Letterpress", "navigation/PullSheet"];
const SETTLE_TIMEOUT_MS = 15_000;
const AFTER_RESIZE = ["controls", "tools/SpacingTidy"];
/** A page rests evenly inset from every edge of the window, by its gutter. */
const PAGE_INSET_MAX = 24;

type InPage = { flightRecorder: FlightRecorder; offscreenWatch: OffscreenWatch; turnedBack?: boolean };

const webRoot = path.resolve(import.meta.dirname, "..");
const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("vite preview did not report a local URL.");

const browser = await chromium.launch();
const failures: string[] = [];
const offscreen: { what: string; work: OffscreenWork[] }[] = [];
let flights = 0;
let slow = 0;

/** A page in a context of its own, with the flight recorder. */
async function recordingPage(options: BrowserContextOptions) {
  const page = await checkedPage(await browser.newContext(options));
  await page.addInitScript(installFlightRecorder);
  await page.addInitScript(installOffscreenWatch);
  return page;
}

async function atRest(page: Page, layout: "pages" | "grid") {
  await page.waitForFunction(
    name => {
      const cards = Array.from(document.querySelectorAll("article[data-deck-card]"));
      const loaded = cards.every(card => card.querySelector("[data-deck-members]") !== null && card.querySelector("[data-deck-loading]") === null);
      return loaded && document.querySelector(`[data-layout="${name}"]:not([data-flying])`) !== null;
    },
    layout,
    { timeout: SETTLE_TIMEOUT_MS },
  );
}

/** Records `title`'s card, and the work of cards out of sight, through `action` until the deck rests in `layout`, and for a few frames after. */
async function fly(page: Page, what: string, title: string, action: () => Promise<unknown>, layout: "pages" | "grid"): Promise<Frame[]> {
  await page.evaluate(name => (window as unknown as InPage).flightRecorder.record(name, name === "text/Letterpress" ? {
    stage: "[data-letterpress]",
    targets: ['[data-letter="0"] [data-glyph-art]', '[role="slider"]'],
  } : undefined), title);
  await page.evaluate(() => (window as unknown as InPage).offscreenWatch.start());
  await action();
  // Off the deck, so the page that lands is not hovered: a control that grows under the pointer is not a jump.
  await page.mouse.move(1, 1);
  await atRest(page, layout);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  const { frames, work } = await page.evaluate(() => {
    const { flightRecorder, offscreenWatch } = window as unknown as InPage;
    return { frames: flightRecorder.stop(), work: offscreenWatch.stop() };
  });
  offscreen.push({ what, work });
  return frames;
}

async function roundTrip(page: Page, title: string, note = "") {
  const tile = deckTile(page, title);
  await tile.scrollIntoViewIfNeeded();
  const opened = await fly(page, `opening ${title}${note}`, title, () => tile.click(), "pages");
  const inset = await deckCard(page, title).evaluate(card => {
    const box = card.getBoundingClientRect();
    return [box.left, box.top, innerWidth - box.right, innerHeight - box.bottom];
  });
  if (inset.some(edge => edge < 0 || edge > PAGE_INSET_MAX || Math.abs(edge - inset[0]!) > 1)) {
    failures.push(`Opening ${title}${note}: the page came to rest ${inset.map(Math.round).join(", ")}px in from the window's edges, not on its page.`);
  }
  const back = showAllButton(page);
  const closed = await fly(page, `closing ${title}${note}`, title, () => back.click(), "grid");
  for (const [direction, frames] of [["Opening", opened], ["Closing", closed]] as const) {
    flights++;
    if (drawnTooSlowly(frames)) {
      slow++;
      continue;
    }
    failures.push(...judgeFlight(`${direction} ${title}${note}`, frames));
    if (title === "text/Letterpress") {
      let jump = 0;
      for (const [index, frame] of frames.entries()) {
        const previous = frames[index - 1];
        if (!previous?.detail || !frame.detail || frame.moved > 3) continue;
        const elapsed = frame.at - previous.at;
        const frameShare = frame.flying && previous.flying ? Math.min(1, (1000 / 60) / elapsed) : 1;
        jump = Math.max(jump, ...frame.detail.map((value, coordinate) => Math.abs(value - previous.detail![coordinate]!) * frameShare));
      }
      if (jump > 4) failures.push(`${direction} ${title}${note}: the glyph or scrubber jumped ${jump.toFixed(1)}px as the card came to rest.`);
    }
  }
}

/** Opens `title` and goes back to the grid the moment its landing hides the pages around it. */
async function turnBackWhilePlacing(page: Page, title: string, where: string) {
  await page.evaluate(() => {
    const scroller = document.querySelector("[data-layout]")!;
    const placing = new MutationObserver(() => {
      if (!scroller.hasAttribute("data-placing")) return;
      placing.disconnect();
      Array.from(document.querySelectorAll<HTMLElement>('button[aria-label="Show all components"]'))
        .find(button => !button.closest("[inert]") && button.checkVisibility({ visibilityProperty: true }))
        ?.click();
      (window as unknown as InPage).turnedBack = true;
    });
    placing.observe(scroller, { attributes: true, attributeFilter: ["data-placing"] });
  });
  await deckTile(page, title).click();
  await atRest(page, "grid").catch(() => {});
  if (!(await page.evaluate(() => (window as unknown as InPage).turnedBack === true))) {
    failures.push(`${where}, ${title} landed without hiding the pages it placed, so there was no moment to turn back in.`);
    return;
  }
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const hidden = await page.evaluate(() => ({
    placing: document.querySelector("[data-placing]") !== null,
    cards: Array.from(document.querySelectorAll("article[data-deck-card]"))
      .filter(card => getComputedStyle(card).visibility !== "visible")
      .map(card => card.getAttribute("aria-label")),
  }));
  if (hidden.placing || hidden.cards.length > 0) {
    failures.push(
      `${where}, turning back as ${title} landed left ${hidden.cards.length > 0 ? hidden.cards.join(", ") : "the pages"} hidden in the grid.`,
    );
  }
}

/** A page at rest on the grid, closed with its context once `run` is done with it. */
async function onGrid(options: BrowserContextOptions, run: (page: Page) => Promise<void>, setUp?: (page: Page) => Promise<unknown>) {
  const page = await recordingPage(options);
  await setUp?.(page);
  await page.goto(url!);
  await atRest(page, "grid");
  await run(page);
  await page.context().close();
}

const deck = (page: Page) =>
  page.locator("article[data-deck-card]").evaluateAll(articles => articles.map(article => article.getAttribute("data-deck-card") ?? ""));

/** Every `step`th card from the `from`th, there and back: one of each kind, or with `--all` the whole deck. */
const flyCards = (from: number, step: number) =>
  onGrid(DESKTOP, async page => {
    const titles = process.argv.includes("--all") ? await deck(page) : KINDS;
    for (const title of titles.filter((_, index) => index % step === from)) await roundTrip(page, title);
  });

const flyOnDesktop = () =>
  onGrid(DESKTOP, async page => {
    const newest = (await deck(page)).at(-1);
    if (!newest) throw new Error("The deck has no cards.");
    // Wheel down to the last row, as a reader would, and open the newest card from there.
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 20_000);
    await page.waitForFunction(() => {
      const scroller = document.querySelector("[data-layout]");
      return scroller !== null && scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1;
    }, undefined, { timeout: SETTLE_TIMEOUT_MS });
    await roundTrip(page, newest, ", the newest card, from the bottom of the grid");

    await page.setViewportSize(SHORTER);
    await page.waitForFunction(height => document.querySelector("[data-layout]")?.clientHeight === height, SHORTER.height, {
      timeout: SETTLE_TIMEOUT_MS,
    });
    await atRest(page, "grid");
    for (const title of AFTER_RESIZE) await roundTrip(page, title, " after the window grew shorter in the grid");
    await turnBackWhilePlacing(page, "controls", "On a desktop");
  });

const flyOnPhone = () =>
  onGrid(PHONE, async phone => {
    await roundTrip(phone, STEPPED, " on a phone");
    await roundTrip(phone, STEPPED, " on a phone, in steps");
    await roundTrip(phone, "text/Letterpress", " on a phone");
    await roundTrip(phone, "text/Letterpress", " on a phone after its page has been measured");
    await turnBackWhilePlacing(phone, "controls", "On a phone");
  });

const flyInShortLandscape = () =>
  onGrid({ ...PHONE, viewport: { width: 568, height: 320 } }, async phone => {
    await roundTrip(phone, "buttons/ProfileButton", " on a short landscape phone");
    await roundTrip(phone, "buttons/ProfileButton", " on a short landscape phone, reopened");
  });

const flyAtLargeText = () =>
  onGrid(
    { ...PHONE, viewport: { width: 320, height: 280 } },
    async compact => {
      await roundTrip(compact, "particles/GandalfHologram", " at 200% text");
      await roundTrip(compact, "particles/GandalfHologram", " at 200% text, in steps");
    },
    compact =>
      compact.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.style.fontSize = "32px";
      }, { once: true })),
  );

const CARD_SHARES = 2;
const parts: Part[] = [
  ...Array.from({ length: CARD_SHARES }, (_, from): Part => [`cards ${from + 1}/${CARD_SHARES}`, () => flyCards(from, CARD_SHARES)]),
  ["phone", flyOnPhone],
  ["desktop", flyOnDesktop],
  ["short landscape phone", flyInShortLandscape],
  ["200% text", flyAtLargeText],
];

try {
  // One at a time: a flight is judged frame by frame, and another beside it would take its frames.
  await runParts("flights", parts);
} finally {
  await browser.close();
  await server.close();
}

failures.push(...judgeOffscreen(offscreen));
if (failures.length > 0) {
  console.error(`Flights between the grid and a page:\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(
  `Cards of every kind, and the newest from the bottom of the grid, fly to their pages and back on a desktop, a phone, a short landscape phone, and at 200% text, and land without a jump, a late layout, or a stop short of the page. No card out of sight redraws its WebGL canvas or holds the page while another flies (longest hold: ${longestHold(offscreen)}). Turning back during a landing leaves nothing hidden.${slow > 0 ? ` This machine drew ${slow} of ${flights} flights too slowly to judge more than where they came to rest.` : ""}`,
);
