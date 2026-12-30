import { afterEach, describe, expect, mock, test } from "bun:test";

type ObserverCallback = (entries: Array<{ isIntersecting: boolean }>) => void;

let observerCallback: ObserverCallback | null = null;
const stops: Array<ReturnType<typeof mock>> = [];
const callbacks: Array<(frame: unknown) => void> = [];

mock.module("vgpu", () => ({
  frameLoop: (_gpu: unknown, cb: (frame: unknown) => void) => {
    const stop = mock(() => {});
    stops.push(stop);
    callbacks.push(cb);
    return { stop };
  },
}));

class FakeIntersectionObserver {
  constructor(callback: ObserverCallback) {
    observerCallback = callback;
  }
  observe() {}
  disconnect() {}
}

describe("pausableLoop", () => {
  const saved = { IntersectionObserver: globalThis.IntersectionObserver, window: globalThis.window, ResizeObserver: globalThis.ResizeObserver };
  afterEach(() => {
    Object.assign(globalThis, saved);
    observerCallback = null;
    stops.length = 0;
    callbacks.length = 0;
  });

  test("renders one frame off screen, then waits for the canvas to intersect", async () => {
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;
    const { pausableLoop } = await import("./pausableLoop");
    const draw = mock(() => {});
    const loop = pausableLoop({} as never, {} as HTMLCanvasElement, draw);
    expect(loop.running).toBe(true);

    observerCallback?.([{ isIntersecting: false }]);
    expect(loop.running).toBe(true);

    callbacks[0]?.({});
    expect(draw).toHaveBeenCalledTimes(1);
    expect(loop.running).toBe(false);
    expect(stops[0]).toHaveBeenCalledTimes(1);

    observerCallback?.([{ isIntersecting: true }]);
    expect(loop.running).toBe(true);
    expect(stops).toHaveLength(2);

    observerCallback?.([{ isIntersecting: false }]);
    expect(loop.running).toBe(false);
    expect(stops[1]).toHaveBeenCalledTimes(1);

    loop.stop();
  });

  test("sleep holds a frame until input or resize, respecting visibility and disposal", async () => {
    let resized = () => {};
    const disconnect = mock(() => {});
    Object.assign(globalThis, {
      IntersectionObserver: FakeIntersectionObserver,
      window: new EventTarget(),
      ResizeObserver: class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    });
    const { pausableLoop } = await import("./pausableLoop");
    const loop = pausableLoop({} as never, {} as HTMLCanvasElement, () => loop.sleep());
    observerCallback?.([{ isIntersecting: true }]);
    const settle = () => {
      const frame = callbacks.at(-1)!;
      frame({});
      frame({});
      expect(loop.running).toBe(true);
      frame({});
      expect(loop.running).toBe(false);
    };
    settle();
    resized();
    expect(loop.running).toBe(true);
    settle();
    observerCallback?.([{ isIntersecting: false }]);
    loop.wake();
    expect(loop.running).toBe(false);
    observerCallback?.([{ isIntersecting: true }]);
    expect(loop.running).toBe(true);
    settle();
    window.dispatchEvent(new Event("resize"));
    expect(loop.running).toBe(true);
    loop.stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
    loop.wake();
    expect(loop.running).toBe(false);
  });
});
