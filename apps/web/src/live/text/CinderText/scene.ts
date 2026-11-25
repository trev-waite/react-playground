import { cascadeDelays, MOTION } from "@/live/kit/Stage/choreography";
import { watchTone } from "@/live/kit/Stage/tone";
import { visibleLoop, type FrameRequest } from "@/live/kit/visibleLoop";
import { createAsh, type Wind } from "./ash";
import { burnDuration, burnRamp, makeBurnField, type BurnOrigin } from "./burn";
import { addFront, EMPTY_MS, HOLD_MS, MAX_FRONTS, nextFuseLetter, riseProgress, sparkDuration, sparkPoint, type Front } from "./fuse";
import { burnLayer, glyphLayout, inkAt, paintBurn, rasterize, recolor, shedAsh, softenedInk, type BurnLayer, type Raster } from "./glyphs";
import type { HeatRenderer, HeatFront } from "./gpuHeat";
import { hitGlyph, QUOTE } from "./layout";
import { scorchBrush, scorchMarks, scorchOpacity, SCORCH_MS, type ScorchMark } from "./scorch";
import { loadCinderFont } from "./typeface";

const COUNT = QUOTE.replaceAll(" ", "").length;
const INK_DELAYS = cascadeDelays(COUNT, { staggerMs: 52 });
const INK_MS = INK_DELAYS[COUNT - 1]! + MOTION.enterMs;
const STILL_LETTER = 0;
const STILL_PROGRESS = 0.34;

type Spark = { from: number; to: number; start: number; duration: number };

function ember(ctx: CanvasRenderingContext2D, dpr: number, x: number, y: number, opacity: number, radiusCss = 4.4) {
  const radius = radiusCss * dpr;
  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius);
  halo.addColorStop(0, "#fff4d6");
  halo.addColorStop(0.22, "#ffb347");
  halo.addColorStop(0.48, "#e0561b88");
  halo.addColorStop(1, "#e0561b00");
  ctx.globalAlpha = opacity;
  ctx.fillStyle = halo;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = 1;
}

function wickPoint(glyph: Raster, origin = glyph.wick): BurnOrigin {
  return { x: glyph.px + (glyph.ink.width - 1) * origin.x, y: glyph.py + (glyph.ink.height - 1) * origin.y };
}

function localOrigin(glyph: Raster, x: number, y: number, dpr: number): BurnOrigin {
  return {
    x: Math.min(1, Math.max(0, (x * dpr - glyph.px) / (glyph.ink.width - 1))),
    y: Math.min(1, Math.max(0, (y * dpr - glyph.py) / (glyph.ink.height - 1))),
  };
}

