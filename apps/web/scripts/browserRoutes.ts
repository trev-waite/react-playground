import { checkedPage } from "./checkedPage.ts";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { chromium, webkit, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { preview } from "vite";
import { livePath, routeTitle, SITE_TITLE } from "../src/lib/liveRoutes.ts";
import { readLiveCards, type BuildCard } from "../vite/liveCards.ts";
import { deckCard, deckTile } from "./deckCards.ts";
import { runParts, type Part } from "./shard.ts";

/**
 * Drives the built app in a browser to hold the routing to what a reader
 * expects of real URLs: a tile is a link, opening a card can be undone with
 * Back, paging does not pile up history, and every path the site answers opens
 * and shows its card. It also interrupts the camera mid-flight (paging on,
 * turning back, resizing) and repeats the basics with reduced motion. Run it
 * after `bun run build`.
 *
 * Every step waits for the page to come to rest where it should, never for a
 * fixed time, and the mid-flight steps run on a page clock only the check
 * moves: a slow runner takes longer, but sees the same frames.
 */

const VIEWPORT = { width: 1280, height: 800 };
/** How long a step may take to come to rest, in real time or on a stopped clock. Generous: a slow runner is slow, not wrong. */
const SETTLE_TIMEOUT_MS = 10_000;
const POLL_MS = 50;
/** How far the stopped clock runs into a flight before a step interrupts it: well before the morph lands. */
const MID_FLIGHT_MS = 160;
/** A page is inset 16px from the viewport; allow a spring's overshoot around it. */
const PAGE_EDGE = 24;
/** How close a width must be to a tile's or a page's to count as one of them. */
const SNAP = 2;
const LETTERPRESS = "text/Letterpress";

const webRoot = path.resolve(import.meta.dirname, "..");
const cards = await readLiveCards(path.join(webRoot, "src/live"));
const [first, second] = cards as [BuildCard, BuildCard, ...BuildCard[]];
if (cards.length < 2) throw new Error("The routing check needs at least two cards.");

const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
if (!origin) throw new Error("vite preview did not report a local URL.");

const browser = await chromium.launch();
const failures: string[] = [];

function expect(condition: boolean, failure: string) {
  if (!condition) failures.push(failure);
}

/** Where the page is, and the card under the middle of the viewport with where its left and right edges fall. */
async function state(page: Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector("[data-layout]");
    const card = Array.from(document.querySelectorAll("article[data-deck-card]")).find(article => {
      const box = article.getBoundingClientRect();
      return box.top < innerHeight / 2 && box.bottom > innerHeight / 2 && box.left < innerWidth / 2 && box.right > innerWidth / 2;
    });
    const box = card?.getBoundingClientRect();
    return {
      path: location.pathname,
      title: document.title,
      layout: scroller?.getAttribute("data-layout"),
      flying: scroller?.hasAttribute("data-flying") ?? false,
      gliding: scroller?.hasAttribute("data-gliding") ?? false,
      entries: history.length,
      card: { label: card?.getAttribute("aria-label") ?? null, slug: card?.getAttribute("data-deck-card") ?? null, left: box?.left ?? Infinity, right: box?.right ?? 0, viewport: innerWidth },
    };
  });
}

type State = Awaited<ReturnType<typeof state>>;

/** Pages whose clock is stopped: their time passes only when the check runs the clock. */
const stopped = new WeakSet<Page>();

/** The page once the camera and the page column are at rest where `done` holds, or as it is when that never happens. */
async function settle(page: Page, done: (current: State) => boolean): Promise<State> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  for (let waited = 0; ; waited += POLL_MS) {
    const current = await state(page);
    const resting = current.layout !== "flight" && !current.flying && !current.gliding;
    if (resting && done(current)) return current;
    if (stopped.has(page) ? waited >= SETTLE_TIMEOUT_MS : Date.now() > deadline) return current;
    // clock-allow: the pause between polls, under a deadline.
    await (stopped.has(page) ? page.clock.runFor(POLL_MS) : Bun.sleep(POLL_MS));
  }
}

const tile = deckTile;

/** The card is the one asked for and spans the viewport as a page does. */
function isPageOf(current: State, slug: string): boolean {
  const { card } = current;
  return card.slug === slug && card.left <= PAGE_EDGE && card.right >= card.viewport - PAGE_EDGE;
}

const tabs = await browser.newBrowserCDPSession();
await tabs.send("Target.setDiscoverTargets", { discover: true });

/**
 * The address of the tab `open` makes the browser open, once it has left
 * about:blank, or null. Read from the browser's own targets: Playwright can
 * miss a tab the page opens itself when it is busy as the tab starts loading.
 */
async function openedTab(open: () => Promise<void>): Promise<string | null> {
  const { targetInfos } = await tabs.send("Target.getTargets");
  const known = new Set(targetInfos.map(target => target.targetId));
  let onTarget = (_event: { targetInfo: { targetId: string; type: string; url: string } }) => {};
  const opened = new Promise<{ id: string; url: string }>(resolve => {
    onTarget = ({ targetInfo: { targetId, type, url } }) => {
      if (type === "page" && !known.has(targetId) && url !== "" && url !== "about:blank") resolve({ id: targetId, url });
    };
  });
  tabs.on("Target.targetCreated", onTarget).on("Target.targetInfoChanged", onTarget);
  try {
    await open();
    // clock-allow: a deadline on the tab, not a wait for it.
    const tab = await Promise.race([opened, Bun.sleep(SETTLE_TIMEOUT_MS).then(() => null)]);
    if (tab) await tabs.send("Target.closeTarget", { targetId: tab.id });
    return tab?.url ?? null;
  } finally {
    tabs.off("Target.targetCreated", onTarget).off("Target.targetInfoChanged", onTarget);
  }
}

/**
 * A letter let go over another flies home in front of it, and a press on it there picks it back up. Its ink
 * is under the pointer for only the first frame of its flight, so the clock is stopped and passes only between the steps.
 */
async function checkLetterRegrab() {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const start = Date.now();
  await context.clock.install({ time: start });
  await context.clock.pauseAt(start + 1000);
  const page = await checkedPage(context);
  stopped.add(page);
  page.on("pageerror", error => failures.push(`page error: ${error.message}`));
  await page.goto(`${origin}${livePath(LETTERPRESS)}`);
  await settle(page, current => isPageOf(current, LETTERPRESS));
  const card = page.locator(`article[data-deck-card="${LETTERPRESS}"]`);
  const letters = card.locator("[data-letter]");
  const slider = card.getByRole("slider");
  // React holds back a preview that arrives late, on a timer that passes only when the check runs the clock.
  for (const deadline = Date.now() + SETTLE_TIMEOUT_MS; !(await slider.count()) && Date.now() < deadline; ) await page.clock.runFor(POLL_MS);
  await slider.press("End");
  await page.clock.runFor(1500);
  const slot = await letters.first().boundingBox();
  if (!slot) throw new Error("Letterpress should show the first letter in its slot.");

  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  expect(await letters.first().evaluate(node => node.matches(":focus-visible")), "the first Letterpress letter should retain its keyboard focus ring");
  const depths = () => letters.evaluateAll(nodes => nodes.slice(0, 2).map(node => Number(getComputedStyle(node).zIndex)));
  await letters.nth(1).hover();
  await page.mouse.down();
  await page.mouse.move(slot.x + slot.width / 2, slot.y + slot.height / 2, { steps: 4 });
  await page.clock.runFor(200);
  const lifted = await depths();
  expect(lifted[1]! > lifted[0]!, "a held Letterpress letter should stay in front of the focused letter");
  await page.mouse.up();
  await page.clock.runFor(16);
  const dropped = await depths();
  expect(dropped[1]! > dropped[0]!, "the latest overlapping drop should stay in front of the focused letter");
  await page.mouse.down();
  expect(await card.locator("[data-letter][data-lifted]").getAttribute("data-letter") === "1", "re-grabbing a visible returning letter should keep that letter");
  await page.mouse.up();
  await context.close();
}

