import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { drawnTooSlowly, judgeFlight, judgeOffscreen } from "./judge.ts";
import { installOffscreenWatch, type OffscreenWatch } from "./offscreen.ts";
import { installFlightRecorder, type FlightRecorder, type Frame } from "./recorder.ts";

/** A flight sampled every 16ms: the card moves `speed` pixels a frame until `lands`, then stays put. */
function flight(lands: number, change: (frame: Frame, index: number) => void = () => {}): Frame[] {
  const frames = Array.from({ length: lands + 6 }, (_, index): Frame => {
    const flying = index > 0 && index <= lands;
    const nearingRest = index > lands - 25;
    return { at: index * 16, flying, moved: flying && !nearingRest ? 40 : flying ? 1 : 0, layout: [1200, 572], sizes: [0.2, 0.1] };
  });
  frames.forEach(change);
  return frames;
}

describe("judgeFlight", () => {
  test("passes a flight whose preview holds its size and layout as the card comes to rest", () => {
    expect(judgeFlight("Opening Controls", flight(60))).toEqual([]);
  });

  test("ignores a change of size while the card is still moving fast, where a stepped preview lays out again", () => {
    const stepped = flight(60, (frame, index) => {
      if (index >= 20) {
        frame.sizes = [0.17, 0.085];
        frame.layout = [1410, 672];
      }
    });
    expect(judgeFlight("Opening Moon Phase", stepped)).toEqual([]);
  });

  test("fails a preview laid out anew, its content jumping in size, once the card has all but stopped", () => {
    const jumped = flight(60, (frame, index) => {
      if (index >= 50) {
        frame.sizes = [0.23, 0.115];
        frame.layout = [1040, 496];
      }
    });
    expect(judgeFlight("Closing Profile Button", jumped)).toContain(
      "Closing Profile Button: the preview's content jumped 15% in size while its card was all but still.",
    );
  });

  test("leaves a change of size with no new layout to the component: a canvas it sizes itself, a control that grows under the pointer", () => {
    const own = flight(60, (frame, index) => {
      if (index >= 50) frame.sizes = [0.23, 0.115];
    });
    expect(judgeFlight("Closing Moon Phase", own)).toEqual([]);
  });

  test("fails a preview that is still laying out in the last moments of the flight, but not for a rounding's worth", () => {
    const late = flight(60, (frame, index) => {
      if (index >= 55) frame.layout = [1200, 574];
    });
    expect(judgeFlight("Opening Menu Pill", late)).toEqual([
      "Opening Menu Pill: the preview was still laying out as it arrived (1200 × 572 → 1200 × 574).",
    ]);
    const rounded = flight(60, (frame, index) => {
      if (index >= 55) frame.layout = [1200, 572.007];
    });
    expect(judgeFlight("Opening Menu Pill", rounded)).toEqual([]);
  });

  test("fails a card that stops short of its page and then jumps the rest of the way", () => {
    const short = flight(60, (frame, index) => {
      if (index >= 20 && index < 50) frame.moved = 0;
      if (index === 50) frame.moved = 246;
    });
    expect(judgeFlight("Opening Focus Pull", short)).toEqual(["Opening Focus Pull: the card stopped short of its place, then jumped 246px."]);
  });

  test("reads one long frame after slow ones as the motion it covers, not a jump", () => {
    const sparse = flight(60, (frame, index) => {
      if (index > 40 && index <= 60) frame.moved = 2;
      if (index > 50) frame.at += 64;
      if (index === 51) frame.moved = 17;
    });
    expect(judgeFlight("Opening Controls", sparse)).toEqual([]);
  });

  test("lets a card ease the last pixels into place", () => {
    const easing = flight(60, (frame, index) => {
      if (index > 40 && index <= 60) frame.moved = 6;
    });
    expect(judgeFlight("Opening Controls", easing)).toEqual([]);
  });

  test("says so when no flight was seen, rather than pass an empty recording", () => {
    const still = flight(60, frame => {
      frame.flying = false;
    });
    expect(judgeFlight("Opening Controls", still)).toEqual(["Opening Controls: the flight was not seen (66 frames)."]);
  });
});

