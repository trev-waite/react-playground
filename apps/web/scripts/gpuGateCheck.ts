import { checkedPage, SOFTWARE_WEBGPU } from "./checkedPage.ts";
import { deckCard } from "./deckCards.ts";
import { SHADER_WAIT } from "./shaderWaits.ts";
import { runParts, type Part } from "./shard.ts";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, errors, type Page } from "playwright";
import { preview } from "vite";
import { readLiveCards } from "../vite/liveCards.ts";

/**
 * Checks the split `src/gpu/vgpuGate.ts` promises: the GPU library is fetched only where `navigator.gpu` exists, and
 * every card mounts either way. Then it waits for each card that starts WebGPU to draw, on a GPU in software, so that
 * none gets by holding the page for its shaders. It waits for what the page does, so a slow runner takes longer and
 * passes the same. Run it after `bun run build`.
 */

/** Only a page that never gets there should meet this. */
const TIMEOUT_MS = 60_000;
/** Each page mounts the whole deck, so a runner's few cores take only so many at once. */
const LANES = 2;
const STILL = { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" } as const;
/** A card that draws nothing, to leave the GPU to the others. */
const STILL_CARD = "controls";
const DUSK_GLOBE = "shaders/DuskGlobe";
const TINY_WORLDS = "shaders/TinyWorlds";
/** These draw with WebGPU only once on screen, so they go straight to a page of their own. Leaving one out only costs time. */
const ON_SCREEN = new Set(["shaders/AirLab", DUSK_GLOBE, "shaders/MeasuredBoxes"]);
/** How long the others get to draw off screen before each gets a page of its own. */
const OFF_SCREEN_MS = 20_000;

const webRoot = path.resolve(import.meta.dirname, "..");
const library = (await readdir(path.join(webRoot, "dist/assets"))).filter(file => /^vgpuLibrary-.+\.js$/.test(file));
if (library.length !== 1) {
  console.error(`The build should hold the GPU library in one script of its own (vgpuLibrary-*.js); it has ${library.length}.`);
  process.exit(1);
}

/** The cards whose code starts WebGPU, read from the source so that a new one is checked without being listed. */
async function gpuCards() {
  const live = path.join(webRoot, "src/live");
  const files = (await readdir(live, { recursive: true })).filter(file => /\.tsx?$/.test(file) && !/\.test\./.test(file));
  const starts = await Promise.all(files.map(async file => /\b(useGpu|requestAdapter)\b/.test(await readFile(path.join(live, file), "utf8"))));
  const cards = (await readLiveCards(live)).map(card => card.slug);
  const found = files.filter((_, index) => starts[index]).map(file => {
    const card = cards.find(card => file.startsWith(`${card}/`));
    if (!card) throw new Error(`src/live/${file} starts WebGPU outside any card, so this cannot tell which cards to open.`);
    return card;
  });
  return [...new Set(found)].sort();
}

const server = await preview({ root: webRoot, preview: { port: 0 }, logLevel: "warn" });
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("vite preview did not report a local URL.");
const plain = await chromium.launch();
const software = await chromium.launch({ args: SOFTWARE_WEBGPU });

const failures: string[] = [];

/** Shows `visit` a page of the built site, notes what it throws, and says whether it fetched the GPU library. */
async function onPage(name: string, page: Page, visit: () => Promise<void>) {
  let fetched = false;
  page.on("pageerror", error => failures.push(`${name}: the page threw: ${error.message}`));
  page.on("request", request => {
    if (new URL(request.url()).pathname === `/assets/${library[0]}`) fetched = true;
  });
  await visit();
  await page.close();
  return fetched;
}

async function mounted(page: Page, name: string) {
  await page.waitForFunction(
    () => {
      const cards = Array.from(document.querySelectorAll("article[data-deck-card]"));
      return cards.length > 1 && cards.every(card => card.querySelector("[data-deck-members]") !== null && card.querySelector("[data-deck-loading]") === null);
    },
    null,
    { timeout: TIMEOUT_MS },
  );
  const broken = await page.evaluate(() => Array.from(document.querySelectorAll("article[data-deck-card] [data-deck-error]"), alert => alert.textContent ?? ""));
  if (broken.length > 0) failures.push(`${name}: a card failed to load: ${broken.join("; ")}`);
}

async function checkWithout() {
  const name = "Without WebGPU";
  // Some browsers also lack a way to compile WebGL shaders off the page's thread. This runs what cards do then.
  const page = await checkedPage(plain, STILL, { parallelShaders: false });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined, configurable: true }));
  const fetched = await onPage(name, page, async () => {
    await page.goto(new URL(TINY_WORLDS, url).href);
    await mounted(page, name);
    // Its world can be turned once it is drawn.
    await deckCard(page, TINY_WORLDS).locator("button:enabled:has(canvas)").waitFor({ timeout: TIMEOUT_MS });
  });
  if (fetched) failures.push(`A browser without WebGPU fetched ${library[0]}, which it cannot use.`);
}

