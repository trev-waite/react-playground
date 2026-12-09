import { visibleLoop } from "@/live/kit/visibleLoop";
import { arrive, atRest, CUT_FROM, SENTENCE_GAP, STRIPES, launch, launchDelay, lean, linesFor, restingRunner, setLine, stepRunner, stripeBands, trailLength, type Place, type Runner } from "./motion";

const INK = "#141414";
const ACCENT = "#e4570f";
const FONT_STACK = 'system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const MEASURE_AT = 100;
const LEADING = 1.08;
const REST_MS = 5200;
const PUSH_RADIUS = 110;
const PUSH_GAIN = 0.4;
/** Longest streak, in cap heights, and how strongly streaks show under the letters. */
const TAIL_CAPS = 3.5;
const TRAIL_ALPHA = 0.5;
const SWEEP_SLOP = 10;

type Parts = { stage: HTMLElement; canvas: HTMLCanvasElement; surface: HTMLButtonElement };

type Letter = Place & {
  /**
   * The stage width, line count, line and place on the line. A lap is kept through a resize only while all of
   * these hold, since a runner's offsets are measured against the stage it set off on; otherwise the line rests.
   */
  key: string;
  sprite: HTMLCanvasElement;
  /** Where the sprite's origin sits from the letter's left edge on the baseline, in CSS pixels. */
  padLeft: number;
  capTop: number;
  baseline: number;
  /** Per stripe: the leftmost and rightmost ink, in CSS pixels from the letter's left edge, and its band. */
  stripes: { top: number; bottom: number; from: number; to: number; accent: boolean }[];
  runner: Runner;
};

/** A streak that fades out to the right, or, mirrored, to the left. */
function fadeSprite(color: string, mirrored: boolean): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = 128;
  sprite.height = 1;
  const paint = sprite.getContext("2d");
  if (paint) {
    const gradient = paint.createLinearGradient(0, 0, 128, 0);
    gradient.addColorStop(mirrored ? 1 : 0, color);
    gradient.addColorStop(mirrored ? 0 : 1, `${color}00`);
    paint.fillStyle = gradient;
    paint.fillRect(0, 0, 128, 1);
  }
  return sprite;
}

