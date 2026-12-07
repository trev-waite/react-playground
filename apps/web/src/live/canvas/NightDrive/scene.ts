import { visibleLoop } from "@/live/kit/visibleLoop";
import {
  bendAt,
  CAMERA_HEIGHT,
  FAR,
  fog,
  LANE,
  NEAR,
  QUOTE,
  SPOKEN,
  rush,
  startDrive,
  stepDrive,
  stillAt,
  WIDTH_PER_ASPECT,
  WORD_LENGTH,
  WORD_MAX_WIDTH,
  wordsAhead,
  type Controls,
  type WordAhead,
} from "./road";

const INK = "#efeae0";
const AMBER = "#e8a33d";
const WORD_FONT = '700 440px system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const HORIZON = 0.36;
/** Focal length as a share of the card's height, held under a share of its width so an upright card does not crop the road. */
const FOCAL = 1.6;
const FOCAL_WIDE = 1.35;
/** Road below the horizon, as a share of the focal length, so a narrow card keeps its horizon near the middle. */
const GROUND = 0.62;
const DASH_PERIOD = 10;
const DASH_LENGTH = 3;
const POST_PERIOD = 32;
const POST_HEIGHT = 1.1;
/** The road's two edge lines and the reflector posts just beyond them, in metres across from the middle of our lane. */
const EDGES = [LANE / 2, -LANE * 1.5];
const POSTS = [LANE / 2 + 1.1, -LANE * 1.5 - 1.1];
const LINE_SAMPLES = 48;
const FOG_BANDS = 8;
const STEER_REACH = 0.32;
const KEY_STEER = 0.75;
const SKY_DOTS = 46;
/** The moon: where it sits across the sky, its size against the sky's height, and how far its lit side reaches past the middle. */
const MOON_AT = 0.7;
const MOON_SIZE = 0.3;
const MOON_WIDTH = 0.16;
const MOON_LIT = 0.42;
const MOON_ROWS = 3;
const PULSE_MS = 900;
/** A finger that sets off up or down the card this soon, past the slop, is scrolling the page rather than driving. */
const SCROLL_WINDOW_MS = 220;
const TOUCH_SLOP = 8;
/** Seconds of watching the drive before a chequered flag stands at the roadside, once. */
const FLAG_AFTER = 60;
/** The flag's pole, out from the middle of our lane, and the flag on it, in metres and squares. */
const FLAG_SIDE = LANE / 2 + 1.9;
const POLE_HEIGHT = 3.3;
const FLAG_SQUARE = 0.26;
const FLAG_COLUMNS = 6;
const FLAG_ROWS = 4;
/** How far the flag's free edge lifts and falls, in metres, and how fast. */
const FLAG_RIPPLE = 0.09;
const FLAG_RATE = 4.5;
const DRIVING_KEYS = ["ArrowUp", "ArrowLeft", "ArrowRight", " "];

type Parts = { stage: HTMLElement; canvas: HTMLCanvasElement; surface: HTMLButtonElement };

/** A word painted once at full size, then halved down to a few pixels, so a word far up the road is drawn from a copy near its own size. */
type Painted = { levels: HTMLCanvasElement[]; widthM: number };

type Ridge = { heights: Float32Array; amplitude: number; parallax: number; alpha: number };

function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function ridges(): Ridge[] {
  const random = seeded(7);
  return [
    { amplitude: 0.075, parallax: 0.22, alpha: 0.16 },
    { amplitude: 0.05, parallax: 0.34, alpha: 0.26 },
    { amplitude: 0.028, parallax: 0.5, alpha: 0.4 },
  ].map(layer => {
    const heights = new Float32Array(256);
    const waves = Array.from({ length: 4 }, (_, index) => ({ cycles: 1 + index * 2 + Math.floor(random() * 2), phase: random() * Math.PI * 2, weight: 1 / (index + 1.3) }));
    for (let i = 0; i < heights.length; i++) {
      const at = (i / heights.length) * Math.PI * 2;
      let sum = 0;
      for (const wave of waves) sum += (1 - Math.abs(Math.sin(at * wave.cycles + wave.phase))) * wave.weight;
      heights[i] = sum / 1.9;
    }
    return { heights, ...layer };
  });
}