/** Opens a tile from the grid on a stopped clock and runs the clock into the flight, so the next step interrupts it mid-air. */
async function startFlight(page: Page, slug: string) {
  await page.goto(`${origin}/`);
  await settle(page, current => current.layout === "grid");
  await tile(page, slug).click();
  await page.clock.runFor(MID_FLIGHT_MS);
}

/** Clicks a control in the page's own task and reports whether the camera was still flying at that instant. */
function clickMidFlight(page: Page, label: string): Promise<boolean> {
  return page.evaluate(name => {
    const flying = document.querySelector('[data-layout="flight"][data-flying]') !== null;
    document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)?.click();
    return flying;
  }, label);
}

async function checkKeyboardFocus(page: Page) {
  const slug = "particles/GandalfHologram";
  const path = livePath(slug);
  for (const entry of [path, "/"]) {
    await page.goto(`${origin}${entry}`);
    if (entry === "/") {
      await tile(page, slug).focus();
      await page.keyboard.press("Enter");
    }
    await settle(page, current => current.layout === "pages" && isPageOf(current, slug));
    const card = deckCard(page, slug);
    const scene = card.locator("[data-projecting], [data-still]");
    await scene.waitFor({ state: "attached" });
    const controls = await scene.locator('button[tabindex="0"]:visible').evaluateAll(buttons =>
      buttons.map(button => button.getAttribute("aria-label")),
    );
    const reached: (string | null)[] = [];
    let code = false;
    for (let step = 0; step < 12 && !code; step++) {
      await page.keyboard.press("Tab");
      const focused = await page.evaluate(() => ({
        card: document.activeElement?.closest("article[data-deck-card]")?.getAttribute("data-deck-card"),
        label: document.activeElement?.getAttribute("aria-label") ?? null,
        code: document.activeElement?.getAttribute("aria-haspopup") === "dialog",
        path: location.pathname,
      }));
      if ((focused.card && focused.card !== slug) || focused.path !== path) break;
      if (focused.card === slug && !focused.code) reached.push(focused.label);
      code = focused.card === slug && focused.code;
    }
    expect(code && JSON.stringify(reached) === JSON.stringify(controls),
      `Tab from ${entry} should reach the hat and Code without leaving the page. Reached ${JSON.stringify(reached)}, Code ${code}.`);
    const hat = scene.getByRole("button", { name: "Drop the dots" });
    if (await hat.count() === 0) continue;
    await hat.click();
    const focus = await hat.evaluate(button => ({
      active: document.activeElement === button, visible: button.matches(":focus-visible"),
    }));
    expect(focus.active && !focus.visible, `Clicking the hat from ${entry} should focus it without a focus outline.`);
    if (!focus.active) continue;
    await page.keyboard.press("ArrowUp");
    const turned = await page.waitForFunction(() => {
      const gl = document.activeElement?.querySelector("canvas")?.getContext("webgl2");
      const program = gl?.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      if (!gl || !program) return false;
      const pitch = gl.getUniformLocation(program, "uPitch");
      return pitch !== null && (gl.getUniform(program, pitch) as Float32Array)[1]! < 0;
    }, undefined, { timeout: SETTLE_TIMEOUT_MS }).then(() => true, () => false);
    expect(turned && new URL(page.url()).pathname === path, `ArrowUp after clicking from ${entry} should tilt the hat without paging.`);
  }
}

