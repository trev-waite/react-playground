import { checkedPage } from "./checkedPage.ts";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { createServer } from "vite";
import type * as Camera from "../src/live/shaders/TinyWorlds/camera.ts";
import type * as GlCanvas from "../src/live/kit/glCanvas.ts";
import type * as Drive from "../src/live/shaders/TinyWorlds/drive.ts";
import type * as Render from "../src/live/shaders/TinyWorlds/render.ts";
import type * as Scene from "../src/live/shaders/TinyWorlds/scene.ts";
import type * as Worlds from "../src/live/shaders/TinyWorlds/worlds.ts";

/**
 * Renders every Tiny World from fixed viewpoints: the opening view turned four
 * ways, a close zoom, first-person spots spread over each walkable floor, and
 * from the driver's seat of each car, looking ahead, aside and behind.
 * Each view is drawn twice and must match exactly, then again with the camera
 * moved by a hundredth of a pixel. That move should change almost nothing; a
 * patch that does is two surfaces fighting over the same depth, such as a
 * model sunk into the ground or a decal laid on a wall. Last, the camera rests,
 * which draws only what moves over a picture kept of the rest: that should look
 * as it did in motion. `--save <folder>`
 * writes every view as a PNG, to compare a model change before and after;
 * `--world <name>` draws only that world.
 */

const WIDTH = 640;
const HEIGHT = 400;
/** Draw at screen resolution: software WebGL takes four times as long to supersample. */
const BUDGET = WIDTH * HEIGHT;
const NUDGE = 2e-4;
/** The same for a driver's head in the cabin, whose surfaces are a hundred times nearer. In metres. */
const HEAD_NUDGE = 1e-5;
/** A channel this far off is a different surface, not a softened edge. */
const CHANGED = 40;
/**
 * Share of the frame that may change in patches when the camera barely moves.
 * Clean worlds stay under 0.03%; a wall quad two hundred-thousandths off another reaches 0.08–0.24%.
 */
const FLICKER_LIMIT = 0.0005;
const WALK_SPOTS = 4;
/**
 * Share of the frame that may look different once the camera rests. A blended world smooths its edges
 * then, which changes up to 0.09%; a road drawn over the wet one on top of it changed 0.6–9%.
 */
const REST_LIMIT = 0.0015;
/** A blended world averages its first eight frames at rest, then draws only what moves over them. */
const REST_FRAMES = 10;

const { values } = parseArgs({ options: { save: { type: "string" }, report: { type: "boolean" }, world: { type: "string" } } });
const webRoot = path.resolve(import.meta.dirname, "..");
const server = await createServer({ root: webRoot, server: { port: 0, host: "127.0.0.1" }, logLevel: "warn" });
await server.listen();
const origin = server.resolvedUrls?.local[0];
if (!origin) throw new Error("vite did not report a local URL.");

type View = { world: string; name: string; repeat: number; flicker: number; rest: number; png?: string };
/** A turn of the steering wheel, which only a cabin shows, changes 0.8% of the frame. */
const CABIN_SHARE = 0.003;

