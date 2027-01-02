import { checkedPage, SOFTWARE_WEBGPU } from "./checkedPage.ts";
import path from "node:path";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { chromium, type Locator, type Page } from "playwright";
import { preview } from "vite";
import { codePath, HOME_URL, livePath } from "../src/lib/liveRoutes.ts";
import type { SourceFile } from "../src/lib/types.ts";
import { readLiveCards } from "../vite/liveCards.ts";
import { FRONT_PITCH, FRONT_YAW, orbitRadiansPerPixel } from "../src/live/particles/GandalfHologram/orbit.ts";
import { deckCard, deckTile, showAllButton } from "./deckCards.ts";
import { checkFlight } from "./checkFlight.ts";
import { checkSea } from "./checkSea.ts";
import { runParts, type Part } from "./shard.ts";

/**
 * Opens every card as a page on a phone-sized screen and fails when a preview
 * had to be scaled down to fit it. A preview wider than the phone page should
 * reflow there, not shrink: shrunk words and touch targets fall under the UI
 * standards. Checks that the grid and every page scroll the document with
 * nothing filled fixed near the top or bottom edge, which is what lets
 * Safari draw its toolbars as glass over the page. Then drags a Spacing Tidy square with a finger, which must follow
 * it, and Focus Pull's focus down its poem, which must not page the deck. Run
 * it after `bun run build`.
 */

const PHONE = { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
/** For the hologram: it lays out and turns the same without its drift, which a runner without a GPU takes seconds to draw a few frames of. */
const STILL = { ...PHONE, reducedMotion: "reduce" } as const;
/** For fingers on a WebGL scene: they land the same on coarser pixels, which such a runner draws in a fraction of the time. */
const COARSE = { ...PHONE, deviceScaleFactor: 1 };
const SETTLE_TIMEOUT_MS = 10_000;
/** Text sets in the runner's fallback font, a few percent wider than a phone's, so only a real shrink fails. */
const MIN_SCALE = 0.9;
const DRAG = { x: 40, y: 30 };

const webRoot = path.resolve(import.meta.dirname, "..");
const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("vite preview did not report a local URL.");

const browser = await chromium.launch();
const failures: string[] = [];

/**
 * Safari draws its toolbars as glass only when the document itself scrolls and
 * no fixed element with a fill sits near the top or bottom edge, which Safari
 * takes as a header or footer and matches the bar to. Fails `where` if the deck
 * breaks either rule.
 */
async function checkGlassToolbars(page: Page, where: string) {
  const problems = await page.evaluate(() => {
    const found: string[] = [];
    const root = document.documentElement;
    const scroller = document.scrollingElement ?? root;
    if (root.dataset.scroll !== "document") found.push("the deck scrolls its own scroller, not the document");
    const locked = (element: Element) => /^(?:hidden|clip)$/.test(getComputedStyle(element).overflowY);
    if (locked(root) || locked(document.body)) found.push("the document cannot scroll");
    else if (scroller.scrollHeight <= scroller.clientHeight) found.push("the document has nothing to scroll");
    const EDGE_BAND = 80;
    const alpha = (color: string) => {
      if (color === "transparent") return 0;
      const slashed = /\/\s*([\d.]+)%?\s*\)$/.exec(color);
      if (slashed) return Number(slashed[1]);
      const parts = /^rgba?\(([^)]*)\)$/.exec(color)?.[1]?.split(",");
      return parts?.length === 4 ? Number(parts[3]) : 1;
    };
    const clear = (color: string) => alpha(color) === 0;
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const style = getComputedStyle(element);
      if (style.position !== "fixed" || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const box = element.getBoundingClientRect();
      const onScreen = box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight;
      if (!onScreen || (box.top > EDGE_BAND && box.bottom < innerHeight - EDGE_BAND)) continue;
      const filled = !clear(style.backgroundColor) || style.backgroundImage !== "none" || style.backdropFilter !== "none";
      if (filled) found.push(`a filled fixed element sits near the ${box.top <= EDGE_BAND ? "top" : "bottom"} edge (${element.className || element.tagName})`);
    }
    return found;
  });
  for (const problem of problems) failures.push(`On a phone, ${where}: ${problem}, so Safari's toolbars turn solid.`);
}

/** Whether `condition` comes true in the page. However slow the machine, only a wrong page runs out the time. */
function comesTrue<Arg>(page: Page, condition: (arg: Arg) => unknown, arg: Arg) {
  return page.waitForFunction(condition as Parameters<typeof page.waitForFunction>[0], arg, { timeout: SETTLE_TIMEOUT_MS }).then(() => true, () => false);
}

/** Goes to a card's page and waits until its preview has loaded. `check:flights` covers getting there from the grid. */
async function openPage(page: Page, slug: string) {
  await page.goto(new URL(livePath(slug), url).href);
  const card = deckCard(page, slug);
  await page.waitForFunction(
    slug => {
      const scroller = document.querySelector('[data-layout="pages"]:not([data-flying])');
      const article = Array.from(document.querySelectorAll("article[data-deck-card]")).find(a => a.getAttribute("data-deck-card") === slug);
      return scroller !== null && article !== undefined && article.querySelector("[data-deck-loading]") === null;
    },
    slug,
    { timeout: SETTLE_TIMEOUT_MS },
  );
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return card;
}

/**
 * Safari on an iPhone 17 Pro Max with its toolbars collapsed, as it shows them
 * once the reader scrolls: the layout viewport, where fixed chrome like the
 * search rests, is the large viewport, 40pt taller than the small one the pages
 * are laid out by, and the screen runs on 58pt below it under the toolbar's
 * glass, where Safari still draws the page; above it is the status bar. The
 * runner's small and large viewports are one, so the deck's probe of the small
 * one is made shorter, and the page is told it is iOS Safari on a screen that size.
 */
const COLLAPSED_TOOLBARS_PX = 40;
const SAFARI_TOOLBAR_FOOT_PX = 58;
const SAFARI = { ...PHONE, screen: { width: PHONE.viewport.width, height: 62 + PHONE.viewport.height + SAFARI_TOOLBAR_FOOT_PX } };
/** A phone page's margin from the screen's edges. */
const PHONE_PAGE_INSET = 8;

async function collapseToolbars(page: Page) {
  await page.addStyleTag({
    content: `div:has(+ [data-layout]) { height: calc(100svh - ${COLLAPSED_TOOLBARS_PX}px) !important; margin-bottom: ${COLLAPSED_TOOLBARS_PX}px !important; }`,
  });
  if (!(await comesTrue(page, short => document.querySelector("div:has(+ [data-layout])")?.clientHeight === innerHeight - short, COLLAPSED_TOOLBARS_PX))) {
    throw new Error("The deck's small viewport probe should sit just before its scroller.");
  }
}

type Edges = { top: number; right: number; bottom: number; left: number };
type MorphSample = { progress: number; shutting: boolean; drawn: Edges; box: Edges };

/** Records the code sheet's morph at every frame from now until it has opened and closed again: its progress, its bar, and the box the bar grows to fill. */
function recordSheetMorph(page: Page) {
  return page.evaluate(() => {
    const samples: MorphSample[] = [];
    Object.assign(window, { sheetMorph: samples });
    let opened = false;
    const log = () => {
      const sheet = document.querySelector("dialog");
      opened ||= Boolean(sheet?.open);
      if (opened && !sheet?.open) return;
      const bar = sheet?.firstElementChild as HTMLElement | null | undefined;
      if (sheet?.open && bar?.style.inset) {
        const edges = (element: Element) => {
          const { top, right, bottom, left } = element.getBoundingClientRect();
          return { top, right, bottom, left };
        };
        samples.push({
          progress: Number.parseFloat(bar.style.getPropertyValue("--morph-progress")),
          shutting: sheet.hasAttribute("data-shutting"),
          drawn: edges(bar),
          box: edges(sheet),
        });
      }
      requestAnimationFrame(log);
    };
    requestAnimationFrame(log);
  });
}

/**
 * How far the recorded sheet strayed from the straight path between `bar` and
 * its own place, at its progress in each frame: 0 when it grew out of the bar
 * and shrank back into it, however few frames the runner drew.
 */
async function sheetMorphStray(page: Page, bar: Edges): Promise<{ opening: number; closing: number; stray: number }> {
  const samples = await page.evaluate(() => (window as unknown as { sheetMorph: MorphSample[] }).sheetMorph);
  let stray = 0;
  for (const { progress, drawn, box } of samples) {
    for (const side of ["top", "right", "bottom", "left"] as const) {
      const off = Math.abs(drawn[side] - (bar[side] + (box[side] - bar[side]) * progress));
      // An unreadable progress is as far off as can be.
      stray = Number.isNaN(off) ? Infinity : Math.max(stray, off);
    }
  }
  return {
    opening: samples.filter(sample => !sample.shutting && sample.progress < 0.99).length,
    closing: samples.filter(sample => sample.shutting && sample.progress < 0.99).length,
    stray,
  };
}

/** Opens `slug` from the grid and returns how far the search ends from the caption bar it hands over to. */
async function captionHandoffGap(page: Page, slug: string): Promise<number> {
  await page.evaluate(() => {
    let dock = document.querySelector<HTMLElement>('[role="search"]');
    while (dock && getComputedStyle(dock).position !== "fixed") dock = dock.parentElement;
    const surface = dock!.firstElementChild!;
    const shown: DOMRect[] = [];
    Object.assign(window, { dockFrames: shown });
    const log = () => {
      if (dock!.style.visibility !== "hidden") shown.push(surface.getBoundingClientRect());
      if (!document.querySelector('[data-layout="pages"]:not([data-flying])')) requestAnimationFrame(log);
    };
    requestAnimationFrame(log);
  });
  await deckTile(page, slug).tap();
  await page.waitForFunction(() => document.querySelector('[data-layout="pages"]:not([data-flying])') !== null, undefined, { timeout: SETTLE_TIMEOUT_MS });
  return deckCard(page, slug).evaluate(article => {
    const bar = article.querySelector(":scope > footer")!.getBoundingClientRect();
    const last = (window as unknown as { dockFrames: DOMRect[] }).dockFrames.at(-1);
    if (!last) return Infinity;
    return Math.max(...(["top", "bottom", "left", "right"] as const).map(side => Math.abs(bar[side] - last[side])));
  });
}

type ViewSample = { progress: number; x: number; y: number; shown: number };

/**
 * Records the view button at every frame: how far its flight has got, its middle, and how many of it show, here and on
 * the open card's caption bar. Returns a function that says how far it strayed from the straight path between its place
 * in the dock and its place on `slug`'s caption bar, and the most and fewest of it that showed at once.
 */
async function watchViewButton(page: Page, slug: string) {
  await page.evaluate(slug => {
    const samples: ViewSample[] = [];
    const button = document.querySelector<HTMLElement>('button[aria-pressed][aria-label^="Back to"]')!;
    const beside = button.parentElement!.parentElement!;
    const view = Array.from(document.querySelectorAll("article[data-deck-card]")).find(card => card.getAttribute("data-deck-card") === slug)!.querySelector(":scope > footer > [data-caption-view]")!;
    Object.assign(window, { viewButton: samples });
    const log = () => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const showing = [button, view].filter(each => each.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
      samples.push({
        progress: Number.parseFloat(beside.style.getPropertyValue("--morph-progress") || "0"),
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        shown: showing.length,
      });
      requestAnimationFrame(log);
    };
    log();
  }, slug);
  return async (landed: { x: number; y: number }) => {
    const samples = await page.evaluate(() => (window as unknown as { viewButton: ViewSample[] }).viewButton.slice());
    const rest = samples[0]!;
    // Hidden on the page, it waits at its place in the dock.
    const strays = samples.map(({ progress, x, y }) =>
      Math.max(Math.abs(x - rest.x - (landed.x - rest.x) * progress), Math.abs(y - rest.y - (landed.y - rest.y) * progress)));
    return {
      flown: samples.filter(({ progress }) => progress > 0.01 && progress < 0.99).length,
      stray: Math.max(...strays),
      most: Math.max(...samples.map(({ shown }) => shown)),
      fewest: Math.min(...samples.map(({ shown }) => shown)),
    };
  };
}

