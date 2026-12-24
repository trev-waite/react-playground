import { afterEach, expect, test } from "bun:test";
import { measuredCanvas } from "./measuredCanvas";

const saved = globalThis.ResizeObserver;
afterEach(() => {
  globalThis.ResizeObserver = saved;
});

test("frames read the last measured size, and only a resize lays the canvas out again", () => {
  let resized = () => {};
  let reads = 0;
  let width = 300;
  globalThis.ResizeObserver = class {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  const canvas = {
    width: 0,
    height: 0,
    clientHeight: 150,
    get clientWidth() {
      reads++;
      return width;
    },
  } as HTMLCanvasElement;

  const { canvas: measured } = measuredCanvas(canvas);
  width = 400;
  for (let frame = 0; frame < 10; frame++) expect(measured.clientWidth).toBe(300);
  expect(reads).toBe(1);
  resized();
  expect(measured.clientWidth).toBe(400);

  measured.width = 800;
  expect(canvas.width).toBe(800);
});