async function checkLetterpressRouting(page: Page) {
  const route = livePath(LETTERPRESS);
  const slider = page.getByRole("slider", { name: "Scroll to assemble" });
  const letters = page.locator("article[data-deck-card='text/Letterpress'] [data-letter]");
  await page.goto(`${origin}${route}`);
  await settle(page, current => current.path === route && isPageOf(current, LETTERPRESS));
  await page.locator("article[data-deck-card='text/Letterpress'] [data-letterpress] [data-ready]").waitFor();
  const stack = () => letters.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).style.zIndex).join(" "));
  const initialStack = await stack();
  const pile = await letters.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).style.transform));
  const overlap = await page.addStyleTag({ content: `
    article[data-deck-card='text/Letterpress'] [data-letter="0"] { transform: translate(-50%, -50%) translateX(1.75em) rotate(22deg) !important; }
    article[data-deck-card='text/Letterpress'] [data-letter="9"] { transform: translate(-50%, -50%) translateX(1.75em) scale(1.75) !important; }
  ` });
  const stem = await letters.first().boundingBox();
  if (!stem) throw new Error("Letterpress should show the T in its pile.");
  const point = { x: stem.x + stem.width / 2, y: stem.y + stem.height / 2 };
  const covered = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("article[data-deck-card='text/Letterpress'] [data-letter]")?.getAttribute("data-letter"), point);
  expect(covered === "9", "the period's transparent hit box should cover the T for the overlap check");
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  const held = page.locator("article[data-deck-card='text/Letterpress'] [data-letter][data-lifted]");
  expect(await held.getAttribute("data-letter") === "0", "pressing the visible stem of T should lift T through the period's transparent hit box");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await overlap.evaluate(node => node.parentNode?.removeChild(node));

  const heldThroughLanding = await slider.evaluate(node => {
    const port = node.closest("[data-scroll-scene]")!;
    const press = (key: string) => node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    let consumed = false;
    port.addEventListener("wheel", event => { consumed = event.defaultPrevented; }, { once: true });
    press("End");
    node.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
    press("Home");
    return consumed;
  });
  expect(heldThroughLanding, "Letterpress should consume outward wheel input until its title has visibly landed");
  const track = await slider.boundingBox();
  if (!track) throw new Error("Letterpress should show its scrubber.");
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(pathname => location.pathname !== pathname ||
    Number(document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")?.getAttribute("aria-valuenow")) > 0, route, { timeout: SETTLE_TIMEOUT_MS });
  const played = (await state(page)).path === route;
  expect(played, "a wheel step over the Letterpress scrubber should play the scene");
  if (!played) return;

  const stableStack = await page.evaluate(async initial => {
    const glyphs = Array.from(document.querySelectorAll<HTMLElement>("article[data-deck-card='text/Letterpress'] [data-letter]"));
    const range = document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")!;
    const atPile = () => glyphs.every((glyph, index) => glyph.style.transform === initial[index]);
    const readStack = () => glyphs.map(glyph => glyph.style.zIndex).join(" ");
    const stack = readStack();
    const clock = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const press = (key: string) => range.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    async function reach(value: number, ready: () => boolean) {
      const reached = () => Number(range.getAttribute("aria-valuenow")) === value && ready();
      const deadline = performance.now() + 2000;
      while (!reached() && performance.now() < deadline) await clock();
      return reached();
    }
    press("Home");
    if (!(await reach(0, atPile))) return false;
    press("ArrowRight");
    press("ArrowRight");
    if (!(await reach(2, atPile))) return false;
    let stable = true;
    const observer = new MutationObserver(() => { stable &&= readStack() === stack; });
    glyphs.forEach(glyph => observer.observe(glyph, { attributeFilter: ["style"] }));
    press("ArrowRight");
    const departed = await reach(3, () => !atPile());
    press("ArrowLeft");
    const rewound = await reach(2, atPile);
    observer.disconnect();
    return departed && rewound && stable && readStack() === stack;
  }, pile);
  expect(stableStack, "Letterpress should keep the same stacking order over the first departure and reverse");

  const playback = page.locator("article[data-deck-card='text/Letterpress'] [data-playback]");
  const buttonLabel = () => playback.getAttribute("aria-label");
  const progress = () => slider.getAttribute("aria-valuenow");
  const tableOpacity = () => page.locator("article[data-deck-card='text/Letterpress'] [data-pile-plate]").evaluate(node => getComputedStyle(node).opacity);
  await playback.press("Enter");
  await page.waitForFunction(() => Number(document.querySelector("article[data-deck-card='text/Letterpress'] [role=slider]")?.getAttribute("aria-valuenow")) > 10);
  await playback.click();
  const paused = await progress();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(paused === await progress() && await buttonLabel() === "Play animation", "pausing Letterpress should hold the current frame");
  expect(await tableOpacity() === "1", "Letterpress should keep the tabletop opaque during the reveal");
  await playback.click();
  await page.getByRole("button", { name: "Replay animation" }).waitFor();
  expect(await progress() === "100" && await page.locator("article[data-deck-card='text/Letterpress'] [data-letter][data-home]").count() === 10,
    "playing Letterpress should reach the assembled title without scrolling the page");
  expect(await tableOpacity() === "1", "Letterpress should keep the tabletop visible behind the assembled title");
  const startReplay = () => playback.evaluate(button => {
    (button as HTMLButtonElement).click();
    return button.closest("article[data-deck-card='text/Letterpress'] [data-letterpress]")?.querySelector("[role=slider]")?.getAttribute("aria-valuenow");
  });
  expect(await startReplay() === "100", "starting replay should keep the scrubber with the assembled title");
  await page.waitForFunction(() => Number(document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")?.getAttribute("aria-valuenow")) < 65);
  await playback.press("Enter");
  const pausedRewind = Number(await progress());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(pausedRewind > 10 && pausedRewind === Number(await progress()) && await buttonLabel() === "Play animation",
    "pausing replay should hold both the rewind and the scrubber");
  await playback.press("Enter");
  await page.waitForFunction(pausedAt => Number(document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")?.getAttribute("aria-valuenow")) < pausedAt - 8,
    pausedRewind, { timeout: SETTLE_TIMEOUT_MS });
  await page.waitForFunction(() => document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")?.getAttribute("aria-valuenow") === "0");
  await page.waitForFunction(() => Number(document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")?.getAttribute("aria-valuenow")) > 10);
  await slider.press("Home");
  expect(await buttonLabel() !== "Pause animation", "using the scrubber should stop Letterpress playback");

  const trackY = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.9, trackY);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.5, trackY, { steps: 6 });
  // Measured once the drag has reached mid-track and the held thumb has grown to its full size.
  await page.waitForFunction(() => {
    const card = document.querySelector("article[data-deck-card='text/Letterpress']");
    const value = Number(card?.querySelector("[data-letterpress] [role=slider]")?.getAttribute("aria-valuenow"));
    const thumb = card?.querySelector("[data-scrubber-thumb]");
    return value >= 40 && value <= 60 && thumb instanceof Element && getComputedStyle(thumb).scale === "1.15";
  }, undefined, { timeout: SETTLE_TIMEOUT_MS });
  const thumbGap = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const card = document.querySelector("article[data-deck-card='text/Letterpress']");
    const thumb = card?.querySelector("[data-scrubber-thumb]")?.getBoundingClientRect();
    const fill = card?.querySelector("[data-scrubber-fill]")?.getBoundingClientRect();
    return thumb && fill ? Math.abs(thumb.left + thumb.width / 2 - fill.right) : Infinity;
  });
  await page.mouse.up();
  expect(thumbGap <= 1.5, `a held Letterpress thumb should sit on the end of the fill (${thumbGap.toFixed(1)}px off)`);
  await slider.press("Home");

  const waitForPile = () => page.waitForFunction(initial =>
    Array.from(document.querySelectorAll<HTMLElement>("article[data-deck-card='text/Letterpress'] [data-letter]")).every((letter, index) => letter.style.transform === initial[index]),
    pile, { timeout: SETTLE_TIMEOUT_MS });
  await waitForPile();
  for (const letter of await letters.all()) {
    await letter.press("Space");
    await letter.press("Space");
  }
  await page.waitForFunction(() => document.querySelectorAll("article[data-deck-card='text/Letterpress'] [data-letter][data-home]").length === 10);
  expect(await progress() === "0" && await buttonLabel() === "Replay animation",
    "completing the title by hand should offer Replay while the scrubber is still at the start");
  expect(await startReplay() === "100", "replaying a hand-assembled title should rewind from the assembled position");
  await waitForPile();

  await letters.first().focus();
  await slider.focus();
  await page.keyboard.press("End");
  await page.waitForFunction(() => !document.querySelector("article[data-deck-card='text/Letterpress'] [data-letter]:not([data-home])"), undefined, { timeout: SETTLE_TIMEOUT_MS });
  expect(await stack() === initialStack, "scrolling Letterpress should keep overlapping letters in the same depth order");

  const firstLetter = letters.first();
  const restPose = await firstLetter.evaluate(node => (node as HTMLElement).style.transform);
  await firstLetter.hover();
  await page.mouse.down();
  await held.waitFor();
  await page.mouse.wheel(0, 120);
  expect((await state(page)).path === route, "a wheel step during a Letterpress grab should keep the deck in place");
  await page.keyboard.press("Escape");
  expect(await held.count() === 0, "Escape should release the Letterpress pointer even while the scrubber has focus");
  await page.mouse.up();

  const waitForRest = () => page.waitForFunction(pose =>
    document.querySelector<HTMLElement>('article[data-deck-card="text/Letterpress"] [data-letter="0"]')?.style.transform === pose, restPose, { timeout: SETTLE_TIMEOUT_MS });
  await waitForRest();
  await firstLetter.evaluate(node => {
    node.addEventListener("pointerdown", event => {
      if (event instanceof PointerEvent) node.dataset.testPointer = [event.pointerId, event.clientX, event.clientY].join(",");
    }, { once: true });
  });
  await firstLetter.hover();
  await page.mouse.down();
  const releaseShift = await firstLetter.evaluate(node => {
    const before = node.getBoundingClientRect();
    const [pointerId, x, y] = (node.dataset.testPointer ?? "").split(",").map(Number);
    node.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true,
      pointerId,
      clientX: x! + 40,
      clientY: y,
    }));
    const after = node.getBoundingClientRect();
    return after.left + after.width / 2 - before.left - before.width / 2;
  });
  expect(Math.abs(releaseShift - 40) < 3, `Letterpress should spring from the release coordinates, shifting 40px here: ${releaseShift.toFixed(2)}px`);
  await page.mouse.up();

  await waitForRest();

  const scene = page.locator("article[data-deck-card='text/Letterpress'] [data-letterpress]");
  const handOff = async (delta: number, neighbor: string, edge: string) => {
    const bounds = await scene.boundingBox();
    if (!bounds) throw new Error("Letterpress should show its scene at the wheel boundary.");
    await page.mouse.move(bounds.x + bounds.width / 4, bounds.y + bounds.height / 3);
    await page.mouse.wheel(0, delta);
    await page.waitForFunction(({ route, edge }) => location.pathname !== route ||
      document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")?.getAttribute("aria-valuenow") !== edge,
      { route, edge }, { timeout: SETTLE_TIMEOUT_MS });
    expect((await state(page)).path === neighbor, `a fresh outward wheel step should page from Letterpress to ${neighbor}`);
    expect(await scene.locator("[role=slider]").getAttribute("aria-valuenow") === edge, "paging should leave Letterpress at the same boundary");
  };
  const index = cards.findIndex(card => card.slug === LETTERPRESS);
  const neighbors = [[120, cards[index + 1], "100"], [-120, cards[index - 1], "0"]] as const;
  for (const [step, [delta, neighbor, edge]] of neighbors.entries()) {
    if (step > 0) {
      await page.goto(`${origin}${route}`);
      await settle(page, current => current.path === route && isPageOf(current, LETTERPRESS));
      await scene.locator("[data-ready]").waitFor();
    }
    if (neighbor) {
      await handOff(delta, livePath(neighbor.slug), edge);
      continue;
    }
    const bounds = await scene.boundingBox();
    if (!bounds) throw new Error("Letterpress should show its scene at the wheel boundary.");
    await page.mouse.move(bounds.x + bounds.width / 4, bounds.y + bounds.height / 3);
    await page.mouse.wheel(0, delta);
    // clock-allow: a span in which a wheel step past the end must not page.
    await page.waitForTimeout(800);
    expect((await state(page)).path === route, "a wheel step past the end of the deck should leave it on Letterpress");
  }
}