/** The view button flies from the dock into the caption bar and back, turned round partway too, always on one path and never twice or not at all. */
async function checkViewButtonFlight(viewport: { width: number; height: number }) {
  const page = await checkedPage(browser, { ...PHONE, viewport });
  await page.goto(url!);
  const tile = page.locator("article[data-deck-card]").first();
  await tile.waitFor();
  const slug = (await tile.getAttribute("data-deck-card"))!;
  const at = (layout: "pages" | "grid") => page.locator(`[data-layout="${layout}"]:not([data-flying])`).waitFor({ timeout: SETTLE_TIMEOUT_MS });
  const judge = await watchViewButton(page, slug);

  await deckTile(page, slug).tap();
  await at("pages");
  const landed = await deckCard(page, slug).evaluate(article => {
    const { left, right, top, bottom } = article.querySelector(":scope > footer > [data-caption-view]")!.getBoundingClientRect();
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  });
  await showAllButton(page).tap();
  await at("grid");
  // Opened again, and turned back at the first frame it is on its way, which leaves a slow runner the most of the flight.
  const turnedAt = await deckTile(page, slug).evaluate((link: HTMLElement, timeout) => new Promise<number | null>(resolve => {
    const start = performance.now();
    link.click();
    const turn = () => {
      const button = document.querySelector<HTMLElement>('button[aria-pressed][aria-label="Show all components"]');
      const progress = Number.parseFloat(button?.parentElement!.parentElement!.style.getPropertyValue("--morph-progress") || "0");
      if (button && progress > 0) {
        button.click();
        resolve(progress);
      } else if (performance.now() - start > timeout) resolve(null);
      else requestAnimationFrame(turn);
    };
    requestAnimationFrame(turn);
  }), SETTLE_TIMEOUT_MS);
  if (turnedAt === null) throw new Error("The view button landed before the check saw it on its way, so there was no moment to turn back in.");
  await at("grid");
  if (turnedAt > 0.99) failures.push("The check should turn the view button back while it is still on its way.");
  const flight = await judge(landed);
  if (!flight.flown) failures.push("The view button should fly between the dock and the caption bar, not jump.");
  if (flight.stray > 0.5) failures.push(`The view button strayed ${flight.stray.toFixed(1)}px off the path between the dock and its place on the caption bar.`);
  if (flight.most !== 1 || flight.fewest !== 1) failures.push(`As a card opens and closes there should always be one view button, not ${flight.fewest} to ${flight.most}.`);

  // By keyboard, the button that opens the page hands focus to the one it becomes, so a second press goes back.
  const view = page.locator('button[aria-pressed][aria-label^="Back to"]');
  await view.focus();
  await page.keyboard.press("Enter");
  await at("pages");
  const held = await comesTrue(page, () => document.activeElement?.closest("article[data-current] > footer > [data-caption-view]"), undefined);
  if (!held) failures.push("Opened by keyboard with the view button, a page should have focus on its caption bar's view button.");
  await page.close();
}

/** The pages beside the open one that show: none should while it rests, since they sit under Safari's toolbars. */
function besideShown(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const articles = Array.from(document.querySelectorAll<HTMLElement>("article[data-deck-card]"));
    const open = articles.findIndex(article => article.hasAttribute("data-current"));
    return [articles[open - 1], articles[open + 1]]
      .filter(article => article && getComputedStyle(article).opacity !== "0")
      .map(article => article!.getAttribute("aria-label") ?? "");
  });
}

