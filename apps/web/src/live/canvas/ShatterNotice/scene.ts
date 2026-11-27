import { visibleLoop } from "@/live/kit/visibleLoop";
import { crackPose, HOLD_MS, launchShard, MAX_SHARDS, shardEdgeOpacity, shardPose } from "./shards";
import { hasDrawingMethods, tryDrawablePaint, type DrawableCanvas, type DrawableContext } from "./support";
import { fractureCells, fractureEdges, seededRandom, SHARDS_PER_BREAK, type Point, type Size } from "./voronoi";

type Rect = Point & Size;
type Crack = {
  edges: ReturnType<typeof fractureEdges>;
  rect: Rect;
  radius: number;
  started: number;
  released: number | null;
};

function pixelBounds(rect: Rect, scale: Point): Rect {
  const x = Math.floor(rect.x * scale.x);
  const y = Math.floor(rect.y * scale.y);
  return {
    x,
    y,
    width: Math.ceil((rect.x + rect.width) * scale.x) - x,
    height: Math.ceil((rect.y + rect.height) * scale.y) - y,
  };
}

type NoticeRaster = { canvas: HTMLCanvasElement; origin: Point };

function bakeShards(snapshot: NoticeRaster, rect: Rect, impact: Point, seed: number, fallDistance: number, scale: Point) {
  const random = seededRandom(seed + 1);
  const atlas = document.createElement("canvas");
  atlas.width = snapshot.canvas.width;
  let left = 0;
  let top = 0;
  let rowHeight = 0;

  const pieces = fractureCells(rect, impact, seed).map(({ vertices }) => {
    const x = Math.min(...vertices.map(point => point.x));
    const y = Math.min(...vertices.map(point => point.y));
    const width = Math.max(...vertices.map(point => point.x)) - x;
    const height = Math.max(...vertices.map(point => point.y)) - y;
    const pixels = pixelBounds({ x: rect.x + x, y: rect.y + y, width, height }, scale);
    const drawWidth = pixels.width / scale.x;
    const drawHeight = pixels.height / scale.y;
    const center = {
      x: pixels.x / scale.x - rect.x + drawWidth / 2,
      y: pixels.y / scale.y - rect.y + drawHeight / 2,
    };
    if (left + pixels.width > atlas.width) {
      left = 0;
      top += rowHeight + 1;
      rowHeight = 0;
    }
    const source = { ...pixels, x: left, y: top };
    left += pixels.width + 1;
    rowHeight = Math.max(rowHeight, pixels.height);

    const shard = {
      source,
      center,
      width: drawWidth,
      height: drawHeight,
      trajectory: launchShard(center, impact, fallDistance - center.y + Math.hypot(width, height) / 2, random),
    };
    return { shard, vertices, pixels };
  });

  atlas.height = top + rowHeight;
  const ctx = atlas.getContext("2d")!;
  const density = Math.min(scale.x, scale.y);
  for (const { shard: { source }, vertices, pixels } of pieces) {
    const offsetX = source.x - pixels.x;
    const offsetY = source.y - pixels.y;
    const path = new Path2D();
    for (const [index, point] of vertices.entries()) {
      const x = (rect.x + point.x) * scale.x + offsetX;
      const y = (rect.y + point.y) * scale.y + offsetY;
      if (index === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    ctx.save();
    ctx.clip(path);
    ctx.drawImage(snapshot.canvas, snapshot.origin.x + offsetX, snapshot.origin.y + offsetY);
    ctx.globalCompositeOperation = "source-atop";
    ctx.lineWidth = 2 * density;
    ctx.strokeStyle = "rgba(71, 111, 127, 0.44)";
    ctx.stroke(path);
    ctx.lineWidth = density;
    ctx.strokeStyle = "rgba(228, 249, 255, 0.48)";
    ctx.stroke(path);
    ctx.restore();
  }

  return { atlas, shards: pieces.map(piece => piece.shard) };
}

type Shard = ReturnType<typeof bakeShards>["shards"][number];

type Batch = {
  started: number;
  offset: Point;
  atlas: HTMLCanvasElement;
  shards: Shard[];
};

const OUTGOING_FADE_MS = 120;
const CAPTURE_DEADLINE_MS = 250;

type BreakRequest = {
  sheet: HTMLElement;
  panel: HTMLElement;
  point: Point | HTMLButtonElement;
  seed: number;
  requestedAt: number;
};

type QueuedBurst = {
  sheet: HTMLElement;
  batch: Batch;
  crack: Crack;
};

export function attachScene(
  node: HTMLCanvasElement,
  onSupport: (supported: boolean) => void,
  cancelHold: () => void,
  onCaptured: (seed: number) => void,
) {
  const context = node.getContext("2d");
  if (!hasDrawingMethods(node, context)) {
    onSupport(false);
    return;
  }

  const canvas = node as DrawableCanvas;
  const ctx = context as DrawableContext;
  let drawing = canvas.firstElementChild as HTMLElement;
  let stage: Size = { width: 0, height: 0 };
  let measuredStage = stage;
  let sheet: Size = { width: 0, height: 0 };
  let cracks: Crack[] = [];
  let batches: Batch[] = [];
  const requests: BreakRequest[] = [];
  const queued: QueuedBurst[] = [];
  let plan: ReturnType<typeof outgoingPlan> | undefined;
  let scale: Point = { x: 1, y: 1 };
  let decided = false;
  let enabled = true;
  let hideNotice = false;
  let noticeFadeFrom: number | undefined;
  let probeTimeout: ReturnType<typeof setTimeout> | undefined;

  function report(supported: boolean) {
    clearTimeout(probeTimeout);
    enabled = supported;
    decided = true;
    if (!supported) stop();
    onSupport(supported);
  }

  function drawCrack(crack: Crack, now: number) {
    const { growth, opacity } = crackPose(crack.started, crack.released, now);
    ctx.save();
    ctx.translate(crack.rect.x, crack.rect.y);
    ctx.beginPath();
    ctx.roundRect(0, 0, crack.rect.width, crack.rect.height, 8);
    ctx.clip();
    ctx.globalAlpha = opacity;
    ctx.beginPath();
    for (const { from, to, distance } of crack.edges) {
      const reach = growth * crack.radius - distance;
      if (reach <= 0) continue;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const t = Math.min(1, reach / length);
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
    }
    ctx.strokeStyle = "rgba(70, 105, 119, 0.78)";
    ctx.lineWidth = 0.95;
    ctx.stroke();
    ctx.translate(0.5, 0.5);
    ctx.strokeStyle = "rgba(212, 245, 249, 0.45)";
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.restore();
  }

  function placeShard(shard: Shard, origin: Point, seconds: number) {
    const { x, y, angle, scaleX, opacity } = shardPose(shard.trajectory, seconds);
    const left = origin.x + shard.center.x + x;
    const top = origin.y + shard.center.y + y;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const bottom = top + (Math.abs(sin * scaleX) * shard.width + Math.abs(cos) * shard.height) / 2;
    const halfWidth = (Math.abs(cos * scaleX) * shard.width + Math.abs(sin) * shard.height) / 2;
    const sideClearance = Math.min(left, stage.width - left) - halfWidth;
    const alpha = opacity * shardEdgeOpacity(stage.height - bottom, sideClearance);
    return { left, top, cos, sin, scaleX, alpha };
  }

  function batchOrigin(offset: Point): Point {
    return { x: stage.width / 2 + offset.x, y: stage.height / 2 + offset.y };
  }

  function outgoingPlan(now: number) {
    const outgoing = batches.flatMap(({ started, offset, shards }) => {
      const origin = batchOrigin(offset);
      const seconds = (now - started) / 1000;
      return shards.map(shard => ({ shard, alpha: placeShard(shard, origin, seconds).alpha }));
    });
    outgoing.sort((a, b) => b.alpha - a.alpha);
    const overflow = outgoing.slice(MAX_SHARDS - SHARDS_PER_BREAK);
    return {
      requestedAt: now,
      delay: overflow.some(piece => piece.alpha > 0) ? OUTGOING_FADE_MS : 0,
      fading: new Set(overflow.map(piece => piece.shard)),
    };
  }

  function capture(request: BreakRequest, now: number) {
    const { sheet: source, panel, point, seed } = request;
    clear();
    const size = source === drawing ? sheet : sheetSize(source);
    if (!size.width || !size.height || !tryDrawablePaint(() => drawSheet(source, size))) return false;

    const rect = panelRect(panel);
    if (!rect.width || !rect.height) return false;
    const impact = pointInPanel(panel, rect, point instanceof HTMLButtonElement ? center(point) : point);
    const raster = snapshot(rect);
    if (source !== drawing) canvas.clearElementGeometry?.(source);
    queued.push({
      sheet: source,
      batch: {
        started: now,
        offset: { x: rect.x - stage.width / 2, y: rect.y - stage.height / 2 },
        ...bakeShards(raster, rect, impact, seed, stage.height - rect.y, scale),
      },
      crack: {
        edges: fractureEdges(rect, impact, seed),
        rect,
        radius: Math.hypot(rect.width, rect.height),
        started: now - HOLD_MS,
        released: null,
      },
    });
    onCaptured(seed);
    return true;
  }

  function launch(now: number) {
    const next = queued[0];
    if (!next) return;
    if (!plan) {
      plan = outgoingPlan(now);
      if (plan.delay && next.sheet === drawing) cracks = [next.crack];
    }
    const { requestedAt, delay, fading } = plan;

    if (now < requestedAt + delay) return;
    for (const batch of batches) {
      const origin = batchOrigin(batch.offset);
      const seconds = (now - batch.started) / 1000;
      batch.shards = batch.shards.filter(shard => !fading.has(shard) && placeShard(shard, origin, seconds).alpha > 0);
    }
    batches = batches.filter(batch => batch.shards.length > 0);
    batches.push({ ...next.batch, started: now });
    queued.shift();
    plan = undefined;
    if (next.sheet === drawing) {
      cracks = [];
      hideNotice = true;
      canvas.clearElementGeometry?.(next.sheet);
    }
  }

  function drawShards(now: number) {
    const outgoingOpacity = plan ? Math.max(0, 1 - (now - plan.requestedAt) / OUTGOING_FADE_MS) : 1;
    for (const { started, offset, atlas, shards } of batches) {
      const origin = batchOrigin(offset);
      const seconds = (now - started) / 1000;
      for (const shard of shards) {
        const { left, top, cos, sin, scaleX, alpha } = placeShard(shard, origin, seconds);
        if (alpha === 0) continue;
        ctx.save();
        ctx.transform(cos * scaleX, sin * scaleX, -sin, cos, left, top);
        ctx.globalAlpha = plan?.fading.has(shard) ? alpha * outgoingOpacity : alpha;
        const { x, y, width, height } = shard.source;
        ctx.drawImage(atlas, x, y, width, height, -shard.width / 2, -shard.height / 2, shard.width, shard.height);
        ctx.restore();
      }
    }
  }

  function clear() {
    ctx.setTransform(scale.x, 0, 0, scale.y, 0, 0);
    ctx.clearRect(0, 0, stage.width, stage.height);
  }

  function sheetSize(element: HTMLElement): Size {
    const style = getComputedStyle(element);
    return { width: parseFloat(style.width), height: parseFloat(style.height) };
  }

  function drawSheet(element: HTMLElement, { width, height }: Size) {
    ctx.drawElementImage(element, (stage.width - width) / 2, (stage.height - height) / 2, width, height);
  }

  function paint(now: number) {
    if (!enabled || !measuredStage.width || !measuredStage.height || !sheet.height) return;
    stage = measuredStage;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(stage.width * dpr));
    const height = Math.max(1, Math.round(stage.height * dpr));
    scale = { x: width / stage.width, y: height / stage.height };
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;

    while (requests[0]) {
      const request = requests[0];
      const captured = capture(request, now);
      if (!captured && now - request.requestedAt < CAPTURE_DEADLINE_MS) break;
      requests.shift();
      if (!captured) abandon(request, now);
    }
    launch(now);
    clear();
    drawShards(now);
    const noticeOpacity = noticeFadeFrom === undefined ? 1 : Math.max(0, 1 - (now - noticeFadeFrom) / OUTGOING_FADE_MS);
    if (noticeOpacity === 0) hideNotice = true;
    if (!hideNotice) {
      ctx.globalAlpha = noticeOpacity;
      const painted = tryDrawablePaint(() => drawSheet(drawing, sheet));
      ctx.globalAlpha = 1;
      if (!decided) report(painted);
      if (painted) for (const crack of cracks) drawCrack(crack, now);
      else if (enabled) canvas.requestPaint();
    }
  }

  function abandon(request: BreakRequest, now: number) {
    onCaptured(request.seed);
    if (request.sheet !== drawing) canvas.clearElementGeometry?.(request.sheet);
    else noticeFadeFrom ??= now;
  }

  function animating(now: number) {
    if (requests.length > 0 || queued.length > 0 || batches.length > 0) return true;
    if (noticeFadeFrom !== undefined && !hideNotice) return true;
    return cracks.some(crack => crack.released !== null || now - crack.started < HOLD_MS);
  }

  const loop = visibleLoop(canvas, now => {
    batches = batches.filter(batch => batch.shards.some(shard => now - batch.started < shard.trajectory.lifetime * 1000));
    cracks = cracks.filter(crack => crackPose(crack.started, crack.released, now).opacity > 0);
    canvas.requestPaint();
    return animating(now);
  }, {
    onVisibleChange(visible) {
      if (!visible) {
        if (cracks.length > 0) cancelHold();
        cracks = [];
        batches = [];
        if (requests.some(request => request.sheet === drawing) || queued.some(burst => burst.sheet === drawing)) hideNotice = true;
        clearBreaks();
        loop.sleep();
        canvas.requestPaint();
      } else {
        canvas.requestPaint();
      }
    },
  });
  loop.sleep();

  const resize = new ResizeObserver(entries => {
    if (cracks.length > 0) {
      cancelHold();
      cracks = [];
    }
    for (const { target, contentRect, borderBoxSize } of entries) {
      if (target === canvas) measuredStage = { width: contentRect.width, height: contentRect.height };
      else if (target === drawing) {
        const box = borderBoxSize[0];
        if (box) sheet = { width: box.inlineSize, height: box.blockSize };
      }
    }

    canvas.requestPaint();
  });
  resize.observe(canvas);
  resize.observe(drawing);

  const visibility = new IntersectionObserver(entries => {
    if (!decided && entries.some(entry => entry.isIntersecting)) {
      canvas.requestPaint();
      probeTimeout = setTimeout(() => {
        if (!decided) report(false);
      }, 300);
    } else {
      clearTimeout(probeTimeout);
    }
  });
  visibility.observe(canvas);
  let lastPaintFrame: number | null = null;
  canvas.onpaint = () => {
    const frame = document.timeline.currentTime;
    if (typeof frame === "number") {
      if (frame === lastPaintFrame) return;
      lastPaintFrame = frame;
    }
    paint(performance.now());
  };
  canvas.requestPaint();

  function panelRect(panel: HTMLElement): Rect {
    const box = panel.getBoundingClientRect();
    const area = canvas.getBoundingClientRect();
    const sx = stage.width / area.width;
    const sy = stage.height / area.height;
    return { x: (box.left - area.left) * sx, y: (box.top - area.top) * sy, width: box.width * sx, height: box.height * sy };
  }

  function pointInPanel(panel: HTMLElement, rect: Rect, point: Point): Point {
    const box = panel.getBoundingClientRect();
    return {
      x: Math.min(rect.width, Math.max(0, (point.x - box.left) * rect.width / box.width)),
      y: Math.min(rect.height, Math.max(0, (point.y - box.top) * rect.height / box.height)),
    };
  }

  function center(element: HTMLElement): Point {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }

  function snapshot(rect: Rect): NoticeRaster {
    const pixels = pixelBounds(rect, scale);
    const raster = document.createElement("canvas");
    raster.width = pixels.width;
    raster.height = pixels.height;

    const dest = raster.getContext("2d")!;
    dest.drawImage(canvas, pixels.x, pixels.y, pixels.width, pixels.height, 0, 0, pixels.width, pixels.height);
    return { canvas: raster, origin: { x: pixels.x, y: pixels.y } };
  }

  function clearBreaks() {
    for (const { seed } of requests) onCaptured(seed);
    requests.length = 0;
    queued.length = 0;
    plan = undefined;
  }

  function stop() {
    clearTimeout(probeTimeout);
    visibility.disconnect();
    resize.disconnect();
    loop.stop();
    canvas.onpaint = null;
  }

  return {
    hold(panel: HTMLElement, point: Point | HTMLButtonElement, seed: number) {
      if (!enabled || !decided) return;
      const rect = panelRect(panel);
      const impact = pointInPanel(panel, rect, point instanceof HTMLButtonElement ? center(point) : point);
      cracks = [...cracks.slice(-1), {
        edges: fractureEdges(rect, impact, seed),
        rect,
        radius: Math.hypot(Math.max(impact.x, rect.width - impact.x), Math.max(impact.y, rect.height - impact.y)),
        started: performance.now(),
        released: null,
      }];
      loop.wake();
    },
    release() {
      const crack = cracks.at(-1);
      if (crack?.released !== null) return;
      crack.released = performance.now();
      loop.wake();
    },
    break(panel: HTMLElement, point: Point | HTMLButtonElement, seed: number) {
      if (!enabled || !decided || panel.parentElement !== drawing) return;
      const delay = requests.length || queued.length ? OUTGOING_FADE_MS : outgoingPlan(performance.now()).delay;
      requests.push({ sheet: drawing, panel, point, seed, requestedAt: performance.now() });
      cracks = [];
      canvas.requestPaint();
      loop.wake();
      return delay;
    },
    show(next: HTMLElement) {
      if (drawing !== next) {
        resize.unobserve(drawing);
        canvas.clearElementGeometry?.(drawing);
        drawing = next;
        resize.observe(drawing);
      }
      sheet = sheetSize(drawing);
      hideNotice = false;
      noticeFadeFrom = undefined;
      cracks = [];
      canvas.requestPaint();
    },
    settle() {
      cracks = [];
      batches = [];
      clearBreaks();
      loop.sleep();
      canvas.requestPaint();
    },
    stop,
  };
}
