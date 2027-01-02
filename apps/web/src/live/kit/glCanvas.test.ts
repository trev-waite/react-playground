import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { canvasSize, renderScale, startGlCanvas, whenLinked, type CanvasSize } from "./glCanvas";
import { createFlick } from "./flick";

describe("GL canvas size", () => {
  test("follows the pixel ratio up to its cap", () => {
    expect(canvasSize(300, 200, 3, 2)).toMatchObject({ pixelWidth: 600, pixelHeight: 400, dpr: 2 });
    expect(canvasSize(300, 200, 1, 2)).toMatchObject({ pixelWidth: 300, pixelHeight: 200, dpr: 1 });
  });

  test("caps intermediate pixels without reducing the canvas or exceeding requested detail", () => {
    const size = canvasSize(800, 600, 2, 2);
    expect(renderScale(size, 480_000, 1)).toBe(0.5);
    expect(renderScale(size, 8_000_000, 1.5)).toBe(1.5);
    expect(size.pixelWidth).toBe(1600);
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
  /** Every observer in the order it was made, which is the order they report in. */
  let reports: (typeof measured)[] = [];
  /** The watch a canvas keeps on nearing the screen, while it owes a resize. */
  let approach: Report | null = null;
  let drawn: CanvasSize[] = [];
  let canvas: HTMLCanvasElement;

  const take = (size: typeof TILE) => measured([{ contentRect: size }]);
  const layOut = ({ width, height }: typeof TILE) => Object.assign(canvas, { clientWidth: width, clientHeight: height });
  const start = () =>
    startGlCanvas(canvas, { maxDpr: 1, build: () => true, resize: size => drawn.push(size), lost: () => {} })!;

  beforeEach(() => {
    top = 0;
    approach = null;
    drawn = [];
    reports = [];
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
          reports.push(callback);
          measured = reports[0]!;
        }
        observe() {}
        unobserve() {}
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

  test("only resets backing dimensions that changed while still reporting fractional layout", () => {
    let writes = 0;
    let height = 0;
    Object.defineProperty(canvas, "height", {
      get: () => height,
      set: value => {
        height = value;
        writes++;
      },
    });
    start();
    take(TILE);
    take({ width: 302, height: 200 });
    take({ width: 302.2, height: 200.1 });
    expect(writes).toBe(1);
    expect(drawn.at(-1)?.height).toBe(200.1);
  });

  test("asks for the fast GPU only for a scene that needs it", () => {
    const asked: unknown[] = [];
    Object.assign(canvas, { getContext: (_: string, { powerPreference }: WebGLContextAttributes) => (asked.push(powerPreference), {}) });
    start().dispose();
    startGlCanvas(canvas, { maxDpr: 1, fast: true, build: () => true, resize: () => {}, lost: () => {} })!.dispose();
    expect(asked).toEqual(["default", "high-performance"]);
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

  test("a frame is drawn once: after its layout, or by the resize that would have cleared it", () => {
    const surface = start();
    layOut(TILE);
    take(TILE);
    let frames = 0;
    const frame = () => {
      surface.afterLayout(() => frames++);
      expect(frames + drawn.length).toBe(before);
    };
    let before = 1;
    frame();
    reports[1]!([]);
    expect(frames).toBe(1);

    // The deck lays the canvas out anew before it hears of its size.
    before = 2;
    frame();
    layOut(PAGE);
    reports[1]!([]);
    take(PAGE);
    expect([frames, drawn.length]).toEqual([1, 2]);

    // Its own style changed, so it hears first.
    before = 3;
    frame();
    layOut(TILE);
    take(TILE);
    reports[1]!([]);
    expect([frames, drawn.length]).toEqual([1, 3]);

    before = 4;
    frame();
    top = 3000;
    reports[1]!([]);
    expect(frames).toBe(1);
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

  describe("linking its programs", () => {
    let parallel: { COMPLETION_STATUS_KHR: string } | null = null;
    let linked = false;
    let links = true;
    let live = 0;
    let log: string[] = [];

    const startLinking = () =>
      startGlCanvas(canvas, {
        maxDpr: 1,
        programs: { paint: ["vertex", "fragment"] },
        build: (_, { paint }) => log.push(paint ? "built" : "built with nothing") > 0,
        resize: () => log.push("drawn"),
        lost: () => log.push("lost"),
      });
    /** Longer than the wait between two looks at whether a program has linked. */
    const later = () => jest.advanceTimersByTime(40);

    afterEach(() => {
      jest.useRealTimers();
    });

    beforeEach(() => {
      jest.useFakeTimers();
      parallel = { COMPLETION_STATUS_KHR: "complete" };
      linked = false;
      links = true;
      live = 0;
      log = [];
      const gl = {
        LINK_STATUS: "link",
        getExtension: () => parallel,
        createShader: () => ({}),
        createProgram: () => ({ number: ++live }),
        deleteProgram: (program: unknown) => program && live--,
        getProgramParameter: (_: unknown, name: string) => {
          if (name === "link" && !linked) log.push("waited");
          return name === "link" ? links : linked;
        },
        getShaderParameter: () => true,
        isContextLost: () => false,
      };
      const ignored = () => {};
      Object.assign(canvas, { getContext: () => new Proxy(gl, { get: (own, name) => own[name as keyof typeof own] ?? ignored }) });
    });

    test("leaves the page alone until they have linked, then builds and draws once", () => {
      const surface = startLinking()!;
      take(TILE);
      later();
      expect(log).toEqual([]);
      expect(surface.ready).toBe(false);
      linked = true;
      later();
      expect(log).toEqual(["built", "drawn"]);
      expect(surface.ready).toBe(true);
    });

    test("one that will not link shows what stands in for the canvas", () => {
      const error = console.error;
      console.error = () => {};
      try {
        links = false;
        startLinking();
        take(TILE);
        linked = true;
        later();
      } finally {
        console.error = error;
      }
      expect(log).toEqual(["lost"]);
      expect(live).toBe(0);
    });

    test("a browser that cannot link off the page's thread gets them at once", () => {
      parallel = null;
      const got: unknown[] = [];
      whenLinked(canvas.getContext("webgl2")!, { paint: ["vertex", "fragment"] }, programs => got.push(Object.keys(programs!)));
      expect(got).toEqual([["paint"]]);
      const surface = startLinking()!;
      expect(surface.ready).toBe(true);
    });

    test("disposed or lost while they link, it drops them and never builds", () => {
      startLinking()!.dispose();
      expect(live).toBe(0);
      startLinking();
      canvas.dispatchEvent(new Event("webglcontextlost"));
      expect(live).toBe(0);
      linked = true;
      later();
      expect(log).toEqual(["lost"]);
    });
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
