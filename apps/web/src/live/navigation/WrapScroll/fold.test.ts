import { describe, expect, test } from "bun:test";
import { boxCreases, boxLayout, envelopeContact, envelopeCreases, envelopeLayout, foldPoint, foldPoseAt, foldYaw, placeFolded, type FoldShape, type Place } from "./fold";
import { creaseMesh } from "./mesh";
import { camera, sphereSpot, type Frame } from "./wrap";

const FRAMES: Frame[] = [
  { width: 1280, height: 860 },
  { width: 390, height: 844 },
  { width: 720, height: 450 },
  { width: 600, height: 600 },
];
/** Short laptop windows, whose long pages hem their bottom edge from twice to four times. */
const HEMMED: Frame[] = [
  { width: 1360, height: 523 },
  { width: 1360, height: 433 },
  { width: 1360, height: 333 },
];
const SHAPES: FoldShape[] = ["box", "envelope"];
const FOV = (38 * Math.PI) / 180;
const CELLS = 64;

function sheet(shape: FoldShape, m: number, frame: Frame): Place[][] {
  const pose = foldPoseAt(shape, m, frame, camera(frame, FOV).distance);
  const rows: Place[][] = [];
  for (let row = 0; row <= CELLS; row++) {
    const points: Place[] = [];
    for (let column = 0; column <= CELLS; column++) points.push(foldPoint(shape, frame.width * (column / CELLS - 0.5), frame.height * (0.5 - row / CELLS), pose, frame));
    rows.push(points);
  }
  return rows;
}

/** The most any edge of the grid has grown, as a share of its length on the flat page. */
function stretch(rows: Place[][], frame: Frame): number {
  let worst = 0;
  const across = frame.width / CELLS;
  const down = frame.height / CELLS;
  for (let row = 0; row <= CELLS; row++) {
    for (let column = 0; column <= CELLS; column++) {
      const p = rows[row]![column]!;
      const right = rows[row]![column + 1];
      const below = rows[row + 1]?.[column];
      if (right) worst = Math.max(worst, Math.hypot(p.x - right.x, p.y - right.y, p.z - right.z) / across);
      if (below) worst = Math.max(worst, Math.hypot(p.x - below.x, p.y - below.y, p.z - below.z) / down);
    }
  }
  return worst;
}

