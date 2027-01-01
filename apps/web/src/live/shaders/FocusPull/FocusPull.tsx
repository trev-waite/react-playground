import { useEffect, useRef, type RefObject } from "react";
import { effect, sampler } from "vgpu";
import { createBlurChain, pausableLoop, useGpu, type GpuSession } from "@/gpu";
import { MOTION, play, prefersReducedMotion } from "@/live/kit/Stage/choreography";
import { Stage } from "@/live/kit/Stage/Stage";
import { visibleLoop } from "@/live/kit/visibleLoop";
import stageStyles from "@/live/kit/Stage/Stage.module.css";
import { DISPLAY_FONT, followPointer, placeIn, watchTone, type PointerPlace } from "@/live/kit/Stage/tone";
import { blurLevel, CAMERA, fitPage, idleFocus, MAX_BLUR_LEVEL, pageRowAt, ROWS_PER_LEVEL, type Page } from "./focus";
import { POEM, rasterPoem } from "./poem";
import styles from "./FocusPull.module.css";

const RASTER_WIDTH = 1400;
const RACK_RATE = 5;
const FOCUS_IN_MS = MOTION.enterMs * 1.8;

const SHADER = /* wgsl */ `
struct Params {
  resolution: vec2f,
  page: vec2f,
  lens: vec2f,
  tilt: f32,
  focus: f32,
  presence: f32,
  dark: f32,
  accent: f32,
  depth: f32,
}

@group(0) @binding(0) var sharp: texture_2d<f32>;
@group(0) @binding(1) var soft: texture_2d<f32>;
@group(0) @binding(2) var softer: texture_2d<f32>;
@group(0) @binding(3) var softest: texture_2d<f32>;
@group(0) @binding(4) var pageSampler: sampler;
@group(0) @binding(5) var<uniform> params: Params;

const TAN = ${CAMERA.tan};
const DISTANCE = ${CAMERA.distance};
const MAX_LEVEL = ${MAX_BLUR_LEVEL}.0;
const ROWS_PER_LEVEL = ${ROWS_PER_LEVEL};

fn ink(tex: texture_2d<f32>, uv: vec2f) -> f32 {
  return textureSampleLevel(tex, pageSampler, uv, 0.0).r;
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let resolution = max(params.resolution, vec2f(1.0));
  let aspect = resolution.x / resolution.y;
  let screen = (vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0) - vec2f(0.0, params.lens.y)) / params.lens.x;
  let upward = vec3f(0.0, cos(params.tilt), sin(params.tilt));
  let normal = vec3f(0.0, -upward.z, upward.y);
  let direction = vec3f(screen.x * aspect * TAN, screen.y * TAN, 1.0);
  let t = DISTANCE * normal.z / dot(direction, normal);
  let point = direction * t;
  let along = dot(point - vec3f(0.0, 0.0, DISTANCE), upward);
  let pageUv = vec2f(point.x / params.page.x + 0.5, 0.5 - along / params.page.y);

  let paper = select(vec3f(1.0), vec3f(0.0), params.dark > 0.5);
  let inkColor = select(vec3f(0.0), vec3f(1.0), params.dark > 0.5);
  let accent = select(vec3f(0.145, 0.388, 0.922), vec3f(0.376, 0.647, 0.98), params.dark > 0.5);
  if (t <= 0.0 || any(pageUv < vec2f(0.0)) || any(pageUv > vec2f(1.0, 1.0))) {
    return vec4f(paper, 1.0);
  }

  let rows = abs(pageUv.y - params.focus) * params.depth;
  let level = min(MAX_LEVEL, max(rows / ROWS_PER_LEVEL, (1.0 - params.presence) * MAX_LEVEL));
  var amount: f32;
  if (level < 1.0) {
    amount = mix(ink(sharp, pageUv), ink(soft, pageUv), level);
  } else if (level < 2.0) {
    amount = mix(ink(soft, pageUv), ink(softer, pageUv), level - 1.0);
  } else {
    amount = mix(ink(softer, pageUv), ink(softest, pageUv), level - 2.0);
  }
  amount = saturate(amount * (1.0 + level * 0.12));
  let haze = mix(1.0, 0.5, saturate((1.0 - pageUv.y) * 0.9));
  var color = mix(paper, inkColor, amount * haze);

  let mark = step(0.035, pageUv.x) * step(pageUv.x, 0.06) * (1.0 - smoothstep(0.004, 0.009, rows));
  color = mix(color, accent, mark * params.presence * params.accent);
  return vec4f(color, 1.0);
}
`;