async function checkPortableHologram() {
  const page = await checkedPage(browser, PHONE);
  const slug = "particles/GandalfHologram";
  const sources = await Bun.file(path.join(webRoot, "dist/code", slug + ".json")).json() as SourceFile[];
  const [source] = sources;
  if (sources.length !== 1 || !source) throw new Error("Gandalf’s Hat must be exported as one file.");
  const directory = await mkdtemp(path.join(tmpdir(), "portable-hologram-"));
  try {
    const dependencies = path.join(directory, "node_modules");
    await mkdir(dependencies);
    await Promise.all(["react", "react-dom"].map(name =>
      symlink(path.join(webRoot, "node_modules", name), path.join(dependencies, name), "dir"),
    ));
    const entry = path.join(directory, "GandalfHologram.tsx");
    const mount = 'import { createRoot } from "react-dom/client"; createRoot(document.querySelector("#root")!).render(<GandalfHologram />);';
    await Bun.write(entry, source.code + "\n" + mount);
    const bundle = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const script = bundle.outputs[0];
    if (!script) throw new Error("The downloaded hat component did not bundle.");
    await page.goto("about:blank");
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width"><div id="root" style="width:360px"></div>');
    await page.addScriptTag({ content: await script.text(), type: "module" });
    const canvas = page.locator("#root canvas");
    await canvas.waitFor({ state: "attached" });
    const size = await canvas.boundingBox();
    if (!size || size.height < 200) failures.push("The downloaded hat component collapses inside an auto-height host.");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  await page.close();
}

async function checkTouchRelease(canvas: Locator) {
  const box = await canvas.boundingBox();
  if (!box) throw new Error("The landscape hologram has no canvas for the touch check.");
  const page = canvas.page();
  const input = await page.context().newCDPSession(page);
  const pose = () => canvas.evaluate(element => {
    const gl = (element as HTMLCanvasElement).getContext("webgl2")!;
    const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram;
    const heading = gl.getUniform(program, gl.getUniformLocation(program, "uYaw")!) as Float32Array;
    const tilt = gl.getUniform(program, gl.getUniformLocation(program, "uPitch")!) as Float32Array;
    const drop = gl.getUniform(program, gl.getUniformLocation(program, "uDrop")!) as number;
    return { yaw: Math.atan2(heading[1]!, heading[0]!), pitch: Math.atan2(tilt[1]!, tilt[0]!), drop };
  });
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", yOffset = 0, xOffset = 0, timestamp?: number) =>
    input.send("Input.dispatchTouchEvent", {
      type,
      timestamp,
      touchPoints: type === "touchEnd" ? [] : [{ x: box.x + box.width / 2 + xOffset, y: box.y + box.height / 2 + yOffset }],
    });
  const reaches = async (wanted: (now: Awaited<ReturnType<typeof pose>>) => boolean) => {
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    while (!wanted(await pose())) {
      if (Date.now() > deadline) return false;
      // clock-allow: the pause between polls of the pose, under a deadline.
      await page.waitForTimeout(100);
    }
    return true;
  };

  await page.touchscreen.tap(box.x + 3, box.y + 3);
  if ((await pose()).drop >= 0) failures.push("Tapping outside the hat made the dots fall.");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  if (!await reaches(({ drop }) => drop >= 0)) failures.push("The hat did not fall on tap.");
  if (!await reaches(({ drop }) => drop < 0)) failures.push("The hat did not reform.");

  const route = page.url();
  await touch("touchStart");
  for (const offset of [4, 9, 16, 24, 34]) await touch("touchMove", offset);
  await touch("touchEnd");
  const tilted = await reaches(({ pitch }) => pitch >= FRONT_PITCH + 0.5);
  const { yaw, drop } = await pose();
  if (!tilted || Math.abs(yaw - FRONT_YAW) > 0.01 || drop >= 0 || page.url() !== route) {
    failures.push("A vertical drag starting on the hat should tilt it without paging or dropping the dots.");
  }
  await page.getByRole("button", { name: "Drop the dots" }).press("Home");
  if (!await reaches(now => Math.abs(now.pitch - FRONT_PITCH) <= 0.01 && Math.abs(now.yaw - FRONT_YAW) <= 0.01)) {
    failures.push("Home should return both rotation axes of the hat to the front.");
  }

  // A flick keeps turning after the finger lifts, which only full motion allows. The times are the events' own, so a slow runner flicks as fast.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const start = (await pose()).yaw;
  const offsets = [8, 15, 22, 34];
  const releaseAt = Date.now() / 1000;
  const started = releaseAt - (offsets.length + 1) * 0.016;
  await touch("touchStart", 0, 0, started);
  for (const [index, offset] of offsets.entries()) await touch("touchMove", 0, offset, started + (index + 1) * 0.016);
  await touch("touchEnd", 0, 0, releaseAt);
  const held = offsets.at(-1)! * orbitRadiansPerPixel(box.width, box.height);
  if (!await reaches(({ yaw }) => yaw - start - held >= 0.04)) failures.push("A flick of the hat should keep it turning after the finger lifts.");
  await page.emulateMedia({ reducedMotion: "reduce" });
}

async function checkHologramStage(card: Locator, width: number, height: number) {
  const scene = card.locator("[data-projecting], [data-still]");
  await scene.waitFor({ state: "attached" });
  const live = await scene.evaluate(element => element.hasAttribute("data-projecting"));
  const canvas = scene.locator("canvas");
  const artwork = await canvas.boundingBox();
  if (!artwork || artwork.height < 64) {
    failures.push(`The hat’s artwork is too short at ${width}×${height}.`);
  }
  if (live) {
    const target = scene.getByRole("button", { name: "Drop the dots" });
    const usable = await target.evaluate(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return width >= 44 && height >= 44 && button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    if (!usable) failures.push(`The hat does not receive input at ${width}×${height}.`);
  }
  return live ? canvas : null;
}

async function checkPaintedBuffer(canvas: Locator, previousHeight = 0) {
  const measured = await canvas.evaluate((element, { previousHeight, timeout }) => new Promise<{
    width: number; height: number; buffer: number[]; expected: number[]; matches: boolean;
  }>(resolve => {
    const canvas = element as HTMLCanvasElement;
    const start = performance.now();
    const sample = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const dpr = Math.min(devicePixelRatio || 1, 1.5, 800 / Math.max(width, height));
      const expected = [Math.round(width * dpr), Math.round(height * dpr)];
      const buffer = [canvas.width, canvas.height];
      const matches = height > previousHeight && buffer.every((side, index) => Math.abs(side - expected[index]!) <= 1);
      if (matches || performance.now() - start > timeout) resolve({ width, height, buffer, expected, matches });
      else requestAnimationFrame(sample);
    };
    sample();
  }), { previousHeight, timeout: SETTLE_TIMEOUT_MS });
  if (!measured.matches) {
    const displayed = `${Math.round(measured.width)}×${Math.round(measured.height)}`;
    failures.push(`The hat’s ${displayed} display has a ${measured.buffer.join("×")} drawing buffer, expected ${measured.expected.join("×")}.`);
  }
  return measured.height;
}

async function checkCompactHologram() {
  const page = await checkedPage(browser, { ...STILL, viewport: { width: 568, height: 320 } });
  const card = await openPage(page, "particles/GandalfHologram");
  const canvas = await checkHologramStage(card, 568, 320);
  if (canvas) {
    await checkTouchRelease(canvas);
    const heightBefore = await checkPaintedBuffer(canvas);
    await page.setViewportSize({ width: 667, height: 375 });
    await checkPaintedBuffer(canvas, heightBefore + 5);
  }
  for (const [width, height] of [[320, 280], [375, 320], [375, 321], [375, 376], [874, 402]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await checkHologramStage(card, width, height);
  }
  await page.close();
}

async function checkLargeText() {
  const largeText = await chromium.launch({ args: ["--blink-settings=defaultFontSize=32"] });
  try {
    for (const [width, height] of [[320, 280], [375, 375]] as const) {
      const page = await checkedPage(largeText, { ...STILL, viewport: { width, height } });
      const card = await openPage(page, "particles/GandalfHologram");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const rootFont = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
      if (rootFont !== "32px") failures.push(`The large-text check ran at ${rootFont} instead of 32px.`);
      await checkHologramStage(card, width, height);
      const title = (await card.getAttribute("aria-label")) ?? "";
      const caption = card.getByRole("region", { name: title, exact: true });
      if (await caption.count() !== 1) failures.push(`At ${width}×${height} the hat's page should show one caption named for its card, ${title}.`);
      const thumb = card.locator("[data-caption-scroll] > span");
      const thumbBefore = await thumb.count() ? await thumb.boundingBox() : null;
      const route = page.url();
      if (await caption.count()) {
        await caption.focus();
        await page.keyboard.press("PageDown");
        const scrolled = await comesTrue(page, () => (document.activeElement?.scrollTop ?? 0) > 0, undefined);
        const thumbAfter = thumbBefore && await thumb.boundingBox();
        if (!thumbBefore || !thumbAfter || thumbAfter.y <= thumbBefore.y) {
          failures.push(`At ${width}×${height} with a 32px default font, the caption should show its scroll position.`);
        }
        await page.keyboard.press("Tab");
        const codeFocused = await page.evaluate(() => document.activeElement?.getAttribute("aria-haspopup") === "dialog");
        if (scrolled && codeFocused && page.url() === route) {
          await page.close();
          continue;
        }
      }
      failures.push(`At ${width}×${height} with a 32px default font, the caption should scroll by keyboard and keep Code reachable.`);
      await page.close();
    }
  } finally {
    await largeText.close();
  }
}

async function checkGallery() {
  const page = await checkedPage(browser, PHONE);
  await page.goto(url!);
  // The page loads before the deck renders its cards, which a busy machine shows.
  await page.locator("article[data-deck-card]").first().waitFor();
  const cards = await page
    .locator("article[data-deck-card]")
    .evaluateAll(cards => cards.map(card => ({ slug: card.getAttribute("data-deck-card") ?? "", title: card.getAttribute("aria-label") ?? "" })));
  if (cards.length === 0) throw new Error("The deck rendered no cards.");
  await checkGlassToolbars(page, "the grid");

  const search = page.getByRole("searchbox", { name: "Search components" });
  if (await search.evaluate(field => field.getBoundingClientRect().top < innerHeight / 2)) {
    failures.push("On a phone the search should float at the bottom, in reach of a thumb.");
  }
  // Safari's pull to refresh works on the grid.
  if (await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY !== "auto")) {
    failures.push("The grid should let Safari's pull to refresh reload the page.");
  }
  await search.tap();
  if (await search.evaluate(field => parseFloat(getComputedStyle(field).fontSize) < 16)) {
    failures.push("The search field is small enough to trigger zoom on iOS.");
  }
  // Safari's keyboard shrinks the visual viewport and leaves the layout viewport, where fixed elements sit, behind it.
  const keyboard = 336;
  // Safari also pans the visual viewport to show the field.
  const { overKeyboard, afterBlur } = await search.evaluate((field, keyboard) => {
    const viewport = window.visualViewport!;
    const pan = 120;
    Object.defineProperty(viewport, "height", { configurable: true, get: () => innerHeight - keyboard - pan });
    Object.defineProperty(viewport, "offsetTop", { configurable: true, get: () => pan });
    viewport.dispatchEvent(new Event("resize"));
    let box = field.closest<HTMLElement>('[role="search"]');
    while (box && getComputedStyle(box).position !== "fixed") box = box.parentElement;
    if (!box) throw new Error("The search should sit in a fixed dock.");
    const overKeyboard = innerHeight - keyboard - box.getBoundingClientRect().bottom;
    // A card opened from a result flies out of the dock, which must be back at its rest once the search lets go.
    field.blur();
    const afterBlur = innerHeight - box.getBoundingClientRect().bottom;
    delete (viewport as { height?: number }).height;
    delete (viewport as { offsetTop?: number }).offsetTop;
    viewport.dispatchEvent(new Event("resize"));
    field.focus();
    return { overKeyboard, afterBlur };
  }, keyboard);
  if (overKeyboard < 8) failures.push(`With the keyboard up, the search should rest above it, not ${-overKeyboard}px behind it.`);
  if (Math.abs(afterBlur - 16) > 0.5) failures.push(`Once the search lets go of the keyboard it should rest at the bottom again, not ${afterBlur.toFixed(1)}px up.`);
  await checkClearSearch(page);
  // New results keep the reader's place: the card they had at the top may have moved or gone.
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  await page.evaluate(() => scrollTo(0, 180));
  // The scroll closes the filters, unless a choice comes first: they then take it for the grid settling, and stay open.
  await page.getByRole("button", { name: "Filter components, All", expanded: false }).waitFor();
  // Clicked in the page: Playwright may scroll to a button before it taps.
  await page.getByRole("button", { name: "Graphics", exact: true }).evaluate((option: HTMLElement) => option.click());
  await page.getByRole("button", { name: "Filter components, Graphics" }).waitFor();
  const kept = await page.evaluate(() => scrollY);
  if (kept !== 180) failures.push(`Choosing a category should leave the scroll at 180px, not move it to ${kept}px.`);
  // Scrolling may have folded the search over its filters. Focus opens it.
  await search.focus();
  await page.getByRole("button", { name: "Filter components, Graphics" }).tap();
  await page.getByRole("button", { name: "All", exact: true }).tap();
  if (await page.locator("article[data-deck-card]").count() !== cards.length) {
    failures.push("Tapping All should restore the full grid.");
  }
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  // Filters left open while the reader scrolls on must not take the next tap.
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  const filters = page.getByRole("group", { name: "Filter components" });
  await filters.evaluate(panel => Promise.all(panel.getAnimations({ subtree: true }).map(animation => animation.finished)).then(() => undefined));
  // On the grid, not the panel: the swipe is the reader moving on, not a scroll of the filters.
  const above = await filters.evaluate(panel => panel.getBoundingClientRect().top - 16);
  const finger = await page.context().newCDPSession(page);
  for (let step = 0; step <= 12; step++) {
    await finger.send("Input.dispatchTouchEvent", { type: step ? "touchMove" : "touchStart", touchPoints: [{ x: 200, y: above - (above - 40) / 12 * step }] });
  }
  await page.waitForFunction(() => scrollY > 400);
  // A finger that rests before lifting leaves no glide for the tap to land in. clock-allow: the finger's own rest.
  await page.waitForTimeout(120);
  await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const swiped = await page.locator("article[data-deck-card] > a").evaluateAll(links => {
    const boxes = links.map(link => link.getBoundingClientRect());
    const box = boxes.find(box => box.top >= 100 && box.bottom <= innerHeight)!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  });
  await page.touchscreen.tap(...swiped);
  if (!await comesTrue(page, () => location.pathname !== "/", undefined)) failures.push("After the open filters are swiped off screen, the first tap on a card should open it.");
  await page.goto(url!);

  // With no results the page is at its shortest, and the open filters must still fit on it. Words longer than the field must not close them.
  await search.fill("no component has a name anywhere near as long as this");
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  await filters.evaluate(panel => Promise.all(panel.getAnimations({ subtree: true }).map(animation => animation.finished)).then(() => undefined));
  const unreachable = await filters.getByRole("button").evaluateAll(options => options
    .filter(option => {
      const { left, right, top, bottom } = option.getBoundingClientRect();
      return !option.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
    })
    .map(option => option.textContent));
  if (unreachable.length > 0) failures.push(`With no results, these filters are cut off: ${unreachable.join(", ")}.`);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Clear filters" }).tap();

  // iOS's own bottom search bar is 48px tall, 28px in from each side. It rests low, where a thumb reaches it, 16px above the safe area.
  // The view button ends the row, as tall as the search and 8px from it.
  const docked = await page.evaluate(() => {
    let dock = document.querySelector<HTMLElement>('[role="search"]');
    while (dock && getComputedStyle(dock).position !== "fixed") dock = dock.parentElement;
    const { left, right, height, bottom } = dock!.getBoundingClientRect();
    const button = document.querySelector('button[aria-pressed][aria-label^="Back to"]')!.getBoundingClientRect();
    return {
      left,
      right: innerWidth - button.right,
      height,
      bottom: innerHeight - bottom,
      beside: Math.max(Math.abs(button.left - right - 8), Math.abs(button.top - (bottom - height)), Math.abs(button.bottom - bottom), Math.abs(button.width - height)),
    };
  });
  if (docked.beside > 0.5) failures.push(`The view button should be a 48px circle 8px after the docked search, not ${docked.beside.toFixed(1)}px off that.`);
  if (Math.max(Math.abs(docked.left - 28), Math.abs(docked.right - 28), Math.abs(docked.height - 48)) > 0.5) {
    failures.push(`The docked search should match iOS's at 48px tall and 28px from each side, not ${docked.height}px tall, ${docked.left}px and ${docked.right}px in.`);
  }
  if (Math.abs(docked.bottom - 16) > 0.5) failures.push(`The docked search should rest 16px above the bottom of the screen, not ${docked.bottom}px.`);

  await checkSearchFold(page);

  // Opening a card from the grid, the search grows and rises onto its caption bar, and hands over to it there.
  const [opened] = cards;
  const landed = await captionHandoffGap(page, opened!.slug);
  if (landed > 0.5) failures.push(`Opening ${opened!.title} from the grid, the search ends ${landed.toFixed(1)}px off its caption bar, so the bar jumps when the card takes it over.`);

  if (await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY !== "none")) {
    failures.push(`On ${opened!.title}'s page, a pull past the first page should not reload it.`);
  }

  await page.close();
}

/** Clear only empties the search: it leaves the keyboard as it was, up or down, and the dock where it was. */
async function checkClearSearch(page: Page) {
  const search = page.getByRole("searchbox", { name: "Search components" });
  const clear = page.getByRole("button", { name: "Clear search" });
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);
  const cards = page.locator("article[data-deck-card]");
  const all = await cards.count();

  await search.fill("dots");
  await clear.tap();
  if (await search.inputValue() || await focused() !== "Search components") {
    failures.push("Tapping Clear while typing should empty the search and keep the keyboard open.");
  }

  for (const words of ["dots", "no-such-component"]) {
    await search.fill(words);
    await search.evaluate(field => field.blur());
    await page.evaluate(() => scrollTo(0, 0));
    const focuses = await search.evaluateHandle(field => {
      const seen = { count: 0 };
      field.addEventListener("focus", () => seen.count++);
      return seen;
    });
    await clear.tap();
    if (await search.inputValue() || await cards.count() !== all) failures.push(`Tapping Clear should empty the search of "${words}" and bring every card back.`);
    if (await focused() !== "BODY" || await focuses.evaluate(seen => seen.count) > 0) failures.push(`Tapping Clear on "${words}" with the keyboard down should not focus the field, which raises it, or anything else.`);
    // The results come back a frame or two later, and a fold would start with the scroll that brings.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (!await searchBarWidth(page, "open")) failures.push("Clearing the search should leave its bar open.");
  }

  await search.fill("dots");
  await clear.focus();
  await page.keyboard.press("Enter");
  if (await search.inputValue() || await focused() !== "Filter components, All") {
    failures.push("Clear pressed by key should empty the search and move focus to the filters, which raise no keyboard.");
  }
  await search.fill("dots");
  await search.press("Escape");
  if (await search.inputValue() || await focused() !== "Search components") failures.push("Escape should empty the search and stay in the field.");
}

/** The bar the search rests in, once it has stopped folding. */
function searchBarWidth(page: Page, wanted: "folded" | "open") {
  return comesTrue(page, wanted => {
    let dock = document.querySelector<HTMLElement>('[role="search"]');
    while (dock && getComputedStyle(dock).position !== "fixed") dock = dock.parentElement;
    // Its near end stays at the dock's. Its far end, the last layer under the search itself, slides.
    const end = dock!.querySelector(":scope > :nth-last-child(2) > *")!.getBoundingClientRect().right;
    const width = end - dock!.getBoundingClientRect().left;
    return Math.abs(width - (wanted === "folded" ? 48 : dock!.getBoundingClientRect().width)) < 0.5;
  }, wanted);
}

