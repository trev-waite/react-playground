/**
 * Runs the old and new solvers on one shape in a Chrome window, one after the other on the same GPU, and draws each
 * one's drag as it comes, with its error against the published value and the memory it holds.
 *
 *   bun run air:demo            the Ahmed body
 *   bun run air:demo cube       another of the shapes in cases.ts
 */
import { chromium } from "playwright";
import { checkOut } from "./baseline";
import { flows } from "./cases";
import { bundle, old, solvers } from "./chrome";

const word = (process.argv[2] ?? "ahmed 25").toLowerCase();
const flow = flows.find(f => f.turbulent && f.name.toLowerCase().includes(word));
if (!flow) throw new Error(`No shape matches ${word}.`);
// The finest grid the old solver ran in about a minute and 256 MB.
const single: Record<string, number> = { "Ahmed 25": 290, "Ahmed 35": 290, "Wing 8": 145, "Wing 4": 145, "Wing 0": 145, "Wing 6": 145 };
const size = single[flow.name] ?? 48;
const [lo, hi] = flow.known[0]!.range;

/** Runs in the page: one card for each solver, filled in as its loads come. */
async function show([name, size, lo, hi, code]: [string, number, number, number, Record<"old" | "new", string>]) {
  document.body.innerHTML = `<h1>${name}</h1><p>Drag coefficient against time. The band is the published range, ${lo === hi ? lo : `${lo} to ${hi}`}. Both run on this GPU, one after the other.</p><main></main>`;
  const card = (title: string) => {
    const at = document.createElement("section");
    at.innerHTML = `<h2>${title}</h2><strong>—</strong><p>waiting</p><canvas width="1200" height="560"></canvas>`;
    document.querySelector("main")!.append(at);
    const c = at.querySelector("canvas")!.getContext("2d")!;
    const seen: { s: number; v: number; e: number }[] = [];
    return (s: number, v: number, e: number, bytes: number, done: boolean) => {
      seen.push({ s, v, e });
      const off = v < lo ? v / lo - 1 : v > hi ? v / hi - 1 : 0;
      at.querySelector("strong")!.textContent = v.toFixed(3) + (e ? ` ± ${e.toFixed(3)}` : "");
      at.querySelector("p")!.textContent = `${off ? `${off > 0 ? "+" : "−"}${Math.abs(100 * off).toFixed(1)}% off` : "in range"} · ${(bytes / 2 ** 20).toFixed(0)} MB · ${s.toFixed(0)} s${done ? " · done" : ""}`;
      const X = (s: number) => 20 * s,
        Y = (v: number) => 280 - (240 * (v - (lo + hi) / 2)) / (0.6 * hi);
      c.clearRect(0, 0, 1200, 560);
      c.fillStyle = "#2f6f4f";
      c.fillRect(0, Y(hi) - 1, 1200, Y(lo) - Y(hi) + 2);
      c.fillStyle = "#ff794a40";
      c.beginPath();
      for (const p of seen) c.lineTo(X(p.s), Y(p.v + p.e));
      for (const p of [...seen].reverse()) c.lineTo(X(p.s), Y(p.v - p.e));
      c.fill();
      c.strokeStyle = "#ff794a";
      c.lineWidth = 3;
      c.beginPath();
      for (const p of seen) c.lineTo(X(p.s), Y(p.v));
      c.stroke();
    };
  };
  const load = (text: string) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    document.body.append(frame);
    const script = frame.contentDocument!.createElement("script");
    script.textContent = text;
    frame.contentDocument!.body.append(script);
    return frame.contentWindow as unknown as Window;
  };
  const cards = { new: card("New: a climb, each grid from the last"), old: card(`Old: one grid, ${size} cells long`) };
  const fresh = load(code.new);
  let before = 0;
  const steps = await fresh.climb(name, 2, 0, ({ value, error, seconds, peak }) => cards.new((before = seconds), value.Cd!, error.Cd!, peak, false));
  const last = fresh.sum(steps);
  cards.new(before, last.value.Cd!, last.error.Cd!, last.peak, true);
  const was = load(code.old);
  // The old solver gave its latest average, with no error.
  const loads: number[] = [];
  was.watch = ({ seconds, cd, memory }) => {
    loads.push(cd);
    const late = loads.slice(loads.length >> 1);
    cards.old(seconds, late.reduce((a, b) => a + b) / late.length, 0, memory, false);
  };
  const end = await was.bench(name, size);
  cards.old(end.seconds, end.found.Cd!, 0, end.memory, true);
}

await checkOut(old);
const browser = await chromium.launch({ channel: "chrome", headless: "headless" in process.env, args: ["--enable-unsafe-webgpu", "--enable-gpu"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 720 } });
const style = "body{margin:32px;background:#111417;color:#f2f3f4;font:16px/24px system-ui}h1,h2{margin:0;font-size:24px;line-height:32px}h2{font-size:16px;line-height:24px}main{display:grid;grid-template-columns:1fr 1fr;gap:32px}strong{display:block;font-size:40px;line-height:48px;font-variant-numeric:tabular-nums}canvas{width:100%;background:#1a1e22;border-radius:8px}p{color:#a9b0b7}";
await page.route("https://air.test/**", r => r.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8"><title>Air Lab, old and new</title><style>${style}</style>` }));
await page.goto("https://air.test/");
await page.evaluate(show, [flow.name, size, lo, hi, { old: await bundle(solvers.old), new: await bundle(solvers.new) }] as [string, number, number, number, Record<"old" | "new", string>]);
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
if ("headless" in process.env) await browser.close();
else await page.waitForEvent("close", { timeout: 0 });
process.exit(0);
