import { describe, expect, test } from "bun:test";
import { filament, LAP_MS, poseAt, REACH, trail, weave } from "./trail";

const FRAME_MS = 1000 / 60;
const EDGES = [-1, -0.5, 0, 0.5, 1];

/** Where a filament is on the card at `ms`, with the mark's own turn applied. */
function placed(u: number, s: number, ms: number): [number, number] {
  const { turn, phase } = poseAt(ms);
  const [x, y] = filament(u, s, phase);
  const angle = (turn * Math.PI) / 180;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

describe("Silk Trail", () => {
  test("the lap closes without a seam", () => {
    for (const u of EDGES) {
      const before = placed(u, 1, LAP_MS - 1);
      const after = placed(u, 1, LAP_MS + 1);
      expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(0.5);
    }
    expect(trail(poseAt(LAP_MS).phase, 16)).toEqual(trail(poseAt(0).phase, 16));
  });

  test("the leading point always moves forward, and no filament jumps between frames", () => {
    for (let ms = 0; ms < LAP_MS - FRAME_MS; ms += FRAME_MS) {
      expect(poseAt(ms + FRAME_MS).turn).toBeGreaterThan(poseAt(ms).turn);
      for (const u of EDGES) {
        const now = placed(u, 1, ms);
        const next = placed(u, 1, ms + FRAME_MS);
        expect(Math.hypot(next[0] - now[0], next[1] - now[1])).toBeLessThan(4);
      }
    }
  });

  test("the filaments meet at the leading point and stay inside the mark's box", () => {
    for (let ms = 0; ms < LAP_MS; ms += 50) {
      const { phase } = poseAt(ms);
      for (const u of EDGES) {
        expect(Math.hypot(...filament(u, 0, phase))).toBeCloseTo(30);
        for (let s = 0; s <= 1; s += 0.05) expect(Math.hypot(...filament(u, s, phase))).toBeLessThan(REACH - 1);
      }
    }
  });

  test("smaller marks use fewer, bolder filaments with firmer tips", () => {
    const sizes = [16, 24, 48, 96, 144].map(weave);
    expect(sizes[0]!.count).toBe(4);
    for (let i = 1; i < sizes.length; i++) {
      expect(sizes[i]!.count).toBeGreaterThanOrEqual(sizes[i - 1]!.count);
      expect(sizes[i]!.width).toBeLessThanOrEqual(sizes[i - 1]!.width);
      expect(sizes[i]!.tip).toBeLessThanOrEqual(sizes[i - 1]!.tip);
    }
  });
});