describe("Wrap Scroll folds", () => {
  test("at the start each shape is the flat page, exactly where it was", () => {
    for (const frame of FRAMES) {
      for (const shape of SHAPES) {
        const pose = foldPoseAt(shape, 0, frame, camera(frame, FOV).distance);
        for (const value of [pose.roll, pose.turn, pose.tilt, pose.shiftY, pose.depth, pose.center.x, pose.center.y, pose.center.z, pose.light, pose.formed, pose.under]) expect(Math.abs(value)).toBe(0);
        expect(pose.scale).toBe(1);
        for (const [x, y] of [
          [0, 0],
          [frame.width / 2, frame.height / 2],
          [-frame.width / 2, -frame.height / 3],
        ] as const) {
          const point = placeFolded(foldPoint(shape, x, y, pose, frame), pose, 0);
          expect(point.x).toBeCloseTo(x, 6);
          expect(point.y).toBeCloseTo(y, 6);
          expect(point.z).toBeCloseTo(0, 6);
        }
      }
    }
  });

  test("the paper never stretches: the envelope folds exactly, and the box's tucks only give a little while they move", () => {
    for (const frame of FRAMES) {
      let envelope = 0;
      let box = 0;
      for (let step = 0; step <= 50; step++) {
        envelope = Math.max(envelope, stretch(sheet("envelope", step / 50, frame), frame));
        box = Math.max(box, stretch(sheet("box", step / 50, frame), frame));
      }
      expect(envelope).toBeLessThan(1.001);
      expect(box).toBeLessThan(2);
      expect(stretch(sheet("box", 1, frame), frame)).toBeLessThan(1.05);
    }
    for (const frame of HEMMED) for (let step = 0; step <= 50; step++) expect(stretch(sheet("envelope", step / 50, frame), frame)).toBeLessThan(1.001);
  });

  test("the finished envelope lies flat within its outline, its flap just off the pocket", () => {
    for (const frame of [...FRAMES, ...HEMMED]) {
      const layout = envelopeLayout(frame);
      for (const point of sheet("envelope", 1, frame).flat()) {
        const [across, up] = layout.turned ? [-point.y, point.x] : [point.x, point.y];
        expect(Math.abs(across)).toBeLessThanOrEqual(layout.across / 2 + 1e-6);
        expect(up).toBeGreaterThan(layout.pocket - 2 * layout.crease);
        expect(up).toBeLessThan(layout.flap + 4 * layout.crease);
        expect(point.z).toBeGreaterThanOrEqual(-1e-6);
        expect(point.z).toBeLessThan(0.05 * layout.long);
      }
    }
  });

  test("the envelope keeps a real envelope's proportions, a long page hemming its bottom edge out of sight first", () => {
    // Laptop windows lay the card out long and low; a phone's portrait page and a square one lie either side.
    for (const frame of [...FRAMES, { width: 1200, height: 453 }, { width: 1840, height: 693 }, { width: 1432, height: 613 }, ...HEMMED, { width: 310, height: 500 }]) {
      const layout = envelopeLayout(frame);
      const aspect = layout.across / (layout.flap - layout.pocket);
      expect(aspect).toBeGreaterThan(1.48);
      expect(aspect).toBeLessThan(1.8 + 1e-6);
      const pose = foldPoseAt("envelope", 1, frame, camera(frame, FOV).distance);
      // The envelope's front, each hem and the pocket over them, every one at a height of its own so none shows through another.
      const ends = [-layout.long / 2, ...[...layout.hems].reverse(), layout.pocket, layout.flap];
      const heights = ends.slice(1).map((end, i) => {
        const qy = (ends[i]! + end) / 2;
        const folded = foldPoint("envelope", ...((layout.turned ? [qy, 0] : [0, qy]) as [number, number]), pose, frame);
        const up = layout.turned ? folded.x : folded.y;
        expect(up).toBeGreaterThan(layout.pocket);
        expect(up).toBeLessThan(layout.flap);
        return folded.z;
      });
      expect(Math.max(...heights)).toBe(heights.at(-2)!);
      const stacked = [...heights].sort((a, b) => a - b);
      for (let i = 1; i < stacked.length; i++) expect(stacked[i]! - stacked[i - 1]!).toBeGreaterThan(0.3 * layout.crease);
    }
    // A page already shaped for an envelope folds just as it always has.
    const kept = envelopeLayout({ width: 720, height: 450 });
    expect(kept.hems).toEqual([]);
    expect(Math.abs(kept.pocket - (-kept.long / 2 + 0.35 * kept.long))).toBeLessThan(1);
    expect(Math.abs(kept.flap - kept.pocket - 0.37 * kept.long)).toBeLessThan(1);
  });

  test("the finished box's paper lies on the box, never inside it or standing off it", () => {
    // Besides the usual frames, the very wide ones a short stage lays the card out at.
    for (const frame of [...FRAMES, { width: 1988, height: 320 }, { width: 731, height: 320 }]) {
      const layout = boxLayout(frame);
      const [halfX, halfY] = layout.turned ? [layout.height / 2, layout.width / 2] : [layout.width / 2, layout.height / 2];
      const off = 4 * layout.edge + 12 * layout.tuck;
      for (const point of sheet("box", 1, frame).flat()) {
        const inside = Math.min(halfX - Math.abs(point.x), halfY - Math.abs(point.y), -point.z, layout.depth + point.z);
        const outside = Math.max(Math.abs(point.x) - halfX, Math.abs(point.y) - halfY, point.z, -layout.depth - point.z);
        expect(inside).toBeLessThan(2 * layout.edge);
        expect(outside).toBeLessThan(off);
      }
    }
  });

  test("scrolling never makes the sheet jump: no step moves it far more than the steps either side", () => {
    for (const frame of [...FRAMES, ...HEMMED]) {
      const { distance } = camera(frame, FOV);
      for (const shape of SHAPES) {
        const placed = (m: number) => {
          const pose = foldPoseAt(shape, m, frame, distance);
          return [
            [0, 0],
            [frame.width / 2, frame.height / 2],
            [-frame.width / 2, -frame.height / 2],
            [frame.width / 3, -frame.height / 2],
          ].map(([x, y]) => placeFolded(foldPoint(shape, x!, y!, pose, frame), pose, 0));
        };
        const steps = 320;
        const moves: number[] = [];
        let last = placed(0);
        for (let step = 1; step <= steps; step++) {
          const next = placed(step / steps);
          moves.push(Math.max(...next.map((point, i) => Math.hypot(point.x - last[i]!.x, point.y - last[i]!.y, point.z - last[i]!.z))));
          last = next;
        }
        for (let i = 1; i < moves.length - 1; i++) {
          if (moves[i]! < 0.5) continue;
          expect(moves[i]!).toBeLessThan(1.6 * Math.max(moves[i - 1]!, moves[i + 1]!) + 0.5);
        }
      }
    }
  });

  test("the finished shape settles where the sphere does, inside the frame and clear of the page beneath", () => {
    for (const frame of FRAMES) {
      const { distance } = camera(frame, FOV);
      const spot = sphereSpot(frame);
      for (const shape of SHAPES) {
        const pose = foldPoseAt(shape, 1, frame, distance);
        for (const yaw of [0, 0.8, 1.6, 2.4, -0.22]) {
          for (const point of sheet(shape, 1, frame).flat()) {
            const placed = placeFolded(point, pose, shape === "box" ? yaw : foldYaw(shape, yaw, 1));
            const screenX = (placed.x * distance) / (distance - placed.z);
            const screenY = (placed.y * distance) / (distance - placed.z);
            expect(Math.abs(screenX)).toBeLessThan(frame.width / 2);
            expect(screenY).toBeLessThan(frame.height / 2);
            expect(screenY).toBeGreaterThan(spot.centerY - spot.radius * 1.25);
          }
        }
      }
    }
  });

  test("once the paper has left the frame, the folding shape keeps clear of all four of its edges", () => {
    for (const frame of [...FRAMES, ...HEMMED, { width: 844, height: 390 }]) {
      const { distance } = camera(frame, FOV);
      for (const shape of SHAPES) {
        let widest = 0;
        let tallest = 0;
        for (let step = 28; step <= 80; step++) {
          const t = step / 80;
          const pose = foldPoseAt(shape, t, frame, distance);
          for (const point of sheet(shape, t, frame).flat()) {
            const placed = placeFolded(point, pose, 0);
            const reach = distance / (distance - placed.z);
            widest = Math.max(widest, Math.abs(placed.x * reach) / (frame.width / 2));
            tallest = Math.max(tallest, Math.abs(placed.y * reach) / (frame.height / 2));
          }
        }
        expect(widest).toBeLessThan(0.97);
        expect(tallest).toBeLessThan(0.97);
      }
    }
  });

  test("the box's lower back sheet laps over the upper one, a sheet's thickness off it", () => {
    for (const frame of FRAMES) {
      const layout = boxLayout(frame);
      const hx = layout.width / 2;
      const hy = layout.height / 2;
      const pose = foldPoseAt("box", 1, frame, camera(frame, FOV).distance);
      const toPage = (qx: number, qy: number): [number, number] => (layout.turned ? [qy, -qx] : [qx, qy]);
      const upper: number[] = [];
      const lower: number[] = [];
      for (let step = 0; step <= 20; step++) {
        const qx = hx * (step / 10 - 1) * 0.9;
        for (let along = 0; along <= 10; along++) {
          const past = hy + layout.depth + 8 * layout.edge + 8 * layout.tuck + along * 4;
          if (past > Math.max(frame.width, frame.height) / 2) continue;
          upper.push(foldPoint("box", ...toPage(qx, past), pose, frame).z);
          lower.push(foldPoint("box", ...toPage(qx, -past), pose, frame).z);
        }
      }
      expect(Math.min(...upper) - Math.max(...lower)).toBeGreaterThan(0.5 * layout.tuck);
      expect(Math.max(...upper) - Math.min(...lower)).toBeLessThan(2 * layout.tuck);
    }
  });

  test("the envelope shadow tracks the moving edge and tightens as the paper presses flat", () => {
    for (const frame of FRAMES) {
      const layout = envelopeLayout(frame);
      const at = (time: number) => {
        const pose = foldPoseAt("envelope", time, frame, camera(frame, FOV).distance);
        const contact = envelopeContact(frame, pose.folds[3]!);
        const tip = layout.long / 2;
        const edge = foldPoint("envelope", layout.turned ? tip : 0, layout.turned ? 0 : tip, pose, frame);
        expect(contact.top).toBeCloseTo(layout.turned ? edge.x : edge.y, 5);
        return contact;
      };
      const closing = at(0.77);
      const pressed = at(0.86);
      const resting = at(1);
      expect(closing.strength).toBeGreaterThan(0);
      expect(closing.strength).toBeLessThan(pressed.strength);
      expect(closing.width).toBeGreaterThan(resting.width);
      expect(resting.width).toBeGreaterThan(pressed.width);
      expect(closing.top).toBeGreaterThan(pressed.top);
    }
  });

  test("the box's corner tips start moving gently as the sides fold in", () => {
    const frame = FRAMES[0]!;
    const { distance } = camera(frame, FOV);
    const corner = (time: number) => foldPoseAt("box", time, frame, distance).folds[5]!;
    expect(corner(0.42)).toBe(0);
    expect(corner(0.421)).toBeLessThan(0.001);
    expect(corner(0.6)).toBeCloseTo(Math.PI);
  });

  test("the closed flap's shading follows the flap's own edge over the pocket", () => {
    for (const frame of [...FRAMES, ...HEMMED]) {
      const layout = envelopeLayout(frame);
      const pose = foldPoseAt("envelope", 1, frame, camera(frame, FOV).distance);
      const contact = envelopeContact(frame, pose.folds[3]!);
      expect(contact.strength).toBeGreaterThan(0);
      const tolerance = 4 * layout.crease;
      let tightest = Infinity;
      for (let row = 0; row <= CELLS; row++) {
        for (let column = 0; column <= CELLS; column++) {
          const qx = layout.across * (column / CELLS - 0.5);
          const qy = -layout.long / 2 + layout.long * (row / CELLS);
          const [x, y] = layout.turned ? [qy, -qx] : [qx, qy];
          const folded = foldPoint("envelope", x, y, pose, frame);
          const [across, up] = layout.turned ? [-folded.y, folded.x] : [folded.x, folded.y];
          if (qy < layout.pocket && qy > (layout.hems[0] ?? -Infinity)) expect(Math.abs(up - (contact.from - qy))).toBeLessThan(tolerance);
          if (qy > layout.flap) {
            const margin = Math.min(up - contact.top, up - Math.abs(across) - contact.slant);
            expect(margin).toBeGreaterThan(-tolerance);
            tightest = Math.min(tightest, margin);
          }
        }
      }
      expect(tightest).toBeLessThan(tolerance);
    }
  });

  test("only the finished shape idles, and it unwinds to face forward as it opens", () => {
    expect(foldYaw("box", 1.2, 0)).toBe(0);
    expect(foldYaw("envelope", 1.2, 0)).toBe(0);
    expect(foldYaw("box", 1.2, 1)).toBeCloseTo(1.2, 6);
    expect(Math.abs(foldYaw("envelope", 1.2, 1))).toBeLessThan(0.25);
  });
});

