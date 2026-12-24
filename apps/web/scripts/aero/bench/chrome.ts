import { resolve } from "node:path";
import type { BunPlugin } from "bun";
import { chromium } from "playwright";

const here = import.meta.dir;
export const old = resolve(here, ".baseline");
export const solvers = { old, new: resolve(here, "../../../src/live/shaders/AirLab") };

export async function bundle(dir: string) {
  const solver: BunPlugin = {
    name: "air-solver",
    setup(build) {
      build.onResolve({ filter: /^air-solver\// }, a => ({ path: `${dir}/${a.path.slice("air-solver/".length)}.ts` }));
    },
  };
  const built = await Bun.build({ entrypoints: [here + "/page.ts"], target: "browser", format: "iife", plugins: [solver] });
  return built.outputs[0]!.text();
}

/** Chrome on the real GPU. `open` gives a page that has one of the solvers loaded. */
export async function chrome() {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", "--enable-gpu"] });
  return {
    async open(dir: string) {
      const page = await browser.newPage();
      page.on("pageerror", e => console.error(e.message));
      page.on("console", m => m.type() === "error" && console.error(m.text()));
      // WebGPU needs a secure origin; this one never leaves the browser.
      await page.route("https://air.test/**", r => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
      await page.goto("https://air.test/");
      await page.addScriptTag({ content: await bundle(dir) });
      return page;
    },
    // Chrome can hang on its way out with a GPU device open; leaving kills it.
    close: () => Promise.race([browser.close(), Bun.sleep(3000)]),
  };
}
