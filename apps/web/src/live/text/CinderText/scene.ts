import { cascadeDelays, MOTION } from "@/live/kit/Stage/choreography";
import { DISPLAY_FONT, watchTone } from "@/live/kit/Stage/tone";
import { visibleLoop, type FrameRequest } from "@/live/kit/visibleLoop";
import { ashLayoutOffsets, createAsh, type Wind } from "./ash";
import { burnDuration, burnRamp, makeBurnField, type BurnOrigin } from "./burn";
import { emptyDamage, includeDamage, resetDamage } from "./damage";
import { addFront, EMPTY_MS, fuseFrameDelta, HOLD_MS, MAX_FRONTS, riseProgress, sparkDuration, sparkPoint, spreadTargets, type Front, type Spark } from "./fuse";
import { burnLayer, glyphLayout, nearestInk, paintBurn, rasterize, recolor, shedAsh, softenedInk, type BurnLayer, type Raster } from "./glyphs";
import type { HeatFrame, HeatRenderer, HeatFront } from "./gpuHeat";
import { hitGlyph, wrapInkOpacity } from "./layout";
import { QUOTE } from "./quote";
import { scorchBrush, scorchMarks, scorchOpacity, SCORCH_MS, type ScorchMark } from "./scorch";

const COUNT = QUOTE.replaceAll(" ", "").length;
const INK_DELAYS = cascadeDelays(COUNT, { staggerMs: 52 });
const INK_MS = INK_DELAYS[COUNT - 1]! + MOTION.enterMs;
const STILL_LETTER = 0;
const STILL_PROGRESS = 0.52;
const TOUCH_SLOP = 10;
const LETTER_RADIUS = 4;
const PUNCTUATION_RADIUS = 9;
const RASTER_QUIET_MS = 420;
const WRAP_FADE_MS = 96;
const MARK_NAMES: Record<string, string> = {
  ".": "the period", ",": "the comma", "'": "the apostrophe", "’": "the apostrophe", ";": "the semicolon",
  ":": "the colon", "!": "the exclamation mark", "?": "the question mark", "-": "the hyphen", "—": "the dash",
};

type QuoteLayout = ReturnType<typeof glyphLayout>;
type ReflowLayout = QuoteLayout & { ashOffsets: ReturnType<typeof ashLayoutOffsets> };
type Reflow = {
  width: number;
  height: number;
  frameAt: number;
  captionHeight: number;
  creditGap: number;
  mix: number;
  layout: ReflowLayout;
  alternate?: ReflowLayout;
};
type Ignition = { index: number; origin: BurnOrigin };
type InkHit = Ignition & { distance: number; layout?: QuoteLayout };

function emberBrush() {
  const canvas = document.createElement("canvas");
  const radius = 24;
  canvas.width = canvas.height = radius * 2;
  const ctx = canvas.getContext("2d")!;
  const halo = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius);
  halo.addColorStop(0, "#fff4d6");
  halo.addColorStop(0.22, "#ffb347");
  halo.addColorStop(0.48, "#e0561b88");
  halo.addColorStop(1, "#e0561b00");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

function wickPoint(glyph: Raster, origin = glyph.wick, point: BurnOrigin = { x: 0, y: 0 }): BurnOrigin {
  point.x = glyph.px + (glyph.ink.width - 1) * origin.x;
  point.y = glyph.py + (glyph.ink.height - 1) * origin.y;
  return point;
}

/** Where a spark leaves `from` and lands on `to`: the side it travels toward, and the entry on the side it arrives from. */
function sparkEnds(from: Raster, to: Raster, rightward: boolean, dpr: number, start: BurnOrigin, end: BurnOrigin) {
  start.x = (rightward ? from.right : from.left) * dpr;
  start.y = from.baseline * dpr;
  wickPoint(to, rightward ? to.wick : to.rightWick, end);
}

function localOrigin(glyph: Raster, x: number, y: number, dpr: number): BurnOrigin {
  return {
    x: Math.min(1, Math.max(0, (x * dpr - glyph.px) / (glyph.ink.width - 1))),
    y: Math.min(1, Math.max(0, (y * dpr - glyph.py) / (glyph.ink.height - 1))),
  };
}