export function startSpeedType({ stage, canvas, surface }: Parts) {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const ctx = context;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const fades = {
    ink: { ahead: fadeSprite(INK, false), behind: fadeSprite(INK, true) },
    accent: { ahead: fadeSprite(ACCENT, false), behind: fadeSprite(ACCENT, true) },
  };
  let letters: Letter[] = [];
  let width = 0;
  let height = 0;
  let ratio = 1;
  let opened = false;
  let fontsReady = false;
  let restSince = 0;
  let lastPointer: { x: number; y: number; t: number } | undefined;
  let pressedAt: { x: number; y: number } | undefined;
  let swept = false;
  let arrivalPending = false;
  const streakLayer = document.createElement("canvas").getContext("2d");

  function layout() {
    if (!width || !fontsReady) return;
    const probe = document.createElement("canvas").getContext("2d");
    if (!probe) return;
    probe.font = `italic 800 ${MEASURE_AT}px ${FONT_STACK}`;
    const lines = linesFor(width, height);
    const measure = (text: string) => probe.measureText(text).width;
    const widest = Math.max(...lines.map(line => setLine(line, measure, MEASURE_AT).width));
    const capAt = probe.measureText("H").actualBoundingBoxAscent;
    const size = Math.min((width * 0.82 * MEASURE_AT) / widest, (height * 0.62 * MEASURE_AT) / (lines.length * MEASURE_AT * LEADING));
    const font = `italic 800 ${size}px ${FONT_STACK}`;
    probe.font = font;
    const cap = (capAt * size) / MEASURE_AT;
    const bands = stripeBands(cap);
    const lineGap = size * LEADING;
    const sentenceGap = lines.length > 2 ? SENTENCE_GAP * size : 0;
    const breaks = lines.slice(0, -1).filter(line => line.endsWith(".")).length;
    const blockTop = (height - ((lines.length - 1) * lineGap + breaks * sentenceGap + cap)) / 2;
    let gaps = 0;
    const previous = letters;
    const rows: number[][] = [];
    letters = [];
    lines.forEach((line, row) => {
      const set = setLine(line, measure, size);
      const start = (width - set.width) / 2;
      const baseline = blockTop + cap + row * lineGap + gaps * sentenceGap;
      if (line.endsWith(".")) gaps++;
      for (let i = 0; i < line.length; i++) {
        const char = line[i]!;
        if (char === " ") continue;
        const left = start + set.starts[i]!;
        const metrics = probe.measureText(char);
        const padLeft = Math.ceil(metrics.actualBoundingBoxLeft) + 2;
        const inkWidth = Math.ceil(metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + 4;
        const capTop = Math.ceil(metrics.actualBoundingBoxAscent) + 2;
        const sprite = document.createElement("canvas");
        sprite.width = Math.max(1, Math.round(inkWidth * ratio));
        sprite.height = Math.max(1, Math.round((capTop + Math.ceil(metrics.actualBoundingBoxDescent) + 2) * ratio));
        const paint = sprite.getContext("2d");
        if (!paint) continue;
        paint.scale(ratio, ratio);
        paint.font = font;
        paint.fillStyle = INK;
        paint.fillText(char, padLeft, capTop);
        paint.globalCompositeOperation = "destination-out";
        let y = capTop - cap + CUT_FROM * cap;
        for (const band of bands) {
          paint.fillRect(0, y, inkWidth, capTop - cap + band.top - y);
          y = capTop - cap + band.bottom;
        }
        paint.fillRect(0, y, inkWidth, sprite.height / ratio - y);
        const accent = bands[bands.length - 1]!;
        paint.globalCompositeOperation = "source-atop";
        paint.fillStyle = ACCENT;
        paint.fillRect(0, capTop - cap + accent.top, inkWidth, accent.bottom - accent.top + 2);
        paint.globalCompositeOperation = "source-over";
        rows.push(bands.map(band => Math.min(sprite.height - 1, Math.round((capTop - cap + (band.top + band.bottom) / 2) * ratio))));
        const place = { left, width: metrics.width, line: row, tail: cap * TAIL_CAPS };
        const key = `${width}:${lines.length}:${row}:${i}`;
        const kept = previous.find(letter => letter.key === key)?.runner;
        letters.push({ ...place, key, sprite, padLeft, capTop, baseline, stripes: [], runner: kept ?? restingRunner() });
      }
    });
    findStripes(rows, bands, cap);
    if (arrivalPending && letters.length) startArrival();
  }

  /**
   * Where each stripe's ink starts and ends, read from the middle row of each stripe. Those rows from every sprite are
   * copied side by side onto one strip and read back together, so the GPU is asked for pixels once, not once a letter.
   */
  function findStripes(rows: number[][], bands: { top: number; bottom: number }[], cap: number) {
    const strip = document.createElement("canvas");
    strip.width = Math.max(1, letters.reduce((sum, letter) => sum + letter.sprite.width, 0));
    strip.height = bands.length;
    const copy = strip.getContext("2d");
    if (!copy) return;
    let at = 0;
    letters.forEach((letter, index) => {
      bands.forEach((_, band) => copy.drawImage(letter.sprite, 0, rows[index]![band]!, letter.sprite.width, 1, at, band, letter.sprite.width, 1));
      at += letter.sprite.width;
    });
    const { data: pixels, width: stripWidth } = copy.getImageData(0, 0, strip.width, strip.height);
    at = 0;
    for (const letter of letters) {
      const wide = letter.sprite.width;
      letter.stripes = bands.map((band, index) => {
        let from = -1;
        let to = -1;
        for (let x = 0; x < wide; x++) {
          if (pixels[(index * stripWidth + at + x) * 4 + 3]! > 96) {
            if (from < 0) from = x;
            to = x;
          }
        }
        return { top: band.top - cap, bottom: band.bottom - cap, from: from / ratio - letter.padLeft, to: (to + 1) / ratio - letter.padLeft, accent: index === bands.length - 1 && from >= 0 };
      }).filter(stripe => stripe.from > -letter.padLeft - 0.5 && stripe.to > stripe.from);
      at += wide;
    }
  }

  function startArrival() {
    arrivalPending = false;
    if (!reduced.matches) {
      for (const letter of letters) letter.runner = arrive(width, launchDelay(letter, width));
    }
    restSince = performance.now();
    loop.wake();
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!opened || reduced.matches) {
      if (opened) for (const letter of letters) drawLetter(ctx, letter, 0, 0, false);
      return;
    }
    if (streakLayer) {
      streakLayer.setTransform(1, 0, 0, 1, 0, 0);
      streakLayer.clearRect(0, 0, canvas.width, canvas.height);
      let streaked = false;
      for (const letter of letters) streaked = drawLetter(streakLayer, letter, letter.runner.x, speedOf(letter), true) || streaked;
      if (streaked) {
        ctx.globalAlpha = TRAIL_ALPHA;
        ctx.drawImage(streakLayer.canvas, 0, 0);
        ctx.globalAlpha = 1;
      }
    }
    for (const letter of letters) drawLetter(ctx, letter, letter.runner.x, speedOf(letter), false);
  }

  function speedOf(letter: Letter) {
    return letter.runner.wait > 0 ? 0 : letter.runner.v;
  }

  /**
   * Streaks go onto their own layer, which is laid once at half strength under every letter, so overlapping
   * streaks never darken into a band or cross the letter ahead. Returns whether it drew.
   */
  function drawLetter(target: CanvasRenderingContext2D, letter: Letter, offset: number, v: number, streaks: boolean): boolean {
    const x0 = letter.left + offset;
    const reach = streaks ? trailLength(v, STRIPES.length - 1, letter.tail) : 0;
    if (x0 - reach > width + 40 || x0 + letter.width + reach < -40) return false;
    if (streaks && Math.abs(v) < 40) return false;
    target.setTransform(ratio, 0, ratio * lean(v), ratio, x0 * ratio, letter.baseline * ratio);
    if (!streaks) {
      target.drawImage(letter.sprite, -letter.padLeft, -letter.capTop, letter.sprite.width / ratio, letter.sprite.height / ratio);
      return true;
    }
    for (let index = 0; index < letter.stripes.length; index++) {
      const stripe = letter.stripes[index]!;
      const length = trailLength(v, index, letter.tail);
      const fade = stripe.accent ? fades.accent : fades.ink;
      const tall = stripe.bottom - stripe.top;
      if (v > 0) target.drawImage(fade.behind, 0, 0, 128, 1, stripe.from + 0.5 - length, stripe.top, length, tall);
      else target.drawImage(fade.ahead, 0, 0, 128, 1, stripe.to - 0.5, stripe.top, length, tall);
    }
    return true;
  }

  function lap() {
    if (!opened || reduced.matches) return;
    for (const letter of letters) letter.runner = launch(letter.runner, width, launchDelay(letter, width));
    loop.wake();
  }

  const loop = visibleLoop(canvas, (now, delta) => {
    const seconds = Math.min(delta, 40) / 1000;
    let moving = false;
    if (opened && !reduced.matches) {
      for (const letter of letters) {
        letter.runner = stepRunner(letter.runner, letter, width, seconds);
        if (!atRest(letter.runner)) moving = true;
      }
    }
    draw();
    if (!opened || reduced.matches || !letters.length) return undefined;
    if (moving) {
      restSince = now;
      return true;
    }
    const waited = now - restSince;
    if (waited >= REST_MS) {
      lap();
      return true;
    }
    return REST_MS - waited;
  }, {
    onVisibleChange(visible) {
      if (visible) restSince = performance.now() - REST_MS * 0.6;
    },
  });

  function resize(nextWidth: number, nextHeight: number) {
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    if (streakLayer) {
      streakLayer.canvas.width = canvas.width;
      streakLayer.canvas.height = canvas.height;
      // Draws one clear pixel of the layer now, so its texture exists before the first lap needs it.
      streakLayer.clearRect(0, 0, 1, 1);
      ctx.drawImage(streakLayer.canvas, 0, 0, 1, 1, 0, 0, 1, 1);
    }
    layout();
    draw();
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1]?.contentRect;
    if (box) resize(Math.round(box.width), Math.round(box.height));
  });
  observer.observe(stage);

  function push(clientX: number, clientY: number) {
    const bounds = stage.getBoundingClientRect();
    const x = ((clientX - bounds.left) / bounds.width) * width;
    const y = ((clientY - bounds.top) / bounds.height) * height;
    const now = performance.now();
    const last = lastPointer;
    lastPointer = { x, y, t: now };
    if (!last || !opened || reduced.matches) return;
    const dt = Math.max(8, now - last.t) / 1000;
    const vx = Math.max(-4000, Math.min(4000, (x - last.x) / dt));
    let woke = false;
    for (const letter of letters) {
      if (letter.runner.phase !== "rest") continue;
      const dy = Math.abs(y - (letter.baseline - letter.capTop / 2));
      const dx = Math.abs(x - (letter.left + letter.width / 2));
      if (dy > letter.capTop) continue;
      const reach = Math.exp(-(dx * dx) / (2 * PUSH_RADIUS * PUSH_RADIUS)) * (1 - dy / letter.capTop);
      if (reach < 0.02) continue;
      const target = vx * PUSH_GAIN * reach;
      if (Math.abs(target) <= Math.abs(letter.runner.v) && Math.sign(target) === Math.sign(letter.runner.v)) continue;
      letter.runner.v += (target - letter.runner.v) * 0.6;
      woke = true;
    }
    if (woke) loop.wake();
  }

  surface.addEventListener("pointerdown", event => {
    pressedAt = { x: event.clientX, y: event.clientY };
    swept = false;
    if (event.pointerType !== "mouse") {
      lastPointer = undefined;
      push(event.clientX, event.clientY);
    }
  }, options);
  surface.addEventListener("pointermove", event => {
    if (pressedAt && Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) > SWEEP_SLOP) swept = true;
    push(event.clientX, event.clientY);
  }, options);
  for (const type of ["pointerup", "pointercancel", "pointerleave"] as const) {
    surface.addEventListener(type, event => {
      pressedAt = undefined;
      if (type === "pointercancel") swept = false;
      if (type !== "pointerup" || event.pointerType !== "mouse") lastPointer = undefined;
    }, options);
  }
  surface.addEventListener("click", event => {
    const sweptHere = swept && event.detail > 0;
    swept = false;
    if (!sweptHere) lap();
  }, options);

  function stillness() {
    surface.hidden = reduced.matches;
    for (const letter of letters) letter.runner = restingRunner();
    loop.wake();
  }
  reduced.addEventListener("change", stillness, options);
  surface.hidden = reduced.matches;

  const ready = () => {
    if (listeners.signal.aborted) return;
    fontsReady = true;
    layout();
    loop.wake();
  };
  void document.fonts.ready.then(ready, ready);

  return {
    open() {
      if (opened) return;
      opened = true;
      arrivalPending = true;
      if (letters.length) startArrival();
    },
    stop() {
      listeners.abort();
      observer.disconnect();
      loop.stop();
    },
  };
}
