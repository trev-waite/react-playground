import { describe, expect, test } from "bun:test";
import { blankLabels, extent, STROKE_FLOATS } from "@/live/shaders/MeasuredBoxes/outline";
import { onPlane, viewFrom } from "@/live/shaders/MeasuredBoxes/view";
import { BOX, drawBox } from "./box";
import { CAMERA_DISTANCE, CRITICAL, tracePaths } from "./geodesic";
import { see } from "./view";

const table = tracePaths();
const HALF = BOX.half;
/** The frame fills at most this much of the canvas with the box as straight light would show it. */
const ROOM = { side: 1 / 0.9, height: 1 / 0.82 };

describe("the box", () => {
  test("stays inside the room the frame leaves at any turn and tip, bent corners and all", () => {
    for (const pitch of [0.08, 0.28, 0.7, 1.2]) {
      const { top, bottom, side } = extent(BOX, pitch);
      for (let yaw = 0; yaw < Math.PI / 2; yaw += 0.13) {
        for (const x of [-HALF, HALF]) for (const y of [-HALF, HALF]) for (const z of [-HALF, HALF]) {
          const seen = see(table, viewFrom(yaw, pitch), [x, y, z]);
          expect(Math.abs(seen.x)).toBeLessThan(side * ROOM.side);
          expect(seen.y).toBeLessThan(top * ROOM.height);
          expect(seen.y).toBeGreaterThan(bottom * ROOM.height);
        }
      }
    }
  });

  test("bends the edge behind the hole away from it, and leaves the edges in front straight", () => {
    const view = viewFrom(Math.PI / 4, 0.1);
    const behind = see(table, view, [-HALF, 0, -HALF + 1.2]);
    const straight = 1.2 * Math.SQRT1_2 / (80 + (2 * HALF - 1.2) * Math.SQRT1_2);
    expect(Math.hypot(behind.x, behind.y)).toBeGreaterThan(straight * 3);
    const front = see(table, view, [HALF, 0, HALF - 6]);
    expect(Math.abs(front.x)).toBeCloseTo(6 * Math.SQRT1_2 / (80 - (2 * HALF - 6) * Math.SQRT1_2), 2);
  });

  test("shows at most one label for each side it can be measured along, and only finite strokes", () => {
    for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.21) {
      for (const pitch of [0.08, 0.28, 0.9]) {
        const labels = blankLabels();
        const strokes = drawBox(table, viewFrom(yaw, pitch), 900, () => 1, labels);
        expect(strokes.length % STROKE_FLOATS).toBe(0);
        expect(strokes.every(Number.isFinite)).toBe(true);
        expect(labels.filter(label => label.strength > 0.5).length).toBeLessThanOrEqual(3);
      }
    }
  });

  test("slides a label past the middle as the box turns, never flipping it over", () => {
    const width = 40;
    const turn = 0.002;
    for (const pitch of [0.08, 0.28, 0.9]) {
      let last: number[] = [];
      for (let yaw = 0; yaw < Math.PI / 2; yaw += turn) {
        const labels = blankLabels();
        drawBox(table, viewFrom(yaw, pitch), 900, () => 1, labels);
        const lefts = labels.map(label => (label.strength > 0.05 ? label.x - label.before * width : NaN));
        lefts.forEach((left, index) => {
          if (Number.isFinite(left - last[index]!)) expect(Math.abs(left - last[index]!)).toBeLessThan(2);
        });
        last = lefts;
      }
    }
  });

  test("never draws an edge across the hole as it passes straight behind, at a thumbnail's scale or a desktop's", () => {
    // At this yaw the far upright edge crosses the line of sight at any pitch it can be seen at; at the last pitch, right in the middle of a piece.
    const behind = Math.PI / 4;
    const shadow = CRITICAL / CAMERA_DISTANCE;
    for (const pitch of [0, 0.08, 0.28, 0.46, Math.atan(0.05 * Math.SQRT1_2)]) {
      for (const off of [0, 1e-9, -1e-6, 1e-4, -1e-3, 0.01]) {
        for (const scale of [250, 900, 3000]) {
          const strokes = drawBox(table, viewFrom(behind + off, pitch), scale, () => 1, blankLabels());
          let nearest = Infinity;
          for (let i = 0; i < strokes.length; i += STROKE_FLOATS) {
            const [x0, y0, x1, y1, swept] = strokes.slice(i, i + 5) as [number, number, number, number, number];
            if (swept < Math.PI / 2) continue;
            const [dx, dy] = [x1 - x0, y1 - y0];
            const along = Math.min(1, Math.max(0, -(x0 * dx + y0 * dy) / (dx * dx + dy * dy || 1)));
            nearest = Math.min(nearest, Math.hypot(x0 + dx * along, y0 + dy * along));
          }
          expect(nearest).toBeGreaterThan(shadow * scale * 0.949);
        }
      }
    }
  });

  test("a point exactly on the line of sight still leaves the hole clear", () => {
    const view = { toward: [Math.SQRT1_2, 0, Math.SQRT1_2], right: [Math.SQRT1_2, 0, -Math.SQRT1_2], up: [0, 1, 0] } as const;
    expect(see(table, view, [-HALF, 0, -HALF]).x).toBe(0);
    const strokes = drawBox(table, view, 900, () => 1, blankLabels());
    for (let i = 0; i < strokes.length; i += STROKE_FLOATS) {
      if (strokes[i + 4]! > Math.PI / 2) expect(Math.hypot(strokes[i]!, strokes[i + 1]!)).toBeGreaterThan(0);
    }
  });

  test("a tap on the disc's plane finds the place it is over", () => {
    const view = viewFrom(0.7, 0.4);
    const place = [6, 0, 9] as const;
    const depth = 80 - (place[0] * view.toward[0] + place[2] * view.toward[2]);
    const x = (place[0] * view.right[0] + place[2] * view.right[2]) / depth;
    const y = (place[0] * view.up[0] + place[2] * view.up[2]) / depth;
    const found = onPlane(view, CAMERA_DISTANCE, { x, y })!;
    expect(found.x).toBeCloseTo(place[0], 5);
    expect(found.z).toBeCloseTo(place[2], 5);
  });
});