function paintWord(word: string): Painted | undefined {
  const probe = document.createElement("canvas").getContext("2d");
  if (!probe) return undefined;
  probe.font = WORD_FONT;
  const metrics = probe.measureText(word);
  const cap = Math.ceil(metrics.actualBoundingBoxAscent);
  const width = Math.ceil(metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + 4;
  const full = document.createElement("canvas");
  full.width = width;
  full.height = cap + 4;
  const paint = full.getContext("2d");
  if (!paint) return undefined;
  paint.font = WORD_FONT;
  paint.fillStyle = INK;
  paint.textBaseline = "alphabetic";
  paint.fillText(word, 2 + metrics.actualBoundingBoxLeft, cap + 2);
  const levels = [full];
  for (let last = full; last.width > 24 && last.height > 6; ) {
    const half = document.createElement("canvas");
    half.width = Math.max(1, Math.round(last.width / 2));
    half.height = Math.max(1, Math.round(last.height / 2));
    const shrink = half.getContext("2d");
    if (!shrink) break;
    shrink.imageSmoothingQuality = "high";
    shrink.drawImage(last, 0, 0, half.width, half.height);
    levels.push(half);
    last = half;
  }
  return { levels, widthM: Math.min(WORD_MAX_WIDTH, (full.width / full.height) * WIDTH_PER_ASPECT) };
}

export function startDriving({ stage, canvas, surface }: Parts) {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return undefined;
  const ctx = context;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const hills = ridges();
  const dotRandom = seeded(23);
  const sky = Array.from({ length: SKY_DOTS }, () => ({ x: dotRandom(), y: dotRandom() ** 1.6, alpha: 0.12 + dotRandom() * 0.3 }));
  let painted: (Painted | undefined)[] = [];
  let watched = 0;
  /** Where along the road the flag stands, once it has been placed. */
  let flag: number | undefined;
  const ahead: WordAhead[] = [];
  let stillWord = 0;
  let moon: HTMLCanvasElement | undefined;
  const ridgeY = new Float32Array(1024);
  let edgeFade: { left: CanvasGradient; right: CanvasGradient; bottom: CanvasGradient; band: number; foot: number } | undefined;
  let pulseUntil = 0;
  let drive = startDrive();
  let width = 0;
  let height = 0;
  let ratio = 1;
  let opened = false;
  let push = 0;
  const controls: Controls = { throttle: false, steer: 0 };
  let grip: { id: number; x: number } | undefined;
  const keys = new Set<string>();

  function view() {
    const f = Math.min(height * FOCAL, width * FOCAL_WIDE) * (1 - 0.16 * Math.max(rush(drive.speed), push));
    const ground = Math.max(Math.min(height * (1 - HORIZON), width * FOCAL_WIDE * GROUND), height * 0.5);
    return { f, horizon: height - ground, cx: width / 2 };
  }

  function drawSky(f: number, horizon: number) {
    ctx.fillStyle = INK;
    for (const dot of sky) {
      const x = ((((dot.x - drive.heading * 0.35) % 1) + 1) % 1) * width;
      const y = dot.y * horizon * 0.86;
      ctx.globalAlpha = dot.alpha;
      ctx.fillRect(x, y, 1, 1);
    }
    drawMoon(horizon);
    const count = Math.min(ridgeY.length, Math.floor(width / 4) + 1);
    for (const ridge of hills) {
      const span = f * 3.2;
      const shift = drive.heading * f * ridge.parallax;
      for (let n = 0; n < count; n++) {
        const at = ((((n * 4 + shift) / span) % 1) + 1) % 1;
        const sample = at * ridge.heights.length;
        const i = Math.floor(sample);
        const a = ridge.heights[i % ridge.heights.length]!;
        const b = ridge.heights[(i + 1) % ridge.heights.length]!;
        ridgeY[n] = horizon - (a + (b - a) * (sample - i)) * ridge.amplitude * f * 0.6;
      }
      // Each ridge is solid, so it hides the moon and the ridges behind it.
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.beginPath();
      for (let n = 0; n < count; n++) ctx.lineTo(n * 4, ridgeY[n]!);
      ctx.lineTo(width, horizon);
      ctx.lineTo(0, horizon);
      ctx.fill();
      ctx.globalAlpha = ridge.alpha;
      ctx.beginPath();
      for (let n = 0; n < count; n++) ctx.lineTo(n * 4, ridgeY[n]!);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    ctx.moveTo(0, horizon);
    ctx.lineTo(width, horizon);
    ctx.stroke();
  }

  /** The moon turns with the stars, so steering swings it across the sky; it wraps round once it has left the card. */
  function drawMoon(horizon: number) {
    if (!moon) return;
    const size = moon.width / ratio;
    const span = width + size * 2;
    const left = (MOON_AT - drive.heading * 0.35) * width - size / 2;
    const x = ((((left + size) % span) + span) % span) - size;
    const y = horizon - size * 0.8;
    const visible = Math.min(size, horizon - y);
    if (visible <= 0) return;
    ctx.globalAlpha = 1;
    ctx.drawImage(moon, 0, 0, moon.width, visible * ratio, x, y, size, visible);
  }

  /** A low moon in level hairlines, like the road: each row's light fades into the terminator, with the dark side just showing. */
  function paintMoon(horizon: number) {
    const radius = Math.max(8, Math.round(Math.min(horizon * MOON_SIZE, width * MOON_WIDTH)));
    const image = document.createElement("canvas");
    image.width = image.height = Math.round(radius * 2 * ratio);
    const paint = image.getContext("2d");
    if (!paint) return undefined;
    paint.fillStyle = INK;
    const rows = Math.max(2, Math.round(MOON_ROWS * ratio));
    const thick = Math.max(1, Math.round(ratio * 0.75));
    const r = radius * ratio;
    for (let row = Math.floor(rows / 2); row < image.height; row += rows) {
      const dy = row + thick / 2 - r;
      const half = Math.sqrt(Math.max(0, r * r - dy * dy));
      if (half < 1) continue;
      const limb = r - half;
      const terminator = r + MOON_LIT * half;
      const light = paint.createLinearGradient(limb, 0, terminator, 0);
      light.addColorStop(0, INK);
      light.addColorStop(0.55, "rgba(239, 234, 224, 0.75)");
      light.addColorStop(1, "rgba(239, 234, 224, 0.08)");
      paint.fillStyle = light;
      paint.globalAlpha = 0.62;
      paint.fillRect(Math.round(limb), row, Math.round(terminator - limb), thick);
      paint.fillStyle = INK;
      paint.globalAlpha = 0.07;
      paint.fillRect(Math.round(terminator), row, Math.round(r + half - terminator), thick);
    }
    return image;
  }

  function drawLine(x: number, f: number, horizon: number, cx: number) {
    const step = Math.pow(FAR / NEAR, 1 / LINE_SAMPLES);
    const perBand = LINE_SAMPLES / FOG_BANDS;
    let z = NEAR;
    for (let band = 0; band < FOG_BANDS; band++) {
      ctx.globalAlpha = fog(z * Math.pow(step, perBand / 2));
      ctx.beginPath();
      ctx.moveTo(cx + (f * (x + bendAt(z, drive.bend))) / z, horizon + (f * CAMERA_HEIGHT) / z);
      for (let i = 0; i < perBand; i++) {
        z *= step;
        ctx.lineTo(cx + (f * (x + bendAt(z, drive.bend))) / z, horizon + (f * CAMERA_HEIGHT) / z);
      }
      ctx.stroke();
    }
  }

  function drawDashes(f: number, horizon: number, cx: number) {
    const x = -LANE / 2;
    const stretch = DASH_LENGTH + rush(drive.speed) * 5;
    ctx.strokeStyle = AMBER;
    ctx.lineCap = "butt";
    const offset = drive.distance % DASH_PERIOD;
    for (let k = 0; k * DASH_PERIOD - offset < FAR; k++) {
      const near = Math.max(NEAR, k * DASH_PERIOD - offset);
      const far = k * DASH_PERIOD - offset + stretch;
      if (far <= NEAR) continue;
      ctx.globalAlpha = fog(near);
      ctx.lineWidth = Math.max(1, Math.min(2.25, (0.03 * f) / near));
      ctx.beginPath();
      ctx.moveTo(cx + (f * (x + bendAt(near, drive.bend))) / near, horizon + (f * CAMERA_HEIGHT) / near);
      ctx.lineTo(cx + (f * (x + bendAt(far, drive.bend))) / far, horizon + (f * CAMERA_HEIGHT) / far);
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
  }

  function drawPosts(f: number, horizon: number, cx: number) {
    const offset = drive.distance % POST_PERIOD;
    for (let k = 1; k * POST_PERIOD - offset < FAR; k++) {
      const z = k * POST_PERIOD - offset;
      if (z < NEAR) continue;
      ctx.globalAlpha = fog(z) * 0.7;
      const base = horizon + (f * CAMERA_HEIGHT) / z;
      const top = horizon + (f * (CAMERA_HEIGHT - POST_HEIGHT)) / z;
      ctx.beginPath();
      for (const x of POSTS) {
        const sx = cx + (f * (x + bendAt(z, drive.bend))) / z;
        ctx.moveTo(sx, base);
        ctx.lineTo(sx, top);
      }
      ctx.stroke();
    }
  }

  /** A chequered flag on a hairline pole, its free edge rippling; backed in black so the sky behind fades out with it. */
  function drawFlag(z: number, f: number, horizon: number, cx: number) {
    if (z < NEAR || z >= FAR) return;
    const across = FLAG_SIDE + bendAt(z, drive.bend);
    const sx = (x: number) => cx + (f * (across + x)) / z;
    const sy = (up: number) => horizon + (f * (CAMERA_HEIGHT - up)) / z;
    const lift = (column: number) => {
      const out = column / FLAG_COLUMNS;
      return FLAG_RIPPLE * out * Math.sin(out * 5 - watched * FLAG_RATE);
    };
    const corner = (column: number, row: number) => [sx(column * FLAG_SQUARE), sy(POLE_HEIGHT - row * FLAG_SQUARE + lift(column))] as const;
    const outline = () => {
      ctx.beginPath();
      for (let column = 0; column <= FLAG_COLUMNS; column++) ctx.lineTo(...corner(column, 0));
      for (let column = FLAG_COLUMNS; column >= 0; column--) ctx.lineTo(...corner(column, FLAG_ROWS));
      ctx.closePath();
    };
    const alpha = fog(z) * 0.9;
    ctx.globalAlpha = fog(z);
    ctx.fillStyle = "#000";
    outline();
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = INK;
    ctx.beginPath();
    for (let row = 0; row < FLAG_ROWS; row++) {
      for (let column = row % 2; column < FLAG_COLUMNS; column += 2) {
        ctx.moveTo(...corner(column, row));
        ctx.lineTo(...corner(column + 1, row));
        ctx.lineTo(...corner(column + 1, row + 1));
        ctx.lineTo(...corner(column, row + 1));
        ctx.closePath();
      }
    }
    ctx.fill();
    outline();
    ctx.moveTo(sx(0), sy(0));
    ctx.lineTo(sx(0), sy(POLE_HEIGHT + 0.08));
    ctx.stroke();
  }

  function drawWord(word: Painted, z0: number, f: number, horizon: number, cx: number) {
    const z1 = z0 + WORD_LENGTH;
    const yFar = horizon + (f * CAMERA_HEIGHT) / z1;
    const yNear = horizon + (f * CAMERA_HEIGHT) / Math.max(z0, NEAR);
    const top = Math.max(0, Math.ceil(yFar * ratio));
    const bottom = Math.min(canvas.height, Math.floor(yNear * ratio));
    if (bottom <= top) return;
    const across = ((word.widthM * f) / Math.max(z0, NEAR)) * ratio;
    let level = 0;
    while (level < word.levels.length - 1 && word.levels[level + 1]!.width >= across) level++;
    const image = word.levels[level]!;
    ctx.globalAlpha = fog(z0 + WORD_LENGTH / 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const band = Math.max(1, Math.round(ratio));
    for (let row = top; row < bottom; row += band) {
      const tall = Math.min(band, bottom - row);
      const y = (row + tall / 2) / ratio;
      const z = (f * CAMERA_HEIGHT) / (y - horizon);
      const along = (z - z0) / WORD_LENGTH;
      if (along < 0 || along > 1) continue;
      const depth = (((f * CAMERA_HEIGHT) / ((y - horizon) * (y - horizon))) * tall / ratio / WORD_LENGTH) * image.height;
      const source = (1 - along) * image.height;
      const span = Math.max(1, depth);
      const sy = Math.max(0, Math.min(image.height - span, source - span / 2));
      const wide = ((word.widthM * f) / z) * ratio;
      const left = (cx + (f * (bendAt(z, drive.bend) - word.widthM / 2)) / z) * ratio;
      ctx.drawImage(image, 0, sy, image.width, span, left, row, wide, tall);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!width) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const { f, horizon, cx } = view();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    drawSky(f, horizon);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, horizon, width, height - horizon);
    ctx.clip();
    for (const x of EDGES) drawLine(x, f, horizon, cx);
    drawPosts(f, horizon, cx);
    drawDashes(f, horizon, cx);
    for (const { index, z } of wordsAhead(drive.distance, ahead)) {
      const word = painted[index];
      if (word && (!reduced.matches || index === stillWord)) drawWord(word, z, f, horizon, cx);
    }
    ctx.restore();
    if (flag !== undefined) drawFlag(flag - drive.distance, f, horizon, cx);
    ctx.globalAlpha = 1;
    if (edgeFade) {
      ctx.fillStyle = edgeFade.left;
      ctx.fillRect(0, 0, edgeFade.band, height);
      ctx.fillStyle = edgeFade.right;
      ctx.fillRect(width - edgeFade.band, 0, edgeFade.band, height);
      ctx.fillStyle = edgeFade.bottom;
      ctx.fillRect(0, height - edgeFade.foot, width, edgeFade.foot);
    }
  }

  /** The lines thin into the black at the card's sides and foot, so the art has no hard edge inside the card. */
  function fadeEdges() {
    const band = Math.round(Math.min(64, width * 0.08));
    const left = ctx.createLinearGradient(0, 0, band, 0);
    left.addColorStop(0, "#000");
    left.addColorStop(1, "rgba(0, 0, 0, 0)");
    const right = ctx.createLinearGradient(width, 0, width - band, 0);
    right.addColorStop(0, "#000");
    right.addColorStop(1, "rgba(0, 0, 0, 0)");
    const foot = Math.round(Math.min(24, height * 0.06));
    const bottom = ctx.createLinearGradient(0, height, 0, height - foot);
    bottom.addColorStop(0, "#000");
    bottom.addColorStop(1, "rgba(0, 0, 0, 0)");
    edgeFade = { left, right, bottom, band, foot };
  }

  function standStill() {
    drive = { ...startDrive(), distance: stillAt(stillWord) };
    push = 0;
  }

  function describe() {
    surface.setAttribute(
      "aria-label",
      reduced.matches
        ? `A night road with “${SPOKEN}” painted along it. Showing “${QUOTE[stillWord]!.toLowerCase()}”; press for the next word.`
        : `A night road with “${SPOKEN}” painted along it, one word at a time. Press and hold to speed up; drag or use the arrow keys to steer.`,
    );
  }

  function nextStillWord() {
    stillWord = (stillWord + 1) % QUOTE.length;
    standStill();
    describe();
    loop.wake();
  }

  const loop = visibleLoop(canvas, (now, delta) => {
    if (reduced.matches || !opened) {
      if (reduced.matches) standStill();
      draw();
      return undefined;
    }
    if (pulseUntil && now >= pulseUntil) {
      pulseUntil = 0;
      steerFromKeys();
    }
    const seconds = Math.min(delta, 50) / 1000;
    drive = stepDrive(drive, seconds, controls);
    watched += seconds;
    if (flag === undefined && watched >= FLAG_AFTER) flag = drive.distance + FAR;
    push += ((controls.throttle ? 1 : 0) - push) * (1 - Math.exp(-(controls.throttle ? 7 : 2.2) * seconds));
    draw();
    return true;
  });

  function resize(nextWidth: number, nextHeight: number) {
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    fadeEdges();
    moon = paintMoon(view().horizon);
    draw();
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1]?.contentRect;
    if (box) resize(Math.round(box.width), Math.round(box.height));
  });
  observer.observe(stage);

  function steerFromKeys() {
    controls.steer = (keys.has("ArrowRight") ? KEY_STEER : 0) - (keys.has("ArrowLeft") ? KEY_STEER : 0);
    controls.throttle = grip !== undefined || keys.has("ArrowUp") || keys.has(" ") || pulseUntil > 0;
    loop.wake();
  }

  surface.addEventListener("click", event => {
    if (reduced.matches) {
      nextStillWord();
    } else if (event.detail === 0) {
      // Enter, or a screen reader's activation: a short burst of speed, since neither can hold.
      pulseUntil = performance.now() + PULSE_MS;
      steerFromKeys();
    }
  }, options);
  surface.addEventListener("pointerdown", event => {
    if (event.button !== 0 || grip || reduced.matches) return;
    grip = { id: event.pointerId, x: event.clientX };
    surface.setPointerCapture(event.pointerId);
    surface.dataset.driving = "";
    controls.throttle = true;
    loop.wake();
  }, options);
  // touch-action is fixed when a touch starts, so a finger holding the throttle is kept from scrolling the page here.
  let touch: { id: number; x: number; y: number; at: number; driving: boolean } | undefined;
  surface.addEventListener("touchstart", event => {
    const start = event.changedTouches[0];
    if (touch || !start || event.targetTouches.length !== 1) return;
    touch = { id: start.identifier, x: start.clientX, y: start.clientY, at: event.timeStamp, driving: false };
  }, { ...options, passive: true });
  surface.addEventListener("touchmove", event => {
    const current = touch;
    const moved = current && Array.from(event.changedTouches).find(item => item.identifier === current.id);
    if (!current || !moved || reduced.matches) return;
    if (!current.driving) {
      const dx = moved.clientX - current.x;
      const dy = moved.clientY - current.y;
      const early = event.timeStamp - current.at < SCROLL_WINDOW_MS;
      if (early && Math.hypot(dx, dy) < TOUCH_SLOP) return;
      if (early && Math.abs(dy) > Math.abs(dx)) {
        touch = undefined;
        return;
      }
      current.driving = true;
    }
    if (event.cancelable) event.preventDefault();
  }, { ...options, passive: false });
  for (const type of ["touchend", "touchcancel"] as const) {
    surface.addEventListener(type, event => {
      const current = touch;
      if (current && Array.from(event.changedTouches).some(item => item.identifier === current.id)) touch = undefined;
    }, options);
  }
  surface.addEventListener("pointermove", event => {
    if (!grip || event.pointerId !== grip.id) return;
    controls.steer = Math.max(-1, Math.min(1, (event.clientX - grip.x) / Math.max(1, width * STEER_REACH)));
  }, options);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    surface.addEventListener(type, event => {
      if (!grip || event.pointerId !== grip.id) return;
      grip = undefined;
      delete surface.dataset.driving;
      controls.steer = 0;
      steerFromKeys();
    }, options);
  }
  surface.addEventListener("keydown", event => {
    if (!DRIVING_KEYS.includes(event.key)) return;
    if (reduced.matches) {
      if (event.key === "ArrowUp" || event.key === "ArrowRight") {
        event.preventDefault();
        if (!event.repeat) nextStillWord();
      }
      return;
    }
    event.preventDefault();
    keys.add(event.key);
    steerFromKeys();
  }, options);
  surface.addEventListener("keyup", event => {
    keys.delete(event.key);
    steerFromKeys();
  }, options);
  surface.addEventListener("blur", () => {
    keys.clear();
    steerFromKeys();
  }, options);
  reduced.addEventListener("change", () => {
    if (!reduced.matches) drive = { ...drive, speed: 0 };
    describe();
    loop.wake();
  }, options);
  describe();

  const ready = () => {
    if (!listeners.signal.aborted) {
      painted = QUOTE.map(paintWord);
      loop.wake();
    }
  };
  void document.fonts.ready.then(ready, ready);

  return {
    open() {
      opened = true;
      loop.wake();
    },
    stop() {
      listeners.abort();
      observer.disconnect();
      loop.stop();
    },
  };
}