describe("Wrap Scroll crease mesh", () => {
  test("every copy of a vertex on a crease folds to the same place, whichever piece it belongs to", () => {
    for (const frame of [...FRAMES, ...HEMMED]) {
      const { distance } = camera(frame, FOV);
      for (const shape of SHAPES) {
        const mesh = creaseMesh(frame, shape === "box" ? boxCreases(frame) : envelopeCreases(frame), 32);
        const copies = new Map<string, number[]>();
        for (let vertex = 0; vertex < mesh.uv.length / 2; vertex++) {
          const at = `${mesh.uv[vertex * 2]},${mesh.uv[vertex * 2 + 1]}`;
          copies.set(at, [...(copies.get(at) ?? []), vertex]);
        }
        const shared = [...copies.values()].filter(group => group.length > 1);
        const page = (values: Float32Array, vertex: number) => [(values[vertex * 2]! - 0.5) * frame.width, (0.5 - values[vertex * 2 + 1]!) * frame.height] as const;
        let worst = 0;
        for (const t of [0.3, 0.5, 0.58, 0.66, 0.74, 0.86, 1]) {
          const pose = foldPoseAt(shape, t, frame, distance);
          for (const group of shared) {
            const [first, ...rest] = group.map(vertex => foldPoint(shape, ...page(mesh.uv, vertex), pose, frame, page(mesh.key, vertex)));
            for (const other of rest) worst = Math.max(worst, Math.hypot(other.x - first!.x, other.y - first!.y, other.z - first!.z));
          }
        }
        expect(worst).toBeLessThan(0.05);
      }
    }
  });

  test("while its ends tuck, the box gives only in a narrow band along its rounded creases", () => {
    for (const frame of FRAMES) {
      const { distance } = camera(frame, FOV);
      const mesh = creaseMesh(frame, boxCreases(frame), 32);
      const page = (values: Float32Array, vertex: number) => [(values[vertex * 2]! - 0.5) * frame.width, (0.5 - values[vertex * 2 + 1]!) * frame.height] as const;
      const edges: [number, number, number][] = [];
      for (let at = 0; at < mesh.index.length; at += 3) {
        for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
          const [i, j] = [mesh.index[at + a]!, mesh.index[at + b]!];
          const [from, to] = [page(mesh.uv, i), page(mesh.uv, j)];
          const length = Math.hypot(from[0] - to[0], from[1] - to[1]);
          if (length >= 3) edges.push([i, j, length]);
        }
      }
      let long = 0;
      let given = 0;
      let counted = 0;
      for (let step = 0; step <= 30; step++) {
        const pose = foldPoseAt("box", 0.4 + step / 50, frame, distance);
        const placed = Array.from({ length: mesh.uv.length / 2 }, (_, vertex) => foldPoint("box", ...page(mesh.uv, vertex), pose, frame, page(mesh.key, vertex)));
        for (const [i, j, length] of edges) {
          const [a, b] = [placed[i]!, placed[j]!];
          const grown = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) / length;
          if (length >= 8) long = Math.max(long, grown);
          if (grown > 1.15) given++;
          counted++;
        }
      }
      // Where three rounded creases meet, or a flap stands half up across one, paper this stiff can't fold without giving.
      expect(long).toBeLessThan(1.45);
      expect(given / counted).toBeLessThan(0.006);
    }
  });

  test("covers the whole page, and no piece straddles a crease", () => {
    for (const frame of FRAMES) {
      for (const lines of [boxCreases(frame), envelopeCreases(frame)]) {
        const mesh = creaseMesh(frame, lines, 16);
        let area = 0;
        for (let at = 0; at < mesh.index.length; at += 3) {
          const [a, b, c] = [mesh.index[at]!, mesh.index[at + 1]!, mesh.index[at + 2]!].map(vertex => [mesh.uv[vertex * 2]! * frame.width, mesh.uv[vertex * 2 + 1]! * frame.height] as const);
          area += Math.abs((b![0] - a![0]) * (c![1] - a![1]) - (c![0] - a![0]) * (b![1] - a![1])) / 2;
          const corners = [a!, b!, c!].map(([u, v]) => [u - frame.width / 2, frame.height / 2 - v] as const);
          for (const line of lines) {
            const [lowX, lowY] = line.low ?? [-Infinity, -Infinity];
            const [highX, highY] = line.high ?? [Infinity, Infinity];
            if (corners.every(([x]) => x < lowX) || corners.every(([x]) => x > highX) || corners.every(([, y]) => y < lowY) || corners.every(([, y]) => y > highY)) continue;
            const sides = corners.map(([x, y]) => (x - line.ox) * line.nx + (y - line.oy) * line.ny);
            expect(Math.min(...sides) > -1e-3 || Math.max(...sides) < 1e-3).toBe(true);
          }
        }
        expect(area).toBeCloseTo(frame.width * frame.height, 0);
      }
    }
  });
});