/** Waits out a swipe's glide: a tap during it only stops it. */
function stopsScrolling(page: Page) {
  return page.evaluate(() => new Promise<void>(rested => {
    let last = NaN;
    let still = 0;
    const look = () => {
      still = scrollY === last ? still + 1 : 0;
      last = scrollY;
      if (still < 10) requestAnimationFrame(look);
      else rested();
    };
    look();
  }));
}

/** Scrolling down folds the search into a circle and scrolling up opens it, as iOS does with its own bars. */
async function checkSearchFold(page: Page) {
  const search = page.getByRole("searchbox", { name: "Search components" });
  const finger = await page.context().newCDPSession(page);
  const swipe = async (from: number, to: number) => {
    for (let step = 0; step <= 12; step++) {
      await finger.send("Input.dispatchTouchEvent", { type: step ? "touchMove" : "touchStart", touchPoints: [{ x: 200, y: from + (to - from) * step / 12 }] });
    }
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await swipe(600, 200);
  if (!await searchBarWidth(page, "folded")) failures.push("Scrolling down the grid should fold the search into a 48px circle.");
  // Where the bar was, the grid shows again, and a tap there is its own.
  const covered = await page.evaluate(() => {
    let dock = document.querySelector<HTMLElement>('[role="search"]');
    while (dock && getComputedStyle(dock).position !== "fixed") dock = dock.parentElement;
    const { left, right, top, bottom } = dock!.getBoundingClientRect();
    return dock!.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  });
  if (covered) failures.push("With the search folded, the room it gave up should take taps for the grid under it.");
  await swipe(300, 420);
  if (!await searchBarWidth(page, "open")) failures.push("Scrolling up the grid should open the search again.");
  await swipe(600, 200);
  await searchBarWidth(page, "folded");
  await stopsScrolling(page);
  await page.touchscreen.tap(52, PHONE.viewport.height - 40);
  if (!await comesTrue(page, () => document.activeElement instanceof HTMLInputElement, undefined) || !await searchBarWidth(page, "open")) {
    failures.push("Tapping the folded search should open it with its field ready to type in.");
  }
  await search.evaluate(field => field.blur());

  // As a screen reader presses it: a click with no finger, on a button that may have focus already. At rest, since a page still coasting closes the filters.
  const filters = page.getByRole("button", { name: /^Filter components/ });
  await filters.focus();
  await swipe(600, 300);
  if (!await searchBarWidth(page, "folded")) failures.push("Scrolling down with the filter button focused should still fold the search.");
  await stopsScrolling(page);
  await filters.evaluate(button => (button as HTMLElement).click());
  if (!await searchBarWidth(page, "open") || await filters.getAttribute("aria-expanded") !== "true") {
    failures.push("Pressing the folded search's filter button should open the search with its filters.");
  }

  // Folded, it still grows onto the caption bar of the card it opens, and that takes in the view button.
  // On the grid, above the open filters: a swipe on them is theirs.
  await swipe(400, 100);
  if (!await searchBarWidth(page, "folded")) failures.push("Scrolling on from the open filters should fold the search again.");
  await stopsScrolling(page);
  const shown = await page.locator("article[data-deck-card]").evaluateAll(articles => articles.find(article => {
    const { top, bottom } = article.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight - 80;
  })?.getAttribute("data-deck-card") ?? null);
  if (!shown) throw new Error("No card is whole on screen to open with the search folded.");
  const landed = await captionHandoffGap(page, shown);
  if (landed > 0.5) failures.push(`Opening ${shown} with the search folded, the search ends ${landed.toFixed(1)}px off its caption bar.`);
  await page.goto(url!);
  await search.waitFor();
}

/** Every `step`th card's page from the `from`th: at rest, its preview fits unscaled, clear of the toolbars and the pages beside it. */
async function checkCards(from: number, step: number) {
  const page = await checkedPage(browser, PHONE);
  const search = page.getByRole("searchbox", { name: "Search components" });
  const cards = (await readLiveCards(path.join(webRoot, "src/live"))).filter((_, index) => index % step === from);
  for (const { slug, title } of cards) {
    const card = await openPage(page, slug);
    await checkGlassToolbars(page, `${title}'s page`);
    if (await search.isVisible()) failures.push(`${title}'s page still shows the search over its caption.`);
    // The search grows into this caption bar, rising straight up to it and out under the view button, which the bar takes in.
    const placed = await card.evaluate(article => {
      let dock = document.querySelector<HTMLElement>('[role="search"]');
      while (dock && getComputedStyle(dock).position !== "fixed") dock = dock.parentElement;
      const footer = article.querySelector(":scope > footer")!;
      const bar = footer.getBoundingClientRect();
      const docked = { left: dock!.getBoundingClientRect().left, right: dock!.nextElementSibling!.getBoundingClientRect().right };
      const button = footer.querySelector(":scope > [data-caption-view] > button")!.getBoundingClientRect();
      const last = Array.from(footer.querySelectorAll(":scope > button")).at(-1)!.getBoundingClientRect();
      return {
        sides: Math.max(Math.abs(bar.left - docked.left), Math.abs(bar.right - docked.right)),
        gap: button.left - last.right,
        words: button.top - footer.firstElementChild!.getBoundingClientRect().bottom,
        // The bar's border is 1px.
        foot: bar.bottom - 1 - button.bottom,
        end: bar.right - 1 - button.right,
        level: Math.max(Math.abs(button.top - last.top), Math.abs(button.bottom - last.bottom), Math.abs(button.width - button.height)),
        spill: footer.scrollWidth - footer.clientWidth,
        fills: Array.from(footer.querySelectorAll(":scope > button, :scope > [data-caption-view]"), each => getComputedStyle(each).backgroundColor),
      };
    });
    if (placed.sides > 0.5) failures.push(`${title}'s caption bar should be as wide as the search and the view button together; its sides are up to ${placed.sides.toFixed(1)}px off theirs.`);
    if ([placed.gap, placed.foot, placed.end].some(space => Math.abs(space - 8) > 0.5) || placed.level > 0.5 || placed.spill > 0) {
      failures.push(`On ${title}'s page the view button should end the caption bar's row of buttons, as tall as they are and 8px from the last one and the bar's edges: ${JSON.stringify(placed)}.`);
    }
    if (Math.abs(placed.words - 16) > 0.5) failures.push(`${title}'s words should end 16px above the caption bar's buttons, not ${placed.words.toFixed(1)}px.`);
    const fills = placed.fills.slice(0, -1);
    if (new Set(fills).size !== 1 || fills.includes(placed.fills.at(-1)!)) failures.push(`${title}'s Code and Reset should share a color that the view button does not have: ${placed.fills.join(", ")}.`);
    const beside = await besideShown(page);
    if (beside.length) failures.push(`On ${title}'s page at rest, ${beside.join(" and ")} show beside it, under where Safari's toolbars sit.`);
    const fit = card.locator("[data-deck-fit]");
    const transform = await fit.evaluate(element => (element as HTMLElement).style.transform);
    const scale = /scale\(([\d.]+)\)/.exec(transform)?.[1];
    if (scale && Number(scale) < MIN_SCALE) {
      failures.push(
        `${title} is scaled to ${Math.round(Number(scale) * 100)}% to fit the page. ` +
          "Give it a phone layout (a `@media (max-width: 48rem)` rule) so it fits unscaled.",
      );
    }
    if (slug === "navigation/PullSheet") {
      const grip = fit.getByRole("slider", { name: "Sheet height" });
      const bounds = await grip.boundingBox();
      if (!bounds) throw new Error("Pull Sheet has no grip.");
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      const waitForPull = async (direction: "up" | "down") => {
        await grip.and(page.locator(`[data-pull='${direction}']`)).waitFor({ timeout: SETTLE_TIMEOUT_MS });
        // The right arm slopes down from the hinge when the tip points up.
        await page.waitForFunction(up => {
          const arm = document.querySelector('[aria-label="Sheet height"] [data-arm="right"]')!;
          const transform = getComputedStyle(arm).transform;
          if (transform === "none") return false;
          const slope = new DOMMatrix(transform).b;
          return up ? slope > 0 : slope < 0;
        }, direction === "up", { timeout: SETTLE_TIMEOUT_MS });
      };
      await page.mouse.move(x, y);
      await page.mouse.down();
      await waitForPull("up");
      await grip.dispatchEvent("pointercancel", { pointerId: 1, pointerType: "mouse" });
      await page.mouse.up();
      if (await grip.getAttribute("aria-valuetext") !== "Peek") failures.push("A cancelled grip press must not advance Pull Sheet.");
      await page.mouse.down();
      await page.mouse.move(x, y - 120, { steps: 6 });
      await waitForPull("up");
      await page.mouse.move(x, y - 110);
      await waitForPull("down");
      await page.mouse.move(x, y - 109);
      await page.mouse.move(x, y - 110);
      if (await grip.getAttribute("data-pull") !== "down") failures.push("One pixel of jitter should not flip the grip.");
      await page.mouse.move(x, y - 115, { steps: 5 });
      await waitForPull("up");
      await grip.dispatchEvent("pointercancel", { pointerId: 1, pointerType: "mouse" });
      await page.mouse.up();
      await page.waitForFunction(top => Math.abs(document.querySelector('[aria-label="Sheet height"]')!.getBoundingClientRect().top - top) < 0.5, bounds.y);
      await grip.tap();
      if (await grip.getAttribute("aria-valuetext") !== "Half") failures.push("A fresh tap after cancellation should raise Pull Sheet to half.");
    }
    if (slug === "navigation/WrapScroll") {
      const frame = fit.getByRole("region", { name: /Wrap Scroll/ });
      const picker = fit.getByRole("group", { name: "Shape" });
      for (const shape of ["Sphere", "Box", "Envelope"]) {
        await picker.getByRole("radio", { name: shape }).check();
        await frame.evaluate(element => {
          element.scrollTop = (element.firstElementChild as HTMLElement).offsetHeight - element.clientHeight;
        });
        const cue = await frame.getByText("Keep scrolling").boundingBox();
        const controls = await picker.boundingBox();
        if (!cue || !controls || cue.y + cue.height > controls.y - 8) failures.push(`Wrap Scroll's ${shape} should leave its scroll cue clear of the shape picker.`);
      }
    }
    if (slug === "particles/GandalfHologram") {
      const stage = await fit.boundingBox();
      const portrait = await fit.locator("canvas").boundingBox();
      if (!stage || !portrait || portrait.x < stage.x - 1 || portrait.x + portrait.width > stage.x + stage.width + 1) {
        failures.push("Gandalf Hologram extends beyond its phone stage.");
      }
    }
  }

  await page.close();
}

/** Sends the page touches, finger by finger. */
async function fingers(page: Page) {
  const touch = await page.context().newCDPSession(page);
  return (type: "touchStart" | "touchMove" | "touchEnd", ...points: { x: number; y: number; id?: number }[]) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((point, index) => ({ ...point, id: point.id ?? index })) });
}

/** Listens for the page's touch moves, to tell which of them it kept from the deck. */
const watchMoves = (page: Page) =>
  page.evaluate(() => {
    const held = window as unknown as { heldMoves: boolean[] };
    held.heldMoves = [];
    document.addEventListener("touchmove", event => held.heldMoves.push(event.defaultPrevented));
  });

/** Drags a finger across `middle`: whether the page kept its moves, and whether the deck paged. One that `rests` stops before it lifts, so it is no flick. */
function dragger(page: Page, send: Awaited<ReturnType<typeof fingers>>) {
  return async (middle: { x: number; y: number }, dx: number, dy: number, rests = false) => {
    await page.evaluate(() => { (window as unknown as { heldMoves: boolean[] }).heldMoves.length = 0; });
    const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
    await send("touchStart", { x: middle.x - dx / 2, y: middle.y - dy / 2 });
    for (let step = 1; step <= 10; step++) await send("touchMove", { x: middle.x - dx / 2 + (dx * step) / 10, y: middle.y - dy / 2 + (dy * step) / 10 });
    // clock-allow: a finger that has not moved for a while lifts without speed.
    if (rests) await page.waitForTimeout(150);
    await send("touchEnd");
    // clock-allow: a span after the lift in which the deck must not page.
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
    const moves = await page.evaluate(() => (window as unknown as { heldMoves: boolean[] }).heldMoves);
    // The first moves come before the finger has travelled far enough to say which way it is going.
    return { kept: moves.length > 0 && moves.slice(-5).every(Boolean), paged: after !== before };
  };
}