async function checkTinyWorlds(page: Page) {
  const slug = "shaders/TinyWorlds";
  const route = livePath(slug);
  await page.goto(`${origin}${route}`);
  await settle(page, current => current.path === route && isPageOf(current, slug));
  const card = deckCard(page, slug);
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  const scene = (name: string) => card.getByRole("radio", { name, exact: true }).check();
  const model = card.locator("button:enabled:has(canvas)");
  await model.waitFor();
  await scene("Survey");
  await button("Fly skiff").click();
  await card.locator('[data-driving="skiff"]').waitFor();
  const heading = async () => parseInt((await model.locator("text", { hasText: "°" }).textContent()) ?? "", 10);
  const drag = async (dx: number) => {
    const view = await model.boundingBox();
    if (!view) throw new Error("The skiff's view disappeared.");
    const at = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + dx, at.y, { steps: 5 });
    await page.mouse.up();
  };
  const before = await heading();
  await drag(80);
  expect(
    await within(async () => {
      const turned = ((await heading()) - before + 360) % 360;
      return turned > 5 && turned < 180;
    }),
    "dragging right from inside a Tiny World should turn the view right",
  );
  await model.press("Escape");
  await scene("Solstice");
  // Each world downloads when picked. Wait for Solstice's own control before walking in it.
  await button("Watch sunset").waitFor();
  await button("Walk").click();
  await scene("Halftone");
  await card.getByRole("button", { name: /^Walk in Halftone/ }).waitFor();
  await button("Shoot hoops").click();
  await model.press("Space");
  await card.getByText("Short · 0 / 1").waitFor();
  for (let i = 0; i < 10; i++) await model.press("ArrowUp");
  await model.press("Space");
  await card.getByText("Swish · 1 / 2").waitFor();
  // WebKit can blur a keyboard-focused button when the next shot starts with a mouse.
  const box = await model.boundingBox();
  if (!box) throw new Error("The court disappeared after a shot.");
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height * 0.71);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height * 0.522, { steps: 5 });
  await page.mouse.up();
  await card.getByText("Swish · 2 / 3").waitFor();
  await button("Overview").click();
  await button("Walk").waitFor();
  expect((await state(page)).path === route, "arrows and Space on the court should never page the deck");
}

/** Whether `done` comes true in time: a stage follows a new size or a turned wheel a few frames behind it. */
const within = async (done: () => Promise<boolean>, timeout = SETTLE_TIMEOUT_MS) => {
  const deadline = Date.now() + timeout;
  while (!(await done())) {
    if (Date.now() > deadline) return false;
    // clock-allow: the pause between polls, under a deadline.
    await Bun.sleep(POLL_MS);
  }
  return true;
};

const F1_AERO = "shaders/F1Aero";

/** Opens F1 Aero's page once its car is drawn. Drawing takes a runner without a GPU seconds a frame, so each part of its check asks for few. */
async function openF1Aero(page: Page) {
  const route = livePath(F1_AERO);
  await page.goto(`${origin}${route}`);
  await settle(page, current => current.path === route && isPageOf(current, F1_AERO));
  const card = deckCard(page, F1_AERO);
  await card.locator("[data-ready] canvas").waitFor();
  return { route, card, button: (name: string) => card.getByRole("button", { name, exact: true }) };
}

async function checkF1Vortices(page: Page) {
  const { route, card, button } = await openF1Aero(page);
  await button("Vortices").click();
  const dots = card.getByRole("group", { name: "Vortex names" }).getByRole("button");
  await dots.first().waitFor({ timeout: 60_000 });
  const named = dots.and(card.locator("[aria-expanded=true]"));
  expect((await named.count()) === 0, "F1 Aero should keep its vortices' names closed until one is picked");
  const pick = async () => {
    const dot = await dots.last().boundingBox();
    if (dot) await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
    return (await dots.last().getAttribute("aria-expanded")) === "true";
  };
  expect(await pick(), "tapping a vortex's dot in F1 Aero should open its name");
  expect(!(await pick()), "tapping the dot again in F1 Aero should close its name");
  // The narrowest phones show the stage scaled down, and a tap must still find the dot under it.
  const stage = card.getByRole("region", { name: "F1 aerodynamics simulator" });
  const scaled = () => stage.evaluate(element => element.getBoundingClientRect().width / (element as HTMLElement).offsetWidth < 0.99);
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await within(scaled), "a 360px screen should scale F1 Aero's stage down, or this check covers nothing");
  expect(await within(pick), "tapping a vortex's dot in F1 Aero should open its name on the narrowest phones");
  await page.setViewportSize(VIEWPORT);
  await settle(page, current => current.path === route && isPageOf(current, F1_AERO));
  await button("Airflow").click();
  await button("Wake").click();
  expect((await button("Airflow").getAttribute("aria-pressed")) === "true", "F1 Aero's Wake view should show the wake, even with the airflow off before");
}