const REDUCED_DEPTH = 0.15;

type Rack = {
  wake?: () => void;
  open: () => void;
  sample: (now: number) => { focus: number; presence: number; depth: number; settled: boolean };
  lines: (rows: readonly number[]) => void;
  aim: (rowAt: (place: PointerPlace) => number | null) => void;
  stop: () => void;
};

function createRack(holder: HTMLElement): Rack {
  const reduced = prefersReducedMotion();
  let rowAt: (place: PointerPlace) => number | null = () => null;
  let hand: number | null = null;
  let rows: readonly number[] = [];
  let chosen: number | null = null;
  let focus = reduced ? 0.12 : idleFocus(0);
  let openedAt: number | null = null;
  let last = 0;
  let idleSince = 0;
  let ownsTouch = false;
  const choose = (index: number) => {
    rack.wake?.();
    chosen = Math.min(rows.length - 1, Math.max(0, index));
    holder.setAttribute("aria-valuenow", String(chosen + 1));
    holder.setAttribute("aria-valuetext", POEM.filter(Boolean)[chosen] ?? "");
  };
  const nearestLine = (row: number) =>
    rows.reduce((best, line, index) => (Math.abs(line - row) < Math.abs(rows[best]! - row) ? index : best), 0);
  const onPoem = (row: number | null): row is number => {
    if (row === null || rows.length < 2) return false;
    const reach = (rows.at(-1)! - rows[0]!) / (rows.length - 1);
    return row >= rows[0]! - reach && row <= rows.at(-1)! + reach;
  };
  const unfollow = followPointer(holder, (place, lifted) => {
    if (lifted && onPoem(hand)) choose(nearestLine(hand));
    if (hand !== null) idleSince = performance.now();
    hand = place ? rowAt(place) : null;
    rack.wake?.();
  });
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    ownsTouch = event.touches.length === 1 && touch !== undefined && onPoem(rowAt(placeIn(holder, touch.clientX, touch.clientY)));
  };
  const onTouchMove = (event: TouchEvent) => {
    if (ownsTouch && event.cancelable) event.preventDefault();
  };
  const keys: Record<string, (index: number) => number> = {
    ArrowDown: index => index + 1,
    ArrowRight: index => index + 1,
    ArrowUp: index => index - 1,
    ArrowLeft: index => index - 1,
    Home: () => 0,
    End: () => rows.length - 1,
  };
  const onKey = (event: KeyboardEvent) => {
    const step = keys[event.key];
    if (!step || rows.length === 0) return;
    event.preventDefault();
    choose(step(chosen ?? nearestLine(focus)));
  };
  holder.addEventListener("keydown", onKey);
  holder.addEventListener("touchstart", onTouchStart, { passive: true });
  holder.addEventListener("touchmove", onTouchMove, { passive: false });
  const rack: Rack = {
    open: () => {
      rack.wake?.();
      openedAt ??= performance.now();
      idleSince = openedAt;
    },
    sample: now => {
      const seconds = last ? Math.min(0.05, (now - last) / 1000) : 0;
      if (hand !== null) idleSince = now;
      if (chosen !== null) idleSince = now;
      const target = hand ?? (chosen !== null ? rows[chosen]! : reduced ? focus : idleFocus((now - idleSince) / 1000));
      focus = reduced ? target : target + (focus - target) * Math.exp(-RACK_RATE * seconds);
      const presence = openedAt === null ? 0 : reduced ? 1 : Math.min(1, (now - openedAt) / FOCUS_IN_MS) ** 0.6;
      const locked = reduced || hand !== null || chosen !== null;
      if (locked && Math.abs(focus - target) < 1e-6) focus = target;
      const settled = locked && focus === target && (openedAt === null || presence === 1);
      last = settled ? 0 : now;
      return { focus, presence, depth: reduced ? REDUCED_DEPTH : 1, settled };
    },
    lines: next => {
      rows = next;
    },
    aim: next => {
      rowAt = next;
    },
    stop: () => {
      unfollow();
      holder.removeEventListener("keydown", onKey);
      holder.removeEventListener("touchstart", onTouchStart);
      holder.removeEventListener("touchmove", onTouchMove);
    },
  };
  return rack;
}

