import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import vm from "node:vm";
import { samplerScript, type InPageCurve, type TraceData, type Track } from "./index.ts";

/**
 * The injected script, run as a page runs it, against a page whose clock,
 * frames, messages and timers the test steps by hand. A model of what the
 * recording should hold is checked against it after every step.
 */
function page() {
  let now = 1000;
  let handle = 0;
  const frames = new Map<number, () => void>();
  const messages: (() => void)[] = [];
  const timers: { id: number; at: number; run: () => void }[] = [];
  const open = new Set<object>();
  const box = { x: 10, y: 20, width: 100, height: 50, opacity: 0.5, scale: 1.5, shown: true };
  const element = { getBoundingClientRect: () => ({ x: box.x, y: box.y, width: box.width, height: box.height }), checkVisibility: () => box.shown };
  const context = vm.createContext({
    document: {
      querySelector: (selector: string) => {
        if (selector === "[") throw new SyntaxError("'[' is not a valid selector.");
        return selector === "#box" ? element : null;
      },
    },
    getComputedStyle: () => ({ opacity: String(box.opacity), transform: "matrix(2, 0, 0, 2, 0, 0)", scale: String(box.scale) }),
    DOMMatrixReadOnly: class {
      a = 1;
      b = 0;
      constructor(matrix?: string) {
        if (matrix) [this.a = 1, this.b = 0] = matrix.slice(7, -1).split(",").map(Number);
      }
    },
    MessageChannel: class {
      port1 = { onmessage: null as (() => void) | null, close: () => void open.delete(this) };
      port2 = { postMessage: () => void messages.push(() => this.port1.onmessage?.()), close: () => {} };
      constructor() {
        open.add(this);
      }
    },
    requestAnimationFrame: (callback: () => void) => {
      frames.set(++handle, callback);
      return handle;
    },
    cancelAnimationFrame: (id: number) => void frames.delete(id),
    performance: { now: () => now },
    setTimeout: (run: () => void, ms: number) => {
      timers.push({ id: ++handle, at: now + ms, run });
      return handle;
    },
    clearTimeout: (id: number) => {
      const index = timers.findIndex(timer => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
  });
  context.window = context;
  // A runner may inject it twice, as a page script and again before recording; the second is a no-op.
  vm.runInContext(samplerScript, context);
  vm.runInContext(samplerScript, context);
  return {
    box,
    curve: context.__curve as InPageCurve,
    now: () => now,
    running: () => ({ frames: frames.size, channels: open.size }),
    /** One painted frame: the frame callbacks run, then the messages they posted arrive. */
    paint() {
      now += 16;
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) run();
      for (const deliver of messages.splice(0)) deliver();
    },
    /** Moves the clock to `at` and fires the timers due by then. */
    wait(at: number) {
      now = at;
      for (const timer of timers.filter(timer => timer.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
  };
}

type Page = ReturnType<typeof page>;
const TRACK: Track[] = [
  { name: "x", selector: "#box", property: "x" },
  { name: "width", selector: "#box", property: "width" },
  { name: "opacity", selector: "#box", property: "opacity" },
  { name: "scale", selector: "#box", property: "scale" },
  { name: "gone", selector: "#nothing", property: "y" },
];
/** What the sampler should read right now: raw signed numbers, or nulls for a hidden or missing element. */
const reading = ({ box }: Page) => (box.shown ? [box.x, box.width, box.opacity, 2 * box.scale, null] : [null, null, null, null, null]);

type Model = { recording: { since: number; frames: TraceData["frames"]; started: () => boolean } | null };

/** A step of the page, after which a recording holds one frame callback and one channel, and nothing else is left running. */
abstract class Step implements fc.AsyncCommand<Model, Page> {
  check = () => true;
  abstract readonly name: string;
  abstract step(model: Model, real: Page): Promise<void> | void;
  toString() {
    return this.name;
  }
  async run(model: Model, real: Page) {
    await this.step(model, real);
    await new Promise(settled => setImmediate(settled));
    expect(real.running()).toEqual(model.recording ? { frames: 1, channels: 1 } : { frames: 0, channels: 0 });
    // `start` resolves at the first sample, and not before.
    if (model.recording) expect(model.recording.started()).toBe(model.recording.frames.length > 0);
  }
}

class Start extends Step {
  async step(model: Model, real: Page) {
    if (model.recording) {
      await expect(real.curve.start(TRACK)).rejects.toThrow("Curve is already recording; finish or cancel that recording first.");
      return;
    }
    let started = false;
    // A start a cancel overtakes rejects; that is tested on its own below.
    real.curve.start(TRACK).then(
      () => (started = true),
      () => {},
    );
    model.recording = { since: Number.NaN, frames: [], started: () => started };
  }
  get name() {
    return "start";
  }
}

class Paint extends Step {
  step(model: Model, real: Page) {
    real.paint();
    const { recording } = model;
    if (!recording) return;
    if (!recording.frames.length) recording.since = real.now();
    recording.frames.push({ t: real.now() - recording.since, values: reading(real) });
  }
  get name() {
    return "paint";
  }
}

class Change extends Step {
  constructor(readonly change: Partial<Page["box"]>) {
    super();
  }
  step(_: Model, real: Page) {
    Object.assign(real.box, this.change);
  }
  get name() {
    return `change ${JSON.stringify(this.change)}`;
  }
}

class Finish extends Step {
  constructor(readonly tailMs: number) {
    super();
  }
  async step(model: Model, real: Page) {
    const finished = real.curve.finish(this.tailMs);
    const { recording } = model;
    if (!recording) {
      await expect(finished).rejects.toThrow("Curve is not recording.");
      return;
    }
    if (!recording.frames.length) {
      await expect(finished).rejects.toThrow("Curve has not sampled a frame yet; wait for start to resolve.");
      return;
    }
    const actionEnd = real.now() - recording.since;
    const due = real.now() + this.tailMs;
    while (real.now() + 16 <= due) new Paint().step(model, real);
    real.wait(due);
    expect(await finished).toEqual({ version: 1, names: TRACK.map(({ name }) => name), actionEnd, end: actionEnd + this.tailMs, frames: recording.frames });
    model.recording = null;
  }
  get name() {
    return `finish(${this.tailMs})`;
  }
}

class Cancel extends Step {
  step(model: Model, real: Page) {
    real.curve.cancel();
    model.recording = null;
  }
  get name() {
    return "cancel";
  }
}

test("records what the page showed at every painted frame from the first, refuses a second recording, and leaves nothing running once finished or cancelled", async () => {
  const change = fc
    .record({ x: fc.integer({ min: -300, max: 300 }), width: fc.nat(400), opacity: fc.double({ min: 0, max: 1, noNaN: true }), scale: fc.double({ min: 0, max: 3, noNaN: true }) }, { requiredKeys: [] })
    .map(change => new Change(change));
  const commands = fc.commands(
    [fc.constant(new Start()), fc.constant(new Paint()), fc.constant(new Cancel()), fc.nat(80).map(tail => new Finish(tail)), change, fc.boolean().map(shown => new Change({ shown }))],
    { maxCommands: 60 },
  );
  await fc.assert(
    fc.asyncProperty(commands, async steps => {
      await fc.asyncModelRun(() => ({ model: { recording: null }, real: page() }), steps);
    }),
    { numRuns: 300 },
  );
});

test("calls back once per painted frame for a runner that brings its own sampling, until stopped", () => {
  const real = page();
  let calls = 0;
  const stop = real.curve.everyFrame(() => calls++);
  real.paint();
  real.paint();
  expect(calls).toBe(2);
  stop();
  real.paint();
  expect(calls).toBe(2);
  expect(real.running()).toEqual({ frames: 0, channels: 0 });
});

describe("a recording's start and finish settle exactly once, however it ends", () => {
  test("start resolves at the first stored frame, and fails when cancelled first, when a sample cannot be read, or when nothing paints", async () => {
    const real = page();
    const cancelled = real.curve.start(TRACK);
    real.curve.cancel();
    await expect(cancelled).rejects.toThrow("Curve: the recording was cancelled.");
    const invalid = real.curve.start([{ name: "x", selector: "[", property: "x" }]);
    real.paint();
    await expect(invalid).rejects.toThrow("'[' is not a valid selector.");
    expect(real.running()).toEqual({ frames: 0, channels: 0 });
    const hidden = real.curve.start(TRACK);
    real.wait(real.now() + 2000);
    await expect(hidden).rejects.toThrow("Curve: the page painted no frame within 2000 ms of starting; is it hidden?");
    expect(real.running()).toEqual({ frames: 0, channels: 0 });
  });

  test("finish runs once per recording, fails when cancelled, and ends the trace when sampling stopped", async () => {
    const real = page();
    const started = real.curve.start(TRACK);
    real.paint();
    await started;
    const finished = real.curve.finish(60);
    await expect(real.curve.finish(10)).rejects.toThrow("Curve is already finishing this recording.");
    real.curve.cancel();
    await expect(finished).rejects.toThrow("Curve: the recording was cancelled.");
    real.wait(real.now() + 100);
    expect(real.running()).toEqual({ frames: 0, channels: 0 });
  });
});