async function checkF1PartLayout(page: Page) {
  for (const viewport of [{ width: 820, height: 1180 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    const { card, button } = await openF1Aero(page);
    const canvas = (await card.locator("canvas").first().boundingBox())!;
    await page.touchscreen.tap(canvas.x + canvas.width / 2 - 2, canvas.y + canvas.height / 2);
    const info = card.getByRole("group", { name: "Part information" });
    await info.waitFor();
    const note = (await info.boundingBox())!;
    const modes = (await button("Cockpit").boundingBox())!;
    expect(note.y >= modes.y + modes.height || note.y + note.height <= modes.y, "F1 Aero's mode switch should leave the part description clear");
    await button("Close part information").tap();
    expect(!(await info.isVisible()), "the pager should leave the part close button reachable");
  }
}

async function checkF1Pressure(page: Page) {
  const { card, button } = await openF1Aero(page);
  const info = card.getByRole("group", { name: "Part information" });
  await card.locator("canvas").first().click();
  expect(await info.getByText("Sidepod", { exact: true }).isVisible(), "the centre of the car should identify the sidepod");
  const note = (await info.boundingBox())!;
  expect(note.x >= VIEWPORT.width / 2 || note.x + note.width <= VIEWPORT.width / 2, "the desktop note should leave the selected part in the centre clear");
  await button("Close part information").click();
  expect(!(await info.isVisible()), "closing the part description should clear the view");
  await button("Vortices").click();
  await button("Pressure").click();
  expect((await button("Vortices").getAttribute("aria-pressed")) === "false", "F1 Aero shows pressure or vortices, not both");
  const speed = card.getByRole("slider", { name: "Air speed" });
  const downforce = card.getByRole("group", { name: "Downforce estimate" }).locator("strong");
  const before = await downforce.textContent();
  expect(!(await button("Reset").isVisible()), "F1 Aero should offer Reset only once there is something to put back");
  await speed.press("End");
  expect((await downforce.textContent()) !== before, "F1 Aero's downforce should follow the air speed");
  // Zooming holds on to the part under the pointer, far from the middle of the car.
  const box = (await card.locator("canvas").first().boundingBox())!;
  const reading = async (x: number, y: number) => {
    await page.mouse.move(x - 1, y);
    await page.mouse.move(x, y);
    return card.getByText(/^Rear tyreCₚ/).isVisible();
  };
  let tyre: [number, number] | undefined;
  const findTyre = async () => {
    for (let x = 0.62; x < 0.76 && !tyre; x += 0.02) {
      const at: [number, number] = [box.x + box.width * x, box.y + box.height * 0.5];
      if (await reading(...at)) tyre = at;
    }
    return !!tyre;
  };
  const found = await within(findTyre);
  expect(found, "F1 Aero's pressure reading should name the rear tyre under the pointer");
  if (!found) return;
  await page.touchscreen.tap(...tyre!);
  expect(await card.getByText(/^Rear tyreCₚ/).isVisible(), "the tyre pressure reading should stay visible after a finger lifts");
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -20);
  // The rest of the turn within one frame, as a trackpad sends it. Playwright's would each wait for a frame of their own.
  await card.locator("canvas").first().evaluate((canvas, [clientX, clientY]) => {
    for (let turn = 1; turn < 10; turn++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, clientX, clientY, cancelable: true }));
  }, tyre!);
  await page.keyboard.up("Control");
  expect(await within(() => reading(...tyre!)), "zooming in on F1 Aero's rear tyre should keep the tyre under the pointer");
  await button("Reset").press("Enter");
  expect((await downforce.textContent()) === before, "F1 Aero's Reset should put the air speed back");
  expect((await button("Pressure").getAttribute("aria-pressed")) === "true", "F1 Aero's Reset should leave what the car shows alone");
  expect(!(await button("Reset").isVisible()), "F1 Aero's Reset should leave once it has put everything back");
  expect(await button("Play airflow").evaluate(control => control === document.activeElement), "F1 Aero's Reset should hand its focus to the control beside it as it leaves");
  // The site's security policy refuses a worker built from a blob, and the solve then crawls on the page itself.
  const solving = page.waitForEvent("worker", worker => worker.url().includes("/solveWorker"));
  await button("Volume").click();
  expect((await solving).url().startsWith(`${origin}/`), "F1 Aero should solve its volume's airflow in a worker the site serves");
}

async function checkF1Interior(page: Page) {
  const { route, card, button } = await openF1Aero(page);
  const interiorLoaded = () => page.evaluate(() => performance.getEntriesByType("resource").some(entry => /\/interior-[\w-]+\.js/.test(entry.name)));
  expect(!(await interiorLoaded()), "F1 Aero should load its engine and cockpit only once someone asks for them");
  await button("Power unit").click();
  await button("V6").click();
  // Until the engine is drawn, the closed car is there to tap.
  const opened = async () => {
    await card.locator("canvas").first().click();
    return card.getByRole("group", { name: "Part information" }).getByText("V6 engine", { exact: true }).isVisible();
  };
  expect(await within(opened, 60_000), "F1 Aero's Power unit should open the car, and a tap should name what is inside");
  await button("Cockpit").click();
  await card.getByRole("group", { name: "Viewpoint" }).waitFor();
  expect(await interiorLoaded(), "F1 Aero's engine and cockpit should come in a file of their own");
  // The wheel's controls take their place only once the cockpit is drawn.
  await card.getByRole("spinbutton", { name: "Strategy" }).waitFor();
  await button("Aero").click();
  const canvas = card.locator("canvas").first();
  for (const key of ["ArrowDown", "ArrowUp", "Space", "Home"]) await canvas.press(key);
  expect((await state(page)).path === route, "arrows and Space on F1 Aero's car should never page the deck");
}

/** The runners have no WebGPU, so this covers what every browser gets: a still car, a word on why, and the worker that builds the grid. */
async function checkAirLab(page: Page) {
  const slug = "shaders/AirLab";
  const route = livePath(slug);
  await page.goto(`${origin}${route}`);
  await settle(page, current => current.path === route && isPageOf(current, slug));
  const card = deckCard(page, slug);
  if (await page.evaluate(() => !("gpu" in navigator))) {
    await card.getByRole("img", { name: "An open-wheel race car" }).waitFor();
    await card.getByText("needs WebGPU").waitFor();
    expect((await card.getByRole("slider").count()) === 0, "Air Lab should offer no controls where it cannot solve");
  }
  const worker = (await readdir(path.join(webRoot, "dist/assets"))).find(file => /^buildWorker-.+\.js$/.test(file));
  const built = await page.evaluate(
    url =>
      new Promise<string>(resolve => {
        const worker = new Worker(url, { type: "module" });
        worker.onerror = () => resolve("refused");
        worker.onmessage = ({ data }) => {
          if ("laid" in data) return worker.postMessage({ rung: 0, size: 0 });
          worker.terminate();
          resolve("grid" in data && data.grid.solved > 0 ? "built" : String(data.error));
        };
        worker.postMessage({ lay: { model: "Sphere", speed: 72, ride: 40, grid: 0, up: 1, turns: 0, length: 1 } });
      }),
    `${origin}/assets/${worker}`,
  );
  expect(built === "built", `Air Lab's worker should build a grid under the site's security policy, and it said: ${built}`);
}

