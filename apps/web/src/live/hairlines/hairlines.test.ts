import { afterAll, describe, expect, test } from "bun:test";
import { lineAt, lineLift, ruleStrength } from "./LineWave/LineWave";
import { tickHeat } from "./TickRing/TickRing";
import { createSpin, depthLevel, restingSpin, ringFade, ringSettle } from "./WireSphere/WireSphere";

describe("Hairline Loaders", () => {
  test("the wire sphere draws its back faint and its front strong", () => {
    expect(depthLevel(-1)).toBe(0);
    expect(depthLevel(1)).toBe(3);
    expect(depthLevel(-0.2)).toBeLessThan(depthLevel(0.2));
  });

  test("the rings that stay take on their finished weight early in the fold", () => {
    expect(ringSettle(0)).toBe(0);
    expect(ringSettle(0.35)).toBe(1);
    for (let done = 0; done < 1; done += 0.01) expect(ringSettle(done + 0.01) - ringSettle(done)).toBeLessThan(0.05);
  });

  test("the sphere's other rings fade smoothly as they fold, leaving only the finished mark", () => {
    expect(ringFade(0)).toBe(0);
    expect(ringFade(1)).toBe(1);
    for (let done = 0; done < 1; done += 0.01) expect(ringFade(done + 0.01) - ringFade(done)).toBeLessThan(0.04);
  });

  test("the tick ring is brightest at its head and fades behind it", () => {
    expect(tickHeat(0.5, 0.5)).toBe(1);
    expect(tickHeat(0.4, 0.5)).toBeGreaterThan(tickHeat(0.2, 0.5));
    expect(tickHeat(0.6, 0.5)).toBeLessThan(0.05);
  });

  test("the tick ring's head arrives without a step", () => {
    for (let index = 0; index < 40; index++) {
      for (let head = 0; head < 2; head += 1 / 600) {
        expect(Math.abs(tickHeat(index / 40, head + 1 / 600) - tickHeat(index / 40, head))).toBeLessThan(0.12);
      }
    }
  });

  test("the wave lifts one line at a time and rests the rest", () => {
    const lifts = Array.from({ length: 9 }, (_, index) => lineLift(index, 1));
    const peak = lifts.indexOf(Math.max(...lifts));
    expect(Math.max(...lifts)).toBeGreaterThan(0.9);
    expect(Math.min(...lifts)).toBeLessThan(0.3);
    expect(lineLift(peak + 1, 1.05)).toBeGreaterThan(lineLift(peak + 1, 1));
  });

  test("the wave loops without a seam: no line jumps between frames", () => {
    for (let index = 0; index < 9; index++) {
      for (let time = 0; time < 12; time += 1 / 120) {
        expect(Math.abs(lineLift(index, time + 1 / 120) - lineLift(index, time))).toBeLessThan(0.08);
      }
    }
  });

  test("finishing, the wave's lines lie down end to end into one unbroken rule as wide as the wave", () => {
    const span = 51;
    const lines = Array.from({ length: 9 }, (_, index) => lineAt(index, 1.3, 1, 30, span));
    for (const line of lines) expect(line.dy).toBe(0);
    expect(lines[0]!.x - lines[0]!.dx).toBeCloseTo(-span / 2);
    expect(lines[8]!.x + lines[8]!.dx).toBeCloseTo(span / 2);
    for (let index = 0; index < 8; index++) expect(lines[index]!.x + lines[index]!.dx).toBeCloseTo(lines[index + 1]!.x - lines[index + 1]!.dx);
  });

  test("the lines move as one and never jump", () => {
    for (let done = 0; done < 1; done += 0.01) {
      const leans = Array.from({ length: 9 }, (_, index) => lineAt(index, 1.3, done, 30, 51).dx);
      expect(new Set(leans).size).toBe(1);
      for (let index = 0; index < 9; index++) {
        const now = lineAt(index, 1.3, done, 30, 51);
        const next = lineAt(index, 1.3, done + 0.01, 30, 51);
        expect(Math.abs(next.dy - now.dy)).toBeLessThan(0.3);
        expect(Math.abs(next.dx - now.dx)).toBeLessThan(0.1);
        expect(Math.abs(next.x - now.x)).toBeLessThan(0.1);
      }
    }
  });

  test("the finished rule fades in beneath the lines as they close, and is whole by the end", () => {
    expect(ruleStrength(0.5)).toBe(0);
    expect(ruleStrength(1)).toBe(1);
    for (let done = 0; done < 1; done += 0.005) expect(ruleStrength(done + 0.005) - ruleStrength(done)).toBeLessThan(0.05);
  });

  test("standing back up, each line rises straight into its own wave height", () => {
    for (let index = 0; index < 9; index++) {
      const line = lineAt(index, 1.3, 0, 30, 51);
      expect(line.dx).toBe(0);
      expect(line.dy).toBeCloseTo(30 * 0.92 * lineLift(index, 1.3));
    }
  });
});

