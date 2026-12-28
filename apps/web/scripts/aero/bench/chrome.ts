import { resolve } from "node:path";
import type { BunPlugin } from "bun";
import { chromium } from "playwright";

const here = import.meta.dir;
export const old = resolve(here, ".baseline");
export const solvers = { old, new: resolve(here, "../../../src/live/shaders/AirLab") };
export type Run = { source: string; harness: string; dirty: boolean; args: string[]; bundle: string; chrome: string; adapter: string };

function git(...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: here });
  if (!result.success) throw Error(result.stderr.toString());
  return result.stdout.toString();
}

/** Resolve once, even if the branch moves during a long run. */
export function revision(flags: Record<string, string | undefined>) {
  if (!("ref" in flags)) return;
  if (!flags.ref) throw Error("Use --ref=origin/main or a local commit");
  return git("rev-parse", "--verify", "--end-of-options", `${flags.ref}^{commit}`).trim();
}

function source(commit: string, file: string) {
  const code = git("show", `${commit}:apps/web/src/live/shaders/AirLab/${file}`);
  if (file !== "solver.ts" || code.includes("transferBytes:")) return code;
  // Earlier climbs allocated the same temporary buffers without reporting their size.
  const memory = "memory: owned.reduce((a, b) => a + b.size, 0),";
  if (!code.includes("brief.push(lies, maps)") || code.split(memory).length !== 2) throw Error("Unknown transfer buffer layout");
  return code.replace(memory, `${memory}\n    transferBytes: brief.reduce((a, b) => a + b.size, 0),`);
}

async function bundle(dir: string, commit?: string) {
  const solver: BunPlugin = {
    name: "air-solver",
    setup(build) {
      build.onResolve({ filter: /^air-solver\// }, a => ({ path: `${dir}/${a.path.slice("air-solver/".length)}.ts` }));
      // The benchmark owns the shapes, the safety check and the body fit wrapper. Both
      // the wrapper and the whole-model fit import the selected solver's estimate.ts.
      if (commit) build.onLoad({ filter: /AirLab[/\\].*\.ts$/ }, ({ path }) => {
        if (!path.startsWith(solvers.new + "/") && !path.startsWith(solvers.new + "\\")) return;
        const file = path.slice(solvers.new.length + 1).replaceAll("\\", "/");
        if (["shapes.ts", "mesh.ts", "cases.ts", "loads.ts"].includes(file)) return;
        return { loader: "ts", contents: source(commit, file) };
      });
    },
  };
  // Drop Bun's file comments, which depend on the launch directory and change the fingerprint.
  const built = await Bun.build({ entrypoints: [here + "/page.ts"], target: "browser", format: "iife", minify: { whitespace: true }, plugins: [solver] });
  return built.outputs[0]!.text();
}

/** Chrome on the real GPU. `open` gives a page that has one of the solvers loaded. */
export async function chrome(commit?: string) {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", "--enable-gpu"] });
  const version = browser.version();
  const harness = git("rev-parse", "HEAD").trim();
  const dirty = !!git("status", "--porcelain", "--", ".", solvers.new);
  // Execute the exact scripts checked against the saved results, even on a long run.
  const scripts = new Map<string, { script: string; hash: string }>();
  const prepare = async (dir: string) => {
    if (commit && dir !== solvers.new) throw Error("--ref requires --only=new");
    const cached = scripts.get(dir);
    if (cached) return cached;
    const script = await bundle(dir, commit);
    const built = { script, hash: new Bun.CryptoHasher("sha256").update(script).digest("hex") };
    scripts.set(dir, built);
    return built;
  };
  return {
    version,
    prepare,
    async open(dir: string) {
      const { script, hash } = await prepare(dir);
      const page = await browser.newPage();
      page.on("pageerror", e => console.error(e.message));
      page.on("console", m => m.type() === "error" && console.error(m.text()));
      // WebGPU needs a secure origin; this one never leaves the browser.
      await page.route("https://air.test/**", r => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
      await page.goto("https://air.test/");
      await page.addScriptTag({ content: script });
      const run = {
        source: commit ?? (dir === old ? "e8e4abc" : "working tree"),
        harness,
        dirty,
        args: process.argv.slice(2).filter(a => !a.startsWith("--out=") && !a.startsWith("--drivaer=")),
        bundle: hash,
        chrome: version,
      };
      let adapter: string | undefined;
      const info = async (): Promise<Run> => {
        if (!adapter) {
          adapter = await page.evaluate(() => window.adapter);
          console.log("Run", JSON.stringify({ ...run, adapter }));
        }
        return { ...run, adapter };
      };
      return { page, info };
    },
  };
}