async function checkInWebKit() {
  const engine = await webkit.launch();
  try {
    const page = await checkedPage(engine, { viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1, hasTouch: true });
    const route = livePath(LETTERPRESS);
    await page.goto(`${origin}${route}`);
    await settle(page, current => current.path === route && isPageOf(current, LETTERPRESS));
    await page.locator("article[data-deck-card='text/Letterpress'] [data-letterpress] [data-ready]").waitFor();
    for (const [glyph, overlap] of [["7", true], ["0", false]] as const) {
      const point = await page.locator(`article[data-deck-card='text/Letterpress'] [data-letter="${glyph}"]`).evaluate((letter, overlap) => {
        const bounds = letter.querySelector("[data-glyph-art]")!.getBoundingClientRect();
        for (let y = Math.ceil(bounds.top); y < bounds.bottom; y += 2) {
          for (let x = Math.ceil(bounds.left); x < bounds.right; x += 2) {
            const hits = document.elementsFromPoint(x, y);
            const ink = hits.find(node => node.matches("[data-glyph-art] path"));
            const top = hits[0]?.closest("article[data-deck-card='text/Letterpress'] [data-letter]");
            if (ink && letter.contains(ink) && (!overlap || (top && top !== letter))) return { x, y };
          }
        }
        return null;
      }, overlap);
      expect(point !== null, `WebKit should expose painted ink for glyph ${glyph}${overlap ? " under an overlapping letter" : ""}`);
      if (!point) continue;
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      const lifted = await page.locator("article[data-deck-card='text/Letterpress'] [data-lifted]").evaluateAll(nodes => nodes[0]?.getAttribute("data-letter"));
      expect(lifted === glyph, `the visible glyph at (${point.x}, ${point.y}) should lift in WebKit; expected ${glyph}, picked ${lifted}`);
      await page.keyboard.press("Escape");
      await page.mouse.up();
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await checkTinyWorlds(page);
    await checkF1Vortices(page);
    await checkF1Pressure(page);
    await checkF1Interior(page);
    await checkAirLab(page);
  } finally {
    await engine.close();
  }
}

/** A part's own page, whose errors fail the check, closed with everything it opened once the part is done. */
function onPage(run: (page: Page) => Promise<void>, options: BrowserContextOptions = {}) {
  return async () => {
    const context = await browser.newContext({ viewport: VIEWPORT, ...options });
    const page = await checkedPage(context);
    page.on("pageerror", error => failures.push(`page error: ${error.message}`));
    await run(page);
    await context.close();
  };
}

/** A tile is a link that opens its page, paging and Back move the URL as a reader expects, and a modified click opens a tab. */
async function checkNavigation(page: Page) {
  await page.goto(`${origin}/`);
  const grid = await settle(page, current => current.layout === "grid");
  expect(grid.layout === "grid" && grid.title === SITE_TITLE, `/ should show the grid titled ${SITE_TITLE}: ${JSON.stringify(grid)}`);
  expect((await tile(page, second.slug).getAttribute("href")) === livePath(second.slug), `the ${second.title} tile should link to ${livePath(second.slug)}`);

  await tile(page, second.slug).click();
  const opened = await settle(page, current => current.layout === "pages" && isPageOf(current, second.slug));
  expect(
    opened.path === livePath(second.slug) && opened.layout === "pages" && !opened.flying && opened.title === routeTitle(second) && opened.entries === grid.entries + 1,
    `a tile click should open ${livePath(second.slug)} as a new history entry: ${JSON.stringify(opened)}`,
  );
  expect(isPageOf(opened, second.slug), `a tile click should fill the page with ${second.title}`);

  await page.keyboard.press("ArrowUp");
  const paged = await settle(page, current => isPageOf(current, first.slug));
  expect(
    paged.path === livePath(first.slug) && paged.title === routeTitle(first) && paged.entries === opened.entries,
    `paging should move the URL without adding history: ${JSON.stringify(paged)}`,
  );

  await page.goBack();
  const back = await settle(page, current => current.layout === "grid");
  expect(back.path === "/" && back.layout === "grid" && back.title === SITE_TITLE, `Back should return to the grid: ${JSON.stringify(back)}`);

  await page.goForward();
  const forward = await settle(page, current => current.layout === "pages" && isPageOf(current, first.slug));
  expect(forward.path === paged.path && forward.layout === "pages", `Forward should reopen the page: ${JSON.stringify(forward)}`);
  expect(isPageOf(forward, first.slug), `Forward should fill the page with ${first.title}`);

  await page.goto(`${origin}/`);
  await settle(page, current => current.layout === "grid");
  const tab = await openedTab(() => tile(page, first.slug).click({ modifiers: ["ControlOrMeta"] }));
  expect(tab !== null && new URL(tab).pathname === livePath(first.slug), `a modified click should open ${livePath(first.slug)} in a new tab, not ${tab}`);
  expect((await state(page)).path === "/", "a modified click should leave this tab on the grid");
}

/** Every path the site answers opens its card, and shows it. */
async function checkPaths(page: Page) {
  for (const card of cards) {
    for (const slug of new Set([card.slug, ...card.members.map(member => member.slug)])) {
      await page.goto(`${origin}${livePath(slug)}`);
      const direct = await settle(page, current => current.layout === "pages" && isPageOf(current, card.slug));
      expect(direct.title === routeTitle(card), `${livePath(slug)} should be titled for ${card.title}: ${JSON.stringify(direct)}`);
      expect(isPageOf(direct, card.slug), `${livePath(slug)} should fill the page with ${card.title}`);
    }
  }
}

/** The camera interrupted mid-flight, on a clock stopped before the page loads. */
async function checkInterruptions() {
  const flights = await browser.newContext({ viewport: VIEWPORT });
  const start = Date.now();
  await flights.clock.install({ time: start });
  await flights.clock.pauseAt(start + 1000);
  const flight = await checkedPage(flights);
  stopped.add(flight);
  flight.on("pageerror", error => failures.push(`page error: ${error.message}`));

  // Paging on while the camera is still flying in: the page that lands must be the one asked for, whole, in every frame.
  await startFlight(flight, first.slug);
  await flight.evaluate(() => {
    const frames: { layout: string | null; left: number; right: number }[] = [];
    Object.assign(window, { __frames: frames });
    const sample = () => {
      const card = Array.from(document.querySelectorAll("article[data-deck-card]")).find(article => {
        const box = article.getBoundingClientRect();
        return box.top < innerHeight / 2 && box.bottom > innerHeight / 2 && box.left < innerWidth / 2 && box.right > innerWidth / 2;
      });
      const box = card?.getBoundingClientRect();
      frames.push({
        layout: document.querySelector("[data-layout]")?.getAttribute("data-layout") ?? null,
        left: box?.left ?? Infinity,
        right: box?.right ?? 0,
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  expect(await clickMidFlight(flight, "Next component"), "the check should page on while the camera is still flying");
  const landed = await settle(flight, current => current.layout === "pages" && isPageOf(current, second.slug));
  expect(landed.path === livePath(second.slug) && landed.layout === "pages" && !landed.flying, `paging mid-flight should land on ${livePath(second.slug)}: ${JSON.stringify(landed)}`);
  expect(isPageOf(landed, second.slug), `paging mid-flight should fill the page with ${second.title}`);
  const frames: { layout: string | null; left: number; right: number }[] = await flight.evaluate(
    () => (window as unknown as { __frames: never[] }).__frames,
  );
  const uncovered = frames.filter(frame => frame.layout === "pages" && (frame.left > PAGE_EDGE || frame.right < VIEWPORT.width - PAGE_EDGE));
  expect(
    uncovered.length === 0,
    `paging mid-flight left the viewport uncovered for ${uncovered.length} frames after the page column took over (first: ${JSON.stringify(uncovered[0])})`,
  );

  // Turning back to the grid mid-flight.
  await startFlight(flight, second.slug);
  expect(await clickMidFlight(flight, "Show all components"), "the check should turn back while the camera is still flying");
  const reversed = await settle(flight, current => current.layout === "grid");
  expect(reversed.path === "/" && reversed.layout === "grid" && !reversed.flying, `turning back mid-flight should rest on the grid: ${JSON.stringify(reversed)}`);

  // A resize mid-flight: the page lands at the new size.
  await startFlight(flight, second.slug);
  expect((await state(flight)).layout === "flight", "the check should resize while the camera is still flying");
  await flight.setViewportSize({ width: 1100, height: 700 });
  const resized = await settle(flight, current => current.layout === "pages" && isPageOf(current, second.slug));
  expect(resized.layout === "pages" && !resized.flying, `a resize mid-flight should still land the page: ${JSON.stringify(resized)}`);
  expect(isPageOf(resized, second.slug), `a resize mid-flight should fill the new viewport with ${second.title}`);
  await flights.close();
}

/** Reduced motion: the same places, and the card is only ever a tile or a page, never a size in between. */
async function checkReducedMotion(calm: Page) {
  await calm.goto(`${origin}/`);
  await settle(calm, current => current.layout === "grid");
  await calm.evaluate(slug => {
    const widths: number[] = [];
    Object.assign(window, { __widths: widths });
    const card = Array.from(document.querySelectorAll("article[data-deck-card]")).find(article => article.getAttribute("data-deck-card") === slug);
    const sample = () => {
      if (card) widths.push(Math.round(card.getBoundingClientRect().width));
      requestAnimationFrame(sample);
    };
    sample();
  }, second.slug);
  await tile(calm, second.slug).click();
  const calmOpened = await settle(calm, current => current.layout === "pages" && isPageOf(current, second.slug));
  expect(calmOpened.path === livePath(second.slug) && calmOpened.layout === "pages" && !calmOpened.flying, `with reduced motion a tile should still open its page: ${JSON.stringify(calmOpened)}`);
  expect(isPageOf(calmOpened, second.slug), `with reduced motion the page should be filled with ${second.title}`);
  await calm.goBack();
  const calmBack = await settle(calm, current => current.layout === "grid");
  expect(calmBack.path === "/" && calmBack.layout === "grid" && !calmBack.flying, `with reduced motion Back should return to the grid: ${JSON.stringify(calmBack)}`);
  const widths: number[] = await calm.evaluate(() => (window as unknown as { __widths: number[] }).__widths);
  const tileWidth = widths[0] ?? 0;
  const pageWidth = Math.max(...widths);
  const between = widths.filter(width => Math.abs(width - tileWidth) > SNAP && Math.abs(width - pageWidth) > SNAP);
  expect(pageWidth > tileWidth * 2, `with reduced motion the card should still grow from a tile to a page: ${tileWidth}px to ${pageWidth}px`);
  expect(between.length === 0, `with reduced motion the card should jump between tile and page, but ${between.length} frames showed it in between (first: ${between[0]}px)`);
}

/** A button that shrinks under the pointer still takes a click let go on its very edge. */
async function checkPressEdges(page: Page) {
  const press = async (name: string, button: Locator) => {
    const still = () => button.evaluate(async element => {
      await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})));
    });
    await button.evaluate(element => {
      element.removeAttribute("data-clicked");
      element.addEventListener("click", () => element.setAttribute("data-clicked", ""));
    });
    await still();
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + 0.5, box.y + box.height / 2);
    await page.mouse.down();
    await still();
    await page.mouse.up();
    expect(await button.getAttribute("data-clicked") !== null, `${name} should take a click on its left edge`);
  };
  await page.goto(`${origin}/tactile`);
  await settle(page, current => isPageOf(current, "tactile") && !current.flying);
  await press("Tactile Controls' count button", page.getByRole("button", { name: /^Clicked/ }));
  await press("Seamless Button", page.getByRole("button", { name: "Continue" }));
  await page.getByRole("radio", { name: "Grain" }).click();
  await press("Seamless Button in Grain", page.getByRole("button", { name: "Continue" }));
  await page.goto(`${origin}/controls`);
  await settle(page, current => isPageOf(current, "controls") && !current.flying);
  await press("Stepper", page.getByRole("button", { name: "Increase Gap" }));
  await press("Twin Buttons", page.getByRole("button", { name: "Show all", exact: true }));
}

/** Digits already rolling stop at the first change after the visitor asks for less motion. */
async function checkRollsStop(page: Page) {
  await page.goto(`${origin}/controls`);
  await settle(page, current => isPageOf(current, "controls") && !current.flying);
  /** Steps once and holds what rolls where it is, so a slow runner cannot miss it. */
  const step = () => page.getByRole("group", { name: "Gap" }).evaluate(async group => {
    group.querySelector<HTMLButtonElement>('button[aria-label^="Increase"]')!.click();
    await new Promise(requestAnimationFrame);
    const rolls = group.getAnimations({ subtree: true }).filter(animation => !(animation instanceof CSSTransition));
    for (const roll of rolls) roll.pause();
    return rolls.length;
  });
  const before = await step();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const after = await step();
  expect(before > 0, "Stepper's digits should roll to a new number");
  expect(after === 0, `with reduced motion Stepper's digits should stop, but ${after} still move`);
}

/** Search, filters and the way back from them, on a phone and a desktop. */
async function checkCatalog(catalog: Page) {
  await catalog.setViewportSize({ width: 390, height: 844 });
  await catalog.goto(`${origin}/`);
  const search = catalog.getByRole("searchbox", { name: "Search components" });
  await search.waitFor();
  const filter = catalog.getByRole("button", { name: /^Filter components,/ });
  const searchLayout = () => search.evaluate(input => {
    const box = input.closest('[role="search"]')!;
    return [box, box.querySelector("kbd svg")!, input].map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].join(",");
    }).join(" ");
  });
  for (const width of [1200, 390]) {
    await catalog.setViewportSize({ width, height: 844 });
    // The search moves between the header and the phone's dock a render after the width changes.
    await catalog.locator(width === 390 ? '[role="search"][data-docked]' : '[role="search"]:not([data-docked])').waitFor();
    await catalog.evaluate(() => document.fonts.ready);
    const idle = await searchLayout();
    if (width === 1200) {
      const centered = await catalog.locator('[role="search"] kbd').evaluate(key => {
        const frame = key.getBoundingClientRect();
        const slash = key.querySelector("path")!.getBoundingClientRect();
        return Math.abs(frame.x + frame.width / 2 - slash.x - slash.width / 2) < 0.5 &&
          Math.abs(frame.y + frame.height / 2 - slash.y - slash.height / 2) < 0.5;
      });
      expect(centered, "The search shortcut should be centered inside its keycap.");
    }
    await search.hover();
    expect(await searchLayout() === idle, `Hovering search should not move it at ${width}px.`);
    await search.click();
    expect(await searchLayout() === idle, `Focusing search should not move it at ${width}px.`);
    expect(await search.evaluate(input => [input, input.closest('[role="search"]')!].every(element =>
      getComputedStyle(element).outlineStyle === "none",
    )), "Clicking search should not draw an outline.");
    await search.fill("dots");
    expect(await searchLayout() === idle, `Showing Clear should not move the search field at ${width}px.`);
    await catalog.getByRole("button", { name: "Clear search" }).click();
    expect(await searchLayout() === idle, `Clearing search should not move the field at ${width}px.`);
    await search.press("Escape");
    await filter.click();
    expect(await filter.getAttribute("aria-expanded") === "true", "The left button should open filters.");
    expect(await searchLayout() === idle, `Opening filters should not shift search at ${width}px.`);
    await catalog.keyboard.press("Tab");
    expect(await catalog.getByRole("button", { name: "All", exact: true }).evaluate(option => document.activeElement === option),
      "Tab should enter the filter options.");
    await catalog.keyboard.press("Escape");
    expect(await filter.evaluate(button => button === document.activeElement && button.getAttribute("aria-expanded") === "false"),
      "Escape should close filters and return focus to their trigger.");
    expect((await state(catalog)).path === "/", "Closing filters should keep the grid open.");
  }
  const view = catalog.getByRole("button", { name: `Back to ${first.title}`, exact: true });
  expect(await catalog.getByRole("link", { name: /back to trevorwaite\.com/i }).isVisible(), "The back link should be visible in the grid.");
  await view.click();
  expect(isPageOf(await settle(catalog, current => current.layout === "pages"), first.slug), "The view button should open the current card.");
  await catalog.getByRole("button", { name: "Show all components" }).click();
  await settle(catalog, current => current.layout === "grid");
  await catalog.keyboard.press("/");
  expect(await search.evaluate(input => input === document.activeElement), "Slash should focus catalog search.");
  expect(await search.evaluate(input => getComputedStyle(input.closest('[role="search"]')!).outlineStyle !== "none"),
    "The keyboard shortcut should give search a visible focus cue.");
  await search.fill("no-such-component-123");
  expect(await catalog.getByRole("button", { name: "No matching components" }).isDisabled(), "With no results the view button should be disabled.");
  await catalog.getByRole("button", { name: "Clear filters" }).click();
  expect(await catalog.locator("article[data-deck-card]").count() === cards.length, "Clearing an empty search should restore the phone grid.");
  // From the grid's end, where narrowing it pulls the scroll up with it.
  await catalog.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  // Down there the search may have folded into a circle that covers its filters. Focus opens it.
  await search.focus();
  await filter.click();
  const shown = () => catalog.locator("article[data-deck-card]").count();
  await catalog.getByRole("button", { name: "Interface", exact: true }).click();
  expect(await filter.getAttribute("aria-expanded") === "true", "Choosing a category should keep the filters open, so another can join it.");
  const interfaceOnly = await shown();
  expect(interfaceOnly < cards.length, "Interface should narrow the grid.");
  await catalog.getByRole("button", { name: "Text", exact: true }).click();
  const both = await shown();
  expect(both > interfaceOnly && both < cards.length, "Choosing Text as well should add its cards to Interface's.");
  expect(await filter.getAttribute("aria-label") === "Filter components, Interface and Text", "The filter button should name every chosen category.");
  await catalog.getByRole("button", { name: "Text", exact: true }).click();
  expect(await shown() === interfaceOnly, "Letting Text go should leave Interface's cards.");
  await catalog.locator("article[data-deck-card] div").first().dispatchEvent("scroll");
  expect(await filter.getAttribute("aria-expanded") === "true", "A component scrolling its own content should leave the filters open.");
  await catalog.keyboard.press("Escape");
  await search.fill("switch");
  await search.press("Enter");
  const match = await settle(catalog, current => current.layout === "pages");
  expect(isPageOf(match, "controls"), "Searching for a switch should open its Controls family.");
  await catalog.goBack();
  await settle(catalog, current => current.layout === "grid");
  expect(await search.inputValue() === "switch", "Back should keep the search.");
  expect(await tile(catalog, "controls").evaluate(link => link === document.activeElement), "Back should return focus to the opened tile.");
  await search.press("Escape");
  expect(await search.inputValue() === "" && (await state(catalog)).path === "/", "Escape in the field should clear search and stay on the grid.");
  await search.press("Enter");
  expect((await state(catalog)).path === "/", "Enter in an empty search should open nothing.");

  // The tiles fill the grid, so the click that dismisses the filters usually lands on one.
  await catalog.setViewportSize(VIEWPORT);
  await catalog.goto(`${origin}/`);
  await filter.click();
  const below = (await tile(catalog, second.slug).boundingBox())!;
  await catalog.mouse.click(below.x + below.width / 2, below.y + below.height / 2);
  expect(await catalog.locator('[role="search"][data-open]').count() === 0, "Clicking outside the filters should close them.");
  expect((await state(catalog)).path === "/", "The click that closes the filters should not open the card under it.");

  // Enter opens the first result, not the card last visited.
  await catalog.goto(`${origin}/text/WordClock`);
  await settle(catalog, current => current.layout === "pages");
  await catalog.getByRole("button", { name: "Show all components" }).click();
  await settle(catalog, current => current.layout === "grid");
  await search.fill("text");
  const firstResult = await catalog.locator("article[data-deck-card]").first().getAttribute("data-deck-card");
  expect(firstResult !== "text/WordClock", "The check needs a last visited card that is not the first result.");
  await search.press("Enter");
  const entered = await settle(catalog, current => current.layout === "pages");
  expect(entered.card.slug === firstResult, `Enter should open the first result, ${firstResult}, not ${entered.card.slug}.`);

  // Clearing a search moves the last visited card far down the grid. The tiles on screen still fill at once.
  const blankTiles = () => catalog.locator("article[data-deck-card]").evaluateAll(tiles => tiles
    .filter(tile => {
      const { top, bottom } = tile.getBoundingClientRect();
      return bottom > 0 && top < innerHeight && !tile.querySelector("[data-deck-fit]")?.childElementCount;
    })
    .map(tile => tile.getAttribute("data-deck-card")));
  await catalog.goto(`${origin}/`);
  await search.fill("wrap");
  await search.press("Enter");
  await settle(catalog, current => current.layout === "pages");
  await catalog.getByRole("button", { name: "Show all components" }).click();
  await settle(catalog, current => current.layout === "grid");
  await catalog.getByRole("button", { name: "Clear search" }).click();
  const blank = await blankTiles();
  expect(blank.length === 0, `Clearing a search should leave no tile on screen empty, but found ${blank.join(", ")}.`);

  await search.fill("no-such-component-123");
  await catalog.getByRole("button", { name: "Clear filters" }).press("Enter");
  expect(await filter.evaluate(button => button === document.activeElement), "Clear filters should hand keyboard focus to the filter button.");
}

