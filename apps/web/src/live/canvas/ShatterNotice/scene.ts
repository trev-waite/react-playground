import { visibleLoop } from "@/live/kit/visibleLoop";
import { crackPose, launchShard, MAX_SHARDS, shardEdgeOpacity, shardPose } from "./shards";
import { hasDrawingMethods, tryDrawablePaint, type DrawableCanvas, type DrawableContext } from "./support";
import { fractureCells, fractureEdges, seededRandom, type Point, type Size } from "./voronoi";

type Rect = Point & Size;
type Crack = {
  edges: ReturnType<typeof fractureEdges>;
  rect: Rect;
  radius: number;
  started: number;
  released: number | null;
};

function bakeShards(snapshot: HTMLCanvasElement, rect: Rect, impact: Point, seed: number, fallDistance: number) {
  const random = seededRandom(seed + 1);
  const scaleX = snapshot.width / rect.width;
  const scaleY = snapshot.height / rect.height;

  return fractureCells(rect, impact, seed).map(({ vertices }) => {
    const left = Math.min(...vertices.map(p => p.x));
    const top = Math.min(...vertices.map(p => p.y));
    const width = Math.max(...vertices.map(p => p.x)) - left;
    const height = Math.max(...vertices.map(p => p.y)) - top;
    const center = { x: left + width / 2, y: top + height / 2 };
    const tile = document.createElement("canvas");
    tile.width = Math.max(1, Math.ceil(width * scaleX));
    tile.height = Math.max(1, Math.ceil(height * scaleY));
    const ctx = tile.getContext("2d")!;
    ctx.setTransform(scaleX, 0, 0, scaleY, -left * scaleX, -top * scaleY);

    const path = new Path2D();
    path.moveTo(vertices[0]!.x, vertices[0]!.y);
    for (const point of vertices.slice(1)) path.lineTo(point.x, point.y);
    path.closePath();
    ctx.clip(path);
    ctx.drawImage(snapshot, 0, 0, rect.width, rect.height);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "rgba(65, 85, 95, 0.22)";
    ctx.stroke(path);
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = "rgba(228, 250, 255, 0.55)";
    ctx.stroke(path);

    return {
      tile,
      center,
      width: tile.width / scaleX,
      height: tile.height / scaleY,
      trajectory: launchShard(center, impact, fallDistance - center.y + Math.hypot(width, height) / 2, random),
    };
  });
}

type Batch = {
  started: number;
  offset: Point;
  shards: ReturnType<typeof bakeShards>;
};

