import { checkedPage, SOFTWARE_WEBGPU } from "./checkedPage.ts";
import { deckCard } from "./deckCards.ts";
import { SHADER_WAIT } from "./shaderWaits.ts";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { preview } from "vite";

/**
 * Checks the split `src/gpu/vgpuGate.ts` promises: the GPU library is fetched only where `navigator.gpu` exists, and
 * every card mounts either way. With WebGPU it runs the cards for real, on a GPU in software, so that none gets by
 * holding the page for its shaders. Run it after `bun run build`.
 */

const SETTLE_TIMEOUT_MS = 60_000;
/** With nothing compiled for this long, the cards have all started. */
const QUIET_MS = 2000;
/** The one card that compiles more for WebGPU only once asked. */
const DUSK_GLOBE = "shaders/DuskGlobe";

const webRoot = path.resolve(import.meta.dirname, "..");
const library = (await readdir(path.join(webRoot, "dist/assets"))).filter(file => /^vgpuLibrary-.+\.js$/.test(file));
if (library.length !== 1) {
  console.error(`The build should hold the GPU library in one script of its own (vgpuLibrary-*.js); it has ${library.length}.`);
  process.exit(1);
}

const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("vite preview did not report a local URL.");

const failures: string[] = [];

/** Notes each pipeline made off the page's thread, to tell that the cards started and when they were done. */
function countPipelines() {
  const made = { count: 0, pending: 0, at: performance.now() };
  Object.assign(window, { __pipelines: made });
  for (const name of ["createRenderPipelineAsync", "createComputePipelineAsync"] as const) {
    const create = GPUDevice.prototype[name] as (this: GPUDevice, descriptor: unknown) => Promise<unknown>;
    Object.assign(GPUDevice.prototype, {
      [name](this: GPUDevice, descriptor: unknown) {
        made.count++;
        made.pending++;
        const settled = () => {
          made.pending--;
          made.at = performance.now();
        };
        const pipeline = create.call(this, descriptor);
        pipeline.then(settled, settled);
        return pipeline;
      },
    });
  }
}

async function load(webGpu: boolean) {
  const browser = await chromium.launch({ args: webGpu ? SOFTWARE_WEBGPU : [] });
  try {
    // Still, each card draws once and leaves a runner's few cores to the others.
    const page = await checkedPage(browser, { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    if (webGpu) await page.addInitScript(countPipelines);
    else await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined, configurable: true }));
    const errors: string[] = [];
    let fetched = false;
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (new URL(request.url()).pathname === `/assets/${library[0]}`) fetched = true;
    });
    await page.goto(new URL(DUSK_GLOBE, url).href);
    await page.waitForFunction(
      () => {
        const cards = Array.from(document.querySelectorAll("article[data-deck-card]"));
        return cards.length > 1 && cards.every(card => card.querySelector("[data-deck-members]") !== null && card.querySelector("[data-deck-loading]") === null);
      },
      null,
      { timeout: SETTLE_TIMEOUT_MS },
    );
    if (webGpu) {
      const more = (than: number) =>
        page.waitForFunction(
          ({ than, quiet }) => {
            const { count, pending, at } = (window as unknown as { __pipelines: { count: number; pending: number; at: number } }).__pipelines;
            return count > than && !pending && performance.now() - at > quiet && count;
          },
          { than, quiet: QUIET_MS },
          { timeout: SETTLE_TIMEOUT_MS },
        ).then(count => count.jsonValue() as Promise<number>);
      const opening = await more(0);
      await deckCard(page, DUSK_GLOBE).getByRole("switch", { name: "Fill the globe with cloud" }).click();
      await more(opening);
    }
    // The library is requested once the first GPU card mounts.
    const broken = await page.evaluate(() =>
      Array.from(document.querySelectorAll("article[data-deck-card] [data-deck-error]"), alert => alert.textContent ?? ""),
    );
    return { broken, fetched, errors };
  } finally {
    await browser.close();
  }
}

/** Waits for a shader in each way there is, since a watch that had stopped seeing them would pass every card. */
async function checkWatch() {
  const browser = await chromium.launch({ args: SOFTWARE_WEBGPU });
  try {
    const page = await checkedPage(browser);
    await page.goto(new URL("/favicon.svg", url).href);
    const seen = await page.evaluate(async () => {
      const seen: string[] = [];
      window.addEventListener("error", event => {
        // Meant, so it goes no further than this page.
        event.preventDefault();
        seen.push(event.message);
      });
      const gl = new OffscreenCanvas(1, 1).getContext("webgl2")!;
      const program = gl.createProgram();
      gl.linkProgram(program);
      gl.getProgramParameter(program, gl.LINK_STATUS);
      const device = await (await navigator.gpu.requestAdapter())!.requestDevice();
      const module = device.createShaderModule({ code: "@compute @workgroup_size(1) fn main() {}" });
      device.createComputePipeline({ layout: "auto", compute: { module } });
      return seen;
    });
    for (const call of ["getProgramParameter", "createComputePipeline"]) {
      if (!seen.some(message => message.includes(SHADER_WAIT) && message.includes(call))) failures.push(`The watch for shader waits missed a ${call} that waits.`);
    }
  } finally {
    await browser.close();
  }
}

try {
  const [withGpu, without] = await Promise.all([load(true), load(false), checkWatch()]);
  if (!withGpu.fetched) {
    failures.push(`A browser with WebGPU never fetched ${library[0]}: GPU components have no library to draw with.`);
  }
  if (without.fetched) failures.push(`A browser without WebGPU fetched ${library[0]}, which it cannot use.`);
  for (const [name, result] of [["with WebGPU", withGpu], ["without WebGPU", without]] as const) {
    if (result.broken.length > 0) failures.push(`${name}, a card failed to load: ${result.broken.join("; ")}`);
    if (result.errors.length > 0) failures.push(`${name}, the page threw: ${result.errors.join("; ")}`);
  }
} finally {
  await server.close();
}

if (failures.length > 0) {
  console.error(`The GPU library:\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(`${library[0]} is fetched only where WebGPU exists, every card mounts either way, and none holds the page for its shaders.`);