async function startFocusInDisplayFace(session: GpuSession, rack: Rack, holder: HTMLElement) {
  const font = `400 100px ${DISPLAY_FONT}`;
  const text = POEM.join(" ");
  // Asked before the poem is drawn: the face can arrive while the shaders compile, too late for this drawing.
  const inFace = document.fonts.check(font, text);
  let stop = await startFocus(session, rack, holder);
  let stopped = false;
  if (!inFace) {
    void document.fonts.load(font, text).then(async () => {
      if (stopped) return;
      try {
        const typed = await startFocus(session, rack, holder);
        stop();
        stop = typed;
      } catch (error) {
        if (!stopped) console.error("Focus Pull could not redraw its poem in the display face", error);
      }
    }, () => {});
  }
  return () => {
    stopped = true;
    stop();
  };
}

async function startFocus({ gpu, surface, canvas }: GpuSession, rack: Rack, holder: HTMLElement) {
  const raster = document.createElement("canvas");
  const layout = rasterPoem(raster, POEM, RASTER_WIDTH);
  const texture = gpu.gpu.createTexture({
    label: "Focus Pull page",
    size: [raster.width, raster.height],
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  gpu.gpu.queue.copyExternalImageToTexture({ source: raster }, { texture }, { width: raster.width, height: raster.height });
  const blur = createBlurChain(gpu, { levels: 3, radius: 4, format: "r8unorm", label: "Focus Pull depth of field" });
  blur.resize([raster.width, raster.height]);
  const linear = sampler(gpu, { minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const paint = effect(gpu, SHADER, {
    label: "Focus Pull",
    set: {
      sharp: texture,
      soft: blur.levels[0],
      softer: blur.levels[1],
      softest: blur.levels[2],
      pageSampler: linear,
      params: { resolution: [1, 1], page: [1, 1], lens: [1, 0], tilt: 0.9, focus: 0.5, presence: 0, dark: 0, accent: 1, depth: 1 },
    },
  });
  await Promise.all([blur.compile(), paint.compile({ colors: [surface.format] })]);
  const unsubscribeError = gpu.onError(error => console.error("Focus Pull could not draw", error));
  const rows = layout.rows.filter(Number.isFinite);
  rack.lines(rows);
  const lineHalf = (rows[1]! - rows[0]!) / 2;
  const content = { left: 0.03, right: 0.94, top: rows[0]! - lineHalf, bottom: rows.at(-1)! + lineHalf };
  let page: Page = fitPage(1, layout.aspect, content);
  let aspect = 1;
  const unsubscribeResize = surface.onResize(({ width, height }) => {
    aspect = Math.max(1, width) / Math.max(1, height);
    page = fitPage(aspect, layout.aspect, content);
    paint.set({ params: { resolution: [width, height], page: [page.width, page.height], lens: [page.zoom, page.shift], tilt: page.tilt } });
  });
  rack.aim(place => pageRowAt(page, aspect, place.x * 2 - 1, 1 - place.y * 2));

  let blurred = false;
  const loop = pausableLoop(gpu, canvas, frame => {
    if (!blurred) {
      blur.render(frame, texture);
      blurred = true;
    }
    const { focus, presence, depth, settled } = rack.sample(performance.now());
    paint.set({ params: { focus, presence, depth } });
    frame.pass(surface, paint);
    if (settled) loop.sleep();
  });
  rack.wake = loop.wake;
  const unwatchTone = watchTone(holder, dark => {
    paint.set({ params: { dark: dark ? 1 : 0 } });
    loop.wake();
  });

  return () => {
    if (rack.wake === loop.wake) delete rack.wake;
    loop.stop();
    unsubscribeResize();
    unsubscribeError();
    unwatchTone();
    blur.destroy();
    texture.destroy();
  };
}

function runFallbackRack(page: HTMLElement, rack: Rack): () => void {
  const lines = Array.from(page.querySelectorAll<HTMLElement>("[data-line]"));
  let rows: number[] = [];
  const measure = () => {
    rows = lines.map(line => (line.offsetTop + line.offsetHeight / 2) / Math.max(1, page.offsetHeight));
    rack.lines(rows);
  };
  const resize = new ResizeObserver(measure);
  resize.observe(page);
  measure();
  rack.aim(place => {
    const bounds = page.parentElement!.getBoundingClientRect();
    const poem = page.getBoundingClientRect();
    const x = bounds.left + place.x * bounds.width;
    if (x < poem.left || x > poem.right) return null;
    const y = bounds.top + place.y * bounds.height;
    let best: number | null = null;
    let gap = Infinity;
    let reach = 0;
    for (const [index, line] of lines.entries()) {
      const box = line.getBoundingClientRect();
      const distance = Math.abs(box.top + box.height / 2 - y);
      if (distance < gap) {
        gap = distance;
        best = rows[index] ?? null;
        reach = box.height * 1.5;
      }
    }
    return gap <= reach ? best : null;
  });
  const draw = (now: number) => {
    const { focus, presence, depth } = rack.sample(now);
    lines.forEach((line, index) => {
      const level = String(Math.round(blurLevel(((rows[index] ?? 0) - focus) * depth, presence) * 2));
      if (line.dataset.level !== level) line.dataset.level = level;
    });
    return true;
  };
  const loop = visibleLoop(page, draw);
  loop.wake();
  return () => {
    loop.stop();
    resize.disconnect();
  };
}

function useFallbackRack(pageRef: RefObject<HTMLDivElement | null>, rackRef: RefObject<Rack | null>, active: boolean) {
  useEffect(() => {
    const page = pageRef.current;
    const rack = rackRef.current;
    if (!page || !rack || !active) return;
    return runFallbackRack(page, rack);
  }, [pageRef, rackRef, active]);
}

function openPage(root: HTMLElement, rack: Rack | null) {
  rack?.open();
  const credit = play(Array.from(root.querySelectorAll(`.${styles.credit}`)), "rise", { delayMs: FOCUS_IN_MS * 0.6 });
  return credit.cancel;
}

export function FocusPull() {
  const holderRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rackRef = useRef<Rack | null>(null);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    const rack = createRack(holder);
    rackRef.current = rack;
    if (holder.closest("[data-open]")) rack.open();
    return () => {
      rack.stop();
      rackRef.current = null;
    };
  }, []);

  const { status } = useGpu(canvasRef, {
    label: "Focus Pull",
    start: session => {
      const rack = rackRef.current;
      const holder = holderRef.current;
      if (!rack || !holder) return;
      return startFocusInDisplayFace(session, rack, holder);
    },
  });
  useFallbackRack(pageRef, rackRef, status !== "running");

  return (
    <Stage className={styles.stage} onOpen={root => openPage(root, rackRef.current)}>
      <div
        ref={holderRef}
        className={styles.holder}
        data-gpu={status === "running" || undefined}
        tabIndex={0}
        role="slider"
        aria-label="Line in focus"
        aria-orientation="vertical"
        aria-valuemin={1}
        aria-valuemax={POEM.filter(Boolean).length}
        aria-valuenow={1}
        aria-valuetext={POEM[0]}
      >
        <div className={styles.fallback}>
          <div ref={pageRef} className={`${stageStyles.display} ${styles.page}`} aria-hidden="true">
            {POEM.map((line, index) =>
              line ? (
                <p key={index} className={styles.line} data-line data-level="6">
                  {line}
                </p>
              ) : (
                <p key={index} className={styles.gap} />
              ),
            )}
          </div>
        </div>
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      </div>
      <p className={stageStyles.srOnly}>{POEM.filter(Boolean).join(" ")}</p>
      <p className={`${stageStyles.support} ${styles.credit}`} data-reveal>
        Gandalf, <cite>The Fellowship of the Ring</cite>
      </p>
    </Stage>
  );
}