export function attachScene(node: HTMLCanvasElement, onSupport: (supported: boolean) => void) {
  const context = node.getContext("2d");
  if (!hasDrawingMethods(node, context)) {
    onSupport(false);
    return;
  }

  const canvas = node as DrawableCanvas;
  const ctx = context as DrawableContext;
  const drawing = canvas.firstElementChild as HTMLElement;
  let stage: Size = { width: 0, height: 0 };
  let sheet: Size = { width: 0, height: 0 };
  let crack: Crack | null = null;
  let batches: Batch[] = [];
  let scale: Point = { x: 1, y: 1 };
  let decided = false;
  let enabled = true;
  let hideNotice = false;
  let probeTimeout: ReturnType<typeof setTimeout> | undefined;

  function report(supported: boolean) {
    clearTimeout(probeTimeout);
    enabled = supported;
    decided = true;
    if (!supported) stop();
    onSupport(supported);
  }

  function drawCracks(now: number) {
    if (!crack) return;
    const { growth, opacity } = crackPose(crack.started, crack.released, now);
    ctx.save();
    ctx.translate(crack.rect.x, crack.rect.y);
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

  function drawShards(now: number) {
    for (const { started, offset, shards } of batches) {
      for (const shard of shards) {
        const { x, y, angle, scaleX, opacity } = shardPose(shard.trajectory, (now - started) / 1000);
        if (opacity === 0) continue;
        const left = stage.width / 2 + offset.x + shard.center.x + x;
        const top = stage.height / 2 + offset.y + shard.center.y + y;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const bottom = top + (Math.abs(sin * scaleX) * shard.width + Math.abs(cos) * shard.height) / 2;
        const halfWidth = (Math.abs(cos * scaleX) * shard.width + Math.abs(sin) * shard.height) / 2;
        const sideClearance = Math.min(left, stage.width - left) - halfWidth;
        const alpha = opacity * shardEdgeOpacity(stage.height - bottom, sideClearance);
        if (alpha === 0) continue;
        ctx.save();
        ctx.transform(cos * scaleX, sin * scaleX, -sin, cos, left, top);
        ctx.globalAlpha = alpha;
        ctx.drawImage(shard.tile, -shard.width / 2, -shard.height / 2, shard.width, shard.height);
        ctx.restore();
      }
    }
  }

  function clear() {
    ctx.setTransform(scale.x, 0, 0, scale.y, 0, 0);
    ctx.clearRect(0, 0, stage.width, stage.height);
  }

  function drawSheet() {
    ctx.drawElementImage(drawing, (stage.width - sheet.width) / 2, (stage.height - sheet.height) / 2, sheet.width, sheet.height);
  }

  function paint(now: number) {
    if (!enabled || !stage.width || !stage.height || !sheet.height) return;
    clear();
    if (!hideNotice) {
      const painted = tryDrawablePaint(drawSheet);
      if (!decided || !painted) report(painted);
      if (painted) drawCracks(now);
    }
    drawShards(now);
  }

  const loop = visibleLoop(canvas, now => {
    batches = batches.filter(batch => batch.shards.some(shard => now - batch.started < shard.trajectory.lifetime * 1000));
    if (crack && crackPose(crack.started, crack.released, now).opacity === 0) crack = null;
    paint(now);
    return batches.length > 0 || crack !== null;
  }, {
    onVisibleChange(visible) {
      if (!visible) {
        crack = null;
        batches = [];
        loop.sleep();
        canvas.requestPaint();
      } else {
        canvas.requestPaint();
      }
    },
  });
  loop.sleep();

  const resize = new ResizeObserver(entries => {
    for (const { target, contentRect, borderBoxSize } of entries) {
      if (target === canvas) stage = { width: contentRect.width, height: contentRect.height };
      else {
        const box = borderBoxSize[0];
        if (box) sheet = { width: box.inlineSize, height: box.blockSize };
      }
    }

    if (!stage.width || !stage.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(stage.width * dpr));
    const height = Math.max(1, Math.round(stage.height * dpr));
    scale = { x: width / stage.width, y: height / stage.height };
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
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
  canvas.onpaint = () => paint(performance.now());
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

  function snapshot(rect: Rect) {
    const raster = document.createElement("canvas");
    raster.width = Math.max(1, Math.round(rect.width * scale.x));
    raster.height = Math.max(1, Math.round(rect.height * scale.y));
    const dest = raster.getContext("2d")!;

    clear();
    const redrawSheet = () => tryDrawablePaint(drawSheet);
    const captured = tryDrawablePaint(() => {
      const image = canvas.captureElementImage?.(drawing);
      if (!image) throw new DOMException("Element snapshots unavailable", "InvalidStateError");
      try {
        ctx.drawElementImage(image, (stage.width - sheet.width) / 2, (stage.height - sheet.height) / 2, sheet.width, sheet.height, {
          preserveElementGeometry: true,
        });
      } finally {
        image.close();
      }
    });
    if (!captured && !redrawSheet()) return;
    dest.drawImage(
      canvas, rect.x * scale.x, rect.y * scale.y, rect.width * scale.x, rect.height * scale.y,
      0, 0, raster.width, raster.height,
    );
    return raster;
  }

  function stop() {
    clearTimeout(probeTimeout);
    visibility.disconnect();
    resize.disconnect();
    loop.stop();
    canvas.onpaint = null;
  }

  return {
    hold(panel: HTMLElement, point: Point, seed: number) {
      if (!enabled || !decided) return;
      const rect = panelRect(panel);
      const impact = pointInPanel(panel, rect, point);
      crack = {
        edges: fractureEdges(rect, impact, seed),
        rect,
        radius: Math.hypot(Math.max(impact.x, rect.width - impact.x), Math.max(impact.y, rect.height - impact.y)),
        started: performance.now(),
        released: null,
      };
      loop.wake();
    },
    release() {
      if (crack?.released === null) crack.released = performance.now();
    },
    break(panel: HTMLElement, point: Point, seed: number) {
      if (!enabled || !decided) return false;
      const started = performance.now();
      crack = null;
      const rect = panelRect(panel);
      if (!rect.width || !rect.height) return false;
      const raster = snapshot(rect);
      if (!raster) {
        report(false);
        return false;
      }
      const shards = bakeShards(raster, rect, pointInPanel(panel, rect, point), seed, stage.height - rect.y);
      const offset = { x: rect.x - stage.width / 2, y: rect.y - stage.height / 2 };
      while (batches.length && batches.reduce((count, batch) => count + batch.shards.length, shards.length) > MAX_SHARDS) {
        batches.shift();
      }
      batches.push({ started, offset, shards });
      hideNotice = true;
      canvas.clearElementGeometry?.(drawing);
      paint(performance.now());
      loop.wake();
      return true;
    },
    show() {
      hideNotice = false;
      canvas.requestPaint();
    },
    settle() {
      crack = null;
      batches = [];
      loop.sleep();
      canvas.requestPaint();
    },
    stop,
  };
}
