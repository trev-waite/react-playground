import { afterAll, beforeAll } from "bun:test";
import type { Browser, BrowserType, Page } from "playwright";
import { installClock, type Time, type Track } from "../src/index.ts";

/** The browser and page the end-to-end tests of this file share. */
export let browser: Browser;
export let page: Page;

/** Runs the tests around it in one browser of `engine`, launched with `args`. */
export function useBrowser(engine: BrowserType, args: string[] = []) {
  let awake: ReturnType<typeof setInterval>;
  beforeAll(async () => {
    // With nothing else scheduled, bun test can wait up to a second before reading each reply from the browser.
    awake = setInterval(() => {}, 10);
    browser = await engine.launch({ args });
  });
  afterAll(async () => {
    clearInterval(awake);
    await browser.close();
  });
}

export async function openPage() {
  await page?.close();
  page = await browser.newPage();
  await installClock(page);
}

export const BOX = `<div id="box" style="position:absolute;left:0;top:0;width:100px;height:100px;background:#000"></div>`;
export const BOX_X: Track[] = [{ name: "box.x", selector: "#box", property: "x" }];

/**
 * The message `call` was refused with. Use it, not expect().rejects, for anything a browser settles: bun holds up its
 * event loop inside that call, so a reply already queued there, such as one a new page's first evaluate needs, never arrives.
 */
export const refusal = (call: Promise<unknown>) => call.then(() => "not refused", (error: Error) => error.message);

/** Moves the box along x with `keyframes` over `ms`, and waits on the page's time until it is done. */
export const animate = (keyframes: Keyframe[], ms: number, easing = "linear") => async (time: Time) => {
  await page.evaluate(([keyframes, ms, easing]) => void document.querySelector("#box")!.animate(keyframes, { duration: ms, easing, fill: "forwards" }), [keyframes, ms, easing] as const);
  await time.until(() => document.getAnimations().every(animation => animation.playState === "finished"));
};