/** Forward to a card the search has since hidden: the camera starts from the grid, not from cards already page-sized. */
async function checkHiddenForward(revisit: Page) {
  await revisit.goto(`${origin}/buttons/ProfileButton`);
  await settle(revisit, current => current.layout === "pages");
  await revisit.getByRole("button", { name: "Show all components" }).click();
  await settle(revisit, current => current.layout === "grid");
  await tile(revisit, "buttons/ProfileButton").click();
  await settle(revisit, current => current.layout === "pages");
  await revisit.goBack();
  await settle(revisit, current => current.layout === "grid");
  await revisit.getByRole("searchbox", { name: "Search components" }).fill("wrap");
  const starts = await revisit.evaluate(() => new Promise<string[]>(resolve => {
    const deck = document.querySelector("[data-layout]")!;
    const observer = new MutationObserver(() => {
      if (deck.getAttribute("data-layout") !== "flight") return;
      observer.disconnect();
      // The deck's own frame callback, queued before this one, has drawn where the cards start.
      requestAnimationFrame(() => resolve(Array.from(deck.querySelectorAll<HTMLElement>("article[data-deck-card]"))
        .filter(card => card.offsetWidth > innerWidth * 0.8)
        .map(card => card.getAttribute("data-deck-card")!)));
    });
    observer.observe(deck, { attributes: true });
    history.forward();
  }));
  expect(starts.length === 0, `Forward to a hidden card should fly from its tile, but these started page-sized: ${starts.join(", ")}.`);
  const forwarded = await settle(revisit, current => current.layout === "pages");
  expect(isPageOf(forwarded, "buttons/ProfileButton"), "Forward should still land on the hidden card's page.");
}

