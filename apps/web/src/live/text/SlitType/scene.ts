import { DISPLAY_FONT } from "@/live/kit/Stage/tone";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { CUT_MS, cutOffsets, fitFontSize, freezeClock, HOLD_MS, linesFor, pullAt, settleShear, shearAtRest, thawClock, TITLES, type Clock, type Shear } from "./slits";

const INK = "#f4f1ea";
const STRIP_CSS = 3;
const MEASURE_AT = 100;
const PULL_REACH_CSS = 26;
const PULL_GAIN = 9;
const HOLD_PRESS_MS = 240;
const PRESS_SLOP = 8;
const SCRUB_SLOP = 6;
const LEADING = 1.02;
const SETTLE_MS = 160;
const FADE_MS = 260;

type TitleParts = {
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  surface: HTMLButtonElement;
  counter: HTMLElement;
  progress: HTMLElement;
  caption: HTMLElement;
};

type Cut = { from: number | undefined; to: number; startedAt: number };

type Plates = { images: HTMLCanvasElement[]; width: number; height: number; canvasWidth: number; canvasHeight: number };

export function startTitles({ stage, canvas, surface, counter, progress, caption }: TitleParts) {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const ctx = context;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let plates: Plates | undefined;
  let fade: { plates: Plates; startedAt: number } | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let width = 0;
  let height = 0;
  let ratio = 1;
  let bandHeight = 0;
  let stripHeight = 3;
  let strips = 0;
  let shears: Shear[] = [];
  let current = 0;
  let cut: Cut | undefined;
  let queued = false;
  let hidden = false;
  const clock: Clock = { frozenSince: undefined };
  let stale = false;
  let stopped = false;
  let holdEndsAt = 0;
  let holdLeft = HOLD_MS;
  let opened = false;
  let paused = false;
  let releasedHold = false;
  let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined;
  let scrub: { id: number; startX: number; startY: number; scrubbing: boolean } | undefined;
  let lastPointer: { x: number; y: number } | undefined;
  let bar: Animation | undefined;

  function rasterize() {
    if (!width) return;
    const images = TITLES.map(() => document.createElement("canvas"));
    const probe = images[0]!.getContext("2d");
    if (!probe) return;
    probe.font = `400 ${MEASURE_AT}px ${DISPLAY_FONT}`;
    const layouts = TITLES.map(title => linesFor(title, height > width * 1.1));
    const rows = Math.max(...layouts.map(lines => lines.length));
    const widest = Math.max(...layouts.flat().map(line => probe.measureText(line).width));
    const size = fitFontSize(widest, MEASURE_AT, width, height / rows);
    const leading = size * LEADING;
    stripHeight = Math.max(1, Math.round(STRIP_CSS * ratio));
    strips = Math.ceil(((rows - 1) * leading + size * 1.32) * ratio / stripHeight);
    bandHeight = strips * stripHeight;
    shears = Array.from({ length: strips }, () => ({ offset: 0, speed: 0 }));
    images.forEach((image, index) => {
      image.width = Math.max(1, Math.round(width * ratio));
      image.height = bandHeight;
      const paint = image.getContext("2d");
      if (!paint) return;
      paint.font = `400 ${size * ratio}px ${DISPLAY_FONT}`;
      paint.fillStyle = INK;
      paint.textAlign = "center";
      paint.textBaseline = "middle";
      const lines = layouts[index]!;
      lines.forEach((line, row) => {
        const y = bandHeight / 2 + (row - (lines.length - 1) / 2) * leading * ratio + size * ratio * 0.04;
        paint.fillText(line, image.width / 2, y);
      });
    });
    plates = { images, width, height, canvasWidth: canvas.width, canvasHeight: canvas.height };
  }

  function shown() {
    return cut ? cut.to : current;
  }

  function drawStrips(from: Plates, image: HTMLCanvasElement, share: number, alpha: (share: number) => number, shared: (strip: number) => number) {
    const travel = from.canvasWidth * 0.55;
    const top = Math.round((from.canvasHeight - bandHeight) / 2);
    for (let strip = 0; strip < strips; strip++) {
      const offset = shared(strip) * travel + shears[strip]!.offset;
      const fadeOut = alpha(shared(strip));
      if (fadeOut <= 0.001) continue;
      ctx.globalAlpha = fadeOut * share;
      const y = strip * stripHeight;
      ctx.drawImage(image, 0, y, image.width, stripHeight, Math.round(offset), top + y, image.width, stripHeight);
    }
    ctx.globalAlpha = 1;
  }

  function drawWords(from: Plates, share: number, now: number) {
    if (!cut) {
      drawStrips(from, from.images[current]!, share, () => 1, () => 0);
      return;
    }
    const progress = Math.min(1, (now - cut.startedAt) / CUT_MS);
    if (cut.from !== undefined) {
      drawStrips(from, from.images[cut.from]!, share, part => 1 - part ** 1.6, strip => cutOffsets(progress, strip, strips).leaving);
    }
    drawStrips(from, from.images[cut.to]!, share, part => 1 - Math.abs(part) ** 1.6, strip => cutOffsets(progress, strip, strips).arriving);
  }

  function fitted(from: Plates, draw: () => void) {
    const scale = Math.min(canvas.width / from.canvasWidth, canvas.height / from.canvasHeight);
    ctx.setTransform(scale, 0, 0, scale, (canvas.width - from.canvasWidth * scale) / 2, (canvas.height - from.canvasHeight * scale) / 2);
    draw();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function draw(now: number) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!opened || !plates) return;
    const live = plates;
    if (stale) {
      fitted(live, () => drawWords(live, 1, now));
      return;
    }
    let share = 1;
    if (fade) {
      const progress = Math.min(1, (now - fade.startedAt) / FADE_MS);
      const old = fade.plates;
      fitted(old, () => {
        ctx.globalAlpha = 1 - progress;
        ctx.drawImage(old.images[shown()]!, 0, Math.round((old.canvasHeight - old.images[0]!.height) / 2));
        ctx.globalAlpha = 1;
      });
      share = progress;
    }
    drawWords(live, share, now);
  }

  function showScene(index: number) {
    counter.textContent = `${String(index + 1).padStart(2, "0")} / ${String(TITLES.length).padStart(2, "0")}`;
    caption.textContent = TITLES[index]!;
  }

  function runBar(remaining: number) {
    bar?.cancel();
    bar = undefined;
    if (reduced.matches || typeof progress.animate !== "function") return;
    bar = progress.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
      duration: HOLD_MS,
      easing: "linear",
      fill: "both",
    });
    bar.currentTime = HOLD_MS - remaining;
    if (paused) bar.pause();
  }

  function startHold(now: number, remaining = HOLD_MS) {
    holdLeft = remaining;
    holdEndsAt = now + remaining;
    runBar(remaining);
  }

  function startCut(to: number, now: number) {
    if (reduced.matches) {
      current = to;
      cut = undefined;
      showScene(to);
      startHold(now);
      loop.wake();
      return;
    }
    cut = { from: opened && cut === undefined && current !== to ? current : cut?.to, to, startedAt: clock.frozenSince ?? now };
    showScene(to);
    bar?.cancel();
    bar = undefined;
    loop.wake();
  }

  const loop = visibleLoop(
    canvas,
    (now, delta) => {
      if (paused) {
        draw(clock.frozenSince ?? now);
        return undefined;
      }
      const seconds = Math.min(delta, 50) / 1000;
      let settling = false;
      if (!reduced.matches) {
        for (let strip = 0; strip < strips; strip++) {
          const shear = shears[strip]!;
          if (shearAtRest(shear)) continue;
          const next = settleShear(shear, seconds);
          shear.offset = next.offset;
          shear.speed = next.speed;
          settling = true;
        }
      }
      if (cut && (reduced.matches || now - cut.startedAt >= CUT_MS)) {
        current = cut.to;
        cut = undefined;
        startHold(now);
        if (queued) {
          queued = false;
          startCut((current + 1) % TITLES.length, now);
        } else if (stale && settleTimer === undefined) {
          settleTimer = setTimeout(settle, 0);
        }
      }
      if (fade && (reduced.matches || now - fade.startedAt >= FADE_MS)) fade = undefined;
      draw(now);
      if (!opened) return undefined;
      if (cut || settling || fade) return true;
      if (reduced.matches) return undefined;
      const remaining = holdEndsAt - now;
      if (remaining <= 0) {
        startCut((current + 1) % TITLES.length, now);
        return true;
      }
      return remaining;
    },
    {
      onVisibleChange(visible) {
        const now = performance.now();
        hidden = !visible;
        if (hidden) {
          freeze(now);
          return;
        }
        thaw(now);
        if (opened && !cut && !paused) startHold(now);
      },
    },
  );

  function freeze(now: number) {
    freezeClock(clock, now);
  }

  function thaw(now: number) {
    const gap = thawClock(clock, now, paused || hidden);
    if (cut) cut.startedAt += gap;
    if (fade) fade.startedAt += gap;
  }

  function settle() {
    settleTimer = undefined;
    if (cut && !reduced.matches) return;
    stale = false;
    const before = plates;
    rasterize();
    const now = clock.frozenSince ?? performance.now();
    fade = before && opened && !reduced.matches ? { plates: before, startedAt: now } : undefined;
    draw(now);
    loop.wake();
  }

  function resize(nextWidth: number, nextHeight: number) {
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    if (!plates) {
      rasterize();
    } else {
      stale = true;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(settle, SETTLE_MS);
    }
    draw(clock.frozenSince ?? performance.now());
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1]?.contentRect;
    if (box) resize(Math.round(box.width), Math.round(box.height));
  });
  observer.observe(stage);

  function shearBy(clientX: number, clientY: number) {
    const bounds = stage.getBoundingClientRect();
    const scale = bounds.width / Math.max(1, width);
    const x = (clientX - bounds.left) / scale;
    const y = (clientY - bounds.top) / scale;
    const last = lastPointer;
    lastPointer = { x, y };
    if (!last || paused || reduced.matches || !strips || stale) return;
    const dx = (x - last.x) * ratio;
    if (dx === 0) return;
    const top = (canvas.height - bandHeight) / 2;
    const reach = PULL_REACH_CSS * ratio;
    for (let strip = 0; strip < strips; strip++) {
      const pull = pullAt(top + (strip + 0.5) * stripHeight, y * ratio, reach);
      if (pull < 0.01) continue;
      shears[strip]!.speed += dx * pull * PULL_GAIN;
    }
    loop.wake();
  }

  function pressAt(x: number, y: number) {
    cancelPress();
    releasedHold = false;
    press = { x, y, timer: setTimeout(pause, HOLD_PRESS_MS) };
  }

  function pressMoved(x: number, y: number) {
    if (!press || Number.isNaN(press.x) || Math.hypot(x - press.x, y - press.y) <= PRESS_SLOP) return;
    cancelPress();
    releasedHold = true;
  }

  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press = undefined;
  }

  function pause() {
    press = undefined;
    if (paused) return;
    paused = true;
    const now = performance.now();
    freeze(now);
    holdLeft = Math.max(0, holdEndsAt - now);
    bar?.pause();
    stage.setAttribute("data-paused", "");
    loop.wake();
  }

  function release(clickFollows: boolean): boolean {
    cancelPress();
    if (!paused) return false;
    paused = false;
    releasedHold = clickFollows;
    stage.removeAttribute("data-paused");
    const now = performance.now();
    thaw(now);
    if (!cut) startHold(now, holdLeft);
    loop.wake();
    return true;
  }

  function next() {
    if (!opened) return;
    if (cut && !reduced.matches) {
      if (!queued) showScene((cut.to + 1) % TITLES.length);
      queued = true;
      return;
    }
    startCut((current + 1) % TITLES.length, performance.now());
  }

  surface.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch" || event.button !== 0) return;
    surface.setPointerCapture(event.pointerId);
    pressAt(event.clientX, event.clientY);
  }, options);
  surface.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    pressMoved(event.clientX, event.clientY);
    shearBy(event.clientX, event.clientY);
  }, options);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    surface.addEventListener(type, event => {
      if (event.pointerType === "touch") return;
      release(event.type === "pointerup");
      if (event.type === "pointercancel") releasedHold = false;
    }, options);
  }
  surface.addEventListener("pointerleave", event => {
    if (event.pointerType !== "touch" && event.buttons === 0) lastPointer = undefined;
  }, options);
  surface.addEventListener("keydown", event => {
    if (event.key === "Enter") releasedHold = false;
    if (event.key === " " && !event.repeat) pressAt(Number.NaN, Number.NaN);
  }, options);
  surface.addEventListener("keyup", event => {
    if (event.key === " ") release(true);
  }, options);
  surface.addEventListener("blur", () => release(false), options);
  surface.addEventListener("click", () => {
    if (releasedHold) {
      releasedHold = false;
      return;
    }
    next();
  }, options);

  surface.addEventListener("touchstart", event => {
    const touch = event.changedTouches[0];
    if (scrub || !touch || event.touches.length !== 1) return;
    scrub = { id: touch.identifier, startX: touch.clientX, startY: touch.clientY, scrubbing: false };
    lastPointer = undefined;
    shearBy(touch.clientX, touch.clientY);
    pressAt(touch.clientX, touch.clientY);
  }, { ...options, passive: true });
  surface.addEventListener("touchmove", event => {
    if (!scrub) return;
    const current = scrub;
    const touch = Array.from(event.touches).find(item => item.identifier === current.id);
    if (!touch) return;
    if (paused) {
      if (event.cancelable) event.preventDefault();
      return;
    }
    pressMoved(touch.clientX, touch.clientY);
    if (!current.scrubbing) {
      const dx = Math.abs(touch.clientX - current.startX);
      const dy = Math.abs(touch.clientY - current.startY);
      if (dx < SCRUB_SLOP && dy < SCRUB_SLOP) return;
      cancelPress();
      if (dy >= dx) {
        scrub = undefined;
        return;
      }
      current.scrubbing = true;
    }
    if (event.cancelable) event.preventDefault();
    shearBy(touch.clientX, touch.clientY);
  }, { ...options, passive: false });
  const endTouch = (event: TouchEvent) => {
    if (event.touches.length === 0 && release(false) && event.cancelable) event.preventDefault();
    if (!scrub || !Array.from(event.changedTouches).some(item => item.identifier === scrub?.id)) return;
    if (scrub.scrubbing && event.cancelable) event.preventDefault();
    scrub = undefined;
    lastPointer = undefined;
  };
  surface.addEventListener("touchend", endTouch, options);
  surface.addEventListener("touchcancel", endTouch, options);

  reduced.addEventListener("change", () => {
    if (reduced.matches) {
      for (const shear of shears) {
        shear.offset = 0;
        shear.speed = 0;
      }
      if (cut) {
        current = cut.to;
        cut = undefined;
      }
      queued = false;
      fade = undefined;
      showScene(current);
      bar?.cancel();
      bar = undefined;
    } else if (opened && !cut) {
      startHold(performance.now());
    }
    loop.wake();
  }, options);

  const ready = () => {
    if (stopped) return;
    clearTimeout(settleTimer);
    if (plates) {
      stale = true;
      settle();
      return;
    }
    settleTimer = undefined;
    rasterize();
    draw(performance.now());
  };
  void document.fonts.load(`100px ${DISPLAY_FONT}`, TITLES.join(" ")).then(ready, ready);
  showScene(0);

  return {
    open() {
      if (opened) return;
      opened = true;
      startCut(0, performance.now());
      if (reduced.matches) draw(performance.now());
    },
    stop() {
      stopped = true;
      cancelPress();
      clearTimeout(settleTimer);
      bar?.cancel();
      listeners.abort();
      observer.disconnect();
      loop.stop();
    },
  };
}
