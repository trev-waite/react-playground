import { describe, expect, test } from "bun:test";
import { GRID, played, STEPS, stream, TONES } from "./connector";
import type { Selection } from "./clip";

function parse(paths: string[]) {
  return paths.join("").split("M").slice(1).map(dot => {
    const [x, y] = dot.replace("h.1", "").split(" ").map(Number);
    return { x: (x! / GRID[0]) * 100, y: (y! / GRID[1]) * 100 };
  });
}

const points = (range: Selection, trail?: Selection) => parse(stream(range, trail));
const foot = (range: Selection, trail?: Selection) => points(range, trail).filter(dot => dot.y > 80);

describe("Wave Trim stream", () => {
  test("lands on the selection, stays off the waves, and survives every extreme", () => {
    for (const [start, end] of [[0, 1], [0, 0.008], [0.5, 0.508], [0.992, 1], [0.25, 0.625]] as const) {
      const dots = points({ start, end });
      expect(dots.length).toBeGreaterThan(150);
      for (const { x, y } of dots) {
        expect(x).toBeGreaterThan(-7);
        expect(x).toBeLessThan(107);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThan(98);
      }
      const landed = foot({ start, end });
      expect(Math.min(...landed.map(dot => dot.x))).toBeGreaterThan(start * 100 - 9);
      expect(Math.max(...landed.map(dot => dot.x))).toBeLessThan(end * 100 + 9);
    }
  });

  test("dots draw together as the selection shortens", () => {
    const spacing = (range: Selection) => {
      const x = foot(range).map(dot => dot.x);
      return (Math.max(...x) - Math.min(...x)) / x.length;
    };
    const gaps = [1, 0.6, 0.3, 0.1].map(length => spacing({ start: 0, end: length }));
    expect(gaps).toEqual([...gaps].sort((a, b) => b - a));
    expect(gaps[0]).toBeGreaterThan(gaps[3]! * 2);
  });

  test("the foot stays with the handles while the rest catches up", () => {
    const range = { start: 0.6, end: 0.9 };
    const landed = foot(range, { start: 0.1, end: 0.4 }).map(dot => dot.x);
    expect(landed.reduce((sum, x) => sum + x, 0) / landed.length).toBeGreaterThan(60);
    expect(stream(range, { start: 0.1, end: 0.4 })).not.toEqual(stream(range));
  });

  test("every step is blue before playback and black by its end", () => {
    const shades = (progress: number) => Array.from({ length: STEPS }, (_, step) => played(step, progress));
    expect(shades(0).every(shade => shade === 0)).toBe(true);
    expect(shades(1).every(shade => shade > 0.999)).toBe(true);
    const halfway = shades(0.5);
    expect(halfway).toEqual([...halfway].sort((a, b) => b - a));
    expect(halfway.filter(shade => shade > 0 && shade < 1).length).toBeGreaterThan(2);
  });

  test("splitting the stream for playback moves no dots", () => {
    const range = { start: 0.25, end: 0.625 };
    const sorted = (paths: string[]) => parse(paths).sort((a, b) => a.x - b.x || a.y - b.y);
    const whole = stream(range, range, 1);
    expect(whole).toHaveLength(TONES);
    expect(sorted(whole)).toEqual(sorted(stream(range)));
  });

  test("the fade stays centered on the playhead early and late in the clip", () => {
    const paths = stream({ start: 0, end: 1 });
    for (const progress of [0.1, 0.25, 0.75, 0.9]) {
      const fading = parse(paths.filter((_, i) => {
        const shade = played(Math.floor(i / TONES), progress);
        return shade > 0 && shade < 1;
      }));
      const center = fading.reduce((sum, dot) => sum + dot.x, 0) / fading.length;
      expect(Math.abs(center - progress * 100)).toBeLessThan(4);
    }
  });

  test("playback passes through every step as a dither, level with both playheads", () => {
    for (const [start, end] of [[0.25, 0.625], [0, 1], [0.7, 0.8]] as const) {
      const paths = stream({ start, end });
      const at = Array.from({ length: STEPS }, (_, step) => parse(paths.slice(step * TONES, (step + 1) * TONES)));
      const left = at.slice(0, STEPS / 2).flat();
      const right = at.slice(STEPS / 2).flat();
      for (const [from, to, middle] of [[0, 25, 0.5], [85, 100, (start + end) / 2]] as const) {
        const behind = left.filter(dot => dot.y >= from && dot.y < to).map(dot => dot.x / 100);
        const ahead = right.filter(dot => dot.y >= from && dot.y < to).map(dot => dot.x / 100);
        const width = from ? end - start : 1;
        // The two sides overlap, so no straight edge shows, but neither strays far past the playhead.
        expect(Math.max(...behind)).toBeGreaterThan(Math.min(...ahead));
        expect(Math.max(...behind)).toBeLessThan(middle + width * 0.2);
        expect(Math.min(...ahead)).toBeGreaterThan(middle - width * 0.2);
      }
    }
  });
});