async function checkGestures() {
  const page = await checkedPage(browser, PHONE);
  // A square holds an SVG, so the finger lands on a child of the draggable item.
  const tidy = await openPage(page, "tools/SpacingTidy");
  const square = tidy.getByRole("button", { name: "Square 1", exact: true });
  const box = await square.boundingBox();
  if (!box) throw new Error("Spacing Tidy has no Square 1 on its page.");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const send = await fingers(page);
  await send("touchStart", start);
  for (let step = 1; step <= 10; step++) {
    await send("touchMove", { x: start.x + (DRAG.x * step) / 10, y: start.y + (DRAG.y * step) / 10 });
  }
  await send("touchEnd");
  const moved = await square.boundingBox();
  if (!moved || Math.abs(moved.x - box.x - DRAG.x) > 2 || Math.abs(moved.y - box.y - DRAG.y) > 2) {
    failures.push(
      `A finger dragged a Spacing Tidy square by ${DRAG.x}, ${DRAG.y} but it moved by ` +
        `${Math.round((moved?.x ?? box.x) - box.x)}, ${Math.round((moved?.y ?? box.y) - box.y)}.`,
    );
  }

  // The runner has no WebGPU, so the poem's lines are the CSS fallback's, where the line under a finger is the one nearest it.
  const focusPull = await openPage(page, "shaders/FocusPull");
  const poem = focusPull.locator("[data-line]");
  const [from, to] = await Promise.all([poem.nth(1).boundingBox(), poem.nth(6).boundingBox()]);
  if (!from || !to) throw new Error("Focus Pull should show its poem's lines.");
  const slider = focusPull.getByRole("slider", { name: "Line in focus" });
  const focusStage = await slider.boundingBox();
  if (!focusStage) throw new Error("Focus Pull should show its stage.");
  await watchMoves(page);
  const dragDown = async (x: number) => {
    await page.evaluate(() => { (window as unknown as { heldMoves: boolean[] }).heldMoves.length = 0; });
    await send("touchStart", { x, y: from.y + from.height / 2 });
    for (let step = 1; step <= 10; step++) {
      await send("touchMove", { x, y: from.y + from.height / 2 + ((to.y - from.y) * step) / 10 });
    }
    await send("touchEnd");
    // clock-allow: a span after the lift in which the deck must not page.
    await page.waitForTimeout(400);
    return page.evaluate(() => (window as unknown as { heldMoves: boolean[] }).heldMoves);
  };
  const placeBefore = await page.evaluate(() => ({ path: location.pathname, top: document.scrollingElement!.scrollTop }));
  const onPoem = await dragDown(from.x + from.width / 2);
  const placeAfter = await page.evaluate(() => ({ path: location.pathname, top: document.scrollingElement!.scrollTop }));
  const inFocus = await slider.getAttribute("aria-valuenow");
  if (inFocus !== "7" || !onPoem.every(Boolean) || placeAfter.path !== placeBefore.path || placeAfter.top !== placeBefore.top) {
    failures.push(`A finger dragged down Focus Pull's poem should leave line 7 in focus without paging; line ${inFocus} was in focus.`);
  }
  const beside = await dragDown(focusStage.x + 6);
  if (beside.length === 0 || beside.some(Boolean)) {
    failures.push("A finger swiping beside Focus Pull's poem should be free to page the deck.");
  }

  // Each of these may have paged on; the next opens its own card.
  const curve = await openPage(page, "tools/Curve");
  const ramp = await curve.getByRole("img", { name: /^The motion as a ramp/ }).boundingBox();
  const snap = curve.getByRole("button", { name: /^Snap/ });
  const row = await snap.boundingBox();
  if (!ramp || !row) throw new Error("Curve should show its ramp and its checks.");
  await watchMoves(page);
  const drag = dragger(page, send);
  const drawn = await drag({ x: ramp.x + ramp.width / 2, y: ramp.y + ramp.height / 2 }, 0, -120);
  const broke = await curve.locator('button[data-status="fail"]').count();
  if (!drawn.kept || drawn.paged || broke === 0) failures.push("A finger drawing straight up Curve's ramp should break its motion, not page the deck.");
  if ((await drag({ x: row.x + row.width / 2, y: row.y + row.height / 2 }, 0, -120)).kept) failures.push("A finger swiping up from Curve's checks should be free to page the deck.");

  const particles = await openPage(page, "text/ParticleText");
  const name = await particles.locator("h1").boundingBox();
  if (!name) throw new Error("Particle Text should show its name.");
  await watchMoves(page);
  const sweep = await dragger(page, send)({ x: name.x + name.width / 2, y: name.y + name.height / 2 + 60 }, 0, 120);
  if (!sweep.kept || sweep.paged) failures.push("A finger sweeping down from Particle Text's name should blow its dots about, not page the deck.");
  const canvas = await particles.locator("canvas").elementHandle();
  const beyond = page.waitForFunction(
    ({ canvas, edge }) => {
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      const box = canvas.getBoundingClientRect();
      const from = Math.round(((edge - box.top) * canvas.height) / box.height);
      if (from >= canvas.height) return false;
      const { data } = canvas.getContext("2d")!.getImageData(0, from, canvas.width, canvas.height - from);
      return data.some((value, index) => index % 4 === 3 && value > 0);
    },
    { canvas, edge: name.y + 2 * name.height },
    { timeout: SETTLE_TIMEOUT_MS },
  ).then(() => true, () => false);
  // One press cannot throw a dot that far. Three in one task can, however slow the runner: no frame comes between them to carry the dots out from under the next.
  await particles.locator("h1").getByText("Trevor Waite").evaluate((text, at) => {
    const press = { bubbles: true, pointerId: 1, pointerType: "mouse", ...at };
    for (let i = 0; i < 3; i++) text.dispatchEvent(new PointerEvent("pointerdown", press));
    text.dispatchEvent(new PointerEvent("pointerup", press));
  }, { clientX: name.x + name.width / 2, clientY: name.y + name.height / 2 });
  const flown = await beyond;
  if (!flown) failures.push("Particle Text's dots should stay in sight a full line below its name, not vanish at the edge of a box.");

  await page.close();
}

async function checkWorldGestures() {
  const page = await checkedPage(browser, COARSE);
  const send = await fingers(page);
  const dragFrom = dragger(page, send);
  // Tiny Worlds keeps a finger it is using: a sideways spin of the overview, and any drag while zoomed in, walking, or driving.
  const worlds = await openPage(page, "shaders/TinyWorlds");
  const world = worlds.getByRole("button", { name: /^Zoom into / });
  await world.and(page.locator(":enabled")).waitFor({ timeout: SETTLE_TIMEOUT_MS });
  const worldBox = await world.boundingBox();
  if (!worldBox) throw new Error("Tiny Worlds should show its world.");
  const middle = { x: worldBox.x + worldBox.width / 2, y: worldBox.y + worldBox.height / 2 };
  await watchMoves(page);
  if (!(await dragFrom(middle, 120, 0)).kept) failures.push("A sideways spin of Tiny Worlds' overview should keep the finger, not page the deck.");
  if ((await dragFrom(middle, 0, 120)).kept) failures.push("A vertical swipe over Tiny Worlds' overview should be free to page the deck.");
  // That swipe may have paged on; come back to the world before tapping into it.
  await openPage(page, "shaders/TinyWorlds");
  await world.and(page.locator(":enabled")).waitFor({ timeout: SETTLE_TIMEOUT_MS });
  await watchMoves(page);
  await send("touchStart", middle);
  await send("touchEnd");
  await worlds.getByRole("button", { name: /^Zoom into /, pressed: true }).waitFor({ timeout: SETTLE_TIMEOUT_MS });
  const zoomedDrag = await dragFrom(middle, 0, 120);
  if (!zoomedDrag.kept || zoomedDrag.paged) failures.push("Dragging a zoomed-in Tiny World up or down should keep the finger to look around, not page the deck.");

  await page.close();
}

/** The boxes Measured Boxes holds, and what each one's button is called. */
const BOXES = [
  ["Black Hole", /^A black hole in a measured box/],
  ["Ferrofluid", /^A drop of magnetic liquid afloat with no weight in a measured box/],
  ["Starlings", /^A flock of starlings at dusk in a measured box/],
  ["Iceberg", /^An iceberg afloat in a measured box/],
] as const;

async function checkBoxSupport() {
  const page = await checkedPage(browser, STILL);
  await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
  const card = await openPage(page, "shaders/MeasuredBoxes");
  await card.getByText("Measured Boxes needs WebGPU").waitFor({ timeout: SETTLE_TIMEOUT_MS });
  if (await card.getByRole("radio").count()) failures.push("Measured Boxes should hide unavailable scenes.");
  await page.close();
}

async function checkBoxGestures(box: (typeof BOXES)[number]) {
  // Exercise every renderer and its gestures on a runner without a physical GPU.
  const software = await chromium.launch({ args: SOFTWARE_WEBGPU });
  try {
    await turnBox(box, software);
  } finally {
    await software.close();
  }
}

async function turnBox([title, name]: (typeof BOXES)[number], host: typeof browser) {
  // Still, it is drawn only when something turns it.
  const page = await checkedPage(host, { ...COARSE, reducedMotion: "reduce" });
  const dragFrom = dragger(page, await fingers(page));
  const card = await openPage(page, "shaders/MeasuredBoxes");
  await card.getByRole("radio", { name: title, exact: true }).check();
  const surface = card.getByRole("button", { name });
  await surface.and(page.locator(":enabled")).waitFor({ timeout: SETTLE_TIMEOUT_MS });
  const bounds = await surface.boundingBox();
  if (!bounds) throw new Error(`${title} should show its box.`);
  const middle = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const drawn = (await surface.elementHandle())!;
  const pose = () =>
    drawn.evaluate(async root => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Array.from(root.querySelectorAll("span[style*='transform']"), mark => mark.getAttribute("style")).join();
    });
  // A runner without a GPU can take seconds to draw the box where the finger left it.
  const tips = (before: string) =>
    page
      .waitForFunction(
        ([root, was]) => Array.from(root.querySelectorAll("span[style*='transform']"), mark => mark.getAttribute("style")).join() !== was,
        [drawn, before] as const,
        { timeout: SETTLE_TIMEOUT_MS },
      )
      .then(() => true, () => false);
  await watchMoves(page);
  for (const distance of [160, -160]) {
    const before = await pose();
    const drag = await dragFrom(middle, 0, distance);
    if (!drag.kept || drag.paged || !(await tips(before))) failures.push(`A finger going ${distance > 0 ? "down" : "up"} on ${title}'s box should tip it, not page the deck.`);
  }
  if ((await dragFrom({ x: middle.x, y: bounds.y + bounds.height * 0.14 }, 0, -80)).kept) failures.push(`A finger swiping up above ${title}'s box should be free to page the deck.`);
  if (title === "Starlings") await checkFlight(page);
  if (title === "Iceberg") await checkSea(page);
  await page.close();
}

/** F1 Aero's page under a finger, its car paused: it is drawn again only when something moves it, where moving air has a runner without a GPU draw it all along. */
async function openAero() {
  const page = await checkedPage(browser, COARSE);
  const send = await fingers(page);
  const card = await openPage(page, "shaders/F1Aero");
  await card.locator("[data-ready] canvas").waitFor({ timeout: SETTLE_TIMEOUT_MS });
  await card.locator("canvas").first().press("Space");
  await watchMoves(page);
  const handle = (expanded?: boolean) => card.getByRole("button", { name: "Controls", exact: true, expanded });
  return {
    page,
    send,
    aero: card,
    dragFrom: dragger(page, send),
    controls: handle(),
    opened: handle(true),
    shut: handle(false),
    openControls: async () => {
      await handle().tap();
      await handle(true).waitFor({ timeout: SETTLE_TIMEOUT_MS });
      // They slide up from below, so a finger aimed before they stop would land beside them.
      await page.waitForFunction(
        root => !root!.getAnimations({ subtree: true }).some(animation => animation instanceof CSSTransition),
        await card.locator("[data-open]:has(canvas)").elementHandle(),
        { timeout: SETTLE_TIMEOUT_MS },
      );
    },
  };
}

