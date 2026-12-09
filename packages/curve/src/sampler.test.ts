import { afterAll, beforeAll, expect, test } from "bun:test";
import { installCurve, type InPageCurve } from "./sampler.ts";

/** The page as the sampler sees it: frames and painted messages wait until the test paints. */
const frames = new Map<number, () => void>();
const messages: (() => void)[] = [];
let ports = 0;
const box = { x: 10, y: 20, width: 100, height: 50 };
let shown = true;
const element = {
  getBoundingClientRect: () => ({ ...box }),
  checkVisibility: () => shown,
};
const names = ["window", "document", "getComputedStyle", "DOMMatrixReadOnly", "MessageChannel", "requestAnimationFrame", "cancelAnimationFrame"] as const;
const real = Object.fromEntries(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));

beforeAll(() => {
  const fakes: Record<(typeof names)[number], unknown> = {
    window: globalThis,
    document: { querySelector: (selector: string) => (selector === "#box" ? element : null) },
    getComputedStyle: () => ({ opacity: "0.5", transform: "matrix(2, 0, 0, 2, 0, 0)", scale: "1.5" }),
    DOMMatrixReadOnly: class {
      a = 1;
      b = 0;
      constructor(matrix?: string) {
        if (matrix) [this.a = 1, this.b = 0] = matrix.slice(7, -1).split(",").map(Number);
      }
    },
    MessageChannel: class {
      port1 = { onmessage: null as (() => void) | null, close: () => void ports-- };
      port2 = { postMessage: () => void messages.push(() => this.port1.onmessage?.()), close: () => {} };
      constructor() {
        ports++;
      }
    },
    requestAnimationFrame: (() => {
      let id = 0;
      return (callback: () => void) => {
        frames.set(++id, callback);
        return id;
      };
    })(),
    cancelAnimationFrame: (handle: number) => void frames.delete(handle),
  };
  for (const name of names) Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true, writable: true });
  installCurve();
});

afterAll(() => {
  delete (globalThis as Record<string, unknown>).__curve;
  for (const name of names) {
    if (real[name]) Object.defineProperty(globalThis, name, real[name]);
    else delete (globalThis as Record<string, unknown>)[name];
  }
});

const curve = () => (globalThis as unknown as { __curve: InPageCurve }).__curve;
/** Runs the frames asked for, then delivers what they posted: one painted frame. */
function paint() {
  const due = [...frames.values()];
  frames.clear();
  for (const run of due) run();
  for (const deliver of messages.splice(0)) deliver();
}

test("samples once before the action and once per painted frame, as raw signed numbers, and counts a hidden element as missing", async () => {
  curve().start([
    { name: "box.x", selector: "#box", property: "x" },
    { name: "box.width", selector: "#box", property: "width" },
    { name: "box.opacity", selector: "#box", property: "opacity" },
    { name: "box.scale", selector: "#box", property: "scale" },
    { name: "gone", selector: "#nothing", property: "y" },
  ]);
  box.x = -5;
  paint();
  shown = false;
  paint();
  shown = true;
  const trace = await curve().finish(0);
  expect(trace.names).toEqual(["box.x", "box.width", "box.opacity", "box.scale", "gone"]);
  expect(trace.frames.map(({ values }) => values)).toEqual([
    [10, 100, 0.5, 3, null],
    [-5, 100, 0.5, 3, null],
    [null, null, null, null, null],
  ]);
  expect(trace.frames[0]!.t).toBeLessThanOrEqual(trace.actionEnd);
  expect(trace.end).toBeGreaterThanOrEqual(trace.actionEnd);
  expect(frames.size).toBe(0);
  expect(ports).toBe(0);
});

test("keeps sampling through the tail, then stops and lets go of its frame and channel", async () => {
  curve().start([{ name: "box.y", selector: "#box", property: "y" }]);
  const finished = curve().finish(30);
  paint();
  paint();
  const trace = await finished;
  expect(trace.frames).toHaveLength(3);
  paint();
  expect(trace.frames).toHaveLength(3);
  expect(frames.size).toBe(0);
  expect(ports).toBe(0);
});

test("refuses a second recording while one runs, and a cancelled one has nothing to finish", async () => {
  curve().start([{ name: "box.y", selector: "#box", property: "y" }]);
  paint();
  expect(() => curve().start([{ name: "other", selector: "#box", property: "y" }])).toThrow("Curve is already recording");
  expect(ports).toBe(1);
  curve().cancel();
  expect(ports).toBe(0);
  expect(frames.size).toBe(0);
  expect(curve().finish(0)).rejects.toThrow("Curve is not recording.");
});