describe("drawnTooSlowly", () => {
  /** Frames `ms` apart from `from` on. */
  const slowed = (from: number, ms: number) => {
    let at = 0;
    return flight(60, (frame, index) => {
      at += index >= from ? ms : 16;
      frame.at = at;
    });
  };

  test("leaves out a flight whose landing the machine drew a few frames of, seen flying or not", () => {
    expect(drawnTooSlowly(slowed(50, 120))).toBe(true);
    const unseen = slowed(0, 120).map(frame => ({ ...frame, flying: false }));
    expect(drawnTooSlowly(unseen)).toBe(true);
    const glimpsed = flight(1, (frame, index) => (frame.at += index > 1 ? 100 : 0));
    expect(drawnTooSlowly(glimpsed)).toBe(true);
  });

  test("judges a flight that landed smoothly, however slow it was to start, and one that never flew", () => {
    expect(drawnTooSlowly(slowed(0, 16))).toBe(false);
    expect(drawnTooSlowly(flight(60, (frame, index) => (frame.at += index > 5 ? 600 : 0)))).toBe(false);
    expect(drawnTooSlowly(flight(60, frame => (frame.flying = false)))).toBe(false);
  });
});

describe("the flight recorder", () => {
  /** The page as the recorder sees it: frames and painted messages are held until the test lets them through. */
  const frames = new Map<number, () => void>();
  const messages: (() => void)[] = [];
  let ports = 0;
  const real = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
    channel: globalThis.MessageChannel,
    request: globalThis.requestAnimationFrame,
    cancel: globalThis.cancelAnimationFrame,
  };
  const box = { x: 0, y: 0, width: 600, height: 300 };
  const flying = { getAttribute: () => "Controls", getBoundingClientRect: () => ({ ...box }), querySelector: () => ({ style: { width: "700px", height: "320px" }, querySelectorAll: () => [] }) };

  beforeAll(() => {
    Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });
    Object.defineProperty(globalThis, "document", {
      value: { querySelectorAll: () => [flying], querySelector: () => ({ hasAttribute: () => true }) },
      configurable: true,
    });
    globalThis.MessageChannel = class {
      port1 = { onmessage: null as (() => void) | null, close: () => void ports-- };
      port2 = { postMessage: () => void messages.push(() => this.port1.onmessage?.()), close: () => {} };
      constructor() {
        ports++;
      }
    } as unknown as typeof MessageChannel;
    let id = 0;
    globalThis.requestAnimationFrame = callback => {
      frames.set(++id, () => callback(0));
      return id;
    };
    globalThis.cancelAnimationFrame = handle => void frames.delete(handle);
    installFlightRecorder();
  });

  afterAll(() => {
    for (const name of ["window", "document"] as const) {
      if (real[name]) Object.defineProperty(globalThis, name, real[name]);
      else delete (globalThis as Record<string, unknown>)[name];
    }
    globalThis.MessageChannel = real.channel;
    globalThis.requestAnimationFrame = real.request;
    globalThis.cancelAnimationFrame = real.cancel;
  });

  const recorder = () => (globalThis as unknown as { flightRecorder: FlightRecorder }).flightRecorder;
  /** Runs the frames asked for, then delivers what they posted: one painted frame. */
  const paint = () => {
    const due = [...frames.values()];
    frames.clear();
    for (const run of due) run();
    for (const deliver of messages.splice(0)) deliver();
  };

  test("samples once per painted frame", () => {
    recorder().record("Controls");
    paint();
    paint();
    paint();
    expect(recorder().stop()).toHaveLength(3);
  });

  test("a stopped recording never wakes inside the next: one left waiting on a frame is cancelled, and one waiting to be told of a paint stays silent", () => {
    recorder().record("Controls");
    paint();
    // A frame has run and posted its paint, but the message has not arrived when this recording stops.
    const due = [...frames.values()];
    frames.clear();
    for (const run of due) run();
    expect(recorder().stop()).toHaveLength(1);

    recorder().record("Controls");
    for (const deliver of messages.splice(0)) deliver();
    paint();
    paint();
    const second = recorder().stop();
    expect(second).toHaveLength(2);
    expect(frames.size).toBe(0);
    expect(ports).toBe(0);
  });

  test("starting a recording ends one that was never stopped", () => {
    recorder().record("Controls");
    paint();
    recorder().record("Controls");
    paint();
    paint();
    expect(recorder().stop()).toHaveLength(2);
    expect(() => recorder().stop()).toThrow("No flight is being recorded.");
  });
});