export function startCinder(target: HTMLButtonElement, canvas: HTMLCanvasElement, credit: HTMLSpanElement, status: HTMLSpanElement) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ctx = context;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = motion.matches;
  const ash = createAsh();
  const gone = Array<boolean>(COUNT).fill(false);
  const scorching: ({ start: number; marks: ScorchMark[] } | undefined)[] = Array(COUNT);
  let scorchCount = 0;
  const soot = scorchBrush();
  const glow = emberBrush();
  const previous = emptyDamage();
  const damage = emptyDamage();
  const rises = new Float64Array(COUNT);
  const readyToLight = Array<boolean>(COUNT).fill(false);
  const emberPoint = { x: 0, y: 0 };
  const projectedEmber = { x: 0, y: 0 };
  const sparkFrom = { x: 0, y: 0 };
  const sparkTo = { x: 0, y: 0 };
  const sparkAt = { x: 0, y: 0 };
  const layers = new Map<number, BurnLayer>();
  let glyphs: Raster[] = [];
  const fronts: Front[] = [];
  const burning: (Front | undefined)[] = Array(COUNT);
  const heatFronts: HeatFront[] = [];
  const heatSlots: HeatFront[] = [];
  const heatFrame: HeatFrame = { glyphs, fronts: heatFronts, width: 0, height: 0, dpr: 1, dark: false, now: 0 };
  const sparks: Spark[] = [];
  const spread = Array<boolean>(COUNT).fill(false);
  const unlit = Array<boolean>(COUNT).fill(false);
  let lit = false;
  let size = { width: 0, height: 0 };
  let fontSize = 1;
  let wrapped = false;
  let reflow: Reflow | undefined;
  let pendingIgnition: Ignition | undefined;
  let creditHeight = 0;
  let measuredCaptionHeight = 0;
  let measuredCreditGap = 16;
  let creditLeft = 0;
  let sharpTimer: ReturnType<typeof setTimeout> | undefined;
  let sharpAfter = 0;
  let creditGap = 0;
  let dpr = 1;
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
  let now = 0;
  let resetFrame = true;
  let idleSince: number | undefined;
  let pageFrozen = false;
  let wind: Wind | undefined;
  let windInputAt = 0;
  let ashMoves = false;
  let renderHeat: HeatRenderer | undefined;

  function buildLayer(index: number, origin: BurnOrigin, duration: number) {
    const glyph = glyphs[index]!;
    const field = makeBurnField(glyph.ink.width, glyph.ink.height, glyph.pixels, origin, duration, seed + index * 179);
    const layer = burnLayer(glyph, field);
    layers.set(index, layer);
    return layer;
  }

  function glyphDuration(glyph: Raster) {
    return burnDuration(glyph.area, glyphs[STILL_LETTER]!.area);
  }

  function ignite(index: number, time: number, origin = glyphs[index]!.wick, progress = 0) {
    if (fronts.length >= MAX_FRONTS || gone[index] || layers.has(index)) return false;
    const duration = glyphDuration(glyphs[index]!);
    const start = time - progress * duration;
    const { field } = buildLayer(index, origin, duration);
    const glyph = glyphs[index]!;
    if (!scorching[index]) scorchCount++;
    scorching[index] = { start, marks: scorchMarks(glyph.pixels, glyph.ink.width, glyph.ink.height, field) };
    const front = { index, origin, start, duration, handoff: field.handoff };
    addFront(fronts, front);
    burning[index] = front;
    spread[index] = false;
    lit = true;
    holdUntil = Infinity;
    return true;
  }

  function reink(now: number) {
    gone.fill(false);
    lit = false;
    inkStart = now;
    emptyUntil = Infinity;
    holdUntil = now + INK_MS + HOLD_MS;
    seed = (seed + 0x9e3779b9) | 0;
  }

  function letterRise(index: number, now: number) {
    return riseProgress((now - inkStart - INK_DELAYS[index]!) / MOTION.enterMs);
  }

  function available(now: number) {
    for (let index = 0; index < COUNT; index++) {
      readyToLight[index] = !gone[index] && !layers.has(index) && letterRise(index, now) > 0;
    }
    return readyToLight;
  }

  function advance(now: number) {
    if (now >= emptyUntil) reink(now);
    let live = 0;
    for (let i = 0; i < fronts.length; i++) {
      const front = fronts[i]!;
      if (!spread[front.index] && now - front.start >= front.handoff) passFire(front.index, now);
      if (now - front.start < front.duration) {
        fronts[live++] = front;
        continue;
      }
      gone[front.index] = true;
      burning[front.index] = undefined;
      layers.delete(front.index);
    }
    fronts.length = live;

    if (pendingIgnition && fronts.length < MAX_FRONTS) {
      const { index, origin } = pendingIgnition;
      clearPendingIgnition();
      if (ignite(index, now, origin)) announce("Lit", index);
    }

    if (now >= holdUntil) {
      const next = available(now).indexOf(true);
      if (next >= 0) ignite(next, now);
    }
    let waiting = 0;
    for (let i = 0; i < sparks.length; i++) {
      const spark = sparks[i]!;
      if (gone[spark.to] || layers.has(spark.to)) continue;
      const landed = now >= spark.start + spark.duration && fronts.length < MAX_FRONTS && letterRise(spark.to, now) > 0;
      if (landed) {
        const to = glyphs[spark.to]!;
        ignite(spark.to, now, spark.to > spark.from ? to.wick : to.rightWick);
        continue;
      }
      sparks[waiting++] = spark;
    }
    sparks.length = waiting;
    if (!fronts.length && !sparks.length && lit && gone.every(Boolean) && !Number.isFinite(emptyUntil)) emptyUntil = now + EMPTY_MS;
  }

  function passFire(index: number, now: number) {
    spread[index] = true;
    for (let i = 0; i < COUNT; i++) unlit[i] = !gone[i] && !layers.has(i);
    const from = glyphs[index]!;
    for (const to of spreadTargets(index, unlit, sparks)) {
      sparks.push({ from: index, to, start: now, duration: sparkDuration(Math.abs(glyphs[to]!.x - from.x)) });
    }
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
    let count = 0;
    for (let i = 0; i < fronts.length; i++) {
      const front = fronts[i]!;
      if (rises[front.index] !== 1) continue;
      const glyph = glyphs[front.index]!;
      const { field } = layers.get(front.index)!;
      const elapsed = now - front.start;
      const slot = heatSlots[count] ?? (heatSlots[count] = { glyph, field, elapsed });
      slot.glyph = glyph;
      slot.field = field;
      slot.elapsed = elapsed;
      heatFronts[count++] = slot;
    }
    heatFronts.length = count;
    heatFrame.glyphs = glyphs;
    heatFrame.width = canvas.width;
    heatFrame.height = canvas.height;
    heatFrame.dpr = dpr;
    heatFrame.dark = dark;
    heatFrame.now = now;
    return renderHeat(heatFrame);
  }

  function drawEmber(x: number, y: number, opacity: number, radius: number) {
    ctx.globalAlpha = opacity;
    ctx.drawImage(glow, x - radius, y - radius, radius * 2, radius * 2);
    ctx.globalAlpha = 1;
  }

  function drawWick(point: BurnOrigin, elapsed: number, scale: number, strength = 1) {
    const t = Math.max(0, elapsed / 120);
    const falloff = (1 - t) ** 1.25;
    drawEmber(point.x, point.y - scale * (1 + t * 4), falloff * strength, (5.5 + 5 * (1 - falloff)) * scale);
  }

  function includeGlyph(glyph: Raster, pad: number) {
    includeDamage(damage, glyph.px - pad, glyph.py - pad,
      glyph.px + glyph.ink.width + pad, glyph.py + glyph.ink.height + pad);
  }

  function advanceEffects(now: number, delta: number) {
    if (delta) {
      for (const front of fronts) {
        const glyph = glyphs[front.index]!;
        const layer = layers.get(front.index)!;
        const elapsed = now - front.start;
        shedAsh(glyph, layer, elapsed, elapsed - delta, ash.shed, front.index, dpr);
      }
    }
    scorch(now, false);
    ashMoves = ash.advance(damage, dpr, now, delta, wind);
  }

  function draw(now: number, delta = 0, full = false) {
    resetDamage(damage);
    advanceEffects(now, delta);
    for (let i = 0; i < glyphs.length; i++) rises[i] = gone[i] ? 0 : letterRise(i, now);
    const heatOnGpu = sendHeat(now);

    for (let index = 0; index < glyphs.length; index++) {
      const glyph = glyphs[index]!;
      const layer = layers.get(index);
      const rise = rises[index]!;
      if (!rise || (!layer && rise === 1)) continue;
      if (layer) includeGlyph(glyph, (heatOnGpu?.has(glyph) ? 11 : 20) * dpr);
      else includeGlyph(glyph, Math.ceil(MOTION.riseBlur * dpr * 3) + MOTION.riseDistance * dpr + 2);
    }

    for (const spark of sparks) {
      placeSpark(spark);
      const pad = 5 * dpr;
      includeDamage(damage, sparkAt.x - pad, sparkAt.y - pad, sparkAt.x + pad, sparkAt.y + pad);
    }

    const left = full ? 0 : Math.max(0, Math.floor(Math.min(previous.left, damage.left)));
    const top = full ? 0 : Math.max(0, Math.floor(Math.min(previous.top, damage.top)));
    const right = full ? canvas.width : Math.min(canvas.width, Math.ceil(Math.max(previous.right, damage.right)));
    const bottom = full ? canvas.height : Math.min(canvas.height, Math.ceil(Math.max(previous.bottom, damage.bottom)));
    previous.left = damage.left;
    previous.top = damage.top;
    previous.right = damage.right;
    previous.bottom = damage.bottom;
    if (right <= left || bottom <= top) return;

    ctx.clearRect(left, top, right - left, bottom - top);
    scorch(now, true);
    for (let index = 0; index < glyphs.length; index++) {
      const rise = rises[index]!;
      if (!rise) continue;
      const glyph = glyphs[index]!;
      const layer = layers.get(index);
      if (!layer) {
        if (full || rise < 1) drawGlyph(glyph, glyph.ink, rise);
        else {
          const x = Math.max(left, glyph.px);
          const y = Math.max(top, glyph.py);
          const w = Math.min(right, glyph.px + glyph.ink.width) - x;
          const h = Math.min(bottom, glyph.py + glyph.ink.height) - y;
          if (w > 0 && h > 0) ctx.drawImage(glyph.ink, x - glyph.px, y - glyph.py, w, h, x, y, w, h);
        }
        continue;
      }
      const front = burning[index];
      const elapsed = front ? now - front.start : STILL_PROGRESS * glyphDuration(glyph);
      if (!heatOnGpu?.has(glyph)) drawBurn(glyph, layer, rise, elapsed, !front);
      if (front && elapsed < 120) {
        const point = wickPoint(glyph, front.origin, emberPoint);
        drawWick(point, elapsed, dpr);
      } else if (!front && reduced) {
        const point = wickPoint(glyph, glyph.wick, emberPoint);
        ash.paintStill(ctx, dpr, dark, point.x, point.y);
      }
    }
    for (const spark of sparks) {
      const t = placeSpark(spark);
      drawEmber(sparkAt.x, sparkAt.y, 0.74 + 0.22 * Math.sin(t * Math.PI), 4.4 * dpr);
    }
    if (ashMoves) ash.paint(ctx, dpr, dark);
  }

  function placeSpark(spark: Spark) {
    const t = Math.min(1, (now - spark.start) / spark.duration);
    sparkEnds(glyphs[spark.from]!, glyphs[spark.to]!, spark.to > spark.from, dpr, sparkFrom, sparkTo);
    sparkPoint(sparkFrom, sparkTo, t, sparkAt);
    return t;
  }

  function scorch(now: number, paint: boolean) {
    if (!scorchCount) return;
    const strength = dark ? 0.20 : 0.14;
    for (let index = 0; index < COUNT; index++) {
      const entry = scorching[index];
      if (!entry) continue;
      const elapsed = now - entry.start;
      const { marks } = entry;
      const glyph = glyphs[index]!;
      let live = false;
      for (let i = 0; i < marks.length; i++) {
        const mark = marks[i]!;
        const age = elapsed - mark.at;
        live ||= age < SCORCH_MS;
        const opacity = scorchOpacity(age);
        if (!opacity) continue;
        const x = glyph.px + mark.x * glyph.ink.width;
        const y = glyph.py + mark.y * glyph.ink.height;
        const radius = mark.radius * dpr;
        if (paint) {
          ctx.setTransform(1, mark.tilt * 0.28, mark.tilt * 0.37, 1, x, y);
          ctx.globalAlpha = opacity * strength;
          ctx.drawImage(soot, -radius, -radius * 0.77, 2 * radius, 1.54 * radius);
        } else {
          const pad = 1.22 * radius + 1;
          includeDamage(damage, x - pad, y - pad, x + pad, y + pad);
        }
      }
      if (!paint && !live) {
        scorching[index] = undefined;
        scorchCount--;
      }
    }
    if (paint) {
      ctx.resetTransform();
      ctx.globalAlpha = 1;
    }
  }

  function drawBurn(glyph: Raster, layer: BurnLayer, rise: number, elapsed: number, still: boolean) {
    const hot = paintBurn(glyph, layer, ramp, elapsed, still);
    if (hot) {
      ctx.globalAlpha = rise * (still ? 0.45 : 0.85);
      ctx.shadowBlur = 7 * dpr;
      ctx.shadowColor = dark ? "#f88930ed" : "#eea13bbf";
      ctx.shadowOffsetY = -3.4 * dpr;
      const y = glyph.py + MOTION.riseDistance * dpr * (1 - rise);
      const { left, top, right, bottom } = layer.haloDamage;
      const w = right - left;
      const h = bottom - top;
      const sx = glyph.ink.width / layer.halo.width;
      const sy = glyph.ink.height / layer.halo.height;
      ctx.drawImage(layer.halo, left, top, w, h, glyph.px + left * sx, y + top * sy, w * sx, h * sy);
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.globalAlpha = 1;
    }
    drawGlyph(glyph, layer.canvas, rise);
  }

  function moving() {
    return fronts.length > 0 || sparks.length > 0 || ashMoves || scorchCount > 0 || now < inkStart + INK_MS;
  }

  function settleIdle(stamp: number) {
    if (idleSince === undefined) return;
    const deadline = Math.min(holdUntil, emptyUntil);
    now = Math.min(deadline, now + Math.max(0, stamp - idleSince));
    idleSince = undefined;
  }

  function tick(stamp: number, elapsed: number): FrameRequest {
    if (!glyphs.length || pageFrozen || document.hidden) return;
    if (!open || reduced) return reflow && tickReflow(stamp, reflow, false, 0);
    const wasMoving = moving();
    const delta = resetFrame || idleSince !== undefined ? 0 : fuseFrameDelta(elapsed);
    settleIdle(stamp);
    now += delta;
    resetFrame = false;
    advance(now);
    const needsPaint = wasMoving || moving();
    const reflowWait = reflow ? tickReflow(stamp, reflow, needsPaint, delta) : undefined;
    if (!reflow && needsPaint) draw(now, delta);
    if (moving() || reflowWait === true) return true;
    const wait = Math.min(holdUntil, emptyUntil) - now;
    if (Number.isFinite(wait)) idleSince = stamp;
    const next = Math.min(wait, typeof reflowWait === "number" ? reflowWait : Infinity);
    if (Number.isFinite(next)) return Math.max(0, next);
  }

  const loop = visibleLoop(canvas, tick, {
    initiallyVisible: false,
    onVisibleChange(visible) {
      settleIdle(performance.now());
      resetFrame = true;
      wind = undefined;
      if (!visible) {
        clearTouch();
        finishReflow();
      }
    },
  });

  function syncPageActivity() {
    settleIdle(performance.now());
    resetFrame = true;
    wind = undefined;
    if (pageFrozen || document.hidden) {
      clearTouch();
      loop.sleep();
    } else {
      loop.wake();
    }
  }

  function freezePage() {
    pageFrozen = true;
    syncPageActivity();
  }

  function resumePage() {
    pageFrozen = false;
    syncPageActivity();
  }

  function redraw(full = false) {
    if (reflow) drawReflow(reflow, 0);
    else draw(now, 0, full);
    if (idleSince === undefined && !pageFrozen && !document.hidden) loop.wake();
  }

  function stillFrame() {
    clearPendingIgnition();
    fronts.length = 0;
    burning.fill(undefined);
    layers.clear();
    sparks.length = 0;
    lit = false;
    holdUntil = Infinity;
    emptyUntil = Infinity;
    inkStart = -Infinity;
    ash.clear();
    gone.fill(false);
    scorching.fill(undefined);
    scorchCount = 0;
    frozen = STILL_LETTER;
    if (glyphs.length) {
      const glyph = glyphs[frozen]!;
      buildLayer(frozen, glyph.wick, glyphDuration(glyph));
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
    finishReflow();
    settleIdle(performance.now());
    reduced = event.matches;
    ramp = burnRamp(dark, reduced);
    if (reduced) stillFrame();
    else if (glyphs.length) resumeFromStill(now);
    if (glyphs.length) redraw(true);
  }

  function setCredit(left: number, bottom: number) {
    creditLeft = left;
    credit.style.removeProperty("transform");
    target.style.setProperty("--cinder-left", `${left}px`);
    target.style.setProperty("--cinder-credit-top", `calc(${bottom}px + var(--space-2, 1rem))`);
  }

  function renderLayout(layout: ReflowLayout, opacity: number, scaleX: number, scaleY: number) {
    if (opacity <= 0) return;
    const scale = layout.fontSize / fontSize;
    if (scorchCount) {
      for (let index = 0; index < COUNT; index++) {
        const entry = scorching[index];
        if (!entry) continue;
        const glyph = glyphs[index]!;
        const place = layout.glyphs[index]!;
        for (const mark of entry.marks) {
          const strength = scorchOpacity(now - entry.start - mark.at);
          if (!strength) continue;
          const x = place.x + ((glyph.px + mark.x * glyph.ink.width) / dpr - glyph.x) * scale;
          const y = place.baseline + ((glyph.py + mark.y * glyph.ink.height) / dpr - glyph.baseline) * scale;
          const radius = mark.radius;
          ctx.setTransform(scaleX, mark.tilt * 0.28 * scaleY, mark.tilt * 0.37 * scaleX, scaleY, x * scaleX, y * scaleY);
          ctx.globalAlpha = strength * (dark ? 0.20 : 0.14) * opacity;
          ctx.drawImage(soot, -radius, -radius * 0.77, 2 * radius, 1.54 * radius);
        }
      }
    }
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    for (let index = 0; index < glyphs.length; index++) {
      if (gone[index]) continue;
      const glyph = glyphs[index]!;
      const place = layout.glyphs[index]!;
      const layer = layers.get(index);
      const front = burning[index];
      const rise = letterRise(index, now);
      if (!rise) continue;
      const source = layer?.canvas ?? glyph.ink;
      const x = place.x + (glyph.px / dpr - glyph.x) * scale;
      const y = place.baseline + (glyph.py / dpr - glyph.baseline) * scale + (1 - rise) * MOTION.riseDistance;
      if (layer && layer.haloDamage.left !== Infinity) {
        ctx.globalAlpha = opacity * rise * (front ? 0.85 : 0.45);
        const { left, top, right, bottom } = layer.haloDamage;
        const w = right - left;
        const h = bottom - top;
        const sx = source.width * scale / (layer.halo.width * dpr);
        const sy = source.height * scale / (layer.halo.height * dpr);
        ctx.drawImage(layer.halo, left, top, w, h, x + left * sx, y + top * sy, w * sx, h * sy);
      }
      ctx.globalAlpha = opacity * rise;
      ctx.drawImage(source, x, y, source.width * scale / dpr, source.height * scale / dpr);
    }
    ctx.globalAlpha = 1;
    renderEmbers(layout, opacity);
    if (ashMoves) ash.paint(ctx, dpr, dark, { offsets: layout.ashOffsets, x: scaleX, y: scaleY, opacity });
  }

  function projectEmber(layout: QuoteLayout, index: number, point: BurnOrigin, result: BurnOrigin) {
    const glyph = glyphs[index]!;
    const place = layout.glyphs[index]!;
    const scale = layout.fontSize / fontSize;
    result.x = place.x + (point.x / dpr - glyph.x) * scale;
    result.y = place.baseline + (point.y / dpr - glyph.baseline) * scale
      + (1 - letterRise(index, now)) * MOTION.riseDistance;
  }

  function renderEmbers(layout: QuoteLayout, opacity: number) {
    for (const front of fronts) {
      const elapsed = now - front.start;
      if (elapsed >= 120) continue;
      const glyph = glyphs[front.index]!;
      projectEmber(layout, front.index, wickPoint(glyph, front.origin, emberPoint), projectedEmber);
      drawWick(projectedEmber, elapsed, 1, opacity);
    }
    for (const spark of sparks) {
      sparkEnds(glyphs[spark.from]!, glyphs[spark.to]!, spark.to > spark.from, dpr, emberPoint, projectedEmber);
      projectEmber(layout, spark.from, emberPoint, sparkFrom);
      projectEmber(layout, spark.to, projectedEmber, sparkTo);
      const t = Math.min(1, (now - spark.start) / spark.duration);
      sparkPoint(sparkFrom, sparkTo, t, sparkAt);
      drawEmber(sparkAt.x, sparkAt.y, (0.74 + 0.22 * Math.sin(t * Math.PI)) * opacity, 4.4);
    }
  }

  function drawReflow(state: Reflow, delta: number) {
    resetDamage(damage);
    advanceEffects(now, delta);
    for (const front of fronts) {
      const layer = layers.get(front.index)!;
      paintBurn(glyphs[front.index]!, layer, ramp, now - front.start);
    }
    renderReflow(state);
  }

  function renderReflow(state: Reflow) {
    const { layout, alternate, mix, width, height } = state;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sx = canvas.width / width;
    const sy = canvas.height / height;
    if (alternate) renderLayout(alternate, wrapInkOpacity(mix, alternate.wrap), sx, sy);
    renderLayout(layout, wrapInkOpacity(mix, layout.wrap), sx, sy);
    ctx.resetTransform();
    const other = alternate ?? layout;
    const blend = layout.wrap ? mix : 1 - mix;
    const dx = other.left + (layout.left - other.left) * blend - creditLeft;
    const bottom = other.inkBottom + (layout.inkBottom - other.inkBottom) * blend;
    const top = `clamp(0px, calc(${bottom}px + var(--space-2, 1rem)), var(--cinder-credit-ceiling))`;
    credit.style.transform = `translate(${dx}px, calc(${top} - var(--cinder-credit-inset)))`;
    if (pendingIgnition) showQueued();
    if (touch && touch.index >= 0) {
      const [primary, alternate] = paintedLayouts(state);
      const original = alternate && alternate.wrap === touch.wrap && wrapInkOpacity(mix, alternate.wrap) > 0.02 ? alternate : primary;
      showTouch(touch.index, touch.origin!, original);
    }
  }

  function cancelSharpRaster() {
    clearTimeout(sharpTimer);
    sharpTimer = undefined;
  }

  function finishReflow() {
    cancelSharpRaster();
    if (!reflow) return;
    const { width, height } = reflow;
    reflow = undefined;
    resetFrame = true;
    resize(width, height, true);
  }

  function tickReflow(stamp: number, state: Reflow, needsPaint: boolean, delta: number): FrameRequest {
    const targetMix = Number(state.layout.wrap);
    if (state.mix !== targetMix) {
      const step = fuseFrameDelta(stamp - state.frameAt) / WRAP_FADE_MS;
      state.mix = targetMix ? Math.min(1, state.mix + step) : Math.max(0, state.mix - step);
      state.frameAt = stamp;
      needsPaint = true;
    }
    if (needsPaint) drawReflow(state, delta);
    if (state.mix !== targetMix) return true;
    const remaining = sharpAfter - stamp;
    if (remaining > 0) return remaining;
    sharpTimer ??= setTimeout(finishReflow, 0);
  }

  function measureReflow(width: number, height: number, wrap?: boolean): ReflowLayout {
    const layout = glyphLayout(ctx, width, height, measuredCaptionHeight, measuredCreditGap, wrap);
    return { ...layout, ashOffsets: ashLayoutOffsets(glyphs, layout.glyphs) };
  }

  function previewResize(width: number, height: number) {
    if (!fontReady || width < 1 || height < 1) return;
    if (!glyphs.length || reduced || !loop.visible || pageFrozen || document.hidden) {
      const finishing = Boolean(reflow);
      cancelSharpRaster();
      reflow = undefined;
      resize(width, height, finishing);
      return;
    }
    if (reflow?.width === width && reflow.height === height &&
      reflow.captionHeight === measuredCaptionHeight && reflow.creditGap === measuredCreditGap) return;
    if (!reflow && size.width === width && size.height === height) {
      resize(width, height);
      return;
    }

    const stamp = performance.now();
    const captionHeight = measuredCaptionHeight;
    const layout = measureReflow(width, height);
    const mix = reflow?.mix ?? Number(wrapped);
    if (!reflow) {
      settleIdle(stamp);
      heatFronts.length = 0;
      renderHeat?.(heatFrame);
    }
    reflow = {
      width, height, layout, mix, captionHeight, creditGap: measuredCreditGap,
      frameAt: reflow?.layout.wrap === layout.wrap ? reflow.frameAt : stamp,
      alternate: mix !== Number(layout.wrap) ? measureReflow(width, height, !layout.wrap) : undefined,
    };
    drawReflow(reflow, 0);
    sharpAfter = stamp + RASTER_QUIET_MS;
    cancelSharpRaster();
    loop.wake();
  }

  function resize(width: number, height: number, forceDraw = false) {
    if (!fontReady || width < 1 || height < 1) return;
    const dprNext = Math.max(1, Math.min(devicePixelRatio || 1, 2));
    const creditHeightNext = measuredCaptionHeight;
    const creditGapNext = measuredCreditGap;
    if (glyphs.length && size.width === width && size.height === height && dprNext === dpr &&
      creditHeightNext === creditHeight && creditGapNext === creditGap) {
      if (forceDraw) {
        credit.style.removeProperty("transform");
        redraw(true);
      }
      return;
    }
    creditHeight = creditHeightNext;
    creditGap = creditGapNext;
    const before = glyphs;
    size = { width, height };
    dpr = dprNext;
    wind = undefined;
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const layout = glyphLayout(ctx, size.width, size.height, creditHeight, creditGap);
    fontSize = layout.fontSize;
    wrapped = layout.wrap;
    glyphs = layout.glyphs.map(glyph => rasterize(glyph, fontSize, dpr, dark));
    if (before.length) ash.resize(before, glyphs);
    setCredit(layout.left, layout.inkBottom);
    if (pendingIgnition) showQueued();
    if (touch && touch.index >= 0) showTouch(touch.index, touch.origin!);
    target.dataset.ready = "";
    for (const front of fronts) buildLayer(front.index, front.origin, front.duration);
    if (frozen >= 0) {
      const glyph = glyphs[frozen]!;
      buildLayer(frozen, glyph.wick, glyphDuration(glyph));
    }
    redraw(true);
  }

  function startHold() {
    if (!open || !fontReady || reduced || lit || Number.isFinite(holdUntil)) return;
    holdUntil = now + HOLD_MS;
    if (!pageFrozen && !document.hidden) loop.wake();
  }

  function paintedLayouts(state: Reflow) {
    const { layout, alternate, mix } = state;
    return alternate && wrapInkOpacity(mix, alternate.wrap) > wrapInkOpacity(mix, layout.wrap)
      ? [alternate, layout] as const : [layout, alternate] as const;
  }

  function hitLayout(point: BurnOrigin, touchRadius: number, layout?: QuoteLayout): InkHit | undefined {
    const scale = layout ? layout.fontSize / fontSize : 1;
    let best: InkHit | undefined;
    let ambiguous = false;
    for (let index = glyphs.length - 1; index >= 0; index--) {
      if (gone[index]) continue;
      const rise = letterRise(index, now);
      if (!rise) continue;
      const glyph = glyphs[index]!;
      const place = layout?.glyphs[index] ?? glyph;
      const x = (glyph.x + (point.x - place.x) / scale) * dpr;
      const y = (glyph.baseline + (point.y - place.baseline - (1 - rise) * MOTION.riseDistance) / scale) * dpr;
      const punctuation = !/[\p{L}\p{N}]/u.test(glyph.letter);
      const radius = touchRadius * (punctuation ? PUNCTUATION_RADIUS : LETTER_RADIUS) / scale * dpr;
      const burn = reduced || reflow ? layers.get(index)?.image : undefined;
      const hit = nearestInk(glyph, x, y, radius, burn);
      if (!hit) continue;
      const distance = Math.sqrt(hit.distance) * scale / dpr;
      if (distance === 0) return { index, origin: hit, layout, distance };
      if (!canSelect(index)) continue;
      const tie = best !== undefined && Math.abs(best.distance - distance) < 0.6 * touchRadius;
      if (!best || distance < best.distance) {
        best = { index, origin: hit, layout, distance };
        ambiguous = tie;
      } else if (tie) ambiguous = true;
    }
    if (!ambiguous) return best;
  }

  function selectAt(clientX: number, clientY: number, touchInput = false): InkHit | undefined {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const width = reflow?.width ?? size.width;
    const height = reflow?.height ?? size.height;
    const point = { x: (clientX - box.left) * width / box.width, y: (clientY - box.top) * height / box.height };
    const touchRadius = touchInput ? width / box.width : 0;
    const [primary, alternate] = reflow ? paintedLayouts(reflow) : [undefined, undefined];
    const first = hitLayout(point, touchRadius, primary);
    if (first?.distance === 0) return first;
    const other = alternate && reflow && wrapInkOpacity(reflow.mix, alternate.wrap) > 0.02
      ? hitLayout(point, touchRadius, alternate) : undefined;
    if (other && (!first || other.distance < first.distance)) return other;
    if (first || touchInput) return first;
    const index = hitGlyph(primary?.glyphs ?? glyphs, point.x, point.y);
    const glyph = glyphs[index];
    if (!glyph) return;
    const place = primary?.glyphs[index] ?? glyph;
    const scale = primary ? primary.fontSize / fontSize : 1;
    return { index, layout: primary, distance: 0, origin: localOrigin(glyph,
      glyph.x + (point.x - place.x) / scale,
      glyph.baseline + (point.y - place.baseline - (1 - letterRise(index, now)) * MOTION.riseDistance) / scale, dpr) };
  }

  function canSelect(index: number) {
    return gone[index] === false && (reduced || (!layers.has(index) && letterRise(index, now) > 0));
  }

  function announce(verb: string, index: number) {
    const glyph = glyphs[index]!.letter;
    const name = MARK_NAMES[glyph] ?? glyph;
    status.textContent = `${verb} ${name}.`;
  }

  function showQueued() {
    if (!pendingIgnition) return;
    const { index, origin } = pendingIgnition;
    const layout = reflow ? paintedLayouts(reflow)[0] : undefined;
    const point = wickPoint(glyphs[index]!, origin, emberPoint);
    if (layout) projectEmber(layout, index, point, point);
    else {
      point.x /= dpr;
      point.y /= dpr;
    }
    target.style.setProperty("--cinder-queued-x", `${point.x}px`);
    target.style.setProperty("--cinder-queued-y", `${point.y}px`);
    target.setAttribute("data-queued-ember", "");
  }

  function clearPendingIgnition() {
    pendingIgnition = undefined;
    target.removeAttribute("data-queued-ember");
  }

  function activate(index?: number, origin?: BurnOrigin) {
    if (!glyphs.length) return;
    if (gone.every(Boolean)) {
      settleIdle(performance.now());
      if (reduced) stillFrame();
      else reink(now);
      status.textContent = "Quote restored.";
      redraw(true);
      return;
    }
    const next = index ?? (reduced ? gone.indexOf(false) : available(now).indexOf(true));
    if (!canSelect(next)) return;
    settleIdle(performance.now());
    if (reduced) {
      gone[next] = true;
      announce("Removed", next);
      if (next === frozen) {
        layers.delete(next);
        frozen = -1;
      }
      redraw(true);
      return;
    }
    if (fronts.length >= MAX_FRONTS) {
      pendingIgnition = { index: next, origin: origin ?? glyphs[next]!.wick };
      showQueued();
      announce("Queued", next);
    } else if (ignite(next, now, origin)) {
      announce("Lit", next);
      redraw();
    }
  }

  function localPoint(clientX: number, clientY: number) {
    const box = canvas.getBoundingClientRect();
    return { x: (clientX - box.left) * size.width / box.width, y: (clientY - box.top) * size.height / box.height };
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) activate();
  }

  let touch: { start: Touch; index: number; origin?: BurnOrigin; wrap?: boolean } | undefined;
  let handledPress = false;

  function activateAt(x: number, y: number) {
    const hit = selectAt(x, y);
    activate(hit?.index ?? -1, hit?.origin);
  }

  function onPointerDown(event: PointerEvent) {
    if (event.pointerType === "touch") return;
    handledPress = event.button === 0;
    if (handledPress) activateAt(event.clientX, event.clientY);
  }

  function onTouchStart(event: TouchEvent) {
    clearTouch();
    handledPress = true;
    const start = event.touches.length === 1 ? event.touches[0] : undefined;
    if (!start || !glyphs.length) return;
    if (gone.every(Boolean)) {
      touch = { start, index: -1 };
      return;
    }
    const hit = selectAt(start.clientX, start.clientY, true);
    if (!hit || !canSelect(hit.index)) return;
    const { index, origin, layout } = hit;
    touch = { start, index, origin, wrap: layout?.wrap ?? wrapped };
    showTouch(index, origin, layout);
  }

  function showTouch(index: number, origin: BurnOrigin, layout?: QuoteLayout) {
    const contact = wickPoint(glyphs[index]!, origin, emberPoint);
    if (layout) projectEmber(layout, index, contact, contact);
    else {
      contact.x /= dpr;
      contact.y /= dpr;
    }
    target.style.setProperty("--cinder-touch-x", `${contact.x}px`);
    target.style.setProperty("--cinder-touch-y", `${contact.y}px`);
    target.setAttribute("data-touch-ember", "");
  }

  function withinTouchSlop(start: Touch, current: Touch) {
    return current.identifier === start.identifier &&
      Math.hypot(current.clientX - start.clientX, current.clientY - start.clientY) <= TOUCH_SLOP;
  }

  function onTouchMove(event: TouchEvent) {
    if (!touch) return;
    const point = event.touches.length === 1 ? event.touches[0] : undefined;
    if (!point || !withinTouchSlop(touch.start, point)) clearTouch();
  }

  function onTouchEnd(event: TouchEvent) {
    const gesture = touch;
    clearTouch();
    handledPress = true;
    if (!gesture) return;
    for (const end of Array.from(event.changedTouches)) {
      if (!withinTouchSlop(gesture.start, end)) continue;
      if (gesture.index >= 0 && !canSelect(gesture.index)) return;
      activate(gesture.index, gesture.origin);
      return;
    }
  }

  function clearTouch() {
    touch = undefined;
    target.removeAttribute("data-touch-ember");
  }

  function onActivate(event: MouseEvent) {
    if (event.detail === 0) {
      activate();
      return;
    }
    const duplicate = handledPress;
    handledPress = false;
    if (!duplicate) activateAt(event.clientX, event.clientY);
  }

  function onMove(event: PointerEvent) {
    if (event.pointerType === "touch" || !glyphs.length) return;
    const point = localPoint(event.clientX, event.clientY);
    if (event.pointerType === "mouse") {
      const hit = selectAt(event.clientX, event.clientY);
      target.toggleAttribute("data-ink-hover", Boolean(hit && canSelect(hit.index)));
    }
    if (!ashMoves || reduced) return;
    const elapsed = wind ? event.timeStamp - windInputAt : 0;
    const speed = wind && elapsed > 0 && elapsed < 180 ? Math.min(1000 / elapsed, 62) : 0;
    const vx = wind ? Math.max(-500, Math.min(500, (point.x - wind.x) * speed)) : 0;
    const vy = wind ? Math.max(-500, Math.min(500, (point.y - wind.y) * speed)) : 0;
    wind = { ...point, vx, vy, at: now };
    windInputAt = event.timeStamp;
  }

  function onLeave() {
    wind = undefined;
    target.removeAttribute("data-ink-hover");
  }

  function measureCredit(height: number) {
    measuredCaptionHeight = Math.round(height);
    target.style.setProperty("--cinder-credit-height", `${measuredCaptionHeight}px`);
    const token = getComputedStyle(target).getPropertyValue("--space-2");
    measuredCreditGap = Number.parseFloat(token) || Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  }

  let measuredWidth = 0;
  let measuredHeight = 0;
  const observer = new ResizeObserver(entries => {
    for (const entry of entries) {
      if (entry.target === credit) {
        measureCredit(entry.contentRect.height);
      } else {
        measuredWidth = Math.round(entry.contentRect.width);
        measuredHeight = Math.round(entry.contentRect.height);
      }
    }
    previewResize(measuredWidth, measuredHeight);
  });
  observer.observe(target);
  observer.observe(credit);
  const stopTone = watchTone(target, next => {
    if (dark === next) return;
    dark = next;
    ramp = burnRamp(dark, reduced);
    for (const glyph of glyphs) recolor(glyph, dark);
    if (glyphs.length) redraw(true);
  });
  function ready() {
    if (stopped) return;
    fontReady = true;
    measureCredit(credit.offsetHeight);
    measuredWidth = target.clientWidth;
    measuredHeight = target.clientHeight;
    previewResize(measuredWidth, measuredHeight);
    startHold();
  }
  void document.fonts.load(`100px ${DISPLAY_FONT}`, QUOTE).then(ready, ready);
  motion.addEventListener("change", changeMotion);
  document.addEventListener("visibilitychange", syncPageActivity);
  document.addEventListener("freeze", freezePage);
  document.addEventListener("resume", resumePage);
  if (reduced) stillFrame();
  target.addEventListener("keydown", onKey);
  target.addEventListener("click", onActivate);
  target.addEventListener("touchstart", onTouchStart, { passive: false });
  target.addEventListener("touchmove", onTouchMove, { passive: true });
  target.addEventListener("touchend", onTouchEnd);
  target.addEventListener("touchcancel", clearTouch);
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
      cancelSharpRaster();
      observer.disconnect();
      stopTone();
      motion.removeEventListener("change", changeMotion);
      document.removeEventListener("visibilitychange", syncPageActivity);
      document.removeEventListener("freeze", freezePage);
      document.removeEventListener("resume", resumePage);
      target.removeEventListener("keydown", onKey);
      target.removeEventListener("click", onActivate);
      target.removeEventListener("touchstart", onTouchStart);
      target.removeEventListener("touchmove", onTouchMove);
      target.removeEventListener("touchend", onTouchEnd);
      target.removeEventListener("touchcancel", clearTouch);
      target.removeEventListener("pointerdown", onPointerDown);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerleave", onLeave);
      clearTouch();
      target.removeAttribute("data-ink-hover");
      clearPendingIgnition();
      delete target.dataset.ready;
    },
  };
}