/** F1 Aero lets a finger page over the whole car, and keeps it close up, where it looks around. */
async function checkAeroPull() {
  const { page, send, aero, dragFrom, controls, opened } = await openAero();
  const carBox = await aero.locator("canvas").first().boundingBox();
  if (!carBox) throw new Error("F1 Aero should show its car.");
  const overCar = { x: carBox.x + carBox.width / 2, y: carBox.y + carBox.height / 2 };
  const cockpit = aero.getByRole("button", { name: "Cockpit", exact: true });
  const grabbed = await cockpit.boundingBox();
  if (!grabbed) throw new Error("F1 Aero should show its modes in the dock.");
  if ((await dragFrom(overCar, 0, 80, true)).kept) failures.push("A vertical swipe over F1 Aero's whole car should be free to page the deck.");
  // The deck glides back from the swipe, carrying the dock with it.
  await page.waitForFunction(([button, top]) => Math.abs(button.getBoundingClientRect().top - top) < 0.5, [(await cockpit.elementHandle())!, grabbed.y] as const, { timeout: SETTLE_TIMEOUT_MS });
  // Its controls wait below the stage. A finger on the dock carries them up, whatever it lands on, and lets them settle.
  const front = aero.getByRole("button", { name: "Front", exact: true });
  if (await front.isVisible()) failures.push("F1 Aero should leave a phone's stage to the car until its controls are asked for.");
  const handleAt = async () => (await controls.boundingBox())!.y;
  const pulledFrom = await handleAt();
  const pull = { x: grabbed.x + grabbed.width / 2, y: grabbed.y + grabbed.height / 2 };
  const pagedFrom = await page.evaluate(() => document.scrollingElement!.scrollTop);
  await send("touchStart", pull);
  // The dock takes hold once the finger has shown its direction, so it trails by that first step. A slow page draws
  // several steps as one, so let it draw the first alone, and the last before measuring.
  await send("touchMove", { x: pull.x, y: pull.y - 16 });
  await aero.locator("[data-pulling]").waitFor({ state: "attached", timeout: SETTLE_TIMEOUT_MS });
  for (let step = 2; step <= 10; step++) await send("touchMove", { x: pull.x, y: pull.y - step * 16 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const carried = pulledFrom - (await handleAt());
  if (Math.abs(carried - 144) > 2) failures.push(`F1 Aero's dock should follow the finger pulling it up; 160px carried it ${carried.toFixed(0)}px.`);
  await send("touchEnd");
  if (!(await opened.waitFor({ timeout: SETTLE_TIMEOUT_MS }).then(() => true, () => false))) failures.push("F1 Aero's controls should open once pulled most of the way up.");
  const mode = await aero.locator("[aria-label=Mode] [aria-pressed=true]").textContent();
  if (mode !== "Aero") failures.push("Pulling F1 Aero's dock up by a mode should not press it.");
  if ((await page.evaluate(() => document.scrollingElement!.scrollTop)) !== pagedFrom) failures.push("Pulling F1 Aero's dock up should not page the deck.");
  await front.tap();
  const closeDrag = await dragFrom(overCar, 0, 80);
  if (!closeDrag.kept || closeDrag.paged) failures.push("Dragging F1 Aero's close-up up or down should keep the finger to look around, not page the deck.");
  await page.close();
}

/** A finger works F1 Aero's sliders without paging the deck. */
async function checkAeroSliders() {
  const { page, aero, dragFrom, shut, openControls } = await openAero();
  await openControls();
  // A finger slides them from anywhere on their rows, by as far as it goes, and one swiping down past them changes nothing.
  const ride = aero.getByRole("slider", { name: "Static ride" });
  const line = await ride.boundingBox();
  if (!line) throw new Error("F1 Aero's open controls should show its sliders.");
  const rideFrom = Number(await ride.inputValue());
  const nearEnd = { x: line.x + line.width - 40, y: line.y + line.height / 2 };
  const slid = await dragFrom(nearEnd, -44, 0);
  const rideTo = Number(await ride.inputValue());
  // The slider's 77mm run across its input less a 40px thumb, and the finger's first step shows its direction.
  const rideDue = rideFrom - (77 * 39.6) / (line.width - 40);
  if (slid.paged || Math.abs(rideTo - rideDue) > 1.5) failures.push(`A finger sliding F1 Aero's Static ride should move it by as far as it goes, to about ${rideDue.toFixed(0)}mm; it went from ${rideFrom} to ${rideTo}mm.`);
  const swiped = await dragFrom({ x: nearEnd.x, y: nearEnd.y + 80 }, 0, 160);
  if (swiped.paged || !(await shut.waitFor({ timeout: SETTLE_TIMEOUT_MS }).then(() => true, () => false))) failures.push("Swiping down over F1 Aero's sliders should close its controls, not page the deck.");
  await openControls();
  if (Number(await ride.inputValue()) !== rideTo) failures.push("Swiping down over F1 Aero's sliders should not change them.");
  await page.close();
}

/** A finger puts F1 Aero's open controls away, and a tile in the grid never shows them. */
async function checkAeroDismissal() {
  const { page, aero, dragFrom, shut, openControls } = await openAero();
  await openControls();
  const camera = aero.locator("[aria-label=Camera] [aria-pressed=true]");
  const chosen = await camera.textContent();
  // The open controls go down with a finger the same way, from any part of them.
  const volume = await aero.getByRole("button", { name: "Volume", exact: true }).boundingBox();
  if (!volume) throw new Error("F1 Aero's open controls should show its cameras.");
  const dismissal = await dragFrom({ x: volume.x + volume.width / 2, y: volume.y + volume.height / 2 + 80 }, 0, 160);
  if (dismissal.paged || !(await shut.waitFor({ timeout: SETTLE_TIMEOUT_MS }).then(() => true, () => false))) failures.push("Dragging F1 Aero's open controls down should close them, not page the deck.");
  if ((await camera.textContent()) !== chosen) failures.push("Dragging F1 Aero's controls down by a camera should not press it.");
  await openControls();
  // Left open, they still give the tile in the grid to the car.
  await showAllButton(page).tap();
  const cleared = await comesTrue(page, slug => {
    const stage = document.querySelector(`[data-layout="grid"] article[data-deck-card="${slug}"] [data-showcase] [data-open]`);
    const opacity = (selector: string) => stage && getComputedStyle(stage.querySelector(selector)!).opacity;
    return opacity("canvas") === "1" && opacity("footer") === "0";
  }, "shaders/F1Aero");
  if (!cleared) failures.push("F1 Aero's tile in the grid should show the car, not the controls left open on its page.");
  await page.close();
}

async function checkLetterpress() {
  const page = await checkedPage(browser, PHONE);
  const send = await fingers(page);
  await page.addInitScript(() => { Math.random = () => 0; });
  for (const [width, height] of [[320, 320], [667, 375], [390, 390]] as const) {
    await page.setViewportSize({ width, height });
    const scene = await openPage(page, "text/Letterpress");
    const { hints, rail, play } = await scene.locator("[data-letterpress]").evaluate((stage: HTMLElement) => {
      const scale = stage.getBoundingClientRect().width / stage.offsetWidth;
      const hints = Array.from(stage.querySelectorAll<HTMLElement>("[data-compact-hint]"))
        .filter(hint => hint.getClientRects().length > 0)
        .map(hint => Number.parseFloat(getComputedStyle(hint).fontSize) * scale);
      const rail = stage.querySelector("[role=slider]")!.getBoundingClientRect().height;
      const playback = stage.querySelector("[data-playback]")!.getBoundingClientRect();
      return { hints, rail, play: Math.min(playback.width, playback.height) };
    });
    if (hints.length !== 1 || hints.some(size => size < 11.5) || rail < 44) {
      failures.push(`Letterpress at ${width}×${height} needs readable hints and a 44px scrubber. Measured ${hints.map(size => size.toFixed(1)).join(", ")}px hints and a ${rail.toFixed(1)}px scrubber.`);
    }
    if (play < 43.9) failures.push(`Letterpress needs a 44px playback target at ${width}×${height}; the button measured ${play.toFixed(1)}px.`);
    if (width === 320) {
      const clipped = await scene.locator("[data-letterpress]").evaluate((stage, timeout) => {
        const start = performance.now();
        const art = Array.from(stage.querySelectorAll("[data-glyph-art]"));
        const port = stage.closest("[data-scroll-scene]")!;
        let worst = 0;
        port.scrollTop = port.scrollHeight;
        return new Promise<number>(resolve => {
          function sample() {
            const bounds = stage.getBoundingClientRect();
            for (const artwork of art) {
              const glyph = artwork.getBoundingClientRect();
              worst = Math.max(worst, bounds.top - glyph.top, glyph.bottom - bounds.bottom);
            }
            // Until the reveal is done, however many frames a slow runner takes to get there.
            if (stage.querySelector("[data-letter]:not([data-home])") && performance.now() - start < timeout) requestAnimationFrame(sample);
            else resolve(worst);
          }
          requestAnimationFrame(sample);
        });
      }, SETTLE_TIMEOUT_MS);
      if (clipped > 1) failures.push(`Letterpress clips its letters by ${clipped.toFixed(1)}px during the 320×320 reveal.`);
      const target = await scene.locator("[data-letter]").evaluateAll(letters => Math.min(...letters.flatMap(letter => {
        const { width, height } = letter.getBoundingClientRect();
        return [width, height];
      })));
      if (target < 43.9) failures.push(`Letterpress needs 44px press areas at 320×320. The smallest measured ${target.toFixed(1)}px.`);
    }
  }
  const letterpress = deckCard(page, "text/Letterpress");
  const scrubber = letterpress.getByRole("slider", { name: "Scroll to assemble" });
  await scrubber.focus();
  await page.keyboard.press("End");
  await page.waitForFunction(() => !document.querySelector("article[data-deck-card='text/Letterpress'] [data-letter]:not([data-home])"), undefined, { timeout: SETTLE_TIMEOUT_MS });
  const letter = await letterpress.getByRole("button", { name: "Letter k", exact: true }).boundingBox();
  if (!letter) throw new Error("Letterpress should show the letter k.");
  await send("touchStart", { x: letter.x + letter.width / 2 - 6, y: letter.y + letter.height / 2 });
  const lifted = letterpress.locator("[data-letter][data-lifted]");
  await lifted.waitFor({ timeout: SETTLE_TIMEOUT_MS });
  if (await lifted.getAttribute("aria-label") !== "Letter k") failures.push("Touching the left side of k should lift k in compact Letterpress.");
  await send("touchEnd");

  await page.setViewportSize(PHONE.viewport);
  const tallCard = await openPage(page, "text/Letterpress");
  const stage = tallCard.locator("[data-letterpress]");
  const rail = tallCard.getByRole("slider");
  const tee = tallCard.getByRole("button", { name: "Letter T", exact: true });
  const allLanded = () => page.waitForFunction(() => !document.querySelector("article[data-deck-card='text/Letterpress'] [data-letter]:not([data-home])"), undefined, { timeout: SETTLE_TIMEOUT_MS });
  const teeCenter = async () => {
    const box = await tee.boundingBox();
    if (!box) throw new Error("Letterpress should show the letter T.");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await rail.focus();
  await page.keyboard.press("End");
  await allLanded();
  const tallLifted = tallCard.locator("[data-lifted]");
  for (const alreadyLifted of [false, true]) {
    const first = await teeCenter();
    await send("touchStart", first);
    if (alreadyLifted) await tallLifted.waitFor({ timeout: SETTLE_TIMEOUT_MS });
    await send("touchStart", first, { x: first.x + 60, y: 38 });
    // clock-allow: a span in which a hold the second finger cancelled must not lift the letter.
    if (!alreadyLifted) await page.waitForTimeout(200);
    if (await tallLifted.count() > 0) failures.push("A second touch should cancel a Letterpress hold.");
    await send("touchEnd");
    if (await tallCard.locator("[data-placed]").count() > 0) failures.push("A two-finger gesture should leave the letter in its original slot.");
    await allLanded();
  }
  const dragStart = await teeCenter();
  const dragPause = { x: dragStart.x + 72, y: dragStart.y };
  const dragEnd = { x: dragStart.x + 96, y: dragStart.y };
  await send("touchStart", dragStart);
  await send("touchMove", dragPause);
  await tee.and(tallLifted).waitFor({ timeout: SETTLE_TIMEOUT_MS });
  // clock-allow: the finger's own pause mid-drag.
  await page.waitForTimeout(260);
  await send("touchMove", dragEnd);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const heldCenter = await teeCenter();
  const contactError = Math.hypot(heldCenter.x - dragEnd.x, heldCenter.y - dragEnd.y);
  if (contactError > 12) {
    failures.push(`A horizontal Letterpress drag drifted ${contactError.toFixed(1)}px from the finger after the hold timer expired.`);
  }
  await send("touchEnd");
  await allLanded();

  await openPage(page, "text/Letterpress");
  const bounds = await stage.boundingBox();
  if (!bounds) throw new Error("Letterpress should show a stage.");
  const swipeFrom = { x: bounds.x + bounds.width * 0.24, y: bounds.y + bounds.height * 0.88 };
  const scrollTop = () => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);
  async function swipe(distance: number, staggerRelease = false) {
    await send("touchStart", swipeFrom);
    for (let step = 1; step <= 8; step++) {
      await send("touchMove", { x: swipeFrom.x, y: swipeFrom.y - distance * step / 8 });
    }
    const beforeRelease = await scrollTop();
    if (staggerRelease) {
      const inside = { x: swipeFrom.x, y: swipeFrom.y - distance, id: 0 };
      const outside = { x: swipeFrom.x + 60, y: 38, id: 1 };
      await send("touchStart", inside, outside);
      await send("touchEnd", inside);
      await send("touchEnd", outside);
    } else {
      await send("touchEnd");
    }
    return beforeRelease;
  }
  const play = stage.locator("[data-playback]");
  const playBox = await play.boundingBox();
  if (!playBox) throw new Error("Letterpress should show its playback control.");
  await send("touchStart", { x: playBox.x + playBox.width / 2, y: playBox.y + playBox.height / 2 });
  await send("touchEnd");
  const playbackProgress = async () => Number(await rail.getAttribute("aria-valuenow"));
  await page.waitForFunction(() => Number(document.querySelector("article[data-deck-card='text/Letterpress'] [data-letterpress] [role=slider]")?.getAttribute("aria-valuenow")) > 35);
  const beforeManualProgress = await playbackProgress();
  const beforeManualSwipe = await scrollTop();
  const duringManualSwipe = await swipe(90);
  if (await play.getAttribute("data-playing") !== null || duringManualSwipe !== beforeManualSwipe ||
    await playbackProgress() <= beforeManualProgress) {
    failures.push("A phone swipe during playback should advance from the current Letterpress frame.");
  }
  await openPage(page, "text/Letterpress");
  const deckStart = await scrollTop();
  await swipe(575);
  const duringSecond = await swipe(275, true);
  await allLanded();
  if (Math.abs(duringSecond - deckStart) > 1 || Math.abs(await scrollTop() - deckStart) > 1) {
    failures.push("A touch swipe should stay on Letterpress until the title lands.");
  }
  const order = await page.locator("article[data-deck-card]").evaluateAll(cards => cards.map(card => card.getAttribute("data-deck-card")));
  const next = order[order.indexOf("text/Letterpress") + 1];
  const duringFresh = await swipe(525);
  if (!next) {
    // clock-allow: a span in which a swipe past the last card must not page.
    await page.waitForTimeout(600);
    if (new URL(page.url()).pathname !== "/text/Letterpress") failures.push("A swipe past the last card should leave the deck on Letterpress.");
  } else if (duringFresh === deckStart) {
    failures.push("The first fresh swipe after a split touch release should move to the next card.");
  } else {
    await page.waitForURL(url => url.pathname === `/${next}`, { timeout: SETTLE_TIMEOUT_MS });
  }

  await page.clock.install();
  await openPage(page, "text/Letterpress");
  await page.clock.pauseAt(Date.now() + 1000);
  await rail.press("End");
  await page.clock.runFor(1000);
  if (await tee.getAttribute("data-home") === null) throw new Error("The re-grab check needs the assembled Letterpress title.");
  const teeStart = await teeCenter();
  await send("touchStart", teeStart);
  await page.clock.runFor(200);
  if (!await tee.and(tallLifted).count()) throw new Error("The re-grab check should start by lifting T from its slot.");
  await send("touchMove", { x: teeStart.x + 120, y: teeStart.y + 60 });
  await page.clock.runFor(16);
  await send("touchEnd");
  await page.clock.runFor(32);
  const contact = await teeCenter();
  await send("touchStart", contact);
  await page.clock.runFor(200);
  const regrabbed = await teeCenter();
  if (!await tee.and(tallLifted).count() || Math.hypot(regrabbed.x - contact.x, regrabbed.y - contact.y) > 18) {
    failures.push("A touch re-grab should lift the returning letter under the original contact.");
  }
  await send("touchEnd");
  await page.close();
}

/** The initials at the top of the grid: a tap turns TS to TW, in its place, and follows them home; coming back turns them to TS again. */
async function checkHomeMark() {
  const page = await checkedPage(browser, PHONE);
  // No content at first, which leaves the browser on the page to look at the mark after a tap.
  let answers = false;
  await page.route(`${HOME_URL}/**`, route => route.fulfill(answers ? { contentType: "text/html", body: "<title>Home</title>" } : { status: 204 }));
  await page.goto(url!);
  await page.locator("article[data-deck-card]").first().waitFor();
  const mark = page.getByRole("link", { name: "back to trevorwaite.com" });
  const reads = (letter: string) => comesTrue(page, letter => {
    const letters = Array.from(document.querySelectorAll<HTMLElement>("a[aria-label$='trevorwaite.com'] span > span")).filter(each => each.textContent);
    const shown = letters.filter(each => getComputedStyle(each).opacity !== "0");
    return shown.length === 1 && shown[0]!.textContent === letter && getComputedStyle(shown[0]!).filter === "none";
  }, letter);
  const box = await mark.boundingBox();
  if (!box || box.width < 44 || box.height < 44) failures.push(`The TS mark should be at least 44px each way to tap, not ${box?.width}x${box?.height}.`);
  if (!(await reads("S"))) failures.push("The mark at the top of the grid should read TS, its S sharp.");
  const pageshow = (persisted: boolean) => page.evaluate(persisted => dispatchEvent(new PageTransitionEvent("pageshow", { persisted })), persisted);
  await mark.tap();
  await pageshow(false);
  if (!(await reads("W"))) failures.push("A tap on the TS mark should turn it to TW, and the page's own first load ending should not turn it back.");
  await pageshow(true);
  if (!(await reads("S"))) failures.push("Shown again from the browser's cache, the mark should read TS again.");
  answers = true;
  await mark.tap();
  const home = await page.waitForURL(`${HOME_URL}/**`, { timeout: SETTLE_TIMEOUT_MS }).then(() => true, () => false);
  if (!home) failures.push(`A tap on the TS mark should go to ${HOME_URL}; it is at ${page.url()}.`);
  await page.goBack();
  if (!(await reads("S"))) failures.push("Back from the main site, the mark should read TS again.");
  await page.close();
}

/** Safari matches a toolbar to a dialog, or its backdrop whatever its color, under the middle of that edge, 4px in (WebKit's LocalFrameView::fixedContainerEdges). */
async function checkDialogEdges(page: Page, where: string) {
  const met = await page.evaluate(() => {
    const edges = { top: 4, bottom: innerHeight - 4 };
    return Object.entries(edges).flatMap(([edge, y]) => (document.elementFromPoint(innerWidth / 2, y)?.closest("dialog") ? [edge] : []));
  });
  if (met.length) failures.push(`On a phone, ${where} or its backdrop meets the ${met.join(" and ")} of the screen, so Safari's toolbars turn solid there.`);
}

/** The code sheet leaves Safari's toolbars glass, and its buttons put each file's code, and a prompt whose links answer, on the clipboard. */
async function checkCodeSheet() {
  const page = await checkedPage(browser, PHONE);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const slug = "controls";
  const card = await openPage(page, slug);
  await card.getByRole("button", { name: "Code" }).tap();
  const sheet = page.locator("dialog[open]");
  await sheet.getByRole("button", { name: "Copy code" }).waitFor({ timeout: SETTLE_TIMEOUT_MS });
  await checkDialogEdges(page, "the code sheet");

  const read = async (format: "json" | "md") => {
    const response = await page.request.get(new URL(codePath(slug, format), url).href);
    if (!response.ok()) throw new Error(`The ${format} code of ${slug} answered ${response.status()}.`);
    return response.text();
  };
  const copied = async (name: string) => {
    const button = sheet.getByRole("button", { name });
    await button.tap();
    if (!(await comesTrue(page, name => document.querySelector(`dialog[open] [aria-label="${name}"]`)?.getAttribute("data-state") === "copied", name))) {
      failures.push(`${name} in the code sheet should say it copied.`);
    }
    return page.evaluate(() => navigator.clipboard.readText());
  };
  const files = JSON.parse(await read("json")) as SourceFile[];
  const download = await read("md");
  const tabs = sheet.getByRole("tab");
  if (await tabs.count() !== files.length) failures.push(`The code sheet should have a tab for each of ${slug}'s ${files.length} files, not ${await tabs.count()}.`);
  for (const [index, file] of files.entries()) {
    await tabs.nth(index).tap();
    if (await copied("Copy code") !== file.code) failures.push(`Copy code should copy ${file.name} exactly.`);
    if (!download.includes(file.code.trim())) failures.push(`The download ${slug}'s prompt links to should hold ${file.name}.`);
  }
  const prompt = await copied("Copy prompt");
  for (const path of [codePath(slug, "md"), livePath(slug)]) {
    if (!prompt.split("\n").some(line => line.endsWith(` ${new URL(path, url).href}`))) failures.push(`The copied prompt should link to ${path}.`);
  }
  await page.close();
}

/**
 * With Safari's toolbars collapsed, the search still lands on the caption bar it
 * hands over to, and the pages beside a resting page stay out of sight, now
 * partly in the layout viewport, until a finger pulls the page toward them.
 */
async function checkCollapsedToolbars() {
  const page = await checkedPage(browser, SAFARI);
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
    CSS.supports = ((...args: string[]) => args[0] === "-webkit-touch-callout" || supports(...args)) as typeof CSS.supports;
  });
  await page.goto(url!);
  await collapseToolbars(page);
  const opened = await page.locator("article[data-deck-card]").first().getAttribute("data-deck-card");
  const title = await deckCard(page, opened!).getAttribute("aria-label");
  const landed = await captionHandoffGap(page, opened!);
  if (landed > 0.5) failures.push(`With Safari's toolbars collapsed, opening ${title} from the grid, the search ends ${landed.toFixed(1)}px off its caption bar, so the bar jumps when the card takes it over.`);
  // Let the open card finish settling, so the page column is at rest.
  await page.waitForFunction(() => document.querySelector("article[data-current]")!.getAnimations({ subtree: false }).length === 0, undefined, { timeout: SETTLE_TIMEOUT_MS });
  const atRest = await besideShown(page);
  if (atRest.length) failures.push(`With Safari's toolbars collapsed, ${atRest.join(" and ")} show beside ${title} at rest, under the toolbars.`);
  // The page runs on under Safari's toolbar to a margin short of the screen's foot, its bottom corners inside the screen's,
  // and its caption bar rests above the toolbar, where the search does with the toolbar up.
  const foot = await page.evaluate(() => {
    const article = document.querySelector("article[data-current]")!;
    return {
      card: article.getBoundingClientRect().bottom,
      bar: article.querySelector(":scope > footer")!.getBoundingClientRect().bottom,
      corner: getComputedStyle(article).borderBottomLeftRadius,
      large: innerHeight,
      small: document.querySelector("div:has(+ [data-layout])")!.clientHeight,
    };
  });
  const screenFoot = foot.large + SAFARI_TOOLBAR_FOOT_PX;
  if (Math.abs(foot.card - (screenFoot - PHONE_PAGE_INSET)) > 0.5 || foot.corner !== "54px") {
    failures.push(`In Safari, ${title}'s page should run under the toolbar to ${PHONE_PAGE_INSET}px short of the screen's foot with 54px corners; it ends ${(screenFoot - foot.card).toFixed(1)}px short with ${foot.corner} corners.`);
  }
  if (Math.abs(foot.bar - (foot.small - 16)) > 0.5) {
    failures.push(`In Safari, ${title}'s caption bar should rest 16px above the small viewport's bottom, clear of the toolbar; it rests ${(foot.small - foot.bar).toFixed(1)}px above.`);
  }

  const finger = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove", y: number) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: 200, y }] });
  // Less than a page turn, so the page springs back when the finger lifts.
  await touch("touchStart", 600);
  for (let step = 1; step <= 6; step++) await touch("touchMove", 600 - step * 10);
  // The page below shows from the scroll the pull makes, which lands a frame after the touch.
  const pulled = await comesTrue(page, () => {
    const articles = Array.from(document.querySelectorAll<HTMLElement>("article[data-deck-card]"));
    return getComputedStyle(articles[articles.findIndex(article => article.hasAttribute("data-current")) + 1]!).opacity === "1";
  }, undefined);
  if (!pulled) failures.push(`Pulling ${title}'s page up should bring in the page below it; it stayed hidden.`);
  await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const settled = await comesTrue(page, inset => {
    const articles = Array.from(document.querySelectorAll<HTMLElement>("article[data-deck-card]"));
    const open = articles.findIndex(article => article.hasAttribute("data-current"));
    return Math.abs(articles[open]!.getBoundingClientRect().top - inset) < 0.5 && getComputedStyle(articles[open + 1]!).opacity === "0";
  }, PHONE_PAGE_INSET);
  if (!settled) failures.push(`Once ${title}'s page springs back to rest, the page below it should be out of sight again.`);

  // The code sheet grows out of the caption bar, over it, and shrinks back into it, which then shows again with focus on its Code button.
  const article = page.locator("article[data-current]");
  const shown = await article.getAttribute("aria-label");
  const bar = await article.evaluate(element => {
    const { top, right, bottom, left } = element.querySelector(":scope > footer")!.getBoundingClientRect();
    return { top, right, bottom, left };
  });
  await recordSheetMorph(page);
  await article.getByRole("button", { name: "Code" }).tap();
  await page.locator("dialog[open]").waitFor({ timeout: SETTLE_TIMEOUT_MS });
  // Grown, if it grows at all: the samples below say whether it did.
  if (await comesTrue(page, () => document.querySelector<HTMLElement>("dialog[open] > div")?.style.getPropertyValue("--morph-progress") === "1", undefined)) {
    const rest = await page.locator("dialog[open]").evaluate(sheet => sheet.getBoundingClientRect().bottom);
    if (Math.abs(rest - bar.bottom) > 0.5) {
      failures.push(`${shown}'s code sheet should rest on the caption bar's bottom edge, as one surface; it rests ${(bar.bottom - rest).toFixed(1)}px above it.`);
    }
    // A morph frame restyles only the elements that read it: one reaching the listing's thousands of tokens restyles them all, every frame.
    // Found and read in one call: the highlighter swaps the tokens, and one read after it left reads as unstyled.
    const reached: string[] = await page
      .waitForFunction(() => {
        const token = document.querySelector("dialog[open] pre code span span");
        return token && ["--morph-in", "--morph-paint"].filter(name => getComputedStyle(token).getPropertyValue(name).trim() !== "0");
      }, undefined, { timeout: SETTLE_TIMEOUT_MS })
      .then(found => found.jsonValue() as Promise<string[]>);
    if (reached.length) failures.push(`${shown}'s code listing inherits ${reached.join(" and ")} from its sheet, so every frame of the morph restyles all of its code.`);
  }
  await page.getByRole("button", { name: "Close code" }).tap();
  const returned = await comesTrue(page, () => {
    const footer = document.querySelector("article[data-current] > footer")!;
    return !document.querySelector("dialog[open]") && getComputedStyle(footer).visibility === "visible" && footer.contains(document.activeElement);
  }, undefined);
  if (!returned) failures.push(`Once ${shown}'s code sheet has shrunk away, its caption bar should show again with focus back on Code.`);
  const morph = await sheetMorphStray(page, bar);
  if (!morph.opening || !morph.closing) {
    failures.push(`${shown}'s code sheet should grow out of its caption bar and shrink back into it; it ${morph.opening ? "closed at once" : "opened at once"}.`);
  } else if (morph.stray > 0.5) {
    failures.push(`${shown}'s code sheet strayed ${morph.stray.toFixed(1)}px off the path between its caption bar and its place, so it does not grow out of the bar or back into it.`);
  }

  // Escape shrinks the sheet; a second Escape as it shrinks the browser lets no page stop, which closes it at once, with focus still back on Code.
  await article.getByRole("button", { name: "Code" }).tap();
  await comesTrue(page, () => document.querySelector<HTMLElement>("dialog[open] > div")?.style.getPropertyValue("--morph-progress") === "1", undefined);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const escaped = await comesTrue(page, () => {
    const footer = document.querySelector("article[data-current] > footer")!;
    return !document.querySelector("dialog[open]") && footer.contains(document.activeElement);
  }, undefined);
  if (!escaped) failures.push(`Escaping ${shown}'s code sheet twice as it shrinks should still hand focus back to Code.`);

  // Turned on its side with the sheet open, the phone shows the whole sheet, which then closes.
  await article.getByRole("button", { name: "Code" }).tap();
  if (!(await comesTrue(page, () => document.querySelector<HTMLElement>("dialog[open] > div")?.style.getPropertyValue("--morph-progress") === "1", undefined))) {
    const state = await page.evaluate(() => `open: ${Boolean(document.querySelector("dialog[open]"))}, at ${location.pathname}`);
    failures.push(`${shown}'s code sheet should open and grow again once escaped (${state}).`);
    await page.close();
    return;
  }
  await page.setViewportSize({ width: SAFARI.viewport.height, height: SAFARI.viewport.width });
  const turned = await comesTrue(page, () => {
    const sheet = document.querySelector<HTMLDialogElement>("dialog[open]");
    const box = sheet?.getBoundingClientRect();
    return box !== undefined && box.top >= 0 && box.bottom <= innerHeight && !sheet!.style.bottom && !sheet!.style.maxHeight;
  }, undefined);
  if (!turned) {
    const state = await page.evaluate(() => `open: ${Boolean(document.querySelector("dialog[open]"))}, at ${location.pathname}`);
    failures.push(`Turning the phone with ${shown}'s code sheet open should show the whole sheet (${state}).`);
    await page.close();
    return;
  }
  await page.getByRole("button", { name: "Close code" }).tap();
  if (!(await comesTrue(page, () => !document.querySelector("dialog[open]"), undefined))) {
    failures.push(`Once the phone has turned, ${shown}'s code sheet should still close.`);
  }
  await page.close();
}