async function checkWith() {
  const name = "With WebGPU";
  const page = await checkedPage(plain, STILL);
  // The gate checks only that navigator.gpu exists, and the library is fetched whether or not there is an adapter.
  await page.addInitScript(() => {
    const gpu = { requestAdapter: async () => null, getPreferredCanvasFormat: () => "bgra8unorm" };
    Object.defineProperty(Navigator.prototype, "gpu", { get: () => gpu, configurable: true });
  });
  const fetched = await onPage(name, page, async () => {
    await page.goto(url!);
    await mounted(page, name);
  });
  if (!fetched) failures.push(`A browser with WebGPU never fetched ${library[0]}: GPU components have no library to draw with.`);
}

/** A page that notes which cards have drawn with WebGPU: the GPU has taken commands that draw on the card's canvas. */
async function drawingPage() {
  // In full motion: reduced, some show a picture instead. And small: the software GPU works out every pixel.
  const page = await checkedPage(software, { viewport: { width: 480, height: 360 } });
  await page.addInitScript(() => {
    const drawn = new Set<string>();
    const refused = new Set<string>();
    Object.assign(window, { __drawn: drawn });
    /** The cards whose canvases a texture, a view or a pass belongs to, or that an encoder or its commands draw on. */
    const cards = new WeakMap<object, Set<string>>();
    const encoders = new WeakMap<GPURenderPassEncoder, GPUCommandEncoder>();
    const devices = new WeakMap<GPUQueue, GPUDevice>();
    const pass = (from: object | null | undefined, to: object) => {
      const passed = from && cards.get(from);
      if (passed) cards.set(to, new Set([...(cards.get(to) ?? []), ...passed]));
    };

    const { getCurrentTexture } = GPUCanvasContext.prototype;
    GPUCanvasContext.prototype.getCurrentTexture = function () {
      const texture = getCurrentTexture.call(this);
      const card = this.canvas instanceof HTMLCanvasElement && this.canvas.closest("[data-deck-card]")?.getAttribute("data-deck-card");
      if (card) cards.set(texture, new Set([card]));
      return texture;
    };
    const { createView } = GPUTexture.prototype;
    GPUTexture.prototype.createView = function (descriptor) {
      const view = createView.call(this, descriptor);
      pass(this, view);
      return view;
    };
    const { requestDevice } = GPUAdapter.prototype;
    GPUAdapter.prototype.requestDevice = async function (descriptor) {
      const device = await requestDevice.call(this, descriptor);
      devices.set(device.queue, device);
      return device;
    };
    const { beginRenderPass, copyTextureToTexture, finish } = GPUCommandEncoder.prototype;
    GPUCommandEncoder.prototype.beginRenderPass = function (descriptor) {
      const encoder = beginRenderPass.call(this, descriptor);
      encoders.set(encoder, this);
      for (const attachment of descriptor.colorAttachments) {
        pass(attachment?.view, encoder);
        pass(attachment?.resolveTarget, encoder);
      }
      return encoder;
    };
    GPUCommandEncoder.prototype.copyTextureToTexture = function (source, destination, size) {
      pass(destination.texture, this);
      copyTextureToTexture.call(this, source, destination, size);
    };
    // A pass that only clears the canvas draws nothing, nor does a draw of no vertices or instances.
    for (const name of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect", "executeBundles"] as const) {
      const draw = GPURenderPassEncoder.prototype[name] as (this: GPURenderPassEncoder, ...rest: unknown[]) => void;
      Object.assign(GPURenderPassEncoder.prototype, {
        [name](this: GPURenderPassEncoder, ...rest: unknown[]) {
          const empty = !name.endsWith("Indirect") && (rest[0] === 0 || rest[1] === 0 || (rest[0] as { length?: number }).length === 0);
          if (!empty) pass(this, encoders.get(this)!);
          draw.apply(this, rest);
        },
      });
    }
    GPUCommandEncoder.prototype.finish = function (descriptor) {
      const commands = finish.call(this, descriptor);
      pass(this, commands);
      return commands;
    };
    const { submit } = GPUQueue.prototype;
    GPUQueue.prototype.submit = function (buffers) {
      const all = [...buffers];
      const drawing = new Set(all.flatMap(commands => [...(cards.get(commands) ?? [])]).filter(card => !drawn.has(card)));
      if (drawing.size === 0) return submit.call(this, all);
      const device = devices.get(this)!;
      device.pushErrorScope("validation");
      submit.call(this, all);
      device.popErrorScope().then(
        error => {
          for (const card of drawing) {
            if (!error) drawn.add(card);
            else if (!refused.has(card)) reportError(new Error(`${card}: the GPU refused its drawing: ${error.message}`));
            if (error) refused.add(card);
          }
        },
        // The device is gone, and the drawing with it.
        () => {},
      );
    };
  });
  return page;
}

