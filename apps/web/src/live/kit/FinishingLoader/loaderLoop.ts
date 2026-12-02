import { visibleLoop } from "@/live/kit/visibleLoop";

/** What a loader draws each frame: where, how far its idle motion has run, and how finished it is (0 to 1). */
export type LoaderFrame = {
  ctx: CanvasRenderingContext2D;
  cx: number;
  cy: number;
  radius: number;
  time: number;
  done: number;
};

export type LoaderDraw = (frame: LoaderFrame) => void;

/** Makes a loader's drawing; called each time the loader starts, so a drawing that keeps state starts fresh with its clock. */
export type CreateLoaderDraw = () => LoaderDraw;

type Phase = "loading" | "finishing" | "finished" | "restarting";

export const FINISH_MS = 820;
const FINISHED_MS = 1500;
export const RESTART_MS = 640;
const MAX_STEP_MS = 64;

type Channels = [number, number, number, number];

/**
 * Any CSS colour, resolved once to sRGB red, green, blue and alpha: computed
 * on the mounted `element`, so custom properties it inherits apply, then
 * painted into one pixel.
 */
function resolveColor(element: HTMLElement, color: string): Channels {
  const before = element.style.color;
  element.style.color = color;
  const computed = getComputedStyle(element).color;
  element.style.color = before;
  const swatch = document.createElement("canvas");
  swatch.width = 1;
  swatch.height = 1;
  const ctx = swatch.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [0, 0, 0, 1];
  ctx.fillStyle = computed;
  ctx.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, alpha = 255] = ctx.getImageData(0, 0, 1, 1).data;
  return [red, green, blue, alpha / 255];
}

/** The colour `amount` (0 to 1) of the way from `from` to `to`: its opaque rgb() and its opacity, kept apart. */
export function mixChannels(from: Channels, to: Channels, amount: number): { rgb: string; alpha: number } {
  const t = Math.min(1, Math.max(0, amount));
  const [red, green, blue, alpha] = from.map((channel, index) => channel + (to[index]! - channel) * t) as Channels;
  return { rgb: `rgb(${Math.round(red)}, ${Math.round(green)}, ${Math.round(blue)})`, alpha: Math.round(alpha * 1000) / 1000 };
}

/**
 * The loader's centre on the device's pixel grid, so a one-pixel hairline
 * through it lands on whole pixels instead of straddling two at half strength.
 */
export function pixelCentre(size: number, ratio: number): number {
  const odd = Math.round(ratio) % 2 === 1;
  return (Math.floor((size * ratio) / 2) + (odd ? 0.5 : 0)) / ratio;
}

function ease(amount: number): number {
  const t = Math.min(1, Math.max(0, amount));
  return t * t * (3 - 2 * t);
}

/** How finished a loader is, `elapsed` milliseconds into a phase. */
export function doneAt(phase: Phase, elapsed: number): number {
  if (phase === "finishing") return ease(elapsed / FINISH_MS);
  if (phase === "finished") return 1;
  if (phase === "restarting") return 1 - ease(elapsed / RESTART_MS);
  return 0;
}

export type LoaderParts = {
  canvas: HTMLCanvasElement;
  button: HTMLButtonElement;
  status: HTMLElement;
  color: string;
  doneColor: string;
  createDraw: CreateLoaderDraw;
};

/**
 * Runs a canvas loader that turns while it loads, and on a press finishes:
 * it resolves into its finished mark, holds it, then starts again.
 */
export function startLoader({ canvas, button, status, color, doneColor, createDraw }: LoaderParts) {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const ctx = context;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const draw = createDraw();
  let size = 0;
  let ratio = 1;
  let time = 0;
  let phase: Phase = "loading";
  let elapsed = 0;
  let holdEndsAt = 0;
  let loading = resolveColor(button, color);
  let finished = resolveColor(button, doneColor);
  status.textContent = "";
  button.removeAttribute("aria-disabled");

  /** Resolves both colours again, for when forced colours, the colour scheme, or the host's palette has changed. */
  function refreshColors() {
    loading = resolveColor(button, color);
    finished = resolveColor(button, doneColor);
  }

  function render() {
    if (!size) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const done = doneAt(phase, elapsed);
    const ink = mixChannels(loading, finished, done);
    ctx.strokeStyle = ink.rgb;
    ctx.fillStyle = ink.rgb;
    ctx.lineWidth = 1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const centre = pixelCentre(size, ratio);
    draw({ ctx, cx: centre, cy: centre, radius: size * 0.4, time, done });
    if (ink.alpha < 1) {
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "destination-in";
      ctx.fillStyle = `rgba(0, 0, 0, ${ink.alpha})`;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = "source-over";
    }
  }

  function enter(next: Phase) {
    phase = next;
    elapsed = 0;
    if (next === "finished") {
      status.textContent = "Done";
      holdEndsAt = performance.now() + FINISHED_MS;
    }
    if (next === "loading") status.textContent = "";
    if (next === "loading") button.removeAttribute("aria-disabled");
    else button.setAttribute("aria-disabled", "true");
  }

  function holding(): boolean {
    return phase === "finished";
  }

  function advance(delta: number) {
    elapsed += delta;
    if (phase === "finishing" && elapsed >= FINISH_MS) enter("finished");
    else if (phase === "restarting" && elapsed >= RESTART_MS) enter("loading");
  }

  /** Ends the finished hold at its deadline, whatever woke the loop in between. */
  function endHold(now: number): boolean {
    if (!holding() || now < holdEndsAt) return false;
    enter(reduced.matches ? "loading" : "restarting");
    return true;
  }

  const loop = visibleLoop(canvas, (now, delta) => {
    const step = Math.min(delta, MAX_STEP_MS);
    if (reduced.matches) {
      if (phase === "finishing") enter("finished");
      if (phase === "restarting") enter("loading");
      endHold(now);
      render();
      return holding() ? Math.max(16, holdEndsAt - now) : undefined;
    }
    if (holding()) {
      if (!endHold(now)) return Math.max(16, holdEndsAt - now);
      render();
      return true;
    }
    advance(step);
    time += (step / 1000) * (1 - doneAt(phase, elapsed));
    render();
    return holding() ? Math.max(16, holdEndsAt - performance.now()) : true;
  });

  function fit() {
    ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(size * ratio));
    canvas.height = Math.max(1, Math.round(size * ratio));
    render();
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1]?.contentRect;
    if (!box) return;
    size = Math.round(Math.min(box.width, box.height));
    fit();
  });
  observer.observe(canvas);

  function watchResolution() {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    query.addEventListener("change", () => {
      fit();
      watchResolution();
    }, { once: true, signal: listeners.signal });
  }
  watchResolution();

  button.addEventListener(
    "click",
    () => {
      if (phase !== "loading") return;
      refreshColors();
      enter("finishing");
      loop.wake();
    },
    { signal: listeners.signal },
  );
  reduced.addEventListener("change", () => loop.wake(), { signal: listeners.signal });
  const recolor = () => {
    refreshColors();
    render();
  };
  for (const query of ["(forced-colors: active)", "(prefers-color-scheme: dark)", "(prefers-contrast: more)"]) {
    window.matchMedia(query).addEventListener("change", recolor, { signal: listeners.signal });
  }
  const theme = new MutationObserver(recolor);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
  listeners.signal.addEventListener("abort", () => theme.disconnect());
  loop.wake();

  return {
    stop() {
      listeners.abort();
      observer.disconnect();
      loop.stop();
      status.textContent = "";
      button.removeAttribute("aria-disabled");
    },
  };
}