/** Tactile Controls' menu folds to its card, whatever the screen's width: clear of the button below it, with every item free to tap. */
async function checkFoldedMenu(viewport: { width: number; height: number }) {
  const page = await checkedPage(browser, { ...PHONE, viewport });
  const card = await openPage(page, "tactile");
  await card.getByRole("button", { name: "Open site menu" }).tap();
  const menu = card.getByRole("navigation", { name: "site menu" });
  await page.waitForFunction(nav => nav?.closest("[data-open]")?.getAnimations({ subtree: true }).length === 0, await menu.elementHandle(), { timeout: SETTLE_TIMEOUT_MS });
  const [opened, below] = [await menu.boundingBox(), await card.getByRole("button", { name: /^Clicked/ }).boundingBox()];
  if (!opened || !below || opened.y + opened.height > below.y) failures.push(`Tactile Controls' open menu at ${viewport.width}px should stop short of the button below it.`);
  const items = menu.getByRole("button");
  if (await items.count() !== 7) failures.push(`Tactile Controls' open menu at ${viewport.width}px should show its 7 items, not ${await items.count()}.`);
  const covered = await items.evaluateAll(buttons => buttons.flatMap(item => {
    const box = item.getBoundingClientRect();
    const room = item.closest("nav")!.getBoundingClientRect();
    const reach = [box.left + box.width * 0.1, box.left + box.width / 2, box.left + box.width * 0.9];
    const free = box.top >= room.top - 1 && box.bottom <= room.bottom + 1 && reach.every(x => item.contains(document.elementFromPoint(x, box.top + box.height / 2)));
    return free ? [] : [item.getAttribute("aria-label") ?? item.textContent];
  }));
  if (covered.length > 0) failures.push(`Tactile Controls' open menu at ${viewport.width}px should show each item whole and free to tap, but not ${covered.join(", ")}.`);
  await page.close();
}