const browser = await chromium.launch();
const failures: string[] = [];
let views: View[] = [];
let cabins: { world: string; unsettled: number; turned: number }[] = [];
try {
  const page = await checkedPage(browser, { viewport: { width: WIDTH, height: HEIGHT } });
  page.on("pageerror", error => failures.push(`page error: ${error.message}`));
  // Any same-origin document can import the source modules through Vite.
  await page.goto(new URL("/favicon.svg", origin).href);
  ({ views, cabins } = await page.evaluate(
    async ({ width, height, budget, nudge, headNudge, changed, spots, rests, save, only }) => {
      const load = (file: string) => import(/* @vite-ignore */ `/src/live/shaders/TinyWorlds/${file}.ts`);
      const { worlds, openWorld }: typeof Worlds = await load("worlds");
      const { openingShaders, renderer }: typeof Render = await load("render");
      const { linkPrograms }: typeof GlCanvas = await load("../../kit/glCanvas");
      const { fixedCamera }: typeof Camera = await load("camera");
      const { openingView }: typeof Scene = await load("scene");
      const { sit }: typeof Drive = await load("drive");
      // The host page is an SVG, so ask for an HTML canvas by its namespace.
      const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas") as HTMLCanvasElement;
      canvas.width = width;
      canvas.height = height;
      const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
      if (!gl) throw new Error("This browser has no WebGL 2.");
      const size = { width, height, pixelWidth: width, pixelHeight: height, dpr: 1 };
      const pixels = () => new Uint8Array(width * height * 4);
      type Shot = readonly [view: Scene.Camera, car?: ReturnType<typeof sit>];
      let engine: ReturnType<typeof renderer> | null = null;
      /** Whether the world blends each frame into the last. A resize makes it forget them, or no two drawings would start alike. */
      let blended = false;

      const read = (into: Uint8Array) => gl!.readPixels(0, 0, width, height, gl!.RGBA, gl!.UNSIGNED_BYTE, into);
      /** Draws in a frame of its own, as the card does: the page's limits are for one frame. */
      async function draw([view, car]: Shot, into: Uint8Array) {
        await new Promise(requestAnimationFrame);
        if (blended) {
          engine!.resize({ ...size, pixelWidth: width / 2 }, budget);
          engine!.resize(size, budget);
        }
        engine!.paint(view, 0, true, car);
        read(into);
      }
      /** Share of the frame where a pixel and its four neighbours all changed: a patch, not a shimmering edge. */
      function difference(a: Uint8Array, b: Uint8Array) {
        const moved = new Uint8Array(width * height);
        for (let i = 0; i < moved.length; i++) {
          const j = i * 4;
          moved[i] = Number(Math.max(Math.abs(a[j]! - b[j]!), Math.abs(a[j + 1]! - b[j + 1]!), Math.abs(a[j + 2]! - b[j + 2]!)) > changed);
        }
        let count = 0;
        for (let y = 1; y < height - 1; y++)
          for (let x = 1; x < width - 1; x++) {
            const i = y * width + x;
            if (moved[i] && moved[i - 1] && moved[i + 1] && moved[i - width] && moved[i + width]) count++;
          }
        return count / (width * height);
      }

      const cabins: { world: string; unsettled: number; turned: number }[] = [];
      const results: { world: string; name: string; repeat: number; flicker: number; rest: number; png?: string }[] = [];
      for (const entry of worlds) {
        if (only && entry.name !== only) continue;
        const scene = await openWorld(entry);
        if (engine) {
          engine.prepare(scene);
          while (!engine.prepared(scene)) await new Promise(requestAnimationFrame);
          engine.load(scene);
        }
        else {
          const links = linkPrograms(gl, openingShaders(scene));
          let step = links.next();
          for (; !step.done; step = links.next()) await new Promise(requestAnimationFrame);
          if (!step.value) throw new Error("The Tiny Worlds renderer failed to start.");
          engine = renderer(gl, scene, step.value);
        }
        engine.resize(size, budget);
        blended = !!scene.art?.steady;

        const opening = openingView(scene);
        const candidates: [name: string, shot: Shot, moved: Shot][] = [];
        for (const [index, turn] of [0, 1.6, 3.2, 4.7].entries()) {
          const view = { ...opening, yaw: opening.yaw + turn };
          candidates.push([`overview ${index + 1}`, [view], [{ ...view, yaw: view.yaw + nudge * 0.01 }]]);
        }
        const close = { ...opening, zoom: 2.35 };
        candidates.push(["zoom", [close], [{ ...close, x: close.x + nudge }]]);

        const walk = scene.walk;
        if (walk) {
          // Spread the spots over the floor: each one as far as it can be from those already taken.
          const floor: [number, number, number][] = [];
          for (let x = -20; x <= 20; x += 0.75)
            for (let z = -20; z <= 20; z += 0.75) {
              const y = walk.floor(x, z);
              if (y !== undefined) floor.push([x, y, z]);
            }
          const start = walk.floor(...walk.start)!;
          const chosen: [number, number, number][] = [[walk.start[0], start, walk.start[1]]];
          while (chosen.length < spots && floor.length > chosen.length) {
            let best = floor[0]!,
              far = -1;
            for (const point of floor) {
              const near = Math.min(...chosen.map(([x, , z]) => Math.hypot(point[0] - x, point[2] - z)));
              if (near > far) [best, far] = [point, near];
            }
            chosen.push(best);
          }
          for (const [index, [x, y, z]] of chosen.entries()) {
            const eye: [number, number, number] = [x, y + walk.height, z];
            const toward: [number, number, number] = index === 0 ? [...walk.toward] : [0, y + walk.height * 0.6, 0];
            const camera = fixedCamera(eye, toward, 0.837);
            const moved = fixedCamera([eye[0] + nudge, eye[1], eye[2] + nudge], toward, 0.837);
            candidates.push([`walk ${index + 1}`, [{ ...opening, inside: camera }], [{ ...opening, inside: moved }]]);
          }
        }

        for (const [index, { pilot }] of (scene.bodies ?? []).entries()) {
          if (pilot?.kind !== "car") continue;
          for (const [name, yaw, pitch] of [["ahead", 0, 0], ["down", 0.5, -0.7], ["aside", -1, 0], ["behind", -2.3, 0]] as const) {
            const car = sit(pilot, index);
            car.aim(yaw, pitch);
            car.advance(0, true, { side: 0, forward: 0, lift: 0, fast: false, glance: 0, watching: true });
            const moved = { ...car, eye: car.eye.map(at => at + nudge), head: car.head.map(at => at + headNudge) };
            candidates.push([`drive ${name}`, [opening, car], [opening, moved]]);
          }
          // The cabin is built once someone sits in it. With reduced motion the last picture asked for is the one that stays.
          const driver = sit(pilot, index), last = pixels(), later = pixels();
          while (engine.paint(opening, 0, false, driver)) await new Promise(requestAnimationFrame);
          read(last);
          for (let i = 0; i < rests; i++) {
            await new Promise(requestAnimationFrame);
            engine.paint(opening, 0, false, driver);
          }
          read(later);
          cabins.push({ world: scene.name, unsettled: difference(last, later), turned: 0 });
          await draw([opening, driver], last);
          await draw([opening, { ...driver, instruments: { ...driver.instruments, steer: 0.5 } }], later);
          cabins.at(-1)!.turned = difference(last, later);
        }

        const first = pixels(),
          again = pixels(),
          nudged = pixels(),
          rested = pixels();
        // The first frame after a load can still be settling its textures.
        await draw(candidates[0]![1], first);
        for (const [name, shot, moved] of candidates) {
          await draw(shot, first);
          const png = save ? canvas.toDataURL("image/png") : undefined;
          await draw(moved, nudged);
          await draw(shot, again);
          const repeat = difference(first, again);
          if (shot[1]) {
            // A car's first picture has no past to mirror in its cabin, so rest is held against one that has.
            for (let i = 0; i < rests; i++) {
              await new Promise(requestAnimationFrame);
              engine.paint(shot[0], 0, true, shot[1]);
            }
            read(again);
          }
          for (let i = 0; i < rests; i++) {
            await new Promise(requestAnimationFrame);
            engine.paint(shot[0], 0, false, shot[1]);
          }
          read(rested);
          results.push({ world: scene.name, name, repeat, flicker: difference(first, nudged), rest: difference(again, rested), png });
        }
      }
      engine?.dispose();
      return { views: results, cabins };
    },
    { width: WIDTH, height: HEIGHT, budget: BUDGET, nudge: NUDGE, headNudge: HEAD_NUDGE, changed: CHANGED, spots: WALK_SPOTS, rests: REST_FRAMES, save: !!values.save, only: values.world },
  ));
} finally {
  await browser.close();
  await server.close();
}

