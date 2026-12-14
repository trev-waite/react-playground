import path from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { preview } from "vite";
import { judgeFlight } from "./flight/judge.ts";
import { installFlightRecorder, type Flight, type FlightRecorder } from "./flight/recorder.ts";
import { deckCard, deckTile } from "./deckCards.ts";

/**
 * Flies cards between the grid and their pages in the built app: a preview
 * must arrive at its rest size with nothing left to lay out, and the cards
 * around it must score no layout shift. Run it after `bun run build`.
 */

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const SHORTER = { width: 1280, height: 560 };
const PHONE = { viewport: { width: 400, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
/** A canvas that resizes with its stage, so its second flight steps. */
const STEPPED = "dither/MoonPhase";
const SETTLE_TIMEOUT_MS = 15_000;
const AFTER_RESIZE = ["controls", "tools/SpacingTidy"];
const BACK = "Show all components";
/** A page rests evenly inset from every edge of the window, by its gutter. */
const PAGE_INSET_MAX = 24;

type InPage = { flightRecorder: FlightRecorder; turnedBack?: boolean };

const webRoot = path.resolve(import.meta.dirname, "..");
const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const url = server.resolvedUrls?.local[0] ?? "";
if (!url) throw new Error("vite preview did not report a local URL.");

const failures: string[] = [];
let shiftInAll = 0;

/** A page in a context of its own, with the flight recorder. */
async function recordingPage(browser: Browser, options: BrowserContextOptions) {
  const page = await browser.newPage(options);
  await page.addInitScript(installFlightRecorder);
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

/** Records `title`'s card through `action` until the deck rests in `layout`, and for a few frames after. */
async function fly(page: Page, title: string, action: () => Promise<unknown>, layout: "pages" | "grid"): Promise<Flight> {
  await page.evaluate(name => (window as unknown as InPage).flightRecorder.record(name, name === "text/Letterpress" ? {
    stage: "[data-letterpress]",
    targets: ['[data-letter="0"] [data-glyph-art]', '[role="slider"]'],
  } : undefined), title);
  await action();
  // Off the deck, so the page that lands is not hovered: a control that grows under the pointer is not a jump.
  await page.mouse.move(1, 1);
  await atRest(page, layout);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  return page.evaluate(() => (window as unknown as InPage).flightRecorder.stop());
}

async function roundTrip(page: Page, title: string, note = "") {
  const tile = deckTile(page, title);
  await tile.scrollIntoViewIfNeeded();
  const opened = await fly(page, title, () => tile.click(), "pages");
  const inset = await deckCard(page, title).evaluate(card => {
    const box = card.getBoundingClientRect();
    return [box.left, box.top, innerWidth - box.right, innerHeight - box.bottom];
  });
  if (inset.some(edge => edge < 0 || edge > PAGE_INSET_MAX || Math.abs(edge - inset[0]!) > 1)) {
    failures.push(`Opening ${title}${note}: the page came to rest ${inset.map(Math.round).join(", ")}px in from the window's edges, not on its page.`);
  }
  const back = page.getByRole("button", { name: BACK });
  const closed = await fly(page, title, () => back.click(), "grid");
  failures.push(...judgeFlight(`Opening ${title}${note}`, opened), ...judgeFlight(`Closing ${title}${note}`, closed));
  if (title === "text/Letterpress") {
    for (const [direction, { frames }] of [["Opening", opened], ["Closing", closed]] as const) {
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
  shiftInAll += opened.shiftInAll + closed.shiftInAll;
}

/** Opens `title` and goes back to the grid the moment its landing hides the pages around it. */
async function turnBackWhilePlacing(page: Page, title: string, where: string) {
  await page.evaluate(back => {
    const scroller = document.querySelector("[data-layout]")!;
    const placing = new MutationObserver(() => {
      if (!scroller.hasAttribute("data-placing")) return;
      placing.disconnect();
      document.querySelector<HTMLElement>(`button[aria-label="${back}"]`)?.click();
      (window as unknown as InPage).turnedBack = true;
    });
    placing.observe(scroller, { attributes: true, attributeFilter: ["data-placing"] });
  }, BACK);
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

async function desktopPage(browser: Browser) {
  const page = await recordingPage(browser, DESKTOP);
  await page.goto(url);
  await atRest(page, "grid");
  return page;
}

async function checkLastCardsAndResize(page: Page, cards: string[]) {
  const newest = cards.at(-1);
  if (!newest) throw new Error("The deck has no cards.");
  for (const title of cards) await roundTrip(page, title);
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
  await page.close();
}

async function checkFirstCardsAndPhones(browser: Browser, cards: string[]) {
  const page = await desktopPage(browser);
  for (const title of cards) await roundTrip(page, title);
  await page.close();

  const phone = await recordingPage(browser, PHONE);
  await phone.goto(url);
  await atRest(phone, "grid");
  await roundTrip(phone, STEPPED, " on a phone");
  await roundTrip(phone, STEPPED, " on a phone, in steps");
  await roundTrip(phone, "text/Letterpress", " on a phone");
  await roundTrip(phone, "text/Letterpress", " on a phone after its page has been measured");
  await turnBackWhilePlacing(phone, "controls", "On a phone");
  await phone.close();

  const landscape = await recordingPage(browser, { ...PHONE, viewport: { width: 667, height: 375 } });
  await landscape.goto(url);
  await atRest(landscape, "grid");
  await roundTrip(landscape, "particles/GandalfHologram", " on a landscape phone");
  await landscape.close();

  const shortLandscape = await recordingPage(browser, { ...PHONE, viewport: { width: 568, height: 320 } });
  await shortLandscape.goto(url);
  await atRest(shortLandscape, "grid");
  await roundTrip(shortLandscape, "buttons/ProfileButton", " on a short landscape phone");
  await roundTrip(shortLandscape, "buttons/ProfileButton", " on a short landscape phone, reopened");
  await shortLandscape.close();

  const compact = await recordingPage(browser, { ...PHONE, viewport: { width: 320, height: 280 } });
  await compact.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.style.fontSize = "32px";
  }, { once: true }));
  await compact.goto(url);
  await atRest(compact, "grid");
  await roundTrip(compact, "particles/GandalfHologram", " at 200% text");
  await roundTrip(compact, "particles/GandalfHologram", " at 200% text, in steps");
  await compact.close();
}

// Separate contexts still share a GPU process. One slow canvas can starve the other recorder.
const desktop = await chromium.launch();
let other: Browser | undefined;
try {
  other = await chromium.launch();
  const page = await desktopPage(desktop);
  const cards = await page.locator("article[data-deck-card]").evaluateAll(articles => articles.map(article => article.getAttribute("data-deck-card") ?? ""));
  // Reopen the resize cases on the page that measured them at the original viewport.
  const split = Math.floor(cards.length / 2);
  const first = new Set(cards.slice(0, -1).filter(title => !AFTER_RESIZE.includes(title)).slice(0, split));
  const last = cards.filter(title => !first.has(title));
  await Promise.all([checkLastCardsAndResize(page, last), checkFirstCardsAndPhones(other, [...first])]);
} finally {
  await Promise.all([desktop.close(), other?.close()]);
  await server.close();
}

if (failures.length > 0) {
  console.error(`Flights between the grid and a page:\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(
  `Every card on a desktop (the newest from the bottom of the grid too), portrait phone, short landscape, and 200% text flights land without a jump or a stop short of the page, a late layout, or a layout shift for nearby cards, Letterpress among them on a desktop and a phone. Reversing during landing leaves nothing hidden. Across all flights, the browser scored a layout shift of ${shiftInAll.toFixed(3)}.`,
);
