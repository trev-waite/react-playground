import path from "node:path";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium, type Locator, type Page } from "playwright";
import { preview } from "vite";
import type { SourceFile } from "../src/lib/types.ts";
import { FRONT_PITCH, FRONT_YAW, orbitRadiansPerPixel } from "../src/live/particles/GandalfHologram/orbit.ts";
import { deckCard } from "./deckCards.ts";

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

/** Opens a card from the grid and waits until its page has landed and its preview has loaded. */
async function openPage(page: Page, slug: string) {
  await page.goto(url!);
  const card = deckCard(page, slug);
  await card.locator(":scope > a").click();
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

async function checkPortableHologram(page: Page) {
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
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", xOffset = 0, yOffset = 0, timestamp?: number) =>
    input.send("Input.dispatchTouchEvent", {
      type,
      timestamp,
      touchPoints: type === "touchEnd" ? [] : [{ x: box.x + box.width / 2 + xOffset, y: box.y + box.height / 2 + yOffset }],
    });

  await page.touchscreen.tap(box.x + 3, box.y + 3);
  if ((await pose()).drop >= 0) failures.push("Tapping outside the hat made the dots fall.");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  for (const falling of [true, false]) {
    await canvas.evaluate((element, falling) => new Promise<void>((resolve, reject) => {
      const gl = (element as HTMLCanvasElement).getContext("webgl2")!;
      const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram;
      const drop = gl.getUniformLocation(program, "uDrop")!;
      const start = performance.now();
      const check = () => {
        if ((gl.getUniform(program, drop) >= 0) === falling) resolve();
        else if (performance.now() - start > 4500) reject(new Error(falling ? "The hat did not fall on tap." : "The hat did not reform."));
        else requestAnimationFrame(check);
      };
      check();
    }), falling);
  }

  const route = page.url();
  await touch("touchStart");
  for (const offset of [4, 9, 16, 24, 34]) await touch("touchMove", 0, offset);
  await touch("touchEnd");
  await page.waitForTimeout(450);
  const vertical = await pose();
  if (vertical.pitch < FRONT_PITCH + 0.5 || Math.abs(vertical.yaw - FRONT_YAW) > 0.01 || vertical.drop >= 0 || page.url() !== route) {
    failures.push("A vertical drag starting on the hat should tilt it without paging or dropping the dots.");
  }
  await page.getByRole("button", { name: "Drop the dots" }).press("Home");
  await page.waitForTimeout(600);
  const reset = await pose();
  if (Math.abs(reset.pitch - FRONT_PITCH) > 0.01 || Math.abs(reset.yaw - FRONT_YAW) > 0.01) {
    failures.push("Home should return both rotation axes of the hat to the front.");
  }

  for (const [label, offsets, sampleMs, shouldCoast] of [
    ["slow touch", [1, 2, 3, 4, 5, 6, 7, 8], 100, false],
    ["slow orbit", [8, 11, 14, 17, 20], 120, false],
    ["flick", [8, 15, 22, 34], 16, true],
  ] as const) {
    const start = (await pose()).yaw;
    const interval = sampleMs / 1000;
    const releaseAt = Date.now() / 1000;
    const started = releaseAt - (offsets.length + 1) * interval;
    await touch("touchStart", 0, 0, started);
    for (const [index, offset] of offsets.entries()) {
      if (!shouldCoast) await page.waitForTimeout(sampleMs);
      await touch("touchMove", offset, 0, started + (index + 1) * interval);
    }
    await touch("touchEnd", 0, 0, releaseAt);
    await page.waitForTimeout(450);
    const drag = offsets.at(-1)! * orbitRadiansPerPixel(box.width, box.height);
    const released = await pose();
    const coast = released.yaw - start - drag;
    if (released.drop >= 0) failures.push(`The hat fell during ${label}.`);
    if (shouldCoast ? coast < 0.04 : Math.abs(coast) > 0.035) {
      failures.push(`The hat's ${label} coasted ${coast.toFixed(2)} rad beyond the held drag.`);
    }
  }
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
  const measured = await canvas.evaluate((element, previousHeight) => new Promise<{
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
      if (matches || performance.now() - start > 2000) resolve({ width, height, buffer, expected, matches });
      else requestAnimationFrame(sample);
    };
    sample();
  }), previousHeight);
  if (!measured.matches) {
    const displayed = `${Math.round(measured.width)}×${Math.round(measured.height)}`;
    failures.push(`The hat’s ${displayed} display has a ${measured.buffer.join("×")} drawing buffer, expected ${measured.expected.join("×")}.`);
  }
  return measured.height;
}

