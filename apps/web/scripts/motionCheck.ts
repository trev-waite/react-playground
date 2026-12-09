import path from "node:path";
import { analyze, record, type Check, type Finding, type Trace } from "@react-playground/curve";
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
/** A capture the page stalled through can't be judged, so it is taken again, up to this many times in all. */
const ATTEMPTS = 3;
/** Depth Scroll lets a wheel go after 200 ms quiet: wheel events further apart than this are a different gesture. */
const WHEEL_GAP_MS = 150;

const webRoot = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, ".."));
const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
if (!origin) throw new Error("vite preview did not report a local URL.");

const browser = await chromium.launch();
const lines: string[] = [];
let failed = false;

/**
 * Records a scenario's traces and judges them. It records again when a check
 * can't tell and none has failed, or when the input itself did not go as
 * scripted, which a capture says by returning why.
 */
async function scenario(name: string, capture: () => Promise<[string, Trace, Check[]][] | string>) {
  let outcome: { status: Finding["status"]; line: string }[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const captured = await capture();
    outcome =
      typeof captured === "string"
        ? [{ status: "inconclusive", line: `${name}: ${captured}` }]
        : captured.flatMap(([part, trace, checks]) => analyze(trace, checks).map(({ status, message }) => ({ status, line: `${name}, ${part}: ${message}` })));
    if (outcome.some(({ status }) => status === "fail") || outcome.every(({ status }) => status === "pass")) break;
    if (attempt < ATTEMPTS) lines.push(`RETRY        ${typeof captured === "string" ? `${name}: ${captured}` : `${name}: a capture was inconclusive`}; recording again.`);
  }
  for (const { status, line } of outcome) {
    failed ||= status !== "pass";
    lines.push(`${status.toUpperCase().padEnd(12)} ${line}`);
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
  // A slow trackpad scroll past the dead zone, let go part way: the pages carry on into the turn without stopping first.
  await scenario("Depth Scroll", async () => {
    const { page, card } = await open("navigation/DepthScroll");
    const zone = page.locator(`${card} [role="region"]`);
    const box = (await zone.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const arriving = `${card} [data-page]:nth-of-type(2) [data-layer]`;
    const events: number[] = [];
    const trace = await record(
      page,
      async () => {
        for (let event = 0; event < 40; event++) {
          await page.mouse.wheel(0, 6);
          events.push(performance.now());
          await page.waitForTimeout(10);
        }
        await page.waitForFunction(layer => document.querySelector<HTMLElement>(layer)!.style.transform === "", arriving, { timeout: SETTLE_TIMEOUT_MS });
      },
      { track: [{ name: "arriving.scale", selector: arriving, property: "scale" }], tailMs: 300 },
    );
    await page.close();
    const late = Math.max(...events.slice(1).map((at, index) => at - events[index]!));
    if (late > WHEEL_GAP_MS) return `the wheel events came ${Math.round(late)} ms apart, more than ${WHEEL_GAP_MS} ms`;
    return [
      ["a slow scroll let go part way", trace, [
        { check: "two-stage", value: "arriving.scale" },
        { check: "snap", value: "arriving.scale", to: 1, within: 0.002 },
        { check: "overshoot", value: "arriving.scale", to: 1, max: 0.002 },
        { check: "settle", value: "arriving.scale", to: 1, within: 0.001 },
      ]],
    ];
  });

  // The window zooms out of the avatar into the room and back, its contents fading in after it.
  await scenario("Profile Button", async () => {
    const { page, card } = await open("buttons/ProfileButton");
    const portal = `${card} div:has(> [role="dialog"])`;
    const avatar = page.locator(`${card} button[aria-haspopup="dialog"][aria-label^="Open"]`);
    const size = (await avatar.boundingBox())!.width;
    const opened = await record(page, async () => {
      await avatar.click();
      await animationsDone(page, card);
    }, {
      track: [
        { name: "portal.scale", selector: portal, property: "scale" },
        { name: "content.opacity", selector: `${card} [role="dialog"] > div:has(> button)`, property: "opacity" },
      ],
      tailMs: 300,
    });
    const closed = await record(page, async () => {
      await page.locator(`${card} button[aria-label="Zoom back out"]`).click();
      await animationsDone(page, card);
    }, {
      track: [
        { name: "portal.scale", selector: portal, property: "scale" },
        { name: "portal.width", selector: portal, property: "width" },
      ],
      tailMs: 300,
    });
    await page.close();
    return [
      ["zooming in", opened, [
        { check: "two-stage", value: "portal.scale" },
        { check: "overshoot", value: "portal.scale", to: 1, max: 0.001 },
        { check: "snap", value: "portal.scale", to: 1, within: 0.001 },
        { check: "settle", value: "portal.scale", to: 1, within: 0.001 },
        { check: "snap", value: "content.opacity", to: 1, within: 0.01, minStep: 0.25 },
        { check: "settle", value: "content.opacity", to: 1, within: 0.01 },
      ]],
      ["zooming out", closed, [
        { check: "two-stage", value: "portal.scale" },
        { check: "overshoot", value: "portal.width", to: size, max: 0.5 },
        { check: "snap", value: "portal.width", to: size, within: 0.5 },
      ]],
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