describe("Wire Sphere's turn", () => {
  const ease = (t: number) => t * t * (3 - 2 * t);

  test("never turns backward through a finish, hold and restart, from any starting angle", () => {
    for (let start = 0; start < 6; start += 0.125) {
      const turn = createSpin();
      let time = start;
      let last = turn(time, 0).spin;
      const step = (done: number) => {
        time += 0.016 * (1 - done);
        const { spin } = turn(time, done);
        expect(spin).toBeGreaterThanOrEqual(last - 1e-9);
        last = spin;
      };
      for (let ms = 16; ms <= 820; ms += 16) step(ease(ms / 820));
      step(1);
      for (let ms = 16; ms <= 640; ms += 16) step(1 - ease(ms / 640));
      for (let frame = 0; frame < 30; frame++) step(0);
    }
  });

  test("still turns forward when the held frame is never drawn", () => {
    for (let start = 0; start < 6; start += 0.25) {
      const turn = createSpin();
      let time = start;
      let last = turn(time, 0).spin;
      const visible = (done: number) => {
        const { spin } = turn(time, done);
        expect(spin).toBeGreaterThanOrEqual(last - 1e-9);
        last = spin;
      };
      for (let ms = 16; ms <= 760; ms += 16) {
        const done = ease(ms / 820);
        time += 0.016 * (1 - done);
        visible(done);
      }
      for (let ms = 300; ms <= 640; ms += 16) {
        const done = 1 - ease(ms / 640);
        time += 0.016 * (1 - done);
        visible(done);
      }
    }
  });

  test("under reduced motion it rests, then carries on from the resting angle instead of jumping back", () => {
    const turn = createSpin();
    const rest = turn(2, 1).spin;
    expect(turn(2, 0).spin).toBeCloseTo(rest);
  });
});

describe("Hairline Loaders keep their size", () => {
  type Point = [number, number, number];
  class Recorder {
    points: Point[] = [];
    own: [number, number][] = [];
    globalAlpha = 1;
    lineWidth = 1;
    constructor(private readonly ratio = 1) {}
    getTransform() {
      return { a: this.ratio };
    }
    moveTo(x: number, y: number) {
      this.own.push([x, y]);
    }
    lineTo(x: number, y: number) {
      this.own.push([x, y]);
    }
    arc(cx: number, cy: number, r: number) {
      this.own.push([cx + r, cy], [cx - r, cy], [cx, cy + r], [cx, cy - r]);
    }
    beginPath() {
      this.own = [];
    }
    stroke(path?: Recorder) {
      const from = path ?? this;
      for (const [x, y] of from.own) this.points.push([x, y, this.globalAlpha]);
    }
  }

  const globals = globalThis as { Path2D?: unknown };
  const original = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
  afterAll(() => {
    if (original) Object.defineProperty(globalThis, "Path2D", original);
    else delete globals.Path2D;
  });

  async function loaders() {
    globals.Path2D = Recorder;
    const { createSphereDraw } = await import("./WireSphere/WireSphere");
    const { drawTickRing } = await import("./TickRing/TickRing");
    const { drawLineWave } = await import("./LineWave/LineWave");
    return { createSphereDraw, drawTickRing, drawLineWave };
  }

  function frame(draw: (frame: never) => void, time: number, done: number): Point[] {
    const ctx = new Recorder();
    draw({ ctx, cx: 50, cy: 50, radius: 30, time, done } as never);
    return ctx.points;
  }

  test("no loader grows past the box it rests in at any moment of loading, finishing, or restarting", async () => {
    const { createSphereDraw, drawTickRing, drawLineWave } = await loaders();
    for (let start = 0; start < 6; start += 0.31) {
      const sphere = createSphereDraw();
      const bounds: [(frame: never) => void, number, number][] = [
        [sphere, 30, 30],
        [drawTickRing, 30, 30],
        [drawLineWave, 30 * 0.85, 30 * 0.92],
      ];
      for (const [draw, wide, tall] of bounds) {
        for (let done = 0; done <= 1; done += 0.04) {
          for (const [x, y] of frame(draw, start + done * 0.4, done)) {
            expect(Math.abs(x - 50)).toBeLessThanOrEqual(wide + 0.01);
            expect(Math.abs(y - 50)).toBeLessThanOrEqual(tall + 0.01);
          }
        }
      }
    }
  });

  test("the sphere's visible outline never narrows as it comes to rest, from any starting angle", async () => {
    const { createSphereDraw } = await loaders();
    for (let start = 0; start < 6; start += 0.13) {
      const sphere = createSphereDraw();
      for (let done = 0; done <= 1; done += 0.02) {
        const visible = frame(sphere, start + done * 0.4, done).filter(([, , alpha]) => alpha >= 0.3);
        const half = Math.max(...visible.map(([x]) => Math.abs(x - 50)));
        expect(half).toBeGreaterThanOrEqual(30 * 0.95);
      }
    }
  });

  test("the sphere comes to rest ahead of where it is turning, never back", () => {
    for (let spin = 0; spin < 20; spin += 0.07) {
      expect(restingSpin(spin)).toBeGreaterThanOrEqual(spin + 0.5);
      expect(restingSpin(spin) - spin).toBeLessThanOrEqual(0.5 + Math.PI / 4 + 1e-9);
    }
  });
});
