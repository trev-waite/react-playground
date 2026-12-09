import path from "node:path";
import { analyze, record, type Check, type Trace } from "@react-playground/curve";
import { chromium, type Page } from "playwright";
import { preview } from "vite";
import { livePath } from "../src/lib/liveRoutes.ts";

/**
 * Records components' motion frame by frame in the built app, in real time,
 * and holds its shape with Curve: one continuous move, no snap at the end, no
 * overshoot, and a value that lands and holds. Run it after `bun run build`;
 * pass another build's `apps/web` to check that one instead.
 */

const VIEWPORT = { width: 1280, height: 800 };
const SETTLE_TIMEOUT_MS = 10_000;

const webRoot = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, ".."));
const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
if (!origin) throw new Error("vite preview did not report a local URL.");

const browser = await chromium.launch();
const lines: string[] = [];
let failed = false;

function judge(scenario: string, trace: Trace, checks: Check[]) {
  for (const { status, message } of analyze(trace, checks)) {
    failed ||= status !== "pass";
    lines.push(`${status.toUpperCase().padEnd(12)} ${scenario}: ${message}`);
  }
}

async function open(slug: string): Promise<{ page: Page; card: string }> {
  const page = await browser.newPage({ viewport: VIEWPORT });
  await page.goto(`${origin}${livePath(slug)}`);
  const card = `article[data-deck-card=${JSON.stringify(slug)}]`;
  await page.waitForFunction(
    selector => document.querySelector(`${selector} [data-deck-members]`) && document.querySelector('[data-layout="pages"]:not([data-flying])'),
    card,
    { timeout: SETTLE_TIMEOUT_MS },
  );
  return { page, card };
}

/** The card's own animations have all finished or been cancelled. */
function animationsDone(page: Page, card: string) {
  return page.waitForFunction(
    selector => document.querySelector(selector)!.getAnimations({ subtree: true }).every(animation => animation.playState !== "running"),
    card,
    { timeout: SETTLE_TIMEOUT_MS },
  );
}

try {
  {
    // A slow scroll past the dead zone, let go part way: the pages carry on into the turn without stopping first.
    const { page, card } = await open("navigation/DepthScroll");
    const zone = page.locator(`${card} [role="region"]`);
    const box = (await zone.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const arriving = `${card} [data-page]:nth-of-type(2) [data-layer]`;
    const trace = await record(
      page,
      async () => {
        for (let notch = 0; notch < 12; notch++) {
          await page.mouse.wheel(0, 20);
          await page.waitForTimeout(40);
        }
        await page.waitForFunction(layer => document.querySelector<HTMLElement>(layer)!.style.transform === "", arriving, { timeout: SETTLE_TIMEOUT_MS });
      },
      { track: [{ name: "arriving.scale", selector: arriving, property: "scale" }], tailMs: 300 },
    );
    judge("Depth Scroll, a slow scroll let go part way", trace, [
      { check: "two-stage", value: "arriving.scale" },
      { check: "snap", value: "arriving.scale", to: 1, within: 0.002 },
      { check: "overshoot", value: "arriving.scale", to: 1, max: 0.002 },
      { check: "settle", value: "arriving.scale", to: 1, within: 0.001 },
    ]);
    await page.close();
  }
  {
    // The window zooms out of the avatar into the room and back, its contents fading in after it.
    const { page, card } = await open("buttons/ProfileButton");
    const track = [
      { name: "portal.scale", selector: `${card} div:has(> [role="dialog"])`, property: "scale" as const },
      { name: "portal.width", selector: `${card} div:has(> [role="dialog"])`, property: "width" as const },
      { name: "content.opacity", selector: `${card} [role="dialog"] > div:has(> button)`, property: "opacity" as const },
    ];
    const avatar = page.locator(`${card} button[aria-haspopup="dialog"][aria-label^="Open"]`);
    const size = (await avatar.boundingBox())!.width;
    const opened = await record(page, async () => {
      await avatar.click();
      await animationsDone(page, card);
    }, { track, tailMs: 300 });
    judge("Profile Button, zooming in", opened, [
      { check: "two-stage", value: "portal.scale" },
      { check: "overshoot", value: "portal.scale", to: 1, max: 0.001 },
      { check: "snap", value: "portal.scale", to: 1, within: 0.001 },
      { check: "settle", value: "portal.scale", to: 1, within: 0.001 },
      { check: "settle", value: "content.opacity", to: 1, within: 0.01 },
    ]);
    const closed = await record(page, async () => {
      await page.locator(`${card} button[aria-label="Zoom back out"]`).click();
      await animationsDone(page, card);
    }, { track, tailMs: 300 });
    judge("Profile Button, zooming out", closed, [
      { check: "two-stage", value: "portal.scale" },
      { check: "overshoot", value: "portal.width", to: size, max: 0.5 },
      { check: "snap", value: "portal.width", to: size, within: 0.5 },
    ]);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}

console.log(lines.join("\n"));
if (failed) {
  console.error("Motion: a check above failed or could not tell.");
  process.exit(1);
}
