import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { visibleLoop, type FrameRequest } from "@/live/kit/visibleLoop";

const SLIDERS = { "flipSpeed": 55, "sweep": 45, "hold": 40 };

export const COLUMNS = 31;
export const ROWS = 17;
const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7;
const LINE_TOPS = [1, 9];
const MESSAGES = ["HELLO\nTHERE", "FLIP\nDOTS"];

const PLATE = "#14161a";
const DISC_DARK = "#272a30";
const DISC_LIT = "#f4f1e8";

const GLYPHS: Record<string, readonly number[]> = {
  A: [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  B: [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
  C: [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
  D: [0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110],
  E: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
  F: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
  G: [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01111],
  H: [0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  I: [0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  J: [0b00111, 0b00010, 0b00010, 0b00010, 0b00010, 0b10010, 0b01100],
  K: [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
  L: [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
  M: [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
  N: [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
  O: [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  P: [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
  Q: [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
  S: [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  T: [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  U: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  V: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  W: [0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b11011, 0b10001],
  X: [0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001],
  Y: [0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100],
  Z: [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
  "0": [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
  "1": [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  "2": [0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111],
  "3": [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
  "4": [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  "5": [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  "6": [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  "7": [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  "8": [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  "9": [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
  ":": [0b00000, 0b00100, 0b00100, 0b00000, 0b00100, 0b00100, 0b00000],
  "-": [0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000],
  "!": [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00000, 0b00100],
};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function clockMessage(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}\n${pad(date.getDate())}${MONTHS[date.getMonth()]}`;
}

export function layoutMessage(message: string): Uint8Array {
  const discs = new Uint8Array(COLUMNS * ROWS);
  const lines = message.toUpperCase().split("\n").slice(0, LINE_TOPS.length);
  const tops = lines.length === 1 ? [(ROWS - GLYPH_HEIGHT) / 2] : LINE_TOPS;
  lines.forEach((line, lineIndex) => {
    const letters = [...line].slice(0, Math.floor((COLUMNS + 1) / (GLYPH_WIDTH + 1)));
    const width = letters.length * (GLYPH_WIDTH + 1) - 1;
    const left = Math.floor((COLUMNS - width) / 2);
    letters.forEach((letter, letterIndex) => {
      const rows = GLYPHS[letter];
      if (!rows) return;
      rows.forEach((bits, row) => {
        for (let column = 0; column < GLYPH_WIDTH; column++) {
          if (!(bits & (1 << (GLYPH_WIDTH - 1 - column)))) continue;
          const x = left + letterIndex * (GLYPH_WIDTH + 1) + column;
          discs[(tops[lineIndex]! + row) * COLUMNS + x] = 1;
        }
      });
    });
  });
  return discs;
}

type Settings = { sliders: Record<string, number>; progress: number };

type Board = { wake: () => void; stop: () => void };

function hash01(value: number): number {
  const t = Math.sin(value * 127.1) * 43758.5453123;
  return t - Math.floor(t);
}

function startBoard(canvas: HTMLCanvasElement, settings: RefObject<Settings>): Board {
  const context = canvas.getContext("2d");
  if (!context) return { wake() {}, stop() {} };
  const ctx = context;
  const count = COLUMNS * ROWS;
  const blank = new Uint8Array(count);
  const shown = new Uint8Array(count);
  const flippedAt = new Float64Array(count).fill(-Infinity);
  const dueAt = new Float64Array(count);
  const heldUntil = new Float64Array(count);
  const drawnAt = new Int8Array(count).fill(-1);
  const turning = new Float32Array(count);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let target: Uint8Array = blank;
  let messageIndex = -1;
  let nextMessageAt = 0;
  let wasOn = false;
  let pitch = 1;
  let dpr = 1;
  /** The canvas's CSS size, read on resize; reading it per frame would force a layout. */
  let cssWidth = 1;
  let cssHeight = 1;

  const slider = (name: keyof typeof SLIDERS) => (settings.current.sliders[name] ?? SLIDERS[name]) / 100;
  const flipMs = () => (reducedMotion.matches ? 0 : 420 - slider("flipSpeed") * 320);
  const sweepMs = () => (reducedMotion.matches ? 0 : slider("sweep") * 60);
  const holdMs = () => 1800 + slider("hold") * 5000;

  function show(next: Uint8Array, now: number) {
    target = next;
    const step = sweepMs();
    for (let i = 0; i < count; i++) dueAt[i] = now + (i % COLUMNS) * step + hash01(i) * step * 3;
  }

  function advance(now: number) {
    const messages = [MESSAGES[0]!, clockMessage(new Date()), ...MESSAGES.slice(1)];
    messageIndex = (messageIndex + 1) % messages.length;
    show(layoutMessage(messages[messageIndex]!), now);
    nextMessageAt = now + holdMs();
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cssWidth = canvas.clientWidth;
    cssHeight = canvas.clientHeight;
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    pitch = cssWidth / COLUMNS;
  }

  /** Draws the discs that have turned since the last frame, over their own cells, or every disc once the canvas is cleared. */
  function draw(now: number, all = false): boolean {
    const duration = flipMs();
    const radius = pitch * 0.42;
    /** Where a column or row begins, on a whole pixel, so clearing one cell never wears away the edge of the next. */
    const edge = (cell: number) => Math.round(cell * pitch * dpr) / dpr;
    let busy = false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (all) {
      ctx.clearRect(0, 0, cssWidth, cssHeight);
      drawnAt.fill(-1);
    }
    for (let i = 0; i < count; i++) {
      const turn = duration > 0 ? Math.min(1, (now - flippedAt[i]!) / duration) : 1;
      if (turn < 1) busy = true;
      // A disc at rest reads as its face, 1 or 2, so a flip that settles between frames still draws.
      const state = turn < 1 ? -1 : 1 + shown[i]!;
      turning[i] = state === -1 || state !== drawnAt[i] ? turn : -1;
      drawnAt[i] = state;
      if (all || turning[i]! < 0) continue;
      const left = edge(i % COLUMNS);
      const top = edge(Math.floor(i / COLUMNS));
      ctx.clearRect(left, top, edge((i % COLUMNS) + 1) - left, edge(Math.floor(i / COLUMNS) + 1) - top);
    }
    for (const lit of [0, 1]) {
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const turn = turning[i]!;
        if (turn < 0) continue;
        const eased = turn * turn * (3 - 2 * turn);
        const face = eased < 0.5 ? 1 - shown[i]! : shown[i]!;
        if (face !== lit) continue;
        const x = ((i % COLUMNS) + 0.5) * pitch;
        const y = (Math.floor(i / COLUMNS) + 0.5) * pitch;
        const edgeOn = Math.max(0.08, Math.abs(Math.cos(eased * Math.PI)));
        ctx.moveTo(x + radius, y);
        ctx.ellipse(x, y, radius, radius * edgeOn, -Math.PI / 4, 0, Math.PI * 2);
      }
      ctx.fillStyle = lit ? DISC_LIT : DISC_DARK;
      ctx.fill();
    }
    return busy;
  }

  function tick(now: number): FrameRequest {
    const on = settings.current.progress >= 0.5;
    if (on !== wasOn) {
      wasOn = on;
      messageIndex = -1;
      if (on) advance(now);
      else show(blank, now);
    } else if (on && !reducedMotion.matches && now >= nextMessageAt) {
      advance(now);
    }

    let pending = false;
    for (let i = 0; i < count; i++) {
      const held = now < heldUntil[i]!;
      const want = target[i]! ^ (held ? 1 : 0);
      if (held) pending = true;
      if (want === shown[i]) continue;
      if (now < dueAt[i]!) {
        pending = true;
        continue;
      }
      shown[i] = want;
      flippedAt[i] = now;
    }

    const busy = draw(now);
    if (busy || pending) return true;
    return on && !reducedMotion.matches ? nextMessageAt - now : false;
  }

  const loop = visibleLoop(canvas, tick);
  const wake = loop.wake;

  function onPointerMove(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1) return;
    const scale = canvas.clientWidth / rect.width;
    const x = ((event.clientX - rect.left) * scale) / pitch;
    const y = ((event.clientY - rect.top) * scale) / pitch;
    const now = performance.now();
    for (let row = Math.max(0, Math.floor(y - 1.5)); row <= Math.min(ROWS - 1, Math.ceil(y + 0.5)); row++) {
      for (let column = Math.max(0, Math.floor(x - 1.5)); column <= Math.min(COLUMNS - 1, Math.ceil(x + 0.5)); column++) {
        if (Math.hypot(column + 0.5 - x, row + 0.5 - y) > 1.6) continue;
        const i = row * COLUMNS + column;
        heldUntil[i] = now + 650;
        dueAt[i] = now;
      }
    }
    wake();
  }

  function redraw() {
    draw(performance.now(), true);
    wake();
  }

  const resizeObserver = new ResizeObserver(() => {
    resize();
    // Resizing clears the canvas, and this frame paints before the next animation frame: draw now, or the board blinks.
    redraw();
  });
  resizeObserver.observe(canvas);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onPointerMove);
  canvas.addEventListener("contextrestored", redraw);
  reducedMotion.addEventListener("change", wake);
  resize();
  wake();

  return {
    wake,
    stop() {
      loop.stop();
      resizeObserver.disconnect();
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onPointerMove);
      canvas.removeEventListener("contextrestored", redraw);
      reducedMotion.removeEventListener("change", wake);
    },
  };
}

export function FlipDots({
  sliders = SLIDERS,
  progress = 1,
}: { sliders?: Record<string, number>; progress?: number } = {}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const settings = useRef({ sliders, progress });
  const board = useRef<Board | null>(null);
  useLayoutEffect(() => {
    settings.current = { sliders, progress };
    board.current?.wake();
  }, [sliders, progress]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const started = startBoard(canvas, settings);
    board.current = started;
    return () => {
      board.current = null;
      started.stop();
    };
  }, []);

  return (
    <div
      style={{
        display: "grid",
        placeItems: "center",
        width: "100%",
        height: "100%",
        minHeight: 200,
        containerType: "size",
      }}
    >
      <div
        style={{
          boxSizing: "border-box",
          width: `min(100cqw, (100cqh - 24px) * ${COLUMNS} / ${ROWS} + 24px, 640px)`,
          padding: 12,
          borderRadius: 16,
          background: PLATE,
        }}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Flip-dot sign cycling through Hello There, the time, and Flip Dots"
          style={{
            display: "block",
            width: "100%",
            aspectRatio: `${COLUMNS} / ${ROWS}`,
            touchAction: "pan-y",
          }}
        />
      </div>
    </div>
  );
}