const CALM = { reducedMotion: "reduce" } as const;
const parts: Part[] = [
  ["F1 Aero's vortices", onPage(checkF1Vortices, CALM)],
  ["F1 Aero's pressure", onPage(checkF1Pressure, { ...CALM, hasTouch: true })],
  ["F1 Aero's engine and cockpit", onPage(checkF1Interior, CALM)],
  ["Tiny Worlds", onPage(checkTinyWorlds, CALM)],
  ["paths", onPage(checkPaths)],
  ["Letterpress", onPage(checkLetterpressRouting)],
  ["catalog", onPage(checkCatalog, CALM)],
  ["interruptions", checkInterruptions],
  ["letter re-grab", checkLetterRegrab],
  ["forward to a hidden card", onPage(checkHiddenForward)],
  ["navigation", onPage(checkNavigation)],
  ["keyboard focus", onPage(checkKeyboardFocus)],
  ["reduced motion", onPage(checkReducedMotion, CALM)],
  ["press edges", onPage(checkPressEdges)],
  ["rolls stop", onPage(checkRollsStop)],
  ["Air Lab", onPage(checkAirLab, CALM)],
  ["F1 Aero’s part notes", onPage(checkF1PartLayout, { ...CALM, hasTouch: true, isMobile: true })],
];
if (process.argv.includes("--webkit")) parts.push(["WebKit", checkInWebKit]);

try {
  await runParts("routes", parts);
} finally {
  await browser.close();
  await server.close();
}

if (failures.length > 0) {
  console.error(`The Live routes misbehave in a browser:\n${failures.map(failure => `  - ${failure}`).join("\n")}`);
  process.exit(1);
}
console.log(`Links, history, and direct paths work for all ${cards.length} cards.`);