/** Waits for each of `cards` to draw, and gives back those that have not in `timeout`. */
async function undrawn(page: Page, cards: string[], timeout: number) {
  await page
    .waitForFunction(cards => cards.every(card => (window as unknown as { __drawn: Set<string> }).__drawn.has(card)), cards, { timeout })
    .catch(error => {
      if (!(error instanceof errors.TimeoutError)) throw error;
    });
  return page.evaluate(cards => cards.filter(card => !(window as unknown as { __drawn: Set<string> }).__drawn.has(card)), cards);
}

/** Opens a card that draws with WebGPU and waits until it has. */
async function checkCard(slug: string) {
  const page = await drawingPage();
  await onPage(slug, page, async () => {
    await page.goto(new URL(slug, url).href);
    // The globe opens on its WebGL liquid. Its cloud is the one that draws with WebGPU.
    if (slug === DUSK_GLOBE) await deckCard(page, slug).getByRole("switch", { name: "Fill the globe with cloud" }).click({ timeout: TIMEOUT_MS });
    if ((await undrawn(page, [slug], TIMEOUT_MS)).length > 0) {
      failures.push(`${slug}: it never drew with WebGPU, so nothing here could tell how it compiles its shaders.`);
    }
  });
}

/** Most cards draw a first frame wherever they are, so one page shows them all. Any that did not gets a page of its own. */
async function checkOffScreen(cards: string[]) {
  const page = await drawingPage();
  let left: string[] = [];
  await onPage("Cards off screen", page, async () => {
    await page.goto(new URL(STILL_CARD, url).href);
    left = await undrawn(page, cards, OFF_SCREEN_MS);
  });
  for (const slug of left) await checkCard(slug);
}

/** Each way to wait for a shader, and the one that does not: a watch that had stopped seeing them would pass every card. */
const WAYS = { "at once": true, "by its uniforms": true, "in a loop": true, "for a pipeline": true, "a task at a time": false };

async function checkWatch() {
  const page = await checkedPage(software);
  for (const [way, waits] of Object.entries(WAYS)) {
    await page.goto(new URL("/favicon.svg", url).href);
    const seen = await page.evaluate(async way => {
      const seen: string[] = [];
      window.addEventListener("error", event => {
        // Meant, so it goes no further than this page.
        event.preventDefault();
        seen.push(event.message);
      });
      if (way === "for a pipeline") {
        const device = await (await navigator.gpu.requestAdapter())!.requestDevice();
        device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: "@compute @workgroup_size(1) fn main() {}" }) } });
        return seen;
      }
      const gl = new OffscreenCanvas(1, 1).getContext("webgl2")!;
      const program = gl.createProgram();
      gl.linkProgram(program);
      const { COMPLETION_STATUS_KHR } = gl.getExtension("KHR_parallel_shader_compile")!;
      const linked = () => gl.getProgramParameter(program, COMPLETION_STATUS_KHR);
      if (way === "by its uniforms") gl.getActiveUniform(program, 0);
      if (way === "in a loop") while (!linked());
      if (way === "a task at a time") while (!linked()) await new Promise(requestAnimationFrame);
      gl.getProgramParameter(program, gl.LINK_STATUS);
      return seen;
    }, way);
    if (seen.some(message => message.includes(SHADER_WAIT)) !== waits) {
      failures.push(waits ? `The watch for shader waits missed a page that waits ${way}.` : `The watch for shader waits failed a page that asks ${way}, which waits for nothing.`);
    }
  }
  await page.close();
}

try {
  const cards = await gpuCards();
  if (cards.length === 0) failures.push("No card in src/live starts WebGPU, so this looks for them the wrong way.");
  const parts: Part[] = [
    ["The watch for shader waits", checkWatch],
    ["Without WebGPU", checkWithout],
    ["With WebGPU", checkWith],
    ...cards.filter(slug => ON_SCREEN.has(slug)).map((slug): Part => [slug, () => checkCard(slug)]),
    ["Cards off screen", () => checkOffScreen(cards.filter(slug => !ON_SCREEN.has(slug)))],
  ];
  await runParts("gpu", parts, LANES);
} finally {
  await Promise.all([plain.close(), software.close()]);
  await server.close();
}

if (failures.length > 0) {
  console.error(`The GPU check failed.\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(`${library[0]} is fetched only where WebGPU exists, every card mounts either way, and no card holds the page for its shaders.`);
