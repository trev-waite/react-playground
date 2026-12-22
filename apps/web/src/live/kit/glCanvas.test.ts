import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { canvasSize, startGlCanvas, type CanvasSize } from "./glCanvas";
import { createFlick } from "./flick";

describe("GL canvas size", () => {
  test("follows the pixel ratio up to its cap", () => {
    expect(canvasSize(300, 200, 3, 2)).toMatchObject({ pixelWidth: 600, pixelHeight: 400, dpr: 2 });
    expect(canvasSize(300, 200, 1, 2)).toMatchObject({ pixelWidth: 300, pixelHeight: 200, dpr: 1 });
  });

  test("keeps a huge canvas under its longest side", () => {
    const size = canvasSize(2000, 1000, 2, 2, 2400);
    expect(Math.max(size.pixelWidth, size.pixelHeight)).toBeLessThanOrEqual(2400);
    const wall = canvasSize(7680, 4320, 1, 2, 2400);
    expect(Math.max(wall.pixelWidth, wall.pixelHeight)).toBeLessThanOrEqual(2400);
  });
});

describe("GL canvas on and off screen", () => {
  type Report = (entries: { isIntersecting: boolean }[]) => void;
  const TILE = { width: 300, height: 200 };
  const PAGE = { width: 1200, height: 600 };
  const saved = { window: globalThis.window, ResizeObserver: globalThis.ResizeObserver, IntersectionObserver: globalThis.IntersectionObserver };
  let top = 0;
  let measured: (entries: { contentRect: typeof TILE }[]) => void = () => {};
  /** The watch a canvas keeps on nearing the screen, while it owes a resize. */
  let approach: Report | null = null;
  let drawn: CanvasSize[] = [];
  let canvas: HTMLCanvasElement;

  const take = (size: typeof TILE) => measured([{ contentRect: size }]);
  const start = () =>
    startGlCanvas(canvas, { maxDpr: 1, build: () => true, resize: size => drawn.push(size), lost: () => {} })!;

  beforeEach(() => {
    top = 0;
    approach = null;
    drawn = [];
    canvas = Object.assign(new EventTarget(), {
      width: 0,
      height: 0,
      getContext: () => ({}),
      getBoundingClientRect: () => ({ top, bottom: top + 200, left: 0, right: 300 }),
    }) as unknown as HTMLCanvasElement;
    Object.assign(globalThis, {
      window: Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1 }),
      ResizeObserver: class {
        constructor(callback: typeof measured) {
          measured = callback;
        }
        observe() {}
        disconnect() {}
      },
      IntersectionObserver: class {
        constructor(callback: Report) {
          approach = callback;
        }
        observe() {}
        disconnect() {
          approach = null;
        }
      },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, saved);
  });

  test("redraws at once on screen, and draws its first size wherever it is", () => {
    top = 3000;
    start();
    take(TILE);
    top = 100;
    take(PAGE);
    expect(drawn.map(size => size.width)).toEqual([300, 1200]);
    expect(canvas.width).toBe(1200);
  });

  test("off screen it keeps its picture, and takes the last size once as it nears the screen", () => {
    start();
    take(TILE);
    top = 3000;
    take(PAGE);
    take({ width: 900, height: 500 });
    expect(drawn).toHaveLength(1);
    expect(canvas.width).toBe(300);
    approach!([{ isIntersecting: false }]);
    expect(drawn).toHaveLength(1);
    approach!([{ isIntersecting: true }]);
    expect(drawn.map(size => size.width)).toEqual([300, 900]);
    expect(canvas.width).toBe(900);
    expect(approach).toBeNull();
  });

  test("back at its old size it draws again as it nears, since what it shows may have changed, with its backing store whole", () => {
    start();
    take(TILE);
    top = 3000;
    take(PAGE);
    // As Wrap Scroll does, to draw only the part its shape can reach.
    canvas.width = 90;
    take(TILE);
    expect(drawn).toHaveLength(1);
    approach!([{ isIntersecting: true }]);
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toBe(drawn[0]!);
    expect(canvas.width).toBe(300);
  });

  test("a resize seen on screen settles what it owed, and disposing stops the watch", () => {
    const surface = start();
    take(TILE);
    top = 3000;
    take(PAGE);
    top = 100;
    take(PAGE);
    expect(drawn).toHaveLength(2);
    expect(approach).toBeNull();
    top = 3000;
    take(TILE);
    expect(approach).not.toBeNull();
    surface.dispose();
    expect(approach).toBeNull();
  });
});

describe("flick", () => {
  test("carries the speed of the last moves", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 10, y: 0, at: 16 });
    flick.add({ x: 20, y: 0, at: 32 });
    expect(flick.velocity(40).x).toBeCloseTo(625, 0);
  });

  test("is still when the pointer stopped before letting go", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 20, y: 0, at: 16 });
    expect(flick.velocity(200)).toEqual({ x: 0, y: 0 });
  });

  test("a quick move after a long hold still throws", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 120, y: 0, at: 2000 });
    expect(flick.velocity(2008).x).toBeGreaterThan(1000);
  });

  test("caps a wild throw", () => {
    const flick = createFlick();
    flick.reset({ x: 0, y: 0, at: 0 });
    flick.add({ x: 400, y: 0, at: 8 });
    expect(Math.hypot(flick.velocity(10, 1000).x, flick.velocity(10, 1000).y)).toBeCloseTo(1000, 3);
  });
});