export function startCinder(target: HTMLButtonElement, canvas: HTMLCanvasElement, credit: HTMLSpanElement) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ctx = context;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = motion.matches;
  const ash = createAsh();
  const gone = Array<boolean>(COUNT).fill(false);
  const scorching = new Map<number, { start: number; duration: number; marks: ScorchMark[] }>();
  const soot = scorchBrush();
  const layers = new Map<number, BurnLayer>();
  let glyphs: Raster[] = [];
  let fronts: readonly Front[] = [];
  let spark: Spark | undefined;
  let lead = -1;
  let leadDue = 0;
  let size = { width: 0, height: 0 };
  let creditHeight = 0;
  let creditGap = 0;
  let dpr = 1;
  let largestArea = 1;
  let dark = false;
  let ramp = burnRamp(false, reduced);
  let seed = Math.floor(Math.random() * 0xffffffff);
  let open = false;
  let fontReady = false;
  let stopped = false;
  let holdUntil = Infinity;
  let emptyUntil = Infinity;
  let inkStart = -Infinity;
  let frozen = -1;
  let timeSeen = 0;
  let visibleAt: number | undefined;
  let lastFrame = 0;
  let wind: Wind | undefined;
  let ashMoves = false;
  let renderHeat: HeatRenderer | undefined;

  function sceneTime(now: number) {
    return timeSeen + (visibleAt === undefined ? 0 : Math.max(0, now - visibleAt));
  }

  function buildLayer(index: number, origin: BurnOrigin, duration: number) {
    const glyph = glyphs[index]!;
    const field = makeBurnField(glyph.ink.width, glyph.ink.height, glyph.pixels, origin, duration, seed + index * 179);
    const layer = burnLayer(glyph, field);
    layers.set(index, layer);
    return layer;
  }

  function ignite(index: number, time: number, origin = glyphs[index]!.wick, progress = 0) {
    if (fronts.length >= MAX_FRONTS || gone[index] || layers.has(index)) return false;
    const duration = burnDuration(glyphs[index]!.area, largestArea);
    const start = time - progress * duration;
    const { field } = buildLayer(index, origin, duration);
    const glyph = glyphs[index]!;
    scorching.set(index, { start, duration, marks: scorchMarks(glyph.pixels, glyph.ink.width, glyph.ink.height, field) });
    fronts = addFront(fronts, { index, origin, start, duration, handoff: field.handoff });
    if (index >= lead || index === spark?.to) {
      lead = index;
      leadDue = start + field.handoff;
      spark = undefined;
    }
    holdUntil = Infinity;
    return true;
  }

  function reink(now: number) {
    gone.fill(false);
    lead = -1;
    inkStart = now;
    emptyUntil = Infinity;
    holdUntil = now + INK_MS + HOLD_MS;
    seed = (seed + 0x9e3779b9) | 0;
  }

  function letterRise(index: number, now: number) {
    return riseProgress((now - inkStart - INK_DELAYS[index]!) / MOTION.enterMs);
  }

  function available(now: number) {
    return gone.map((burned, index) => !burned && !layers.has(index) && letterRise(index, now) > 0);
  }

  function advance(now: number) {
    if (now >= emptyUntil) reink(now);
    for (const front of fronts) {
      if (now - front.start < front.duration) continue;
      gone[front.index] = true;
      layers.delete(front.index);
    }
    if (fronts.some(front => gone[front.index])) fronts = fronts.filter(front => !gone[front.index]);

    if (now >= holdUntil) {
      const next = available(now).indexOf(true);
      if (next >= 0) ignite(next, now);
    }
    if (spark && now >= spark.start + spark.duration && fronts.length < MAX_FRONTS) {
      const next = spark.to;
      spark = undefined;
      ignite(next, now);
      lead = next;
      const front = fronts.find(active => active.index === next);
      leadDue = front ? front.start + front.handoff : now;
    }
    if (!spark && lead >= 0 && now >= leadDue && fronts.length < MAX_FRONTS) {
      const next = nextFuseLetter(available(now), lead);
      if (next >= 0) {
        const from = glyphs[lead]!;
        const to = glyphs[next]!;
        spark = { from: lead, to: next, start: now, duration: sparkDuration(Math.abs(to.x - from.x)) };
      }
    }
    if (!fronts.length && gone.every(Boolean) && !Number.isFinite(emptyUntil)) emptyUntil = now + EMPTY_MS;
  }

  function shed(x: number, y: number) {
    ash.shed(x / dpr, y / dpr);
  }

  function drawGlyph(glyph: Raster, surface: HTMLCanvasElement, rise: number) {
    if (rise === 1) {
      ctx.drawImage(surface, glyph.px, glyph.py);
      return;
    }
    const y = glyph.py + MOTION.riseDistance * dpr * (1 - rise);
    if (surface === glyph.ink) {
      const blur = softenedInk(glyph, dpr, dark);
      ctx.globalAlpha = rise * (1 - rise);
      ctx.drawImage(blur.canvas, glyph.px - blur.pad, y - blur.pad);
    }
    ctx.globalAlpha = surface === glyph.ink ? rise * rise : rise;
    ctx.drawImage(surface, glyph.px, y);
    ctx.globalAlpha = 1;
  }

  function sendHeat(now: number) {
    if (!renderHeat) return;
    const visible: HeatFront[] = [];
    for (const front of fronts) {
      if (letterRise(front.index, now) < 1) continue;
      const glyph = glyphs[front.index]!;
      const layer = layers.get(front.index)!;
      const origin = wickPoint(glyph, front.origin);
      const elapsed = now - front.start;
      const progress = elapsed / front.duration;
      visible.push({
        glyph, ...origin, progress,
        travelled: elapsed * layer.field.speed / dpr + progress * 6,
        seed: (layer.field.seed % 1009) * 0.13,
      });
    }
    return renderHeat({ glyphs, fronts: visible, width: canvas.width, height: canvas.height, dpr, dark, now });
  }

  function draw(now: number, delta = 0) {
    const heatOnGpu = sendHeat(now);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawScorch(now);
    for (const [index, glyph] of glyphs.entries()) {
      if (gone[index]) continue;
      const rise = letterRise(index, now);
      if (rise === 0) continue;
      const layer = layers.get(index);
      if (!layer) {
        drawGlyph(glyph, glyph.ink, rise);
        continue;
      }
      const front = fronts.find(active => active.index === index);
      const elapsed = front ? now - front.start : STILL_PROGRESS * burnDuration(glyph.area, largestArea);
      if (front && delta) shedAsh(glyph, layer, elapsed, elapsed - delta, shed);
      if (!heatOnGpu?.has(glyph)) drawBurn(glyph, layer, rise, elapsed, !front);
      if (front && elapsed < 120) {
        const point = wickPoint(glyph, front.origin);
        const t = Math.max(0, elapsed / 120);
        const falloff = (1 - t) ** 1.25;
        ember(ctx, dpr, point.x, point.y - dpr * (1 + t * 4), falloff, 5.5 + 5 * (1 - falloff));
      } else if (!front && reduced) {
        const point = wickPoint(glyph);
        ash.paintStill(ctx, dpr, dark, point.x, point.y);
      }
    }
    if (spark) {
      const from = glyphs[spark.from]!;
      const to = glyphs[spark.to]!;
      const t = Math.min(1, (now - spark.start) / spark.duration);
      const point = sparkPoint({ x: from.right * dpr, y: from.baseline * dpr }, wickPoint(to), t);
      ember(ctx, dpr, point.x, point.y, 0.74 + 0.22 * Math.sin(t * Math.PI));
    }
    ashMoves = ash.paint(ctx, dpr, dark, now, delta, wind);
  }

  function drawScorch(now: number) {
    if (!scorching.size) return;
    const strength = dark ? 0.20 : 0.14;
    for (const [index, { start, duration, marks }] of scorching) {
      const elapsed = now - start;
      if (elapsed >= duration + SCORCH_MS) {
        scorching.delete(index);
        continue;
      }
      const glyph = glyphs[index]!;
      for (const mark of marks) {
        const opacity = scorchOpacity(elapsed - mark.at);
        if (!opacity) continue;
        const x = glyph.px + mark.x * glyph.ink.width;
        const y = glyph.py + mark.y * glyph.ink.height;
        const radius = mark.radius * dpr;
        ctx.setTransform(1, mark.tilt * 0.28, mark.tilt * 0.37, 1, x, y);
        ctx.globalAlpha = opacity * strength;
        ctx.drawImage(soot, -radius, -radius * 0.77, 2 * radius, 1.54 * radius);
      }
    }
    ctx.resetTransform();
    ctx.globalAlpha = 1;
  }

  function drawBurn(glyph: Raster, layer: BurnLayer, rise: number, elapsed: number, still: boolean) {
    const hot = paintBurn(glyph, layer, ramp, elapsed, still);
    if (hot) {
      ctx.globalAlpha = rise * (still ? 0.45 : 0.85);
      ctx.shadowBlur = 7 * dpr;
      ctx.shadowColor = dark ? "#f88930ed" : "#eea13bbf";
      ctx.shadowOffsetY = -3.4 * dpr;
      const y = glyph.py + MOTION.riseDistance * dpr * (1 - rise);
      ctx.drawImage(layer.halo, glyph.px, y, glyph.ink.width, glyph.ink.height);
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.globalAlpha = 1;
    }
    drawGlyph(glyph, layer.canvas, rise);
  }

  function tick(real: number): FrameRequest {
    if (!glyphs.length || !open || reduced) return;
    const now = sceneTime(real);
    const delta = Math.min(36, Math.max(0, now - lastFrame));
    lastFrame = now;
    advance(now);
    draw(now, delta);
    if (fronts.length || spark || ashMoves || scorching.size || now < inkStart + INK_MS) return true;
    return Math.min(holdUntil, emptyUntil) - now;
  }

  const loop = visibleLoop(canvas, tick, {
    initiallyVisible: false,
    onVisibleChange(visible) {
      const now = performance.now();
      timeSeen = sceneTime(now);
      visibleAt = visible ? now : undefined;
      lastFrame = timeSeen;
      wind = undefined;
    },
  });

  function redraw() {
    draw(sceneTime(performance.now()));
    loop.wake();
  }

  function stillFrame() {
    fronts = [];
    layers.clear();
    spark = undefined;
    lead = -1;
    holdUntil = Infinity;
    emptyUntil = Infinity;
    inkStart = -Infinity;
    ash.clear();
    gone.fill(false);
    scorching.clear();
    frozen = STILL_LETTER;
    if (glyphs.length) {
      const glyph = glyphs[frozen]!;
      buildLayer(frozen, glyph.wick, burnDuration(glyph.area, largestArea));
    }
  }

  function resumeFromStill(now: number) {
    layers.clear();
    if (frozen >= 0) ignite(frozen, now, glyphs[frozen]!.wick, STILL_PROGRESS);
    else if (gone.every(Boolean)) reink(now);
    else holdUntil = now + HOLD_MS;
    frozen = -1;
  }

  function changeMotion(event: MediaQueryListEvent) {
    if (reduced === event.matches) return;
    reduced = event.matches;
    ramp = burnRamp(dark, reduced);
    if (reduced) stillFrame();
    else if (glyphs.length) resumeFromStill(sceneTime(performance.now()));
    if (glyphs.length) redraw();
  }

  function resize(width: number, height: number) {
    if (!fontReady || width < 1 || height < 1) return;
    const dprNext = Math.min(devicePixelRatio || 1, 2);
    const creditHeightNext = credit.offsetHeight;
    const token = getComputedStyle(target).getPropertyValue("--space-2");
    const creditGapNext = Number.parseFloat(token) || Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (glyphs.length && size.width === width && size.height === height && dprNext === dpr &&
      creditHeightNext === creditHeight && creditGapNext === creditGap) return;
    creditHeight = creditHeightNext;
    creditGap = creditGapNext;
    if (size.width && size.height) ash.resize(width / size.width, height / size.height);
    size = { width, height };
    dpr = dprNext;
    wind = undefined;
    canvas.width = Math.max(1, Math.round(size.width * dpr));
    canvas.height = Math.max(1, Math.round(size.height * dpr));
    const layout = glyphLayout(ctx, size.width, size.height, creditHeight, creditGap);
    glyphs = layout.glyphs.map(glyph => rasterize(glyph, layout.fontSize, dpr, dark));
    largestArea = Math.max(...glyphs.map(glyph => glyph.area));
    target.style.setProperty("--cinder-left", `${layout.left}px`);
    target.style.setProperty("--cinder-credit-top", `calc(${layout.inkBottom}px + var(--space-2, 1rem))`);
    target.dataset.ready = "";
    for (const front of fronts) buildLayer(front.index, front.origin, front.duration);
    if (frozen >= 0) {
      const glyph = glyphs[frozen]!;
      buildLayer(frozen, glyph.wick, burnDuration(glyph.area, largestArea));
    }
    redraw();
  }

  function startHold() {
    if (open && fontReady && !reduced && lead < 0 && !Number.isFinite(holdUntil))
      holdUntil = sceneTime(performance.now()) + HOLD_MS;
    loop.wake();
  }

  function glyphAt(point: BurnOrigin) {
    const pixel = glyphs.findLastIndex(glyph => inkAt(glyph, point.x * dpr, point.y * dpr) >= 128);
    return pixel >= 0 ? pixel : hitGlyph(glyphs, point.x, point.y);
  }

  function activate(now: number, point?: BurnOrigin) {
    if (!glyphs.length) return;
    const hit = point ? glyphAt(point) : -1;
    if (gone.every(Boolean)) {
      if (reduced) gone.fill(false);
      else reink(now);
    } else if (point && hit < 0) {
      return;
    } else if (reduced) {
      const next = gone.indexOf(false);
      gone[next] = true;
      if (next === frozen) {
        layers.delete(next);
        frozen = -1;
      }
    } else {
      const next = point ? hit : available(now).indexOf(true);
      if (next < 0 || letterRise(next, now) === 0) return;
      const glyph = glyphs[next]!;
      const origin = point ? localOrigin(glyph, point.x, point.y, dpr) : glyph.wick;
      if (!ignite(next, now, origin)) return;
    }
    redraw();
  }

  function localPoint(clientX: number, clientY: number) {
    const box = canvas.getBoundingClientRect();
    return { x: (clientX - box.left) * size.width / box.width, y: (clientY - box.top) * size.height / box.height };
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) activate(sceneTime(performance.now()));
  }

  let touch: { start: Touch; moved: boolean } | undefined;
  let handledPress: { x: number; y: number; time: number } | undefined;

  function press(x: number, y: number, time: number) {
    handledPress = { x, y, time };
    activate(sceneTime(performance.now()), localPoint(x, y));
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button === 0 && event.pointerType !== "touch") press(event.clientX, event.clientY, event.timeStamp);
  }

  function onTouchStart(event: TouchEvent) {
    handledPress = undefined;
    const start = event.touches.length === 1 ? event.touches[0] : undefined;
    touch = start ? { start, moved: false } : undefined;
  }

  function onTouchMove(event: TouchEvent) {
    if (!touch || touch.moved) return;
    const point = event.touches[0];
    touch.moved = event.touches.length !== 1 || !point || point.identifier !== touch.start.identifier ||
      Math.hypot(point.clientX - touch.start.clientX, point.clientY - touch.start.clientY) > 10;
  }

  function onTouchEnd(event: TouchEvent) {
    const gesture = touch;
    touch = undefined;
    const end = Array.from(event.changedTouches).find(candidate => candidate.identifier === gesture?.start.identifier);
    if (!gesture || !end) return;
    if (gesture.moved || Math.hypot(end.clientX - gesture.start.clientX, end.clientY - gesture.start.clientY) > 10) {
      handledPress = { x: end.clientX, y: end.clientY, time: event.timeStamp };
      return;
    }
    press(end.clientX, end.clientY, event.timeStamp);
  }

  function onTouchCancel() {
    touch = undefined;
    handledPress = undefined;
  }

  function onActivate(event: MouseEvent) {
    const duplicate = handledPress && event.detail && event.timeStamp - handledPress.time < 500 &&
      Math.hypot(event.clientX - handledPress.x, event.clientY - handledPress.y) < 3;
    if (!duplicate) activate(sceneTime(performance.now()), event.detail ? localPoint(event.clientX, event.clientY) : undefined);
    handledPress = undefined;
  }

  function onMove(event: PointerEvent) {
    if (event.pointerType === "touch" || !glyphs.length) return;
    const point = localPoint(event.clientX, event.clientY);
    if (event.pointerType === "mouse") {
      const index = glyphAt(point);
      target.toggleAttribute("data-ink-hover", index >= 0 && !gone[index] && !layers.has(index));
    }
    if (!ashMoves || reduced) return;
    const now = sceneTime(performance.now());
    const elapsed = wind ? now - wind.at : 0;
    const speed = wind && elapsed > 0 && elapsed < 180 ? Math.min(1000 / elapsed, 62) : 0;
    const vx = wind ? Math.max(-500, Math.min(500, (point.x - wind.x) * speed)) : 0;
    const vy = wind ? Math.max(-500, Math.min(500, (point.y - wind.y) * speed)) : 0;
    wind = { ...point, vx, vy, at: now };
  }

  function onLeave() {
    wind = undefined;
    target.removeAttribute("data-ink-hover");
  }

  const observer = new ResizeObserver(() => resize(canvas.clientWidth, canvas.clientHeight));
  observer.observe(canvas);
  observer.observe(credit);
  const stopTone = watchTone(target, next => {
    if (dark === next) return;
    dark = next;
    ramp = burnRamp(dark, reduced);
    for (const glyph of glyphs) recolor(glyph, dark);
    if (glyphs.length) redraw();
  });
  function ready() {
    if (stopped) return;
    fontReady = true;
    const { clientWidth, clientHeight } = canvas;
    resize(clientWidth, clientHeight);
    startHold();
  }
  void loadCinderFont().then(ready, ready);
  motion.addEventListener("change", changeMotion);
  if (reduced) stillFrame();
  target.addEventListener("keydown", onKey);
  target.addEventListener("click", onActivate);
  target.addEventListener("touchstart", onTouchStart, { passive: false });
  target.addEventListener("touchmove", onTouchMove, { passive: true });
  target.addEventListener("touchend", onTouchEnd);
  target.addEventListener("touchcancel", onTouchCancel);
  target.addEventListener("pointerdown", onPointerDown);
  target.addEventListener("pointermove", onMove);
  target.addEventListener("pointerleave", onLeave);

  return {
    setHeat(renderer?: HeatRenderer) {
      renderHeat = renderer;
      if (!stopped && glyphs.length) redraw();
    },
    open() {
      open = true;
      startHold();
    },
    stop() {
      stopped = true;
      loop.stop();
      observer.disconnect();
      stopTone();
      motion.removeEventListener("change", changeMotion);
      target.removeEventListener("keydown", onKey);
      target.removeEventListener("click", onActivate);
      target.removeEventListener("touchstart", onTouchStart);
      target.removeEventListener("touchmove", onTouchMove);
      target.removeEventListener("touchend", onTouchEnd);
      target.removeEventListener("touchcancel", onTouchCancel);
      target.removeEventListener("pointerdown", onPointerDown);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerleave", onLeave);
      target.removeAttribute("data-ink-hover");
      delete target.dataset.ready;
    },
  };
}