async function checkCompactHologram() {
  const sizes = [
    [320, 280], [320, 310], [375, 320], [375, 321], [375, 374], [375, 375], [375, 376],
    [450, 280], [450, 320], [480, 320], [568, 320], [667, 375], [874, 402],
  ] as const;
  for (const [width, height] of sizes) {
    const viewport = { width, height };
    const context = await browser.newContext({ ...PHONE, viewport });
    const card = await openPage(await context.newPage(), "particles/GandalfHologram");
    const canvas = await checkHologramStage(card, width, height);
    if (canvas && width === 450 && height === 320) await checkTouchRelease(canvas);
    if (canvas && width === 568 && height === 320) {
      const heightBefore = await checkPaintedBuffer(canvas);
      await canvas.page().setViewportSize({ width: 667, height: 375 });
      await checkPaintedBuffer(canvas, heightBefore + 5);
    }
    await context.close();
  }
}

async function checkLargeText() {
  const largeText = await chromium.launch({ args: ["--blink-settings=defaultFontSize=32"] });
  try {
    for (const [width, height] of [[320, 280], [375, 375]] as const) {
      const page = await largeText.newPage({ ...PHONE, viewport: { width, height } });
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
        const scrolled = await page.waitForFunction(() => (document.activeElement?.scrollTop ?? 0) > 0, undefined, { timeout: 2000 })
          .then(() => true, () => false);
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

try {
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  await page.goto(url);
  const cards = await page
    .locator("article[data-deck-card]")
    .evaluateAll(cards => cards.map(card => ({ slug: card.getAttribute("data-deck-card") ?? "", title: card.getAttribute("aria-label") ?? "" })));
  if (cards.length === 0) throw new Error("The deck rendered no cards.");
  await checkGlassToolbars(page, "the grid");

  const search = page.getByRole("searchbox", { name: "Search components" });
  await search.tap();
  if (await search.evaluate(field => parseFloat(getComputedStyle(field).fontSize) < 16)) {
    failures.push("The search field is small enough to trigger zoom on iOS.");
  }
  await search.fill("dots");
  await page.getByRole("button", { name: "Clear search" }).tap();
  if (await search.inputValue() || !(await search.evaluate(field => document.activeElement === field))) {
    failures.push("Tapping Clear should empty the search while keeping the keyboard open.");
  }
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  await page.getByRole("button", { name: "Graphics", exact: true }).tap();
  await page.getByRole("button", { name: "Filter components, Graphics" }).tap();
  await page.getByRole("button", { name: "All", exact: true }).tap();
  if (await page.locator("article[data-deck-card]").count() !== cards.length) {
    failures.push("Tapping All should restore the full grid.");
  }
  // New results keep the reader's place: the card they had at the top may have moved or gone.
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  await page.evaluate(() => new Promise<void>(resolve => {
    addEventListener("scroll", () => requestAnimationFrame(() => resolve()), { once: true });
    scrollTo(0, 180);
  }));
  await page.getByRole("button", { name: "Graphics", exact: true }).tap();
  const kept = await page.evaluate(() => scrollY);
  if (kept !== 180) failures.push(`Choosing a category should leave the scroll at 180px, not move it to ${kept}px.`);
  await page.getByRole("button", { name: "Filter components, Graphics" }).tap();
  await page.getByRole("button", { name: "All", exact: true }).tap();
  // Filters left open and swiped out of sight must not take the next tap.
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  const finger = await context.newCDPSession(page);
  await finger.send("Input.synthesizeScrollGesture", { x: 200, y: 700, yDistance: -600, speed: 1200, gestureSourceType: "touch" });
  await page.waitForFunction(() => new Promise<boolean>(resolve => {
    const top = scrollY;
    setTimeout(() => resolve(top > 400 && scrollY === top), 100);
  }));
  const swiped = await page.locator("article[data-deck-card] > a").evaluateAll(links => {
    const boxes = links.map(link => link.getBoundingClientRect());
    const box = boxes.find(box => box.top >= 100 && box.bottom <= innerHeight)!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  });
  await page.touchscreen.tap(...swiped);
  const tapOpened = await page.waitForFunction(() => location.pathname !== "/", undefined, { timeout: 2000 }).then(() => true, () => false);
  if (!tapOpened) failures.push("After the open filters are swiped off screen, the first tap on a card should open it.");
  await page.goto(url);

  // With no results the page is at its shortest, and the open filters must still fit on it.
  await search.fill("no-such-component-123");
  await page.getByRole("button", { name: "Filter components, All" }).tap();
  const filters = page.getByRole("group", { name: "Filter components" });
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

  for (const { slug, title } of cards) {
    const card = await openPage(page, slug);
    await checkGlassToolbars(page, `${title}'s page`);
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

  // A square holds an SVG, so the finger lands on a child of the draggable item.
  const tidy = await openPage(page, "tools/SpacingTidy");
  const square = tidy.getByRole("button", { name: "Square 1", exact: true });
  const box = await square.boundingBox();
  if (!box) throw new Error("Spacing Tidy has no Square 1 on its page.");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const touch = await context.newCDPSession(page);
  type TouchPoint = { x: number; y: number; id?: number };
  const send = (type: "touchStart" | "touchMove" | "touchEnd", ...points: TouchPoint[]) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((point, index) => ({ ...point, id: point.id ?? index })) });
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
  await page.evaluate(() => {
    const held = window as unknown as { heldMoves: boolean[] };
    held.heldMoves = [];
    document.addEventListener("touchmove", event => held.heldMoves.push(event.defaultPrevented));
  });
  const dragDown = async (x: number) => {
    await page.evaluate(() => { (window as unknown as { heldMoves: boolean[] }).heldMoves.length = 0; });
    await send("touchStart", { x, y: from.y + from.height / 2 });
    for (let step = 1; step <= 10; step++) {
      await send("touchMove", { x, y: from.y + from.height / 2 + ((to.y - from.y) * step) / 10 });
    }
    await send("touchEnd");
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
  await page.addInitScript(() => { Math.random = () => 0; });
  for (const [width, height] of [[320, 320], [360, 360], [667, 375], [375, 375], [390, 390]] as const) {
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
      const clipped = await scene.locator("[data-letterpress]").evaluate(stage => {
        const art = Array.from(stage.querySelectorAll("[data-glyph-art]"));
        const port = stage.closest("[data-scroll-scene]")!;
        const start = performance.now();
        let worst = 0;
        port.scrollTop = port.scrollHeight;
        return new Promise<number>(resolve => {
          function sample(now: number) {
            const bounds = stage.getBoundingClientRect();
            for (const artwork of art) {
              const glyph = artwork.getBoundingClientRect();
              worst = Math.max(worst, bounds.top - glyph.top, glyph.bottom - bounds.bottom);
            }
            if (now - start < 1000) requestAnimationFrame(sample);
            else resolve(worst);
          }
          requestAnimationFrame(sample);
        });
      });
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
    await page.waitForTimeout(600);
    if (new URL(page.url()).pathname !== "/text/Letterpress") failures.push("A swipe past the last card should leave the deck on Letterpress.");
  } else if (duringFresh === deckStart) {
    failures.push("The first fresh swipe after a split touch release should move to the next card.");
  } else {
    await page.waitForURL(url => url.pathname === `/${next}`, { timeout: SETTLE_TIMEOUT_MS });
  }

  await checkPortableHologram(page);
  await checkCompactHologram();
  await checkLargeText();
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
} finally {
  await browser.close();
  await server.close();
}

if (failures.length > 0) {
  console.error(`Phone or standalone checks failed.\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(`Every card fits its ${PHONE.viewport.width}px phone page under glass toolbars, touch targeting works in Spacing Tidy, Focus Pull, and Letterpress, and the hologram fits compact screens, large text, and a standalone host.`);