const CARD_SHARES = 3;
const cardShare = (share: number): Part => [`cards ${share}/${CARD_SHARES}`, () => checkCards(share - 1, CARD_SHARES)];
const parts: Part[] = [
  ["pulling F1 Aero's controls up", checkAeroPull],
  ["sliding F1 Aero's controls", checkAeroSliders],
  ["putting F1 Aero's controls away", checkAeroDismissal],
  ["Tiny Worlds under a finger", checkWorldGestures],
  ["folded menu on a phone", () => checkFoldedMenu({ width: 360, height: 740 })],
  cardShare(1),
  ["grid", checkGallery],
  ["view button's flight", () => checkViewButtonFlight(PHONE.viewport)],
  // Here the caption is narrower than the dock, so both of the bar's sides move.
  ["view button's flight on a small tablet", () => checkViewButtonFlight({ width: 750, height: 900 })],
  cardShare(2),
  ["collapsed toolbars", checkCollapsedToolbars],
  ["TS mark", checkHomeMark],
  ["code sheet", checkCodeSheet],
  ["Measured Boxes without WebGPU", checkBoxSupport],
  ...BOXES.map((box): Part => [`${box[0]} under a finger`, () => checkBoxGestures(box)]),
  ["compact hologram", checkCompactHologram],
  ["Letterpress", checkLetterpress],
  cardShare(3),
  ["folded menu on a desktop", () => checkFoldedMenu({ width: 1280, height: 800 })],
  ["portable hologram", checkPortableHologram],
  ["hologram at large text", checkLargeText],
  ["Spacing Tidy, Focus Pull, Curve, and Particle Text under a finger", checkGestures],
];

try {
  // Four cores a lane: a page starved of them by the page beside it settles late and fails for no fault of its own.
  await runParts("phone", parts, Math.max(1, Math.floor(availableParallelism() / 4)));
} finally {
  await browser.close();
  await server.close();
}

if (failures.length > 0) {
  console.error(`Phone or standalone checks failed.\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(`Every card fits its ${PHONE.viewport.width}px phone page under glass toolbars, the search, caption bar, and code sheet morph as one bar with Safari's toolbars collapsed, the TS mark leads home, the code sheet copies its code and prompt, touch targeting works in Spacing Tidy, Focus Pull, Curve, Particle Text, Letterpress, Tiny Worlds, the four measured boxes, and F1 Aero, Tactile Controls' menu opens clear of its neighbors, and the hologram fits compact screens, large text, and a standalone host.`);