for (const view of views) {
  const where = `${view.world}, ${view.name}`;
  if (view.repeat > 0) failures.push(`${where}: drawing the same view twice changed ${(view.repeat * 100).toFixed(2)}% of the frame.`);
  if (view.flicker > FLICKER_LIMIT) {
    failures.push(
      `${where}: moving the camera a hundredth of a pixel changed ${(view.flicker * 100).toFixed(2)}% of the frame. Two surfaces are fighting over the same depth.`,
    );
  }
  if (view.rest > REST_LIMIT) failures.push(`${where}: coming to rest changed ${(view.rest * 100).toFixed(2)}% of the frame.`);
}
for (const { world, unsettled, turned } of cabins) {
  if (turned < CABIN_SHARE) failures.push(`${world}: turning the steering wheel changed ${(turned * 100).toFixed(2)}% of the frame. The car has no cabin.`);
  if (unsettled > REST_LIMIT) failures.push(`${world}: the cabin stopped asking to be drawn ${(unsettled * 100).toFixed(2)}% of the frame too soon.`);
}
if (values.save) {
  const folder = path.resolve(values.save);
  await mkdir(folder, { recursive: true });
  for (const view of views) {
    if (!view.png) continue;
    const file = `${view.world}-${view.name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".png";
    await writeFile(path.join(folder, file), Buffer.from(view.png.split(",")[1]!, "base64"));
  }
  console.log(`Saved ${views.length} views in ${folder}.`);
}
if (values.report) {
  for (const view of views) console.log(`${view.world.padEnd(10)} ${view.name.padEnd(12)} repeat ${(view.repeat * 100).toFixed(3)}%  flicker ${(view.flicker * 100).toFixed(3)}%  rest ${(view.rest * 100).toFixed(3)}%`);
}

if (values.report) for (const { world, unsettled, turned } of cabins) console.log(`${world.padEnd(10)} cabin        unsettled ${(unsettled * 100).toFixed(3)}%  wheel ${(turned * 100).toFixed(3)}%`);

if (views.length === 0) failures.push(`No Tiny World is named ${values.world}.`);
if (failures.length > 0) {
  console.error(`Tiny Worlds views:\n${failures.map(line => `  ${line}`).join("\n")}`);
  process.exit(1);
}
const worlds = [...new Set(views.map(view => view.world))];
const across = worlds.length === 1 ? worlds[0] : `${worlds.length} Tiny Worlds`;
console.log(`All ${views.length} fixed views of ${across} draw the same twice, hold still when the camera barely moves and look the same at rest.`);