describe("judgeOffscreen", () => {
  test("names the card that drew out of sight, not the one that flew, once however many flights it slowed", () => {
    const work = [{ card: "shaders/F1Aero", redraws: 3, longest: 13 }, { card: "text/LiftOff", redraws: 0, longest: 160 }];
    const failures = judgeOffscreen([{ what: "opening controls", work }, { what: "closing text/Letterpress", work }]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("The slow card is shaders/F1Aero: resized out of sight, it made 6 WebGL draws nobody could see over 2 flight(s), the first while opening controls.");
  });

  test("names a card whose script held the page, with its longest hold", () => {
    const flight = (what: string, longest: number) => ({ what, work: [{ card: "text/SlitType", redraws: 0, longest }] });
    const failures = judgeOffscreen([flight("opening controls", 1200), flight("closing controls", 2134.4), flight("opening tools/SpacingTidy", 40)]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("The slow card is text/SlitType: resized out of sight, its own script held the page for 2134ms while closing controls.");
  });
});

describe("the off-screen watch", () => {
  const names = ["window", "Element", "HTMLCanvasElement", "WebGL2RenderingContext", "ResizeObserver", "innerWidth", "innerHeight"] as const;
  const real = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  let resized: (target: unknown) => void = () => {};

  class FakeElement {
    constructor(readonly slug: string, readonly top: number) {}
    closest = () => this;
    getAttribute = () => this.slug;
    getBoundingClientRect = () => ({ top: this.top, bottom: this.top + 300, left: 0, right: 400 });
  }
  class FakeContext {
    constructor(readonly canvas: FakeElement) {}
    drawArrays() {}
    drawElements() {}
    drawArraysInstanced() {}
    drawElementsInstanced() {}
    drawRangeElements() {}
  }

  beforeAll(() => {
    const fakes = {
      window: globalThis,
      Element: FakeElement,
      HTMLCanvasElement: FakeElement,
      WebGL2RenderingContext: FakeContext,
      ResizeObserver: class {
        constructor(callback: (entries: { target: unknown }[]) => void) {
          resized = target => callback([{ target }]);
        }
      },
      innerWidth: 1280,
      innerHeight: 800,
    };
    for (const name of names) Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true, writable: true });
    installOffscreenWatch();
  });

  afterAll(() => {
    for (const [name, descriptor] of real) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete (globalThis as Record<string, unknown>)[name];
    }
  });

  const watch = () => (globalThis as unknown as { offscreenWatch: OffscreenWatch }).offscreenWatch;
  /** What the watch says about a card at `top` that draws twice whenever it is resized. */
  const resizeAt = (top: number, { drawnBefore = true } = {}) => {
    const card = new FakeElement("shaders/F1Aero", top);
    const context = new FakeContext(card);
    const draw = () => {
      context.drawArrays();
      context.drawElements();
    };
    new ResizeObserver(draw);
    if (drawnBefore) draw();
    watch().start();
    resized(card);
    draw();
    return watch().stop().map(({ card: name, redraws }) => ({ name, redraws }));
  };

  test("counts the draws a resize sets off out of sight, and no others", () => {
    expect(resizeAt(3000)).toEqual([{ name: "shaders/F1Aero", redraws: 2 }]);
  });

  test("leaves alone a card on or near the screen, and a card's first picture", () => {
    expect(resizeAt(100)).toEqual([]);
    expect(resizeAt(880)).toEqual([]);
    expect(resizeAt(3000, { drawnBefore: false })).toEqual([{ name: "shaders/F1Aero", redraws: 0 }]);
  });
});
